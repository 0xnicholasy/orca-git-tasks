// `orca plugin check` renders the panel once per scenario. The requests stand in for the worker,
// so check never calls GitHub; the data is invented (src/fixtures.ts).
import { defineCheck } from 'orca/testing'
import { EMPTY } from './github'
import { SNAPSHOT } from './fixtures'

export default defineCheck({
  loaded: { requests: { 'tasks.get': SNAPSHOT } },
  issues: { requests: { 'tasks.get': SNAPSHOT }, persisted: { plugin: { tab: 'issues' } } },
  flat: { requests: { 'tasks.get': SNAPSHOT }, persisted: { plugin: { grouped: false, sort: 'changes' } } },
  'no-projects': { requests: { 'tasks.get': { ...EMPTY, loadedAt: SNAPSHOT.loadedAt } } },
  'gh-missing': {
    requests: {
      'tasks.get': { ...EMPTY, errors: ["GitHub's command-line tool (gh) was not found. Install it (brew install gh) and run `gh auth login`."] }
    }
  },
  truncated: { requests: { 'tasks.get': { ...SNAPSHOT, truncated: ['acme/storefront'], loading: true } } }
})
