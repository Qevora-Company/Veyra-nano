// Small helpers. The parts in kit/ expect $, api, el and copy from this file.
export const $=id=>document.getElementById(id);
export function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=text;if(cls)n.className=cls;return n}
export const setText=(id,text)=>{const n=$(id);if(n)n.textContent=text};
/** The server could not be reached at all, as opposed to answering with an error. */
export class Offline extends Error{constructor(){super("You’re offline. Your saved chats still open.")}}
const reach=new Set();let online=true;
export const onReach=fn=>reach.add(fn);
function reached(on){if(on!==online){online=on;for(const fn of reach)fn(on)}}
async function call(path,options){
 let r;try{r=await fetch(path,options)}catch(e){if(e.name==="AbortError")throw e;reached(false);throw new Offline()}
 reached(true);return r;
}
export async function api(path,method="GET",data){
 const r=await call(path,{method,headers:data===undefined?{}:{"content-type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
 const value=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(Error(value.error?.message||"That didn’t work. Please try again."),{status:r.status});
 return value;
}
/** POST that reads the reply as it is written. */
export async function stream(path,payload,onEvent,signal){
 const r=await call(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,stream:true}),signal});
 if(!r.ok||!r.headers.get("content-type")?.includes("event-stream")){
  const data=await r.json().catch(()=>({}));throw Error(data.error?.message||"That didn’t work. Please try again.");
 }
 const reader=r.body.getReader(),decoder=new TextDecoder();let buffer="";
 for(;;){
  const {done,value}=await reader.read();if(done)break;
  buffer+=decoder.decode(value,{stream:true});
  const events=buffer.split("\n\n");buffer=events.pop();
  for(const event of events)if(event.startsWith("data: "))onEvent(JSON.parse(event.slice(6)));
 }
}
export async function copy(text,button){
 const label=button.textContent;
 try{await navigator.clipboard.writeText(text);button.textContent="Copied"}catch{button.textContent="Couldn’t copy"}
 setTimeout(()=>button.textContent=label,1300);
}
let fading;
export function toast(text){const n=$("toast");n.textContent=text;n.classList.add("on");clearTimeout(fading);fading=setTimeout(()=>n.classList.remove("on"),Math.max(3200,text.length*60))}
