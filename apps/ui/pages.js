// Projects, skills and the small forms.
import {$,el,api,toast} from "./shared.js";
import {icon} from "./icons.js";
import {mark} from "./kit/mark.js";
import {save} from "./kit/markdown.js";
import * as library from "./kit/library.js";
import {STARTERS,CREATOR,readSkill} from "./kit/starters.js";
import * as store from "./store.js";
import {app,button,iconButton,newChat,openChat,go,needUser,loadChats,drawHistory} from "./app.js";
const field=(text,input,tall=true)=>{const l=el("label",text,"field"+(tall?" tall":""));l.append(input);return l};
export function form(title,parts,submit,label="Save",extra=[]){
 const d=el("dialog",undefined,"panel"),f=el("form"),head=el("header"),error=el("p",undefined,"error"),row=el("div",undefined,"buttons"),ok=el("button",label,"pill main");
 head.append(el("h2",title),iconButton("close","Close",()=>d.close()));row.append(ok,...extra.map(([t,fn,cls])=>button(t,()=>run(fn),cls||"pill line")));f.append(...parts,error,row);d.append(head,f);document.body.append(d);
 const run=async fn=>{ok.disabled=true;try{if(await fn()!==false)d.close()}catch(e){error.textContent=e.message}finally{ok.disabled=false}};
 f.onsubmit=e=>{e.preventDefault();run(submit)};d.addEventListener("close",()=>d.remove(),{once:true});d.addEventListener("click",e=>{if(e.target===d)d.close()});d.showModal();return d;
}
const sure=(title,text,label,fn)=>form(title,[el("p",text)],fn,label);
function input(value="",max=60,props={}){const i=el("input");i.value=value;i.maxLength=max;return Object.assign(i,props)}
function area(value="",max=2000,rows=6,placeholder=""){const t=el("textarea");t.value=value;t.maxLength=max;t.rows=rows;t.placeholder=placeholder;return t}
function empty(title,text){const n=el("div",undefined,"empty");n.append(mark(),el("h3",title),el("p",text));return n}
function top(box,title,text,...buttons){const s=el("div",undefined,"sheaf"),h=el("header");h.append(el("h2",title),...buttons);s.append(h,el("p",text));box.replaceChildren(s);return s}

