// The explorer's page. Mardo hands it the tree as `data` on its <mardo-item> and sends "mardodata"
// when that changes. Only the rows on screen are elements: the list is a tall empty box, and the rows
// in view are placed in it by number, so 20 rows and 20,000 cost the same to draw and scroll.
//
// A file is a link: Mardo opens it, and no plugin code runs. Everything else is one message to the
// plugin's code (mardo.send), which does the work and hands back a new tree:
//   {toggle: folder}  {all: true|false}  {sort: order}  {follow: true|false}
//   {make: "note"|"folder", in: folder}  {rename: path, name}  {move: [paths], to: folder}
//   {pick: [paths]}  {copy: path}  {trash: [paths]}  {finder: folder}
// What is chosen, where the keyboard is, the open menu, and a name being typed live here, in the page.

const item = document.querySelector('mardo-item[item^="explorer"]') ?? document.querySelector("mardo-item");
const explorer = item.querySelector(".explorer");
const send = (data) => mardo.send({id: item.getAttribute("item"), data});
const ROW = 26;      // the height of a row in pixels, as in explorer.css
const EXTRA = 20;    // rows kept mounted above and below what is in view
const SORTS = [["name", "File name (A to Z)"], ["name-desc", "File name (Z to A)"], ["modified", "Modified time (new to old)"],
               ["modified-asc", "Modified time (old to new)"], ["created", "Created time (new to old)"], ["created-asc", "Created time (old to new)"]];
