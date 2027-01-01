// What the app around this page can do: the Qore part, sign-in and the window's colors.
// Windows, Mac and Linux give `veyraHost`; Android gives `veyraApp`. In a plain browser neither exists.
const desktop=window.veyraHost,phone=window.veyraApp;
const waiting=new Map(),heard=new Map();let n=0;
export const system=desktop?.system||(phone?"android":"browser");
function arrive(text){
 const m=typeof text==="string"?JSON.parse(text):text;
 if(m.event)return heard.get(m.event)?.(m.value);
 waiting.get(m.n)?.(m);waiting.delete(m.n);
}
if(phone)phone.onmessage=e=>arrive(e.data);
if(desktop)desktop.listen(arrive);
const post=m=>{if(desktop)desktop.send(m);else if(phone)phone.postMessage(JSON.stringify(m))};
export const on=(event,fn)=>heard.set(event,fn);
export const signin=()=>post({type:"signin"});
export const paint=theme=>post({type:"theme",value:theme});
export const opened=()=>post({type:"opened"});
/** Ask the Qore part. Gives null when it is missing or refuses, and the app goes on without it. */
export function core(op,more){
 if(!desktop&&!phone)return Promise.resolve(null);
 return new Promise(done=>{
  const id=++n,late=setTimeout(()=>{waiting.delete(id);done(null)},8000);
  waiting.set(id,m=>{clearTimeout(late);done(m.ok?m.value??true:null)});
  post({type:"core",line:JSON.stringify({n:id,op,...more})});
 });
}
