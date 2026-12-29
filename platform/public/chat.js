import {voice} from "/voice.js";
import {nano} from "/nano.js";
import {save,format,tracker,catalog} from "/replies.js";
import {github} from "/github.js";
import {connected,initProfile,meters,identities,$,api,el,setText,copy} from "/shared.js";
let user=null,status={auth:false,models:[]},chatId=null,busy=false,lastCalc="";
const prompt=$("prompt"),model=$("model"),thinking=$("thinking"),notice=$("notice");
const warn=text=>notice.textContent=text;
const requested=new URLSearchParams(location.search).get("model");if([...model.options].some(x=>x.value===requested))model.value=requested;
function auth(){if(call.active)call.stop();if(user){api("/api/logout","POST",{}).then(()=>location.reload());return}$("auth-dialog").showModal()}
function newChat(){if(busy)return;if(call.active)call.stop();chatId=null;$("messages").replaceChildren();$("welcome").hidden=false;warn("");prompt.value="";prompt.focus();$("rail").classList.remove("open")}
function close(id){$(id).close()}
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>close(b.dataset.close));
$("signin").onclick=auth;$("account-button").onclick=auth;$("new-chat").onclick=newChat;$("menu").onclick=()=>$("rail").classList.toggle("open");
$("plugins").onclick=()=>$("tool-dialog").showModal();
$("attach").onclick=()=>$("file").click();$("plugin-attach").onclick=()=>{close("tool-dialog");$("file").click()};
$("file").onchange=async()=>{const f=$("file").files[0];if(!f)return;if(f.size>50000){warn("Text attachments must be under 50 KB.");return}
 const text=await f.text(),combined=prompt.value+"\n\nFile: "+f.name+"\n"+text;if(combined.length>16000){warn("Attachment exceeds the message limit.");return}prompt.value=combined;prompt.focus();$("file").value=""};
document.querySelectorAll(".suggestion").forEach(b=>b.onclick=()=>{prompt.value=b.dataset.prompt+" ";prompt.focus()});
const local=()=>model.value==="nano-local";
const call=voice({$,setText,warn,ready:()=>!busy&&(local()||!!user||!!auth()),send:text=>{if(busy||prompt.value.trim()){call.stop("Your draft was kept. Start voice chat again when ready.");return}prompt.value=text;$("composer").requestSubmit()}});
function menu(open){
 $("choices").hidden=!open;$("pick").setAttribute("aria-expanded",String(open));
 if(open)$("choices").querySelector('[aria-pressed="true"]')?.focus();
}
$("pick").onclick=()=>menu($("choices").hidden);
document.addEventListener("click",e=>{if(!e.target.closest(".model-selector"))menu(false)});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("choices").hidden){menu(false);$("pick").focus()}});
const descriptions=["Local text tools & shortcuts","Cloud chat & coding","Longer problems & reasoning"];
for(const [i,option] of [...model.options].entries()){
 const b=el("button");b.type="button";b.dataset.value=option.value;
 b.append(el("strong",option.text),el("small",descriptions[i]));
 b.onclick=()=>{if(busy)return;if(call.active)call.stop();model.value=option.value;updateMode();menu(false);prompt.focus()};
 $("choices").append(b);
}
const starters=[...document.querySelectorAll(".suggestion")].map(b=>[b,b.dataset.prompt,b.querySelector("strong").textContent]);
const examples=[["Sort a list","sort: mango, lime, apple"],["Format JSON",'format json: {"hello":"world"}'],["Count words","count words: "],["Remove duplicates","deduplicate: red, blue, red"]];
function updateMode(){
 setText("selection",model.selectedOptions[0].text);
 setText("privacy",local()?"Local shortcuts · Text stays in this tab until you share it":"Cloud chat · Verify important answers");
 prompt.placeholder=local()?"Try “sort: mango, lime, apple” or type help":"Ask Veyra anything…";
 for(const b of $("choices").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.value===model.value));
 starters.forEach(([b,p,t],i)=>{b.dataset.prompt=local()?examples[i][1]:p;b.querySelector("strong").textContent=local()?examples[i][0]:t});
 const plus=model.value==="veyra-kestrel-plus";thinking.disabled=!plus;if(!plus)thinking.setAttribute("aria-pressed","false")}
thinking.onclick=()=>thinking.setAttribute("aria-pressed",String(thinking.getAttribute("aria-pressed")!=="true"));model.onchange=updateMode;updateMode();
function listen(){if(call.active)call.stop();const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){warn("Voice input is not supported by this browser.");return}
 const r=new Recognition();r.lang=$("language").value;r.onresult=e=>{prompt.value+=(prompt.value?" ":"")+e.results[0][0].transcript;warn("");prompt.focus()};r.onerror=e=>warn("Voice input unavailable: "+e.error);r.onend=()=>{$("mic").classList.remove("listening")};try{r.start();$("mic").classList.add("listening");warn("Listening through your browser's speech service…")}catch{warn("Could not start microphone.")}}
