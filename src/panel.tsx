// Open pull requests and issues across every Orca project, in Orca's sidebar look: a row per item
// with its state on the second line, a detail view with the actions, and the comment box.
import {
  atom,
  Box,
  Button,
  Callout,
  Checkbox,
  Collapsible,
  EmptyState,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  shell,
  Skeleton,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  Textarea,
  update,
  type PanelContext,
  type Tone
} from 'orca'
import {
  byProject,
  EMPTY,
  inScope,
  matches,
  reviewRequested,
  SCOPES,
  sizeLabel,
  sortItems,
  SORTS,
  type Detail,
  type Issue,
  type Item,
  type Mode,
  type Pr,
  type Scope,
  type Snapshot,
  type SortKey
} from './github'
import './protocol'

// Resource budget: a hidden panel does nothing. A visible one asks the worker every POLL_MS; the
// worker answers from its cache and reads GitHub only when the refresh interval has passed.
const POLL_MS = 30_000
const TICK_MS = 1000
/** Rows per project section before "Show more", so many projects fit. */
export const PROJECT_PAGE = 5
/** Rows in the one-list view before "Show more". */
export const LIST_PAGE = 30
/** Orca refuses a text over 16 KiB; long bodies are cut and finish on GitHub. */
export const BODY_LIMIT = 12_000
export const NOTE_LIMIT = 3_000

type Tab = 'prs' | 'issues'
const ALL = '*'

const snapshot = atom<Snapshot | null>(null)
const error = atom<string | null>(null)
const tab = atom<Tab>('tab', 'prs', { persist: 'plugin' })
const query = atom('query', '', { persist: 'plugin' })
const project = atom('project', '', { persist: 'plugin' })
const sortKey = atom<SortKey>('sort', 'updated', { persist: 'plugin' })
const scope = atom<Scope>('scope', 'all', { persist: 'plugin' })
const grouped = atom('grouped', true, { persist: 'plugin' })
const collapsed = atom<Record<string, boolean>>('collapsed', { repos: true }, { persist: 'plugin' })
const hiddenRepos = atom<string[]>('hiddenRepos', [], { persist: 'plugin' })
/** Item key: the `updatedAt` last seen, so later activity marks the row New. */
const seen = atom<Record<string, number>>('seen', {}, { persist: 'plugin' })
const seeded = atom('seeded', false, { persist: 'plugin' })
const expanded = atom<Record<string, boolean>>({})
/** The item the detail view shows, by key; null shows the lists. */
const selected = atom<string | null>(null)
const detail = atom<{ key: string; data: Detail | null; error: string | null } | null>(null)
const draft = atom('draft', '', { persist: 'plugin' })
const action = atom<{ key: string; busy: string | null; done: string | null; error: string | null } | null>(null)

// A rejected request can carry any thrown value.
function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

let closed: AbortSignal | null = null
let latestRequest = 0

/** Draws a snapshot; on the very first one, every item counts as read so nothing starts New. */
export function accept(next: Snapshot): void {
  if (closed?.aborted) return
  set(snapshot, next)
  const items: Item[] = [...next.prs, ...next.issues]
  if (!read(seeded) && next.loadedAt > 0) {
    set(seen, Object.fromEntries(items.map((item) => [item.key, item.updatedAt])))
    set(seeded, true)
  } else if (next.loadedAt > 0 && !next.loading && next.errors.length === 0) {
    // Forget closed items so the record does not grow without end.
    const live = new Set(items.map((item) => item.key))
    const marks = read(seen)
    if (Object.keys(marks).some((key) => !live.has(key))) {
      set(seen, Object.fromEntries(Object.entries(marks).filter(([key]) => live.has(key))))
    }
  }
}

export async function refresh(force = false): Promise<void> {
  const ticket = ++latestRequest
  try {
    const next = await plugin.request('tasks.get', { force }, { timeoutMs: 120_000 })
    if (ticket !== latestRequest || closed?.aborted) return
    accept(next)
    if (read(error) !== null) set(error, null)
  } catch (reason) {
    if (ticket !== latestRequest || closed?.aborted) return
    set(error, `Could not load from GitHub: ${message(reason)}`)
  }
}

