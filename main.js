// File Explorer: Obsidian's file explorer as a scope: "app" plugin on the native "left" sidebar.
// Uses explicit mardo.project({root}) primitives, mardo.openFile, mardo.previewFile,
// mardo.revealInFileManager, and split events.

// Allow a 10,000-entry tree with descriptive project-relative names while
// keeping a bound on the total path data sent to the virtualized sidebar.
import {tagTree,affected} from "./notes.js";
import {indexer} from "./indexer.js";

const ROOM = 2 * 1024 * 1024;
const FOLDERS = 200;
const MAX_UNDO = 50;
const PAGE = `<link rel="stylesheet" href="plugin:explorer.css"/><nav class="explorer" tabindex="0"></nav><script type="module" src="plugin:explorer.js"></script>`;
const ORDERS = new Set(["name","name-desc","modified","modified-asc","created","created-asc","order","date"]);
const NAMES = new Intl.Collator("en", {numeric: true, sensitivity: "base"});
// Numeric collation ties "2" with "02", and base sensitivity ignores case.
const byName = (a, b) => NAMES.compare(a.name, b.name) ||
  (a.name === b.name ? 0 : a.name < b.name ? -1 : 1);
const BAD_NAME = /^[.~]|^\s*$|[\\/:\x00-\x1f]/;

const parent = path => path.slice(0,path.lastIndexOf("/",path.length-2)+1);
const nameOf = (path) => path.slice(parent(path).length).replace(/\/$/, "");
const isFolder = (row) => typeof row === "string" && row.endsWith("/");
const split = (path) => {
  const name = nameOf(path), dot = path.endsWith("/") ? -1 : name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
};
const ancestors = (folder) => {
  const result=[];
  for (let at=folder.indexOf("/");at>=0;at=folder.indexOf("/",at+1)) result.push(folder.slice(0,at+1));
  return result;
};
const outermost = (paths) => {
  const selected = new Set(paths);
  if (!paths.some(isFolder)) return [...selected];
  return [...selected].filter(p => {
    for (let slash=p.indexOf("/"); slash>=0 && slash<p.length-1; slash=p.indexOf("/",slash+1)) {
      if (selected.has(p.slice(0,slash+1))) return false;
    }
    return true;
  });
};
function trackMove(v, from, to) {
  const move = path => path === from || (isFolder(from) && path.startsWith(from)) ? to + path.slice(from.length) : path;
  const pins=v.catalog.pins.map(move);
  if (pins.some((p,i)=>p!==v.catalog.pins[i])) {v.catalog.pins=pins;v.savePins=true;}
  v.open = v.open.map(move);
  v.recent = v.recent.map(move);
  v.current = move(v.current);
  v.docPath = move(v.docPath);
}
const sizeOf = (rows) => rows.reduce((sum, row) => sum + (row.in ?? row).length + 3, 0);
const safePath = path => typeof path === "string" && path.isWellFormed() && !/^~|[\\:\x00-\x1f]/.test(path) &&
  path.replace(/\/$/, "").split("/").every(part => part && part !== "." && part !== "..");
const relPath = info => {
  if (typeof info?.root !== "string" || !info.root || typeof info.path !== "string" || !info.path) return "";
  const prefix = info.root.replace(/\/+$/, "") + "/";
  const path = info.path.startsWith(prefix) ? info.path.slice(prefix.length) : info.path;
  return safePath(path) && !isFolder(path) ? path : "";
};
const hiddenPath = path => /(^|\/)\./.test(path);

async function listRaw(project, folder) {
  try {
    const entries = await project.list({dir: folder.replace(/\/$/, "")});
    if (!entries) return {error: "Folder unavailable"};
    const seen = new Set();
    return {entries: entries.filter(e => {
      if (!safePath(e?.name) || e.name.includes("/") || seen.has(e.name)) return false;
      seen.add(e.name);
      return true;
    })};
  } catch (error) {
    return {error: error?.code === "cap_exceeded" ? "More than 10,000 items" : "Could not read folder"};
  }
}

function sortNames(list) {
  // Group numbered series by prefix, including mixed languages and suffixes.
  // Check the final order with the real collator. Case, accents or mixed
  // numeral systems can interleave two series and require a full sort.
  if (list.length>=256) {
    const groups=new Map();
    for (const entry of list) {
      const match=/^(\D*)(\d{1,15})(?!\d)/.exec(entry.name);
      const prefix=match ? match[1] : entry.name;
      if (!groups.has(prefix)) groups.set(prefix,[]);
      groups.get(prefix).push({entry,number:match ? Number(match[2]) : 0});
      if (groups.size>list.length/4) break;
    }
    if (groups.size<=list.length/4) {
      const series=Array.from(groups.values());
      for (const group of series) group.sort((a,b)=>a.number-b.number || byName(a.entry,b.entry));
      series.sort((a,b)=>byName(a[0].entry,b[0].entry));
      let i=0;
      for (const group of series) for (const item of group) list[i++]=item.entry;
      if (list.every((e,i)=>!i || byName(list[i-1],e)<=0)) return;
    }
  }
  list.sort(byName);
}

