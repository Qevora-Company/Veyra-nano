import {connected,initProfile,meters,identities,$,api,el,setText,statusLabel,copy} from "/shared.js";
let user=null,status={auth:false,models:[]};
const example='from openai import OpenAI\n\nclient = OpenAI(\n    base_url="'+location.origin+'/v1",\n    api_key="YOUR_QEVORA_KEY"\n)\n\nresponse = client.chat.completions.create(\n    model="veyra-kestrel-plus",\n    messages=[{\n        "role": "user",\n        "content": "Design a REST API."\n    }]\n)\nprint(response.choices[0].message.content)';
$("hero-code").querySelector("code").textContent=example;
$("copy-code").onclick=()=>copy(example,$("copy-code"));
const notice=text=>setText("dev-notice",text);
function auth(){if(user){api("/api/logout","POST",{}).then(()=>location.reload());return}$("dev-auth").showModal()}
$("dev-login").onclick=auth;
document.querySelectorAll(".try-model").forEach(b=>b.onclick=()=>location.href="/chat?model="+encodeURIComponent(b.dataset.model));
async function refresh(){if(!user)return;
 const [{keys},{usage}]=await Promise.all([api("/api/keys"),api("/api/usage")]);const list=$("keys-list");list.replaceChildren();if(!keys.length)list.textContent="No API keys yet.";
 for(const key of keys){const row=el("div",undefined,"key-row"),info=el("div",key.name),sub=el("small",key.prefix+"••••••"),btn=el("button","Revoke","tiny");info.append(sub);btn.onclick=async()=>{if(!confirm("Revoke this API key?"))return;try{await api("/api/keys/"+key.id,"DELETE");await refresh()}catch(e){notice(e.message)}};row.append(info,btn);list.append(row)}
 setText("total-requests",usage.reduce((a,b)=>a+b.requests,0));setText("total-tokens",usage.reduce((a,b)=>a+b.tokens,0));setText("request-count",usage.reduce((a,b)=>a+b.requests,0));setText("token-count",usage.reduce((a,b)=>a+b.tokens,0));$("usage-list").replaceChildren();if(!usage.length)$("usage-list").textContent="No successful requests yet.";
 for(const row of usage){$("usage-list").append(el("div",row.day+" · "+row.model+" · "+row.requests+" requests","key-row"))}}
$("key-form").onsubmit=async e=>{e.preventDefault();if(!user){auth();return}try{const result=await api("/api/keys","POST",{name:$("key-name").value});const box=$("key-secret");box.hidden=false;box.replaceChildren(el("p","Save this key now. It won't be shown again."),el("code",result.key));const b=el("button","Copy key","tiny");b.onclick=()=>copy(result.key,b);box.append(b);$("key-name").value="";await refresh()}catch(e){notice(e.message)}};
try{[status,{user}]=await Promise.all([api("/api/capabilities"),api("/api/me")]);identities(status);await initProfile(user,status);const modelOk=status.models.some(m=>m.available);setText("providers",status.models.map(m=>m.name+" · "+(m.provider||"Offline")).join("  /  "));setText("dev-status",modelOk?"API online":"Developer preview · inference not connected");$("dev-dot").classList.toggle("online",modelOk);
 statusLabel($("normal-status"),status.models.find(m=>m.id==="veyra-kestrel")?.available);statusLabel($("plus-status"),status.models.find(m=>m.id==="veyra-kestrel-plus")?.available);
 if(user){const hour=new Date().getHours();setText("greeting","Good "+(hour<12?"morning":hour<18?"afternoon":"evening")+", "+user.name);setText("dev-login","Sign out");setText("dev-account",user.name);await refresh()}}catch{setText("dev-status","Service unavailable");notice("Unable to connect to Qevora.")}
$("play").onsubmit=async e=>{
 e.preventDefault();if(!user){auth();return}
 const b=$("play").querySelector("button");b.disabled=true;
 setText("response","Running…");
 try{const r=await api("/api/playground","POST",{model:$("play-model").value,messages:[{role:"user",content:$("play-text").value}]});setText("response",r.choices[0].message.content);await Promise.all([refresh(),planStatus()])}catch(e){setText("response",e.message)}finally{b.disabled=false}
};
async function planStatus(requested){
 const result=await api("/api/plan",requested===undefined?"GET":"POST",requested===undefined?undefined:{requested});
 await meters(result);$("limits-guest").hidden=true;
 setText("plan-status",result.tier.toUpperCase()+" · "+result.used+" of "+result.day+" daily requests used"+(result.remaining===null?"":" · "+result.remaining+" left in the shared preview")+(result.requested?" · "+result.requested+" requested":""));
 for(const b of document.querySelectorAll("[data-plan]")){
  b.disabled=b.dataset.plan===result.tier;
  b.textContent=b.disabled?"Active":b.dataset.plan===result.requested?"Cancel request":"Request "+(b.dataset.plan==="team"?"Team":"Plus");
  b.onclick=()=>planStatus(result.requested===b.dataset.plan?null:b.dataset.plan).catch(e=>setText("plan-status",e.message));
 }
}
if(user)await planStatus().catch(e=>setText("plan-status",e.message));
else for(const b of document.querySelectorAll("[data-plan]"))b.onclick=auth;

$("overview-login").onclick=auth;
const links=[...document.querySelectorAll(".console-menu a")];
const finder=$("find-page");
function highlight(){
 for(const link of links)link.classList.toggle("selected",link.hash===(location.hash||"#overview"));
}
highlight();window.addEventListener("hashchange",highlight);
finder.oninput=()=>{
 for(const link of links)link.hidden=!link.textContent.toLowerCase().includes(finder.value.trim().toLowerCase());
 finder.setCustomValidity(links.every(link=>link.hidden)?"No matching section":"");
};
finder.onkeydown=e=>{
 if(e.key==="Enter"){
  if(!finder.reportValidity())return;
  links.find(link=>!link.hidden)?.click();
 }else if(e.key!=="Escape")return;
 finder.value="";finder.oninput();finder.blur()
};
document.addEventListener("keydown",e=>{
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]")){
  e.preventDefault();finder.focus();finder.select()
 }
});
