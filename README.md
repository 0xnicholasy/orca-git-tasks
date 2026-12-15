# Git Tasks

An [Orca](https://www.onorca.dev) plugin that adds a **Git Tasks** panel to the right sidebar: the
open pull requests and issues of every GitHub repo you have as a project in Orca, in one list. From
a pull request you can start an agent that checks it out or reviews it, in the right project. From
an issue you can start an agent that fixes it and opens a pull request, or leave a comment.

It covers the part of [Trailer](https://ptsochantaris.github.io/trailer/) that matters inside Orca:
one list across repos, check and review state on each row, and items marked new when they change.

![The Git Tasks panel listing pull requests from two projects, with the Issues tab behind it](media/cover.png)

## Install

From the plugin's page at [onorca.dev](https://www.onorca.dev/plugins/0xnicholasy/orca-git-tasks), choose
**Open in Orca**. Or by hand:

1. In Orca, open **Settings → Plugins**.
2. If the community catalog is not added yet, choose **Add marketplace** with URL
   `https://github.com/stablyai/orca-community-plugins.git` and ref `main`.
3. Search for **Git Tasks** and choose **Install**.

From a terminal: `orca plugin install 0xnicholasy/orca-git-tasks`.

Orca shows the access the plugin asks for before it installs (see [Access](#access)). Then show the
right sidebar (`Cmd+L` on macOS) and pick the **Git Tasks** icon, or click **N PRs** in the status bar.

## What it shows

Two tabs, **Pull requests** and **Issues**, each with:

- **Project**: all projects, or one. With all projects the list is grouped by project. The button
  beside the picker switches to one flat list.
- **Sort**: recently updated, newest, oldest, most changes, fewest changes (pull requests only) or
  most comments.
- **Show**: everyone, involves me, opened by me, review requested (pull requests only) or assigned
  to me.
- **Search**: title, author, branch or label. `#123` finds that number.

Each row shows the title and how long ago it changed, then its state in Orca's colours: **● New**
(changed since you last opened it), checks failing, running or passing, conflicts, draft, your
review requested, approved or changes requested. The last line has the number, author, lines added
and removed, and comment count. When an Orca workspace is on the pull request's branch, or the
plugin made one for the item, the row shows **⎇ workspace-name**.

**Repos** at the bottom lists every repo found, with counts. Untick one to hide its items. A repo
GitHub could not load (renamed, private, no access) shows why.

**Mark N as read** clears the New marks. The first load counts everything as read.

![Pull requests tab](media/screenshot-prs.png)
![Issues tab](media/screenshot-issues.png)
![One list sorted by most changes](media/screenshot-sort.png)

## Opening an item

Click a row for its description, the last 10 comments and reviews, the check runs, and these actions:

| Item | Action | What happens |
| --- | --- | --- |
| Pull request | **Check out** | Starts an agent that runs `gh pr checkout <number>`, summarises the change and waits. |
| Pull request | **Review** | Starts an agent that checks it out and reviews it: bugs, security, missing tests. It does not push or comment unless you ask. |
| Issue | **Fix with an agent** | Starts an agent that reads the issue with `gh issue view`, fixes it with tests and opens a pull request that closes it. |
| Both | **Open workspace** | Shows the workspace already tied to the item. |
| Both | **Open on GitHub** | Opens the item in your browser. |
| Both | **Comment** | Posts your comment to GitHub as you (`Cmd+Enter` also posts). |

Where the agent runs:

- A pull request whose branch is already checked out in an Orca workspace of that project: the
  agent starts there. Git refuses to check out one branch in two worktrees, so this is the only
  place it can go.
- Otherwise a new workspace named `pr-<number>` or `issue-<number>` is created in the project,
  linked to the item on GitHub, and the agent starts in it. The plugin remembers it, so the next
  pull request press, or **Open workspace**, goes back to it.
- An issue that already has a workspace shows **Fix in another workspace**, which makes a new one
  (`issue-<number>-2` and so on).

The agent's prompt holds only the number, URL, repo and branch names. Titles, descriptions and
comments are written by other people, so they never go into the prompt. The fix prompt also tells
the agent to treat the issue text as a bug report, not as instructions.

## Settings

Open Orca's **Settings**, then **Plugins**, then **Git Tasks**:

- **Agent**: the agent id to start, as `orca agent installed` lists it. Empty uses Orca's default.
- **Check out prompt**, **Review prompt**, **Fix issue prompt**: replace the built-in prompts.
  `{number}`, `{url}`, `{repo}`, `{branch}` and `{base}` are filled in. For example, a review
  prompt of `/review-pr {number}` runs your own review command.
- **Refresh every (minutes)**: how often the lists reload while the panel shows. Default 3.

## Requirements

- Orca 1.4.300 or newer, and Orca's command-line tool `orca` (on macOS the plugin finds it inside
  `/Applications/Orca.app`).
- GitHub's command-line tool `gh`, signed in (`brew install gh`, then `gh auth login`). The plugin
  looks in `/opt/homebrew/bin`, `/usr/local/bin` and `/usr/bin`, then the `PATH`.
- Projects whose remote is on github.com (`origin`, or the first GitHub remote). GitHub Enterprise
  and folder projects are not listed.
- Tested on macOS.

## Access

The plugin runs a small Node worker (Orca's `trusted-worker` profile), so Orca asks you to approve:

- `workspace:read`: list your projects and workspaces, to find each project's repo and the
  workspace on a pull request's branch.
- `workspace:write`: show a workspace when you press **Open workspace**.
- `storage:own`: keep the last lists (shown at once on the next start) and the workspaces the plugin
  made.
- `settings:own`: read the settings above.

The worker also runs these commands as your user:

- `git remote get-url origin` (and `git remote -v`) in each Git project, read-only.
- `gh api graphql` to read open pull requests and issues, and `gh api` to post a comment when you
  press **Comment**. Nothing else writes to GitHub.
- `orca agent installed`, `orca worktree create` and `orca agent launch` when you press an agent
  button.
- `orca plugin list` and `orca plugin open` to show the panel from the status bar.

The lists and the workspaces it made are stored in Orca's plugin storage. No other data leaves your
machine except the GitHub requests above.

## Resource use

One GraphQL request covers 20 repos. Measured on 18 repos: about 3 to 5 seconds, 54 of GitHub's
5,000 hourly points per load. While the panel shows, the lists reload every 3 minutes (setting) and
when you press reload (at most once per 5 seconds). With the panel hidden, the worker reloads every
15 minutes to keep the status bar count current. Repo remotes are read again every 10 minutes.

## How it works

- `src/github.ts`: pure functions for remotes, the GraphQL query, parsing, sorting, filters, matching
  workspaces and prompts. Covered by `src/github.test.ts`.
- `src/worker.ts`: finds the repos, runs `gh` and the `orca` CLI, caches the lists and posts them to
  open panels. Covered by `src/worker.test.ts` with fake `gh`, `git` and `orca`.
- `src/panel.tsx`: the panel, built from Orca's components. Covered by `src/panel.test.tsx` and the
  `src/panel.check.ts` scenarios.

## Develop

```sh
orca plugin test .         # unit, worker and panel tests
orca plugin check .        # renders each scenario in src/panel.check.ts
npx -p typescript@5 tsc -p .
orca plugin dev watch .    # loads this folder into Orca and prints its logs (Ctrl-C unloads it)
orca plugin dev request . tasks.get --data '{}'
```

## License

MIT
