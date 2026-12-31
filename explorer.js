// File Explorer — 120 Hz game-loop sidebar renderer.
//
// Architecture:
//   - All input events (scroll, mouse, keyboard, drag, mardodata) mutate plain state `S` and set
//     dirty bits via `mark(FLAG)`. No event handler touches the DOM directly.
//   - `renderFrame()` runs strictly inside a single `requestAnimationFrame` as a read-only
//     projection of `S`: one layout-read phase, one pure DOM-write phase into a pre-allocated fixed
//     ring pool of GPU-composited row slots (`transform: translate3d`, `contain: layout style paint`,
//     shared SVG `<use>` sprites, pure CSS indent guides), and a post-paint preview flush.
//   - Live browsing previews files read-only via `{preview, navSeq}` (`mardo.previewFile`),
//     coalesced to display frames with monotonic Lamport `navSeq` preventing stale-data blink;
//     Return, double-click, or clicking the document pane promotes to a full editable document.

if (typeof document !== "undefined") mountExplorer(document, window, mardo);

export function mountExplorer(document, window, mardo) {
const item = document.querySelector('mardo-item[item^="explorer"]') ?? document.querySelector("mardo-item");
const explorer = item.querySelector(".explorer");
const send = (data) => mardo.send({id: item.getAttribute("item"), data});

const ROW = 26;
const EXTRA = 8;
const SORTS = [
  ["name", "File name (A to Z)"], ["name-desc", "File name (Z to A)"],
  ["modified", "Modified time (new to old)"], ["modified-asc", "Modified time (old to new)"],
  ["order","Front matter · order (low first)"], ["date","Front matter · date (new first)"],
  ["created", "Created time (new to old)"], ["created-asc", "Created time (old to new)"],
];
const MARKDOWN = /\.(md|markdown|mdown|mkd|mkdn|mdx|mdc|qmd|rmd|mdtext|mdtxt)$/i;
const IMAGE = /\.(avif|bmp|gif|heic|jpe?g|png|svg|tiff?|webp)$/i;
const ICONS = {
  note: "M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M18.5 3.5a2.12 2.12 0 0 1 3 3L12 16l-4 1 1-4 9.5-9.5z",
  folder: "M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM12 10.5v5M9.5 13h5",
  sort: "M7 5v14M4 16l3 3 3-3M13 7h7M13 12h5M13 17h3",
  follow: "M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M12 11.75v.5",
  open: "M7 9.5l5-5 5 5M7 14.5l5 5 5-5",
  close: "M7 4.5l5 4.5 5-4.5M7 19.5l5-4.5 5 4.5",
  hide: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5zM9 3v18",
};

const SPRITE_SVG = `<svg class="sprite" aria-hidden="true" width="0" height="0"><defs>
  <symbol id="g-chev" viewBox="0 0 12 12"><path d="M4.25 2.5L7.75 6L4.25 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="g-dir" viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="g-dirOpen" viewBox="0 0 16 16"><path d="M2 5.2A1.5 1.5 0 0 1 3.5 3.7h2.7l1.3 1.4h4.5a1.5 1.5 0 0 1 1.5 1.5V7H4.2a1.2 1.2 0 0 0-1.15.86L2 11.5V5.2z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.2 12.2l1.2-4.4A1 1 0 0 1 4.36 7h9.44a.8.8 0 0 1 .77 1.02l-1.1 4.2a1.2 1.2 0 0 1-1.16.88H3.1a.9.9 0 0 1-.9-.9z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="g-md" viewBox="0 0 16 16"><rect x="1.25" y="2.75" width="13.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.7 10.4V5.7L5.8 8.2L7.9 5.7v4.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.3 5.7v4.5M9.9 8.8l1.4 1.5 1.4-1.5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="g-image" viewBox="0 0 16 16"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="5.8" cy="6.2" r="1.1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 11.6l2.8-2.8 2.2 2.1 2-2.2 2.6 2.9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="g-file" viewBox="0 0 16 16"><path d="M4 2.2h5.2L12.5 5.5v8.3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 2.3v3.4h3.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</defs></svg>`;

const SVG_NS = "http://www.w3.org/2000/svg";
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const icon = (name) => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`;
const tool = (name, title) => make("button", {innerHTML: icon(name), title, className: name});

const isFolder = (path) => path.endsWith("/");
const parent = (path) => path.replace(/[^/]+\/?$/, "");
const fullName = (path) => path.slice(parent(path).length).replace(/\/$/, "");
const split = (path) => {
  const name = fullName(path), dot = isFolder(path) ? -1 : name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
};
const linkLabel = (path) => {
  const name = fullName(path);
  return (isFolder(path) ? name : name.replace(MARKDOWN, ""))
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;")
    .replace(/[\\[\]]/g, "\\$&");
};
const depth = (row) => (row.in ?? row).split("/").length - (typeof row === "string" && isFolder(row) ? 2 : 1);

// Static DOM shell (built once at init; zero allocations on steady-state scroll or navigation).
const spriteTpl = document.createElement("template");
spriteTpl.innerHTML = SPRITE_SVG;
const titleEl = make("span");
const tools = {
  note: tool("note", "New note"),
  folder: tool("folder", "New folder"),
  sort: tool("sort", "Change sort order"),
  follow: tool("follow", "Auto-reveal this file"),
  all: tool("open", "Expand all"),
  hide: tool("hide", "Hide File Explorer (⌃⌥⌘E)"),
};
const recent = make("details", {className:"recent", hidden:true}, make("summary", {textContent:"Recent files"}));
const recentFiles = Array.from({length:5}, () => {
  const button = make("button", {type:"button", hidden:true});
  const label = document.createTextNode("");
  button.append(label);
  recent.append(button);
  button.addEventListener("click", () => openFile(button.value, true));
  return {button, label};
});
const noticeEl = make("div", {className: "notice", hidden: true});
const filter = make("input", {type:"search", className:"filter", placeholder:"Filter expanded paths", spellcheck:false});
filter.setAttribute("aria-label", "Filter expanded paths");
const tagFilter = make("button",{type:"button",className:"tag-filter",hidden:true});
tagFilter.addEventListener("click",()=>send({clearTag:true}));
const renameInput = make("input", {className: "rename-input", spellcheck: false});
const renameWrap = make("div", {className: "rename-wrap", hidden: true}, renameInput);
const box = make("div", {className: "rows"}, renameWrap);
const list = make("div", {className: "list"}, box);
const menu = make("div", {className: "menu", hidden: true});
const ask = make("div", {className: "ask", hidden: true});
explorer.append(
  spriteTpl.content.firstElementChild,
  make("header", {}, titleEl, make("div", {className: "tools"}, ...Object.values(tools))),
  noticeEl,
  filter,
  tagFilter,
  recent,
  list,
  ask,
  menu
);

// ---- Single source of UI state (mutated by inputs, read-only during renderFrame) ----

const S = {
  title: "", pins:new Set(), details:{}, tag:"", remaining:0,
  recent: [],
  rows: [],
  rowIndex: new Map(), // string row path → index in `S.rows` (O(1) lookups)
  openSet: new Set(),
  current: "",
  sort: "name",
  follow: true,
  confirm: true,
  navigation: "Live preview (Apple Notes)",
  notice: "",
  cursor: null,
  anchor: null,
  chosen: new Set(),
  naming: null,        // {path, value, initial}
  dropAt: null,
  scrollTarget: -1,    // pending row index to bring into view
  scrollCenter: false, // center revealed file in viewport rather than pinning to bottom edge
  scrollRetries: 0,
};

let namedSeqFromPlugin = 0;
let namedPathFromPlugin = null;
let shownFromPlugin = null;
let pendingSelect = null;
let dragged = [];
let pendingPreviewPath = null;
let localNavSeq = 0;
let localNavPath = null;

function cancelPreview() {
  pendingPreviewPath = null;
}
function previewFile(path) {
  if (!path || isFolder(path)) return;
  localNavSeq++;
  localNavPath = path;
  if (S.current !== path) { S.current = path; }
  pendingPreviewPath = path;
  mark(DIRTY_SLOTS);
}
function openFile(path, focusEditor) {
  cancelPreview();
  if (!path || isFolder(path)) return;
  localNavSeq++;
  localNavPath = path;
  if (S.current !== path) { S.current = path; mark(DIRTY_SLOTS); }
  send({open: path, focusEditor: Boolean(focusEditor), navSeq: localNavSeq});
}
function link(path) {
  const from = (S.docPath || S.current).split("/").slice(0, -1), to = path.replace(/\/$/, "").split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return "../".repeat(from.length - same) + to.slice(same).map(part =>
    encodeURIComponent(part).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())
  ).join("/");
}
const targets = (path) => (S.chosen.has(path) ? [...S.chosen] : [path]);

// ---- Fixed pre-allocated slot pool + single-rAF 120 Hz read-only game render loop ----

const DIRTY_HEADER   = 1;
const DIRTY_HEIGHT   = 2;
const DIRTY_SLOTS    = 4;
const DIRTY_VIEWPORT = 8;
const DIRTY_RENAME   = 16;
const DIRTY_ALL      = DIRTY_HEADER | DIRTY_HEIGHT | DIRTY_SLOTS | DIRTY_VIEWPORT | DIRTY_RENAME;

const pool = [];
let dirty = 0;
let rafId = 0;
let renderedFirst = -1;
let renderedLast = -1;
let lastTitle = null;
let lastFollow = null;
let lastHasOpen = null;
let lastNotice = null;
let lastBoxHeight = -1;
let lastNamingPath = null;
let poolAllocations = 0;
const frameTimes = new Float64Array(64);
let frameWriteIdx = 0;
let frameCount = 0;

window.__mardoExplorerPerf = {
  get poolSize() { return pool.length; },
  get poolAllocations() { return poolAllocations; },
  get frameCount() { return frameCount; },
  recentFrameMs() {
    const n = Math.min(frameCount, frameTimes.length);
    const out = [];
    for (let i = 0; i < n; i++) out.push(frameTimes[i]);
    return out;
  },
};

function createSlot() {
  poolAllocations++;
  const el = document.createElement("div");
  el.className = "row";
  el.hidden = true;
  el.draggable = true;

  const chev = document.createElement("i");
  chev.className = "chev";
  const chevSvg = document.createElementNS(SVG_NS, "svg");
  chevSvg.setAttribute("viewBox", "0 0 12 12");
  chevSvg.setAttribute("width", "10");
  chevSvg.setAttribute("height", "10");
  const chevUse = document.createElementNS(SVG_NS, "use");
  chevUse.setAttribute("href", "#g-chev");
  chevSvg.append(chevUse);
  chev.append(chevSvg);

  const glyphSvg = document.createElementNS(SVG_NS, "svg");
  glyphSvg.setAttribute("class", "glyph");
  glyphSvg.setAttribute("viewBox", "0 0 16 16");
  glyphSvg.setAttribute("width", "14");
  glyphSvg.setAttribute("height", "14");
  const glyphUse = document.createElementNS(SVG_NS, "use");
  glyphUse.setAttribute("href", "#g-file");
  glyphSvg.append(glyphUse);

  const nameEl = document.createElement("span");
  const textNode = document.createTextNode("");
  nameEl.append(textNode);
  const badge=document.createTextNode("");
  const stats=make("small",{className:"counts",hidden:true},badge);
  el.append(chev, glyphSvg, nameEl,stats);
  box.append(el);
  return {
    el, glyphUse, textNode,badge,stats,
    index: -1, y: -1, entry: null, depth: -1, glyph: "#g-file", cls: "row", text: "", hidden: true, draggable: true, path: "",
  };
}

function ensurePool(needed) {
  while (pool.length < needed) pool.push(createSlot());
}

function mark(bits) {
  dirty |= bits;
  if (!rafId) rafId = window.requestAnimationFrame(renderFrame);
}

function computeRowClass(entry, folder, isOpen, isMd) {
  if (typeof entry !== "string") return "row note";
  const kind = folder ? (isOpen ? "folder open" : "folder") : (isMd ? "file md" : "file other");
  let cls = `row ${kind}`;
  if (S.pins.has(entry)) cls += " pinned";
  if (entry === S.current) cls += " current";
  if (entry === S.cursor) cls += " cursor";
  if (S.chosen.has(entry)) cls += " chosen";
  if (entry === S.dropAt) cls += " drop";
  if (S.naming && S.naming.path === entry) cls += " renaming";
  return cls;
}

function renderFrame() {
  rafId = 0;
  const t0 = performance.now();
  const mask = dirty;
  dirty = 0;

  // Phase 1 — Read layout once (zero interleaved writes).
  const rowCount = S.rows.length;
  const totalH = rowCount * ROW;
  const measuredH = list.clientHeight;
  const viewportH = measuredH > 0 ? measuredH : 560;
  const maxScroll = Math.max(0, totalH - viewportH);
  let scrollTop = Math.max(0, Math.min(maxScroll, list.scrollTop));

  let nextScrollTop = -1;
  let pendingTarget = -1;
  let pendingCenter = false;
  if (S.scrollTarget >= 0 && S.scrollTarget < rowCount) {
    if (measuredH > 0) {
      pendingTarget = S.scrollTarget;
      pendingCenter = S.scrollCenter;
      const top = pendingTarget * ROW;
      if (pendingCenter) {
        if (top < scrollTop || top + ROW > scrollTop + viewportH) {
          nextScrollTop = Math.max(0, Math.min(maxScroll, top - Math.floor((viewportH - ROW) * 0.35)));
        }
      } else {
        if (top < scrollTop) nextScrollTop = top;
        else if (top + ROW > scrollTop + viewportH) nextScrollTop = Math.max(0, Math.min(maxScroll, top + ROW - viewportH));
      }
      S.scrollTarget = -1;
      S.scrollCenter = false;
      if (nextScrollTop >= 0) scrollTop = nextScrollTop;
    }
  } else if (S.scrollTarget >= rowCount) {
    S.scrollTarget = -1;
    S.scrollCenter = false;
    S.scrollRetries = 0;
  }

  // Phase 2 — Pure write pass (read-only over S).
  // Container height MUST be updated before list.scrollTop so WebKit never
  // clamps a programmatic scroll against a stale 0px or smaller box height.
  if (totalH !== lastBoxHeight) {
    box.style.height = `${totalH}px`;
    lastBoxHeight = totalH;
  }

  if (nextScrollTop >= 0) {
    list.scrollTop = nextScrollTop;
    const landed = list.scrollTop;
    if (Math.abs(landed - nextScrollTop) > ROW) {
      // Scroll container has not committed layout yet; paint rows matching the
      // actual scrollTop (never a blank gap) and retry on the next frame.
      scrollTop = Math.max(0, Math.min(maxScroll, landed));
      if (S.scrollRetries < 4) {
        S.scrollTarget = pendingTarget;
        S.scrollCenter = pendingCenter;
        S.scrollRetries++;
        mark(DIRTY_VIEWPORT);
      } else {
        S.scrollRetries = 0;
      }
    } else {
      scrollTop = landed;
      S.scrollRetries = 0;
    }
  }

  const first = Math.max(0, Math.floor(scrollTop / ROW) - EXTRA);
  const last = Math.min(rowCount, Math.ceil((scrollTop + viewportH) / ROW) + EXTRA);
  const neededPool = Math.max(16, Math.ceil(viewportH / ROW) + EXTRA * 2 + 4);

  if (mask & DIRTY_HEADER) {
    tagFilter.hidden=!S.tag;
    tagFilter.textContent=S.tag ? "#"+S.tag+"  ×" : "";
    filter.placeholder=S.remaining ? "Indexing · "+S.remaining+" left" : "Filter paths, tags or excerpts";
    recent.hidden = !S.recent.length;
    for (let i=0; i<recentFiles.length; i++) {
      const {button, label} = recentFiles[i];
      const path = S.recent[i] ?? "";
      if (button.value === path) continue;
      button.hidden = !path;
      button.value = button.title = path;
      label.nodeValue = path;
    }
    if (S.title !== lastTitle) { titleEl.textContent = S.title; lastTitle = S.title; }
    if (S.follow !== lastFollow) { tools.follow.classList.toggle("on", S.follow); lastFollow = S.follow; }
    const hasOpen = S.openSet.size > 0;
    if (hasOpen !== lastHasOpen) {
      tools.all.innerHTML = icon(hasOpen ? "close" : "open");
      tools.all.title = hasOpen ? "Collapse all" : "Expand all";
      lastHasOpen = hasOpen;
    }
    if (S.notice !== lastNotice) {
      noticeEl.textContent = S.notice;
      noticeEl.hidden = !S.notice;
      lastNotice = S.notice;
    }
  }

  const rangeChanged = first !== renderedFirst || last !== renderedLast;
  if ((mask & DIRTY_SLOTS) || rangeChanged) {
    const prevPoolLen = pool.length;
    ensurePool(neededPool);
    const P = pool.length;
    const forceSlotUpdate = Boolean(mask & DIRTY_SLOTS) || (P !== prevPoolLen);
    for (let i = first; i < last; i++) {
      const slot = pool[i % P];
      const entry = S.rows[i];
      if (!forceSlotUpdate && !slot.hidden && slot.index === i && slot.entry === entry) continue;

      const isStr = typeof entry === "string";
      const folder = isStr && isFolder(entry);
      const isOpen = folder && S.openSet.has(entry);
      const isMd = isStr && !folder && MARKDOWN.test(entry);
      const d = depth(entry);
      const y = i * ROW;
      const cls = computeRowClass(entry, folder, isOpen, isMd);
      const text = isStr ? fullName(entry) : entry.note;
      const glyph = !isStr ? "" : folder ? (isOpen ? "#g-dirOpen" : "#g-dir") : (isMd ? "#g-md" : IMAGE.test(entry) ? "#g-image" : "#g-file");
      const drag = isStr && !(S.naming && S.naming.path === entry);
      const pathVal = isStr ? entry : "";

      if (slot.hidden) { slot.el.hidden = false; slot.hidden = false; }
      if (slot.y !== y) { slot.el.style.transform = `translate3d(0,${y}px,0)`; slot.y = y; }
      if (slot.depth !== d) { slot.el.style.setProperty("--d", String(d)); slot.depth = d; }
      if (slot.cls !== cls) { slot.el.className = cls; slot.cls = cls; }
      if (glyph && slot.glyph !== glyph) { slot.glyphUse.setAttribute("href", glyph); slot.glyph = glyph; }
      if (slot.text !== text) { slot.textNode.nodeValue = text; slot.text = text; }
      if (slot.draggable !== drag) { slot.el.draggable = drag; slot.draggable = drag; }
      if (slot.path !== pathVal) { slot.el.dataset.path = pathVal; slot.path = pathVal; }
      const info=isStr && Object.hasOwn(S.details,entry) && S.details[entry];
      const size=info && Number.isFinite(info.size) ? (info.size<1024 ? info.size+" B" : (info.size/1024).toFixed(1)+" KB") : "";
      const progress=info?.tasks ? " · "+info.done+"/"+info.tasks+" ✓" : "";
      const badge=Number.isInteger(info?.words) ? info.words+"w"+progress+" · "+size : size;
      if (slot.badge.nodeValue!==badge) {slot.badge.nodeValue=badge;slot.stats.hidden=!badge;}
      slot.el.title=info?.excerpt ? pathVal+"\n"+info.excerpt+"\n"+info.tags.map(t=>"#"+t).join(" ") : pathVal;
      slot.index = i;
      slot.entry = entry;
    }
    for (let k = 0; k < P; k++) {
      const slot = pool[k];
      if (!slot.hidden && (slot.index < first || slot.index >= last || (slot.index % P) !== k)) {
        slot.el.hidden = true;
        slot.hidden = true;
        slot.index = -1;
        slot.entry = null;
        slot.path = slot.el.dataset.path = "";
      }
    }
    renderedFirst = first;
    renderedLast = last;
  }

  if ((mask & DIRTY_RENAME) || (S.naming && (mask & DIRTY_SLOTS))) {
    const activeNaming = S.naming;
    const idx = activeNaming ? (S.rowIndex.get(activeNaming.path) ?? -1) : -1;
    if (activeNaming && idx >= 0) {
      const d = depth(activeNaming.path);
      renameWrap.style.transform = `translate3d(0,${idx * ROW}px,0)`;
      renameWrap.style.setProperty("--d", String(d));
      if (renameWrap.hidden) renameWrap.hidden = false;
      if (lastNamingPath !== activeNaming.path) {
        renameInput.value = activeNaming.value;
        lastNamingPath = activeNaming.path;
        renameInput.focus();
        renameInput.select();
      }
    } else {
      if (!renameWrap.hidden) renameWrap.hidden = true;
      lastNamingPath = null;
    }
  }

  // Phase 3 — Flush coalesced live preview AFTER row highlight has painted on this frame.
  if (pendingPreviewPath) {
    const target = pendingPreviewPath;
    pendingPreviewPath = null;
    send({preview: target, navSeq: localNavSeq});
  }

  frameTimes[frameWriteIdx] = performance.now() - t0;
  frameWriteIdx = (frameWriteIdx + 1) & 63;
  frameCount++;
}

// ---- Plugin data sync ----

// Walk the ordered tree backwards to keep the ancestors of each literal
// match. A filter change never triggers a filesystem listing.
// Search keys are built lazily and retained only for this tree. The host
// replaces a detail record when indexing finishes or a live note changes.
let indexedRows, search=[];
function filteredRows(rows, value) {
  if (indexedRows!==rows) {indexedRows=rows;search=[];}
  if (!value && !S.tag) return rows;
  const needle = value.normalize().toLowerCase();
  const matches = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const path = rows[i];
    if (typeof path !== "string") continue;
    if (isFolder(path) && matches.at(-1)?.startsWith(path)) {matches.push(path);continue;}
    const info=Object.hasOwn(S.details,path) && S.details[path];
    if (S.tag && !info?.tags?.some(t=>t===S.tag || t.startsWith(S.tag+"/"))) continue;
    let record=search[i];
    if (!record || record.path!==path) record=search[i]={path,name:path.normalize().toLowerCase()};
    if (!needle || record.name.includes(needle)) { matches.push(path);continue; }
    if (!info) continue;
    if (record.info!==info) {
      record.info=info;
      record.excerpt=info.excerpt?.normalize().toLowerCase();
      record.tags=info.tags?.map(t=>"#"+t);
    }
    if (record.excerpt?.includes(needle) || record.tags?.some(t=>t.includes(needle))) matches.push(path);
  }
  return matches.reverse();
}
filter.addEventListener("input", () => {
  cancelPreview();
  list.scrollTop = 0;
  S.scrollTarget = -1;
  fresh();
});
function fresh() {
  const d = item.data;
  if (!d) return;
  if (d.naming && (d.naming !== namedPathFromPlugin || d.namingSeq !== namedSeqFromPlugin)) filter.value = "";
  S.pins=new Set(d.pins || []);
  S.details=d.details || {};
  S.tag=d.tag || "";
  S.docPath=d.docPath || "";
  S.remaining=d.remaining || 0;
  const rows = filteredRows(d.rows ?? [],filter.value);
  const rowIndex = new Map();
  for (let i = 0; i < rows.length; i++) {
    if (typeof rows[i] === "string") rowIndex.set(rows[i], i);
  }
  S.title = d.title ?? "";
  S.recent = d.recent ?? [];
  S.rows = rows;
  S.rowIndex = rowIndex;
  S.openSet = new Set(d.open ?? []);
  const serverNavSeq = typeof d.navSeq === "number" ? d.navSeq : 0;
  localNavSeq = Math.max(localNavSeq, serverNavSeq);
  if (serverNavSeq >= localNavSeq || !localNavPath || !rowIndex.has(localNavPath)) {
    localNavPath = null;
    S.current = d.current ?? "";
  }
  S.sort = d.sort ?? "name";
  S.follow = Boolean(d.follow);
  S.confirm = Boolean(d.confirm);
  S.navigation = d.navigation ?? "Live preview (Apple Notes)";
  S.notice = d.notice ?? "";

  if (pendingSelect) {
    if (rowIndex.has(pendingSelect)) {
      S.cursor = S.anchor = pendingSelect;
      S.chosen.clear();
      S.chosen.add(pendingSelect);
    }
    pendingSelect = null;
  }
  for (const path of [...S.chosen]) if (!rowIndex.has(path)) S.chosen.delete(path);
  if (S.cursor && !rowIndex.has(S.cursor)) S.cursor = null;
  if (S.anchor && !rowIndex.has(S.anchor)) S.anchor = null;

  const incomingSeq = typeof d.namingSeq === "number" ? d.namingSeq : namedSeqFromPlugin;
  if (d.naming !== namedPathFromPlugin || incomingSeq !== namedSeqFromPlugin) {
    namedPathFromPlugin = d.naming ?? null;
    namedSeqFromPlugin = incomingSeq;
    if (namedPathFromPlugin && rowIndex.has(namedPathFromPlugin)) {
      const initial = split(namedPathFromPlugin)[0];
      S.naming = {path: namedPathFromPlugin, value: initial, initial};
      S.cursor = S.anchor = namedPathFromPlugin;
      S.chosen.clear();
      S.chosen.add(namedPathFromPlugin);
      S.scrollTarget = rowIndex.get(namedPathFromPlugin);
      S.scrollCenter = false;
      S.scrollRetries = 0;
    }
  }
  if (S.naming && !rowIndex.has(S.naming.path)) S.naming = null;
  if (d.shown !== shownFromPlugin) {
    shownFromPlugin = d.shown;
    if (!pendingPreviewPath) {
      S.scrollTarget = rowIndex.get(S.current) ?? -1;
      S.scrollCenter = true;
      S.scrollRetries = 0;
    }
  }
  mark(DIRTY_ALL);
}

// ---- Inline rename (single pooled input) ----

function rename(path) {
  closeMenu();
  const initial = split(path)[0];
  S.naming = {path, value: initial, initial};
  S.scrollTarget = S.rowIndex.get(path) ?? -1;
  S.scrollCenter = false;
  S.scrollRetries = 0;
  mark(DIRTY_SLOTS | DIRTY_RENAME);
}

function finish(keep) {
  if (!S.naming) return;
  const {path, value} = S.naming;
  const trimmed = value.trim();
  const [base,ext]=split(path);
  const suffix=ext && !trimmed.toLowerCase().endsWith(ext.toLowerCase()) ? ext : "";
  const nextPath = keep && trimmed && trimmed !== base
    ? parent(path) + trimmed + suffix + (isFolder(path) ? "/" : "")
    : path;
  S.naming = null;
  pendingSelect = nextPath;
  send(keep ? {rename: path, name: trimmed} : {rename: path});
  explorer.focus({preventScroll: true});
  mark(DIRTY_SLOTS | DIRTY_RENAME);
}

renameInput.addEventListener("input", () => { if (S.naming) S.naming.value = renameInput.value; });
renameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); finish(true); }
  else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z" && S.naming && renameInput.value === S.naming.initial) {
    S.naming = null;
    send({undo: true});
    explorer.focus({preventScroll: true});
    mark(DIRTY_SLOTS | DIRTY_RENAME);
    e.preventDefault();
  }
  e.stopPropagation();
});
renameInput.addEventListener("blur", () => { if (S.naming) finish(true); });
renameInput.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });

// ---- Menus & Trash confirmation ----

function openMenu(choices, x, y) {
  menu.replaceChildren(...choices.filter(Boolean).map(([text, act, markFlag]) => {
    if (text === "-") return make("hr");
    const button = make("button", {textContent: text, className: markFlag ? "marked" : ""});
    button.addEventListener("click", () => { closeMenu(); act(); });
    return button;
  }));
  menu.hidden = false;
  const frame = explorer.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x - frame.left, frame.width - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y - frame.top, frame.height - menu.offsetHeight - 4))}px`;
}
function closeMenu() { menu.hidden = true; }