const MARKDOWN = /\.(md|markdown|mdown|mkd|mkdn|mdx|mdc|qmd|rmd|mdtext|mdtxt)$/i;
const IMAGE = /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const ICONS = {
  note: "M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M18.5 3.5a2.12 2.12 0 0 1 3 3L12 16l-4 1 1-4 9.5-9.5z",
  folder: "M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM12 10.5v5M9.5 13h5",
  sort: "M7 5v14M4 16l3 3 3-3M13 7h7M13 12h5M13 17h3",
  follow: "M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M12 11.75v.5",
  open: "M7 9.5l5-5 5 5M7 14.5l5 5 5-5",
  close: "M7 5l5 5 5-5M7 19l5-5 5 5",
};
const GLYPHS = {
  chev: '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.25 2.5L7.75 6L4.25 9.5"/></svg>',
  dir: '<svg class="glyph" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5z"/></svg>',
  dirOpen: '<svg class="glyph" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.2A1.5 1.5 0 0 1 3.5 3.7h2.7l1.3 1.4h4.5a1.5 1.5 0 0 1 1.5 1.5V7H4.2a1.2 1.2 0 0 0-1.15.86L2 11.5V5.2z"/><path d="M2.2 12.2l1.2-4.4A1 1 0 0 1 4.36 7h9.44a.8.8 0 0 1 .77 1.02l-1.1 4.2a1.2 1.2 0 0 1-1.16.88H3.1a.9.9 0 0 1-.9-.9z"/></svg>',
  md: '<svg class="glyph md-glyph" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="1.25" y="2.75" width="13.5" height="10.5" rx="2"/><path d="M3.7 10.4V5.7L5.8 8.2L7.9 5.7v4.7"/><path d="M11.3 5.7v4.5M9.9 8.8l1.4 1.5 1.4-1.5"/></svg>',
  image: '<svg class="glyph" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><circle cx="5.8" cy="6.2" r="1.1"/><path d="M3.2 11.6l2.8-2.8 2.2 2.1 2-2.2 2.6 2.9"/></svg>',
  file: '<svg class="glyph" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.2h5.2L12.5 5.5v8.3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1z"/><path d="M9 2.3v3.4h3.4"/></svg>',
};

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const icon = (name) => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`;
const tool = (name, title) => make("button", {innerHTML: icon(name), title, className: name});
const svgTemplate = (markup) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = markup;
  return tpl.content.firstElementChild;
};
const GLYPH_NODES = Object.fromEntries(Object.entries(GLYPHS).map(([k, v]) => [k, svgTemplate(v)]));
const cloneGlyph = (k) => GLYPH_NODES[k].cloneNode(true);

const title = make("span");
const tools = {note: tool("note", "New note"), folder: tool("folder", "New folder"), sort: tool("sort", "Change sort order"),
               follow: tool("follow", "Auto-reveal this file"), all: tool("open", "Expand all")};
const notice = make("div", {className: "notice"});
const box = make("div", {className: "rows"});
const list = make("div", {className: "list"}, box);
const menu = make("div", {className: "menu", hidden: true});
const ask = make("div", {className: "ask", hidden: true});
explorer.append(make("header", {}, title, make("div", {className: "tools"}, ...Object.values(tools))), notice, list, ask, menu);

let cursor = null;          // the row the keyboard is on, by path
let anchor = null;          // where a Shift-click range starts
const chosen = new Set();   // the rows chosen, by path
let naming = null;          // {path, value}: the row whose name is being typed
let named = null;           // the last row the plugin asked to have named
let shown = null;           // the last count of "bring the document into view"
let dragged = [];           // the rows being dragged
let dropAt = null;          // the folder they are over
let drawing = false;
let scheduled = false;

const data = () => item.data;
const navMode = () => data().navigation ?? "Live preview (Apple Notes)";
let previewTimer = null;
function cancelPreview() {
  if (previewTimer !== null) { clearTimeout(previewTimer); previewTimer = null; }
}
function openFile(path, focusEditor) {
  cancelPreview();
  send({open: path, focusEditor: Boolean(focusEditor)});
}
function schedulePreview(path) {
  cancelPreview();
  if (!path || isFolder(path) || !MARKDOWN.test(path)) return;
  previewTimer = setTimeout(() => {
    previewTimer = null;
    if (cursor === path && data().current !== path) {
      send({open: path, focusEditor: false});
    }
  }, 45);
}
const isFolder = (path) => path.endsWith("/");
const parent = (path) => path.replace(/[^/]+\/?$/, "");
const fullName = (path) => path.slice(parent(path).length).replace(/\/$/, "");
// A file's name in two parts: "intro.md" → ["intro", ".md"]. A folder's name has one.
const split = (path) => { const name = fullName(path), dot = isFolder(path) ? -1 : name.lastIndexOf("."); return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""]; };
// Show real filenames with their extensions clearly intact; strip .md only for Markdown link labels.
const label = (path) => fullName(path);
const linkLabel = (path) => (isFolder(path) || !MARKDOWN.test(path) ? fullName(path) : fullName(path).replace(MARKDOWN, ""));
const depth = (row) => (row.in ?? row).split("/").length - (typeof row === "string" && isFolder(row) ? 2 : 1);
// The way to a row from the document's own folder, as a link in the document would have it.
function link(path) {
  const from = data().current.split("/").slice(0, -1), to = path.replace(/\/$/, "").split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return "../".repeat(from.length - same) + to.slice(same).map(encodeURIComponent).join("/");
}
// What an action applies to: the rows chosen if this one is among them, or this one.
const targets = (path) => (chosen.has(path) ? [...chosen] : [path]);

function rowClass(entry, isOpen, current) {
  if (typeof entry !== "string") return "row note";
  const folder = isFolder(entry);
  const md = !folder && MARKDOWN.test(entry);
  const kind = folder ? `folder${isOpen ? " open" : ""}` : `file ${md ? "md" : "other"}`;
  const marks = `${entry === current ? " current" : ""}${entry === cursor ? " cursor" : ""}${chosen.has(entry) ? " chosen" : ""}${entry === dropAt ? " drop" : ""}`;
  return `row ${kind}${marks}`;
}

function row(index, openSet, current) {
  const entry = data().rows[index];
  const d = depth(entry);
  const style = `top: ${index * ROW}px; padding-left: ${22 + 16 * d}px`;
  if (typeof entry !== "string") return make("div", {className: "row note", style, textContent: entry.note});
  const folder = isFolder(entry);
  const isOpen = folder && openSet.has(entry);
  const className = rowClass(entry, isOpen, current);
  const node = folder
    ? make("div", {className, style})
    : make("a", {className, style, href: link(entry)});
  for (let g = 0; g < d; g++) {
    node.append(make("b", {className: "guide", style: `left: ${13 + 16 * g}px`}));
  }
  if (folder) {
    const chev = make("i", {className: "chev"});
    chev.append(cloneGlyph("chev"));
    node.append(chev, cloneGlyph(isOpen ? "dirOpen" : "dir"));
  } else {
    node.append(cloneGlyph(MARKDOWN.test(entry) ? "md" : IMAGE.test(entry) ? "image" : "file"));
  }
  node.dataset.path = entry;
  node.draggable = true;
  if (naming?.path === entry) {
    const input = make("input", {value: naming.value, spellcheck: false});
    input.addEventListener("input", () => { naming.value = input.value; });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
      else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z" && input.value === naming.initial) {
        naming = null;
        send({undo: true});
        explorer.focus({preventScroll: true});
        draw();
        e.preventDefault();
      }
      e.stopPropagation();
    });
    input.addEventListener("blur", () => { if (!drawing) finish(true); });
    input.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
    node.append(input);
    node.draggable = false;
  } else {
    node.append(make("span", {textContent: label(entry)}));
  }
  return node;
}

// Reconcile only rows entering/leaving the viewport or changing state — never tear down
// mounted DOM nodes or header icons on scroll.
const mounted = new Map(); // index -> {entry, open, naming, node}
let renderedFirst = -1;
let renderedLast = -1;
let lastTitle = null;
let lastHasOpen = null;
let lastNotice = null;
let lastBoxHeight = -1;

function draw(scrollOnly = false) {
  scheduled = false;
  const d = data();
  const {rows, open, current} = d;
  const first = Math.max(0, Math.floor(list.scrollTop / ROW) - EXTRA);
  const last = Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW) + EXTRA);
  if (scrollOnly && first === renderedFirst && last === renderedLast) return;

  if (!scrollOnly) {
    if (d.title !== lastTitle) { title.textContent = d.title; lastTitle = d.title; }
    tools.follow.classList.toggle("on", d.follow);
    const hasOpen = open.length > 0;
    if (hasOpen !== lastHasOpen) {
      tools.all.innerHTML = icon(hasOpen ? "close" : "open");
      tools.all.title = hasOpen ? "Collapse all" : "Expand all";
      lastHasOpen = hasOpen;
    }
    const nextNotice = d.notice ?? "";
    if (nextNotice !== lastNotice) {
      notice.textContent = nextNotice;
      notice.hidden = !nextNotice;
      lastNotice = nextNotice;
    }
    const nextHeight = rows.length * ROW;
    if (nextHeight !== lastBoxHeight) {
      box.style.height = `${nextHeight}px`;
      lastBoxHeight = nextHeight;
    }
  }

  const openSet = new Set(open);
  const hadListFocus = box.contains(document.activeElement);
  drawing = true;
  for (const [idx, rec] of mounted) {
    if (idx < first || idx >= last) {
      rec.node.remove();
      mounted.delete(idx);
    }
  }
  for (let i = first; i < last; i++) {
    const entry = rows[i];
    const isOpen = typeof entry === "string" && isFolder(entry) && openSet.has(entry);
    const isNaming = typeof entry === "string" && naming?.path === entry;
    const prev = mounted.get(i);
    if (prev && prev.entry === entry && prev.open === isOpen && prev.naming === isNaming) {
      const cls = rowClass(entry, isOpen, current);
      if (prev.node.className !== cls) prev.node.className = cls;
      continue;
    }
    const next = row(i, openSet, current);
    if (prev) prev.node.replaceWith(next);
    else box.append(next);
    mounted.set(i, {entry, open: isOpen, naming: isNaming, node: next});
  }
  drawing = false;
  renderedFirst = first;
  renderedLast = last;

  if (!scrollOnly) {
    const input = box.querySelector("input");
    if (input && document.activeElement !== input) { input.focus(); input.select(); }
    else if (hadListFocus && !input && !box.contains(document.activeElement)) { explorer.focus({preventScroll: true}); }
  }
}
const later = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => draw(true)); } };

// Bring a row into view.
function show(index) {
  if (index < 0) return;
  const top = index * ROW;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
}

// New data from the plugin: rows that went are chosen no more, and a row the plugin wants named gets its box.
let pendingSelect = null;
function fresh() {
  const {rows} = data(), there = new Set(rows);
  if (pendingSelect && there.has(pendingSelect)) {
    cursor = anchor = pendingSelect;
    chosen.clear();
    chosen.add(pendingSelect);
    pendingSelect = null;
  }
  for (const path of [...chosen]) if (!there.has(path)) chosen.delete(path);
  if (cursor && !there.has(cursor)) cursor = null;
  if (data().naming !== named) {
    named = data().naming;
    if (named && there.has(named)) {
      const initial = split(named)[0];
      naming = {path: named, value: initial, initial};
      cursor = anchor = named;
      chosen.clear();
      chosen.add(named);
      show(rows.indexOf(named));
    }
  }
  if (naming && !there.has(naming.path)) naming = null;
  if (data().shown !== shown) { shown = data().shown; if (!previewTimer) show(rows.indexOf(data().current)); }
  draw();
}

// ---- naming ----

function rename(path) {
  closeMenu();
  const initial = split(path)[0];
  naming = {path, value: initial, initial};
  show(data().rows.indexOf(path));
  draw();
}
// The name was typed (Return, or a click elsewhere) or given up (Escape).
function finish(keep) {
  if (!naming) return;
  const {path, value} = naming;
  const trimmed = value.trim();
  const nextPath = keep && trimmed && trimmed !== split(path)[0]
    ? parent(path) + trimmed + split(path)[1] + (isFolder(path) ? "/" : "")
    : path;
  naming = null;
  pendingSelect = nextPath;
  cursor = anchor = nextPath;
  chosen.clear();
  chosen.add(nextPath);
  send(keep ? {rename: path, name: trimmed} : {rename: path});
  explorer.focus();
  draw();
}

// ---- menus ----

function openMenu(choices, x, y) {
  menu.replaceChildren(...choices.filter(Boolean).map(([text, act, mark]) => {
    if (text === "-") return make("hr");
    const button = make("button", {textContent: text, className: mark ? "marked" : ""});
    button.addEventListener("click", () => { closeMenu(); act(); });
    return button;
  }));
  menu.hidden = false;
  const frame = explorer.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x - frame.left, frame.width - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y - frame.top, frame.height - menu.offsetHeight - 4))}px`;
}
function closeMenu() { menu.hidden = true; }

