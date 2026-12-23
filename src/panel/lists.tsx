import { useId, useRef, useState } from 'react'
import { LuArrowUpDown, LuCheckCheck, LuCircleDot, LuExternalLink, LuFolderOpen, LuGitBranch, LuGitPullRequest, LuListFilter, LuMessageSquare, LuRefreshCw } from 'react-icons/lu'
import { byProject, SCOPES, SORTS, type Item } from '../github'
import { Button, Callout, Chip, Empty, IconButton, LoadingRows, Row, RowAction, SearchField, Section, ShowMore, Tabs, UnreadDot } from '../ui/controls'
import { useListNav, useSearchKey } from '../ui/list-nav'
import { MenuBack, MenuButton, MenuCheck, MenuGroup, MenuOpens, MenuPage, MenuRadio, MenuSeparator } from '../ui/menu'
import { useStore } from '../ui/store'
import { agoLabel, useNow } from '../ui/time'
import { ItemIcon, Size, states, States } from './item'
import { useSavedScroll } from '../ui/scroll'
import { dismissAction, isHidden, isNew, markSeen, open, openLink, openWorkspace, projectsOf, refresh, scopeFor, shownProject, sortFor, store, toggle, toggleRepo, visibleItems, type TabId } from './state'

/** Rows per project section before "Show more", so many projects fit. */
const PROJECT_PAGE = 5
/** Rows in the one-list view before "Show more". */
const LIST_PAGE = 30

const NOUN: Record<TabId, string> = { prs: 'pull requests', issues: 'issues' }

export function Lists() {
  const state = useStore(store)
  const now = useNow()
  const panelId = useId()
  const scroller = useRef<HTMLDivElement>(null)
  const { snapshot, error, tab } = state
  const ready = snapshot !== null && snapshot.repos.length > 0
  useSavedScroll(store, scroller, tab, ready)
  useListNav(scroller)
  useSearchKey()

  const shown = { prs: visibleItems(state, 'prs'), issues: visibleItems(state, 'issues') }
  const unread = [...(snapshot?.prs ?? []), ...(snapshot?.issues ?? [])].filter((item) => isNew(state, item))
  const unreadIn = (id: TabId) => shown[id].filter((item) => isNew(state, item)).length
  const busy = state.reloading || snapshot?.loading === true

  return (
    <div className="panel">
      <header className="header">
        <div className="toolbar">
          <SearchField label="Search" placeholder="Title, #number, author, branch" value={state.query} onChange={(query) => store.set({ query })} />
          {ready ? <FilterMenu /> : null}
          {ready ? <SortMenu /> : null}
          <IconButton icon={LuRefreshCw} label={busy ? 'Loading from GitHub' : 'Reload from GitHub'} busy={busy} onClick={() => void refresh(true)} />
        </div>
        {ready ? (
          <Tabs
            label="Pull requests or issues"
            panelId={panelId}
            value={tab}
            options={[
              { value: 'prs', label: 'Pull requests', count: shown.prs.length, unread: unreadIn('prs') },
              { value: 'issues', label: 'Issues', count: shown.issues.length, unread: unreadIn('issues') }
            ]}
            onChange={(next) => store.set({ tab: next })}
          />
        ) : null}
      </header>
      <main ref={scroller} id={panelId} className="scroll" {...(ready ? { role: 'tabpanel', 'aria-labelledby': `${panelId}-${tab}` } : {})}>
        <Messages />
        {ready ? <ActiveFilters /> : null}
        {ready ? (
          <TabBody items={shown[tab]} tab={tab} now={now} />
        ) : snapshot !== null && snapshot.loadedAt > 0 ? (
          <Empty icon={LuGitPullRequest} title="No GitHub projects in Orca">
            Add a Git project whose remote is on github.com.
          </Empty>
        ) : error === null && (snapshot === null || snapshot.loading || snapshot.errors.length === 0) ? (
          <LoadingRows label="Loading pull requests and issues" />
        ) : null}
      </main>
      {snapshot && snapshot.loadedAt > 0 ? (
        <footer className="footer">
          <span className="footer-note truncate">Updated {agoLabel(snapshot.loadedAt, now)}</span>
          {unread.length > 0 ? (
            <Button variant="ghost" icon={LuCheckCheck} onClick={() => markSeen(unread)}>
              {`Mark ${unread.length} as read`}
            </Button>
          ) : null}
        </footer>
      ) : null}
    </div>
  )
}

