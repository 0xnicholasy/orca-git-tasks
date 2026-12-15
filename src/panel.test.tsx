import { assert, mockHost, mount, test, type MockHostOptions, type TestPanel } from 'orca/testing'
import type { Detail } from './github'
import { cleanBody } from './panel'
import * as panel from './panel'
import { ISSUES, PRS, SNAPSHOT } from './fixtures'

const DETAIL: Detail = {
  key: 'acme/storefront#412',
  body: '<!-- template -->Keeps the cart.',
  notes: [{ author: 'alex', body: 'Looks good', at: SNAPSHOT.loadedAt, url: 'https://github.com/acme/storefront/pull/412#r1', state: 'APPROVED' }],
  total: 6,
  checks: [
    { name: 'test', state: 'failure' },
    { name: 'lint', state: 'success' }
  ]
}

type Inputs = Record<string, unknown[]>

function setup(requests: MockHostOptions['requests'] = {}) {
  const inputs: Inputs = { session: [], comment: [], detail: [] }
  const host = mockHost({
    requests: {
      'tasks.get': () => SNAPSHOT,
      'tasks.detail': (input) => {
        inputs.detail!.push(input)
        return input.kind === 'pr' ? DETAIL : { key: `${input.repo}#${input.number}`, body: 'Steps to reproduce', notes: [], total: 0, checks: [] }
      },
      'tasks.session': (input) => {
        inputs.session!.push(input)
        return { workspace: input.number === 412 ? 'cart-session' : `issue-${input.number}`, reused: input.number === 412 }
      },
      'tasks.comment': (input) => {
        inputs.comment!.push(input)
        return { url: 'https://github.com/acme/storefront/issues/415#issuecomment-1' }
      },
      ...requests
    }
  })
  return { host, inputs }
}

