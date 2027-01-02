// A side panel that shows a page while Veyra writes it, then runs the finished one. Both frames are sandboxed.
import {el} from "/shared.js";
import {viewer,readModel,glb} from "/view3d.js";
let panel,frame,state,pending="",ready=false,dismissed=false,sent=0,timer=0,view=null,current=null,download=null,full=null,shown=null;
function open(name){
 if(!panel){
  panel=el("aside",undefined,"canvas");panel.setAttribute("aria-label","Preview");
  const head=el("header"),title=el("div"),actions=el("div");
  title.append(el("strong"),state=el("span"));
  const button=(label,fn)=>{const b=el("button",label,"tiny");b.type="button";b.onclick=fn;return b};
  download=button("Download",()=>save());full=button("Full screen",()=>(shown||frame)?.requestFullscreen?.());
  actions.append(download,full,button("Close",()=>{dismissed=true;close()}));
  head.append(title,actions);panel.append(head);
 }
 panel.querySelector("strong").textContent=name;
 if(!panel.isConnected){document.body.append(panel);document.body.classList.add("canvas-open")}
}
function save(){
 if(!current)return;
 const a=el("a");a.href=current.href||URL.createObjectURL(new Blob([glb(current.model)],{type:"model/gltf-binary"}));a.download=current.name;a.click();
 if(!current.href)setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
function clear(){frame?.remove();frame=null;shown?.remove();shown=null;view=null;current=null;download.hidden=true}
function setFrame(node){clear();frame=node;frame.setAttribute("sandbox","allow-scripts");frame.title="Preview";panel.append(frame)}
const push=()=>{timer=0;sent=Date.now();if(ready&&frame?.contentWindow)frame.contentWindow.postMessage(pending,"*")};
addEventListener("message",e=>{if(e.data==="veyra-preview-ready"&&e.source===frame?.contentWindow){ready=true;push()}});
export const reset=()=>{dismissed=false;fresh()};
// The site's own name, from its title or first heading, is what the previewer shows.
export function pageTitle(html){
 const raw=html.match(/<title[^>]*>([^<]{1,90})<\/title>/i)?.[1]||html.match(/<h1[^>]*>([\s\S]{1,120}?)<\/h1>/i)?.[1]?.replace(/<[^>]*>/g," ");
 return raw?new DOMParser().parseFromString(raw,"text/html").body.textContent.replace(/\s+/g," ").trim():"";
}
export function live(html,name){
 if(dismissed)return;
 open(pageTitle(html)||name);state.textContent="Building · "+html.split("\n").length+" lines";panel.classList.add("building");pending=html;
 if(!frame?.dataset.live){ready=false;const f=el("iframe");f.dataset.live="1";f.src="/preview";setFrame(f)}
 else if(!timer)timer=setTimeout(push,Math.max(0,500-(Date.now()-sent)));
}
export function show(html,name){
 open(pageTitle(html)||name);state.textContent="Live preview";panel.classList.remove("building");clearTimeout(timer);timer=0;
 const f=el("iframe"),form=el("form"),field=el("input");f.name="preview-"+crypto.randomUUID();
 form.method="post";form.action="/preview";form.target=f.name;form.hidden=true;field.type="hidden";field.name="html";field.value=html;form.append(field);
 setFrame(f);panel.append(form);form.submit();form.remove();
}
export function finish(html,name){if(dismissed||!panel?.isConnected)return;show(html,name)}
// A coloured 3D model, live while its parts arrive.
export function model(text,building){
 if(building&&dismissed)return;
 const data=readModel(text);
 open(data.name);panel.classList.toggle("building",building);state.textContent=(building?"Building · ":"Nova 3D · ")+data.parts.length+" parts · "+(data.triangles||0).toLocaleString()+" triangles";
 if(!view){
  clear();view=viewer();
  if(!view){state.textContent="This browser cannot draw 3D";return}
  shown=el("div",undefined,"stage nova-stage");shown.append(view.canvas);
  const tools=el("div",undefined,"nova-3d-tools");tools.setAttribute("aria-label","3D camera controls");
  const control=(label,fn)=>{const b=el("button",label,"tiny");b.type="button";b.onclick=fn;return b};
  const orbit=control("Orbit",()=>{const on=view?.orbit();orbit.setAttribute("aria-pressed",String(!!on))});
  tools.append(control("Fit",()=>view?.reset()),control("Front",()=>view?.preset("front")),control("Side",()=>view?.preset("side")),control("Top",()=>view?.preset("top")),orbit,control("PNG",()=>view?.canvas.toBlob(blob=>{if(!blob)return;const a=el("a");a.href=URL.createObjectURL(blob);a.download="nova-loom-view.png";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)},"image/png")));
  shown.append(tools);panel.append(shown);
 }
 view.set(data.parts);current={model:data,name:data.name.replace(/[^\w-]+/g,"-")+".glb"};download.hidden=!data.parts.length;
}
export function videoIn(text){
 const m=fenceVideo(text).match(/^[ \t]*```(video|json)[^\n]*\n([\s\S]*?)(^[ \t]*```|(?![\s\S]))/im);
 return m&&(m[1].toLowerCase()==="video"||/"scenes"[\s\S]*"elements"/.test(m[2]))?{text:m[2],closed:!!m[3]}:null;
}
export function picture(src,title){
 open("Image");panel.classList.remove("building");state.textContent=title.slice(0,70);clear();
 const img=el("img");img.src=src;img.alt=title;shown=el("div",undefined,"stage");shown.append(img);panel.append(shown);
 current={href:src,name:"veyra-image"};download.hidden=false;
}
export const fresh=()=>{view=null;shown?.remove();shown=null};
export function close(){clearTimeout(timer);timer=0;if(panel)clear();panel?.remove();document.body.classList.remove("canvas-open")}
// Some answers close the fence on the same line as </html>.
export const tidy=text=>fenceVideo(text.replace(/(<\/(?:html|svg)>)[ \t]*```/gi,"$1\n```"));
// Some models forget the fence and write "video" and then the scenes, which would show as text. Put the fence back.
export function fenceVideo(text){
 const m=/(^|\n)[ \t]*(?:\**video\**:?[ \t]*\n\s*)?(?=\{\s*"(?:name|scenes)"\s*:)/i.exec(text);
 if(!m||(text.slice(0,m.index).match(/```/g)||[]).length%2)return text;
 const from=text.indexOf("{",m.index);
 if(!/"scenes"\s*:\s*\[/.test(text.slice(from)))return text;
 let depth=0,quoted=false,end=text.length;
 for(let i=from;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==="\\")i++;else if(c==='"')quoted=false}
  else if(c==='"')quoted=true;else if(c==="{")depth++;else if(c==="}"&&!--depth){end=i+1;break}
 }
 return text.slice(0,m.index)+m[1]+"```video\n"+text.slice(from,end)+(depth?"":"\n```")+text.slice(end);
}
// The page inside an answer, finished or not.
export function pageIn(text){
 const m=tidy(text).match(/^[ \t]*```(html|svg)([^\n]*)\n([\s\S]*?)(^[ \t]*```|(?![\s\S]))/im);
 return m&&{html:m[3],name:m[2].match(/[\w-]+\.[a-z0-9]+/i)?.[0]||"index."+m[1].toLowerCase(),closed:!!m[4]};
}
// The 3D model inside an answer, finished or not.
export function modelIn(text){
 const m=text.match(/^[ \t]*```(3d|json)[^\n]*\n([\s\S]*?)(^[ \t]*```|(?![\s\S]))/im);
 return m&&(m[1].toLowerCase()==="3d"||/"parts"[\s\S]*"shape"/.test(m[2]))?{text:m[2],closed:!!m[3]}:null;
}
