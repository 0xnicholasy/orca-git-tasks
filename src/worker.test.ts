// Runs the worker on a mock host, with fake gh, git and orca CLIs.
import { afterEach, assert, mockHost, mountWorker, test, type MockHostOptions } from 'orca/testing'
import type { Snapshot } from './github'
import { createActivate, deactivate, FORCE_GAP_MS, REFRESH_MINUTES, type Deps, type RunResult } from './worker'
import { NOW, RAW_ANSWER } from './fixtures'

type Call = { tool: 'gh' | 'git' | 'orca'; args: string[]; cwd?: string }

const PROJECTS = {
  projects: [
    { id: 'p-store', name: 'storefront', kind: 'git', hostId: 'local', path: '/code/storefront' },
    { id: 'p-api', name: 'api-server', kind: 'git', hostId: 'local', path: '/code/api-server' },
    { id: 'p-dot', name: 'dotfiles', kind: 'git', hostId: 'local', path: '/code/dotfiles' },
    { id: 'p-notes', name: 'notes', kind: 'folder', hostId: 'local', path: '/code/notes' },
    { id: 'p-mirror', name: 'mirror', kind: 'git', hostId: 'local', path: '/code/mirror' }
  ],
  truncated: false
}
const REMOTES: Record<string, string> = {
  '/code/storefront': 'git@github.com:acme/storefront.git',
  '/code/api-server': 'https://github.com/acme/api-server.git',
  '/code/dotfiles': 'https://github.com/me/dotfiles',
  '/code/mirror': 'https://gitlab.com/me/mirror.git'
}
const WORKSPACES = {
  workspaces: [
    { id: 'ws-main', kind: 'worktree', name: 'main', projectId: 'p-store', path: '/code/storefront', branch: 'main', hostId: 'local' },
    { id: 'ws-cart', kind: 'worktree', name: 'cart', projectId: 'p-store', path: '/ws/cart', branch: 'fix/cart-session', hostId: 'local' }
  ],
  truncated: false
}
const CAPABILITIES = ['workspace:read', 'workspace:write', 'storage:own', 'settings:own']

