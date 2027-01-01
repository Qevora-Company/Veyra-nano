// Search everything: commands, chat titles, and the words inside every saved message.
import {$,el} from "./shared.js";
import {icon} from "./icons.js";
import * as store from "./store.js";
import {app,newChat,openChat,go,replay,rail,choose} from "./app.js";
import {open as settings} from "./settings.js";
const COMMANDS=[["pen","New chat",()=>newChat()],["folder","Projects",()=>go("projects")],["spark","Skills and plugins",()=>go("skills")],["gear","Settings",()=>settings()],["sun","Switch between light and dark",()=>settings("theme")],["play","Play the welcome animation",()=>replay()]];
let at=0,rows=[],turn=0;
const ago=t=>{const d=(Date.now()/1000-t)/86400;return d<1?"Today":d<2?"Yesterday":new Date(t*1000).toLocaleDateString([],{day:"numeric",month:"short"})};
/** Marks the searched words without ever treating text as markup. */
function marked(node,text,words){
 const safe=words.filter(Boolean).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));if(!safe.length){node.append(text);return node}
 text.split(new RegExp("("+safe.join("|")+")","gi")).forEach((t,i)=>node.append(i%2?el("mark",t):t));return node;
}
function row(name,title,text,run,words){const b=el("button"),s=el("span");b.type="button";b.setAttribute("role","option");s.append(marked(el("strong"),title,words));if(text)s.append(marked(el("small"),text,words));b.append(icon(name),s);b.onclick=()=>{$("palette").close();rail(false);run()};b.onpointermove=()=>pick(rows.indexOf(b));return b}
function pick(n){rows[at]?.setAttribute("aria-selected","false");at=(n+rows.length)%rows.length||0;rows[at]?.setAttribute("aria-selected","true")}
async function draw(){
 const mine=++turn,text=$("query").value.trim(),low=text.toLowerCase(),words=low.split(/\s+/),out=[];
 const commands=[...COMMANDS,...app.models.filter(m=>m.available).map(m=>["brain","Use "+m.name.replace(/^Veyra | · Cloud$/g,""),()=>choose(m.id)])].filter(([,t])=>text?words.every(w=>t.toLowerCase().includes(w)):!t.startsWith("Use "));
 const began=performance.now(),hits=await store.search(text);if(mine!==turn)return;
 const took=performance.now()-began,seen=new Set(hits.map(h=>h.id)),chats=app.chats.filter(c=>!seen.has(c.id)&&(!text||words.every(w=>c.title.toLowerCase().includes(w)))).slice(0,text?8:6);
 if(hits.length||chats.length){out.push(el("h3",text?"Chats":"Recent chats"));for(const h of hits)out.push(row("chat",h.title,h.snippet.trim()||ago(Number(h.updated)),()=>openChat(h.id,text),words));for(const c of chats)out.push(row("chat",c.title,ago(c.updated),()=>openChat(c.id),words))}
 if(commands.length){out.push(el("h3","Do"));for(const [i,t,run] of commands)out.push(row(i,t,"",run,text?words:[]))}
 if(text){out.push(el("h3","Ask"));out.push(row("spark","Ask Veyra: "+text,"",async()=>{await newChat();$("prompt").value=text;$("composer").requestSubmit()},[]))}
 $("found").replaceChildren(...out);rows=[...$("found").querySelectorAll("button")];pick(0);
 $("speed").textContent=text&&store.working()?store.info.count()+" chats searched by Qore in "+(took<1?"under 1":Math.round(took))+" ms":"";
}
export function open(){if($("palette").open)return;$("query").value="";$("palette").showModal();draw();$("query").focus()}
$("query").addEventListener("input",draw);
$("palette").addEventListener("keydown",e=>{const d={ArrowDown:1,ArrowUp:-1}[e.key];if(d){e.preventDefault();pick(at+d);rows[at]?.scrollIntoView({block:"nearest"})}else if(e.key==="Enter"&&!e.isComposing){e.preventDefault();rows[at]?.click()}});
