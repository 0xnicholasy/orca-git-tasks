// The worker: finds the GitHub repo behind each Orca project, loads their open PRs and issues with
// `gh`, and starts agent sessions with the `orca` CLI. The panel only draws what this answers.
import { execFile } from 'node:child_process'
import type { JsonValue } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  BATCH_SIZE,
  buildQuery,
  chunk,
  DEFAULT_PROMPTS,
  detailQuery,
  EMPTY,
  matchSessions,
  parseBatch,
  parseDetail,
  parseRemote,
  renderPrompt,
  reviewRequested,
  uniqueRepos,
  workspaceName,
  type Item,
  type Mode,
  type RawAnswer,
  type Repo,
  type Snapshot,
  type Workspace
} from './github'
import './protocol'

/** What a process printed and whether it failed; `missing` when the binary was not found. */
export type RunResult = { out: string; err: string; failed: boolean; missing?: boolean }
/**
 * Runs a binary by name or path. It takes no working directory on purpose: on Windows a bare name
 * is looked up in the working directory first, so starting one inside a cloned repo could run a
 * `git.exe` that repo ships. Commands that act on a folder name it in their arguments (`git -C`).
 */
export type Runner = (args: string[]) => Promise<RunResult>
export type Deps = { gh: Runner; orca: Runner; git: Runner; clock?: () => number }

// Resource budget, measured on 18 repos (2026-12-15): one GraphQL request per 20 repos, about 5 s
// wall time, under 0.1 CPU-seconds and 54 of GitHub's 5,000 hourly points. At the default 3-minute
// refresh while the panel shows, that is at most about 1,100 points an hour; hidden, one load per
// 15 minutes keeps the status bar count current (about 220 points an hour).
/** Default minutes between loads while a panel shows; the `refreshMinutes` setting overrides it. */
export const REFRESH_MINUTES = 3
/** While no panel asks, the worker reloads this often for the status bar. */
export const HIDDEN_REFRESH_MS = 15 * 60_000
/** A Refresh press never loads more often than this. */
export const FORCE_GAP_MS = 5_000
/** Project remotes change rarely; re-read them this often. */
export const REPO_TTL_MS = 10 * 60_000
/** A panel that asked within this window counts as showing. */
export const VISIBLE_MS = 90_000
/** How often the worker checks whether a load is due. */
export const TICK_MS = 60_000
/** The first background load waits this long after Orca starts the worker. */
export const STARTUP_DELAY_MS = 10_000

const SNAPSHOT_KEY = 'snapshot'
const SESSIONS_KEY = 'sessions'
const PLUGIN_ID = 'git-tasks'
const PANEL_ID = 'tasks'
export const STATUS_ITEM = 'summary'
export const SHOW_PANEL_COMMAND = 'gitTasks.showPanel'
export const REFRESH_COMMAND = 'gitTasks.refresh'

const GH_MISSING = "GitHub's command-line tool (gh) was not found. Install it (brew install gh) and run `gh auth login`."
const ORCA_MISSING = "Orca's command-line tool (orca) was not found. Install it from Orca's settings."

function execOnce(file: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        timeout: 60_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        // gh must never wait on a prompt or page its output: no one can answer from a worker.
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', PAGER: 'cat', GH_PAGER: 'cat' }
      },
      (error, stdout, stderr) => {
        if (error && error.code === 'ENOENT') resolve({ out: '', err: '', failed: true, missing: true })
        else resolve({ out: String(stdout ?? ''), err: String(stderr ?? ''), failed: !!error })
      }
    )
  })
}

/**
 * Tries each candidate binary until one exists, then sticks with it. Orca is a GUI app on macOS,
 * so PATH may lack Homebrew's folder; the usual install places come first.
 */
export function firstFound(candidates: readonly string[]): Runner {
  let resolved: string | null = null
  return async (args) => {
    if (resolved) return execOnce(resolved, args)
    for (const candidate of candidates) {
      const result = await execOnce(candidate, args)
      if (result.missing) continue
      resolved = candidate
      return result
    }
    return { out: '', err: '', failed: true, missing: true }
  }
}

export function ghCandidates(platform: string): string[] {
  if (platform === 'win32') return ['gh.exe', 'gh']
  return ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh', 'gh']
}

export function orcaCandidates(platform: string, execPath: string): string[] {
  if (platform === 'darwin') return ['/Applications/Orca.app/Contents/Resources/bin/orca', 'orca']
  if (platform === 'win32') return [execPath.replace(/[^\\/]*$/, '') + 'resources\\bin\\orca.exe']
  return ['orca']
}

