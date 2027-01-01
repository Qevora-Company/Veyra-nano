import {el,copy} from "../shared.js";
import * as canvas from "./canvas.js";
import {readModel} from "./view3d.js";
import {readVideo,player} from "./video.js";
import {drawFlow} from "./diagram.js";
export function save(name,text,type="text/plain"){
 const a=el("a");a.href=URL.createObjectURL(new Blob([text],{type:type+";charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
const EXT=new Map(Object.entries({python:"py",javascript:"js",typescript:"ts",rust:"rs",bash:"sh",shell:"sh",powershell:"ps1",markdown:"md",text:"txt",plaintext:"txt",csharp:"cs","c++":"cpp",golang:"go",ruby:"rb",kotlin:"kt",yml:"yaml"}));
const HASH=new Set(["py","sh","rb","yaml","toml","ps1","r","dockerfile"]),DASH=new Set(["sql","lua","hs"]),MARKUP=new Set(["html","xml","svg","vue"]);
const WORDS=/^(?:abstract|and|as|assert|async|await|bool|break|case|catch|char|class|const|continue|def|default|defer|del|do|double|elif|else|enum|except|export|extends|false|final|finally|float|fn|for|from|func|function|go|if|impl|import|in|instanceof|int|interface|is|lambda|let|long|loop|match|mod|mut|new|nil|none|not|null|of|or|package|pass|private|protected|pub|public|raise|return|select|self|static|struct|super|switch|this|throw|trait|true|try|type|typeof|undefined|use|var|void|where|while|with|yield|None|True|False|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE|JOIN|ON|AND|OR|NOT|NULL|ORDER|BY|GROUP|LIMIT|VALUES|INTO|SET)$/;
// A small tokenizer: comments, strings, numbers and keywords. Text only, never markup.
export function highlight(code,ext,text){
 const comment=ext==="css"?"\\/\\*[\\s\\S]*?\\*\\/":MARKUP.has(ext)?"<!--[\\s\\S]*?-->":HASH.has(ext)?"#[^\\n]*":DASH.has(ext)?"--[^\\n]*":"\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
 const re=new RegExp("("+comment+")|(\"\"\"[\\s\\S]*?\"\"\"|\"(?:[^\"\\\\\\n]|\\\\.)*\"|'(?:[^'\\\\\\n]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_]\\w*)"+(MARKUP.has(ext)?"|(<\\/?[\\w-]+|\\/?>)":""),"g");
 let at=0;
 for(const m of text.matchAll(re)){
  const cls=m[1]?"comment":m[2]?"string":m[3]?"number":m[4]?(WORDS.test(m[4])&&!MARKUP.has(ext)?"keyword":""):"keyword";
  if(!cls)continue;
  if(m.index>at)code.append(text.slice(at,m.index));
  code.append(el("span",m[0],cls));at=m.index+m[0].length;
 }
 code.append(text.slice(at));
}
function snippet(info,text,done){
 const lang=info.split(/\s/)[0].toLowerCase();
 if(lang==="3d"||lang==="json"&&/"parts"[\s\S]*"shape"/.test(text))return modelCard(text,done);
 if(lang==="video"||["json","","text","txt"].includes(lang)&&/"scenes"[\s\S]*"elements"/.test(text))return videoCard(text,done);
 if(lang==="mermaid"&&done){const chart=drawFlow(text);if(chart){const figure=el("figure",undefined,"diagram"),scroll=el("div"),copyCode=el("button","Copy diagram code","tiny");copyCode.type="button";copyCode.onclick=()=>copy(text,copyCode);scroll.append(chart);figure.append(scroll,copyCode);return figure}}
 const ext=EXT.get(lang)||(/^[a-z0-9]{1,10}$/.test(lang)?lang:"txt");
 const name=info.match(/[\w-]{1,60}\.[a-z0-9]{1,10}$/i)?.[0]||"snippet."+ext;
 const box=el("section",undefined,"snippet"),bar=el("div"),pre=el("pre"),code=el("code");
 const button=(label,fn)=>{const b=el("button",label,"tiny");b.type="button";b.onclick=()=>fn(b);return b};
 bar.append(el("strong",ext==="html"&&canvas.pageTitle(text)||name),button("Wrap",b=>b.textContent=pre.classList.toggle("wrapped")?"Unwrap":"Wrap"),button("Copy",b=>copy(text,b)),button("Download",()=>save(name,text)));
 // The page runs its own scripts in an isolated origin: no cookies, no network, no access to Veyra.
 if(done&&["html","svg"].includes(ext))bar.append(button("Preview",()=>canvas.show(text,name)));
 if(done&&ext==="js"&&!/^\s*(import|export)\s|require\(/m.test(text))bar.append(button("Run",()=>canvas.show(runner(text),name)));
 if(["txt","md","csv"].includes(ext))code.textContent=text;else highlight(code,ext,text);
 pre.append(code);box.append(bar,pre);return box;
}
// JavaScript runs in the same locked-away frame as page previews, with its output printed.
const runner=code=>`<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:18px;font:14px/1.6 ui-monospace,monospace;background:#0b0d12;color:#e8ecf2;white-space:pre-wrap;word-break:break-word}.error{color:#ff6b78}.done{color:#8a94a6}</style><body><script>
const show=(values,kind)=>{const line=document.createElement("div");line.className=kind;line.textContent=values.map(v=>{try{return typeof v==="string"?v:v instanceof Error?v.stack:JSON.stringify(v)??String(v)}catch{return String(v)}}).join(" ");document.body.append(line)};
for(const k of ["log","info","warn","error"])console[k]=(...v)=>show(v,k==="error"?"error":k);
addEventListener("error",e=>show([e.message],"error"));addEventListener("unhandledrejection",e=>show([e.reason],"error"));
<\/script><script>
${code.replace(/<\/script/gi,"<\\/script")}
<\/script><script>if(!document.body.querySelector("div"))show(["Finished with no output."],"done")<\/script>`;
function modelCard(text,done){
 const data=readModel(text),card=el("button",undefined,"shape-card"),words=el("span"),art=el("i");
 card.type="button";art.setAttribute("aria-hidden","true");
 words.append(el("strong",data.name),el("small",(done?"3D model · ":"Building · ")+data.parts.length+" parts"));
 card.append(art,words,el("b",done?"Open in 3D":"Watch"));card.onclick=()=>{canvas.reset();canvas.model(text,false)};return card;
}
// The video plays right in the answer. Players are kept, so a repaint while more text arrives doesn't restart them.
const films=new Map();
function videoCard(text,done){
 const data=readVideo(text);
 if(!done||!data.scenes.length){const box=el("div",undefined,"film-making");box.append(el("i"),el("span",done?"This video could not be read. Press Try again.":"Making your video · "+data.scenes.length+" scenes written"));return box}
 if(films.has(text))return films.get(text);
 const film=player(data),figure=el("figure",undefined,"film"),bar=el("figcaption"),down=el("button","Download video","tiny"),big=el("button","Full screen","tiny"),note=el("small",Math.round(data.seconds)+" s · "+data.scenes.length+" scenes · no sound");
 down.type=big.type="button";big.onclick=()=>film.root.requestFullscreen?.();
 down.onclick=async()=>{
  down.disabled=true;note.textContent="Recording · it plays once through, keep this tab open";
  try{const {blob,ext}=await film.record(),a=el("a");a.href=URL.createObjectURL(blob);a.download=data.name.replace(/[^\w-]+/g,"-")+"."+ext;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);note.textContent="Saved as "+ext.toUpperCase()}
  catch(e){note.textContent=e.message}
  down.disabled=false;
 };
 bar.append(el("strong",data.name),note,down,big);figure.append(film.root,bar);films.set(text,figure);return figure;
}
// Pictures Veyra made. Only this site's own images are ever loaded.
function picture(alt,src){
 const figure=el("figure",undefined,"picture"),open=el("button"),img=el("img"),down=el("a","Download","tiny");
 open.type="button";open.setAttribute("aria-label","Open picture");img.src=src;img.alt=alt;img.width=img.height=1024;open.append(img);open.onclick=()=>canvas.picture(src,alt);
 down.href=src;down.download="veyra-image";figure.append(open,down);return figure;
}
// Options Veyra offers become buttons; picking one sends it.
function choices(list){
 const box=el("div",undefined,"choices");
 for(const text of list.split("|").map(x=>x.trim()).filter(Boolean).slice(0,4)){const b=el("button",text);b.type="button";b.onclick=()=>document.dispatchEvent(new CustomEvent("veyra-choose",{detail:text}));box.append(b)}
 return box;
}
function inline(node,text){
 const re=/(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
 let at=0;
 for(const m of text.matchAll(re)){
  if(m.index>at)node.append(text.slice(at,m.index));
  if(m[1])node.append(el("code",m[1].slice(1,-1)));
  else if(m[2]){const b=el("strong");inline(b,m[2].slice(2,-2));node.append(b)}
  else if(m[3])node.append(el("em",m[3].slice(1,-1)));
  else{const a=el("a",m[4]||m[6]);a.href=m[5]||m[6];a.target="_blank";a.rel="noopener noreferrer nofollow";node.append(a)}
  at=m.index+m[0].length;
 }
 node.append(text.slice(at));
}
const row=line=>line.trim().replace(/^\||\|$/g,"").split("|").map(c=>c.trim());
// The steps of a plan Veyra wrote, if it wrote one.
export function tasksIn(text){
 const m=text.match(/^\s*\[\[tasks:([^\]\n]{1,900})\]\]\s*$/m);
 return m?m[1].split("|").map(t=>t.trim()).filter(Boolean).slice(0,6):[];
}
function blocks(parent,text){
 const lines=text.split("\n");
 for(let i=0;i<lines.length;){
  const line=lines[i];
  if(!line.trim()){i++;continue}
  let m;
  if(/^\s*\[\[image:/i.test(line)){i++;continue}
  if(m=line.match(/^\s*\[\[tasks:([^\]\n]{1,900})\]\]\s*$/)){const list=el("ol",undefined,"task-plan");for(const t of tasksIn(line))list.append(el("li",t));parent.append(list);i++;continue}
  if(m=line.match(/^\s*\[\[choose:([^\]\n]{1,200})\]\]\s*$/)){parent.append(choices(m[1]));i++;continue}
  if(m=line.match(/^\s*!\[([^\]\n]*)\]\((\/media\/[a-f0-9-]{36})\)\s*$/)){parent.append(picture(m[1],m[2]));i++;continue}
  if(m=line.match(/^\s*(#{1,6}) +(.*)/)){const h=el(m[1].length<3?"h3":"h4");h.dir="auto";inline(h,m[2]);parent.append(h);i++;continue}
  if(/^\s*(?:---|\*\*\*)\s*$/.test(line)){parent.append(el("hr"));i++;continue}
  if(line.includes("|")&&/^\s*\|?[\s:|-]*-{2,}[\s:|-]*$/.test(lines[i+1]||"")){
   const wrap=el("div",undefined,"table-wrap"),table=el("table"),head=el("tr");
   for(const c of row(line)){const th=el("th");inline(th,c);head.append(th)}
   table.append(head);
   for(i+=2;i<lines.length&&lines[i].includes("|")&&lines[i].trim();i++){const tr=el("tr");for(const c of row(lines[i])){const td=el("td");inline(td,c);tr.append(td)}table.append(tr)}
   wrap.append(table);parent.append(wrap);continue;
  }
  if(/^\s*>/.test(line)){
   const quote=[];for(;i<lines.length&&/^\s*>/.test(lines[i]);i++)quote.push(lines[i].replace(/^\s*> ?/,""));
   const b=el("blockquote");blocks(b,quote.join("\n"));parent.append(b);continue;
  }
  const item=/^(\s*)(?:([-*+])|(\d+)[.)]) +(.*)/;
  if(item.test(line)){
   const stack=[];
   for(;i<lines.length&&(m=lines[i].match(item));i++){
    const depth=m[1].length;
    while(stack.length&&depth<stack.at(-1).depth)stack.pop();
    if(!stack.length||depth>stack.at(-1).depth){
     const list=el(m[3]?"ol":"ul");if(m[3]&&m[3]!=="1")list.start=Number(m[3]);
     (stack.length?stack.at(-1).list.lastElementChild:parent).append(list);stack.push({depth,list});
    }
    const li=el("li");li.dir="auto";inline(li,m[4]);stack.at(-1).list.append(li);
   }
   continue;
  }
  const p=el("p");p.dir="auto";
  const para=[line];
  for(i++;i<lines.length&&lines[i].trim()&&!/^\s*(?:#{1,6} |>|[-*+] |\d+[.)] )/.test(lines[i])&&!lines[i].includes("|");i++)para.push(lines[i]);
  para.forEach((t,n)=>{if(n)p.append(el("br"));inline(p,t)});
  parent.append(p);
 }
}
const hostOf=url=>{try{return new URL(url).hostname.replace(/^www\./,"")}catch{return ""}};
function icon(url){
 const host=new URL(url).hostname,img=el("img");img.alt="";img.width=img.height=20;img.src="/icon/"+host;
 img.onerror=()=>img.replaceWith(el("b",hostOf(url)[0].toUpperCase()));return img;
}
const link=(a,url)=>{a.href=url;a.target="_blank";a.rel="noopener noreferrer nofollow";return a};
// Searched sites as cards: an icon, the site's name and the page title.
export function sourceCards(items){
 const list=el("ul",undefined,"sites");
 items.forEach((x,i)=>{const li=el("li"),a=link(el("a"),x.url),words=el("span");a.title=x.url;words.append(el("strong",hostOf(x.url)),el("small",x.title));a.append(icon(x.url),words,el("i",String(i+1)));li.append(a);list.append(li)});
 return list;
}
// [1] in the text becomes a small chip with the site's icon.
function cite(root,items){
 const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),found=[];
 while(walk.nextNode())if(/\[\d{1,2}\]/.test(walk.currentNode.data)&&!walk.currentNode.parentElement.closest("a,code,pre"))found.push(walk.currentNode);
 for(const node of found)node.replaceWith(...node.data.split(/(\[\d{1,2}\])/).map(part=>{
  const x=items[Number(part.match(/^\[(\d{1,2})\]$/)?.[1])-1];if(!x)return part;
  const a=link(el("a",undefined,"cite"),x.url);a.title=x.title;a.setAttribute("aria-label","Source: "+x.title);a.append(icon(x.url));return a;
 }));
}
const SOURCES=/\n\n\*\*Sources\*\*\n((?:\d+\. \[[^\]\n]*\]\(https?:\/\/[^\s)]+\)\n?)+)\s*$/;
// done=false while streaming: an unfinished code fence still renders, without preview.
export function format(parent,text,done=true){
 const nodes=el("div");
 let rest=canvas.tidy(text),sources=[];
 const listed=rest.match(SOURCES);
 if(listed){rest=rest.slice(0,listed.index);sources=[...listed[1].matchAll(/\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g)].map(m=>({title:m[1],url:m[2]})).filter(x=>hostOf(x.url))}
 const approach=rest.match(/^\s*Approach:\s*([^\n]+)\n/i);
 if(approach){
  const d=el("details",undefined,"activity-log");d.append(el("summary","Approach"),el("p",approach[1]));nodes.append(d);rest=rest.slice(approach[0].length);
 }
 const parts=rest.split(/^[ \t]*```/m);
 parts.forEach((part,i)=>{
  if(!(i%2)){blocks(nodes,part);return}
  const n=part.indexOf("\n");
  nodes.append(snippet(n<0?"":part.slice(0,n).trim(),(n<0?part:part.slice(n+1)).replace(/\n$/,""),done||i<parts.length-1));
 });
 if(sources.length){cite(nodes,sources);const d=el("div",undefined,"web-log");d.append(el("span","Sources"),sourceCards(sources));nodes.append(d)}
 parent.replaceChildren(...nodes.childNodes);
}
