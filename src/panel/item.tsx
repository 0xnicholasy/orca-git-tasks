// How an item's state looks: its icon and the short states beside it, shared by the row and the detail view.
import type { IconType } from 'react-icons'
import { LuCheck, LuCircleDot, LuCircleX, LuClock, LuEye, LuGitPullRequest, LuGitPullRequestDraft, LuMessageSquareWarning, LuTriangleAlert } from 'react-icons/lu'
import { StateText, type Tone } from '../ui/controls'
import { reviewRequested, type Checks, type Item, type Pr } from '../github'

export type ItemState = { text: string; tone: Tone; icon?: IconType }

const CHECKS: Record<Exclude<Checks, null>, { text: string; tone: Tone }> = {
  failure: { text: 'Checks failing', tone: 'bad' },
  pending: { text: 'Checks running', tone: 'working' },
  success: { text: 'Checks pass', tone: 'ok' }
}

/** The icon takes the colour of what matters most: the first state, else the checks, which its label also says. */
export function ItemIcon({ item, viewer }: { item: Item; viewer: string | null }) {
  if (item.kind === 'issue') return <LuCircleDot className="tone-ok" role="img" aria-label="Open issue" />
  const checks = item.checks ? CHECKS[item.checks] : null
  const tone = item.draft ? 'muted' : (states(item, viewer)[0]?.tone ?? checks?.tone ?? 'muted')
  const kind = item.draft ? 'Draft pull request' : 'Pull request'
  const label = checks ? `${kind}, ${checks.text.toLowerCase()}` : kind
  const Icon = item.draft ? LuGitPullRequestDraft : LuGitPullRequest
  return <Icon className={`tone-${tone}`} role="img" aria-label={label} />
}

/** What a pull request waits for, the person's own part first, or that it is ready. Passing checks are the icon's to say. */
export function states(item: Item, viewer: string | null): ItemState[] {
  if (item.kind === 'issue') return []
  const out: ItemState[] = []
  const asked = !item.draft && reviewRequested(item, viewer)
  if (asked) out.push({ text: 'Your review', tone: 'question', icon: LuEye })
  if (item.checks === 'failure') out.push({ ...CHECKS.failure, icon: LuCircleX })
  if (item.checks === 'pending') out.push({ ...CHECKS.pending, icon: LuClock })
  if (item.mergeable === 'conflict') out.push({ text: 'Conflicts', tone: 'bad', icon: LuTriangleAlert })
  if (!item.draft && !asked) {
    if (item.review === 'approved') out.push({ text: 'Approved', tone: 'ok', icon: LuCheck })
    else if (item.review === 'changes') out.push({ text: 'Changes requested', tone: 'bad', icon: LuMessageSquareWarning })
  }
  return out
}

/** Everything the detail view says about a pull request's state, passing checks and draft included. */
export function allStates(item: Item, viewer: string | null): ItemState[] {
  if (item.kind === 'issue') return []
  const out = states(item, viewer)
  if (item.checks === 'success') out.unshift({ ...CHECKS.success, icon: LuCheck })
  if (item.draft) out.unshift({ text: 'Draft', tone: 'muted', icon: LuGitPullRequestDraft })
  return out
}

export const States = ({ list }: { list: ItemState[] }) =>
  list.map(({ text, tone, icon }) => (
    <StateText key={text} tone={tone} {...(icon ? { icon } : {})}>
      {text}
    </StateText>
  ))

const whole = (n: number) => n.toLocaleString('en-US')

/** "+1,840 −620" */
export function Size({ pr, coloured = false }: { pr: Pr; coloured?: boolean }) {
  return (
    <span className={coloured ? 'size is-coloured' : 'size'}>
      <span>+{whole(pr.additions)}</span> <span>−{whole(pr.deletions)}</span>
    </span>
  )
}