const copyText = (text) => navigator.clipboard?.writeText(text);

// The menu for a row, for several rows chosen together, or (with no row) for the project's folder.
function rowMenu(path, x, y) {
  if (path && !chosen.has(path)) { chosen.clear(); chosen.add(path); anchor = cursor = path; draw(); }
  const many = path && chosen.size > 1 ? [...chosen] : null;
  if (many) return openMenu([
    [`Move ${many.length} items to…`, () => send({pick: many})],
    ["-"],
    [`Delete ${many.length} items`, () => remove(many)],
  ], x, y);
  const folder = !path ? "" : isFolder(path) ? path : null;
  openMenu([
    folder === null && ["Open", () => openFile(path, true)],
    folder !== null && ["New note", () => send({make: "note", in: folder})],
    folder !== null && ["New folder", () => send({make: "folder", in: folder})],
    path && ["-"],
    folder === null && ["Duplicate", () => send({copy: path})],
    path && [folder === null ? "Move file to…" : "Move folder to…", () => send({pick: [path]})],
    path && ["Copy path", () => copyText(path.replace(/\/$/, ""))],
    folder && ["Open in Finder", () => send({finder: folder})],
    path && ["-"],
    path && ["Rename…", () => rename(path)],
    path && ["Delete", () => remove([path])],
  ], x, y);
}

