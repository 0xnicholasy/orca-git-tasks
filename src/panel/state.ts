// What the panel knows and does: the worker's lists, the person's filters and read marks, and the
// actions. The views only read this and call it.
import { createStore, isBoolean, isNumber, isString, message, saveOnChange, savedObject, savedRecord } from '../ui/store'
import { inScope, matches, SCOPES, sortItems, SORTS, type Detail, type Item, type Mode, type Scope, type Snapshot, type SortKey } from '../github'
import '../protocol'

// Resource budget: Orca closes a hidden panel's page, so a hidden panel does nothing. A visible one
// asks the worker every POLL_MS; the worker answers from its cache and reads GitHub only when the
// refresh interval has passed.
const POLL_MS = 30_000

export type TabId = 'prs' | 'issues'

/** What an action on an item is doing, or how it went. */
export type Action = { busy: string | null; done: string | null; error: string | null }

type State = {
  snapshot: Snapshot | null
  error: string | null
  /** The person pressed Reload and the answer is not here yet. */
  reloading: boolean
  detail: { key: string; data: Detail | null; error: string | null; loading: boolean } | null
  /** By item, so work on one never blocks another or hides how it went. */
  actions: Record<string, Action>
  /** The open item as last seen, while its repo could not be read. */
  held: Item | null

  // Remembered between openings.
  tab: TabId
  query: string
  project: string
  sort: SortKey
  scope: Scope
  grouped: boolean
  collapsed: Record<string, boolean>
  /** Sections showing all their rows ("Show more"). */
  expanded: Record<string, boolean>
  hiddenRepos: string[]
  /** The item the detail view shows, by key; null shows the lists. */
  selected: string | null
  /** How far each view is scrolled: the tab's name, or an item's key. */
  scroll: Record<string, number>
  /** Item key: the `updatedAt` last seen, so later activity marks the row new. */
  seen: Record<string, number>
  seeded: boolean
  /** Unsent comments, by item, so one item's draft can never be posted on another. */
  drafts: Record<string, string>
}

export const store = createStore<State>({
  snapshot: null,
  error: null,
  reloading: false,
  detail: null,
  actions: {},
  held: null,
  tab: 'prs',
  query: '',
  project: '',
  sort: 'updated',
  scope: 'all',
  grouped: true,
  collapsed: {},
  expanded: {},
  hiddenRepos: [],
  selected: null,
  scroll: {},
  seen: {},
  seeded: false,
  drafts: {}
})

const VIEW_KEY = 'panel.view'
const SEEN_KEY = 'panel.seen'
const DRAFTS_KEY = 'panel.drafts'

const pickView = ({ tab, query, project, sort, scope, grouped, collapsed, expanded, hiddenRepos, selected, scroll }: State) => ({
  tab, query, project, sort, scope, grouped, collapsed, expanded, hiddenRepos, selected, scroll
})
const pickSeen = ({ seen, seeded }: State) => ({ seen, seeded })

/** Reads back what the person left. Anything malformed falls back to its default. */
async function restore(): Promise<void> {
  const [rawView, rawSeen, rawDrafts] = await Promise.all([VIEW_KEY, SEEN_KEY, DRAFTS_KEY].map((key) => orca.storage.get(key)))
  const view = savedObject(rawView)
  const marks = savedObject(rawSeen)
  store.set({
    tab: view.tab === 'issues' ? 'issues' : 'prs',
    query: isString(view.query) ? view.query : '',
    project: isString(view.project) ? view.project : '',
    sort: SORTS.find((sort) => sort.value === view.sort)?.value ?? 'updated',
    scope: SCOPES.find((scope) => scope.value === view.scope)?.value ?? 'all',
    grouped: view.grouped !== false,
    collapsed: savedRecord(view.collapsed, isBoolean),
    expanded: savedRecord(view.expanded, isBoolean),
    hiddenRepos: Array.isArray(view.hiddenRepos) ? view.hiddenRepos.filter(isString) : [],
    selected: isString(view.selected) ? view.selected : null,
    scroll: savedRecord(view.scroll, isNumber),
    seen: savedRecord(marks.seen, isNumber),
    seeded: marks.seeded === true,
    drafts: savedRecord(rawDrafts, isString)
  })
}

const itemsOf = (snapshot: Snapshot | null): Item[] => (snapshot ? [...snapshot.prs, ...snapshot.issues] : [])

export function findItem(state: State, key: string | null): Item | null {
  return key === null ? null : (itemsOf(state.snapshot).find((item) => item.key === key) ?? null)
}

/** The item the detail view shows. */
export const openItem = (state: State): Item | null => findItem(state, state.selected) ?? (state.held?.key === state.selected ? state.held : null)

