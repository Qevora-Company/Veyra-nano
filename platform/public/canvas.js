// A side panel that shows a page while Veyra writes it, then runs the finished one. Both frames are sandboxed.
import {el} from "/shared.js";
import {viewer,readModel,glb} from "/view3d.js";
import {player,readVideo} from "/video.js";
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
async function save(){
 if(!current)return;
 if(current.record){
  const made=current;download.disabled=true;state.textContent="Recording · plays once through, keep this open";
  try{const {blob,ext}=await made.record(),a=el("a");a.href=URL.createObjectURL(blob);a.download=made.name+"."+ext;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);state.textContent="Saved as "+ext.toUpperCase()}
  catch(e){state.textContent=e.message}
  download.disabled=false;return;
 }
 const a=el("a");a.href=current.href||URL.createObjectURL(new Blob([glb(current.model)],{type:"model/gltf-binary"}));a.download=current.name;a.click();
 if(!current.href)setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
function clear(){frame?.remove();frame=null;shown?.remove();shown=null;view=null;current=null;download.hidden=true;download.disabled=false}
function setFrame(node){clear();frame=node;frame.setAttribute("sandbox","allow-scripts");frame.title="Preview";panel.append(frame)}
const push=()=>{timer=0;sent=Date.now();if(ready&&frame?.contentWindow)frame.contentWindow.postMessage(pending,"*")};
addEventListener("message",e=>{if(e.data==="veyra-preview-ready"&&e.source===frame?.contentWindow){ready=true;push()}});
export const reset=()=>{dismissed=false;fresh()};
export function live(html,name){
 if(dismissed)return;
 open(name);state.textContent="Building · "+html.split("\n").length+" lines";panel.classList.add("building");pending=html;
 if(!frame?.dataset.live){ready=false;const f=el("iframe");f.dataset.live="1";f.src="/preview";setFrame(f)}
 else if(!timer)timer=setTimeout(push,Math.max(0,500-(Date.now()-sent)));
}
export function show(html,name){
 open(name);state.textContent="Live preview";panel.classList.remove("building");clearTimeout(timer);timer=0;
 const f=el("iframe"),form=el("form"),field=el("input");f.name="preview-"+crypto.randomUUID();
 form.method="post";form.action="/preview";form.target=f.name;form.hidden=true;field.type="hidden";field.name="html";field.value=html;form.append(field);
 setFrame(f);panel.append(form);form.submit();form.remove();
}
export function finish(html,name){if(dismissed||!panel?.isConnected)return;show(html,name)}
// A coloured 3D model, live while its parts arrive.
export function model(text,building){
 if(building&&dismissed)return;
 const data=readModel(text);
 open(data.name);panel.classList.toggle("building",building);state.textContent=(building?"Building · ":"Drag to turn · ")+data.parts.length+" parts";
 if(!view){
  clear();view=viewer();
  if(!view){state.textContent="This browser cannot draw 3D";return}
  shown=el("div",undefined,"stage");shown.append(view.canvas);panel.append(shown);
 }
 view.set(data.parts);current={model:data,name:data.name.replace(/[^\w-]+/g,"-")+".glb"};download.hidden=!data.parts.length;
}
// An animated video, ready to play and save once its scenes are written.
export function video(text,building){
 if(building&&dismissed)return;
 const data=readVideo(text);
 open(data.name);panel.classList.toggle("building",building);clear();
 if(building||!data.scenes.length){state.textContent=building?"Writing scenes · "+data.scenes.length:"This video could not be read";return}
 const film=player(data);shown=el("div",undefined,"stage");shown.append(film.root);panel.append(shown);
 state.textContent=data.scenes.length+" scenes · "+Math.round(data.seconds)+" seconds · no sound";
 current={record:film.record,name:data.name.replace(/[^\w-]+/g,"-")};download.hidden=false;
}
export function videoIn(text){
 const m=text.match(/^[ \t]*```(video|json)[^\n]*\n([\s\S]*?)(^[ \t]*```|(?![\s\S]))/im);
 return m&&(m[1].toLowerCase()==="video"||/"scenes"[\s\S]*"elements"/.test(m[2]))?{text:m[2],closed:!!m[3]}:null;
}
export function picture(src,title){
 open("Image");panel.classList.remove("building");state.textContent=title.slice(0,70);clear();
 const img=el("img");img.src=src;img.alt=title;shown=el("div",undefined,"stage");shown.append(img);panel.append(shown);
 current={href:src,name:"veyra-image.jpg"};download.hidden=false;
}
export const fresh=()=>{view=null;shown?.remove();shown=null};
export function close(){clearTimeout(timer);timer=0;if(panel)clear();panel?.remove();document.body.classList.remove("canvas-open")}
// Some answers close the fence on the same line as </html>.
export const tidy=text=>text.replace(/(<\/(?:html|svg)>)[ \t]*```/gi,"$1\n```");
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