// Deleting is moving to the Trash. Ask first, unless the person turned asking off.
function remove(paths) {
  if (!data().confirm) return send({trash: paths});
  const what = paths.length === 1 ? `“${fullName(paths[0])}”` : `${paths.length} items`;
  const cancel = make("button", {textContent: "Cancel"}), yes = make("button", {textContent: "Move to Trash", className: "danger"});
  cancel.addEventListener("click", () => { ask.hidden = true; explorer.focus(); });
  yes.addEventListener("click", () => { ask.hidden = true; explorer.focus(); send({trash: paths}); });
  ask.replaceChildren(make("p", {textContent: `Move ${what} to the Trash?`}), cancel, yes);
  ask.hidden = false;
  yes.focus();
}

// ---- the header ----

tools.note.addEventListener("click", () => send({make: "note", in: ""}));
tools.folder.addEventListener("click", () => send({make: "folder", in: ""}));
tools.follow.addEventListener("click", () => send({follow: !data().follow}));
tools.all.addEventListener("click", () => send({all: !data().open.length}));
tools.sort.addEventListener("click", (e) => {
  const at = tools.sort.getBoundingClientRect();
  openMenu(SORTS.map(([order, text]) => [text, () => send({sort: order}), order === data().sort]), at.left, at.bottom + 4);
  e.stopPropagation();
});

