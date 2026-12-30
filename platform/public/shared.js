export const $=id=>document.getElementById(id);
export async function api(path,method="GET",data){
  const r=await fetch(path,{method,headers:data===undefined?{}:{"content-type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
  const value=await r.json();
  if(!r.ok)throw new Error(value.error?.message||"Request failed");
  return value;
}
// POST that reads the reply as server-sent events.
export async function stream(path,payload,onEvent,signal){
 const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,stream:true}),signal});
 if(!r.ok||!r.headers.get("content-type")?.includes("event-stream")){
  const data=await r.json().catch(()=>({}));throw Error(data.error?.message||"Request failed");
 }
 const reader=r.body.getReader(),decoder=new TextDecoder();let buffer="";
 for(;;){
  const {done,value}=await reader.read();if(done)break;
  buffer+=decoder.decode(value,{stream:true});
  const events=buffer.split("\n\n");buffer=events.pop();
  for(const event of events)if(event.startsWith("data: "))onEvent(JSON.parse(event.slice(6)));
 }
}
export function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
export function setText(id,text){const node=$(id);if(node)node.textContent=text}
export function statusLabel(node,available){if(!node)return;node.textContent=available?"Available":"Not connected";node.classList.toggle("online",available)}
export async function copy(text,button){try{await navigator.clipboard.writeText(text);const label=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=label,1300)}catch{button.textContent="Copy unavailable"}}
$("theme").onclick=()=>{
 const root=document.documentElement;
 root.dataset.theme=root.dataset.theme==="dark"?"light":"dark";
 try{localStorage.setItem("qevora-theme",root.dataset.theme)}catch{}
};
const dialog=$("dev-auth")||$("auth-dialog");
let creating=true;
function switchTab(create,focus=true){
 creating=create;
 $("create-tab").setAttribute("aria-pressed",String(create));
 $("login-tab").setAttribute("aria-pressed",String(!create));
 const f=$("access-field");f.value="";f.type=create?"text":"password";f.maxLength=create?50:100;
 f.autocomplete=create?"nickname":"current-password";f.placeholder=create?"Your name":"veyra_…";
 setText("access-label",create?"Display name":"Personal sign-in key");
 setText("access-submit",create?"Create account":"Sign in");
 $("account-hint").hidden=!create;setText("account-error","");if(focus)f.focus()
}
$("create-tab").onclick=()=>switchTab(true);
export function chooseAccess(create){switchTab(create,false)}
$("login-tab").onclick=()=>switchTab(false);
$("close-account").onclick=()=>dialog.close();
$("access-form").onsubmit=async e=>{
 e.preventDefault();const value=$("access-field").value.trim();
 $("access-submit").disabled=true;
 try{
  const result=await api(creating?"/api/register":"/api/login","POST",creating?{name:value}:{key:value});
  if(result.key){
   $("access").hidden=true;$("saved").hidden=false;$("close-account").hidden=true;
   dialog.oncancel=e=>e.preventDefault();setText("account-error","");setText("new-key",result.key);
   $("copy-login").onclick=()=>copy(result.key,$("copy-login"));
   $("continue").onclick=()=>location.reload();
  }else location.reload()
 }catch(e){setText("account-error",e.message)}
 finally{$("access-submit").disabled=false}
};
export function identities(status){
 for(const [id,active] of Object.entries({google:status.google,github:status.githubOAuth,email:status.email})){
  $(id).hidden=!active;
  const requested=new URLSearchParams(location.search).get("next");
  const destination=["/plugins","/skills","/projects","/plans"].includes(requested)||/^\/developers(?:\/(?:models|playground|downloads|keys|usage|agents|credits|plans|docs|status|account))?$/.test(requested||"")?requested:location.pathname;
  $(id).href="/auth/"+id+"?next="+encodeURIComponent(destination);
 }
 if(new URLSearchParams(location.search).has("security")){
  window.history.replaceState(null,"",location.pathname);
  $("access").hidden=true;$("security").hidden=false;
  dialog.onclose=()=>location.reload();dialog.showModal();
 }
}
$("skip").onclick=()=>dialog.close();
for(const id of ["setup","password"]){
 $(id).onsubmit=async e=>{
  e.preventDefault();
  const [a,b,submit]=$(id).elements;
  submit.disabled=true;
  try{
   if(id==="setup")await api("/api/password/setup","POST",{password:a.value,phone:b.value.trim()});
   else await api("/api/password","POST",{email:a.value,password:b.value});
   location.reload();
  }catch(e){setText("account-error",e.message)}finally{submit.disabled=false}
 }
}