/** Problems that left something out, and how an action ended after its item was closed. */
function Messages() {
  const state = useStore(store)
  const { snapshot, error } = state
  const errors = [...(error ? [error] : []), ...(snapshot?.errors ?? [])]
  const actions = Object.entries(state.actions)
  const truncated = snapshot?.truncated ?? []
  if (errors.length === 0 && truncated.length === 0 && actions.length === 0) return null
  return (
    <div className="messages">
      {actions.map(([key, { busy, done, error: failed }]) => (
        <Callout key={key} tone={failed ? 'bad' : 'muted'} {...(busy && !failed ? {} : { onDismiss: () => dismissAction(key) })}>
          {`${key.slice(key.lastIndexOf('#'))}: ${failed ?? done ?? busy}`}
        </Callout>
      ))}
      {errors.length > 0 ? (
        <Callout
          tone="bad"
          action={
            <Button className="slim" onClick={() => void refresh(true)}>
              Try again
            </Button>
          }
        >
          {errors.join('\n').split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
        </Callout>
      ) : null}
      {truncated.length > 0 ? <Callout tone="warn">{`Only the 50 most recently updated pull requests and issues are shown for ${truncated.join(', ')}.`}</Callout> : null}
    </div>
  )
}

function ActiveFilters() {
  const state = useStore(store)
  const project = shownProject(state)
  const scope = scopeFor(state, state.tab)
  if (project === '' && scope === 'all') return null
  return (
    <div className="chips">
      {project !== '' ? (
        <Chip label="Show all projects" onRemove={() => store.set({ project: '' })}>
          {project}
        </Chip>
      ) : null}
      {scope !== 'all' ? (
        <Chip label="Show everyone’s" onRemove={() => store.set({ scope: 'all' })}>
          {SCOPES.find((option) => option.value === scope)?.label}
        </Chip>
      ) : null}
    </div>
  )
}

function FilterMenu() {
  const state = useStore(store)
  const active = shownProject(state) !== '' || scopeFor(state, state.tab) !== 'all' || state.hiddenRepos.length > 0
  return (
    <MenuButton icon={LuListFilter} label="Filter" active={active}>
      <FilterPages />
    </MenuButton>
  )
}

function FilterPages() {
  const state = useStore(store)
  const [page, setPage] = useState<'main' | 'project' | 'repos'>('main')
  const { tab } = state
  const repos = [...(state.snapshot?.repos ?? [])].sort((a, b) => a.slug.localeCompare(b.slug))
  const projects = projectsOf(state)
  const project = shownProject(state)
  const failing = repos.filter((repo) => repo.error).length
  const visible = repos.filter((repo) => !isHidden(state, repo.slug)).length

  if (page === 'project') {
    return (
      <MenuPage key="project">
        <MenuBack onSelect={() => setPage('main')}>Project</MenuBack>
        <MenuRadio checked={project === ''} onSelect={() => store.set({ project: '' })}>
          All projects
        </MenuRadio>
        {projects.map((name) => (
          <MenuRadio key={name} checked={project === name} onSelect={() => store.set({ project: name })}>
            {name}
          </MenuRadio>
        ))}
      </MenuPage>
    )
  }
  if (page === 'repos') {
    return (
      <MenuPage key="repos">
        <MenuBack onSelect={() => setPage('main')}>Repos</MenuBack>
        {repos.map((repo) => (
          <MenuCheck
            key={repo.slug}
            checked={!isHidden(state, repo.slug)}
            note={repo.error ?? `${repo.prs} pull ${repo.prs === 1 ? 'request' : 'requests'}, ${repo.issues} ${repo.issues === 1 ? 'issue' : 'issues'}`}
            problem={repo.error !== undefined}
            onToggle={() => toggleRepo(repo.slug)}
          >
            {repo.slug}
          </MenuCheck>
        ))}
      </MenuPage>
    )
  }
  return (
    <MenuPage key="main">
      <MenuGroup label="Show">
        {SCOPES.filter((option) => tab === 'prs' || !option.prOnly).map((option) => (
          <MenuRadio key={option.value} checked={scopeFor(state, tab) === option.value} onSelect={() => store.set({ scope: option.value })}>
            {option.label}
          </MenuRadio>
        ))}
      </MenuGroup>
      <MenuSeparator />
      {projects.length > 1 ? (
        <MenuOpens value={project || 'All'} onSelect={() => setPage('project')}>
          Project
        </MenuOpens>
      ) : null}
      <MenuOpens value={failing > 0 ? `${failing} failed` : `${visible} of ${repos.length}`} problem={failing > 0} onSelect={() => setPage('repos')}>
        Repos
      </MenuOpens>
    </MenuPage>
  )
}

function SortMenu() {
  const state = useStore(store)
  const { tab, grouped } = state
  const sort = sortFor(state, tab)
  return (
    <MenuButton icon={LuArrowUpDown} label="Sort" active={sort !== 'updated' || !grouped}>
      <MenuPage>
        <MenuGroup label="Sort by">
          {SORTS.filter((option) => tab === 'prs' || !option.prOnly).map((option) => (
            <MenuRadio key={option.value} checked={sort === option.value} onSelect={() => store.set({ sort: option.value })}>
              {option.label}
            </MenuRadio>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuCheck checked={grouped} onToggle={() => store.set({ grouped: !grouped })}>
          Group by project
        </MenuCheck>
      </MenuPage>
    </MenuButton>
  )
}

function TabBody({ items, tab, now }: { items: Item[]; tab: TabId; now: number }) {
  const state = useStore(store)
  const project = shownProject(state)
  if (items.length === 0) {
    const icon = tab === 'prs' ? LuGitPullRequest : LuCircleDot
    const filtered = state.query.trim() !== '' || scopeFor(state, tab) !== 'all' || project !== '' || state.hiddenRepos.length > 0
    const repos = state.snapshot?.repos.length ?? 0
    return filtered ? (
      <Empty icon={icon} title={`No ${NOUN[tab]} match`} action={<Button onClick={() => store.set({ query: '', scope: 'all', project: '', hiddenRepos: [] })}>Clear filters</Button>} />
    ) : (
      <Empty icon={icon} title={`No open ${NOUN[tab]}`}>
        {repos === 1 ? 'Nothing is waiting in your repo.' : `Nothing is waiting in your ${repos} repos.`}
      </Empty>
    )
  }
  if (!state.grouped || project !== '') return <ItemRows items={items} id={`list:${tab}`} page={LIST_PAGE} withProject={project === ''} now={now} />
  return byProject(items).map((group) => {
    const id = `${tab}:${group.project}`
    const unread = group.items.filter((item) => isNew(state, item)).length
    return (
      <Section
        key={id}
        title={group.project}
        extra={
          <>
            {unread > 0 ? <UnreadDot label={`${unread} new`} /> : null}
            {group.items.length}
          </>
        }
        open={state.collapsed[id] !== true}
        onToggle={() => toggle('collapsed', id, state.collapsed[id] !== true)}
      >
        <ItemRows items={group.items} id={id} page={PROJECT_PAGE} withProject={false} now={now} />
      </Section>
    )
  })
}

function ItemRows({ items, id, page, withProject, now }: { items: Item[]; id: string; page: number; withProject: boolean; now: number }) {
  const { expanded } = useStore(store)
  const all = expanded[id] === true
  const shown = all ? items : items.slice(0, page)
  return (
    <>
      <ul className="rows">
        {shown.map((item) => (
          <ItemRow key={item.key} item={item} withProject={withProject} now={now} />
        ))}
      </ul>
      <ShowMore hidden={items.length - shown.length} open={all && items.length > page} onToggle={() => toggle('expanded', id, !all)} />
    </>
  )
}

function ItemRow({ item, withProject, now }: { item: Item; withProject: boolean; now: number }) {
  const state = useStore(store)
  const session = state.snapshot?.sessions[item.key]
  const notes = states(item, state.snapshot?.viewer ?? null)
  const unread = isNew(state, item)
  return (
    <Row
      id={item.key}
      icon={<ItemIcon item={item} viewer={state.snapshot?.viewer ?? null} />}
      title={item.title}
      strong={unread}
      at={item.updatedAt}
      now={now}
      onOpen={() => open(item)}
      actions={
        <>
          {session ? <RowAction icon={LuFolderOpen} label={`Open workspace ${session.name}`} onClick={() => void openWorkspace(item, session.workspaceId)} /> : null}
          <RowAction icon={LuExternalLink} label="Open on GitHub" onClick={() => openLink(item.url)} />
        </>
      }
      trailing={unread ? <UnreadDot label="New. Mark as read" onClick={() => markSeen([item])} /> : null}
    >
      <span className="row-line">
        <span>#{item.number}</span>
        {item.kind === 'pr' && item.draft ? <span>Draft</span> : null}
        {withProject ? <span className="truncate">{item.project}</span> : null}
        <span className="truncate">{item.author}</span>
        {item.kind === 'pr' ? <Size pr={item} /> : null}
        {item.comments > 0 ? (
          <span className="with-icon" role="img" aria-label={`${item.comments} ${item.comments === 1 ? 'comment' : 'comments'}`}>
            <LuMessageSquare aria-hidden="true" />
            {item.comments}
          </span>
        ) : null}
      </span>
      {notes.length > 0 || session ? (
        <span className="row-line can-wrap">
          <States list={notes} />
          {session ? (
            <span className="state">
              <LuGitBranch aria-hidden="true" />
              <span className="truncate">{session.name}</span>
            </span>
          ) : null}
        </span>
      ) : null}
    </Row>
  )
}
