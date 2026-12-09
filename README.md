# File Explorer for Mardo

Your project's files as a native sidebar tree in [Mardo](https://mardo.app) — built on a zero-allocation 120 Hz render loop with live Markdown & image preview, Apple Notes / VS Code / Obsidian navigation modes, `mardo <folder>` launch support, and full file management.

![File Explorer sidebar in Mardo showing nested project folders and Markdown files beside a live-previewed document with a native callout and Mermaid diagram](screenshots/preview.png)

## Install (requires Mardo 1.2.0+)

**One-click install:** Open **[mardo.app/plugins](https://mardo.app/plugins/)** and click **Install in Mardo**.

**Or from Settings in Mardo (no Terminal needed):**

1. Download [`mardo.explorer-0.9.4.zip`](https://github.com/mardo-plugins/explorer/releases/download/v0.9.4/mardo.explorer-0.9.4.zip) (or from [Releases](https://github.com/mardo-plugins/explorer/releases)).
2. Open **Mardo → Settings (`⌘,`) → Plugins → Install…** and select the downloaded `.zip` (or the unzipped `mardo.explorer.mardoplugin` folder if Safari unpacked it).

**Or via Terminal** (requires **Mardo → Use Mardo from Terminal…** installed; check `mardo --version` prints `1.2.0` or newer):

```sh
mardo plugin install mardo.explorer
```

## Show & Hide

File Explorer opens automatically when you open a file or folder (you can switch it to **In Git or Obsidian projects** or **Only when I open it** in **Settings (`⌘,`) → Plugins → File Explorer**).

- **Hide:** Click the **sidebar button** in the top-right corner of the Explorer header, or press **`⌃⌥⌘E`**.
- **Show again:** Press **`⌃⌥⌘E`**, or open the Command Palette (**`⇧⌘K`**) and choose **Show or Hide File Explorer**.

## Features

- **120 Hz zero-allocation game loop:** fixed pooled virtualized DOM rows positioned via `translate3d` with single-rAF dirty coalescing—stays butter-smooth on folders with thousands of files
- **Zero-detach live preview:** arrow keys and single-clicks preview Markdown notes and native images instantly in the editor without stealing sidebar focus or leaking open documents (Apple Notes style by default; switch to VS Code or Obsidian navigation modes in Settings)
- **Open folders directly:** run `mardo /path/to/folder` or drop a folder onto Mardo to open it straight into File Explorer (`folders: true`)
- **Clear file extensions & Markdown highlights:** displays real filenames and extensions clearly with subtle Markdown icons
- **Header actions:** New Note, New Folder, Sort (6 orders), Auto-reveal current file, Expand / Collapse all, and Hide sidebar (`⌃⌥⌘E`)
- **Full file management:** inline rename (`F2` or context menu), duplicate, drag-and-drop move, folder picker move, move to Trash (`Delete` / `Cmd-Delete`), Reveal in Finder, Copy path, Option/Shift multi-select
- **Finder-style Undo / Redo:** `Cmd-Z` / `Cmd-Shift-Z` when the sidebar is focused undoes/redoes new empty folders, new empty notes, renames, and moves (protects non-empty folders and notes)
- **Left or Right sidebar:** switch live in **Settings → Plugins → File Explorer → Sidebar position**
- **Drag into editor:** drag any note or image from the tree into your document to insert a Markdown link
- **Obsidian-aware:** respects `.obsidian/app.json` new-note folder settings when present
- **Keyboard toggle:** `Cmd-Ctrl-Opt-E` shows or hides the File Explorer (persists across launches)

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
