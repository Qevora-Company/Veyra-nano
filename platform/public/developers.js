import {offerModels,modelName,locked,initProfile,meters,identities,$,api,el,setText,statusLabel,copy,settings,stream} from "/shared.js";
import * as library from "/library.js";
import {format,save} from "/markdown.js";
import {mark} from "/mark.js";
let user=null,status={auth:false,models:[]},usageRows=[],lastAnswer="";
const example='from openai import OpenAI\n\nclient = OpenAI(\n    base_url="'+location.origin+'/v1",\n    api_key="YOUR_QEVORA_KEY"\n)\n\nresponse = client.chat.completions.create(\n    model="veyra-kestrel-plus",\n    messages=[{"role": "user", "content": "Design a REST API."}]\n)\nprint(response.choices[0].message.content)';
const notice=text=>setText("dev-notice",text);
function auth(){if(user){api("/api/logout","POST",{}).then(()=>location.reload());return}$("dev-auth").showModal()}
$("dev-login").onclick=auth;
const legacy={overview:"",models:"/models",playground:"/playground",nano:"/models",dashboard:"/keys",plans:"/plans",api:"/docs"};
if(location.pathname==="/developers"&&Object.hasOwn(legacy,location.hash.slice(1)))location.replace("/developers"+legacy[location.hash.slice(1)]);
if($("hero-code")){$("hero-code").querySelector("code").textContent=example;$("copy-code").onclick=()=>copy(example,$("copy-code"))}
document.querySelectorAll(".try-model").forEach(b=>b.onclick=()=>location.href="/chat?model="+encodeURIComponent(b.dataset.model));
function renderUsage(usage){
 usageRows=usage;
 for(const id of ["total-requests","request-count"])setText(id,usage.reduce((a,b)=>a+b.requests,0));
 for(const id of ["total-tokens","token-count"])setText(id,usage.reduce((a,b)=>a+b.tokens,0));
 if(!$("usage-list"))return;
 const list=$("usage-list");list.replaceChildren();if(!usage.length)list.textContent="No successful requests yet.";
 for(const row of usage){const line=el("div",undefined,"usage-row");line.append(el("span",row.day),el("strong",row.model),el("span",row.requests+" requests"),el("span",row.tokens+" tokens"));list.append(line)}
 const chart=$("usage-chart");chart.hidden=!usage.length;chart.replaceChildren(el("h3","Requests by day"));
 const daily=new Map();for(const r of usage)daily.set(r.day,(daily.get(r.day)||0)+r.requests);
 const max=Math.max(1,...daily.values());for(const [day,count] of [...daily].sort().reverse().slice(0,14)){const bar=el("progress");bar.max=max;bar.value=count;bar.setAttribute("aria-label",day+": "+count+" requests");const r=el("div",undefined,"usage-bar");r.append(el("span",day),bar,el("b",String(count)));chart.append(r)}
 $("export-usage").disabled=!usage.length;
}
if($("export-usage"))$("export-usage").onclick=()=>save("qevora-usage.csv","day,model,requests,tokens\n"+usageRows.map(r=>[r.day,r.model,r.requests,r.tokens].join(",")).join("\n"));
async function refresh(){
 if(!user)return;
 if($("keys-list")){
  const {keys}=await api("/api/keys"),list=$("keys-list");list.replaceChildren();if(!keys.length)list.textContent="No API keys yet.";
  for(const key of keys){const row=el("div",undefined,"key-row"),info=el("div",key.name),sub=el("small",key.prefix+"••••••"),btn=el("button","Revoke","tiny");info.append(sub);btn.onclick=async()=>{if(!confirm("Revoke this API key?"))return;try{await api("/api/keys/"+key.id,"DELETE");await refresh()}catch(e){notice(e.message)}};row.append(info,btn);list.append(row)}
 }
 if($("total-requests")||$("usage-list"))renderUsage((await api("/api/usage")).usage);
}
if($("key-form"))$("key-form").onsubmit=async e=>{e.preventDefault();if(!user){auth();return}try{const result=await api("/api/keys","POST",{name:$("key-name").value});const box=$("key-secret");box.hidden=false;box.replaceChildren(el("p","Save this key now. It won't be shown again."),el("code",result.key));const b=el("button","Copy key","tiny");b.onclick=()=>copy(result.key,b);box.append(b);$("key-name").value="";await refresh()}catch(e){notice(e.message)}};
function reportStatus(){
 const target=$("service-list");if(!target)return;
 target.replaceChildren();
 for(const [name,ok,detail] of [["Account database",status.auth,"Configuration"],["Google OAuth",status.google,"Configuration"],["GitHub OAuth",status.githubOAuth,"Configuration"],["Email sign-in",status.email,"Configuration"],...status.models.map(m=>[m.name,m.available,m.provider||"No inference origin"])]){
  const row=el("article",undefined,"panel service-row"),info=el("div"),chip=el("span",ok?"Configured":"Unavailable",ok?"status-chip online":"status-chip");info.append(el("strong",name),el("p",detail));row.append(info,chip);target.append(row)
 }
 setText("service-note","Checked "+new Date().toLocaleTimeString()+". Configuration status, not a paid inference health probe.");
}
async function getStatus(){
 status=await api("/api/capabilities");identities(status);
 const modelOk=status.models.some(m=>m.available);for(const list of document.querySelectorAll("[data-facts]")){const c=status.models.find(m=>m.id===list.dataset.facts)?.capabilities;list.replaceChildren(...(c?[c.streaming&&"Streaming in chat",c.thinking&&"Thinking mode",c.maxOutputTokens.toLocaleString()+" output tokens max",c.contextCharacters.toLocaleString()+" characters of context"].filter(Boolean).map(t=>el("li",t)):[]))}
 health();setText("dev-status",modelOk?"API online":"Developer preview · inference not connected");$("dev-dot")?.classList.toggle("online",modelOk);
 statusLabel($("normal-status"),status.models.find(m=>m.id==="veyra-kestrel")?.available);statusLabel($("plus-status"),status.models.find(m=>m.id==="veyra-kestrel-plus")?.available);statusLabel($("work-status"),status.models.find(m=>m.id==="veyra-kestrel-plus-work")?.available);
 if($("play-model")){offerModels($("play-model"),status,user);if($("play-model").selectedOptions[0]?.disabled){const available=[...$("play-model").options].find(x=>!x.disabled);if(available)$("play-model").value=available.value}playMode()}
 reportStatus();
 $("model-strip")?.replaceChildren(...status.models.map(m=>{const a=el("a",undefined,m.available?"online":"");a.href="/developers/models";a.append(mark(),el("strong",modelName(m)),el("span",!m.available?"Not connected":m.plans?"Plus and Team":"Available"));return a}));
}
$("menu").onclick=e=>{e.stopPropagation();$("console-menu").classList.toggle("open")};
document.addEventListener("click",e=>{if(!e.target.closest("#console-menu"))$("console-menu").classList.remove("open")});
async function health(){
 if(!$("health"))return;
 try{const h=await api("/api/health");$("health").textContent=h.database.ok?"Responding · "+h.database.ms+" ms":"Not responding";$("health").classList.toggle("online",h.database.ok)}
 catch{$("health").textContent="Check failed";$("health").classList.remove("online")}
}
function playMode(){if(!$("play-model"))return;const allow=$("play-model").value!=="veyra-kestrel";$("play-mode").options[1].disabled=!allow;if(!allow)$("play-mode").value="fast"}
if($("play-model"))$("play-model").onchange=playMode;
if($("refresh-status"))$("refresh-status").onclick=()=>getStatus().catch(e=>setText("service-note",e.message));
let playing=null;
if($("play"))$("play").onsubmit=async e=>{
 e.preventDefault();if(playing){playing.abort();return}if(!user){auth();return}
 const b=$("play-run");b.textContent="Stop";playing=new AbortController();
 setText("response-status","Waiting for inference…");$("response").replaceChildren();$("copy-response").hidden=true;
 const start=performance.now();let answer="",done=null,failure=null,frame=0;
 try{
  await stream("/api/playground",{model:$("play-model").value,mode:$("play-mode").value,max_tokens:Number($("play-max").value),messages:[{role:"user",content:$("play-text").value}]},event=>{
   if(event.delta){answer+=event.delta;setText("response-status","Receiving…");frame||=requestAnimationFrame(()=>{frame=0;format($("response"),answer,false)})}
   if(event.error)failure=event.error;
   if(event.done)done=event;
  },playing.signal);
 }catch(e){failure=e.name==="AbortError"?"Stopped":e.message}
 if(frame)cancelAnimationFrame(frame);
 if(answer){lastAnswer=answer;format($("response"),answer);$("copy-response").hidden=false}
 setText("response-status",failure||((Math.round((performance.now()-start)/100)/10)+"s · "+(done?.usage?.total_tokens??"Unknown")+" tokens · "+(done?.finish_reason||"interrupted")));
 playing=null;b.textContent="Run prompt";await planStatus().catch(()=>{})
};
if($("copy-response"))$("copy-response").onclick=()=>copy(lastAnswer,$("copy-response"));
async function planStatus(requested){
 if(!user)return;
 const result=await api("/api/plan",requested===undefined?"GET":"POST",requested===undefined?undefined:{requested});
 await meters(result);if($("limits-guest"))$("limits-guest").hidden=true;
 if($("credit-windows")){
  const host=$("credit-windows");host.replaceChildren();
  for(const [label,max,used,end] of [["5 hours",result.short,result.shortUsed,result.shortEnd],["Today",result.day,result.used,(Math.floor(Date.now()/86400000)+1)*86400],["This week",result.weekly,result.weekUsed,result.weekEnd]]){
   const card=el("article"),p=el("progress");p.max=max;p.value=used;card.append(el("span",label),el("b",String(Math.max(0,max-used))),el("span","of "+max+" requests left"),p,el("span",end?"Resets "+new Date(end*1000).toLocaleString():"Starts on first use"));host.append(card)
  }
  setText("credit-note",result.tier.toUpperCase()+" plan."+(result.remaining===null?"":" The shared preview has "+result.remaining+" requests left today."));
 }
 setText("plan-status",result.tier.toUpperCase()+" · "+result.used+" of "+result.day+" daily requests used"+(result.remaining===null?"":" · "+result.remaining+" left in the shared preview")+(result.requested?" · "+result.requested+" requested":""));
 if($("plan-meter")){$("plan-meter").hidden=false;const host=$("plan-meter");host.replaceChildren();for(const [label,used,max,end] of [["5 hours",result.shortUsed,result.short,result.shortEnd],["This week",result.weekUsed,result.weekly,result.weekEnd]]){const p=el("progress");p.max=max;p.value=used;host.append(el("strong",label+" · "+used+" of "+max),p,el("p",end?"Resets "+new Date(end*1000).toLocaleString():"Starts on first use"))}}
 for(const b of document.querySelectorAll("[data-plan]")){b.disabled=b.dataset.plan===result.tier;b.textContent=b.disabled?"Active":b.dataset.plan===result.requested?"Cancel request":"Request "+(b.dataset.plan==="team"?"Team":"Plus");b.onclick=()=>planStatus(result.requested===b.dataset.plan?null:b.dataset.plan).catch(e=>setText("plan-status",e.message))}
}
function drawAgents(){
 const host=$("agent-list");if(!host)return;host.replaceChildren();
 setText("agent-sync",library.syncError||(user?"Synced to your account.":"Saved in this browser. Sign in to sync and chat."));
 const agents=library.all().filter(x=>x.type==="agent");
 if(!agents.length){host.append(el("p","No agents yet.","list-empty"));return}
 for(const agent of agents){
  const card=el("article",undefined,"model-card"),meta=el("div",undefined,"model-meta"),chat=el("a","Start chat","launch"),remove=el("button","Remove","tiny");
  chat.href="/chat?agent="+agent.slug;remove.type="button";remove.onclick=()=>{if(confirm("Remove "+agent.name+"?"))library.remove(agent.slug)};
  meta.append(chat,remove);card.append(el("h3",agent.name),el("p",agent.instructions.slice(0,160)+(agent.instructions.length>160?"…":"")),el("p",modelName(status.models.find(m=>m.id===agent.model)||{name:"Kestrel"})+(agent.skills.length?" · "+agent.skills.map(s=>"@"+s).join(" "):"")),meta);host.append(card);
 }
}
function agentForm(open){
 const form=$("agent-form");form.hidden=!open;if(!open)return;form.reset();setText("agent-error","");
 const skills=library.all().filter(x=>x.type!=="agent"&&x.type!=="mcp"),box=$("agent-skills");
 box.replaceChildren(el("legend","Skills (up to 5)"));
 for(const skill of skills){const label=el("label"),input=el("input");input.type="checkbox";input.value=skill.slug;label.append(input," "+skill.name);box.append(label)}
 if(!skills.length){const a=el("a","Add skills in Veyra Chat");a.href="/skills";box.append(a)}
 $("agent-name").focus();
}
if($("new-agent")){
 $("new-agent").onclick=()=>agentForm(true);$("agent-cancel").onclick=()=>agentForm(false);
 $("agent-form").onsubmit=e=>{e.preventDefault();try{
  library.add({type:"agent",name:$("agent-name").value,model:$("agent-model").value,instructions:$("agent-instructions").value,skills:[...$("agent-skills").querySelectorAll("input:checked")].map(x=>x.value)});agentForm(false)
 }catch(e){setText("agent-error",e.message)}};
}
try{
 ({user}=await api("/api/me"));await getStatus();if($("agent-model"))offerModels($("agent-model"),status,user);
 for(const b of document.querySelectorAll(".try-model"))if(locked(status.models.find(m=>m.id===b.dataset.model),user)){b.firstChild.textContent="See plans ";b.onclick=()=>location.href="/developers/plans"}
 const p=await initProfile(user,status);
 if($("agent-list")){await library.init(user);library.onChange(drawAgents);drawAgents()}
 if(user){
  for(const n of document.querySelectorAll(".needs-user"))n.hidden=false;
  const hour=new Date().getHours();setText("greeting","Good "+(hour<12?"morning":hour<18?"afternoon":"evening")+", "+user.name);$("dev-login").hidden=true;setText("dev-account",user.name);
  setText("account-summary",user.name);setText("account-description","Your Veyra account · "+(user.github_login||"Personal account"));
  if($("account-details")){$("account-details").hidden=false;setText("manage-account","Edit profile");const target=$("account-connections");for(const provider of ["github","gmail"]){const c=p?.connections?.find(x=>x.provider===provider);target.append(el("p",(provider==="github"?"GitHub":"Gmail")+" · "+(c?c.identity:"Not connected")))}}
  await refresh();await planStatus().catch(e=>setText("plan-status",e.message));
 }else for(const b of document.querySelectorAll("[data-plan]"))b.onclick=auth;
}catch(e){setText("dev-status","Service unavailable");notice("Unable to connect to Qevora.");setText("service-note",e.message)}
if($("overview-login"))$("overview-login").onclick=auth;
if($("manage-account"))$("manage-account").onclick=()=>user?settings("personal"):auth();
if($("manage-connections"))$("manage-connections").onclick=()=>settings("links");
const links=[...document.querySelectorAll(".console-menu a")];const finder=$("find-page");
for(const link of links){const selected=link.pathname===location.pathname;link.classList.toggle("selected",selected);if(selected)link.setAttribute("aria-current","page")}
finder.oninput=()=>{for(const link of links)link.hidden=!link.textContent.toLowerCase().includes(finder.value.trim().toLowerCase());finder.setCustomValidity(links.every(link=>link.hidden)?"No matching page":"")};
finder.onkeydown=e=>{if(e.key==="Enter"){if(!finder.reportValidity())return;links.find(link=>!link.hidden)?.click()}else if(e.key!=="Escape")return;finder.value="";finder.oninput();finder.blur()};
document.addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]")){e.preventDefault();finder.focus();finder.select()}});
