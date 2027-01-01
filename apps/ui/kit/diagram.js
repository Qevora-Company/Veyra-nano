// Draws the simple flowcharts Veyra writes (a subset of Mermaid: graph or flowchart, TD or LR). No library.
const NS="http://www.w3.org/2000/svg";
const svg=(tag,attrs={},text)=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n};
const NODE=/^\s*([A-Za-z0-9_]+)\s*(\(\[[^\]]*\]\)|\(\([^)]*\)\)|\[\[[^\]]*\]\]|\[\([^)]*\)\]|\[[^\]]*\]|\([^)]*\)|\{\{[^}]*\}\}|\{[^}]*\})?/;
const ARROW=/^\s*(?:(?:--|-\.|==)\s+([^->=|][^|>]*?)\s+(?:-->|\.->|==>)|(-->|---|-\.->|==>)\s*(?:\|([^|]*)\|)?)/;
const clean=s=>s.replace(/^[([{]+|[)\]}]+$/g,"").replace(/^"|"$/g,"").replace(/<br\s*\/?>/gi," ").trim();
export function parseFlow(source){
 const lines=source.split(/\n|;(?=\s*[A-Za-z0-9_])/).map(l=>l.trim()).filter(l=>l&&!l.startsWith("%%"));
 const head=lines.shift()?.match(/^(?:graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i);if(!head)return null;
 const nodes=new Map(),edges=[];
 const node=(id,shape)=>{if(!nodes.has(id))nodes.set(id,{id,label:id,kind:"box"});if(shape){const n=nodes.get(id);n.label=clean(shape)||id;n.kind=shape.startsWith("{")?"choice":shape.startsWith("(")?"round":"box"}return id};
 for(let line of lines){
  if(/^(subgraph|end\b|classDef|class |style |linkStyle|click |direction)/.test(line))continue;
  let m=line.match(NODE);if(!m)return null;
  let from=node(m[1],m[2]);line=line.slice(m[0].length);
  while(line.trim()){
   const a=line.match(ARROW);if(!a)return null;line=line.slice(a[0].length);
   m=line.match(NODE);if(!m)return null;line=line.slice(m[0].length);
   const to=node(m[1],m[2]);edges.push({from,to,label:clean(a[1]||a[3]||"")});from=to;
  }
  if(nodes.size>60||edges.length>100)return null;
 }
 return nodes.size?{across:/LR|RL/i.test(head[1]),nodes:[...nodes.values()],edges}:null;
}
// Ranks follow the longest path, ignoring edges that loop back.
function rank(chart){
 const out=new Map(chart.nodes.map(n=>[n.id,[]])),back=new Set(),seen=new Map();
 for(const e of chart.edges)out.get(e.from).push(e);
 const order=[],visit=id=>{seen.set(id,1);for(const e of out.get(id)){if(seen.get(e.to)===1)back.add(e);else if(!seen.has(e.to))visit(e.to)}seen.set(id,2);order.unshift(id)};
 for(const n of chart.nodes)if(!seen.has(n.id))visit(n.id);
 const level=new Map(order.map(id=>[id,0]));
 for(const id of order)for(const e of out.get(id))if(!back.has(e))level.set(e.to,Math.max(level.get(e.to),level.get(id)+1));
 return level;
}
const wrap=text=>{const lines=[""];for(const w of text.split(/\s+/)){const l=lines.at(-1);if(l&&(l+" "+w).length>22)lines.push(w);else lines[lines.length-1]=l?l+" "+w:w}return lines.slice(0,3).map(l=>l.length>26?l.slice(0,25)+"…":l)};
export function drawFlow(source){
 const chart=parseFlow(source);if(!chart)return null;
 const level=rank(chart),rows=[],W=190,H=62,across=chart.across;
 for(const n of chart.nodes)(rows[level.get(n.id)]||=[]).push(n);
 const widest=Math.max(...rows.filter(Boolean).map(r=>r.length)),span=widest*((across?H:W)+28);
 const place=new Map();
 rows.filter(Boolean).forEach((row,i)=>{
  // Keep children near their parents.
  const pull=n=>{const p=chart.edges.filter(e=>e.to===n.id&&place.has(e.from)).map(e=>place.get(e.from)[across?1:0]);return p.length?p.reduce((a,b)=>a+b)/p.length:span/2};
  row.sort((a,b)=>pull(a)-pull(b));
  row.forEach((n,j)=>{const side=span/row.length*(j+.5),along=i*(across?W+80:H+58)+(across?W:H)/2+8;place.set(n.id,across?[along,side]:[side,along])});
 });
 const width=Math.ceil(Math.max(...[...place.values()].map(p=>p[0]))+W/2+(across?10:70)),height=Math.ceil(Math.max(...[...place.values()].map(p=>p[1]))+H/2+(across?70:10));
 const root=svg("svg",{viewBox:"0 0 "+width+" "+height,width,height,class:"flow",role:"img"});
 // The app's icon rules size every svg, so the drawing states its own size.
 root.style.width=width+"px";root.style.height=height+"px";root.style.flex="none";
 root.append(svg("title",{},"Diagram: "+chart.nodes.map(n=>n.label).join(", ").slice(0,300)));
 const id="tip-"+Math.random().toString(36).slice(2),marker=svg("marker",{id,viewBox:"0 0 10 10",refX:9,refY:5,markerWidth:8,markerHeight:8,orient:"auto-start-reverse"});
 marker.append(svg("path",{d:"M0 0L10 5L0 10z",class:"tip"}));const defs=svg("defs");defs.append(marker);root.append(defs);
 for(const e of chart.edges){
  const [x1,y1]=place.get(e.from),[x2,y2]=place.get(e.to);let d,lx,ly;
  // An edge that loops back or skips a row goes round the side instead of through the boxes.
  const skips=Math.abs(level.get(e.to)-level.get(e.from))>1;
  if(across){const forward=x2>x1&&!skips,a=x1+(forward?W/2:0),b=x2-(forward?W/2:0),ay=forward?y1:y1+H/2,by=forward?y2:y2+H/2;d=forward?`M${a} ${ay}C${(a+b)/2} ${ay} ${(a+b)/2} ${by} ${b} ${by}`:`M${a} ${ay}C${a} ${ay+50} ${b} ${by+50} ${b} ${by}`;lx=(a+b)/2;ly=(ay+by)/2+(forward?0:38)}
  else{const forward=y2>y1&&!skips,a=y1+(forward?H/2:0),b=y2-(forward?H/2:0),ax=forward?x1:x1+W/2,bx=forward?x2:x2+W/2;d=forward?`M${ax} ${a}C${ax} ${(a+b)/2} ${bx} ${(a+b)/2} ${bx} ${b}`:`M${ax} ${a}C${ax+60} ${a} ${bx+60} ${b} ${bx} ${b}`;lx=(ax+bx)/2+(forward?0:45);ly=(a+b)/2}
  root.append(svg("path",{d,class:"edge","marker-end":"url(#"+id+")"}));
  if(e.label)root.append(svg("text",{x:lx,y:ly,class:"edge-label"},e.label.slice(0,28)));
 }
 for(const n of chart.nodes){
  const [x,y]=place.get(n.id),g=svg("g",{class:"node "+n.kind}),lines=wrap(n.label);
  g.append(svg("rect",{x:x-W/2,y:y-H/2,width:W,height:H,rx:n.kind==="round"?28:n.kind==="choice"?4:12}));
  lines.forEach((l,i)=>g.append(svg("text",{x,y:y+(i-(lines.length-1)/2)*17},l)));
  root.append(g);
 }
 return root;
}
