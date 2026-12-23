// Drives the built panel. Plain Node runs this file (`npm test`): Orca's own test runner cannot load a DOM.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Detail } from '../src/github.ts'
import { ISSUES, PRS, SNAPSHOT } from '../src/fixtures.ts'
import { mountPanel } from '../src/ui/panel-harness.ts'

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

type Requests = Parameters<typeof mountPanel>[0]['requests']

function mount(requests: Requests = {}, storage: Record<string, unknown> = {}) {
  return mountPanel({
    storage,
    requests: {
      'tasks.get': () => SNAPSHOT,
      'tasks.detail': (input) => (input.kind === 'pr' ? DETAIL : { key: `${input.repo}#${input.number}`, body: 'Steps to reproduce', notes: [], total: 0, checks: [] }),
      'tasks.session': (input) => ({ workspace: input.number === 412 ? 'cart-session' : `issue-${input.number}`, reused: input.number === 412 }),
      'tasks.comment': () => ({ url: 'https://github.com/acme/storefront/issues/415#issuecomment-1' }),
      ...requests
    }
  })
}

type View = Awaited<ReturnType<typeof mount>>
const numbers = (view: View) => view.rows().map((key) => Number(key.split('#')[1]))
const asked = (view: View, name: string) => view.calls.filter((call) => call.name === name).map((call) => call.input)
const openItem = (view: View, title: string | RegExp) => view.press(typeof title === 'string' ? new RegExp(title) : title, '.row-main')

async function withPanel(view: View, run: () => Promise<void>) {
  try {
    await run()
    assert.deepEqual(view.problems, [])
  } finally {
    view.close()
  }
}

/** The panel, opened on a pull request with this description. */
const mountPanelWith = (body: string) => mount({ 'tasks.detail': () => ({ ...DETAIL, body, notes: [] }) }, { 'panel.view': { selected: PRS[0]!.key } })

test('lists PRs grouped by project, with states, sessions and counts', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    assert.ok(view.find('[role=tab]', 'Pull requests5'), view.text())
    assert.deepEqual(view.sections(), ['storefront3', 'api-server2'])
    assert.deepEqual(numbers(view), [412, 409, 405, 88, 91])
    const row = (number: number) => view.all('[data-row]').find((element) => element.dataset.row?.endsWith(`#${number}`))!.textContent!
    for (const part of ['Redesign the product page gallery', 'Checks failing', 'Your review', '#409', 'alex', '+1,840 −620', '14']) assert.ok(row(409).includes(part), part)
    assert.ok(row(88).includes('Conflicts'))
    assert.ok(row(412).includes('cart-session'))
    assert.ok(row(91).includes('Draft'))
    // Passing checks are the icon's to say, not another line on every healthy row.
    assert.ok(!row(412).includes('Checks'))
    assert.ok(view.find('[data-row$="#412"] [role=img]', 'Pull request, checks pass'))
    // The first load marks everything read, so nothing starts as new.
    assert.equal(view.all('.unread').length, 0)
  })
})

test('sort, scope, search and grouping change the rows', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await view.menu('Sort', 'Group by project')
    assert.deepEqual(numbers(view), [412, 409, 88, 405, 91])
    // Turning grouping on and off keeps the menu open.
    await view.press('Most changes', '[role=menuitemradio]')
    assert.deepEqual(numbers(view), [409, 91, 412, 88, 405])
    await view.menu('Sort', 'Fewest changes')
    assert.deepEqual(numbers(view), [405, 88, 412, 91, 409])
    await view.menu('Filter', 'Review requested')
    assert.deepEqual(numbers(view), [409])
    await view.press('Show everyone’s')
    await view.type('Search', '#88')
    assert.deepEqual(numbers(view), [88])
    await view.type('Search', 'nothing like this')
    assert.ok(view.text().includes('No pull requests match'))
    await view.press('Clear filters')
    assert.equal(numbers(view).length, 5)
  })
})

test('the issues tab drops PR-only sorts and keeps the chosen one where it applies', async () => {
  const view = await mount({}, { 'panel.view': { sort: 'changes' } })
  await withPanel(view, async () => {
    await view.press(/^Issues/, '[role=tab]')
    assert.deepEqual(numbers(view), [415, 90, 3])
    await view.press('Sort')
    assert.deepEqual(view.menuItems(), ['Recently updated', 'Newest', 'Oldest', 'Most comments', 'Group by project'])
    assert.equal(view.all('[role=menuitemradio][aria-checked=true]')[0]?.textContent, 'Recently updated')
  })
})

