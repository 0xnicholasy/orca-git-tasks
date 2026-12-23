import { useEffect, useRef, type ReactNode } from 'react'
import { LuArrowLeft, LuBan, LuCircleCheck, LuCircleX, LuClock, LuExternalLink, LuFolderOpen, LuGitBranch, LuRefreshCw, LuScanSearch, LuWrench } from 'react-icons/lu'
import type { CheckRun, Detail, Item, Note } from '../github'
import { Button, Callout, IconButton, LoadingRows, Section, Spinner, type Tone } from '../ui/controls'
import { useStore } from '../ui/store'
import { fullDate, shortAge, useNow } from '../ui/time'
import { allStates, Size, States } from './item'
import { Body, cleanBody } from './markdown'
import { useSavedScroll } from '../ui/scroll'
import { useFocusKept } from '../ui/list-nav'
import { back, dismissAction, loadDetail, openLink, openWorkspace, postComment, setDraft, startSession, store, toggle } from './state'

const BODY_LIMIT = 12_000
const NOTE_LIMIT = 3_000

export function DetailView({ item }: { item: Item }) {
  const state = useStore(store)
  const now = useNow()
  const scroller = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const info = state.detail?.key === item.key ? state.detail : null
  const data = info?.data ?? null
  useSavedScroll(store, scroller, item.key, data !== null)
  useFocusKept(heading)

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    // The page was closed and opened again on this item.
    if (store.get().detail?.key !== item.key) void loadDetail(item)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if ((event.target as HTMLElement).matches('textarea')) (event.target as HTMLElement).blur()
      else leave(item)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [item.key])

  const body = data ? cleanBody(data.body, BODY_LIMIT) : ''
  const notes = allStates(item, state.snapshot?.viewer ?? null)

  return (
    <div className="panel">
      <header className="header detail-bar">
        <IconButton icon={LuArrowLeft} label="Back" onClick={() => leave(item)} />
        <span className="detail-place truncate">
          <span className="truncate">{item.repo}</span> #{item.number}
        </span>
        <IconButton icon={LuRefreshCw} label="Reload" busy={info?.loading === true && data !== null} onClick={() => void loadDetail(item)} />
        <IconButton icon={LuExternalLink} label="Open on GitHub" onClick={() => openLink(item.url)} />
      </header>
      <main ref={scroller} className="scroll detail">
        <h2 ref={heading} tabIndex={-1} className="detail-title">
          {item.title}
        </h2>
        <p className="detail-facts">
          <span>{item.author}</span>
          <span data-tip={fullDate(item.createdAt)}>opened {shortAge(item.createdAt, now)} ago</span>
          <span data-tip={fullDate(item.updatedAt)}>updated {shortAge(item.updatedAt, now)} ago</span>
        </p>
        {notes.length > 0 ? (
          <p className="detail-states">
            <States list={notes} />
          </p>
        ) : null}
        <Actions item={item} />
        <Facts item={item} />
        {info?.error ? (
          <Callout
            tone="bad"
            action={
              <Button className="slim" onClick={() => void loadDetail(item)}>
                Try again
              </Button>
            }
          >
            {`Could not load the details: ${info.error}`}
          </Callout>
        ) : null}
        {!data && !info?.error ? <LoadingRows label="Loading the description" rows={3} /> : null}
        {data && data.checks.length > 0 ? <Checks checks={data.checks} open={state.collapsed.checks === false} /> : null}
        {data ? body ? <Body text={body} /> : <p className="quiet">No description.</p> : null}
        {data ? <Comments item={item} data={data} now={now} open={state.collapsed.comments !== true} /> : null}
      </main>
      <Composer item={item} />
    </div>
  )
}

/** Back to the list, with focus on the row that was open. */
function leave(item: Item): void {
  back()
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(item.key)}"] [data-nav]`)?.focus({ preventScroll: true }))
}

function Actions({ item }: { item: Item }) {
  const { snapshot, actions } = useStore(store)
  const session = snapshot?.sessions[item.key]
  const mine = actions[item.key]
  const busy = !!mine?.busy
  const first = session ? 'outline' : 'primary'
  return (
    <div className="actions">
      {session ? (
        <Button variant="primary" icon={LuFolderOpen} disabled={busy} onClick={() => void openWorkspace(item, session.workspaceId)}>
          {`Open workspace ${session.name}`}
        </Button>
      ) : null}
      {item.kind === 'pr' ? (
        <div className="action-pair">
          <Button
            variant={first}
            icon={LuGitBranch}
            disabled={busy}
            tip={session ? `Start an agent in ${session.name} that checks the PR out and summarises it` : 'New workspace with an agent that checks the PR out and summarises it'}
            onClick={() => void startSession(item, 'checkout')}
          >
            Check out
          </Button>
          <Button
            icon={LuScanSearch}
            disabled={busy}
            tip={session ? `Start a reviewing agent in ${session.name}` : 'New workspace with an agent that checks the PR out and reviews it'}
            onClick={() => void startSession(item, 'review')}
          >
            Review
          </Button>
        </div>
      ) : (
        <Button
          variant={first}
          icon={LuWrench}
          disabled={busy}
          tip="New workspace with an agent that fixes the issue and opens a pull request"
          onClick={() => void startSession(item, 'fix', !!session)}
        >
          {session ? 'Fix in another workspace' : 'Fix with an agent'}
        </Button>
      )}
      {mine?.busy ? (
        <p className="busy" role="status">
          <Spinner />
          {mine.busy}
        </p>
      ) : null}
      {mine?.done ? (
        <Callout tone="muted" onDismiss={() => dismissAction(item.key)}>
          {mine.done}
        </Callout>
      ) : null}
      {mine?.error ? (
        <Callout tone="bad" onDismiss={() => dismissAction(item.key)}>
          {mine.error}
        </Callout>
      ) : null}
    </div>
  )
}