function formatEntries(rawEntries, folder, room, hidden) {
  const folders=[],files=[];
  for (const e of rawEntries) {
    if (hidden || !e.name.startsWith(".")) (e.dir ? folders : files).push(e);
  }
  sortNames(folders);
  sortNames(files);
  const rows = [
    ...folders.map((e) => folder + e.name + "/"),
    ...files.map((e) => folder + e.name),
  ];
  let fit = 0;
  for (let used = 0; fit < rows.length && (used += rows[fit].length + 3) <= room; fit++);
  return fit === rows.length ? rows : [...rows.slice(0, fit), {in: folder, note: `${(rows.length - fit).toLocaleString("en")} more`}];
}

async function listFolder(project, folder, room, hidden,meta) {
  const {entries, error} = await listRaw(project, folder);
  if (entries) for (const e of entries) meta.set(folder+e.name,e);
  return error ? [{in: folder, note: error}] : formatEntries(entries, folder, room, hidden);
}

async function freeName(project, folder, base, ext) {
  const {entries} = await listRaw(project, folder);
  const key = name => name.normalize().toLowerCase();
  const taken = new Set((entries ?? []).map((e) => key(e.name)));
  for (let n = 0; ; n++) {
    const name = `${base}${n ? " " + n : ""}${ext}`;
    if (!taken.has(key(name))) return name;
  }
}

async function listPlaces(project, hidden) {
  const folders = [""];
  for (let i = 0; i < folders.length; i++) {
    const {entries} = await listRaw(project, folders[i]);
    for (const e of entries ?? []) {
      if (!e.dir || (!hidden && e.name.startsWith("."))) continue;
      if (folders.length === FOLDERS) return {folders, more: true};
      folders.push(folders[i] + e.name + "/");
    }
  }
  return {folders, more: false};
}

