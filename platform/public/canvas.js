// A side panel that shows a page while Veyra writes it, then runs the finished one. Both frames are sandboxed.
import {el} from "/shared.js";
let panel,frame,state,pending="",ready=false,dismissed=false,sent=0,timer=0;
function open(name){
 if(!panel){
  panel=el("aside",undefined,"canvas");panel.setAttribute("aria-label","Preview");
  const head=el("header"),title=el("div"),actions=el("div");
  title.append(el("strong"),state=el("span"));
  const button=(label,fn)=>{const b=el("button",label,"tiny");b.type="button";b.onclick=fn;return b};
  actions.append(button("Full screen",()=>frame?.requestFullscreen?.()),button("Close",()=>{dismissed=true;close()}));
  head.append(title,actions);panel.append(head);
 }
 panel.querySelector("strong").textContent=name;
 if(!panel.isConnected){document.body.append(panel);document.body.classList.add("canvas-open")}
}
function setFrame(node){frame?.remove();frame=node;frame.setAttribute("sandbox","allow-scripts");frame.title="Preview";panel.append(frame)}
const push=()=>{timer=0;sent=Date.now();if(ready&&frame?.contentWindow)frame.contentWindow.postMessage(pending,"*")};
addEventListener("message",e=>{if(e.data==="veyra-preview-ready"&&e.source===frame?.contentWindow){ready=true;push()}});
export const reset=()=>{dismissed=false};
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
export function close(){clearTimeout(timer);timer=0;frame?.remove();frame=null;panel?.remove();document.body.classList.remove("canvas-open")}
// Some answers close the fence on the same line as </html>.
export const tidy=text=>text.replace(/(<\/(?:html|svg)>)[ \t]*```/gi,"$1\n```");
// The page inside an answer, finished or not.
export function pageIn(text){
 const m=tidy(text).match(/^[ \t]*```(html|svg)([^\n]*)\n([\s\S]*?)(^[ \t]*```|(?![\s\S]))/im);
 return m&&{html:m[3],name:m[2].match(/[\w-]+\.[a-z0-9]+/i)?.[0]||"index."+m[1].toLowerCase(),closed:!!m[4]};
}
