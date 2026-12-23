# Panel UI kit

Shared by the Git Tasks and Agent Board plugins. This folder is the same in both repos: change it in
one, copy it to the other, and check with
`diff -r orca-git-tasks/src/ui orca-agent-board/src/ui`.

Colours come from the `--orca-*` variables Orca sets in every plugin page. Status colours are Orca's
own values, because Orca does not hand those to plugins.