// ---- the mouse ----

const pathAt = (e) => e.target.closest?.(".row")?.dataset.path ?? null;

explorer.addEventListener("mousedown", (e) => {
  if (e.target.closest?.("input, button")) return;
  explorer.focus({preventScroll: true});
});

list.addEventListener("click", (e) => {
  const path = pathAt(e);
  if (!path || naming) return;
  const {rows} = data();
  if (e.altKey) {                       // Option-click adds a row to what is chosen, or takes it out
    e.preventDefault();
    e.stopPropagation();
    if (!chosen.delete(path)) chosen.add(path);
    anchor = cursor = path;
    explorer.focus({preventScroll: true});
  } else if (e.shiftKey && anchor) {    // Shift-click chooses every row from the last one clicked to this one
    e.preventDefault();
    e.stopPropagation();
    const [a, b] = [rows.indexOf(anchor), rows.indexOf(path)].sort((x, y) => x - y);
    chosen.clear();
    for (const entry of rows.slice(a, b + 1)) if (typeof entry === "string") chosen.add(entry);
    cursor = path;
    explorer.focus({preventScroll: true});
  } else {
    chosen.clear();
    chosen.add(path);
    anchor = cursor = path;
    if (isFolder(path)) {
      cancelPreview();
      explorer.focus({preventScroll: true});
      send({toggle: path});
    } else {
      e.preventDefault();
      e.stopPropagation();
      if (navMode() === "Focus editor on click (Obsidian)") {
        openFile(path, true);
      } else {
        explorer.focus({preventScroll: true});
        openFile(path, false);
      }
    }
  }
  draw();
});
list.addEventListener("dblclick", (e) => {
  const path = pathAt(e);
  if (!path || naming || isFolder(path)) return;
  e.preventDefault();
  e.stopPropagation();
  openFile(path, true);
});
list.addEventListener("contextmenu", (e) => { e.preventDefault(); rowMenu(pathAt(e), e.clientX, e.clientY); });
explorer.addEventListener("click", (e) => { if (!menu.contains(e.target)) closeMenu(); });