function rowMenu(path, x, y) {
  if (path && !S.chosen.has(path)) {
    S.chosen.clear();
    S.chosen.add(path);
    S.anchor = S.cursor = path;
    mark(DIRTY_SLOTS);
  }
  const many = path && S.chosen.size > 1 ? [...S.chosen] : null;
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
    path && [S.pins.has(path) ? "Unpin" : "Pin",()=>send({pin:path})],
    folder && ["Open or create folder note",()=>send({folderNote:folder})],
    folder === null && ["Duplicate", () => send({copy: path})],
    path && [folder === null ? "Move file to…" : "Move folder to…", () => send({pick: [path]})],
    path && ["Copy path", () => send({copyPath:path})],
    path && ["Open in Finder", () => send({finder: path})],
    path && ["-"],
    path && ["Rename…", () => rename(path)],
    path && ["Delete", () => remove([path])],
  ], x, y);
}

function remove(paths) {
  if (!S.confirm) return send({trash: paths});
  const what = paths.length === 1 ? `“${fullName(paths[0])}”` : `${paths.length} items`;
  const cancel = make("button", {textContent: "Cancel"});
  const yes = make("button", {textContent: "Move to Trash", className: "danger"});
  cancel.addEventListener("click", () => { ask.hidden = true; explorer.focus({preventScroll: true}); });
  yes.addEventListener("click", () => { ask.hidden = true; explorer.focus({preventScroll: true}); send({trash: paths}); });
  ask.replaceChildren(make("p", {textContent: `Move ${what} to the Trash?`}), cancel, yes);
  ask.hidden = false;
  yes.focus();
}