test('a PR opens its detail and starts a review session', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    assert.deepEqual(asked(view, 'tasks.detail'), [{ repo: 'acme/storefront', number: 412, kind: 'pr' }])
    assert.ok(view.find('button', 'Open workspace cart-session'))
    assert.equal(view.document.querySelector('.md')?.textContent, 'Keeps the cart.')
    assert.deepEqual(view.sections(), ['Checks11', 'Comments6'])
    assert.ok(view.find('button', '5 older on GitHub'))
    await view.press('Review')
    assert.deepEqual(asked(view, 'tasks.session'), [{ repo: 'acme/storefront', number: 412, kind: 'pr', mode: 'review' }])
    assert.ok(view.text().includes('Started the agent in cart-session.'))
    await view.press('Open on GitHub')
    assert.deepEqual(view.opened, [PRS[0]!.url])
    await view.press('Back')
    assert.deepEqual(view.sections(), ['storefront3', 'api-server2'])
  })
})

test('an issue starts a fix session and takes a comment, trimmed', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await view.press(/^Issues/, '[role=tab]')
    await openItem(view, ISSUES[0]!.title)
    await view.press('Fix with an agent')
    assert.deepEqual(asked(view, 'tasks.session'), [{ repo: 'acme/storefront', number: 415, kind: 'issue', mode: 'fix' }])
    assert.ok(view.text().includes('Created issue-415 and started the agent there.'))
    const send = view.find('button', 'Comment') as HTMLButtonElement
    assert.equal(send.disabled, true)
    await view.type('Comment', '  Still happens on 2.3.  ')
    assert.equal(send.disabled, false)
    ;(view.find('textarea', 'Comment') as HTMLElement).focus()
    await view.key('Enter', { metaKey: true })
    assert.deepEqual(asked(view, 'tasks.comment'), [{ repo: 'acme/storefront', number: 415, body: 'Still happens on 2.3.' }])
    assert.ok(view.text().includes('Comment posted.'))
    assert.equal(view.valueOf('Comment'), '')
  })
})

test('a comment draft stays with its item', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    await view.type('Comment', 'For 412 only')
    await view.press('Back')
    await openItem(view, 'Redesign the product page gallery')
    assert.equal(view.valueOf('Comment'), '')
    await view.press('Back')
    await openItem(view, 'Checkout: keep the cart')
    assert.equal(view.valueOf('Comment'), 'For 412 only')
    assert.deepEqual(await view.saved('panel.drafts'), { 'acme/storefront#412': 'For 412 only' })
  })
})

test('a repo that fails to load costs no draft, read mark or open item', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    await view.type('Comment', 'Half written')
    const broken = SNAPSHOT.repos.map((repo) => (repo.slug === 'acme/storefront' ? { ...repo, error: 'Timed out' } : repo))
    await view.send('tasks.changed', { ...SNAPSHOT, repos: broken, prs: SNAPSHOT.prs.filter((pr) => pr.repo !== 'acme/storefront') })
    assert.equal(view.valueOf('Comment'), 'Half written')
    await view.send('tasks.changed', SNAPSHOT)
    await view.press('Back')
    assert.equal(view.all('.unread').length, 0)
    // The pull request closed for real: its view goes, the text does not.
    await openItem(view, 'Checkout: keep the cart')
    await view.send('tasks.changed', { ...SNAPSHOT, prs: SNAPSHOT.prs.filter((pr) => pr.number !== 412) })
    assert.ok(!numbers(view).includes(412) && numbers(view).length === 4)
    assert.deepEqual(await view.saved('panel.drafts'), { 'acme/storefront#412': 'Half written' })
    const saved = (await view.saved('panel.seen'))!.seen as Record<string, number>
    assert.ok(!('acme/storefront#412' in saved) && 'acme/storefront#409' in saved)
  })
})

test('a session starting on one item leaves the others usable and still says how it went', async () => {
  let fail = (_: Error) => {}
  const view = await mount({ 'tasks.session': () => new Promise((_, reject) => (fail = reject)) })
  await withPanel(view, async () => {
    await openItem(view, 'Redesign the product page gallery')
    await view.press('Check out')
    assert.equal((view.find('button', 'Review') as HTMLButtonElement).disabled, true)
    await view.press('Back')
    await openItem(view, 'Checkout: keep the cart')
    assert.equal((view.find('button', 'Review') as HTMLButtonElement).disabled, false)
    fail(new Error('No agent is installed.'))
    await view.settle()
    await view.press('Back')
    assert.ok(view.text().includes('#409: No agent is installed.'), view.text())
  })
})

