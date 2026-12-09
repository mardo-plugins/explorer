// File Explorer: Obsidian's file explorer as a scope: "app" plugin on the native "left" sidebar.
// Uses explicit mardo.project({root}) primitives, mardo.openFile, mardo.previewFile,
// mardo.revealInFileManager, and split events.

const ROOM = 100000;
const FOLDERS = 200;
const MAX_UNDO = 50;
const PAGE = `<link rel="stylesheet" href="plugin:explorer.css"><nav class="explorer" tabindex="0"></nav><script type="module" src="plugin:explorer.js"></script>`;
const ORDERS = {
  "name": ["name", false], "name-desc": ["name", true],
  "modified": ["modified", false], "modified-asc": ["modified", true],
  "created": ["created", false], "created-asc": ["created", true],
};
const NAMES = new Intl.Collator(undefined, {numeric: true, sensitivity: "base"});
const BAD_NAME = /^\.|^\s*$|[/:]/;

const parent = (path) => path.replace(/[^/]+\/?$/, "");
const nameOf = (path) => path.slice(parent(path).length).replace(/\/$/, "");
const isFolder = (row) => typeof row === "string" && row.endsWith("/");
const split = (path) => {
  const name = nameOf(path), dot = path.endsWith("/") ? -1 : name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
};
const ancestors = (folder) => {
  const parts = folder.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/") + "/");
};
const outermost = (paths) => paths.filter((p) => !paths.some((o) => o !== p && o.endsWith("/") && p.startsWith(o)));
const carry = (open, from, to) => open.map((f) => (from.endsWith("/") && f.startsWith(from) ? to + f.slice(from.length) : f));
const sizeOf = (rows) => rows.reduce((sum, row) => sum + (row.in ?? row).length + 3, 0);
const relPath = (info) => info.path.slice(info.root.replace(/\/$/, "").length + 1);

async function listRaw(project, folder) {
  try { return {entries: await project.list({dir: folder.replace(/\/$/, "")}) ?? [], capped: false}; }
  catch (error) {
    if (error.code !== "cap_exceeded") throw error;
    return {entries: null, capped: true};
  }
}

function formatEntries(rawEntries, sortKey, folder, room) {
  const [by, turned] = ORDERS[sortKey];
  const visible = rawEntries.filter((e) => !e.name.startsWith("."));
  const folders = visible.filter((e) => e.dir);
  const files = visible.filter((e) => !e.dir);
  folders.sort((a, b) => NAMES.compare(a.name, b.name));
  if (by === "name") {
    files.sort((a, b) => NAMES.compare(a.name, b.name));
    if (turned) { files.reverse(); folders.reverse(); }
  } else {
    files.sort((a, b) => (b[by] - a[by]) || NAMES.compare(a.name, b.name));
    if (turned) files.reverse();
  }
  const rows = [
    ...folders.map((e) => folder + e.name + "/"),
    ...files.map((e) => folder + e.name),
  ];
  let fit = 0;
  for (let used = 0; fit < rows.length && (used += rows[fit].length + 3) <= room; fit++);
  return fit === rows.length ? rows : [...rows.slice(0, fit), {in: folder, note: `${(rows.length - fit).toLocaleString("en")} more`}];
}

async function listFolder(project, sortKey, folder, room) {
  const {entries, capped} = await listRaw(project, folder);
  if (capped) return [{in: folder, note: "More than 10,000 items"}];
  return formatEntries(entries, sortKey, folder, room);
}

