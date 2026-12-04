# File Explorer for Mardo

Your project's files as a native sidebar tree in [Mardo](https://mardo.app) — create, rename, move, duplicate, sort, undo/redo, and trash notes and folders right beside your writing.

## Install

**One-command CLI install** (hot-reloads into running Mardo):

```sh
mardo plugin install mardo.explorer
```

**Or from Settings in Mardo:**
1. Download `mardo.explorer-0.9.0.zip` from [Releases](https://github.com/mardo-plugins/explorer/releases).
2. Open **Mardo → Settings (`Cmd-,`) → Plugins**.
3. Click **Install…** and select the downloaded `.zip`.

**Direct release URL install:**

```sh
mardo plugin install https://github.com/mardo-plugins/explorer/releases/download/v0.9.0/mardo.explorer-0.9.0.zip
```

## Features

- **Project & vault tree** with virtualized scrolling (smooth on folders with thousands of files)
- **Header actions:** New Note, New Folder, Sort (6 orders), Auto-reveal current file, Expand / Collapse all
- **Full file management:** inline rename (`F2` or context menu), duplicate, drag-and-drop move, folder picker move, move to Trash (`Delete` / `Cmd-Delete`), Reveal in Finder, Copy path, Option/Shift multi-select
- **Finder-style Undo / Redo:** `Cmd-Z` / `Cmd-Shift-Z` when the sidebar is focused undoes/redoes new empty folders, new empty notes, renames, and moves (protects non-empty folders and notes)
- **Left or Right sidebar:** switch live in **Settings → Plugins → File Explorer → Sidebar position**
- **Drag into editor:** drag any note or image from the tree into your document to insert a Markdown link
- **Obsidian-aware:** respects `.obsidian/app.json` new-note folder settings when present
- **Keyboard toggle:** `Cmd-Ctrl-Opt-E` shows or hides the File Explorer

## Permissions

- `files` — read files and folders in your open document's project and open them in Mardo
- `files:write` — create, rename, move, duplicate, and move files to the Trash inside your open project

## Forking & Modifying

Want to customize it? Fork this repository, edit `explorer.css`, `explorer.js`, or `main.js`, and install your local folder directly:

```sh
mardo plugin install /path/to/your/explorer
```

## License

MIT — Copyright © Floof Logic.
