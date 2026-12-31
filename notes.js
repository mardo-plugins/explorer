// The index is restricted to metadata from expanded folders. Never save
// document bodies, dirty buffers or anything from a capped editor.
export const markdown=/\.(?:md|markdown|mdown|mkd|mkdn|mdx|mdc|qmd|rmd|mdtext|mdtxt)$/i;
// Pair equal-length backtick runs once, including spans containing shorter
// runs. A lone delimiter leaves the following text available to the index.
function withoutCode(line) {
  if (!line.includes("\x60")) return line;
  const runs=[...line.matchAll(/\x60+/g)], following=new Map(), pairs=[];
  for (let i=runs.length-1;i>=0;i--) {
    const length=runs[i][0].length;
    pairs[i]=following.get(length);
    following.set(length,i);
  }
  let result="", start=0;
  for (let i=0;i<runs.length;i++) {
    if (pairs[i]===undefined) continue;
    const from=runs[i].index;
    let escapes=0;
    while (line[from-1-escapes]==="\\") escapes++;
    if (escapes%2) continue;
    result+=line.slice(start,from)+" ";
    i=pairs[i];
    start=runs[i].index+runs[i][0].length;
  }
  return result+line.slice(start);
}

export function summarize(text) {
  const tags=new Set(), links=new Set();
  const tag=value=>{
    if (value.length>128 || tags.size>=24) return;
    const t=value.trim().replace(/^["'#]+|["']+$/g,"");
    if (tags.size<24 && t.length<=100 && t.split("/").length<=10 && /^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(t))
      tags.add(t.normalize().toLowerCase());
  };
  const front=/^\uFEFF?---[ \t]*\r?\n/.exec(text);
  const close=/^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm;
  close.lastIndex=front?.[0].length || 0;
  const end=front && close.exec(text);
  let order=null,date=null;
  if (end) {
    let inTags=false;
    for (const line of text.slice(front[0].length,end.index).split(/\r?\n/)) {
      if (inTags && /^[ \t]*-[ \t]+/.test(line)) {tag(line.trim().slice(1));continue;}
      if (/^[ \t]/.test(line)) continue;
      const at=line.indexOf(":"), key=line.slice(0,at).trim().toLowerCase();
      inTags=at>0 && (key==="tags" || key==="tag");
      if (at<1) continue;
      const value=line.slice(at+1).trim().replace(/^["']|["']$/g,"");
      if (inTags) value.replace(/^\[|\]$/g,"").split(",").forEach(tag);
      if (key==="order" && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(+value)) order=+value;
      if (key==="date" && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && Number.isFinite(Date.parse(value)) &&
          new Date(value.slice(0,10)+"T00:00:00Z").toISOString().slice(0,10)===value.slice(0,10)) date=Date.parse(value);
    }
    text=text.slice(close.lastIndex);
  } else if (text.charCodeAt(0)===0xfeff) text=text.slice(1);
  let fence="",depth=0,words=0,tasks=0,done=0,excerpt="";
  for (let line of text.split(/\r?\n/)) {
    const mark=/^ {0,3}((?:>[ \t]*)*)(?:[-+*][ \t]+|\d{1,9}[.)][ \t]+)?(\x60{3,}|~{3,})(.*)$/.exec(line);
    const quotes=mark && mark[1].split(">").length-1;
    if (fence) {
      if (mark && depth===quotes && mark[2].startsWith(fence) && !mark[3].trim()) fence="";
      continue;
    }
    if (mark && (mark[2][0]==="~" || !mark[3].includes("\x60"))) {
      depth=quotes;fence=mark[2];continue;
    }
    const task=/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?:[ \t]+|$)/.exec(line);
    if (task) { tasks++; if (task[1]!==" ") done++; line=line.slice(task[0].length); }
    line=withoutCode(line);
    line=line.replace(/\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]|\[([^\[\]]*)\]\(([^()]*)\)/g,(_,wiki,alias,label,url)=>{
      let target=(wiki || url || "").split(/[?#]/)[0].trim();
      try { target=decodeURIComponent(target); } catch { /* literal percent */ }
      if (target && target.length<=256 && !/^[a-z]+:/i.test(target) && links.size<32)
        links.add(target.normalize().toLowerCase().replace(markdown,""));
      return alias || label || wiki || "";
    });
    line=line.replace(/(^|[\s(])#([\p{L}\p{M}\p{N}_/-]+)/gu,(_,gap,t)=>{tag(t);return gap;});
    const clean=line.replace(/^ {0,3}#{1,6}[ \t]+/,"").trim();
    words+=(clean.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu) || []).length;
    if (!excerpt && clean) excerpt=clean.slice(0,120).replace(/[\ud800-\udbff]$/,"");
  }
  return {tags:[...tags],links:[...links],order,date,words,tasks,done,excerpt};
}

export function tagTree(details) {
  const counts=new Map();
  for (const {tags} of Object.values(details)) {
    const seen=new Set();
    for (const tag of tags || []) {
      let key="";
      for (const part of tag.split("/")) {
        key+=(key ? "/" : "")+part;
        if (!seen.has(key)) counts.set(key,(counts.get(key) || 0)+1);
        seen.add(key);
      }
    }
  }
  return [{title:"All expanded notes",data:{tag:""}}, ...[...counts.keys()].sort().slice(0,999).map(tag=>({
    title:"  ".repeat(tag.split("/").length-1)+"#"+tag,detail:String(counts.get(tag)),data:{tag}
  }))];
}

export function affected(details,paths,moving) {
  const names=new Set(), folders=[];
  for (const path of paths) {
    if (path.endsWith("/")) folders.push(path.normalize().toLowerCase());
    else names.add(path.split("/").pop().replace(markdown,"").normalize().toLowerCase());
  }
  const found=[];
  if (!paths.length) return [];
  for (const [file,links] of Object.entries(details)) {
    if (!links.length) continue;
    if (moving && paths.some(path=>file===path || path.endsWith("/") && file.startsWith(path)) || links.some(link=>names.has(link.split("/").pop()) ||
      folders.some(folder=>link.includes(folder)))) found.push(file);
    if (found.length>=20) break;
  }
  return found;
}

export function cacheKey(root) {
  let h=0;
  for (let i=0;i<root.length;i++) h=(Math.imul(h,31)+root.charCodeAt(i))|0;
  return "explorer."+(h>>>0);
}
export function validRecord(r) {
  const list=(v,n)=>Array.isArray(v) && v.length<=n && v.every(t=>typeof t==="string" && t.length<=256);
  return r && list(r.tags,32) && list(r.links,64) && typeof r.excerpt==="string" && r.excerpt.length<=120 &&
    [r.tasks,r.done,r.words].every(n=>Number.isSafeInteger(n) && n>=0) && (r.order===null || Number.isFinite(r.order)) &&
    (r.date===null || Number.isFinite(r.date)) && Number.isFinite(r.size) && Number.isFinite(r.modified);
}