$("mic").onclick=listen;$("plugin-voice").onclick=()=>{close("tool-dialog");listen()};
$("calc").onsubmit=e=>{e.preventDefault();const a=Number($("left").value),b=Number($("right").value),op=$("op").value,result=op==="+"?a+b:op==="−"?a-b:op==="×"?a*b:a/b;lastCalc=Number.isFinite(result)?a+" "+op+" "+b+" = "+result:"";setText("calc-result",lastCalc||"Undefined result");$("calc-use").hidden=!lastCalc};
$("calc-use").onclick=()=>{prompt.value+=(prompt.value?"\n":"")+lastCalc;close("tool-dialog");prompt.focus()};
function showMessage(role,content){$("welcome").hidden=true;const item=el("div",undefined,"message "+role);if(role==="assistant"){const img=el("img",undefined,"message-logo");img.src="/logo.png";img.alt="Veyra";item.append(img)}
 item.dataset.md="## "+(role==="assistant"?"Veyra":"You")+"\n\n"+content;
 const bubble=el("div",content,"bubble");if(role==="assistant"){format(bubble,content);const tools=el("div",undefined,"bubble-tools"),c=el("button","Copy","tiny"),s=el("button","Read aloud","tiny");c.onclick=()=>copy(content,c);s.onclick=()=>{if(call.active)call.stop();if(!("speechSynthesis"in window)){warn("Voice playback not supported.");return}speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(content);u.lang=$("language").value;speechSynthesis.speak(u)};const d=el("button","Save .txt","tiny");d.onclick=()=>save("veyra.txt",content);const mail=el("button","Gmail draft","tiny");mail.onclick=()=>{$("browse").click();document.querySelector('[data-tool="gmail-form"]').click();$("mail-body").value=content;};tools.append(c,s,d,mail);bubble.append(tools)}
 if(role==="user"){
  const edit=el("button","Edit & resend","tiny");edit.onclick=()=>{if(busy)return;prompt.value=content;prompt.focus();prompt.select();warn("Edit the message and press Send to append a new turn.")};bubble.append(edit)
 }
 item.append(bubble);$("messages").append(item);$("chat-scroll").scrollTop=$("chat-scroll").scrollHeight;return item}
async function history(){if(!user)return;const {chats}=await api("/api/chats");$("history").replaceChildren();if(!chats.length)$("history").append(el("p","No conversations yet.","small muted"));
 const pinned=chat=>localStorage.getItem("pin:"+user.id+":"+chat.id)==="yes";
 chats.sort((a,b)=>Number(pinned(b))-Number(pinned(a)));
 for(const chat of chats){const row=el("div",undefined,"history-row"),b=el("button",chat.title),d=el("button","×","delete");d.setAttribute("aria-label","Delete "+chat.title);b.onclick=async()=>{if(busy)return;if(call.active)call.stop();try{const data=await api("/api/chats/"+chat.id);chatId=chat.id;model.value=data.chat.model;updateMode();$("messages").replaceChildren();data.messages.forEach(x=>showMessage(x.role,x.content));$("rail").classList.remove("open")}catch(e){warn(e.message)}};
 d.onclick=async()=>{if(busy||!confirm("Delete this conversation?"))return;try{await api("/api/chats/"+chat.id,"DELETE");if(chatId===chat.id)newChat();await history()}catch(e){warn(e.message)}};const pin=el("button",pinned(chat)?"★":"☆","tiny");pin.title=pinned(chat)?"Unpin":"Pin";pin.onclick=()=>{localStorage.setItem("pin:"+user.id+":"+chat.id,pinned(chat)?"no":"yes");history()};row.append(b,pin,d);$("history").append(row)}}
$("composer").onsubmit=async e=>{e.preventDefault();const message=prompt.value.trim();if(!message||busy)return;
 if(local()){
  warn("");prompt.value="";showMessage("user",message);
  const {reply,tool,retry}=nano(message),item=showMessage("assistant",reply);
  const panel=item.querySelector(".bubble");
  panel.prepend(el("small","Nano Local · On device","activity"));
  if(tool||retry){
   const button=el("button",retry?"Use Kestrel for this prompt":"Open tool","tiny");
   button.onclick=()=>{if(busy)return;
    if(call.active)call.stop();
    if(retry){if(prompt.value.trim())return warn("Clear your draft first.");model.value="veyra-kestrel";updateMode();prompt.value=message;prompt.focus()}
    else{$("browse").click();document.querySelector('[data-tool="'+tool+'"]').click()}
   };panel.append(button);
  }
  call.speak(reply);return
 }
 if(!user){auth();return}if(!status.models.find(x=>x.id===model.value)?.available){if(call.active)call.stop();warn("This model is not yet connected to inference.");return}
 busy=true;$("pick").disabled=true;warn("");const btn=$("composer").querySelector(".send");btn.disabled=true;model.disabled=true;prompt.value="";const pending=showMessage("user",message);const waiting=showMessage("assistant","");delete waiting.dataset.md;const finish=tracker(waiting,model.selectedOptions[0].text,thinking.getAttribute("aria-pressed")==="true");try{const r=await api("/api/chat","POST",{chat_id:chatId,model:model.value,message,mode:thinking.getAttribute("aria-pressed")==="true"?"thinking":"fast"});chatId=r.chat_id;const reply=showMessage("assistant",r.message.content);finish(reply,r.usage);if(r.finish_reason==="length"){const more=el("button","Continue answer","launch");more.onclick=()=>{if(!busy&&!prompt.value.trim()){prompt.value="Continue exactly where you stopped, without repeating the previous text.";$("composer").requestSubmit()}};reply.querySelector(".bubble").append(more)}call.speak(r.message.content);history().catch(()=>warn("Could not refresh history."))}catch(e){if(call.active)call.stop();finish();pending.remove();prompt.value=message+prompt.value;if(!$("messages").children.length)$("welcome").hidden=false;warn(e.message)}finally{meters().catch(()=>{});busy=false;$("pick").disabled=false;btn.disabled=false;model.disabled=false}}
