// Invented data for tests and the check scenarios: no real repos or people.
import type { Issue, Pr, Repo, Snapshot } from './github'

export const NOW = Date.parse('2026-12-15T12:00:00Z')
const hours = (n: number) => NOW - n * 3_600_000

export const REPOS: Repo[] = [
  { slug: 'acme/storefront', project: 'storefront', projectId: 'p-store', path: '/code/storefront' },
  { slug: 'acme/api-server', project: 'api-server', projectId: 'p-api', path: '/code/api-server' },
  { slug: 'me/dotfiles', project: 'dotfiles', projectId: 'p-dot', path: '/code/dotfiles' }
]

function pr(partial: Partial<Pr> & Pick<Pr, 'repo' | 'project' | 'number' | 'title'>): Pr {
  return {
    kind: 'pr',
    key: `${partial.repo}#${partial.number}`,
    url: `https://github.com/${partial.repo}/pull/${partial.number}`,
    author: 'sam',
    createdAt: hours(72),
    updatedAt: hours(2),
    comments: 0,
    labels: [],
    assignees: [],
    draft: false,
    additions: 10,
    deletions: 2,
    files: 1,
    head: `feature-${partial.number}`,
    base: 'main',
    crossRepo: false,
    mergeable: 'ok',
    review: null,
    checks: 'success',
    reviewers: [],
    ...partial
  }
}

function issue(partial: Partial<Issue> & Pick<Issue, 'repo' | 'project' | 'number' | 'title'>): Issue {
  return {
    kind: 'issue',
    key: `${partial.repo}#${partial.number}`,
    url: `https://github.com/${partial.repo}/issues/${partial.number}`,
    author: 'kim',
    createdAt: hours(200),
    updatedAt: hours(30),
    comments: 0,
    labels: [],
    assignees: [],
    ...partial
  }
}

export const PRS: Pr[] = [
  pr({ repo: 'acme/storefront', project: 'storefront', number: 412, title: 'Checkout: keep the cart when the session expires', author: 'me', additions: 320, deletions: 41, files: 9, comments: 6, review: 'approved', updatedAt: hours(1), head: 'fix/cart-session' }),
  pr({ repo: 'acme/storefront', project: 'storefront', number: 409, title: 'Redesign the product page gallery', author: 'alex', additions: 1840, deletions: 620, files: 31, comments: 14, checks: 'failure', reviewers: ['me'], updatedAt: hours(3), createdAt: hours(400) }),
  pr({ repo: 'acme/storefront', project: 'storefront', number: 405, title: 'Bump image CDN client', author: 'renovate', additions: 4, deletions: 4, checks: 'pending', updatedAt: hours(20) }),
  pr({ repo: 'acme/api-server', project: 'api-server', number: 88, title: 'Rate-limit the search endpoint per API key', author: 'jo', additions: 210, deletions: 12, files: 5, comments: 3, review: 'changes', mergeable: 'conflict', updatedAt: hours(6) }),
  pr({ repo: 'acme/api-server', project: 'api-server', number: 91, title: 'WIP: move jobs to the new queue', author: 'me', draft: true, additions: 960, deletions: 300, files: 22, checks: null, updatedAt: hours(50), createdAt: hours(60) })
]

export const ISSUES: Issue[] = [
  issue({ repo: 'acme/storefront', project: 'storefront', number: 415, title: 'Coupon field accepts expired codes', labels: ['bug'], comments: 4, assignees: ['me'], updatedAt: hours(5) }),
  issue({ repo: 'acme/api-server', project: 'api-server', number: 90, title: 'Search returns 500 for an empty query', labels: ['bug', 'p1'], comments: 2, updatedAt: hours(8) }),
  issue({ repo: 'me/dotfiles', project: 'dotfiles', number: 3, title: 'Install script fails on a fresh machine', author: 'me', updatedAt: hours(300), createdAt: hours(320) })
]

export const SNAPSHOT: Snapshot = {
  viewer: 'me',
  repos: [
    { slug: 'acme/storefront', project: 'storefront', prs: 3, issues: 1 },
    { slug: 'acme/api-server', project: 'api-server', prs: 2, issues: 1 },
    { slug: 'me/dotfiles', project: 'dotfiles', prs: 0, issues: 1 }
  ],
  prs: PRS,
  issues: ISSUES,
  loadedAt: NOW,
  errors: [],
  sessions: { 'acme/storefront#412': { workspaceId: 'ws-412', name: 'cart-session', path: '/ws/cart-session' } },
  truncated: [],
  loading: false
}

/** A GraphQL answer for REPOS: storefront answers, api-server has one PR, dotfiles is gone. */
export const RAW_ANSWER = {
  data: {
    viewer: { login: 'me' },
    r0: {
      pullRequests: {
        totalCount: 51,
        nodes: [
          {
            number: 412,
            title: 'Checkout: keep the cart',
            url: 'https://github.com/acme/storefront/pull/412',
            isDraft: false,
            createdAt: '2026-12-12T12:00:00Z',
            updatedAt: '2026-12-15T11:00:00Z',
            additions: 320,
            deletions: 41,
            changedFiles: 9,
            headRefName: 'fix/cart-session',
            baseRefName: 'main',
            isCrossRepository: false,
            mergeable: 'CONFLICTING',
            reviewDecision: 'CHANGES_REQUESTED',
            author: { login: 'me' },
            comments: { totalCount: 6 },
            labels: { nodes: [{ name: 'bug' }] },
            assignees: { nodes: [] },
            reviewRequests: { nodes: [{ requestedReviewer: { login: 'alex' } }, { requestedReviewer: { slug: 'web' } }] },
            commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] }
          }
        ]
      },
      issues: {
        totalCount: 1,
        nodes: [
          {
            number: 415,
            title: 'Coupon field accepts expired codes',
            url: 'https://github.com/acme/storefront/issues/415',
            createdAt: '2026-12-10T12:00:00Z',
            updatedAt: '2026-12-15T07:00:00Z',
            author: null,
            comments: { totalCount: 4 },
            labels: { nodes: [{ name: 'bug' }] },
            assignees: { nodes: [{ login: 'me' }] }
          }
        ]
      }
    },
    r1: {
      pullRequests: {
        totalCount: 1,
        nodes: [
          {
            number: 88,
            title: 'Rate-limit search',
            url: 'https://github.com/acme/api-server/pull/88',
            isDraft: true,
            createdAt: '2026-12-14T12:00:00Z',
            updatedAt: '2026-12-15T06:00:00Z',
            additions: 1,
            deletions: 1,
            changedFiles: 1,
            headRefName: 'rate-limit',
            baseRefName: 'main',
            isCrossRepository: true,
            mergeable: 'UNKNOWN',
            reviewDecision: null,
            author: { login: 'jo' },
            comments: { totalCount: 0 },
            labels: { nodes: [] },
            assignees: { nodes: [] },
            reviewRequests: { nodes: [] },
            commits: { nodes: [{ commit: { statusCheckRollup: null } }] }
          }
        ]
      },
      issues: { totalCount: 0, nodes: [] }
    },
    r2: null
  },
  errors: [{ type: 'NOT_FOUND', path: ['r2'], message: "Could not resolve to a Repository with the name 'me/dotfiles'." }]
}