export function onLoad({mardo, settings={}}) {
  settings ??= {};
  const showHidden=()=>settings.showHiddenFiles===true;
  let userOpen = null, lastOpenSetting = settings.open;
  const views = new Map();
  let disposed = false;
  const live = v => !disposed && views.get(v.winId) === v;
  const index=indexer(mardo,settings,live,relPath,safePath);
  let serial=0;
  function picker(v,title,choices,choose) {
    v.pick={id:"explorer-choice-"+(++serial),title,choices,choose};
  }
  function tags(v) {
    v.tagsRequested=false;
    picker(v,"Tags in expanded notes",tagTree(v.details),({tag})=>{
      v.tag=tag;
      if (!tag && !settings.noteDetails) index.prepare(v);
    });
  }
  async function pin(v,path) {
    if (!path || !safePath(path) || !showHidden() && hiddenPath(path)) return;
    const pins=v.catalog.pins;
    v.catalog.pins=pins.includes(path) ? pins.filter(p=>p!==path) : pins.concat(path).slice(-100);
    for (const view of views.values()) if (view.root===v.root && view.rows) index.sorted(view);
    await index.persist(v);
  }
  async function folderNote(v,folder) {
    if (!folder || !safePath(folder) || !isFolder(folder)) {v.notice="Choose a folder below the project root";return;}
    const project=projectFor(v);
    if (!project) return;
    const path=folder+nameOf(folder)+".md";
    const {entries}=await listRaw(project,folder);
    if (!entries || !live(v)) {v.notice="Folder unavailable";return;}
    if (!entries.some(e=>e.name===nameOf(path))) {
      if (!await project.write({path,text:"",mode:"create"})) {v.notice="Could not create folder note";return;}
      recordUndo(v,{op:"create",kind:"note",path});
    }
    if (!live(v)) return;
    openAncestors(v,folder);
    await rebuild(v);
    if (live(v)) await mardo.openFile({root:v.root,path,window:v.winId,focus:true});
  }
  function guard(v,paths,moving,action) {
    if (settings.guardLinks!==false) {
      const sources=affected(v.links,paths,moving);
      const pending=v.nextAlarm && paths.some(p=>!v.naming?.created || v.naming.path!==p);
      if (sources.length || pending) {
        const gen=v.rebuildGen;
        const title=pending ? "Still indexing · link check incomplete" : "Links may break · references are left unchanged";
        picker(v,title,[
          {title:"Cancel and review links",data:{proceed:false}},
          ...sources.map(path=>({title:path,detail:"Open for review",data:{path}})),
          {title:"Continue without rewriting links",data:{proceed:true}}
        ],data=>{
          if (gen!==v.rebuildGen || !paths.every(p=>v.paths.has(p))) { v.notice="Tree changed · try again";return; }
          if (data.path) return mardo.openFile({root:v.root,path:data.path,window:v.winId,focus:true});
          if (data.proceed) return runExclusive(v,action);
        });
        return;
      }
    }
    return runExclusive(v,action);
  }
  const remember = (v, path) => {
    if (!safePath(path) || (!showHidden() && hiddenPath(path))) return;
    v.recent = [path, ...v.recent.filter(p => p !== path)].slice(0, 5);
  };

  // A queued action must never continue mutating a closed or replaced project.
  function projectFor(v) {
    const project = live(v) && mardo.project({root: v.root});
    if (!project) return null;
    const handle = {};
    for (const method of ["list", "read", "write", "createDirectory", "move", "trash"]) {
      handle[method] = args => live(v) ? project[method](args) : Promise.resolve(null);
    }
    return handle;
  }

  function makeView(winId, root, {docId = null, current = "", folderPinned = false} = {}) {
    return {
      catalog:index.catalog(root),meta:new Map(),details:{},links:{},tag:"",tagsRequested:false,
      winId, docId, root, title: nameOf(root + "/") || "/",
      current, preview: false, docPath: current, recent: [], open: [], rows: null,
      sort: "name", follow: true, userOpen,
      naming: null, namingSeq: 0, pick: null, notice: null, shown: 0,
      undo: [], redo: [], folderPinned: Boolean(folderPinned), isProject: null,
      rebuildGen: 0, expanding: new Map(), navGen: 0, navSeq: 0, chain: Promise.resolve(),
    };
  }

  function runExclusive(v, fn) {
    v.chain = v.chain.then(() => live(v) && fn()).catch(error => {
      v.notice = error?.code === "cap_exceeded" ? "File or folder exceeds Mardo’s limit" : "File operation failed";
    });
    return v.chain;
  }

  async function rememberOpen(v,mode,value) {
    try {
      const request={mode,key:"open"};
      if (mode==="write") request.value=value;
      if (await mardo.storage(request)===false && mode==="write" && v) v.notice="Sidebar preference unsaved";
    } catch { if (v) v.notice="Sidebar preference unsaved"; }
  }

  function isVisible(v) {
    if (!v || !v.rows) return false;
    if (v.folderPinned) return true;
    if (v.userOpen !== null) return v.userOpen;
    if (settings.open === "In Git or Obsidian projects") return Boolean(v.isProject);
    return settings.open!=="Only when I open it";
  }

  // Strictly window-scoped lookup (never fall back across unrelated windows).
  const viewFor = (winId, itemId) => {
    if (winId) return !itemId || itemId === "explorer-"+winId || itemId === "move-to-"+winId ? views.get(winId) : null;
    const m = /^(?:explorer|move-to)-(.+)$/.exec(itemId ?? "");
    if (m && views.has(m[1])) return views.get(m[1]);
    return null;
  };

  function openAncestors(v, folder) {
    if (!folder || v.open.includes(folder)) return;
    const open=new Set(v.open);
    const missing = ancestors(folder).filter(f=>!open.has(f));
    if (missing.length) v.open = [...v.open, ...missing];
  }

  function revealDoc(v) {
    if (!v.current) return;
    openAncestors(v, parent(v.current));
    v.shown = (v.shown ?? 0) + 1;
  }

  function syncCurrent(v) {
    if (!v.docId || v.preview || !live(v)) return;
    const info = mardo.editorInfo({editor: v.docId});
    if (info?.root === v.root && relPath(info)) v.current = v.docPath = relPath(info);
  }

  async function rebuild(v, expandAll = false) {
    const project = projectFor(v);
    if (!project) { v.rows = null; return; }
    const gen = ++v.rebuildGen;
    v.nextAlarm=null;
    const ready=index.load(v.catalog);
    const meta=new Map();
    const requested = v.open;
    const openSet = new Set(requested);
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

      const results = [];
      for (let i = 0; i < batch.length; i += 16) {
        results.push(...await Promise.all(batch.slice(i, i+16).map(folder => listRaw(project, folder))));
        if (!live(v) || v.rebuildGen !== gen) return;
      }

      const nextLevel = [];
      for (let i = 0; i < batch.length; i++) {
        const folder = batch[i];
        const {entries, error} = results[i];
        if (entries) for (const e of entries) meta.set(folder+e.name,e);
        if (folder === "" && entries) {
          v.isProject = Boolean(entries?.some((e) => e.name === ".git" || e.name === ".obsidian"));
        }
        const rows = error
          ? [{in: folder, note: error}]
          : formatEntries(entries, folder, room, showHidden());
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

    await ready;
    if (!live(v) || v.rebuildGen !== gen) return;
    // A toggle can arrive while the sort or watcher is waiting for listings.
    // Reconcile against the latest expansion state before publishing any rows.
    if (requested !== v.open) return rebuild(v);
    const rows = [];
    const walk = (folder) => {
      for (const row of listed.get(folder) ?? []) {
        rows.push(row);
        if (listed.has(row)) walk(row);
      }
    };
    walk("");
    v.rows = rows;
    v.paths = new Set(rows);
    v.meta=meta;
    index.prepare(v);
    if (v.savePins) {v.savePins=false;await index.persist(v);}
    v.recent = v.recent.filter(path => {
      if (!showHidden() && hiddenPath(path)) return false;
      const siblings = listed.get(parent(path));
      return !siblings || siblings.includes(path) || !!siblings.at(-1)?.note;
    });
    v.open = visited.slice(1).filter((f) => listed.has(f));
    v.title = nameOf(v.root + "/") || "/";
    syncCurrent(v);
    if (more) v.notice = `Opened ${v.open.length} folders; the rest are closed`;
  }

  async function attachFolder(winId, root, pinOpen) {
    if (disposed || !winId || !root) return;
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
    if (disposed || !relPath(info)) return;
    let v = views.get(info.window);
    if (!v || v.root !== info.root) {
      v = makeView(info.window, info.root, {docId: editorId, current: relPath(info)});
      views.set(info.window, v);
      remember(v, v.current);
      if (v.follow) revealDoc(v);
      await rebuild(v);
    } else {
      const nextRel = relPath(info);
      const changed = v.current !== nextRel;
      if (v.docId!==editorId) v.navGen++;
      v.docId = editorId;
      v.preview = false;
      v.current = v.docPath = nextRel;
      remember(v, nextRel);
      if (v.rows && v.paths.has(nextRel)) {
        if (changed && v.follow) revealDoc(v);
      } else {
        if (v.follow) revealDoc(v);
        await rebuild(v);
      }
    }
  }

  function recordUndo(v, entry) {
    v.undo.push(entry);
    if (v.undo.length > MAX_UNDO) v.undo.shift();
    v.redo = [];
  }

  async function newNote(v, project) {
    const current = parent(v.docPath || v.current);
    let folder = settings.where === "The document's folder" ? current : "";
    let config;
    try { config = JSON.parse(await project.read({path: ".obsidian/app.json", range: "all"})); }
    catch { /* A missing or malformed Obsidian config leaves the local setting in force. */ }
    if (config?.newFileLocation === "root") folder = "";
    if (config?.newFileLocation === "current") folder = current;
    if (config?.newFileLocation === "folder" && typeof config.newFileFolderPath === "string") {
      const clean = config.newFileFolderPath.trim().replace(/\/+$/g, "");
      if (safePath(clean) && (!hiddenPath(clean) || showHidden()) && !clean.split("/").some(p=>/^\.git$/i.test(p))) {
        folder = clean + "/";
        for (const dir of ancestors(folder)) await project.createDirectory({dir: dir.slice(0,-1)});
      }
    }
    return createEntry(v, project, "note", folder);
  }

  async function createEntry(v, project, kind, folder) {
    if (!showHidden() && hiddenPath(folder)) {
      v.notice = "Enable Show hidden files and folders to create an item here";
      return;
    }
    v.tag="";
    const ext = kind === "note" ? ".md" : "";
    const name = await freeName(project, folder, "Untitled", ext);
    const ok = kind === "folder"
      ? await project.createDirectory({dir: folder + name})
      : await project.write({path: folder + name, text: "", mode: "create"});
    if (!ok) { v.notice = `“${name}” could not be made here`; return; }
    openAncestors(v, folder);
    const createdPath = folder + name + (kind === "folder" ? "/" : "");
    v.namingSeq++;
    v.naming = showHidden() || !hiddenPath(createdPath)
      ? {path: createdPath, fresh: kind === "note", created: true} : null;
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
      else { trackMove(v, path, there); moved.push({from: path, to: there}); }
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
      const openDirty = mardo.appInfo().editors.some(editor => {
        const info = mardo.editorInfo({editor});
        const path=relPath(info);
        return path && info.root.replace(/\/$/,"")+"/"+path === v.root.replace(/\/$/, "") + "/" + entry.path && (info.dirty || info.capped);
      });
      if (openDirty) {
        v.undo.push(entry);
        v.notice = "Undo left the open note in place because it may contain unsaved edits";
        return;
      }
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
      trackMove(v, entry.to, entry.from);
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
          trackMove(v, m.to, m.from);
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
      trackMove(v, entry.from, entry.to);
      v.undo.push(entry);
      v.notice = `Renamed “${nameOf(entry.from)}” to “${nameOf(entry.to)}”`;
      await rebuild(v);
      return;
    }
    if (entry.op === "move") {
      const reapplied = [];
      for (const m of entry.moves) {
        if (await project.move({from: m.from, to: m.to})) {
          trackMove(v, m.from, m.to);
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
    let savedOpen;
    try { savedOpen = await mardo.storage({mode: "read", key: "open"}); }
    catch { /* A failed preference read must not suppress the project tree. */ }
    if (userOpen === null && typeof savedOpen === "boolean") userOpen = savedOpen;
    if (disposed) return;
    const app = mardo.appInfo();
    for (const winId of app.windows) {
      const winInfo = mardo.windowInfo({window: winId});
      const ids = winInfo?.editors ?? app.editors.filter(editor => mardo.editorInfo({editor})?.window === winId);
      const infos = ids.map(editor => mardo.editorInfo({editor})).filter(i => i?.window===winId && relPath(i));
      const target = infos.find(i => i.focused) ?? infos.at(-1);
      // Start with the focused note's ancestors. Listing a bare project
      // first would immediately reload its root for every nested note.
      if (target) await attachEditor(target.id);
      else if (winInfo?.root) await attachFolder(winId, winInfo.root, false);
      const v = views.get(winId);
      if (!v) continue;
      for (const info of infos) if (info.root === v.root) remember(v, relPath(info));
      if (target) remember(v, relPath(target));
    }

  }

  return {
    on: {
      async alarm({id}) {
        for (const v of views.values()) if (v.nextAlarm && id===v.nextAlarm) {
          const project=projectFor(v);
          if (!project) {v.nextAlarm=null;continue;}
          await index.batch(v,project);
          if (live(v) && !v.nextAlarm && v.tagsRequested) tags(v);
        }
      },
      pause({editor}) {
        index.invalidate();
        const info=mardo.editorInfo({editor});
        if (!info) return;
        for (const v of views.values()) if (v.root===info.root && v.indexing && index.updateLive(v,info) &&
          (v.sort==="order" || v.sort==="date")) index.sorted(v);
      },
      async ready() { await syncInitial(); },
      async openFolder({root, window}) { await attachFolder(window, root, true); },
      async settings() {
        index.invalidate();
        if (settings.open !== lastOpenSetting) {
          lastOpenSetting = settings.open;
          userOpen = null;
          for (const v of views.values()) v.userOpen=null;
          await rememberOpen(null,"delete");
        }
        for (const v of views.values()) {
          v.pick=null;v.tag="";v.tagsRequested=false;
          if (!showHidden()) {
            if (v.naming && hiddenPath(v.naming.path)) v.naming=null;
            if (v.preview && hiddenPath(v.current)) { v.preview=false; v.current=v.docPath; }
          }
          await rebuild(v);
        }
      },
      async editorLoaded({editor}) { index.invalidate();await attachEditor(editor); },
      async editorChanged({editor}) {
        index.invalidate();
        const info = mardo.editorInfo({editor});
        if (!info) return;
        const existing = views.get(info.window);
        const next = relPath(info);
        if (next) for (const v of views.values()) {
          if (v.root===info.root && v.indexing && (info.capped || info.byteCount>65536 || v.suppressed.has(next)) &&
              index.updateLive(v,info)) index.sorted(v);
        }
        if (!next || (existing && existing.docId !== editor && !info.focused)) return;
        if (!existing || existing.root !== info.root || existing.docId !== editor || existing.docPath !== next) {
          await attachEditor(editor);
        }
      },
      async editorClosed({editor, window}) {
        index.invalidate();
        const v = views.get(window);
        if (!v || v.docId !== editor) return;
        const winInfo = mardo.windowInfo({window});
        const remaining = winInfo?.editors?.find((x) => x !== editor && mardo.editorInfo({editor: x})?.root);
        if (remaining) { await attachEditor(remaining); return; }
        if (v.folderPinned || winInfo?.root === v.root || winInfo?.editors?.some(id => id !== editor)) { v.docId = null; v.docPath = ""; if (!v.preview) v.current = ""; return; }
        views.delete(window);
      },
      windowClosed({window}) {
        index.invalidate();
        views.delete(window);
      },
      async files({root, paths}) {
        index.invalidate();
        for (const v of views.values()) {
          if (v.root !== root || !v.rows) continue;
          for (const path of paths) v.catalog.records.delete(path);
          const showing = new Set(["", ...v.open]);
          if (paths.some((p) => p === "./" || showing.has(parent(p)))) await rebuild(v);
          else syncCurrent(v);
        }
      },
      async command({command, window}) {
        const v = viewFor(window, null);
        if (command === "explorer") {
          const nextOpen = !isVisible(v);
          if (v) v.userOpen = nextOpen;
          else userOpen = nextOpen;
          if (v && !nextOpen) {v.folderPinned=false;v.pick=null;v.tagsRequested=false;}
          await rememberOpen(v,"write",nextOpen);
          if (nextOpen && v && !v.rows) await rebuild(v);
          return;
        }
        if (!v || !v.rows) return;
        v.userOpen = true;
        const selected=v.current, nav=v.navGen;
        await rememberOpen(v,"write",true);
        if (!live(v) || selected!==v.current || nav!==v.navGen) return;
        v.notice = null;
        const project = projectFor(v);
        if (!project) return;
        if (command==="toggle-pin") return pin(v,v.current);
        if (command==="folder-note") return runExclusive(v,()=>folderNote(v,parent(v.current)));
        if (command==="browse-tags") {
          v.tagsRequested=true;
          index.prepare(v);
          if (!v.nextAlarm) tags(v);
          return;
        }
        if (command==="pinned-notes") {
          const pins=v.catalog.pins.filter(p=>showHidden() || !hiddenPath(p));
          picker(v,pins.length ? "Pinned paths" : "No pins yet",pins.map(path=>({title:path,data:{path}})),async ({path})=>{
            v.tag="";
            openAncestors(v,isFolder(path) ? path : parent(path));
            await rebuild(v);
            if (!live(v)) return;
            if (!v.paths.has(path)) {v.notice="Pinned path unavailable";return;}
            if (!isFolder(path)) await mardo.openFile({root:v.root,path,window,focus:true});
          });
          return;
        }
        if (command === "reveal") { v.navGen++;v.tag=""; v.preview = false; syncCurrent(v); revealDoc(v); await rebuild(v); }
        if (command === "new-note") await runExclusive(v, () => newNote(v, project));
      },
      async pick({id, window, data, cancelled}) {
        const custom=views.get(window);
        if (custom?.pick?.choose && custom.pick.id===id) {
          const p=custom.pick;
          custom.pick=null;
          const choice=p.choices.find(row=>JSON.stringify(row.data)===JSON.stringify(data));
          if (!cancelled && choice && isVisible(custom)) return p.choose(choice.data);
          return;
        }
        const v = viewFor(window, id);
        if (!v || !v.rows) return;
        if (id !== "move-to-"+v.winId || !v.pick || v.pick.choose) return;
        const {paths: picked, folders} = v.pick;
        v.pick = null;
        if (cancelled || !folders.includes(data?.to)) return;
        const project = projectFor(v);
        if (!project) return;
        await guard(v,picked,true,async () => {
          v.notice = null;
          await movePaths(v, project, picked, data.to);
        });
      },
      async message({id, window, data}) {
        const v = viewFor(window, id);
        if (!isVisible(v) || id !== "explorer-"+v.winId || !data || typeof data !== "object") return;
        const known = path => safePath(path) && v.paths.has(path);
        const directory = path => path === "" || (isFolder(path) && known(path));
        const file = path => safePath(path) && !isFolder(path) && (v.paths.has(path) || v.recent.includes(path));
        const actions = ["pin","folderNote","copyPath","clearTag","preview","open","toggle","hide","finder","follow","all","sort","pick","undo","redo","make","rename","move","copy","trash"];
        if (actions.filter(k => Object.hasOwn(data,k)).length !== 1) return;
        if ("pin" in data) return known(data.pin) ? pin(v,data.pin) : undefined;
        if ("folderNote" in data) return data.folderNote && directory(data.folderNote) ?
          runExclusive(v,()=>folderNote(v,data.folderNote)) : undefined;
        if ("copyPath" in data) {
          if (known(data.copyPath) && !await mardo.clipboard({mode:"write",text:data.copyPath.replace(/\/$/,"")}).catch(()=>false))
            v.notice="Could not copy path";
          return;
        }
        if (data.clearTag===true) {v.tag="";return;}
        for (const k of ["pick","trash","move"]) {
          const paths = data[k];
          if (paths !== undefined && (!Array.isArray(paths) || !paths.length || paths.length > 1000 || !paths.every(known))) return;
        }
        if ("move" in data && !directory(data.to)) return;
        if ("make" in data && (!["folder","note"].includes(data.make) || !directory(data.in ?? ""))) return;
        if ("rename" in data && (!known(data.rename) || ("name" in data && (typeof data.name !== "string" || !data.name.isWellFormed())))) return;
        if ("toggle" in data && (!known(data.toggle) || !isFolder(data.toggle))) return;
        if ("finder" in data && !known(data.finder)) return;
        for (const k of ["open","preview","copy"]) if (k in data && !file(data[k])) return;
        for (const k of ["follow","all","undo","redo","hide","focusEditor"]) if (k in data && typeof data[k] !== "boolean") return;
        if ("sort" in data && (typeof data.sort !== "string" || !ORDERS.has(data.sort))) return;
        if ("navSeq" in data && (!Number.isSafeInteger(data.navSeq) || data.navSeq < 0)) return;
        if (data.navSeq != null && data.navSeq < v.navSeq) return;
        // Reserve the sequence before awaiting the host. A delayed older
        // message must not supersede an in-flight preview or open.
        if (data.preview || data.open) v.navSeq = data.navSeq ?? v.navSeq;
        // Passive navigation & reveal preserve `v.notice` and order via `v.navGen` + `v.navSeq`.
        if (typeof data.preview === "string") {
          const nav = ++v.navGen;
          const ok = await mardo.previewFile({root: v.root, path: data.preview, window: v.winId}).catch(() => false);
          if (live(v) && v.navGen === nav && ok) { v.preview = true; v.current = data.preview; }
          return;
        }
        if (typeof data.open === "string") {
          const nav = ++v.navGen;
          const edId = await mardo.openFile({
            root: v.root, path: data.open, window: v.winId, focus: Boolean(data.focusEditor),
          }).catch(() => false);
          if (live(v) && v.navGen === nav && edId) {
            v.preview = false;
            remember(v, data.open);
            if (mardo.editorInfo({editor: edId})?.window === v.winId) { v.docId = edId; syncCurrent(v); }
          }
          return;
        }
        const project = projectFor(v);
        if (!project) return;
        if (typeof data.toggle === "string") {
          const folder = data.toggle;
          if (v.open.includes(folder)) {
            v.open = v.open.filter((f) => !f.startsWith(folder));
            v.rows = v.rows.filter((row) => row === folder || !(row.in ?? row).startsWith(folder));
          } else {
            v.open = [...v.open, folder];
            const gen = v.rebuildGen;
            const listing = listFolder(project, folder, ROOM - sizeOf(v.rows), showHidden(),v.meta);
            v.expanding.set(folder, listing);
            const added = await listing;
            if (v.expanding.get(folder) !== listing) return;
            v.expanding.delete(folder);
            if (v.rebuildGen !== gen || !v.open.includes(folder)) return;
            const freshAt = v.rows.indexOf(folder);
            if (freshAt < 0) return;
            const cleaned = v.rows.filter((row) => row === folder || !(row.in ?? row).startsWith(folder));
            const insertAt = cleaned.indexOf(folder);
            if (insertAt < 0) return;
            v.rows = [...cleaned.slice(0, insertAt + 1), ...added, ...cleaned.slice(insertAt + 1)];
          }
          v.paths = new Set(v.rows);
          index.prepare(v);
          return;
        }
        if (data.hide) {
          v.navGen++;
          v.pick=null;v.tagsRequested=false;
          v.userOpen = false;
          v.folderPinned = false;
          await rememberOpen(v,"write",false);
          return;
        }
        if (data.finder) {
          await mardo.revealInFileManager({root: v.root, path: data.finder.replace(/\/$/, "")});
          return;
        }

        // Actions below clear any prior notice and serialize mutations per view.
        v.notice = null;
        if (data.follow !== undefined) {
          v.follow = data.follow;
          if (!v.follow) return;
          revealDoc(v);
          await rebuild(v);
          return;
        }
        if (data.all !== undefined) {
          if (!data.all) v.open = [];
          await rebuild(v, Boolean(data.all));
          return;
        }
        if (ORDERS.has(data.sort)) {
          if (v.sort===data.sort) return;
          v.sort = data.sort;
          if (v.indexing!==index.enabled(v)) index.prepare(v);
          else index.sorted(v);
          return;
        }
        if (data.pick) {
          const gen = v.rebuildGen;
          const {folders, more} = await listPlaces(project, showHidden());
          if (!live(v) || v.rebuildGen !== gen) return;
          const choices = folders.map(folder => ({title: folder || "/", data: {to: folder}}));
          if (more) choices.push({title: "More folders were not listed", data: {}});
          v.pick = {paths: data.pick, folders, choices};
          return;
        }
        if (data.undo) { await runExclusive(v, () => runUndo(v, project)); return; }
        if (data.redo) { await runExclusive(v, () => runRedo(v, project)); return; }
        if (data.make) {
          await runExclusive(v, () => data.make === "note" && data.in === undefined
            ? newNote(v, project) : createEntry(v, project, data.make, data.in ?? ""));
          return;
        }
        if (data.rename) {
          await guard(v, data.name && data.name!==split(data.rename)[0] ? [data.rename] : [], false, async () => {
            const path = data.rename, typed = data.name;
            const fresh = v.naming?.fresh && v.naming.path === path;
            const wasCreated = v.naming?.created && v.naming.path === path;
            let nowPath = path;
            v.naming = null;
            if (typeof typed === "string" && typed !== split(path)[0]) {
              const ext=split(path)[1];
              const suffix=ext && !typed.toLowerCase().endsWith(ext.toLowerCase()) ? ext : "";
              const to = parent(path) + typed + suffix + (path.endsWith("/") ? "/" : "");
              if (BAD_NAME.test(typed)) v.notice = "Choose a name without a leading dot, tilde, slash, backslash or colon";
              else if (!(await project.move({from: path, to}))) v.notice = `“${typed}” is already here`;
              else {
                nowPath = to;
                trackMove(v, path, to);
                const top = v.undo.at(-1);
                if (wasCreated && top?.op === "create" && top.path === path) top.path = to;
                else recordUndo(v, {op: "rename", from: path, to});
              }
            }
            if (fresh && live(v)) {
              const ed = await mardo.openFile({root: v.root, path: nowPath, window: v.winId});
              if (ed && live(v)) {
                v.preview = false;
                v.docId = ed;
                v.current = v.docPath = nowPath;
                remember(v, nowPath);
              }
            }
            await rebuild(v);
          });
          return;
        }
        if (data.move) {
          await guard(v,data.move,true, () => movePaths(v, project, data.move, data.to ?? ""));
          return;
        }
        if (data.copy) {
          await runExclusive(v, async () => {
            const path = data.copy;
            const matches=mardo.appInfo().editors.map(editor=>mardo.editorInfo({editor}))
              .filter(info=>info?.root===v.root && relPath(info)===path);
            const open=matches.find(info=>info.dirty) || matches[0];
            if (open?.capped || open?.byteCount>1048576) {v.notice="Too large to duplicate safely";return;}
            const text = open?.dirty ? mardo.editor({editor:open.id})?.readText({all:true}) ?? null :
              await project.read({path, range: "all"});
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
          await guard(v,data.trash,false,async () => {
            const gone = [];
            for (const path of outermost(data.trash)) {
              const protectedFile=mardo.appInfo().editors.some(editor=>{
                const info=mardo.editorInfo({editor});
                if (!info?.dirty && !info?.capped) return false;
                const target=v.root.replace(/\/$/,"")+"/"+path;
                const full=info.root?.replace(/\/$/,"")+"/"+relPath(info);
                return isFolder(path) ? full.startsWith(target) : full===target;
              });
              if (protectedFile) {v.notice="Close or save the open document before moving it to Trash";continue;}
              if (await project.trash({path})) gone.push(path);
            }
            if (gone.length) {
              const pins=v.catalog.pins.filter(p=>!gone.some(x=>x===p || isFolder(x) && p.startsWith(x)));
              if (pins.length!==v.catalog.pins.length) { v.catalog.pins=pins;v.savePins=true; }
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
    onUnload() { disposed = true; views.clear(); index.clear(); },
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
              docPath:!showHidden() && hiddenPath(v.docPath) ? "" : v.docPath,
              pins:v.catalog.pins.filter(path=>showHidden() || !hiddenPath(path)),
              details:v.details,tag:v.tag,remaining:v.nextAlarm ? v.queue.length : 0,
              title: v.title, recent: v.recent, rows: v.ordered ?? v.rows, open: v.open,
              current: !showHidden() && hiddenPath(v.current) ? "" : v.current, sort: v.sort,
              follow:v.follow, confirm: settings.confirm!==false, navigation: typeof settings.navigation==="string" ? settings.navigation : "Live preview (Apple Notes)",
              naming: v.naming?.path ?? null, namingSeq: v.namingSeq,
              shown: v.shown, notice: v.notice, navSeq: v.navSeq,
            },
          });
        }
        if (v.nextAlarm) items.push({id:v.nextAlarm,kind:"alarm",at:{scope:"session"},time:Date.now()+25});
        if (v.pick && isVisible(v)) {
          items.push({
            id: v.pick.id || "move-to-"+v.winId,
            placeholder:v.pick.title || "Move to folder",
            kind: "picker",
            at: {window: v.winId},
            mode: "filter",
            choices: v.pick.choices,
          });
        }
      }
      return items;
    },
  };
}
