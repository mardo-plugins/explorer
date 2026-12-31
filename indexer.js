import {cacheKey,markdown,summarize,validRecord} from "./notes.js";

const maxSize=65536;
export function indexer(mardo,settings,live,relative,safePath) {
  const catalogs=new Map();
  let seq=0;
  // Do not send links to WebKit. Only the native handler uses the targets.
  function put(v,path,record) {
    const {links,...display}=record;
    v.links[path]=links;
    v.details[path]=display;
  }
  // editorInfo crosses the native bridge. Reuse a project snapshot until
  // a lifecycle event invalidates it, and recheck just the file being read.
  function invalidate() {
    for (const c of catalogs.values()) c.opened=null;
  }
  function opened(c) {
    if (c.opened) return c.opened;
    const result=new Map();
    for (const editor of mardo.appInfo().editors) {
      const info=mardo.editorInfo({editor});
      if (info?.root!==c.root) continue;
      const path=relative(info), prior=result.get(path);
      if (path && (!prior || info.capped || !prior.capped && info.dirty)) result.set(path,info);
    }
    return c.opened=result;
  }
  function latest(v,path) {
    const editor=opened(v.catalog).get(path)?.id;
    if (!editor) return null;
    const info=mardo.editorInfo({editor});
    return info?.root===v.root && relative(info)===path && (info.dirty || info.capped) ? info : null;
  }
  function catalog(root) {
    if (!catalogs.has(root)) catalogs.set(root,{root,records:new Map(),pins:[],tail:Promise.resolve()});
    return catalogs.get(root);
  }
  function load(c) {
    if (!c.loading) c.loading=(async()=>{
      try {
        const raw=await mardo.storage({mode:"read",key:cacheKey(c.root)});
        if (raw?.root!==c.root) return;
        if (Array.isArray(raw.pins)) c.pins=raw.pins.filter(safePath).slice(-100);
        if (raw.format===2 && Array.isArray(raw.notes)) for (const pair of raw.notes) {
          if (Array.isArray(pair) && safePath(pair[0]) && validRecord(pair[1])) c.records.set(pair[0],pair[1]);
        }
      } catch { c.failed=true; }
    })();
    return c.loading;
  }
  function persist(v) {
    const c=v.catalog;
    c.tail=c.tail.then(async()=>{
      if (!live(v)) return;
      if (c.failed) { v.notice="Project preferences unavailable · changes kept in memory";return; }
      let room=200000;
      const notes=[];
      for (const pair of c.records) {
        if ((room-=JSON.stringify(pair).length+2)<0) break;
        notes.push(pair);
      }
      if (!await mardo.storage({mode:"write",key:cacheKey(c.root),value:{format:2,root:c.root,pins:c.pins,notes}}))
        v.notice="Could not save pins and index";
    }).catch(()=>{v.notice="Could not save pins and index";});
    return c.tail;
  }

  // Keep the original name-ordered tree independent of the displayed order.
  // Changing a pin must neither relist folders nor restart an indexing job.
  function sorted(v) {
    const sort=v.sort, pins=new Set(v.catalog.pins);
    if (sort==="name" && !pins.size) {v.ordered=null;return;}
    if (!v.siblings) {
      const siblings=v.siblings=new Map();
      for (const row of v.rows) {
        const folder=typeof row==="string" ? row.slice(0,row.lastIndexOf("/",row.length-2)+1) : row.in;
        if (!siblings.has(folder)) siblings.set(folder,[]);
        siblings.get(folder).push(row);
      }
    }
    const rows=[], field=sort.split("-")[0], asc=sort.endsWith("-asc");
    const metadata=field==="order" || field==="date";
    function walk(folder) {
      const children=v.siblings.get(folder);
      if (!children) return;
      const folders=[], files=[];
      let note;
      for (const row of children) {
        if (typeof row!=="string") note=row;
        else (row.endsWith("/") ? folders : files).push(row);
      }
      if (metadata) files.sort((a,b)=>{
        const x=v.details[a]?.[field], y=v.details[b]?.[field];
        if (x==null || y==null) return Number(x==null)-Number(y==null);
        return field==="order" ? x-y : y-x;
      });
      else if (field!=="name") {
        files.sort((a,b)=>(v.meta.get(b)?.[field]-v.meta.get(a)?.[field]) || 0);
        if (asc) files.reverse();
      } else if (sort==="name-desc") {folders.reverse();files.reverse();}
      function append(entries,pinned) {
        for (const row of entries) {
          if (pins.size && pins.has(row)!==pinned) continue;
          rows.push(row);
          if (row.endsWith("/")) walk(row);
        }
      }
      if (pins.size) { append(folders,true);append(files,true); }
      append(folders,false);append(files,false);
      if (note) rows.push(note);
    }
    walk("");
    v.ordered=rows;
  }
  function enabled(v) {
    return !!(settings.noteDetails===true || v.tagsRequested || v.tag || v.sort==="order" || v.sort==="date");
  }
  function prepare(v) {
    v.nextAlarm=null;
    v.queue=[];
    v.details=Object.create(null);
    v.links=Object.create(null);
    v.siblings=null;
    v.suppressed=new Set();
    v.indexing=enabled(v);
    if (v.indexing) {
      const active=opened(v.catalog);
      for (const path of v.rows) {
        if (typeof path!=="string" || path.endsWith("/")) continue;
        const stat=v.meta.get(path);
        const {size,modified}=stat || {};
        if (Number.isFinite(size)) v.details[path]={size};
        if (!markdown.test(path) || size>maxSize) continue;
        const metadata=active.get(path);
        if (metadata?.capped) {v.suppressed.add(path);continue;}
        const cached=!metadata?.dirty && v.catalog.records.get(path);
        if (cached && cached.modified===modified && cached.size===size) put(v,path,cached);
        else v.queue.push(path);
      }
      v.queue.reverse();
      if (v.queue.length) v.nextAlarm="notes-"+(++seq);
    }
    sorted(v);
  }
  function updateLive(v,info) {
    const path=relative(info);
    if (!path || !v.paths?.has(path) || !markdown.test(path)) return false;
    const doc=!info.capped && !(info.byteCount>maxSize) && mardo.editor?.({editor:info.id});
    if (!doc || doc.length>maxSize) {
      v.suppressed.add(path);
      delete v.details[path];
      delete v.links[path];
      v.catalog.records.delete(path);
      return true;
    }
    const text=doc.readText({all:true});
    v.suppressed.delete(path);
    put(v,path,{...summarize(text),size:info.byteCount ?? text.length});
    return true;
  }
  async function batch(v,project) {
    const token=v.nextAlarm;
    if (token===v.running) return;
    v.running=token;
    const start=Date.now();
    for (let i=0;i<12 && v.queue.length && Date.now()-start<10;i++) {
      const path=v.queue.pop(), stat=v.meta.get(path);
      try {
        const info=latest(v,path);
        if (info) { updateLive(v,info);continue; }
        const before=v.details[path];
        const text=await project.read({path,range:"all"});
        if (!live(v) || token!==v.nextAlarm) return;
        const changed=latest(v,path);
        if (changed) {updateLive(v,changed);continue;}
        if (v.details[path]!==before || typeof text!=="string" || text.length>maxSize) continue;
        const record={...summarize(text),size:stat?.size ?? text.length,modified:stat?.modified ?? null};
        put(v,path,record);
        if (Number.isFinite(record.modified)) v.catalog.records.set(path,record);
      } catch {
        if (!live(v) || token!==v.nextAlarm) return;
        // Unavailable or binary files retain size alone.
      }
    }
    if (!live(v) || token!==v.nextAlarm) return;
    v.nextAlarm=v.queue.length ? "notes-"+(++seq) : null;
    if (!v.nextAlarm) {
      sorted(v);
      await persist(v);
    }
  }
  return {catalog,load,persist,sorted,enabled,invalidate,prepare,batch,updateLive,clear:()=>catalogs.clear()};
}
