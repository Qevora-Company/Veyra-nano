import {api} from "../shared.js";
// Skills, plugins and agents. Signed-out users keep them in this browser;
// signed-in users also sync them to their account.
export const TOOL_NAMES={wikipedia:"Wikipedia",weather:"Weather",stack:"Stack Overflow",python:"Python packages",npm:"npm",dictionary:"Dictionary",news:"Tech news"};
let key="veyra-plugins:guest",items=[],account=false,listeners=[];
export let syncError="";
export const all=()=>items;
export const find=slug=>items.find(x=>x.slug===slug);
export const onChange=fn=>listeners.push(fn);
export function record(value){
 const name=String(value.name||"").trim(),type=String(value.type||""),slug=String(value.slug||name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")).trim();
 if(!name||name.length>48||!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)||!["skill","tool","mcp","agent"].includes(type))throw Error("Choose a name and a valid handle.");
 const out={name,slug,type};
 const max=type==="skill"?10000:4000;
 if(type==="skill"||type==="agent"){const text=String(value.instructions||"").trim();if(!text||text.length>max)throw Error("Instructions must contain 1–"+max+" characters.");out.instructions=text}
 if(type==="skill"&&value.description)out.description=String(value.description).trim().slice(0,200);
 if(type==="tool"){if(!Object.hasOwn(TOOL_NAMES,value.tool))throw Error("Choose one of the supported public tools.");out.tool=value.tool}
 if(type==="mcp"){let u;try{u=new URL(value.url)}catch{throw Error("Enter an HTTPS endpoint.")}if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash)throw Error("Use HTTPS without credentials, query parameters or fragments.");if(u.href.length>500)throw Error("Endpoint URL too long.");out.url=u.href}
 if(type==="agent"){out.model=String(value.model||"veyra-kestrel");out.skills=Array.isArray(value.skills)?value.skills.slice(0,5):[]}
 return out;
}
async function commit(next){
 items=next;localStorage.setItem(key,JSON.stringify(items));listeners.forEach(f=>f());
 if(account){try{await api("/api/library","PUT",{items});syncError=""}catch(e){syncError="Saved on this device only: "+e.message;listeners.forEach(f=>f())}}
}
export function add(value){
 const item=record(value);
 if(items.some(x=>x.slug===item.slug))throw Error("That @handle already exists.");
 if(items.length>=50)throw Error("Maximum 50 saved items.");
 commit([...items,item]);return item;
}
export function update(slug,value){
 const item=record({...value,slug});
 commit(items.map(x=>x.slug===slug?item:x));return item;
}
export const remove=slug=>commit(items.filter(x=>x.slug!==slug));
const read=k=>{try{return JSON.parse(localStorage.getItem(k)||"[]").map(record)}catch{return []}};
export async function init(user){
 key="veyra-plugins:"+(user?.id||"guest");items=read(key);account=false;
 if(user){
  try{
   const remote=(await api("/api/library")).items;account=true;
   // Items saved on this browser before syncing existed are uploaded once.
   const extra=items.filter(x=>!remote.some(r=>r.slug===x.slug));
   const marker=key+":synced";
   if(extra.length&&!localStorage.getItem(marker))await commit([...remote,...extra].slice(0,50));
   else{items=remote;localStorage.setItem(key,JSON.stringify(items))}
   localStorage.setItem(marker,"1");
  }catch(e){syncError="Sync unavailable: "+e.message}
 }
 listeners.forEach(f=>f());
}
