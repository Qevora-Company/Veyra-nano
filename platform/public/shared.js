export const $=id=>document.getElementById(id);
export async function api(path,method="GET",data){
  const r=await fetch(path,{method,headers:data===undefined?{}:{"content-type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
  const value=await r.json();
  if(!r.ok)throw new Error(value.error?.message||"Request failed");
  return value;
}
export function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
export function setText(id,text){$(id).textContent=text}
export function statusLabel(node,available){node.textContent=available?"Available":"Not connected";node.classList.toggle("online",available)}
export async function copy(text,button){try{await navigator.clipboard.writeText(text);const label=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=label,1300)}catch{button.textContent="Copy unavailable"}}
$("theme").onclick=()=>{
 const root=document.documentElement;
 root.dataset.theme=root.dataset.theme==="dark"?"light":"dark";
 try{localStorage.setItem("qevora-theme",root.dataset.theme)}catch{}
};
const dialog=$("dev-auth")||$("auth-dialog");
let creating=true;
function switchTab(create){
 creating=create;
 $("create-tab").setAttribute("aria-pressed",String(create));
 $("login-tab").setAttribute("aria-pressed",String(!create));
 const f=$("access-field");f.value="";f.type=create?"text":"password";f.maxLength=create?50:100;
 f.autocomplete=create?"nickname":"current-password";f.placeholder=create?"Your name":"veyra_…";
 setText("access-label",create?"Display name":"Personal sign-in key");
 setText("access-submit",create?"Create account":"Sign in");
 $("account-hint").hidden=!create;setText("account-error","");f.focus()
}
$("create-tab").onclick=()=>switchTab(true);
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
  $(id).href+="?next="+encodeURIComponent(location.pathname);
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