test('an older load of a description never replaces a newer one', async () => {
  const answers: ((detail: Detail) => void)[] = []
  const view = await mount({ 'tasks.detail': () => new Promise((resolve) => answers.push(resolve)) })
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    await view.type('Comment', 'Mine')
    await view.press('Comment', '[type=submit]')
    answers[1]!({ ...DETAIL, body: 'Newer' })
    await view.settle()
    answers[0]!({ ...DETAIL, body: 'Older' })
    await view.settle()
    assert.equal(view.document.querySelector('.md')?.textContent, 'Newer')
  })
})

test('a session error shows in the detail view', async () => {
  const view = await mount({
    'tasks.session': () => {
      throw new Error('A session for this is already starting.')
    }
  })
  await withPanel(view, async () => {
    await openItem(view, 'Redesign the product page gallery')
    await view.press('Check out')
    assert.ok(view.find('[role=alert]', /already starting/))
  })
})

test('a session that ends after its item was closed still says how it went', async () => {
  let finish = (_: unknown) => {}
  const view = await mount({ 'tasks.session': () => new Promise((resolve) => (finish = resolve)) })
  await withPanel(view, async () => {
    await openItem(view, 'Redesign the product page gallery')
    await view.press('Check out')
    await view.press('Back')
    assert.ok(view.text().includes('#409: Starting a check out session…'))
    finish({ workspace: 'pr-409', reused: false })
    await view.settle()
    assert.ok(view.text().includes('#409: Created pr-409 and started the agent there.'))
    await view.press('Dismiss')
    assert.ok(!view.text().includes('pr-409'))
  })
})

test('items updated after the last look show as new until marked read', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    const later = (...changed: number[]) => ({ ...SNAPSHOT, prs: SNAPSHOT.prs.map((pr) => (changed.includes(pr.number) ? { ...pr, updatedAt: Date.now() + 60_000 } : pr)) })
    await view.send('tasks.changed', later(405, 88))
    assert.equal(view.all('.unread-button').length, 2)
    assert.ok(view.find('button', 'Mark 2 as read'))
    await view.press('New. Mark as read')
    await view.press('Mark 1 as read')
    assert.equal(view.all('.unread').length, 0)
  })
})

test('hiding a repo removes its items', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    await view.menu('Filter', /^Repos/, /^acme\/api-server/)
    assert.deepEqual(numbers(view), [412, 409, 405])
    assert.deepEqual((await view.saved('panel.view'))?.hiddenRepos, ['acme/api-server'])
    await view.press('Repos', '[role=menuitem]')
    assert.ok(view.menuItems().includes('Repos2 of 3'), view.menuItems().join(' | '))
  })
})

test('a failed load explains itself and offers another try, with no endless loading rows', async () => {
  let fail = true
  const view = await mount({
    'tasks.get': () => {
      if (fail) throw new Error("GitHub's command-line tool (gh) was not found.")
      return SNAPSHOT
    }
  })
  await withPanel(view, async () => {
    assert.ok(view.find('[role=alert]', /gh\) was not found/))
    assert.equal(view.all('.loading').length, 0)
    fail = false
    await view.press('Try again')
    assert.deepEqual(asked(view, 'tasks.get').at(-1), { force: true })
    assert.equal(numbers(view).length, 5)
  })
})

test('the panel opens where it was left, and forgets an item that closed', async () => {
  const left = { 'panel.view': { tab: 'issues', selected: 'acme/storefront#415' } }
  const view = await mount({}, left)
  await withPanel(view, async () => {
    assert.ok(view.text().includes(ISSUES[0]!.title))
    assert.deepEqual(asked(view, 'tasks.detail'), [{ repo: 'acme/storefront', number: 415, kind: 'issue' }])
    await view.send('tasks.changed', { ...SNAPSHOT, issues: SNAPSHOT.issues.slice(1) })
    assert.deepEqual(numbers(view), [90, 3])
  })
})