// ---- Header actions ----

tools.note.addEventListener("click", () => send({make: "note"}));
tools.folder.addEventListener("click", () => send({make: "folder", in: ""}));
tools.follow.addEventListener("click", () => send({follow: !S.follow}));
tools.all.addEventListener("click", () => send({all: !S.openSet.size}));
tools.hide.addEventListener("click", () => send({hide: true}));
tools.sort.addEventListener("click", (e) => {
  const at = tools.sort.getBoundingClientRect();
  openMenu(SORTS.map(([order, text]) => [text, () => send({sort: order}), order === S.sort]), at.left, at.bottom + 4);
  e.stopPropagation();
});

// ---- Pointer & Drag-and-Drop ----

const pathAt = (e) => {
  const p = e.target.closest?.(".row")?.dataset.path;
  return p || null;
};

explorer.addEventListener("mousedown", (e) => {
  if (e.target.closest?.("input, button")) return;
  explorer.focus({preventScroll: true});
});

list.addEventListener("click", (e) => {
  const path = pathAt(e);
  if (!path || S.naming) return;
  if (e.altKey) {
    e.preventDefault();
    e.stopPropagation();
    if (!S.chosen.delete(path)) S.chosen.add(path);
    S.anchor = S.cursor = path;
    explorer.focus({preventScroll: true});
  } else if (e.shiftKey && S.anchor && S.rowIndex.has(S.anchor)) {
    e.preventDefault();
    e.stopPropagation();
    const [a, b] = [S.rowIndex.get(S.anchor), S.rowIndex.get(path)].sort((x, y) => x - y);
    S.chosen.clear();
    for (let i = a; i <= b; i++) if (typeof S.rows[i] === "string") S.chosen.add(S.rows[i]);
    S.cursor = path;
    explorer.focus({preventScroll: true});
  } else {
    S.chosen.clear();
    S.chosen.add(path);
    S.anchor = S.cursor = path;
    if (isFolder(path)) {
      cancelPreview();
      explorer.focus({preventScroll: true});
      send({toggle: path});
    } else {
      e.preventDefault();
      e.stopPropagation();
      if (S.navigation === "Focus editor on click (Obsidian)") {
        openFile(path, true);
      } else if (S.navigation === "Live preview (Apple Notes)") {
        explorer.focus({preventScroll: true});
        previewFile(path);
      } else {
        cancelPreview();
        explorer.focus({preventScroll: true});
      }
    }
  }
  mark(DIRTY_SLOTS);
});

