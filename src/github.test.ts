import { assert, test } from 'orca/testing'
import {
  buildQuery,
  byProject,
  chunk,
  detailQuery,
  inScope,
  matches,
  matchSessions,
  parseBatch,
  parseDetail,
  parseRemote,
  renderPrompt,
  sortItems,
  uniqueRepos,
  workspaceName
} from './github'
import { ISSUES, PRS, RAW_ANSWER, REPOS } from './fixtures'

test('parseRemote reads https, ssh and scp-style GitHub remotes and nothing else', () => {
  assert.equal(parseRemote('https://github.com/Acme/store-front.git'), 'Acme/store-front')
  assert.equal(parseRemote('https://github.com/acme/api'), 'acme/api')
  assert.equal(parseRemote('https://token@github.com/acme/api.git\n'), 'acme/api')
  assert.equal(parseRemote('git@github.com:OMEN/omen.studio.git'), 'OMEN/omen.studio')
  assert.equal(parseRemote('ssh://git@github.com/acme/api.git'), 'acme/api')
  assert.equal(parseRemote('https://gitlab.com/acme/api.git'), null)
  assert.equal(parseRemote('https://github.com/acme'), null)
  assert.equal(parseRemote('https://github.com/acme/api/tree/main'), null)
  assert.equal(parseRemote('https://github.com/ac"me/api'), null)
  assert.equal(parseRemote('https://github.com/../api'), null)
  assert.equal(parseRemote('https://github.com/acme/..'), null)
  assert.equal(parseRemote('https://github.com/ac.me/api'), null)
})

test('uniqueRepos keeps the first project per repo, ignoring case', () => {
  const twice = [...REPOS, { ...REPOS[0]!, slug: 'ACME/Storefront', project: 'other' }]
  assert.deepEqual(uniqueRepos(twice).map((repo) => repo.project), ['storefront', 'api-server', 'dotfiles'])
})

test('buildQuery aliases each repo and refuses anything that is not owner/name', () => {
  const query = buildQuery(['acme/storefront', 'me/dot.files'])
  assert.match(query, /r0: repository\(owner: "acme", name: "storefront"\)/)
  assert.match(query, /r1: repository\(owner: "me", name: "dot.files"\)/)
  assert.match(query, /viewer \{ login \}/)
  assert.throws(() => buildQuery(['acme/store") { x }']), /Not a GitHub repo/)
  assert.throws(() => buildQuery(['acme']), /Not a GitHub repo/)
})

test('parseBatch maps fields, keeps each repo on its own and flags cut lists', () => {
  const result = parseBatch(RAW_ANSWER, REPOS)
  assert.equal(result.viewer, 'me')
  assert.deepEqual(result.prs.map((pr) => pr.key), ['acme/storefront#412', 'acme/api-server#88'])
  const [store, api] = result.prs
  assert.equal(store?.project, 'storefront')
  assert.equal(store?.mergeable, 'conflict')
  assert.equal(store?.review, 'changes')
  assert.equal(store?.checks, 'failure')
  assert.deepEqual(store?.reviewers, ['alex', 'team:web'])
  assert.deepEqual(store?.labels, ['bug'])
  assert.equal(store?.updatedAt, Date.parse('2026-12-15T11:00:00Z'))
  assert.equal(api?.draft, true)
  assert.equal(api?.crossRepo, true)
  assert.equal(api?.checks, null)
  assert.equal(api?.mergeable, 'unknown')
  assert.equal(result.issues[0]?.author, 'ghost')
  assert.deepEqual(result.issues[0]?.assignees, ['me'])
  assert.deepEqual(result.truncated, ['acme/storefront'])
  assert.deepEqual(result.repos.map((repo) => [repo.slug, repo.prs, repo.issues, repo.error ?? null]), [
    ['acme/storefront', 51, 1, null],
    ['acme/api-server', 1, 0, null],
    ['me/dotfiles', 0, 0, "Could not resolve to a Repository with the name 'me/dotfiles'."]
  ])
  assert.deepEqual(result.errors, [])
})

test('parseBatch reports an error that names no repo', () => {
  const result = parseBatch({ data: { viewer: { login: 'me' } }, errors: [{ message: 'rate limited' }] }, [])
  assert.deepEqual(result.errors, ['rate limited'])
})

test('sortItems orders by each key and breaks ties by recent activity', () => {
  const keys = (sort: Parameters<typeof sortItems>[1]) => sortItems(PRS, sort).map((pr) => pr.number)
  assert.deepEqual(keys('updated'), [412, 409, 88, 405, 91])
  assert.deepEqual(keys('changes'), [409, 91, 412, 88, 405])
  assert.deepEqual(keys('smallest'), [405, 88, 412, 91, 409])
  assert.deepEqual(keys('comments'), [409, 412, 88, 405, 91])
  assert.deepEqual(keys('newest'), [91, 412, 88, 405, 409])
  assert.deepEqual(keys('oldest'), [409, 412, 88, 405, 91])
  // Issues have no size: the size sorts fall back to recent activity.
  assert.deepEqual(sortItems(ISSUES, 'changes').map((issue) => issue.number), [415, 90, 3])
})