// Dragging rows onto a folder moves them there; onto a file, into that file's folder; onto the empty
// part of the list, into the project's folder. Dragged into the document, a row is a link to it.
const folderAt = (e) => { const path = pathAt(e); return path === null ? "" : isFolder(path) ? path : parent(path); };
const fits = (to) => dragged.length > 0 && dragged.some((path) => parent(path) !== to) && !dragged.some((path) => isFolder(path) && to.startsWith(path));
function over(to) {
  if (to === dropAt) return;
  dropAt = to;
  for (const node of box.children) node.classList.toggle("drop", node.dataset.path === to);
  list.classList.toggle("drop", to === "");
}
list.addEventListener("dragstart", (e) => {
  const path = pathAt(e);
  if (!path) return;
  dragged = targets(path);
  e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData("text/plain", dragged.filter((p) => !isFolder(p)).map((p) => `${IMAGE.test(p) ? "!" : ""}[${linkLabel(p)}](${link(p)})`).join("\n"));
});
list.addEventListener("dragover", (e) => {
  const to = folderAt(e);
  if (!fits(to)) return over(null);
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  over(to);
});
list.addEventListener("dragleave", (e) => { if (!list.contains(e.relatedTarget)) over(null); });
list.addEventListener("drop", (e) => {
  const to = folderAt(e);
  if (fits(to)) { e.preventDefault(); send({move: dragged, to}); }
  dragged = [];
  over(null);
});
list.addEventListener("dragend", () => { dragged = []; over(null); });

// ---- the keyboard ----

// Arrows move through the rows, Right and Left open and close a folder, Return opens a file, F2
// renames, and Delete or Cmd-Backspace moves what is chosen to the Trash.
document.addEventListener("keydown", (e) => {
  if (naming) return;
  if (e.target?.closest?.("input, textarea")) return;
  if (!ask.hidden && e.key !== "Escape") return;
  if (e.key === "Enter" && e.target?.closest?.("button")) return;
  const {rows, open} = data();
  const at = rows.indexOf(cursor ?? data().current);
  const entry = typeof rows[at] === "string" ? rows[at] : null;
  const move = (to, fromArrows = false) => {
    if (to < 0 || to >= rows.length || typeof rows[to] !== "string") return;
    if (document.activeElement !== explorer) explorer.focus({preventScroll: true});
    cursor = anchor = rows[to];
    chosen.clear();
    chosen.add(cursor);
    show(to);
    draw();
    if (fromArrows && navMode() === "Live preview (Apple Notes)" && !isFolder(cursor) && MARKDOWN.test(cursor)) {
      schedulePreview(cursor);
    } else {
      cancelPreview();
    }
  };
  if (e.key === "Escape") { cancelPreview(); closeMenu(); if (!ask.hidden) { ask.hidden = true; explorer.focus({preventScroll: true}); } chosen.clear(); draw(); }
  else if (e.key === "ArrowDown") move(at < 0 ? 0 : at + 1, true);
  else if (e.key === "ArrowUp") move(at < 0 ? rows.length - 1 : at - 1, true);
  else if (e.key === "ArrowRight" && entry && isFolder(entry) && !open.includes(entry)) send({toggle: entry});
  else if (e.key === "ArrowRight" && entry && isFolder(entry) && open.includes(entry) && typeof rows[at + 1] === "string" && rows[at + 1].startsWith(entry)) move(at + 1, true);
  else if (e.key === "ArrowLeft" && entry && isFolder(entry) && open.includes(entry)) send({toggle: entry});
  else if (e.key === "ArrowLeft" && entry) move(rows.indexOf(parent(entry)), false);
  else if (e.key === "Enter" && entry && isFolder(entry)) send({toggle: entry});
  else if (e.key === "Enter" && entry) openFile(entry, true);
  else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
    closeMenu();
    ask.hidden = true;
    send(e.shiftKey ? {redo: true} : {undo: true});
  }
  else if (e.key === "F2" && entry) rename(entry);
  else if ((e.key === "Delete" || e.key === "Backspace") && !e.altKey && !e.ctrlKey && entry) remove(targets(entry));
  else return;
  e.preventDefault();
});

list.addEventListener("scroll", later);
addEventListener("resize", later);
item.addEventListener("mardodata", fresh);
draw();    // gives the list its height, so the first "bring into view" has somewhere to go
fresh();
