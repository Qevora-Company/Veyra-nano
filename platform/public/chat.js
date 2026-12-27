import {github} from "./github.js";
import {$,api,el,setText,copy} from "./shared.js?v=2";
let user=null,status={auth:false,models:[]},chatId=null,busy=false,lastCalc="";
const prompt=$("prompt"),model=$("model"),thinking=$("thinking"),notice=$("notice");
const warn=text=>notice.textContent=text;
const requested=new URLSearchParams(location.search).get("model");if([...model.options].some(x=>x.value===requested))model.value=requested;
function auth(){if(user){api("/api/logout","POST",{}).then(()=>location.reload());return}$("auth-dialog").showModal()}
function newChat(){if(busy)return;chatId=null;$("messages").replaceChildren();$("welcome").hidden=false;warn("");prompt.value="";prompt.focus();$("rail").classList.remove("open")}
function close(id){$(id).close()}
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>close(b.dataset.close));
$("signin").onclick=auth;$("account-button").onclick=auth;$("new-chat").onclick=newChat;$("menu").onclick=()=>$("rail").classList.toggle("open");
$("plugins").onclick=()=>$("tool-dialog").showModal();
$("attach").onclick=()=>$("file").click();$("plugin-attach").onclick=()=>{close("tool-dialog");$("file").click()};
$("file").onchange=async()=>{const f=$("file").files[0];if(!f)return;if(f.size>50000){warn("Text attachments must be under 50 KB.");return}
 const text=await f.text(),combined=prompt.value+"\n\nFile: "+f.name+"\n"+text;if(combined.length>16000){warn("Attachment exceeds the message limit.");return}prompt.value=combined;prompt.focus();$("file").value=""};
document.querySelectorAll(".suggestion").forEach(b=>b.onclick=()=>{prompt.value=b.dataset.prompt+" ";prompt.focus()});
function updateMode(){const plus=model.value==="veyra-kestrel-plus";thinking.disabled=!plus;if(!plus)thinking.setAttribute("aria-pressed","false")}
thinking.onclick=()=>thinking.setAttribute("aria-pressed",String(thinking.getAttribute("aria-pressed")!=="true"));model.onchange=updateMode;updateMode();
function listen(){const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){warn("Voice input is not supported by this browser.");return}
 const r=new Recognition();r.lang=$("language").value;r.onresult=e=>{prompt.value+=(prompt.value?" ":"")+e.results[0][0].transcript;warn("");prompt.focus()};r.onerror=e=>warn("Voice input unavailable: "+e.error);r.onend=()=>{$("mic").classList.remove("listening")};try{r.start();$("mic").classList.add("listening");warn("Listening through your browser's speech service…")}catch{warn("Could not start microphone.")}}
$("mic").onclick=listen;$("plugin-voice").onclick=()=>{close("tool-dialog");listen()};
$("calc").onsubmit=e=>{e.preventDefault();const a=Number($("left").value),b=Number($("right").value),op=$("op").value,result=op==="+"?a+b:op==="−"?a-b:op==="×"?a*b:a/b;lastCalc=Number.isFinite(result)?a+" "+op+" "+b+" = "+result:"";setText("calc-result",lastCalc||"Undefined result");$("calc-use").hidden=!lastCalc};
$("calc-use").onclick=()=>{prompt.value+=(prompt.value?"\n":"")+lastCalc;close("tool-dialog");prompt.focus()};
function showMessage(role,content){$("welcome").hidden=true;const item=el("div",undefined,"message "+role);if(role==="assistant"){const img=el("img",undefined,"message-logo");img.src="/logo.png";img.alt="Veyra";item.append(img)}
 const bubble=el("div",content,"bubble");if(role==="assistant"){const tools=el("div",undefined,"bubble-tools"),c=el("button","Copy","tiny"),s=el("button","Read aloud","tiny");c.onclick=()=>copy(content,c);s.onclick=()=>{if(!("speechSynthesis"in window)){warn("Voice playback not supported.");return}speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(content);u.lang=$("language").value;speechSynthesis.speak(u)};tools.append(c,s);bubble.append(tools)}
 item.append(bubble);$("messages").append(item);$("chat-scroll").scrollTop=$("chat-scroll").scrollHeight;return item}