export function defaultDeps(): Deps {
  return {
    gh: firstFound(ghCandidates(process.platform)),
    orca: firstFound(orcaCandidates(process.platform, process.execPath)),
    git: firstFound(process.platform === 'win32' ? ['git.exe', 'git'] : ['/usr/bin/git', '/opt/homebrew/bin/git', 'git'])
  }
}

// A rejected promise can carry any thrown value, so this takes whatever was thrown.
function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The first line of a failed process's output, for an error people can read. */
function failure(result: RunResult, fallback: string): Error {
  const text = (result.err || result.out).trim().split('\n').find((line) => line.trim()) ?? ''
  return new Error(text ? text.replace(/^gh: /, '') : fallback)
}

function refused(text: string, code: 'invalid_params' | 'conflict'): Error {
  return Object.assign(new Error(text), { code })
}

/** Parses a `gh api graphql` answer. GitHub answers partial data with exit code 1, so stdout wins. */
export function readGraphql(result: RunResult): RawAnswer {
  if (result.missing) throw new Error(GH_MISSING)
  let answer: RawAnswer | null = null
  try {
    answer = JSON.parse(result.out) as RawAnswer
  } catch {
    answer = null
  }
  if (!answer || (!answer.data && !answer.errors?.length)) throw failure(result, 'gh gave no answer')
  if (!answer.data) throw new Error(answer.errors?.[0]?.message ?? 'GitHub refused the query')
  return answer
}

type CliEnvelope<T> = { ok?: boolean; result?: T; error?: { message?: string } }

/** Reads the `result` Orca's CLI wraps every `--json` answer in. */
export function readCli<T>(result: RunResult): T {
  if (result.missing) throw new Error(ORCA_MISSING)
  let envelope: CliEnvelope<T> | null = null
  try {
    envelope = JSON.parse(result.out) as CliEnvelope<T>
  } catch {
    throw failure(result, 'orca CLI gave no answer')
  }
  if (!envelope || envelope.ok === false || envelope.result === undefined) {
    throw new Error(envelope?.error?.message ?? failure(result, 'orca CLI reported an error').message)
  }
  return envelope.result
}

/** Where `worktree create --json` put the new checkout; Orca's answer shape varies by version. */
export function createdPath(result: JsonValue | undefined): string | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  if (typeof result.path === 'string') return result.path
  for (const key of ['worktree', 'workspace']) {
    const inner = createdPath(result[key])
    if (inner) return inner
  }
  return null
}

function validNumber(n: number): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) throw refused('Not an item number', 'invalid_params')
  return n
}

function validSlug(repo: string): string {
  const slug = typeof repo === 'string' ? parseRemote(`https://github.com/${repo}`) : null
  if (!slug) throw refused(`Not a GitHub repo: ${String(repo)}`, 'invalid_params')
  return slug
}