test('arrow keys walk the list, fold a section and open a row; Escape comes back to it', async () => {
  const view = await mount()
  await withPanel(view, async () => {
    const focused = () => view.document.activeElement!
    await view.key('/')
    assert.equal(focused().getAttribute('aria-label'), 'Search')
    await view.key('ArrowDown')
    assert.equal(focused().textContent, 'storefront3')
    await view.key('ArrowLeft')
    assert.deepEqual(numbers(view), [88, 91])
    await view.key('ArrowRight')
    await view.key('ArrowDown')
    ;(focused() as HTMLElement).click()
    await view.settle()
    await view.key('Escape')
    assert.equal(focused().closest<HTMLElement>('[data-row]')?.dataset.row, 'acme/storefront#412')
  })
})

test('text from GitHub cannot add HTML, load anything or open a non-web link', async () => {
  const body = [
    '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>',
    '<iframe src="https://evil.example"></iframe><b onclick="window.hacked=1">bold words</b>',
    '[run](javascript:window.hacked=1) [data](data:text/html,<script>1</script>) [file](file:///etc/passwd) [orca](orca://pair) [here](/settings)',
    '[login](https://github.com@evil.example/x) ![shot](https://example.com/a.png) [ok](https://example.com/page)',
    '<img alt="From HTML" src="https://example.com/b.png">',
    '<a href="javascript:window.hacked=1">html link</a>'
  ].join('\n\n')
  const view = await mount({ 'tasks.detail': () => ({ ...DETAIL, body, notes: [{ ...DETAIL.notes[0]!, body }] }) })
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    const drawn = [...view.document.querySelectorAll('.md')]
    assert.equal(drawn.length, 2)
    for (const md of drawn) {
      assert.equal(md.querySelectorAll('img, script, iframe, b, style, form, object, [onerror], [onclick]').length, 0)
      const links = [...md.querySelectorAll('a')]
      assert.deepEqual(links.map((link) => link.getAttribute('href')), ['https://example.com/a.png', 'https://example.com/page', 'https://example.com/b.png'])
      assert.ok(md.textContent!.includes('bold words'))
      for (const link of links) link.click()
    }
    assert.equal((view.window as unknown as { hacked?: number }).hacked, undefined)
    assert.deepEqual([...new Set(view.opened)], ['https://example.com/a.png', 'https://example.com/page', 'https://example.com/b.png'])
  })
})

test('a link from GitHub goes to one place and does not hide it', async () => {
  const body = [
    '[![https://github.com/acme/repo](https://github.com/ok.png)](https://evil.example/badge)',
    '[https://github.com/login](https://evil.example/login) [github.com/login](https://evil.example/2) [the docs](https://example.com/docs) [www.example.com/a](https://example.com/a) https://example.com/b'
  ].join('\n\n')
  const view = await mount({ 'tasks.detail': () => ({ ...DETAIL, body, notes: [] }) })
  await withPanel(view, async () => {
    await openItem(view, 'Checkout: keep the cart')
    const links = view.all('.md a')
    assert.equal(view.all('.md a a').length, 0)
    assert.deepEqual(
      links.map((link) => link.textContent),
      ['https://github.com/acme/repo', 'https://github.com/login (evil.example)', 'github.com/login (evil.example)', 'the docs', 'www.example.com/a', 'https://example.com/b']
    )
    view.document.querySelector<HTMLElement>('.md a span')!.click()
    assert.deepEqual(view.opened, ['https://evil.example/badge'])
  })
})

test('text built to break the drawing is shown instead of blanking the panel', async () => {
  for (const body of ['>'.repeat(11_000), '- '.repeat(5_000) + 'x', '**a '.repeat(1_500) + 'a** '.repeat(1_500), '['.repeat(11_000), '<b>'.repeat(3_500)]) {
    const start = performance.now()
    const view = await mountPanelWith(body)
    try {
      assert.ok(view.find('button', 'Back'), body.slice(0, 10))
      assert.equal(view.document.querySelectorAll('.md').length, 1, body.slice(0, 10))
      // Without the limits these take 4 to 20 seconds.
      assert.ok(performance.now() - start < 4_000, `${body.slice(0, 10)}: ${Math.round(performance.now() - start)} ms`)
    } finally {
      view.close()
    }
  }
})

test('only a comment that is one is left out of a description', async () => {
  const view = await mountPanelWith('Arrows like a <!-- b are fine.\n\nKept.')
  assert.ok(view.text().includes('Kept.'), view.text())
  view.close()
})