async function history(){if(!user)return;const {chats}=await api("/api/chats");$("history").replaceChildren();if(!chats.length)$("history").append(el("p","No conversations yet.","small muted"));
 for(const chat of chats){const row=el("div",undefined,"history-row"),b=el("button",chat.title),d=el("button","×","delete");d.setAttribute("aria-label","Delete "+chat.title);b.onclick=async()=>{if(busy)return;try{const data=await api("/api/chats/"+chat.id);chatId=chat.id;model.value=data.chat.model;updateMode();$("messages").replaceChildren();data.messages.forEach(x=>showMessage(x.role,x.content));$("rail").classList.remove("open")}catch(e){warn(e.message)}};
 d.onclick=async()=>{if(busy||!confirm("Delete this conversation?"))return;try{await api("/api/chats/"+chat.id,"DELETE");if(chatId===chat.id)newChat();await history()}catch(e){warn(e.message)}};row.append(b,d);$("history").append(row)}}
$("composer").onsubmit=async e=>{e.preventDefault();const message=prompt.value.trim();if(!message||busy)return;if(!user){auth();return}if(!status.models.find(x=>x.id===model.value)?.available){warn("This model is not yet connected to inference.");return}
 busy=true;warn("");const btn=$("composer").querySelector(".send");btn.disabled=true;model.disabled=true;prompt.value="";const pending=showMessage("user",message);const waiting=showMessage("assistant","Working…");try{const r=await api("/api/chat","POST",{chat_id:chatId,model:model.value,message,mode:thinking.getAttribute("aria-pressed")==="true"?"thinking":"fast"});chatId=r.chat_id;waiting.remove();showMessage("assistant",r.message.content);await history().catch(()=>warn("Could not refresh history."))}catch(e){waiting.remove();pending.remove();prompt.value=message;if(!$("messages").children.length)$("welcome").hidden=false;warn(e.message)}finally{busy=false;btn.disabled=false;model.disabled=false}}
prompt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("composer").requestSubmit()}});
try{[status,{user}]=await Promise.all([api("/api/status"),api("/api/me")]);const online=status.models.some(x=>x.available);$("status-dot").classList.toggle("online",online);setText("status-text",online?"Connected":"Preview · inference offline");if(user){setText("account-name",user.name);setText("account-sub",user.github_login);setText("signin","Sign out");setText("account-button","Logout");await history()}}catch(e){warn("Unable to connect to Qevora.");setText("status-text","Service unavailable")}
function dock(){
 const target=$("welcome").hidden?$("dock"):$("start-composer");
 if($("composer-wrap").parentElement!==target)target.append($("composer-wrap"));
}
new MutationObserver(dock).observe($("welcome"),{attributes:true,attributeFilter:["hidden"]});dock();
$("repo-form").onsubmit=async e=>{
 e.preventDefault();

 setText("tool-error","Loading repository…");
 try{
 const {content}=await github({repo:$("repo").value,type:$("repo-type").value});
 if(prompt.value.length+content.length>11500)throw Error("Shorten the current message before adding this repository.");
 prompt.value+="\n[GitHub reference]\n"+content;
 setText("tool-error","");close("tool-dialog");prompt.focus()
 }catch(e){setText("tool-error",e.message)}
};
$("gmail-form").onsubmit=e=>{
 e.preventDefault();
 if(prompt.value.length>4000){setText("tool-error","Use a draft under 4,000 characters.");return}
 const q=new URLSearchParams({view:"cm",fs:"1",to:$("recipient").value,su:$("subject").value,body:prompt.value});
 window.open("https://mail.google.com/mail/?"+q,"_blank","noopener,noreferrer")
};
document.querySelector(".chat-main").addEventListener("click",e=>{if(!e.target.closest("#menu"))$("rail").classList.remove("open")});