/** Item numbers in the order the panel draws the rows. */
const numbers = (view: TestPanel) => view.findAll({ type: 'ListItem' }).map((row) => Number(/#(\d+)/.exec(row.text)?.[1]))

function clean(view: TestPanel) {
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.warnings, [])
}

test('lists PRs grouped by project, with states, sessions and counts', async () => {
  const { host } = setup()
  const view = await mount(panel, { host })
  try {
    assert.ok(view.find({ role: 'tab', label: 'Pull requests  5' }) ?? view.find({ text: /Pull requests {2}5/ }), view.summary().join('\n'))
    assert.ok(view.find({ type: 'Collapsible', label: 'storefront  3' }))
    assert.ok(view.find({ type: 'Collapsible', label: 'api-server  2' }))
    assert.deepEqual(numbers(view), [412, 409, 405, 88, 91])
    assert.ok(view.find({ text: 'Redesign the product page gallery' }))
    assert.ok(view.find({ type: 'Text', text: '● Checks failing' }))
    assert.ok(view.find({ type: 'Text', text: 'Your review' }))
    assert.ok(view.find({ type: 'Text', text: 'Conflicts' }))
    assert.ok(view.find({ type: 'Text', text: '⎇ cart-session' }))
    assert.ok(view.find({ type: 'Text', text: '#409 · alex · +1,840 −620 · 14 comments' }))
    // The first load marks everything read, so nothing starts as New.
    assert.equal(view.find({ text: '● New' }), null)
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('sort, scope, search and the one-list toggle change the rows', async () => {
  const { host } = setup()
  const view = await mount(panel, { host })
  try {
    await view.press({ label: 'Show as one list' })
    assert.deepEqual(numbers(view), [412, 409, 88, 405, 91])
    await view.select({ label: 'Sort' }, 'changes')
    assert.deepEqual(numbers(view), [409, 91, 412, 88, 405])
    await view.select({ label: 'Sort' }, 'smallest')
    assert.deepEqual(numbers(view), [405, 88, 412, 91, 409])
    await view.select({ label: 'Show' }, 'review')
    assert.deepEqual(numbers(view), [409])
    await view.select({ label: 'Show' }, 'all')
    await view.type({ label: 'Search' }, '#88')
    assert.deepEqual(numbers(view), [88])
    await view.type({ label: 'Search' }, 'nothing like this', { replace: true })
    assert.ok(view.find({ label: 'No pull requests match' }), view.summary().join('\n'))
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('the issues tab drops PR-only sorts and keeps the chosen one where it applies', async () => {
  const { host } = setup()
  const view = await mount(panel, { host })
  try {
    await view.select({ label: 'Sort' }, 'changes')
    await view.select({ type: 'Tabs' }, 'issues')
    assert.equal(view.valueOf({ label: 'Sort' }), 'updated')
    const options = (view.find({ label: 'Sort' })?.props.options ?? []) as { value: string }[]
    assert.deepEqual(options.map((option) => option.value), ['updated', 'newest', 'oldest', 'comments'])
    assert.deepEqual(numbers(view), [415, 90, 3])
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('a PR opens its detail and starts a review session', async () => {
  const { host, inputs } = setup()
  const view = await mount(panel, { host })
  try {
    await view.press({ type: 'ListItem', text: /Checkout: keep the cart/ })
    assert.deepEqual(inputs.detail, [{ repo: 'acme/storefront', number: 412, kind: 'pr' }])
    assert.ok(view.find({ type: 'Button', text: 'Open workspace cart-session' }))
    assert.ok(view.find({ type: 'Markdown' }), view.summary().join('\n'))
    assert.equal(cleanBody(DETAIL.body, 100), 'Keeps the cart.')
    assert.ok(view.find({ type: 'Collapsible', label: 'Comments  6' }))
    assert.ok(view.find({ type: 'Button', text: '5 older on GitHub' }))
    await view.press({ type: 'Button', text: 'Review' })
    assert.deepEqual(inputs.session, [{ repo: 'acme/storefront', number: 412, kind: 'pr', mode: 'review' }])
    assert.ok(view.find({ type: 'Callout', text: 'Started the agent in cart-session.' }), view.summary().join('\n'))
    await view.press({ type: 'Button', text: 'Open on GitHub' })
    assert.deepEqual(host.callsOf('shell.openExternal').at(-1), { url: PRS[0]!.url })
    await view.press({ type: 'Button', text: 'Back' })
    assert.ok(view.find({ type: 'Collapsible', label: 'storefront  3' }))
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('an issue starts a fix session and takes a comment', async () => {
  const { host, inputs } = setup()
  const view = await mount(panel, { host })
  try {
    await view.select({ type: 'Tabs' }, 'issues')
    await view.press({ type: 'ListItem', text: new RegExp(ISSUES[0]!.title) })
    await view.press({ type: 'Button', text: 'Fix with an agent' })
    assert.deepEqual(inputs.session, [{ repo: 'acme/storefront', number: 415, kind: 'issue', mode: 'fix' }])
    assert.ok(view.find({ type: 'Callout', text: 'Created issue-415 and started the agent there.' }))
    assert.equal(view.find({ type: 'Button', text: 'Comment' })?.disabled, true)
    await view.type({ label: 'Comment' }, '  Still happens on 2.3.  ')
    await view.press({ type: 'Button', text: 'Comment' })
    assert.deepEqual(inputs.comment, [{ repo: 'acme/storefront', number: 415, body: 'Still happens on 2.3.' }])
    assert.ok(view.find({ type: 'Callout', text: 'Comment posted.' }))
    assert.equal(view.valueOf({ label: 'Comment' }), '')
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('a session error shows in the detail view', async () => {
  const { host } = setup({
    'tasks.session': () => {
      throw new Error('A session for this is already starting.')
    }
  })
  const view = await mount(panel, { host })
  try {
    await view.press({ type: 'ListItem', text: /Redesign the product page gallery/ })
    await view.press({ type: 'Button', text: 'Check out' })
    assert.ok(view.find({ type: 'Callout', text: /already starting/ }), view.summary().join('\n'))
  } finally {
    await view.unmount()
  }
})

test('items updated after the last look show as New until marked read', async () => {
  const { host } = setup()
  const view = await mount(panel, { host })
  try {
    const bumped = { ...SNAPSHOT, prs: SNAPSHOT.prs.map((pr) => (pr.number === 405 ? { ...pr, updatedAt: Date.now() + 60_000 } : pr)) }
    await view.post('tasks.changed', bumped)
    assert.ok(view.find({ type: 'Text', text: '● New' }), view.summary().join('\n'))
    assert.ok(view.find({ type: 'Collapsible', label: 'storefront  3' }))
    await view.press({ type: 'Button', text: 'Mark 1 as read' })
    assert.equal(view.find({ type: 'Text', text: '● New' }), null)
    clean(view)
  } finally {
    await view.unmount()
  }
})

test('hiding a repo removes its items; a failed load explains itself', async () => {
  const { host } = setup()
  const view = await mount(panel, { host })
  try {
    await view.toggle({ type: 'Collapsible', label: 'Repos  3/3' })
    await view.toggle({ type: 'Checkbox', label: 'acme/api-server' })
    assert.deepEqual(numbers(view), [412, 409, 405])
    assert.ok(view.find({ type: 'Collapsible', label: 'Repos  2/3' }))
  } finally {
    await view.unmount()
  }
  const failing = setup({
    'tasks.get': () => {
      throw new Error("GitHub's command-line tool (gh) was not found.")
    }
  })
  const broken = await mount(panel, { host: failing.host })
  try {
    assert.ok(broken.find({ type: 'Callout', text: /gh\) was not found/ }), broken.summary().join('\n'))
    assert.equal(broken.find({ type: 'Skeleton' }), null)
  } finally {
    await broken.unmount()
  }
})