const ok = (out: string): RunResult => ({ out, err: '', failed: false })
const cli = (result: object): RunResult => ok(JSON.stringify({ ok: true, result }))
/** Lets loads the worker started without awaiting finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

type Fakes = { gh?: (args: string[]) => RunResult; orca?: (args: string[]) => RunResult | Promise<RunResult> }

function setup(fakes: Fakes = {}, host: MockHostOptions = {}) {
  const calls: Call[] = []
  let now = NOW
  const deps: Deps = {
    clock: () => now,
    gh: async (args) => {
      calls.push({ tool: 'gh', args })
      // gh exits 1 on partial data (the dotfiles repo is gone) and still prints it.
      return fakes.gh ? fakes.gh(args) : { out: JSON.stringify(RAW_ANSWER), err: 'gh: Could not resolve', failed: true }
    },
    git: async (args, cwd) => {
      calls.push({ tool: 'git', args, ...(cwd ? { cwd } : {}) })
      const url = cwd ? REMOTES[cwd] : undefined
      return url ? ok(`${url}\n`) : { out: '', err: 'no such remote', failed: true }
    },
    orca: async (args) => {
      calls.push({ tool: 'orca', args })
      if (fakes.orca) return fakes.orca(args)
      if (args[1] === 'installed') return cli({ agents: [{ id: 'codex' }, { id: 'claude', default: true }] })
      if (args[0] === 'worktree') return cli({ worktree: { id: 'w1', path: '/ws/new' } })
      return cli({})
    }
  }
  const mock = mockHost({
    capabilities: CAPABILITIES,
    ...host,
    results: { 'project.list': PROJECTS, 'workspace.list': WORKSPACES, 'workspace.open': { opened: true }, 'statusBar.update': { ok: true }, ...host.results }
  })
  return {
    calls,
    host: mock,
    count: (tool: Call['tool']) => calls.filter((call) => call.tool === tool).length,
    advance: (ms: number) => void (now += ms),
    mount: () => mountWorker({ default: createActivate(deps), deactivate }, { host: mock })
  }
}

afterEach(() => deactivate())

test('the first request waits for GitHub; later ones answer from memory until the interval passes', async () => {
  const t = setup()
  const worker = await t.mount()
  const first = await worker.request('tasks.get', {})
  assert.equal(first.viewer, 'me')
  assert.deepEqual(first.prs.map((pr) => pr.key), ['acme/storefront#412', 'acme/api-server#88'])
  assert.deepEqual(first.repos.map((repo) => repo.slug), ['acme/storefront', 'acme/api-server', 'me/dotfiles'])
  assert.equal(first.repos[2]?.error, "Could not resolve to a Repository with the name 'me/dotfiles'.")
  assert.deepEqual(first.sessions, { 'acme/storefront#412': { workspaceId: 'ws-cart', name: 'cart', path: '/ws/cart' } })
  assert.equal(first.loading, false)

  // One GraphQL request for the three GitHub repos; folder and GitLab projects are left out.
  assert.equal(t.count('gh'), 1)
  assert.match(t.calls.find((call) => call.tool === 'gh')?.args[3] ?? '', /r2: repository\(owner: "me", name: "dotfiles"\)/)
  assert.ok(!t.calls.some((call) => call.cwd === '/code/notes'))
  assert.deepEqual(t.host.callsOf('statusBar.update').at(-1), {
    id: 'summary',
    text: '2 PRs',
    tooltip: '2 open PRs and 1 open issues across 3 repos. Click to show the panel.',
    tone: 'neutral'
  })
  assert.ok(worker.posts.some((post) => post.event === 'tasks.changed'))
  const saved = t.host.data().storage.snapshot as Snapshot | undefined
  assert.equal(saved?.prs.length, 2)

  t.advance(60_000)
  await worker.request('tasks.get', {})
  assert.equal(t.count('gh'), 1)

  // Refresh presses close together load once.
  await worker.request('tasks.get', { force: true })
  t.advance(FORCE_GAP_MS - 1)
  await worker.request('tasks.get', { force: true })
  await settle()
  assert.equal(t.count('gh'), 2)

  // Past the interval, a plain request loads in the background; a second one does not load again.
  t.advance(REFRESH_MINUTES * 60_000)
  await worker.request('tasks.get', {})
  await worker.request('tasks.get', {})
  await settle()
  assert.equal(t.count('gh'), 3)
  // Remotes are cached: one `get-url origin` per git project, plus `remote -v` for the GitLab one.
  assert.equal(t.count('git'), 5)
})

test('without gh the panel gets an install hint and nothing is saved', async () => {
  const t = setup({ gh: () => ({ out: '', err: '', failed: true, missing: true }) })
  const worker = await t.mount()
  const answer = await worker.request('tasks.get', {})
  assert.equal(answer.prs.length, 0)
  assert.match(answer.errors[0] ?? '', /\(gh\) was not found/)
  assert.equal(t.host.data().storage.snapshot, undefined)
  assert.equal((t.host.callsOf('statusBar.update').at(-1) as { text: string }).text, 'Git Tasks')
})

test('a PR session reuses the workspace already on its branch', async () => {
  const t = setup()
  const worker = await t.mount()
  await worker.request('tasks.get', {})
  const answer = await worker.request('tasks.session', { repo: 'acme/storefront', number: 412, kind: 'pr', mode: 'review' })
  assert.deepEqual(answer, { workspace: 'cart', reused: true })
  const launch = t.calls.find((call) => call.tool === 'orca' && call.args[1] === 'launch')
  assert.deepEqual(launch?.args.slice(0, 7), ['agent', 'launch', '--worktree', 'ws-cart', '--agent', 'claude', '--prompt'])
  const prompt = launch?.args[7] ?? ''
  assert.match(prompt, /gh pr checkout 412/)
  assert.match(prompt, /https:\/\/github\.com\/acme\/storefront\/pull\/412/)
  // Titles and bodies never reach the agent's prompt.
  assert.ok(!prompt.includes('keep the cart'))
  assert.deepEqual(t.host.callsOf('workspace.open').at(-1), { workspaceId: 'ws-cart' })
  assert.ok(!t.calls.some((call) => call.args[0] === 'worktree'))
})

test('an issue session creates a linked workspace with the agent and remembers it', async () => {
  const t = setup()
  const worker = await t.mount()
  await worker.request('tasks.get', {})
  const answer = await worker.request('tasks.session', { repo: 'acme/storefront', number: 415, kind: 'issue', mode: 'fix' })
  assert.deepEqual(answer, { workspace: 'issue-415', reused: false })
  const create = t.calls.find((call) => call.tool === 'orca' && call.args[0] === 'worktree')
  assert.deepEqual(create?.args.slice(0, 12), [
    'worktree', 'create',
    '--repo', 'id:p-store',
    '--name', 'issue-415',
    '--reference', 'https://github.com/acme/storefront/issues/415',
    '--no-parent',
    '--agent', 'claude',
    '--prompt'
  ])
  assert.match(create?.args[12] ?? '', /^Fix GitHub issue #415 in acme\/storefront/)
  assert.deepEqual(create?.args.slice(13), ['--activate', '--json'])
  assert.deepEqual(t.host.data().storage.sessions, { 'acme/storefront#415': '/ws/new' })
})

test('the agent and prompt settings replace the defaults', async () => {
  const t = setup({}, {
    settings: { agent: 'codex', reviewPrompt: '/review-pr {number}' },
    results: { 'workspace.list': { workspaces: [], truncated: false } }
  })
  const worker = await t.mount()
  await worker.request('tasks.get', {})
  await worker.request('tasks.session', { repo: 'acme/storefront', number: 412, kind: 'pr', mode: 'review' })
  const create = t.calls.find((call) => call.tool === 'orca' && call.args[0] === 'worktree')
  assert.deepEqual(create?.args.slice(9, 13), ['--agent', 'codex', '--prompt', '/review-pr 412'])
  assert.ok(!t.calls.some((call) => call.args[1] === 'installed'))
})

test('sessions refuse a wrong mode, an unknown item and a second press while starting', async () => {
  let release: (() => void) | null = null
  const t = setup({
    orca: async (args) => {
      if (args[1] === 'installed') return cli({ agents: [{ id: 'claude', default: true }] })
      await new Promise<void>((resolve) => (release = resolve))
      return cli({ path: '/ws/pr-88' })
    }
  })
  const worker = await t.mount()
  await worker.request('tasks.get', {})
  await assert.rejects(worker.request('tasks.session', { repo: 'acme/storefront', number: 415, kind: 'issue', mode: 'review' }), /Cannot review an issue/)
  await assert.rejects(worker.request('tasks.session', { repo: 'acme/storefront', number: 999, kind: 'pr', mode: 'review' }), /not in the loaded list/)
  await assert.rejects(worker.request('tasks.session', { repo: 'acme/storefront', number: -1, kind: 'pr', mode: 'review' }), /Not an item number/)
  const first = worker.request('tasks.session', { repo: 'acme/api-server', number: 88, kind: 'pr', mode: 'checkout' })
  while (!release) await settle()
  await assert.rejects(worker.request('tasks.session', { repo: 'acme/api-server', number: 88, kind: 'pr', mode: 'review' }), /already starting/)
  ;(release as () => void)()
  // PR 88 comes from a fork, so its branch name says nothing about local workspaces: a new one.
  assert.deepEqual(await first, { workspace: 'pr-88', reused: false })
})

test('comments go to the issues endpoint; empty text and bad repos are refused', async () => {
  const t = setup({
    gh: (args) =>
      args[1] === '--method'
        ? ok('{"html_url":"https://github.com/acme/storefront/issues/415#issuecomment-1"}')
        : { out: JSON.stringify(RAW_ANSWER), err: '', failed: true }
  })
  const worker = await t.mount()
  const answer = await worker.request('tasks.comment', { repo: 'acme/storefront', number: 415, body: '  Looks fixed on main.  ' })
  assert.deepEqual(answer, { url: 'https://github.com/acme/storefront/issues/415#issuecomment-1' })
  const post = t.calls.find((call) => call.args[1] === '--method')
  assert.deepEqual(post?.args, ['api', '--method', 'POST', 'repos/acme/storefront/issues/415/comments', '-f', 'body=Looks fixed on main.'])
  await assert.rejects(worker.request('tasks.comment', { repo: 'acme/storefront', number: 415, body: '   ' }), /empty/)
  await assert.rejects(worker.request('tasks.comment', { repo: '../x', number: 415, body: 'hi' }), /Not a GitHub repo/)
  await assert.rejects(worker.request('tasks.comment', { repo: 'acme/..', number: 415, body: 'hi' }), /Not a GitHub repo/)
  assert.equal(t.calls.filter((call) => call.args[1] === '--method').length, 1)
  await settle()
})

test('detail sends the repo and number as GraphQL variables', async () => {
  const t = setup({
    gh: (args) =>
      args.some((arg) => arg.startsWith('owner='))
        ? ok(JSON.stringify({ data: { repository: { issue: { body: 'Steps', comments: { totalCount: 0, nodes: [] } } } } }))
        : { out: JSON.stringify(RAW_ANSWER), err: '', failed: true }
  })
  const worker = await t.mount()
  const detail = await worker.request('tasks.detail', { repo: 'acme/storefront', number: 415, kind: 'issue' })
  assert.deepEqual(detail, { key: 'acme/storefront#415', body: 'Steps', notes: [], total: 0, checks: [] })
  const call = t.calls.find((c) => c.args.some((arg) => arg.startsWith('owner=')))
  assert.deepEqual(call?.args.slice(4), ['-f', 'owner=acme', '-f', 'name=storefront', '-F', 'number=415'])
})

test('the show-panel command opens the running copy by its plugin key', async () => {
  const t = setup({
    orca: (args) =>
      args[1] === 'list'
        ? cli({ plugins: [{ pluginKey: 'local.git-tasks', status: 'running', panels: [{ id: 'tasks' }] }, { pluginKey: 'other.thing', status: 'running', panels: [{ id: 'tasks' }] }] })
        : cli({})
  })
  const worker = await t.mount()
  assert.equal(await worker.command('gitTasks.showPanel'), null)
  assert.deepEqual(t.calls.at(-1)?.args, ['plugin', 'open', 'local.git-tasks', '--panel', 'tasks', '--json'])
})

test('a caller that arrives during the first load waits for it too', async () => {
  const t = setup()
  const worker = await t.mount()
  const [first, second] = await Promise.all([worker.request('tasks.get', {}), worker.request('tasks.get', {})])
  assert.equal(first.prs.length, 2)
  assert.equal(second.prs.length, 2)
  assert.equal(t.count('gh'), 1)
})

test('remembered workspaces of closed items are dropped; those of repos that failed stay', async () => {
  const t = setup({}, {
    storage: {
      sessions: {
        'acme/storefront#415': '/ws/issue-415',
        'acme/api-server#300': '/ws/closed',
        // The fixture's storefront list is cut at 51 PRs, so #301 may still be open.
        'acme/storefront#301': '/ws/older',
        'me/dotfiles#3': '/ws/issue-3'
      }
    }
  })
  const worker = await t.mount()
  await worker.request('tasks.get', {})
  await settle()
  assert.deepEqual(t.host.data().storage.sessions, {
    'acme/storefront#415': '/ws/issue-415',
    'acme/storefront#301': '/ws/older',
    'me/dotfiles#3': '/ws/issue-3'
  })
})

test('another fix workspace for an issue gets a name of its own', async () => {
  const t = setup({}, {
    storage: { sessions: { 'acme/storefront#415': '/ws/issue-415' } },
    results: {
      'workspace.list': {
        workspaces: [...WORKSPACES.workspaces, { id: 'ws-415', kind: 'worktree', name: 'issue-415', projectId: 'p-store', path: '/ws/issue-415', branch: 'me/issue-415', hostId: 'local' }],
        truncated: false
      }
    }
  })
  const worker = await t.mount()
  const first = await worker.request('tasks.get', {})
  assert.equal(first.sessions['acme/storefront#415']?.name, 'issue-415')
  const answer = await worker.request('tasks.session', { repo: 'acme/storefront', number: 415, kind: 'issue', mode: 'fix', fresh: true })
  assert.deepEqual(answer, { workspace: 'issue-415-2', reused: false })
  const create = t.calls.find((call) => call.tool === 'orca' && call.args[0] === 'worktree')
  assert.equal(create?.args[5], 'issue-415-2')
})