prompt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("composer").requestSubmit()}});
let typing;
prompt.addEventListener("input",()=>{$("composer").classList.add("typing");clearTimeout(typing);typing=setTimeout(()=>$("composer").classList.remove("typing"),550)});
catalog();
$("tool-dialog").addEventListener("show",()=>{if(call.active)call.stop()});
$("tool-dialog").addEventListener("beforetoggle",e=>{if(e.newState==="open"&&call.active)call.stop()});
try{[status,{user}]=await Promise.all([api("/api/capabilities"),api("/api/me")]);identities(status);const profile=await initProfile(user,status);if(profile?.model&&!requested&&!busy&&!chatId&&!prompt.value){model.value=profile.model;updateMode()}const online=status.models.some(x=>x.available);$("status-dot").classList.toggle("online",online);setText("status-text",online?"Connected":"Preview · inference offline");if(user){setText("account-name",user.name);setText("account-sub",user.github_login);setText("signin","Sign out");setText("account-button","Profile");$("account-button").onclick=()=>$("profile-toggle").click();await history()}}catch(e){warn("Unable to connect to Qevora.");setText("status-text","Service unavailable")}
function dock(){
 const target=$("welcome").hidden?$("dock"):$("start-composer");
 if($("composer-wrap").parentElement!==target)target.append($("composer-wrap"));
}
new MutationObserver(dock).observe($("welcome"),{attributes:true,attributeFilter:["hidden"]});dock();
$("repo-type").onchange=()=>{
 const file=$("repo-type").value==="file";$("repo-path").hidden=!file;$("repo-path").required=file;
};
$("repo-form").onsubmit=async e=>{
 e.preventDefault();

 setText("tool-error","Loading repository…");
 try{
 const input={repo:$("repo").value.trim().replace(/^https:\/\/github\.com\//i,""),type:$("repo-type").value,path:$("repo-path").value};const {content}=connected("github")?await api("/api/plugins/github","POST",input):await github(input);
 if(prompt.value.length+content.length>11500)throw Error("Shorten the current message before adding this repository.");
 if(local())warn("Choose Kestrel to analyze this reference in the cloud, or add a local text command.");
 prompt.value+="\n[GitHub reference]\n"+content;
 setText("tool-error","");close("tool-dialog");prompt.focus()
 }catch(e){setText("tool-error",e.message)}
};
$("gmail-form").onsubmit=e=>{
 e.preventDefault();
 if($("mail-body").value.length>4000){setText("tool-error","Use a draft under 4,000 characters.");return}
 const q=new URLSearchParams({view:"cm",fs:"1",to:$("recipient").value,su:$("subject").value,body:$("mail-body").value});
 window.open("https://mail.google.com/mail/?"+q,"_blank","noopener,noreferrer")
};
document.querySelector(".chat-main").addEventListener("click",e=>{if(!e.target.closest("#menu"))$("rail").classList.remove("open")});

const findChat=$("find-chat");
function filterChats(){
 const query=findChat.value.trim().toLowerCase();
 const rows=[...$("history").querySelectorAll(".history-row")];
 for(const row of rows)row.hidden=!row.firstChild.textContent.toLowerCase().includes(query);
 $("no-results").hidden=!query||!rows.length||rows.some(row=>!row.hidden);
}
findChat.oninput=filterChats;
new MutationObserver(filterChats).observe($("history"),{childList:true});
document.addEventListener("keydown",event=>{
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]")){
  event.preventDefault();if($("rail").getBoundingClientRect().left<0)$("menu").click();findChat.focus();findChat.select()
 }
});

const shelf=el("button","Prompts · Ctrl J","launch");shelf.type="button";shelf.onclick=()=>document.getElementById("commands").showModal();$("new-chat").after(shelf);
const incoming=sessionStorage.getItem("tool-draft");if(incoming){sessionStorage.removeItem("tool-draft");prompt.value=incoming;prompt.focus()}