export function isNew(item: Item): boolean {
  if (!read(seeded)) return false
  const at = read(seen)[item.key]
  return at === undefined || item.updatedAt > at
}

function markSeen(items: readonly Item[]): void {
  update(seen, (marks) => {
    const next = { ...marks }
    for (const item of items) next[item.key] = Math.max(item.updatedAt, Date.now())
    return next
  })
}

function find(key: string | null): Item | null {
  if (!key) return null
  const data = read(snapshot) ?? EMPTY
  return [...data.prs, ...data.issues].find((item) => item.key === key) ?? null
}

async function loadDetail(item: Item): Promise<void> {
  set(detail, { key: item.key, data: read(detail)?.key === item.key ? (read(detail)?.data ?? null) : null, error: null })
  try {
    const data = await plugin.request('tasks.detail', { repo: item.repo, number: item.number, kind: item.kind }, { timeoutMs: 60_000 })
    if (read(selected) === item.key) set(detail, { key: item.key, data, error: null })
  } catch (reason) {
    if (read(selected) === item.key) set(detail, { key: item.key, data: null, error: message(reason) })
  }
}

export function open(item: Item): void {
  set(selected, item.key)
  set(action, null)
  markSeen([item])
  void loadDetail(item)
}

function back(): void {
  set(selected, null)
  set(detail, null)
  set(action, null)
}

const BUSY: Record<Mode, string> = {
  checkout: 'Starting a check out session…',
  review: 'Starting a review session…',
  fix: 'Starting a fix session…'
}

export async function startSession(item: Item, mode: Mode, fresh = false): Promise<void> {
  if (read(action)?.busy) return
  set(action, { key: item.key, busy: BUSY[mode], done: null, error: null })
  try {
    const answer = await plugin.request(
      'tasks.session',
      { repo: item.repo, number: item.number, kind: item.kind, mode, ...(fresh ? { fresh } : {}) },
      { timeoutMs: 120_000 }
    )
    set(action, {
      key: item.key,
      busy: null,
      error: null,
      done: answer.reused ? `Started the agent in ${answer.workspace}.` : `Created ${answer.workspace} and started the agent there.`
    })
  } catch (reason) {
    set(action, { key: item.key, busy: null, done: null, error: message(reason) })
  }
}

async function openWorkspace(item: Item, workspaceId: string): Promise<void> {
  try {
    await plugin.request('tasks.openWorkspace', { workspaceId })
  } catch (reason) {
    set(action, { key: item.key, busy: null, done: null, error: `Could not show the workspace: ${message(reason)}` })
  }
}

export async function postComment(item: Item): Promise<void> {
  const body = read(draft).trim()
  if (!body || read(action)?.busy) return
  set(action, { key: item.key, busy: 'Posting your comment…', done: null, error: null })
  try {
    await plugin.request('tasks.comment', { repo: item.repo, number: item.number, body })
    set(draft, '')
    set(action, { key: item.key, busy: null, done: 'Comment posted.', error: null })
    markSeen([item])
    void loadDetail(item)
  } catch (reason) {
    set(action, { key: item.key, busy: null, done: null, error: `Could not post the comment: ${message(reason)}` })
  }
}

