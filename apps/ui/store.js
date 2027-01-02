// The chats kept on this device. The Qore part stores and searches them.
import {api} from "./shared.js";
import {core} from "./host.js";
let ready=false,known=new Map(),turn=0;
export const info={engine:null,count:()=>known.size};
export const working=()=>ready;
export async function open(user){
 ready=false;turn++;known=new Map();
 const hello=await core("hello");info.engine=hello?.engine||null;
 if(!hello||!user||await core("open",{id:user.id})===null)return false;
 ready=true;for(const c of await core("list")||[])known.set(c.id,c);
 return true;
}
export const list=()=>[...known.values()].map(c=>({...c,updated:Number(c.updated)||0})).sort((a,b)=>b.updated-a.updated);
export const read=id=>ready?core("chat",{id}):Promise.resolve(null);
export const search=query=>ready&&query.trim()?core("search",{query,limit:12}).then(r=>r||[]):Promise.resolve([]);
export async function keep(data){
 if(!ready)return;
 const {id,title,updated}=data.chat,chat={id,title,updated:String(updated)};
 // Code and long scene files are left out of the searchable words, but stay in the saved chat.
 const text=data.messages.map(m=>m.content.replace(/```(?:3d|video|json)[\s\S]*?```/g," ").replace(/\s+/g," ")).join("  ");
 if(await core("save",{...chat,text,chat:JSON.stringify(data)})!==null)known.set(id,chat);
}
export async function drop(id){if(ready){known.delete(id);await core("drop",{id})}}
export async function wipe(){if(ready){await core("wipe");known.clear()}}
/** Brings this device up to date with the account, a chat at a time so it never slows the app down. */
export async function sync(chats){
 if(!ready)return;
 const mine=++turn,ids=new Set(chats.map(c=>c.id));
 // The account lists its newest 100. Older saved chats stay; ones missing from a shorter list were deleted.
 if(chats.length<100)for(const id of [...known.keys()])if(!ids.has(id))await drop(id);
 for(const c of chats){
  if(known.get(c.id)?.updated===String(c.updated)&&known.get(c.id).title===c.title)continue;
  await new Promise(r=>setTimeout(r,120));if(mine!==turn||!ready)return;
  try{await keep(await api("/api/chats/"+encodeURIComponent(c.id)))}catch(e){if(e.name!=="Error"||e.status>=429)return}
 }
}