function keepIf<T>(record: Record<string, T>, keep: (key: string) => boolean): Record<string, T> {
  const kept = Object.entries(record).filter(([key]) => keep(key))
  return kept.length === Object.keys(record).length ? record : Object.fromEntries(kept)
}

/** Draws a snapshot; on the very first one, every item counts as read so nothing starts new. */
function accept(next: Snapshot): void {
  const items = itemsOf(next)
  store.set((state) => {
    const patch: Partial<State> = { snapshot: next, held: items.some((item) => item.key === state.selected) ? null : openItem(state) }
    if (next.loadedAt === 0) return patch
    if (!state.seeded) return { ...patch, seeded: true, seen: Object.fromEntries(items.map((item) => [item.key, item.updatedAt])) }
    if (next.loading || next.errors.length > 0) return patch
    // Forget closed items so what is saved does not grow without end. An item missing from a repo that
    // failed, or whose list was cut short, may still be open.
    const live = new Set(items.map((item) => item.key))
    const partial = new Set([...next.truncated, ...next.repos.filter((repo) => repo.error).map((repo) => repo.slug)])
    const mayBeOpen = (key: string) => live.has(key) || partial.has(key.slice(0, key.lastIndexOf('#')))
    return {
      ...patch,
      seen: keepIf(state.seen, mayBeOpen),
      scroll: keepIf(state.scroll, (key) => key === 'prs' || key === 'issues' || mayBeOpen(key)),
      selected: state.selected !== null && mayBeOpen(state.selected) ? state.selected : null
    }
  })
}

let latestRequest = 0

export async function refresh(force = false): Promise<void> {
  const ticket = ++latestRequest
  if (force) store.set({ reloading: true })
  try {
    const next = await orca.plugin.request('tasks.get', { force }, { timeoutMs: 120_000 })
    if (ticket !== latestRequest) return
    accept(next)
    store.set({ error: null, reloading: false })
  } catch (reason) {
    if (ticket !== latestRequest) return
    store.set({ error: `Could not load from GitHub: ${message(reason)}`, reloading: false })
  }
}

export function isNew(state: State, item: Item): boolean {
  if (!state.seeded) return false
  const at = state.seen[item.key]
  return at === undefined || item.updatedAt > at
}

export function markSeen(items: readonly Item[]): void {
  store.set(({ seen }) => ({
    seen: { ...seen, ...Object.fromEntries(items.map((item) => [item.key, Math.max(item.updatedAt, Date.now())])) }
  }))
}

/** Only the newest load of a description counts: an older answer lacks the comment just posted. */
let latestDetail = 0

export async function loadDetail(item: Item): Promise<void> {
  const ticket = ++latestDetail
  const shown = store.get().detail
  store.set({ detail: { key: item.key, data: shown?.key === item.key ? shown.data : null, error: null, loading: true } })
  const show = (data: Detail | null, error: string | null) => {
    const { selected, detail } = store.get()
    if (ticket === latestDetail && selected === item.key) store.set({ detail: { key: item.key, data: data ?? (detail?.key === item.key ? detail.data : null), error, loading: false } })
  }
  try {
    show(await orca.plugin.request('tasks.detail', { repo: item.repo, number: item.number, kind: item.kind }, { timeoutMs: 60_000 }), null)
  } catch (reason) {
    show(null, message(reason))
  }
}

export function open(item: Item): void {
  store.set({ selected: item.key })
  markSeen([item])
  void loadDetail(item)
}

export function back(): void {
  // A session still starting keeps its line, so how it went is not lost.
  const { selected } = store.get()
  if (selected !== null) dismissAction(selected)
  store.set({ selected: null, detail: null })
}

/** Drops how an item's action went; one still running stays. */
export function dismissAction(key: string): void {
  store.set(({ actions }) => {
    const { [key]: action, ...others } = actions
    return { actions: action?.busy ? { ...others, [key]: { busy: action.busy, done: null, error: null } } : others }
  })
}

const setAction = (item: Item, action: Partial<Action>) =>
  store.set(({ actions }) => ({ actions: { ...actions, [item.key]: { busy: null, done: null, error: null, ...action } } }))

const BUSY: Record<Mode, string> = {
  checkout: 'Starting a check out session…',
  review: 'Starting a review session…',
  fix: 'Starting a fix session…'
}

export async function startSession(item: Item, mode: Mode, fresh = false): Promise<void> {
  if (store.get().actions[item.key]?.busy) return
  setAction(item, { busy: BUSY[mode] })
  try {
    const answer = await orca.plugin.request(
      'tasks.session',
      { repo: item.repo, number: item.number, kind: item.kind, mode, ...(fresh ? { fresh } : {}) },
      { timeoutMs: 120_000 }
    )
    setAction(item, { done: answer.reused ? `Started the agent in ${answer.workspace}.` : `Created ${answer.workspace} and started the agent there.` })
  } catch (reason) {
    setAction(item, { error: message(reason) })
  }
}

