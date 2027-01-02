import {$,el,api,toast,setText} from "./shared.js";
import * as store from "./store.js";
import {core,system} from "./host.js";
import {app,button,fuel,look,replay,signOut,needUser,choose} from "./app.js";
const root=document.documentElement;
const get=k=>localStorage.getItem(k),put=(k,v)=>localStorage.setItem(k,v);
function part(title,...nodes){const s=el("section",undefined,"set");s.append(el("h3",title),...nodes);return s}
function field(text,node){const f=el("div",undefined,"field");f.append(el("span",text),node);return f}
function choice(options,value,pick,cls=""){
 const box=el("div",undefined,"choice "+cls);for(const [id,label,color] of options){const b=button(color?undefined:label,()=>{for(const x of box.children)x.setAttribute("aria-pressed",String(x===b));pick(id)},"");if(color){const i=el("i");i.style.setProperty("--dot",color);b.append(i);b.title=label;b.setAttribute("aria-label",label)}b.setAttribute("aria-pressed",String(id===value));box.append(b)}return box;
}
function meter(label,used,max,end){const m=el("div",undefined,"meter"),t=el("div"),bar=el("i"),f=el("i");t.append(el("strong",label),el("span",Math.max(0,max-used)+" of "+max+" left"+(end?" · resets "+new Date(end*1000).toLocaleString([],{weekday:"short",hour:"numeric",minute:"2-digit"}):"")));bar.append(f);m.append(t,bar);requestAnimationFrame(()=>requestAnimationFrame(()=>f.style.width=Math.max(0,100-used/max*100)+"%"));return m}
async function you(box){
 const p=app.profile||await api("/api/profile").catch(()=>null);if(!p){box.append(el("p","Connect to the internet to change your profile."));return}
 const name=el("input"),language=el("select"),model=el("select");name.value=p.name;name.maxLength=50;language.add(new Option("English","en-US"));language.add(new Option("العربية","ar-EG"));language.value=p.language||"en-US";
 for(const m of app.models)model.add(new Option(m.name.replace(/^Veyra | · Cloud$/g,""),m.id));model.value=app.models.some(m=>m.id===p.model)?p.model:"veyra-kestrel";
 const keep=async()=>{try{app.profile=await api("/api/profile","POST",{name:name.value.trim(),language:language.value,model:model.value||"veyra-kestrel"});$("language").value=language.value;choose(model.value);setText("who",name.value.trim());app.user.name=name.value.trim();toast("Saved")}catch(e){toast(e.message)}};
 for(const i of [name,language,model])i.onchange=keep;box.append(field("Your name",name),field("Voice language",language),field("Model to start with",model));
}
async function plan(box){
 await fuel();const p=app.plan;if(!p){box.append(el("p","Connect to the internet to see your plan."));return}
 const title=p.tier[0].toUpperCase()+p.tier.slice(1);box.firstChild.textContent="Plan: "+title;
 if(p.admin){box.append(el("p","You are an admin, so there are no limits."));return}
 box.append(meter("Next 5 hours",p.shortUsed,p.short,p.shortEnd),meter("Today",p.used,p.day,(Math.floor(Date.now()/86400000)+1)*86400),meter("This week",p.weekUsed,p.weekly,p.weekEnd));
 const row=el("div",undefined,"buttons");for(const t of ["plus","team"])if(p.tier!==t&&p.tier!=="team"){const label=t==="plus"?"Plus":"Team";row.append(button(p.requested===t?"Cancel the "+label+" request":"Ask for "+label,async()=>{try{await api("/api/plan","POST",{requested:p.requested===t?null:t});open()}catch(e){toast(e.message)}}))}
 if(row.children.length)box.append(row,el("p","No payment is taken. A person looks at each request."));
}
export function open(what){
 if(what==="theme"){put("look",root.dataset.theme==="dark"?"light":"dark");look();return}
 const body=$("settings-body"),out=[];
 if(app.user){const a=part("You"),b=part("Plan");out.push(a,b);you(a);plan(b)}else out.push(part("You",el("p","Sign in to chat and to keep your chats on every device."),button("Sign in",()=>{$("settings").close();needUser()},"pill main")));
 out.push(part("Look",field("Theme",choice([["dark","Dark"],["light","Light"],["auto","Auto"]],get("look")||"dark",v=>{put("look",v);look()})),
  field("Color",choice([["red","Veyra red","#ff3b4e"],["ice","Ice","#4fb2f7"],["volt","Volt","#9bdd30"],["violet","Violet","#9a78ff"]],get("accent")||"red",v=>{put("accent",v);look()},"dots")),
  field("Motion",choice([["no","Full"],["yes","Less"]],get("calm")||"no",v=>{put("calm",v);root.classList.toggle("calm",v==="yes")})),field("Welcome animation",button("Play it",()=>{$("settings").close();replay()}))));
 const device=part("This device"),n=store.info.count();
 if(store.working())device.append(el("p",n+(n===1?" chat is":" chats are")+" saved here. They open without internet, and Search everything looks inside them. Signing out removes them."));
 else device.append(el("p",app.user?"Saving chats on this device isn’t available here. Your chats are safe in your account.":"After you sign in, your chats are saved here too, so they open without internet."));
 const note=el("p");core("hello").then(h=>{if(h)note.textContent="Saving and search run on Qore, in a small program on your "+(system==="android"?"phone":"computer")+"."});device.append(note);
 out.push(device);
 const about=part("About",el("p","Veyra "+(window.veyraHost?.version||window.veyraVersion||"")+" by Qevora. The same account and chats as the website."));if(app.user){const r=el("div",undefined,"buttons");r.append(button("Sign out",()=>signOut(),"pill line danger"));about.append(r)}out.push(about);
 body.replaceChildren(...out);if(!$("settings").open)$("settings").showModal();
}
