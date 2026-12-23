// The panel in a plain browser page on invented data: `npm run preview`, then open the page it names.
// `?scenario=` picks one below, `?theme=` light, dark or dusk, `?open=` an item's number.
import { EMPTY, type Detail, type Snapshot } from './github'
import { NOW, SNAPSHOT } from './fixtures'
import { createFrameMock } from './ui/frame-mock'
import { applyTheme } from './ui/preview-themes'

const shift = Date.now() - NOW
const recent = <T extends { createdAt: number; updatedAt: number }>(item: T): T => ({ ...item, createdAt: item.createdAt + shift, updatedAt: item.updatedAt + shift })
const LOADED: Snapshot = { ...SNAPSHOT, loadedAt: Date.now() - 120_000, prs: SNAPSHOT.prs.map(recent), issues: SNAPSHOT.issues.map(recent) }

const DETAIL: Omit<Detail, 'key'> = {
  body: `<!-- template -->
## What changed
The cart lived in the session, so it went with it. It now has **its own record**, tied to the customer.

- [x] Move \`cart_id\` out of the session
- [x] Keep guest carts for 30 days
- [ ] Remove the old column in the next release

| Path | Before | After |
| --- | --- | --- |
| Sign in again | empty cart | same cart |
| New device | empty cart | same cart |

\`\`\`ts
const cart = await carts.findByCustomer(customer.id)
\`\`\`

<details><summary>Screenshots</summary>

<img width="400" alt="The cart after signing in" src="https://example.com/cart.png">

</details>

See https://example.com/spec for the rest.`,
  notes: [
    { author: 'alex', body: 'Does this also cover a cart started before the release?', at: Date.now() - 5 * 3_600_000, url: 'https://example.com/1' },
    { author: 'me', body: 'Yes, the migration copies those over. See `migrate-carts.ts`.', at: Date.now() - 4 * 3_600_000, url: 'https://example.com/2' },
    { author: 'alex', body: 'Looks good.', at: Date.now() - 3_600_000, url: 'https://example.com/3', state: 'APPROVED' }
  ],
  total: 6,
  checks: [
    { name: 'test / unit', state: 'success' },
    { name: 'test / browser', state: 'success' },
    { name: 'lint', state: 'success' },
    { name: 'deploy preview', state: 'skipped' }
  ]
}

/** The same checks as the row says: one failing, or one still running. */
const checksOf = (number: number): Detail['checks'] => {
  const state = LOADED.prs.find((pr) => pr.number === number)?.checks
  if (state === 'failure') return [{ name: 'test / browser', state: 'failure' }, ...DETAIL.checks.filter((check) => check.name !== 'test / browser')]
  return state === 'pending' ? [{ name: 'deploy preview', state: 'pending' }, ...DETAIL.checks.slice(0, 3)] : DETAIL.checks
}

const never = () => new Promise(() => {})
const all = { seen: {}, seeded: true }

const SCENARIOS: Record<string, { snapshot?: Snapshot; get?: () => unknown; storage?: Record<string, unknown> }> = {
  loaded: { snapshot: LOADED, storage: { 'panel.seen': { ...all, seen: Object.fromEntries([...LOADED.prs, ...LOADED.issues].filter((i) => i.number !== 409 && i.number !== 90).map((i) => [i.key, i.updatedAt])) } } },
  issues: { snapshot: LOADED, storage: { 'panel.view': { tab: 'issues' } } },
  flat: { snapshot: LOADED, storage: { 'panel.view': { grouped: false, sort: 'changes' } } },
  filtered: { snapshot: LOADED, storage: { 'panel.view': { project: 'storefront', scope: 'involved' } } },
  'no-match': { snapshot: LOADED, storage: { 'panel.view': { query: 'nothing like this' } } },
  'no-projects': { snapshot: { ...EMPTY, loadedAt: Date.now() } },
  'gh-missing': { snapshot: { ...EMPTY, errors: ["GitHub's command-line tool (gh) was not found. Install it (brew install gh) and run `gh auth login`."] } },
  truncated: { snapshot: { ...LOADED, truncated: ['acme/storefront'], loading: true, errors: ['me/dotfiles: Could not resolve to a Repository.'] } },
  loading: { get: never }
}

const params = new URLSearchParams(location.search)
const scenario = SCENARIOS[params.get('scenario') ?? 'loaded'] ?? SCENARIOS.loaded!
applyTheme(params.get('theme') ?? 'dark')

const opened = [...LOADED.prs, ...LOADED.issues].find((item) => String(item.number) === params.get('open'))
const storage = { ...scenario.storage }
if (opened) storage['panel.view'] = { ...(storage['panel.view'] as object), selected: opened.key }

const mock = createFrameMock({
  storage,
  requests: {
    'tasks.get': scenario.get ?? (() => scenario.snapshot),
    'tasks.detail': ({ repo, number, kind }) => (kind === 'pr' ? { ...DETAIL, checks: checksOf(number), key: `${repo}#${number}` } : { key: `${repo}#${number}`, body: 'Steps:\n\n1. Add an expired code\n2. Check out', notes: [], total: 0, checks: [] }),
    'tasks.session': async ({ number, kind }) => {
      await new Promise((resolve) => setTimeout(resolve, 600))
      return { workspace: `${kind}-${number}`, reused: false }
    },
    'tasks.comment': () => ({ url: 'https://example.com/4' }),
    'tasks.openWorkspace': () => ({ opened: true })
  }
})
Object.assign(window, { orca: mock.orca, mock })