export async function openWorkspace(item: Item, workspaceId: string): Promise<void> {
  try {
    await orca.plugin.request('tasks.openWorkspace', { workspaceId })
  } catch (reason) {
    setAction(item, { busy: store.get().actions[item.key]?.busy ?? null, error: `Could not show the workspace: ${message(reason)}` })
  }
}

/** A draft outlives its item, which may be reopened, so the oldest go once there are this many. */
const MAX_DRAFTS = 50

export function setDraft(item: Item, text: string): void {
  store.set(({ drafts }) => {
    const { [item.key]: _, ...others } = drafts
    return { drafts: text ? Object.fromEntries([...Object.entries(others), [item.key, text]].slice(-MAX_DRAFTS)) : others }
  })
}

export async function postComment(item: Item): Promise<void> {
  const { drafts, actions } = store.get()
  const body = (drafts[item.key] ?? '').trim()
  if (!body || actions[item.key]?.busy) return
  setAction(item, { busy: 'Posting your comment…' })
  try {
    await orca.plugin.request('tasks.comment', { repo: item.repo, number: item.number, body })
    setDraft(item, '')
    setAction(item, { done: 'Comment posted.' })
    markSeen([item])
    if (store.get().selected === item.key) void loadDetail(item)
  } catch (reason) {
    setAction(item, { error: `Could not post the comment: ${message(reason)}` })
  }
}

/** Opens a web page in the browser. Text from GitHub names some of these, so only http(s) passes. */
export function openLink(url: string): void {
  const safe = webUrl(url)
  if (safe) void orca.shell?.openExternal(safe).catch((reason: unknown) => console.error(`Could not open the link: ${message(reason)}`))
}

/** The address when it is a plain web one, else null: no other scheme, no relative path, no sign-in part. */
export function webUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password ? parsed.href : null
  } catch {
    return null
  }
}

export const toggle = (field: 'collapsed' | 'expanded', id: string, on: boolean) =>
  store.set((state) => ({ [field]: { ...state[field], [id]: on } }) as Partial<State>)

export function toggleRepo(slug: string): void {
  const same = (other: string) => other.toLowerCase() === slug.toLowerCase()
  store.set(({ hiddenRepos }) => ({ hiddenRepos: hiddenRepos.some(same) ? hiddenRepos.filter((other) => !same(other)) : [...hiddenRepos, slug] }))
}

export const isHidden = (state: State, slug: string) => state.hiddenRepos.some((hidden) => hidden.toLowerCase() === slug.toLowerCase())

export function projectsOf(state: State): string[] {
  return [...new Set((state.snapshot?.repos ?? []).map((repo) => repo.project))].sort((a, b) => a.localeCompare(b))
}

/** The one project shown, or '' for all; a remembered project that is gone shows all. */
export const shownProject = (state: State) => (projectsOf(state).includes(state.project) ? state.project : '')

/** Sorts and scopes that only pull requests have fall back on the Issues tab. */
export const sortFor = (state: State, tab: TabId): SortKey => (tab === 'issues' && SORTS.find((sort) => sort.value === state.sort)?.prOnly ? 'updated' : state.sort)
export const scopeFor = (state: State, tab: TabId): Scope => (tab === 'issues' && state.scope === 'review' ? 'involved' : state.scope)

/** One tab's items after the filters and the search, in the chosen order. */
export function visibleItems(state: State, tab: TabId): Item[] {
  if (!state.snapshot) return []
  const { viewer } = state.snapshot
  const only = shownProject(state)
  const scope = scopeFor(state, tab)
  const kept = (state.snapshot[tab] as Item[]).filter(
    (item) => !isHidden(state, item.repo) && (only === '' || item.project === only) && inScope(item, scope, viewer) && matches(item, state.query)
  )
  return sortItems(kept, sortFor(state, tab))
}

export async function start(): Promise<void> {
  try {
    // Before anything is drawn or marked read, and saved again only if it could be read.
    await restore()
    saveOnChange(store, VIEW_KEY, pickView)
    saveOnChange(store, SEEN_KEY, pickSeen)
    saveOnChange(store, DRAFTS_KEY, (state) => state.drafts)
  } catch (reason) {
    console.error(`Could not read the saved view: ${message(reason)}`)
  }
  orca.plugin.on('tasks.changed', accept)
  let lastPoll = Date.now()
  const poll = () => {
    lastPoll = Date.now()
    void refresh()
  }
  setInterval(() => {
    if (document.visibilityState !== 'hidden') poll()
  }, POLL_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' && Date.now() - lastPoll >= POLL_MS) poll()
  })
  // The worker answers from its cache at once, so the first paint is usually the lists themselves.
  await Promise.race([refresh(), new Promise((resolve) => setTimeout(resolve, 100))])
}
