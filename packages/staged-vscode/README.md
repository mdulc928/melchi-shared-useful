# Staged for VS Code

Review the changes an agent staged with [`/stage`](https://github.com/mdulc928/staged-diff#readme), next to your own code.

- **Inline hunks**: open a workspace file and every proposed hunk is marked, with **Apply**, **Keep Mine** and **Comment** above it.
- **Hide annotations**: the eye turns the marks and actions off and on. It is at the top right of the editor for that file, on each file and folder in the sidebar, and on the **Session** panel for the whole session. A file or folder can differ from the rest of its session, and each session remembers its own. Comments stay visible. `staged.inlineHunks` turns annotations off everywhere.
- **Peek or full diff**: click a hunk's summary to peek at it in place, or **Peek Changes** on a file to open all of its hunks. **Open Full Diff** is on every peek.
- **Edit the proposal**: type in the staged side of a full diff and save, or use **Edit** on a hunk to change its proposed lines in the peek.
- **Selected lines**: select part of a hunk, on either side of a diff, to apply or keep only those lines.
- **Comments**: select code and press `Cmd+' C`, or use the `+` in the gutter. This works in every file of the workspace while a session is open, also in files the session does not change; the agent is told those are not staged yet. Edit and delete comments where they are; one button steps a comment from open to addressing (being worked on, or partly handled) to resolved, and back to open. They follow their lines when the agent revises the file.
- **Copy for the agent**: copy one comment, one file's, or all open feedback as a prompt.
- **Sessions**: the sidebar lists this worktree's sessions by the request behind them. Open one to see its intent, references, summary and files, and go back with **All Sessions** at the top. Lists in an intent are shown as lists, whether written as Markdown or as "topic: one; two; three". The status bar switches too. Everything refreshes when the agent changes the session.
- **Mark as done**: finish a session and choose whether to keep it, clear its proposals or delete it. Done sessions move to their own group and can be reopened.
- **Tree or status**: show a session's files as a folder tree or grouped by status, as `t` does in `staged tui`.
- **Summaries**: **File Summary** shows what changes in the file you selected or have open. **Show Intent and Summaries** opens all of them on one page.
- **Session notes**: **Open Session Notes** previews the notes the agent keeps for you in `staged_changes.md`, such as validation results or a draft reply to a reviewer. It is above the list of proposed changes and in the menu of each session.
- **Session ID**: it is at the top of the **Session** panel, with **Copy** next to it. **Copy Session ID** is also in the menu of each session in the list.
- **Sandbox**: a session's folder has no packages or TypeScript config, so imports in its files show as errors. **Link Packages and Config**, in the **Sandbox** menu above the proposed changes, links the workspace's `node_modules` and adds a config that looks in the session first, then in the workspace. **Remove Sandbox** takes them out again. They are not part of the proposal. A package import, such as `@scope/lib` in a monorepo, still loads the workspace's version of a file the session changes.
- **Ask about what you see**: an agent can run `staged serve --view` to learn which session, file and lines this window shows, so "why is this here?" needs no path. Every window reports its own view. Only positions are shared, and the agent cannot move your view.
- **Check and format**: **Check Proposal** runs the project's linters and type checkers on the staged files and lists what they find in the Problems panel. **Format Proposal** runs its formatter. **Run Command on Proposal…** runs your tests, or anything else, in a throwaway copy with the proposal applied.
- **Intent and summaries**: edit them like files; saving writes them to the session.
- **Your own changes**: start a session, add a file from the explorer, propose deleting or renaming one, or bring your git changes in.
- **Between sessions**: move or copy files to another session, or move a single hunk or selected lines.
- **Merge base**: pin the revision applies merge against, or remove it.

## Review a change you already have

This is the other direction, [`/unstage`](https://github.com/mdulc928/staged-diff/blob/main/GUIDE.md#reviewing-a-change-already-in-your-workspace-unstage): the change is in your workspace, such as a checked-out pull request, and you want to review it in parts.

1. Choose **Review Workspace Changes…** above the list of sessions, and what to compare with: `HEAD`, or the branch yours started from.
2. Review the whole change in one session, or copy a request for your agent to split it by intent.
3. To split it yourself, use **Move…** above a hunk, or **Move to Another Session…** on a file or selected lines. Each new session is named by its intent.
4. **Check the Split** confirms that the sessions together are exactly the change, and lists what overlaps or is missing.

Reviewing and splitting never change workspace files. Undo a move by moving the change back.

## Try it

From this folder, build the extension and install it:

```bash
npm install && npm run package
code --install-extension staged-vscode-*.vsix
```

That is all there is to install, as long as the computer has Python 3.8 or newer. The [`staged` CLI](https://github.com/mdulc928/staged-diff) comes with the extension:

- **Without a `staged` of your own**, the extension puts its copy in staged's settings folder (`~/.config/staged/cli`, or `%APPDATA%\staged` on Windows) and keeps it up to date. It works in the editor's terminals right away. For other terminals it adds `~/.local/bin/staged` on macOS and Linux, when nothing is there yet; that folder has to be on your `PATH`. On Windows, add `%APPDATA%\staged\bin` to your `PATH`.
- **With a `staged` on `PATH`**, the extension uses that one and sets up nothing. It must have the `serve` command. If the two speak different protocol versions, the sidebar says which one to update.
- **`staged.path`** makes it use another copy, such as a staged-diff checkout.

Agents need the `/stage` and `/unstage` skills. The extension offers to add them once after setting up the CLI. **Staged: Add /stage and /unstage to Agents…** does it at any time, for Claude Code, Cursor, Codex, Windsurf, Antigravity and Zed.

To remove the CLI and the skills again, uninstall the extension, run `staged uninstall`, and delete the `cli` folder above.

## Keys

On macOS press `Cmd+'`, elsewhere `Ctrl+'`, then:

| Key       | Action                                                                      |
| --------- | --------------------------------------------------------------------------- |
| `S`       | Switch session                                                              |
| `C`       | Comment on the selection                                                    |
| `Y`       | Copy all open feedback for the agent                                        |
| `N` / `P` | Next / previous hunk                                                        |
| `A` / `O` | Apply the hunk at the cursor, or only the selected lines / keep your side   |
| `E`       | Edit the proposed lines of the hunk                                         |
| `V` / `F` | Peek at the hunk / at every hunk in the file                                |
| `D`       | Open the full diff                                                          |
| `H`       | Hide or show annotations in the file                                        |
| `T`       | Files as a folder tree / grouped by status                                  |
| `K`       | Check the proposal                                                          |
| `M`       | Move the hunk at the cursor, or only the selected lines, to another session |

## Settings

| Setting              | Default  | Use                           |
| -------------------- | -------- | ----------------------------- |
| `staged.path`        | `staged` | The CLI to run                |
| `staged.inlineHunks` | `true`   | Mark hunks in workspace files |

The extension also makes the input of VS Code's comment boxes transparent by default, so it is one flat colour while you edit. This applies to every extension's comment boxes; set `editorCommentsWidget.replyInputBackground` in `workbench.colorCustomizations` to change it.

## Limits

- Only the first folder of a multi-root workspace is used.
- Hunks that touch the same lines cannot be moved into one session separately; move them together.
- Hunks are hidden while a workspace file has unsaved edits, because they describe the file on disk.
- VS Code gives extensions no way to put a diff editor between lines, so a peek is a diff block in a comment widget, and editing one uses the plain comment editor, without the file's syntax colours. The first one may open the Comments panel; set `comments.openView` to `never` to stop that.

## Development

```bash
npm install
npm run check         # types
npm test              # line logic and the client, against the staged CLI
npm run test:vscode   # the extension in a real VS Code window with a throwaway profile
```

The CLI that ships is the staged-diff commit pinned in `package.json` under `@melchi/staged`; `npm run bundle` copies it to `cli/`, and packaging and testing do that first. To ship a newer one, run `npm install --save-dev github:mdulc928/staged-diff#<commit>`. To open a project with this folder as the extension, run `code --extensionDevelopmentPath="$PWD" /path/to/your/project`.

The tests run the CLI named by `STAGED_CLI`, else the pinned one.

There is no build step. `lib/client.js` talks to `staged serve`; [SPEC.md](https://github.com/mdulc928/staged-diff/blob/main/SPEC.md) in staged-diff documents the protocol, which any other editor can use.