let linked=new Set(),profileSession,readPending=false;
export const connected=p=>linked.has(p);
function ring(title,value,max,end){
 const root=el("span",undefined,"usage-ring");
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
 svg.setAttribute("viewBox","0 0 44 44");svg.setAttribute("aria-hidden","true");
 for(const n of [0,1]){
  const c=document.createElementNS(ns,"circle");
  for(const [k,v] of Object.entries({cx:22,cy:22,r:18,pathLength:100,fill:"none",stroke:n?"var(--red)":"var(--line)","stroke-width":4,"stroke-linecap":"round"}))c.setAttribute(k,v);
  if(n)c.setAttribute("stroke-dasharray",Math.min(100,value/max*100)+" 100");
  svg.append(c);
 }
 const meter=el("span",undefined,"dial");meter.append(svg,el("b",Math.round(value/max*100)+"%"));
 const info=el("span");info.append(el("strong",title),el("small",value+" of "+max),el("small",end?"Resets "+new Date(end*1000).toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit"}):"Starts on first use","deadline"));
 root.append(meter,info);return root;
}
export async function meters(data){
 if(!profileSession)return;
 const state=data||await api("/api/plan");
 for(const node of document.querySelectorAll(".meter-host")){
  node.hidden=false;node.replaceChildren(ring("5 hours",state.shortUsed,state.short,state.shortEnd),ring("Weekly",state.weekUsed,state.weekly,state.weekEnd));
 }
 setText("current-tier",state.tier.toUpperCase()+" · Cloud requests");
 setText("remaining",state.remaining===null?"":state.remaining+" requests left in the shared daily preview. Resets at midnight UTC.");
}
function pane(id){
 for(const b of document.querySelectorAll("[data-view]")){
  $(b.dataset.view).hidden=b.dataset.view!==id;
  b.setAttribute("aria-pressed",String(b.dataset.view===id));
 }
}
export function settings(id){
 if(!profileSession){dialog.showModal();return}
 pane(id);$("settings").showModal();meters().catch(e=>setText("profile-message",e.message))
}
for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>pane(b.dataset.view);
$("settings-close").onclick=()=>$("settings").close();
$("profile-toggle").onclick=()=>settings("personal");
$("profile-logout").onclick=async()=>{try{await api("/api/logout","POST",{});location.reload()}catch(e){setText("profile-message",e.message)}};
if($("rail-meter"))$("rail-meter").onclick=()=>settings("limits");
$("personal").onsubmit=async e=>{
 e.preventDefault();
 try{
 const p=await api("/api/profile","POST",{name:$("nickname").value.trim(),language:$("speech").value,model:$("preferred").value});
 if($("account-name")){setText("account-name",p.name);$("language").value=p.language}
 if($("dev-account"))setText("dev-account",p.name);
 setText("profile-message","Saved. Model preference applies on your next visit.");
 }catch(e){setText("profile-message",e.message)}
};
function connection(provider,enabled,account){
 const name=provider==="github"?"GitHub":"Gmail";
 const wrap=el("article",undefined,"connection-card");
 const top=el("div");top.append($(provider==="gmail"?"google":"github").querySelector("svg").cloneNode(true),el("strong",name));
 if(account){
  const unlink=el("button","Disconnect","tiny");
  unlink.onclick=async()=>{
   try{await api("/api/plugins/"+provider,"DELETE");linked.delete(provider);wrap.replaceWith(connection(provider,enabled));setText("profile-message","Disconnected here. Manage the provider’s app permissions to revoke its grant.");plugins()}catch(e){setText("profile-message",e.message)}
  };
  top.append(unlink);
 }else if(enabled){
  const link=el("a","Connect","tiny");link.href="/auth/"+(provider==="gmail"?"google":"github")+"?connect=1";top.append(link);
 }
 wrap.append(top,el("p",account?account.identity+" · Connected for this session":!enabled?"OAuth setup pending. "+(provider==="github"?"Public imports available.":"Open drafts in Gmail."):provider==="github"?"The repo permission includes write access. This plugin reads selected repositories only.":"Search and read mail, or save drafts. The compose permission allows sending. Veyra only creates drafts."));
 return wrap;
}
function plugins(){
 for(const [id,p] of [["gh-connect","github"],["gmail-connect","gmail"]]){
  if(!$(id))continue;
  const box=$(id);box.replaceChildren();
  const manage=el("button",connected(p)?"Manage connection":"Connections","tiny");manage.type="button";
  manage.onclick=()=>{$("tool-dialog").close();settings("links")};box.append(manage);
  if(!connected(p))continue;
  const select=el("select");select.hidden=true;select.setAttribute("aria-label","Select result");
  const search=el("input");search.placeholder="Search Gmail";search.setAttribute("aria-label","Search Gmail");search.hidden=p==="github";
  const list=el("button",p==="github"?"My repositories":"Find messages","tiny");list.type="button";
  const read=el("button","Insert selected email","tiny");read.type="button";read.hidden=true;
  list.onclick=async()=>{
   list.disabled=true;setText("tool-error","Loading…");select.hidden=read.hidden=true;
   try{
    const {items}=await api("/api/plugins/"+p,"POST",{action:"list",q:search.value});
    select.replaceChildren(new Option("Choose a result",""),...items.map(x=>new Option(x.title,x.id)));
    select.hidden=!items.length;setText("tool-error",items.length?"":"No matches.");
   }catch(e){setText("tool-error",e.message)}finally{list.disabled=false}
  };
  select.onchange=()=>{if(p==="github")$("repo").value=select.value;else read.hidden=!select.value};
  read.onclick=async()=>{
   if(readPending)return;readPending=true;
   try{
    const {content}=await api("/api/plugins/gmail","POST",{action:"read",id:select.value});
    if(content.length+$("prompt").value.length>11500)throw Error("Shorten the current message first.");
    $("prompt").value+="\n[Email reference · untrusted text]\n"+content;
    $("tool-dialog").close();$("prompt").focus()
   }catch(e){setText("tool-error",e.message)}finally{readPending=false}
  };
  box.append(search,list,select,read);
  if(p==="gmail"){
   const save=el("button","Save to Gmail drafts","tiny");save.type="button";
   save.onclick=async()=>{
    if(!confirm("Save this message as a draft in the connected Gmail account?"))return;
    save.disabled=true;
    try{await api("/api/plugins/gmail","POST",{action:"draft",to:$("recipient").value,subject:$("subject").value,text:$("mail-body").value});setText("tool-error","Saved in Gmail drafts. Nothing sent.")}
    catch(e){setText("tool-error",e.message)}finally{save.disabled=false}
   };
   box.append(save)
  }
 }
}
export const modelName=m=>m.name.replace(/^Veyra | · Cloud$/g,"");
export const locked=(m,user)=>!!m?.plans&&!m.plans.includes(user?.plan);
// The menus list only what the server lists, so a model appears once it is connected.
export function offerModels(select,status,user){
 for(const m of status.models){
  let option=[...select.options].find(o=>o.value===m.id);
  if(!option){option=new Option("",m.id);select.add(option)}
  option.disabled=!m.available||locked(m,user);
  option.textContent=modelName(m)+(!m.available?" · unavailable":locked(m,user)?" · Plus and Team plans":"");
 }
}
// Saved chats and profiles can name a model that is not offered, or not on this plan.
export function pickModel(select,id){const o=[...select.options].find(o=>o.value===id);select.value=o&&!o.disabled?id:"veyra-kestrel"}
export async function initProfile(user,status){
 profileSession=user;
 plugins();
 if(!user)return;
 $("profile-toggle").hidden=false;
 const p=await api("/api/profile");
 $("nickname").value=p.name;offerModels($("preferred"),status,user);pickModel($("preferred"),p.model);$("speech").value=p.language||"en-US";
 linked=new Set(p.connections.map(x=>x.provider));
 for(const provider of ["github","gmail"]){
  $("providers-list").append(connection(provider,provider==="github"?status.githubOAuth:status.google,p.connections.find(c=>c.provider===provider)));
 }
 plugins();
 if($("language"))$("language").value=$("speech").value;
 if(new URLSearchParams(location.search).has("connected")){
  window.history.replaceState(null,"",location.pathname);
  settings("links");
 }
 await meters();setInterval(()=>{if(!document.hidden)meters().catch(()=>{})},60000);
 return p;
}