export function chatOptions(chat){
 const title=input(chat.title,80,{required:true}),place=el("select");place.add(new Option("No project",""));for(const p of app.projects)place.add(new Option(p.name,p.id));place.value=chat.project_id||"";
 const patch=async data=>{await api("/api/chats/"+chat.id,"PATCH",data);await loadChats()};
 form("Chat",[field("Name",title),field("Project",place)],()=>patch({title:title.value.trim(),project_id:place.value||null}),"Save",[
  [chat.pinned?"Unpin":"Pin to the top",()=>patch({pinned:!chat.pinned})],
  ["Save as a file",async()=>{const d=await store.read(chat.id)||await api("/api/chats/"+chat.id);save(chat.title.replace(/[^\p{L}\p{N} _-]+/gu,"").trim().slice(0,60)+".md","# "+chat.title+"\n\n"+d.messages.map(m=>"## "+(m.role==="user"?"You":"Veyra")+"\n\n"+m.content).join("\n\n"))}],
  ["Delete",()=>{sure("Delete this chat?",chat.title+" will be gone from your account and this device. This can’t be undone.","Delete",async()=>{await api("/api/chats/"+chat.id,"DELETE");await store.drop(chat.id);if(app.chat===chat.id)await newChat();await loadChats()})},"pill line danger"]]);
}
export function projects(box){
 const edit=p=>{const name=input(p?.name,60,{required:true}),text=area(p?.instructions,2000,6,"What Veyra should know in every chat of this project.");form(p?"Edit project":"New project",[field("Name",name),field("Instructions (you can leave this empty)",text)],async()=>{await api("/api/projects"+(p?"/"+p.id:""),p?"PATCH":"POST",{name:name.value.trim(),instructions:text.value.trim()});app.projects=(await api("/api/projects")).projects;projects(box)},p?"Save":"Create")};
 const s=top(box,"Projects","Keep chats about one thing together, with instructions they all share.",button("New project",()=>{if(needUser())edit()},"pill main"));
 if(!app.projects.length){s.append(empty("No projects yet","Make one for school, work or something you are building."));return}
 const cards=el("div",undefined,"cards");s.append(cards);
 for(const p of app.projects){
  const c=el("article",undefined,"card"),mine=app.chats.filter(x=>x.project_id===p.id),row=el("div",undefined,"buttons");
  c.append(el("h3",p.name),el("small",mine.length+(mine.length===1?" chat":" chats")),el("p",p.instructions||"No instructions."));for(const x of mine.slice(0,4))c.append(button(x.title,()=>openChat(x.id),"link"));
  row.append(button("New chat",()=>newChat(p)),button("Edit",()=>edit(p),"tiny"),button("Delete",()=>sure("Delete "+p.name+"?","Its chats are kept.","Delete",async()=>{await api("/api/projects/"+p.id,"DELETE");app.projects=app.projects.filter(x=>x!==p);for(const x of mine)x.project_id=null;projects(box)}),"tiny"));c.append(row);cards.append(c);
 }
}
let shelf=null;library.onChange(()=>{if(shelf?.isConnected&&!$("page").hidden&&shelf.querySelector(".cards"))skills($("page"))});
export function skills(box){
 const use=async slug=>{await newChat();$("prompt").value="@"+slug+" ";$("prompt").dispatchEvent(new Event("input",{bubbles:true}));$("prompt").focus()};
 const edit=r=>{
  const name=input(r?.name,48,{required:true}),about=input(r?.description||"",200,{placeholder:"Use when I ask for a code review"}),text=area(r?.instructions,10000,10,"Describe exactly how Veyra should work."),file=el("input");file.type="file";file.accept=".md,.txt";
  file.onchange=async()=>{const f=file.files[0];if(!f)return;const s=readSkill(await f.text());name.value=s.name||f.name.replace(/\.\w+$/,"").slice(0,48);about.value=s.description;text.value=s.instructions};
  form(r?"Edit skill":"New skill",[field("Name",name),field("When to use it",about),field("Instructions",text),...(r?[]:[field("Or open a SKILL.md file",file)])],()=>{const v={name:name.value,type:"skill",description:about.value,instructions:text.value};r?library.update(r.slug,v):library.add(v)});
 };
 const plugin=()=>{
  const type=el("select"),url=input("",500,{type:"url",placeholder:"https://learn.microsoft.com/api/mcp"}),name=input("",48,{required:true}),where=field("Server address",url);for(const [id,label] of Object.entries(library.TOOL_NAMES))type.add(new Option(label,id));type.add(new Option("MCP server","mcp"));
  const sync=()=>{where.hidden=type.value!=="mcp";if(type.value!=="mcp")name.value=library.TOOL_NAMES[type.value]};type.onchange=sync;sync();
  form("Add a plugin",[field("What it uses",type),field("Name",name),where],()=>{library.add(type.value==="mcp"?{name:name.value,type:"mcp",url:url.value}:{name:name.value,type:"tool",tool:type.value})},"Add");
 };
 const make=()=>{if(!needUser())return;const text=area("",2000,4,"Review Rust code for safety and speed");text.required=true;form("Let Veyra write a skill",[field("What should it do?",text)],async()=>{const t=text.value.trim();if(!t)return false;setTimeout(async()=>{await newChat();$("prompt").value=CREATOR+t;$("composer").requestSubmit()},50)},"Write it")};
 const s=shelf=top(box,"Skills","A skill teaches Veyra how you like something done. Type @ in a chat to use one.",button("New skill",()=>edit(),"pill main"),button("Let Veyra write one",make),button("Add a plugin",plugin));
 const all=library.all().filter(x=>x.type!=="agent"),cards=el("div",undefined,"cards");s.append(cards);if(library.syncError)s.append(el("p",library.syncError));
 for(const r of all){
  const c=el("article",undefined,"card"),row=el("div",undefined,"buttons");c.append(el("h3",r.name),el("small","@"+r.slug+" · "+(r.type==="skill"?"Skill":r.type==="tool"?"Searches "+library.TOOL_NAMES[r.tool]:"MCP server")),el("p",r.type==="skill"?r.description||r.instructions:r.type==="mcp"?r.url:"Adds live results to your message."));
  row.append(button("Use",()=>use(r.slug)));if(r.type==="skill")row.append(button("Edit",()=>edit(r),"tiny"),button("Save file",()=>save("SKILL.md","---\nname: "+r.slug+"\ndescription: "+(r.description||r.name)+"\n---\n\n"+r.instructions+"\n"),"tiny"));
  row.append(button("Remove",()=>{library.remove(r.slug);toast(r.name+" removed")},"tiny"));c.append(row);cards.append(c);
 }
 for(const r of STARTERS.filter(x=>!all.some(y=>y.slug===x.slug))){const c=el("article",undefined,"card"),row=el("div",undefined,"buttons");c.append(el("h3",r.name),el("small","Ready-made"),el("p",r.description));row.append(button("Add",()=>{try{library.add({...r,type:"skill"})}catch(e){toast(e.message)}}));c.append(row);cards.append(c)}
}