async function freeName(project, folder, base, ext) {
  const {entries} = await listRaw(project, folder);
  const taken = new Set((entries ?? []).map((e) => e.name.toLowerCase()));
  for (let n = 0; ; n++) {
    const name = `${base}${n ? " " + n : ""}${ext}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

async function listPlaces(project) {
  const folders = [""];
  for (let i = 0; i < folders.length; i++) {
    const {entries} = await listRaw(project, folders[i]);
    for (const e of entries ?? []) {
      if (!e.dir || e.name.startsWith(".")) continue;
      if (folders.length === FOLDERS) return {folders, more: true};
      folders.push(folders[i] + e.name + "/");
    }
  }
  return {folders, more: false};
}

export function onLoad({mardo, settings}) {
  let userOpen = null, lastOpenSetting = settings.open, follow = true, globalSort = "name";
  const views = new Map();

  function makeView(winId, root, {docId = null, current = "", folderPinned = false} = {}) {
    return {
      winId, docId, root, title: nameOf(root + "/") || "/",
      current, open: [], rows: null, sort: globalSort,
      naming: null, namingSeq: 0, pick: null, notice: null, shown: 0,
      undo: [], redo: [], folderPinned: Boolean(folderPinned), isProject: null,
      rebuildGen: 0, navGen: 0, navSeq: 0, chain: Promise.resolve(),
    };
  }

  function runExclusive(v, fn) {
    const next = v.chain.then(fn, fn);
    v.chain = next.catch(() => {});
    return next;
  }

  function isVisible(v) {
    if (!v || !v.rows) return false;
    if (v.folderPinned) return true;
    if (userOpen === true) return true;
    if (userOpen === false) return false;
    if (settings.open === "Always") return true;
    if (settings.open === "In Git or Obsidian projects") return Boolean(v.isProject);
    return false;
  }

  // Strictly window-scoped lookup (never fall back across unrelated windows).
  const viewFor = (winId, itemId) => {
    if (winId && views.has(winId)) return views.get(winId);
    const m = /^(?:explorer|move-to)-(.+)$/.exec(itemId ?? "");
    if (m && views.has(m[1])) return views.get(m[1]);
    return null;
  };

  function openAncestors(v, folder) {
    if (!folder || v.open.includes(folder)) return;
    const missing = ancestors(folder).filter((f) => !v.open.includes(f));
    if (missing.length) v.open = [...v.open, ...missing];
  }

  function revealDoc(v) {
    if (!v.current) return;
    openAncestors(v, parent(v.current));
    v.shown = (v.shown ?? 0) + 1;
  }

  function syncCurrent(v) {
    if (!v.docId) return;
    const info = mardo.editorInfo({editor: v.docId});
    if (info?.path && info.root === v.root) v.current = relPath(info);
  }

  async function rebuild(v, expandAll = false) {
    const project = mardo.project({root: v.root});
    if (!project) { v.rows = null; return; }
    const gen = ++v.rebuildGen;
    const openSet = new Set(v.open);
    const listed = new Map();
    const visited = [];
    let level = [""];
    let room = ROOM, full = false, more = false;

    while (level.length) {
      const batch = [];
      for (const folder of level) {
        if (full && folder !== "" && !openSet.has(folder)) { more = true; continue; }
        batch.push(folder);
      }
      if (!batch.length) break;

      const results = await Promise.all(batch.map((folder) => listRaw(project, folder)));
      if (v.rebuildGen !== gen) return;

      const nextLevel = [];
      for (let i = 0; i < batch.length; i++) {
        const folder = batch[i];
        const {entries, capped} = results[i];
        if (folder === "" && v.isProject === null) {
          v.isProject = Boolean(entries?.some((e) => e.name === ".git" || e.name === ".obsidian"));
        }
        const rows = capped
          ? [{in: folder, note: "More than 10,000 items"}]
          : formatEntries(entries, v.sort, folder, room);
        room -= sizeOf(rows);
        full ||= rows.at(-1)?.note?.endsWith("more") ?? false;
        listed.set(folder, rows);
        visited.push(folder);
        for (const row of rows) {
          if (openSet.has(row) || (expandAll && isFolder(row) && (visited.length + nextLevel.length) <= FOLDERS)) {
            nextLevel.push(row);
          } else if (expandAll && isFolder(row)) {
            more = true;
          }
        }
      }
      level = nextLevel;
    }

    if (v.rebuildGen !== gen) return;
    const rows = [];
    const walk = (folder) => {
      for (const row of listed.get(folder) ?? []) {
        rows.push(row);
        if (listed.has(row)) walk(row);
      }
    };
    walk("");
    v.rows = rows;
    v.open = visited.slice(1).filter((f) => listed.has(f));
    v.title = nameOf(v.root + "/") || "/";
    syncCurrent(v);
    if (more) v.notice = `Opened ${v.open.length} folders; the rest are closed`;
  }

  async function attachFolder(winId, root, pinOpen) {
    if (!winId || !root) return;
    let v = views.get(winId);
    if (!v || v.root !== root) {
      v = makeView(winId, root, {docId: v?.docId ?? null, folderPinned: pinOpen});
      views.set(winId, v);
    } else if (pinOpen) {
      v.folderPinned = true;
    }
    await rebuild(v);
  }

  async function attachEditor(editorId) {
    const info = mardo.editorInfo({editor: editorId});
    if (!info || !info.path || !info.root) return;
    let v = views.get(info.window);
    if (!v || v.root !== info.root) {
      v = makeView(info.window, info.root, {docId: editorId, current: relPath(info)});
      views.set(info.window, v);
      if (follow) revealDoc(v);
      await rebuild(v);
    } else {
      const nextRel = relPath(info);
      const changed = v.current !== nextRel;
      v.docId = editorId;
      v.current = nextRel;
      if (v.rows && v.rows.includes(nextRel)) {
        if (changed && follow) revealDoc(v);
      } else {
        if (follow) revealDoc(v);
        await rebuild(v);
      }
    }
  }

  function recordUndo(v, entry) {
    v.undo.push(entry);
    if (v.undo.length > MAX_UNDO) v.undo.shift();
    v.redo = [];
  }

  async function createEntry(v, project, kind, folder) {
    const ext = kind === "note" ? ".md" : "";
    const name = await freeName(project, folder, "Untitled", ext);
    const ok = kind === "folder"
      ? await project.createDirectory({dir: folder + name})
      : await project.write({path: folder + name, text: "", mode: "create"});
    if (!ok) { v.notice = `“${name}” could not be made here`; return; }
    openAncestors(v, folder);
    const createdPath = folder + name + (kind === "folder" ? "/" : "");
    v.namingSeq++;
    v.naming = {path: createdPath, fresh: kind === "note", created: true};
    recordUndo(v, {op: "create", kind, path: createdPath});
    await rebuild(v);
  }

  async function movePaths(v, project, paths, to) {
    const moved = [];
    for (const path of outermost(paths)) {
      const there = to + nameOf(path) + (path.endsWith("/") ? "/" : "");
      if (parent(path) === to) continue;
      if (path.endsWith("/") && to.startsWith(path)) v.notice = "A folder cannot be moved into itself";
      else if (!(await project.move({from: path, to: there}))) v.notice = `“${nameOf(path)}” is already in ${to ? nameOf(to) : v.title}`;
      else { v.open = carry(v.open, path, there); moved.push({from: path, to: there}); }
    }
    if (moved.length) recordUndo(v, {op: "move", moves: moved});
    await rebuild(v);
  }

  async function runUndo(v, project) {
    v.naming = null;
    const entry = v.undo.pop();
    if (!entry) return;
    if (entry.op === "create") {
      if (entry.kind === "folder") {
        const dir = entry.path.replace(/\/$/, "");
        let entries = null;
        try { entries = await project.list({dir}); }
        catch (error) { if (error.code === "cap_exceeded") { v.notice = `“${nameOf(entry.path)}” is not empty, so Undo left it in place`; return; } throw error; }
        if (entries === null) { v.notice = `“${nameOf(entry.path)}” is already gone`; await rebuild(v); return; }
        if (entries.length > 0) { v.notice = `“${nameOf(entry.path)}” is not empty, so Undo left it in place`; return; }
        if (!(await project.trash({path: entry.path}))) { v.notice = `Could not undo new folder “${nameOf(entry.path)}”`; return; }
        v.open = v.open.filter((f) => !f.startsWith(entry.path));
        v.redo.push(entry);
        v.notice = `Undid new folder “${nameOf(entry.path)}”`;
        await rebuild(v);
        return;
      }
      const text = await project.read({path: entry.path, range: "all"});
      if (text === null) { v.notice = `“${nameOf(entry.path)}” is already gone`; await rebuild(v); return; }
      if (text.length > 0) { v.notice = `“${nameOf(entry.path)}” has text in it, so Undo left it in place`; return; }
      if (!(await project.trash({path: entry.path}))) { v.notice = `Could not undo new note “${nameOf(entry.path)}”`; return; }
      v.redo.push(entry);
      v.notice = `Undid new note “${nameOf(entry.path)}”`;
      await rebuild(v);
      return;
    }
    if (entry.op === "rename") {
      if (!(await project.move({from: entry.to, to: entry.from}))) {
        v.notice = `Could not undo rename of “${nameOf(entry.to)}”`;
        return;
      }
      v.open = carry(v.open, entry.to, entry.from);
      v.redo.push(entry);
      v.notice = `Renamed “${nameOf(entry.to)}” back to “${nameOf(entry.from)}”`;
      await rebuild(v);
      return;
    }
    if (entry.op === "move") {
      const reverted = [];
      for (let i = entry.moves.length - 1; i >= 0; i--) {
        const m = entry.moves[i];
        if (await project.move({from: m.to, to: m.from})) {
          v.open = carry(v.open, m.to, m.from);
          reverted.unshift(m);
        }
      }
      if (!reverted.length) { v.notice = "Could not undo move"; return; }
      v.redo.push({op: "move", moves: reverted});
      v.notice = reverted.length === 1 ? `Moved “${nameOf(reverted[0].from)}” back` : `Moved ${reverted.length} items back`;
      await rebuild(v);
    }
  }

  async function runRedo(v, project) {
    v.naming = null;
    const entry = v.redo.pop();
    if (!entry) return;
    if (entry.op === "create") {
      const folder = parent(entry.path);
      const ok = entry.kind === "folder"
        ? await project.createDirectory({dir: entry.path.replace(/\/$/, "")})
        : await project.write({path: entry.path, text: "", mode: "create"});
      if (!ok) { v.notice = `Could not recreate “${nameOf(entry.path)}”`; return; }
      openAncestors(v, folder);
      v.undo.push(entry);
      v.notice = entry.kind === "folder" ? `Recreated folder “${nameOf(entry.path)}”` : `Recreated “${nameOf(entry.path)}”`;
      await rebuild(v);
      return;
    }
    if (entry.op === "rename") {
      if (!(await project.move({from: entry.from, to: entry.to}))) {
        v.notice = `Could not redo rename of “${nameOf(entry.from)}”`;
        return;
      }
      v.open = carry(v.open, entry.from, entry.to);
      v.undo.push(entry);
      v.notice = `Renamed “${nameOf(entry.from)}” to “${nameOf(entry.to)}”`;
      await rebuild(v);
      return;
    }
    if (entry.op === "move") {
      const reapplied = [];
      for (const m of entry.moves) {
        if (await project.move({from: m.from, to: m.to})) {
          v.open = carry(v.open, m.from, m.to);
          reapplied.push(m);
        }
      }
      if (!reapplied.length) { v.notice = "Could not redo move"; return; }
      v.undo.push({op: "move", moves: reapplied});
      v.notice = reapplied.length === 1 ? `Moved “${nameOf(reapplied[0].from)}”` : `Moved ${reapplied.length} items`;
      await rebuild(v);
    }
  }

  async function syncInitial() {
    const savedOpen = await mardo.storage({mode: "read", key: "open"});
    if (userOpen === null && typeof savedOpen === "boolean") userOpen = savedOpen;
    const app = mardo.appInfo();
    for (const winId of app.windows) {
      const winInfo = mardo.windowInfo({window: winId});
      if (winInfo?.root) await attachFolder(winId, winInfo.root, true);
    }
    for (const editorId of app.editors) await attachEditor(editorId);
  }

  return {
    on: {
      async ready() { await syncInitial(); },
      async openFolder({root, window}) { await attachFolder(window, root, true); },
      async settings() {
        if (settings.open !== lastOpenSetting) {
          lastOpenSetting = settings.open;
          userOpen = null;
          await mardo.storage({mode: "delete", key: "open"});
        }
        for (const v of views.values()) {
          if (!v.rows) await rebuild(v);
        }
      },
      async editorLoaded({editor}) { await attachEditor(editor); },
      async editorChanged({editor}) {
        const info = mardo.editorInfo({editor});
        if (!info) return;
        const existing = views.get(info.window);
        if (!info.path || !info.root) {
          if (existing && !existing.folderPinned) views.delete(info.window);
          return;
        }
        if (!existing || existing.root !== info.root) { await attachEditor(editor); return; }
        if (info.focused || existing.docId === editor || existing.docId === null) {
          existing.docId = editor;
          const next = relPath(info);
          if (existing.current !== next) {
            existing.current = next;
            if (existing.rows && existing.rows.includes(next)) {
              if (follow) revealDoc(existing);
            } else {
              if (follow) revealDoc(existing);
              await rebuild(existing);
            }
          }
        }
      },
      async editorClosed({editor, window}) {
        const v = views.get(window);
        if (!v || v.docId !== editor) return;
        const winInfo = mardo.windowInfo({window});
        const remaining = winInfo?.editors?.find((x) => x !== editor && mardo.editorInfo({editor: x})?.root);
        if (remaining) { await attachEditor(remaining); return; }
        if (v.folderPinned) { v.docId = null; v.current = ""; return; }
        views.delete(window);
      },
      windowClosed({window}) {
        views.delete(window);
      },
      async files({root, paths}) {
        for (const v of views.values()) {
          if (v.root !== root || !v.rows) continue;
          const showing = new Set(["", ...v.open]);
          if (paths.some((p) => p === "./" || showing.has(parent(p)))) await rebuild(v);
          else syncCurrent(v);
        }
      },
      async command({command, window}) {
        const v = viewFor(window, null);
        if (command === "explorer") {
          const nextOpen = !isVisible(v);
          userOpen = nextOpen;
          if (v && !nextOpen) v.folderPinned = false;
          await mardo.storage({mode: "write", key: "open", value: nextOpen});
          if (nextOpen && v && !v.rows) await rebuild(v);
          return;
        }
        if (!v || !v.rows) return;
        userOpen = true;
        await mardo.storage({mode: "write", key: "open", value: true});
        v.notice = null;
        const project = mardo.project({root: v.root});
        if (!project) return;
        if (command === "reveal") { revealDoc(v); await rebuild(v); }
        if (command === "new-note") {
          await runExclusive(v, async () => {
            let folder = settings.where === "The document's folder" ? parent(v.current) : "";
            try {
              const rawCfg = await project.read({path: ".obsidian/app.json", range: "all"});
              if (typeof rawCfg === "string" && rawCfg.trim()) {
                const obsCfg = JSON.parse(rawCfg);
                if (obsCfg.newFileLocation === "folder" && typeof obsCfg.newFileFolderPath === "string") {
                  const clean = obsCfg.newFileFolderPath.trim().replace(/^\/+|\/+$/g, "");
                  if (clean && !clean.includes("..")) {
                    let acc = "";
                    for (const part of clean.split("/").filter(Boolean)) {
                      acc = acc ? `${acc}/${part}` : part;
                      await project.createDirectory({dir: acc}).catch(() => false);
                    }
                    folder = `${clean}/`;
                  }
                } else if (obsCfg.newFileLocation === "current") {
                  folder = parent(v.current);
                }
              }
            } catch {}
            await createEntry(v, project, "note", folder);
          });
        }
      },
      async pick({id, window, data, cancelled}) {
        const v = viewFor(window, id);
        if (!v || !v.rows) return;
        const picked = v.pick?.paths ?? [];
        v.pick = null;
        if (cancelled || typeof data.to !== "string") return;
        const project = mardo.project({root: v.root});
        if (!project) return;
        await runExclusive(v, async () => {
          v.notice = null;
          await movePaths(v, project, picked, data.to);
        });
      },
      async message({id, window, data}) {
        const v = viewFor(window, id);
        if (!v || !v.rows) return;
        const project = mardo.project({root: v.root});
        if (!project) return;

        // Passive navigation & reveal preserve `v.notice` and order via `v.navGen` + `v.navSeq`.
        if (typeof data.preview === "string") {
          const nav = ++v.navGen;
          const seq = typeof data.navSeq === "number" ? data.navSeq : v.navSeq;
          const ok = await mardo.previewFile({root: v.root, path: data.preview, window: v.winId});
          if (seq > v.navSeq) v.navSeq = seq;
          if (v.navGen === nav && ok) v.current = data.preview;
          return;
        }
        if (typeof data.open === "string") {
          const nav = ++v.navGen;
          const seq = typeof data.navSeq === "number" ? data.navSeq : v.navSeq;
          const edId = await mardo.openFile({
            root: v.root, path: data.open, window: v.winId, focus: Boolean(data.focusEditor),
          });
          if (seq > v.navSeq) v.navSeq = seq;
          if (v.navGen === nav && edId) {
            v.docId = edId;
            syncCurrent(v);
          }
          return;
        }
        if (typeof data.toggle === "string") {
          const folder = data.toggle;
          if (v.rows.indexOf(folder) < 0) return;
          if (v.open.includes(folder)) {
            v.open = v.open.filter((f) => !f.startsWith(folder));
            v.rows = v.rows.filter((row) => row === folder || !(row.in ?? row).startsWith(folder));
          } else {
            v.open = [...v.open, folder];
            const gen = v.rebuildGen;
            const added = await listFolder(project, v.sort, folder, ROOM - sizeOf(v.rows));
            if (v.rebuildGen !== gen || !v.open.includes(folder)) return;
            const freshAt = v.rows.indexOf(folder);
            if (freshAt < 0) return;
            const cleaned = v.rows.filter((row) => row === folder || !(row.in ?? row).startsWith(folder));
            const insertAt = cleaned.indexOf(folder);
            if (insertAt < 0) return;
            v.rows = [...cleaned.slice(0, insertAt + 1), ...added, ...cleaned.slice(insertAt + 1)];
          }
          return;
        }
        if (data.hide) {
          userOpen = false;
          v.folderPinned = false;
          await mardo.storage({mode: "write", key: "open", value: false});
          return;
        }
        if (data.finder) {
          await mardo.revealInFileManager({root: v.root, path: data.finder.replace(/\/$/, "")});
          return;
        }

        // Actions below clear any prior notice and serialize mutations per view.
        v.notice = null;
        if (data.follow !== undefined) {
          follow = Boolean(data.follow);
          if (!follow) return;
          revealDoc(v);
          await rebuild(v);
          return;
        }
        if (data.all !== undefined) {
          if (!data.all) v.open = [];
          await rebuild(v, Boolean(data.all));
          return;
        }
        if (data.sort in ORDERS) {
          globalSort = data.sort;
          for (const other of views.values()) {
            other.sort = globalSort;
            if (other.rows) await rebuild(other);
          }
          return;
        }
        if (data.pick) {
          v.pick = {paths: data.pick, ...(await listPlaces(project))};
          return;
        }
        if (data.undo) { await runExclusive(v, () => runUndo(v, project)); return; }
        if (data.redo) { await runExclusive(v, () => runRedo(v, project)); return; }
        if (data.make) {
          await runExclusive(v, () => createEntry(v, project, data.make === "folder" ? "folder" : "note", data.in ?? ""));
          return;
        }
        if (data.rename) {
          await runExclusive(v, async () => {
            const path = data.rename, typed = data.name;
            const fresh = v.naming?.fresh && v.naming.path === path;
            const wasCreated = v.naming?.created && v.naming.path === path;
            let nowPath = path;
            v.naming = null;
            if (typeof typed === "string" && typed !== split(path)[0]) {
              const to = parent(path) + typed + split(path)[1] + (path.endsWith("/") ? "/" : "");
              if (BAD_NAME.test(typed)) v.notice = "A name cannot be empty, begin with a dot, or have / or : in it";
              else if (!(await project.move({from: path, to}))) v.notice = `“${typed}” is already here`;
              else {
                nowPath = to;
                v.open = carry(v.open, path, to);
                const top = v.undo.at(-1);
                if (wasCreated && top?.op === "create" && top.path === path) top.path = to;
                else recordUndo(v, {op: "rename", from: path, to});
              }
            }
            if (fresh) await mardo.openFile({root: v.root, path: nowPath, window: "new"});
            await rebuild(v);
          });
          return;
        }
        if (data.move) {
          await runExclusive(v, () => movePaths(v, project, data.move, data.to ?? ""));
          return;
        }
        if (data.copy) {
          await runExclusive(v, async () => {
            const path = data.copy;
            const text = isFolder(path) ? null : await project.read({path, range: "all"});
            if (text === null) { v.notice = "Only a text file can be duplicated"; return; }
            const [base, ext] = split(path), name = await freeName(project, parent(path), base, ext);
            if (!(await project.write({path: parent(path) + name, text, mode: "create"}))) {
              v.notice = `“${name}” could not be made here`;
            }
            await rebuild(v);
          });
          return;
        }
        if (data.trash) {
          await runExclusive(v, async () => {
            const gone = [];
            for (const path of outermost(data.trash)) {
              if (await project.trash({path})) gone.push(path);
            }
            if (gone.length) {
              v.notice = gone.length === 1
                ? `“${nameOf(gone[0])}” is in the Trash`
                : `${gone.length} items are in the Trash`;
            }
            await rebuild(v);
          });
          return;
        }
      },
    },
    onRender() {
      const items = [];
      for (const v of views.values()) {
        if (!mardo.windowInfo({window: v.winId})) continue;
        if (isVisible(v)) {
          items.push({
            id: `explorer-${v.winId}`,
            kind: "html",
            at: {window: v.winId, place: settings.side === "Right" ? "right" : "left"},
            html: PAGE,
            data: {
              title: v.title, rows: v.rows, open: v.open, current: v.current, sort: v.sort,
              follow, confirm: settings.confirm, navigation: settings.navigation,
              naming: v.naming?.path ?? null, namingSeq: v.namingSeq,
              shown: v.shown, notice: v.notice, navSeq: v.navSeq,
            },
          });
        }
        if (v.pick) {
          const choices = v.pick.folders.map((folder) => ({title: folder || "/", data: {to: folder}}));
          if (v.pick.more) choices.push({title: "More folders were not listed", data: {}});
          items.push({
            id: `move-to-${v.winId}`,
            kind: "picker",
            at: {window: v.winId},
            mode: "filter",
            choices,
          });
        }
      }
      return items;
    },
  };
}