list.addEventListener("dblclick", (e) => {
  const path = pathAt(e);
  if (!path || S.naming || isFolder(path)) return;
  e.preventDefault();
  e.stopPropagation();
  openFile(path, true);
});

list.addEventListener("contextmenu", (e) => { e.preventDefault(); rowMenu(pathAt(e), e.clientX, e.clientY); });
explorer.addEventListener("click", (e) => { if (!menu.contains(e.target)) closeMenu(); });

const folderAt = e => {
  const path = pathAt(e);
  if (!path) return e.target.closest?.(".row") ? null : "";
  return isFolder(path) ? path : parent(path);
};
const fits = (to) => to !== null && dragged.length > 0 && dragged.some((path) => parent(path) !== to) && !dragged.some((path) => isFolder(path) && to.startsWith(path));
function setDrop(to) {
  if (to === S.dropAt) return;
  S.dropAt = to;
  list.classList.toggle("drop", to === "");
  mark(DIRTY_SLOTS);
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
  if (!fits(to)) return setDrop(null);
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  setDrop(to);
});
list.addEventListener("dragleave", (e) => { if (!list.contains(e.relatedTarget)) setDrop(null); });
list.addEventListener("drop", (e) => {
  const to = folderAt(e);
  if (fits(to)) { e.preventDefault(); send({move: dragged, to}); }
  dragged = [];
  setDrop(null);
});
list.addEventListener("dragend", () => { dragged = []; setDrop(null); });