export function createActivate(deps: Deps) {
  const clock = deps.clock ?? Date.now
  return function activate(orca: OrcaWorkerApi): void {
    let snapshot: Snapshot = EMPTY
    let restored = false
    let repos: { list: Repo[]; at: number } | null = null
    let inflight: Promise<void> | null = null
    let lastStart = Number.NEGATIVE_INFINITY
    let lastAsked = Number.NEGATIVE_INFINITY
    /** Item key: the path of a workspace this plugin created for it. */
    let made: Record<string, string> = {}
    /** Items whose session is being created now: a second press must not make a second workspace. */
    const starting = new Set<string>()

    // Background failures are logged, not thrown: a lost status bar update or save is not fatal.
    const logFailure = (what: string) => (error: unknown) => orca.log(`${what}: ${message(error)}`)

    async function setting(key: string): Promise<JsonValue | undefined> {
      try {
        return await orca.settings.get(key)
      } catch {
        return undefined
      }
    }

    async function refreshMs(): Promise<number> {
      const minutes = await setting('refreshMinutes')
      return (typeof minutes === 'number' && minutes >= 1 ? minutes : REFRESH_MINUTES) * 60_000
    }

    async function restore(): Promise<void> {
      if (restored) return
      restored = true
      try {
        const [saved, sessions] = await Promise.all([orca.storage.get(SNAPSHOT_KEY), orca.storage.get(SESSIONS_KEY)])
        if (saved && typeof saved === 'object' && !Array.isArray(saved) && snapshot.loadedAt === 0) {
          snapshot = { ...EMPTY, ...(saved as unknown as Snapshot), loading: false }
        }
        if (sessions && typeof sessions === 'object' && !Array.isArray(sessions)) {
          made = Object.fromEntries(Object.entries(sessions).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        }
      } catch (error) {
        logFailure('could not read saved data')(error)
      }
    }

    /** Git projects in Orca and the GitHub repo behind each (`origin`, else the first GitHub remote). */
    async function readRepos(): Promise<Repo[]> {
      if (repos && clock() - repos.at < REPO_TTL_MS) return repos.list
      const { projects } = await orca.host.call('project.list')
      const found = await Promise.all(
        projects
          .filter((project) => project.kind === 'git' && !project.hidden && (project.hostId === 'local' || project.hostId === null))
          .map(async (project): Promise<Repo | null> => {
            const origin = await deps.git(['-C', project.path, 'remote', 'get-url', 'origin'])
            let slug = origin.failed ? null : parseRemote(origin.out)
            if (!slug) {
              const all = await deps.git(['-C', project.path, 'remote', '-v'])
              slug = all.failed ? null : (all.out.split('\n').map((line) => parseRemote(line.split(/\s+/)[1] ?? '')).find(Boolean) ?? null)
            }
            return slug ? { slug, project: project.name, projectId: project.id, path: project.path } : null
          })
      )
      const list = uniqueRepos(found.filter((repo): repo is Repo => repo !== null))
      repos = { list, at: clock() }
      return list
    }

    async function workspaces(): Promise<Workspace[]> {
      try {
        const { workspaces: rows } = await orca.host.call('workspace.list')
        return rows.map((w) => ({ id: w.id, name: w.name, projectId: w.projectId ?? null, branch: w.branch, path: w.path }))
      } catch (error) {
        logFailure('workspace list unavailable')(error)
        return []
      }
    }

    async function withSessions(base: Snapshot): Promise<Snapshot> {
      const items: Item[] = [...base.prs, ...base.issues]
      const list = repos?.list ?? (await readRepos().catch(() => []))
      return { ...base, sessions: matchSessions(items, await workspaces(), list, made) }
    }

    function publish(next: Snapshot): void {
      snapshot = next
      orca.panels.post('tasks.changed', next)
      updateStatus(next)
    }

    async function load(): Promise<void> {
      lastStart = clock()
      publish({ ...snapshot, loading: true })
      const started = clock()
      let next: Snapshot
      try {
        const list = await readRepos()
        const batches = await Promise.all(
          chunk(list, BATCH_SIZE).map(async (batch) => {
            const result = await deps.gh(['api', 'graphql', '-f', `query=${buildQuery(batch.map((repo) => repo.slug))}`])
            return parseBatch(readGraphql(result), batch)
          })
        )
        next = {
          viewer: batches.find((batch) => batch.viewer)?.viewer ?? snapshot.viewer,
          repos: batches.flatMap((batch) => batch.repos),
          prs: batches.flatMap((batch) => batch.prs),
          issues: batches.flatMap((batch) => batch.issues),
          loadedAt: clock(),
          errors: batches.flatMap((batch) => batch.errors),
          sessions: {},
          truncated: batches.flatMap((batch) => batch.truncated),
          loading: false
        }
        orca.log(`github load: ${list.length} repos, ${next.prs.length} PRs, ${next.issues.length} issues in ${clock() - started} ms`)
      } catch (error) {
        // Keep showing the last good lists; say why they did not update.
        logFailure('github load failed')(error)
        next = { ...snapshot, loading: false, errors: [message(error)] }
      }
      next = await withSessions(next)
      publish(next)
      if (next.errors.length === 0) {
        // Forget workspaces made for items that closed, so the record does not grow without end.
        // Repos that failed or were cut keep theirs: their items may be open but missing here.
        const open = new Set([...next.prs, ...next.issues].map((item) => item.key))
        const partial = new Set([...next.truncated, ...next.repos.filter((repo) => repo.error).map((repo) => repo.slug)])
        const keep = (key: string) => open.has(key) || partial.has(key.slice(0, key.lastIndexOf('#')))
        if (Object.keys(made).some((key) => !keep(key))) {
          made = Object.fromEntries(Object.entries(made).filter(([key]) => keep(key)))
          orca.storage.set(SESSIONS_KEY, made).catch(logFailure('could not save sessions'))
        }
        const { loading: _loading, ...saved } = next
        orca.storage.set(SNAPSHOT_KEY, saved as unknown as JsonValue).catch(logFailure('could not save the lists'))
      }
    }

    function startLoad(): Promise<void> {
      if (!inflight) {
        inflight = load().finally(() => {
          inflight = null
        })
      }
      return inflight
    }

    function updateStatus(next: Snapshot): void {
      if (!orca.host.has('statusBar.update')) return
      const reviews = next.prs.filter((pr) => reviewRequested(pr, next.viewer)).length
      const failed = next.errors.length > 0 && next.loadedAt === 0
      const text = failed ? 'Git Tasks' : reviews > 0 ? `${reviews} to review` : `${next.prs.length} PRs`
      const tooltip = failed
        ? `Git Tasks: ${next.errors[0] ?? 'not loaded'}`
        : `${next.prs.length} open PRs and ${next.issues.length} open issues across ${next.repos.length} repos` +
          (reviews > 0 ? `; ${reviews} ask for your review` : '') +
          '. Click to show the panel.'
      orca.host
        .call('statusBar.update', { id: STATUS_ITEM, text, tooltip: tooltip.slice(0, 256), tone: reviews > 0 ? 'warning' : 'neutral' })
        .catch(logFailure('status bar update failed'))
    }

    orca.panels.handle('tasks.get', async ({ force }) => {
      await restore()
      const now = clock()
      lastAsked = now
      const stale = now - snapshot.loadedAt >= (await refreshMs())
      if ((force && now - lastStart >= FORCE_GAP_MS) || (stale && !inflight)) void startLoad()
      // Nothing to show yet: wait for the first load (started here or by another caller) instead
      // of drawing an empty panel.
      if (snapshot.loadedAt === 0 && inflight) await inflight
      if (!inflight) snapshot = await withSessions(snapshot)
      return { ...snapshot, loading: inflight !== null }
    })

    orca.panels.handle('tasks.detail', async ({ repo, number, kind }) => {
      const slug = validSlug(repo)
      const [owner, name] = slug.split('/') as [string, string]
      const n = validNumber(number)
      const result = await deps.gh([
        'api', 'graphql',
        '-f', `query=${detailQuery(kind)}`,
        '-f', `owner=${owner}`,
        '-f', `name=${name}`,
        '-F', `number=${n}`
      ])
      return parseDetail(readGraphql(result), `${slug}#${n}`, kind)
    })

    orca.panels.handle('tasks.comment', async ({ repo, number, body }) => {
      const slug = validSlug(repo)
      const text = typeof body === 'string' ? body.trim() : ''
      if (!text) throw refused('The comment is empty', 'invalid_params')
      // The issues endpoint takes PR numbers too: a PR is an issue with code.
      const result = await deps.gh(['api', '--method', 'POST', `repos/${slug}/issues/${validNumber(number)}/comments`, '-f', `body=${text}`])
      if (result.missing) throw new Error(GH_MISSING)
      if (result.failed) throw failure(result, 'GitHub refused the comment')
      let url = ''
      try {
        url = (JSON.parse(result.out) as { html_url?: string }).html_url ?? ''
      } catch {
        url = ''
      }
      // The comment count changed; load again now rather than at the next interval.
      if (!inflight) void startLoad()
      return { url }
    })

    async function agentId(): Promise<string> {
      const chosen = await setting('agent')
      if (typeof chosen === 'string' && chosen.trim()) return chosen.trim()
      const { agents } = readCli<{ agents?: { id: string; default?: boolean }[] }>(await deps.orca(['agent', 'installed', '--json']))
      const id = (agents ?? []).find((agent) => agent.default)?.id ?? agents?.[0]?.id
      if (!id) throw new Error('Orca lists no installed agent to start.')
      return id
    }

    async function promptFor(mode: Mode, item: Item): Promise<string> {
      const custom = await setting(`${mode}Prompt`)
      const template = typeof custom === 'string' && custom.trim() ? custom : DEFAULT_PROMPTS[mode]
      return renderPrompt(template, item)
    }

    orca.panels.handle('tasks.session', async ({ repo, number, kind, mode, fresh }) => {
      await restore()
      const key = `${validSlug(repo)}#${validNumber(number)}`.toLowerCase()
      const list: Item[] = kind === 'pr' ? snapshot.prs : snapshot.issues
      const item = list.find((entry) => entry.key.toLowerCase() === key)
      if (!item) throw refused(`${repo}#${number} is not in the loaded list. Refresh and try again.`, 'conflict')
      if ((item.kind === 'pr') !== (mode !== 'fix')) throw refused(`Cannot ${mode} ${item.kind === 'pr' ? 'a pull request' : 'an issue'}.`, 'invalid_params')
      const target = (await readRepos()).find((entry) => entry.slug.toLowerCase() === item.repo.toLowerCase())
      if (!target) throw new Error(`${item.repo} is no longer an Orca project.`)
      if (starting.has(item.key)) throw refused('A session for this is already starting.', 'conflict')
      starting.add(item.key)
      try {
        const [agent, prompt] = await Promise.all([agentId(), promptFor(mode, item)])
        const current = (await withSessions(snapshot)).sessions[item.key]
        if (current && !fresh) {
          // The PR's branch is already checked out there, and git refuses a second checkout of it.
          readCli(await deps.orca(['agent', 'launch', '--worktree', current.workspaceId, '--agent', agent, '--prompt', prompt, '--json']))
          await orca.host.call('workspace.open', { workspaceId: current.workspaceId }).catch(logFailure(`could not show ${current.name}`))
          return { workspace: current.name, reused: true }
        }
        const inProject = (await workspaces()).filter((w) => w.projectId === target.projectId)
        const name = workspaceName(item, inProject.map((w) => w.name))
        const created = readCli<JsonValue>(
          await deps.orca([
            'worktree', 'create',
            '--repo', `id:${target.projectId}`,
            '--name', name,
            '--reference', item.url,
            '--no-parent',
            '--agent', agent,
            '--prompt', prompt,
            '--activate',
            '--json'
          ])
        )
        let path = createdPath(created)
        if (!path) path = (await workspaces()).find((w) => w.projectId === target.projectId && w.name === name)?.path ?? null
        if (path) {
          made = { ...made, [item.key]: path }
          orca.storage.set(SESSIONS_KEY, made).catch(logFailure('could not save sessions'))
        }
        publish(await withSessions(snapshot))
        return { workspace: name, reused: false }
      } finally {
        starting.delete(item.key)
      }
    })

    orca.panels.handle('tasks.openWorkspace', async ({ workspaceId }) => {
      await orca.host.call('workspace.open', { workspaceId })
      return { opened: true }
    })

    // Plugins cannot show a sidebar panel through the host API, but the `orca` CLI can. The key
    // differs between an installed copy and a development one, so it is looked up once.
    let pluginKey: string | null = null
    orca.commands.register(SHOW_PANEL_COMMAND, async () => {
      try {
        if (!pluginKey) {
          type Listed = { pluginKey?: string; status?: string; panels?: { id?: string }[] }
          const { plugins = [] } = readCli<{ plugins?: Listed[] }>(await deps.orca(['plugin', 'list', '--json']))
          const ours = plugins.filter((p) => p.pluginKey?.endsWith(`.${PLUGIN_ID}`) && p.panels?.some((panel) => panel.id === PANEL_ID))
          pluginKey = (ours.find((p) => p.status === 'running') ?? ours[0])?.pluginKey ?? null
          if (!pluginKey) return 'Orca does not list the Git Tasks plugin.'
        }
        readCli(await deps.orca(['plugin', 'open', pluginKey, '--panel', PANEL_ID, '--json']))
        return null
      } catch (error) {
        pluginKey = null
        return `Could not show the Git Tasks panel: ${message(error)}`
      }
    })

    orca.commands.register(REFRESH_COMMAND, async () => {
      await startLoad()
      return snapshot.errors[0] ?? `Loaded ${snapshot.prs.length} PRs and ${snapshot.issues.length} issues.`
    })

    // Background loads keep the status bar count current. While a panel shows, its own requests
    // drive loads at the refresh interval; otherwise one load per HIDDEN_REFRESH_MS.
    const tick = async (): Promise<void> => {
      await restore()
      const now = clock()
      if (inflight || now - lastAsked < VISIBLE_MS) return
      if (now - snapshot.loadedAt >= HIDDEN_REFRESH_MS) await startLoad()
      else updateStatus(snapshot)
    }
    const first = setTimeout(() => void tick(), STARTUP_DELAY_MS)
    const timer = setInterval(() => void tick(), TICK_MS)
    stopTimers = () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }
}

let stopTimers: (() => void) | null = null

export function deactivate(): void {
  stopTimers?.()
  stopTimers = null
}

export default createActivate(defaultDeps())
