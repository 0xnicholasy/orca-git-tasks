// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Detail, Kind, Mode, Snapshot } from './github'

export {}

declare module 'orca' {
  interface PluginRequests {
    /**
     * Open PRs and issues for every Orca project. Answers the cached snapshot and starts a GitHub
     * load when it is older than the refresh interval; `force` (the Refresh button) loads now,
     * at most once per few seconds.
     */
    'tasks.get': { input: { force?: boolean }; output: Snapshot }
    /** Body, newest comments and reviews, and the checks of one item. */
    'tasks.detail': { input: { repo: string; number: number; kind: Kind }; output: Detail }
    /** Posts a comment on a PR or issue as the `gh` user; answers the comment's URL. */
    'tasks.comment': { input: { repo: string; number: number; body: string }; output: { url: string } }
    /**
     * Starts an agent session for an item: `checkout` and `review` for a PR, `fix` for an issue.
     * Reuses the workspace already on the PR's branch, else creates `pr-N` / `issue-N`.
     */
    'tasks.session': {
      input: { repo: string; number: number; kind: Kind; mode: Mode; fresh?: boolean }
      output: { workspace: string; reused: boolean }
    }
    /** Shows the Orca workspace already working on an item. */
    'tasks.openWorkspace': { input: { workspaceId: string }; output: { opened: boolean } }
  }
  interface PluginPanelEvents {
    /** A load finished (or started): panels draw it without asking. */
    'tasks.changed': Snapshot
  }
}