export function setup(ctx: PanelContext): void {
  closed = ctx.signal
  ctx.subscriptions.push(plugin.on('tasks.changed', accept))
  let wasVisible = read(ctx.visible)
  let lastPoll = Date.now()
  const timer = setInterval(() => {
    const visible = read(ctx.visible)
    const now = Date.now()
    if (visible && (!wasVisible || now - lastPoll >= POLL_MS)) {
      lastPoll = now
      void refresh()
    }
    wasVisible = visible
  }, TICK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
  void refresh()
}

/** What a row shows on its second line: checks, review, draft, conflicts and New, in Orca's tones. */
export function states(item: Item, viewer: string | null, fresh: boolean): { text: string; tone: Tone | 'muted' }[] {
  const out: { text: string; tone: Tone | 'muted' }[] = []
  if (fresh) out.push({ text: '● New', tone: 'accent' })
  if (item.kind === 'pr') {
    if (item.checks === 'failure') out.push({ text: '● Checks failing', tone: 'danger' })
    else if (item.checks === 'pending') out.push({ text: '● Checks running', tone: 'warning' })
    else if (item.checks === 'success') out.push({ text: '● Checks pass', tone: 'success' })
    if (item.mergeable === 'conflict') out.push({ text: 'Conflicts', tone: 'danger' })
    if (item.draft) out.push({ text: 'Draft', tone: 'muted' })
    else if (reviewRequested(item, viewer)) out.push({ text: 'Your review', tone: 'warning' })
    else if (item.review === 'approved') out.push({ text: 'Approved', tone: 'success' })
    else if (item.review === 'changes') out.push({ text: 'Changes requested', tone: 'danger' })
  }
  return out
}

/** "webapp-frontend · alice · +12 −3": where the item lives and who opened it. */
export function metaLine(item: Item, withProject: boolean): string {
  const parts = [`#${item.number}`]
  if (withProject) parts.push(item.project)
  parts.push(item.author)
  if (item.kind === 'pr') parts.push(sizeLabel(item))
  if (item.comments > 0) parts.push(`${item.comments} ${item.comments === 1 ? 'comment' : 'comments'}`)
  return parts.join(' · ')
}

function Tokens({ list }: { list: { text: string; tone: Tone | 'muted' }[] }) {
  if (list.length === 0) return null
  return (
    <Row gap="sm" wrap>
      {list.map((token) => (
        <Box key={token.text} shrink={false}>
          {token.tone === 'muted' ? (
            <Text size="xs" muted>
              {token.text}
            </Text>
          ) : (
            <Text size="xs" tone={token.tone}>
              {token.text}
            </Text>
          )}
        </Box>
      ))}
    </Row>
  )
}

function ItemRow({ item, withProject }: { item: Item; withProject: boolean }) {
  const data = read(snapshot) ?? EMPTY
  const fresh = isNew(item)
  const session = data.sessions[item.key]
  return (
    <ListItem onPress={() => open(item)}>
      <Stack gap="none">
        <Row justify="between" gap="sm">
          <Box grow minWidth={0}>
            <Text weight={fresh ? 'semibold' : 'regular'} truncate>
              {item.title}
            </Text>
          </Box>
          <Box shrink={false}>
            <Text size="xs" muted>
              <RelativeTime at={item.updatedAt} format="short" />
            </Text>
          </Box>
        </Row>
        <Tokens list={states(item, data.viewer, fresh)} />
        <Row gap="xs">
          {session ? (
            <Box shrink={false}>
              <Text size="xs" tone="accent">{`⎇ ${session.name}`}</Text>
            </Box>
          ) : null}
          <Box grow minWidth={0}>
            <Text size="xs" muted truncate>
              {metaLine(item, withProject)}
            </Text>
          </Box>
        </Row>
      </Stack>
    </ListItem>
  )
}

function ShowMore({ id, hidden, isOpen }: { id: string; hidden: number; isOpen: boolean }) {
  if (hidden <= 0 && !isOpen) return null
  return (
    <Row>
      <Button variant="ghost" size="xs" onPress={() => update(expanded, (state) => ({ ...state, [id]: !isOpen }))}>
        {isOpen ? 'Show less' : `Show ${hidden} more`}
      </Button>
    </Row>
  )
}

function ItemList({ items, id, page, withProject }: { items: Item[]; id: string; page: number; withProject: boolean }) {
  const more = read(expanded)[id] === true
  const shown = more ? items : items.slice(0, page)
  return (
    <Stack gap="xs">
      <List label={id}>
        {shown.map((item) => (
          <ItemRow key={item.key} item={item} withProject={withProject} />
        ))}
      </List>
      <ShowMore id={id} hidden={items.length - shown.length} isOpen={more} />
    </Stack>
  )
}

/** The items of one tab after the project, scope and search filters, in the chosen order. */
export function visibleItems<T extends Item>(items: readonly T[], kind: Tab): T[] {
  const data = read(snapshot) ?? EMPTY
  const hidden = new Set(read(hiddenRepos).map((slug) => slug.toLowerCase()))
  const only = read(project)
  const text = read(query)
  const wanted = effectiveScope(kind)
  const kept = items.filter(
    (item) => !hidden.has(item.repo.toLowerCase()) && (only === '' || item.project === only) && inScope(item, wanted, data.viewer) && matches(item, text)
  )
  return sortItems(kept, effectiveSort(kind))
}

function effectiveSort(kind: Tab): SortKey {
  const key = read(sortKey)
  return kind === 'issues' && SORTS.find((sort) => sort.value === key)?.prOnly ? 'updated' : key
}

function effectiveScope(kind: Tab): Scope {
  const value = read(scope)
  return kind === 'issues' && value === 'review' ? 'involved' : value
}

function TabBody({ items, kind }: { items: Item[]; kind: Tab }) {
  const data = read(snapshot) ?? EMPTY
  const noun = kind === 'prs' ? 'pull requests' : 'issues'
  if (items.length === 0) {
    const filtered = read(query) || read(scope) !== 'all' || read(project) !== ''
    return (
      <EmptyState
        icon={kind === 'prs' ? 'branch' : 'bug'}
        title={filtered ? `No ${noun} match` : `No open ${noun}`}
        description={filtered ? 'Change the filters or the search.' : `Across ${data.repos.length} ${data.repos.length === 1 ? 'repo' : 'repos'}.`}
      />
    )
  }
  if (!read(grouped) || read(project) !== '') {
    return <ItemList items={items} id={`list:${kind}`} page={LIST_PAGE} withProject={read(project) === ''} />
  }
  return (
    <Stack gap="sm">
      {byProject(items).map((group) => {
        const id = `${kind}:${group.project}`
        const fresh = group.items.filter(isNew).length
        return (
          <Collapsible
            key={id}
            title={`${group.project}  ${group.items.length}`}
            {...(fresh > 0 ? { description: `${fresh} new` } : {})}
            open={read(collapsed)[id] !== true}
            onChange={(isOpen) => update(collapsed, (state) => ({ ...state, [id]: !isOpen }))}
          >
            <ItemList items={group.items} id={id} page={PROJECT_PAGE} withProject={false} />
          </Collapsible>
        )
      })}
    </Stack>
  )
}

function Filters({ kind }: { kind: Tab }) {
  const data = read(snapshot) ?? EMPTY
  const projects = [...new Set(data.repos.map((repo) => repo.project))].sort((a, b) => a.localeCompare(b))
  const only = projects.includes(read(project)) ? read(project) : ''
  return (
    <Stack gap="xs">
      {projects.length > 1 ? (
        <Row gap="xs">
          <Box grow minWidth={0}>
            <Select
              label="Project"
              labelHidden
              value={only || ALL}
              options={[{ value: ALL, label: 'All projects' }, ...projects.map((name) => ({ value: name, label: name }))]}
              onChange={(value) => set(project, value === ALL ? '' : value)}
            />
          </Box>
          {only === '' ? (
            <IconButton
              icon={read(grouped) ? 'layers' : 'folder'}
              label={read(grouped) ? 'Show as one list' : 'Group by project'}
              variant="ghost"
              size="sm"
              onPress={() => set(grouped, !read(grouped))}
            />
          ) : null}
        </Row>
      ) : null}
      <Row gap="xs">
        <Box grow minWidth={0}>
          <Select
            label="Sort"
            labelHidden
            value={effectiveSort(kind)}
            options={SORTS.filter((sort) => kind === 'prs' || !sort.prOnly).map(({ value, label }) => ({ value, label }))}
            onChange={(value) => set(sortKey, value as SortKey)}
          />
        </Box>
        <Box grow minWidth={0}>
          <Select
            label="Show"
            labelHidden
            value={effectiveScope(kind)}
            options={SCOPES.filter((option) => kind === 'prs' || !option.prOnly).map(({ value, label }) => ({ value, label }))}
            onChange={(value) => set(scope, value as Scope)}
          />
        </Box>
      </Row>
    </Stack>
  )
}

function Repos() {
  const data = read(snapshot) ?? EMPTY
  if (data.repos.length === 0) return null
  const hidden = new Set(read(hiddenRepos).map((slug) => slug.toLowerCase()))
  const failing = data.repos.filter((repo) => repo.error).length
  return (
    <Collapsible
      title={`Repos  ${data.repos.length - hidden.size}/${data.repos.length}`}
      {...(failing > 0 ? { description: `${failing} could not load` } : {})}
      open={read(collapsed).repos !== true}
      onChange={(isOpen) => update(collapsed, (state) => ({ ...state, repos: !isOpen }))}
    >
      <Stack gap="xs">
        {[...data.repos]
          .sort((a, b) => a.slug.localeCompare(b.slug))
          .map((repo) => (
            <Checkbox
              key={repo.slug}
              label={repo.slug}
              description={repo.error ? repo.error : `${repo.prs} PRs · ${repo.issues} issues`}
              checked={!hidden.has(repo.slug.toLowerCase())}
              onChange={(shown) =>
                update(hiddenRepos, (list) =>
                  shown ? list.filter((slug) => slug.toLowerCase() !== repo.slug.toLowerCase()) : [...list, repo.slug]
                )
              }
            />
          ))}
      </Stack>
    </Collapsible>
  )
}

/** GitHub bodies carry HTML comments from templates and can pass Orca's 16 KiB text limit. */
export function cleanBody(body: string, limit: number): string {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').trim()
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}\n\n… continued on GitHub.` : text
}

function checksLine(data: Detail): string {
  const count = (state: string) => data.checks.filter((check) => check.state === state).length
  const parts = [
    [count('failure'), 'failing'],
    [count('pending'), 'running'],
    [count('success'), 'passing'],
    [count('skipped'), 'skipped']
  ] as const
  return parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(' · ')
}

function prFacts(pr: Pr, data: Detail | null) {
  const items: { label: string; value: string; code?: boolean; tone?: Tone }[] = [
    { label: 'Branch', value: `${pr.head} → ${pr.base}`, code: true },
    { label: 'Changes', value: `${sizeLabel(pr)} in ${pr.files} ${pr.files === 1 ? 'file' : 'files'}` }
  ]
  if (data && data.checks.length > 0) {
    items.push({ label: 'Checks', value: checksLine(data), tone: data.checks.some((c) => c.state === 'failure') ? 'danger' : 'neutral' })
  }
  if (pr.reviewers.length > 0) items.push({ label: 'Reviewers', value: pr.reviewers.join(', ') })
  if (pr.assignees.length > 0) items.push({ label: 'Assignees', value: pr.assignees.join(', ') })
  if (pr.labels.length > 0) items.push({ label: 'Labels', value: pr.labels.join(', ') })
  return items
}

function issueFacts(issue: Issue) {
  const items: { label: string; value: string }[] = []
  if (issue.assignees.length > 0) items.push({ label: 'Assignees', value: issue.assignees.join(', ') })
  if (issue.labels.length > 0) items.push({ label: 'Labels', value: issue.labels.join(', ') })
  return items
}

function Actions({ item }: { item: Item }) {
  const data = read(snapshot) ?? EMPTY
  const session = data.sessions[item.key]
  const state = read(action)
  const mine = state?.key === item.key ? state : null
  const busy = !!mine?.busy
  return (
    <Stack gap="xs" align="stretch">
      {session ? (
        <Button variant="solid" tone="accent" icon="folder" disabled={busy} onPress={() => openWorkspace(item, session.workspaceId)}>
          {`Open workspace ${session.name}`}
        </Button>
      ) : null}
      {item.kind === 'pr' ? (
        <Row gap="xs">
          <Box grow minWidth={0}>
            <Button
              variant={session ? 'outline' : 'solid'}
              icon="branch"
              disabled={busy}
              tooltip={session ? `Start an agent in ${session.name} that checks the PR out and summarises it` : 'New workspace with an agent that checks the PR out and summarises it'}
              onPress={() => startSession(item, 'checkout')}
            >
              Check out
            </Button>
          </Box>
          <Box grow minWidth={0}>
            <Button
              variant="outline"
              icon="search"
              disabled={busy}
              tooltip={session ? `Start a reviewing agent in ${session.name}` : 'New workspace with an agent that checks the PR out and reviews it'}
              onPress={() => startSession(item, 'review')}
            >
              Review
            </Button>
          </Box>
        </Row>
      ) : (
        <Button
          variant={session ? 'outline' : 'solid'}
          icon="wrench"
          disabled={busy}
          tooltip="New workspace with an agent that fixes the issue and opens a pull request"
          onPress={() => startSession(item, 'fix', !!session)}
        >
          {session ? 'Fix in another workspace' : 'Fix with an agent'}
        </Button>
      )}
      <Button variant="ghost" icon="open-external" onPress={() => shell.openExternal(item.url)}>
        Open on GitHub
      </Button>
      {mine?.busy ? (
        <Row gap="xs">
          <Spinner label={mine.busy} labelHidden />
          <Text size="sm" muted>
            {mine.busy}
          </Text>
        </Row>
      ) : null}
      {mine?.done ? <Callout tone="success">{mine.done}</Callout> : null}
      {mine?.error ? <Callout tone="danger">{mine.error}</Callout> : null}
    </Stack>
  )
}

function DetailView({ item }: { item: Item }) {
  const data = read(snapshot) ?? EMPTY
  const loaded = read(detail)
  const info = loaded?.key === item.key ? loaded : null
  const facts = item.kind === 'pr' ? prFacts(item, info?.data ?? null) : issueFacts(item)
  const notes = info?.data?.notes ?? []
  const total = info?.data?.total ?? item.comments
  const busy = !!read(action)?.busy
  const body = info?.data ? cleanBody(info.data.body, BODY_LIMIT) : ''
  return (
    <Stack gap="md">
      <Row gap="xs" justify="between">
        <Button variant="ghost" size="sm" icon="collapse" onPress={back}>
          Back
        </Button>
        <IconButton icon="refresh" label="Reload this item" variant="ghost" size="sm" onPress={() => loadDetail(item)} />
      </Row>
      <Stack gap="xs">
        <Text weight="semibold">{item.title}</Text>
        <Text size="xs" muted>
          {`${item.repo} #${item.number} · ${item.author} · opened `}
          <RelativeTime at={item.createdAt} format="short" />
          {' · updated '}
          <RelativeTime at={item.updatedAt} format="short" />
        </Text>
        <Tokens list={states(item, data.viewer, false)} />
      </Stack>
      <Actions item={item} />
      {facts.length > 0 ? <KeyValue label="Details" items={facts} /> : null}
      {info?.error ? <Callout tone="danger">{`Could not load the details: ${info.error}`}</Callout> : null}
      {!info?.data && !info?.error ? <Skeleton lines={4} label="Loading the description" /> : null}
      {item.kind === 'pr' && info?.data && info.data.checks.length > 0 ? (
        <Collapsible
          title={`Checks  ${info.data.checks.length}`}
          description={checksLine(info.data)}
          open={read(collapsed).checks === false}
          onChange={(isOpen) => update(collapsed, (state) => ({ ...state, checks: !isOpen }))}
        >
          <Stack gap="xs">
            {info.data.checks.map((check, i) => (
              <Text key={`${check.name}:${i}`} size="xs" tone={check.state === 'failure' ? 'danger' : check.state === 'pending' ? 'warning' : check.state === 'success' ? 'success' : 'neutral'}>
                {`● ${check.name}`}
              </Text>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      {info?.data ? body ? <Markdown content={body} /> : <Text muted>No description.</Text> : null}
      {info?.data ? (
        <Collapsible
          title={`Comments  ${total}`}
          open={read(collapsed).comments !== true}
          onChange={(isOpen) => update(collapsed, (state) => ({ ...state, comments: !isOpen }))}
        >
          <Stack gap="md">
            {total > notes.length ? (
              <Row>
                <Button variant="ghost" size="xs" icon="open-external" onPress={() => shell.openExternal(item.url)}>
                  {`${total - notes.length} older on GitHub`}
                </Button>
              </Row>
            ) : null}
            {notes.map((note, i) => (
              <Stack key={`${note.url}:${i}`} gap="xs">
                <Text size="xs" muted>
                  {`${note.author}${note.state && note.state !== 'COMMENTED' ? ` · ${note.state.toLowerCase().replace(/_/g, ' ')}` : ''} · `}
                  <RelativeTime at={note.at} format="short" />
                </Text>
                {note.body.trim() ? <Markdown content={cleanBody(note.body, NOTE_LIMIT)} /> : null}
              </Stack>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      <Stack gap="xs">
        <Textarea
          label="Comment"
          labelHidden
          placeholder="Leave a comment (Cmd+Enter to post)"
          rows={3}
          value={read(draft)}
          disabled={busy}
          onChange={(value) => set(draft, value)}
          onSubmit={() => postComment(item)}
        />
        <Row justify="end">
          <Button size="sm" disabled={busy || read(draft).trim() === ''} onPress={() => postComment(item)}>
            Comment
          </Button>
        </Row>
      </Stack>
    </Stack>
  )
}

export default function Panel() {
  const data = read(snapshot)
  const problem = read(error)
  const current = find(read(selected))
  if (current) return <DetailView item={current} />

  const prs = data ? visibleItems(data.prs, 'prs') : []
  const issues = data ? visibleItems(data.issues, 'issues') : []
  const fresh = data ? [...data.prs, ...data.issues].filter(isNew) : []
  const errors = [...(problem ? [problem] : []), ...(data?.errors ?? [])]

  return (
    <Stack gap="md">
      <Row gap="xs">
        <Box grow minWidth={0}>
          <Input
            label="Search"
            labelHidden
            type="search"
            placeholder="Search title, #number, author, branch"
            value={read(query)}
            onChange={(value) => set(query, value)}
          />
        </Box>
        {data?.loading ? (
          <Spinner label="Loading from GitHub" labelHidden />
        ) : (
          <IconButton icon="refresh" label="Reload from GitHub" variant="ghost" size="sm" onPress={() => refresh(true)} />
        )}
      </Row>
      {errors.length > 0 ? (
        <Callout tone="danger" title="GitHub">
          {errors.join('\n')}
        </Callout>
      ) : null}
      {data && data.truncated.length > 0 ? (
        <Callout tone="warning">{`Showing the 50 most recently updated per kind in ${data.truncated.join(', ')}.`}</Callout>
      ) : null}
      {data === null && !problem ? <Skeleton lines={8} label="Loading pull requests and issues" /> : null}
      {data !== null && data.loadedAt > 0 && data.repos.length === 0 ? (
        <EmptyState icon="branch" title="No GitHub projects in Orca" description="Add a Git project whose remote is on github.com." />
      ) : null}
      {data !== null && data.repos.length > 0 ? (
        <Tabs label="Pull requests or issues" value={read(tab)} onChange={(value) => set(tab, value === 'issues' ? 'issues' : 'prs')}>
          <Tab value="prs" label={`Pull requests  ${prs.length}`}>
            <Stack gap="sm">
              <Filters kind="prs" />
              <TabBody items={prs} kind="prs" />
            </Stack>
          </Tab>
          <Tab value="issues" label={`Issues  ${issues.length}`}>
            <Stack gap="sm">
              <Filters kind="issues" />
              <TabBody items={issues} kind="issues" />
            </Stack>
          </Tab>
        </Tabs>
      ) : null}
      {data !== null && data.repos.length > 0 ? <Repos /> : null}
      {data && data.loadedAt > 0 ? (
        <Row justify="between" gap="xs">
          <Text size="xs" muted>
            {'Updated '}
            <RelativeTime at={data.loadedAt} format="short" />
          </Text>
          {fresh.length > 0 ? (
            <Button variant="ghost" size="xs" onPress={() => markSeen(fresh)}>
              {`Mark ${fresh.length} as read`}
            </Button>
          ) : null}
        </Row>
      ) : null}
    </Stack>
  )
}