test('inScope filters by author, assignee and review request', () => {
  const numbers = (scope: Parameters<typeof inScope>[1]) => PRS.filter((pr) => inScope(pr, scope, 'Me')).map((pr) => pr.number)
  assert.deepEqual(numbers('mine'), [412, 91])
  assert.deepEqual(numbers('review'), [409])
  assert.deepEqual(numbers('involved'), [412, 409, 91])
  assert.deepEqual(numbers('all'), [412, 409, 405, 88, 91])
  assert.deepEqual(ISSUES.filter((issue) => inScope(issue, 'assigned', 'me')).map((issue) => issue.number), [415])
  assert.equal(inScope(PRS[0]!, 'mine', null), false)
})

test('matches searches title, author, branch and labels, and #number exactly', () => {
  assert.equal(matches(PRS[0]!, 'cart'), true)
  assert.equal(matches(PRS[0]!, 'fix/cart'), true)
  assert.equal(matches(ISSUES[1]!, 'p1'), true)
  assert.equal(matches(PRS[0]!, '#412'), true)
  assert.equal(matches(PRS[0]!, '41'), false)
  assert.equal(matches(PRS[0]!, '  '), true)
})

test('byProject groups in sorted order', () => {
  assert.deepEqual(byProject(sortItems(PRS, 'changes')).map((group) => [group.project, group.items.map((pr) => pr.number)]), [
    ['storefront', [409, 412, 405]],
    ['api-server', [91, 88]]
  ])
})

test('matchSessions finds the workspace on the PR branch, or one the plugin made', () => {
  const workspaces = [
    { id: 'w1', name: 'cart', projectId: 'p-store', branch: 'refs/heads/fix/cart-session', path: '/ws/cart' },
    { id: 'w2', name: 'other project', projectId: 'p-api', branch: 'feature-409', path: '/ws/x' },
    { id: 'w3', name: 'issue-90', projectId: 'p-api', branch: 'me/issue-90', path: '/ws/issue-90' }
  ]
  const fork = { ...PRS[3]!, crossRepo: true, head: 'rate-limit' }
  const sessions = matchSessions([...PRS.slice(0, 2), fork, ...ISSUES], [...workspaces, { id: 'w4', name: 'fork', projectId: 'p-api', branch: 'rate-limit', path: '/ws/f' }], REPOS, {
    'acme/api-server#90': '/ws/issue-90',
    'acme/storefront#415': '/ws/removed'
  })
  assert.deepEqual(sessions, {
    'acme/storefront#412': { workspaceId: 'w1', name: 'cart', path: '/ws/cart' },
    'acme/api-server#90': { workspaceId: 'w3', name: 'issue-90', path: '/ws/issue-90' }
  })
})

test('renderPrompt fills only the number, url, repo and branches', () => {
  const text = renderPrompt('{repo} #{number} {url} {branch}->{base} {title} {unknown}', PRS[0]!)
  assert.equal(text, 'acme/storefront #412 https://github.com/acme/storefront/pull/412 fix/cart-session->main {title} {unknown}')
  assert.equal(renderPrompt('fix {number} on {branch}', ISSUES[0]!), 'fix 415 on ')
  assert.equal(workspaceName(PRS[0]!), 'pr-412')
  assert.equal(workspaceName(ISSUES[0]!), 'issue-415')
  assert.equal(workspaceName(ISSUES[0]!, ['main', 'Issue-415', 'issue-415-2']), 'issue-415-3')
})

test('detailQuery takes the repo and number as variables', () => {
  assert.match(detailQuery('pr'), /\$owner: String!, \$name: String!, \$number: Int!/)
  assert.match(detailQuery('pr'), /pullRequest\(number: \$number\)/)
  assert.match(detailQuery('issue'), /issue\(number: \$number\)/)
  assert.ok(!/reviews/.test(detailQuery('issue')))
})

test('parseDetail merges comments and reviews by time and orders checks failing first', () => {
  const detail = parseDetail(
    {
      data: {
        repository: {
          pullRequest: {
            body: 'Body',
            comments: { totalCount: 12, nodes: [{ author: { login: 'a' }, body: 'second', createdAt: '2026-12-15T02:00:00Z', url: 'u2' }] },
            reviews: {
              totalCount: 2,
              nodes: [
                { author: { login: 'b' }, body: 'looks good', state: 'APPROVED', submittedAt: '2026-12-15T01:00:00Z', url: 'u1' },
                { author: { login: 'c' }, body: '', state: 'COMMENTED', submittedAt: '2026-12-15T03:00:00Z', url: 'u3' }
              ]
            },
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      contexts: {
                        nodes: [
                          { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
                          { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' },
                          { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: null },
                          { __typename: 'StatusContext', context: 'deploy', state: 'PENDING' },
                          { __typename: 'CheckRun', name: 'docs', status: 'COMPLETED', conclusion: 'SKIPPED' }
                        ]
                      }
                    }
                  }
                }
              ]
            }
          }
        }
      }
    },
    'acme/storefront#412',
    'pr'
  )
  assert.equal(detail.body, 'Body')
  assert.equal(detail.total, 14)
  assert.deepEqual(detail.notes.map((note) => [note.author, note.state ?? null]), [['b', 'APPROVED'], ['a', null]])
  assert.deepEqual(detail.checks.map((check) => `${check.state}:${check.name}`), ['failure:test', 'pending:deploy', 'pending:e2e', 'success:lint', 'skipped:docs'])
})

test('parseDetail says when GitHub has no such item', () => {
  assert.throws(() => parseDetail({ data: { repository: { issue: null } }, errors: [{ message: 'Could not resolve' }] }, 'a/b#1', 'issue'), /Could not resolve/)
})

test('chunk splits into runs', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  assert.deepEqual(chunk([], 2), [])
})