// ---- Keyboard (120 Hz zero-allocation navigation) ----

document.addEventListener("keydown", (e) => {
  if (S.naming) return;
  if (!menu.hidden) {
    if (e.key === "Escape") { closeMenu(); e.preventDefault(); }
    return;
  }
  if (e.target?.closest?.("input, textarea, summary")) return;
  if (!ask.hidden && e.key !== "Escape") return;
  if (e.key === "Enter" && e.target?.closest?.("button")) return;

  const activeKey = S.cursor ?? S.current;
  const at = activeKey ? (S.rowIndex.get(activeKey) ?? -1) : -1;
  const entry = at >= 0 && typeof S.rows[at] === "string" ? S.rows[at] : null;
  const move = (start, step, fromArrows = false) => {
    let to = start;
    while (to >= 0 && to < S.rows.length && typeof S.rows[to] !== "string") {
      if (!step) return;
      to += step;
    }
    if (to < 0 || to >= S.rows.length || typeof S.rows[to] !== "string") return;
    if (document.activeElement !== explorer) explorer.focus({preventScroll: true});
    S.cursor = S.anchor = S.rows[to];
    S.chosen.clear();
    S.chosen.add(S.cursor);
    S.scrollTarget = to;
    S.scrollCenter = false;
    S.scrollRetries = 0;
    if (fromArrows && S.navigation === "Live preview (Apple Notes)" && !isFolder(S.cursor) && (MARKDOWN.test(S.cursor) || IMAGE.test(S.cursor))) {
      previewFile(S.cursor);
    } else {
      cancelPreview();
    }
    mark(DIRTY_SLOTS | DIRTY_VIEWPORT);
  };

  if (e.key === "Escape") {
    cancelPreview();
    closeMenu();
    if (!ask.hidden) { ask.hidden = true; explorer.focus({preventScroll: true}); }
    S.chosen.clear();
    mark(DIRTY_SLOTS);
  } else if (e.key === "ArrowDown") move(at < 0 ? 0 : at + 1, 1, true);
  else if (e.key === "ArrowUp") move(at < 0 ? S.rows.length - 1 : at - 1, -1, true);
  else if (e.key === "ArrowRight" && entry && isFolder(entry) && !S.openSet.has(entry)) send({toggle: entry});
  else if (e.key === "ArrowRight" && entry && isFolder(entry) && S.openSet.has(entry) && typeof S.rows[at + 1] === "string" && S.rows[at + 1].startsWith(entry)) move(at + 1, 1, true);
  else if (e.key === "ArrowLeft" && entry && isFolder(entry) && S.openSet.has(entry)) send({toggle: entry});
  else if (e.key === "ArrowLeft" && entry) {
    const parentIdx = S.rowIndex.get(parent(entry));
    if (parentIdx !== undefined) move(parentIdx, 0, false);
  } else if (e.key === "Enter" && entry && isFolder(entry)) send({toggle: entry});
  else if (e.key === "Enter" && entry) openFile(entry, true);
  else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
    closeMenu();
    ask.hidden = true;
    send(e.shiftKey ? {redo: true} : {undo: true});
  } else if (e.key === "F2" && entry) rename(entry);
  else if ((e.key === "Delete" || e.key === "Backspace") && !e.altKey && !e.ctrlKey && entry) remove(targets(entry));
  else return;
  e.preventDefault();
});

list.addEventListener("scroll", () => mark(DIRTY_VIEWPORT), {passive: true});
window.addEventListener("resize", () => mark(DIRTY_VIEWPORT), {passive: true});
if (typeof window.ResizeObserver === "function") {
  new window.ResizeObserver(() => mark(DIRTY_VIEWPORT)).observe(list);
}
item.addEventListener("mardodata", fresh);
fresh();

return {list, tools, box, menu, ask, pool, filter, tagFilter, renameInput, link, linkLabel, previewFile, rowMenu, S, recentFiles};
}