function Facts({ item }: { item: Item }) {
  const rows: [string, ReactNode][] = []
  if (item.kind === 'pr') {
    rows.push([
      'Branch',
      <span className="mono" key="branch">
        {item.head} → {item.base}
      </span>
    ])
    rows.push([
      'Changes',
      <span key="changes">
        <Size pr={item} coloured /> in {item.files} {item.files === 1 ? 'file' : 'files'}
      </span>
    ])
    if (item.reviewers.length > 0) rows.push(['Reviewers', item.reviewers.join(', ')])
  }
  if (item.assignees.length > 0) rows.push(['Assignees', item.assignees.join(', ')])
  if (item.labels.length > 0) rows.push(['Labels', item.labels.join(', ')])
  if (rows.length === 0) return null
  return (
    <dl className="facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const CHECK: Record<CheckRun['state'], { word: string; tone: Tone; icon: typeof LuClock }> = {
  failure: { word: 'failing', tone: 'bad', icon: LuCircleX },
  pending: { word: 'running', tone: 'working', icon: LuClock },
  success: { word: 'passing', tone: 'ok', icon: LuCircleCheck },
  skipped: { word: 'skipped', tone: 'muted', icon: LuBan }
}
const CHECK_ORDER = ['failure', 'pending', 'success', 'skipped'] as const

function Checks({ checks, open }: { checks: CheckRun[]; open: boolean }) {
  const counts = CHECK_ORDER.map((state) => ({ state, n: checks.filter((check) => check.state === state).length })).filter(({ n }) => n > 0)
  return (
    <Section
      title="Checks"
      extra={counts.map(({ state, n }) => {
        const { icon: Icon, tone, word } = CHECK[state]
        return (
          <span key={state} className="with-icon" role="img" aria-label={`${n} ${word}`}>
            <Icon aria-hidden="true" className={`tone-${tone}`} />
            {n}
          </span>
        )
      })}
      tip={counts.map(({ state, n }) => `${n} ${CHECK[state].word}`).join(', ')}
      open={open}
      onToggle={() => toggle('collapsed', 'checks', open)}
    >
      <ul className="checks">
        {checks.map((check, i) => {
          const { icon: Icon, tone, word } = CHECK[check.state]
          return (
            <li key={`${check.name}:${i}`}>
              <Icon className={`tone-${tone}`} role="img" aria-label={word} />
              <span className="truncate" data-tip={check.name}>
                {check.name}
              </span>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

const REVIEW: Record<string, { text: string; tone: Tone }> = {
  APPROVED: { text: 'approved', tone: 'ok' },
  CHANGES_REQUESTED: { text: 'requested changes', tone: 'bad' },
  DISMISSED: { text: 'review dismissed', tone: 'muted' },
  PENDING: { text: 'review pending', tone: 'muted' }
}

function Comments({ item, data, now, open }: { item: Item; data: Detail; now: number; open: boolean }) {
  if (data.total === 0) return null
  const older = data.total - data.notes.length
  return (
    <Section title="Comments" extra={data.total} open={open} onToggle={() => toggle('collapsed', 'comments', open)}>
      {older > 0 ? (
        <Button variant="ghost" icon={LuExternalLink} className="older" onClick={() => openLink(item.url)}>
          {`${older} older on GitHub`}
        </Button>
      ) : null}
      <ul className="notes">
        {data.notes.map((note, i) => (
          <Comment key={`${note.url}:${i}`} note={note} now={now} />
        ))}
      </ul>
    </Section>
  )
}

function Comment({ note, now }: { note: Note; now: number }) {
  const review = note.state ? REVIEW[note.state] : undefined
  const text = cleanBody(note.body, NOTE_LIMIT)
  return (
    <li className="note">
      <p className="note-head">
        <span className="note-author truncate">{note.author}</span>
        {review ? <span className={`tone-${review.tone}`}>{review.text}</span> : null}
        <span className="row-age" data-tip={fullDate(note.at)}>
          {shortAge(note.at, now)}
        </span>
      </p>
      {text ? <Body text={text} /> : null}
    </li>
  )
}

const MAC = /Mac/.test(navigator.platform)

function Composer({ item }: { item: Item }) {
  const { drafts, actions } = useStore(store)
  const text = drafts[item.key] ?? ''
  const busy = !!actions[item.key]?.busy
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault()
        void postComment(item)
      }}
    >
      <textarea
        aria-label="Comment"
        placeholder="Leave a comment"
        rows={1}
        value={text}
        readOnly={busy}
        onChange={(event) => setDraft(item, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void postComment(item)
          }
        }}
      />
      <Button type="submit" variant="primary" disabled={busy || text.trim() === ''} tip={`Post on GitHub (${MAC ? '⌘↩' : 'Ctrl+Enter'})`}>
        Comment
      </Button>
    </form>
  )
}
