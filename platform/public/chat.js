import {initWorkspace,workspacePage,expandPluginMessage,offerPluginImport,hasPluginMention,mentioned} from "/workspace.js";
import {voice,bestVoice} from "/voice.js";
import * as sound from "/speech.js";
import {save,format,sourceCards,tasksIn} from "/markdown.js";
import * as canvas from "/canvas.js";
import {find} from "/library.js";
import {mark} from "/mark.js";
import {offerModels,pickModel,modelName,initProfile,meters,identities,$,api,el,setText,copy,stream} from "/shared.js";
let user=null,status={auth:false,models:[]},chatId=null,busy=false,resolving=false,controller=null;
let chats=[],projects=[],project=null,agent=null,attachments=[];
const params=new URLSearchParams(location.search);
const prompt=$("prompt"),model=$("model"),thinking=$("thinking"),notice=$("notice"),scroller=$("chat-scroll");
const warn=text=>notice.textContent=text;
const requested=params.get("model");if([...model.options].some(x=>x.value===requested))model.value=requested;
const closeRail=()=>$("rail").classList.remove("open");
function auth(){if(call.active)call.stop();if(!user&&prompt.value.trim())sessionStorage.setItem("tool-draft",prompt.value);if(user){api("/api/logout","POST",{}).then(()=>location.reload());return}$("auth-dialog").showModal()}
function button(label,fn,cls="tiny"){const b=el("button",label,cls);b.type="button";b.onclick=fn;return b}
function title(text){setText("chat-title",text||"Veyra")}
function context(){
 const text=agent?"Agent · "+agent.name:project?"Project · "+project.name:"";
 setText("context-chip",text);$("context-chip").hidden=!text;
}
function newChat(){if(workspacePage){location.assign("/chat");return}if(busy)return;canvas.close();if(call.active)call.stop();chatId=null;project=null;agent=null;context();title();$("messages").replaceChildren();$("welcome").hidden=false;warn("");prompt.value="";prompt.focus();closeRail();drawHistory()}
$("signin").onclick=auth;$("account-button").onclick=auth;$("new-chat").onclick=newChat;$("menu").onclick=()=>$("rail").classList.toggle("open");
$("plugins").onclick=$("browse").onclick=()=>location.assign("/plugins");

// Attachments stay as chips until the message is sent.
function drawAttachments(){
 const host=$("attachments");host.replaceChildren();host.hidden=!attachments.length;
 attachments.forEach((f,i)=>{const li=el("li");li.append(el("span",f.name),button("×",()=>{attachments.splice(i,1);drawAttachments()}));li.lastChild.setAttribute("aria-label","Remove "+f.name);host.append(li)});
}
async function attach(files){
 for(const f of files){
  if(f.size>50000){warn(f.name+" is over 50 KB.");continue}
  const text=await f.text();
  if(text.includes("\0")){warn(f.name+" is not a text file.");continue}
  if(attachments.length<5)attachments.push({name:f.name,text});
 }
 drawAttachments();prompt.focus();
}
$("attach").onclick=()=>$("file").click();
$("file").onchange=async()=>{warn("");await attach($("file").files);$("file").value=""};
$("composer").addEventListener("dragover",e=>e.preventDefault());
$("composer").addEventListener("drop",e=>{e.preventDefault();warn("");attach(e.dataTransfer.files)});
const withFiles=message=>message+attachments.map(f=>{const ext=f.name.split(".").pop().toLowerCase(),fence=f.text.includes("```")?"":"```";return "\n\nFile: "+f.name+"\n"+(fence?fence+ext+" "+f.name+"\n":"")+f.text+(fence?"\n"+fence:"")}).join("");

// The glow on a start card follows the pointer.
$("welcome").addEventListener("pointermove",e=>{const card=e.target.closest(".suggestion");if(!card)return;const box=card.getBoundingClientRect();card.style.setProperty("--mx",e.clientX-box.left+"px");card.style.setProperty("--my",e.clientY-box.top+"px")});
document.querySelectorAll(".suggestion").forEach(b=>b.onclick=()=>{
 const wanted=[...model.options].find(o=>o.value===b.dataset.model&&!o.disabled);if(wanted){model.value=wanted.value;updateMode()}
 prompt.value=b.dataset.prompt+" ";prompt.focus();prompt.dispatchEvent(new Event("input"));
});
// Files can be dropped anywhere on the chat, not only on the message box.
document.addEventListener("dragover",e=>{if(e.dataTransfer?.types.includes("Files")){e.preventDefault();$("composer").classList.add("dropping")}});
for(const type of ["drop","dragend"])document.addEventListener(type,()=>$("composer").classList.remove("dropping"));
document.addEventListener("dragleave",e=>{if(!e.relatedTarget)$("composer").classList.remove("dropping")});
document.addEventListener("drop",e=>{if(e.defaultPrevented||!e.dataTransfer?.files.length)return;e.preventDefault();warn("");attach(e.dataTransfer.files)});
const call=voice({$,setText,warn,sound,interrupt:()=>controller?.abort(),ready:()=>!busy&&(!!user||!!auth()),send:text=>{if(busy||prompt.value.trim()){call.stop("Your draft was kept. Start voice chat again when ready.");return}prompt.value=text;$("composer").requestSubmit()}});

// Model selector
const ABOUT={"veyra-kestrel":"Everyday conversation, code reviews and quick fixes.",
 "nova-loom":"Make images, 3D models, websites, code and text in one chat.",
 "veyra-kestrel-plus":"Longer problems, software design and reasoning. Experimental.",
 "veyra-kestrel-plus-work":"Give it a task and get finished files back: documents, tables, plans and code."};
const nameOf=id=>{const m=status.models.find(x=>x.id===id);return m?modelName(m):model.selectedOptions[0].text};
function menu(open){
 $("choices").hidden=!open;$("pick").setAttribute("aria-expanded",String(open));
 if(open)$("choices").querySelector('[aria-pressed="true"]')?.focus();
}
$("pick").onclick=()=>menu($("choices").hidden);
const tray=open=>{$("tools").hidden=!open;$("more").setAttribute("aria-expanded",String(open))};
$("more").onclick=()=>tray($("tools").hidden);
$("tools").addEventListener("click",e=>{if(e.target.closest("button"))tray(false)});
document.addEventListener("click",e=>{if(e.target.id==="choices"||!e.target.closest(".model-selector"))menu(false);if(!e.target.closest(".tool-menu"))tray(false)});
document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;if(!$("choices").hidden){menu(false);$("pick").focus()}if(!$("tools").hidden){tray(false);$("more").focus()}});
function drawModels(){
 for(const b of $("choices").querySelectorAll("button"))b.remove();
 const after=$("choices").querySelector("small");
 [...model.options].reverse().forEach(option=>{
  const info=status.models.find(x=>x.id===option.value),c=info?.capabilities;
  const b=el("button");b.type="button";b.dataset.value=option.value;
  const ready=info?.available;
  b.append(el("strong",info?modelName(info):option.text),el("span",ready?"Available":"Not connected",ready?"state online":"state"),el("small",ABOUT[option.value]||info?.description||""));
  const facts=c?[c.streaming&&"Streaming",c.thinking&&"Thinking mode","Up to "+c.maxOutputTokens.toLocaleString()+" output tokens"].filter(Boolean):[];
  if(facts.length)b.append(el("small",facts.join(" · ")));
  b.onclick=()=>{if(busy)return;if(call.active)call.stop();model.value=option.value;updateMode();menu(false);prompt.focus()};
  after.after(b);
 });
}
function updateMode(){
 setText("selection",nameOf(model.value));
 setText("privacy",user?"Veyra can make mistakes. Check important answers.":"Sign in to send a message.");
 for(const b of $("choices").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.value===model.value));
 }
// Thinking and Search stay the way they were left.
for(const b of [thinking,$("search")]){
 b.setAttribute("aria-pressed",String(localStorage.getItem("veyra-"+b.id)==="on"));
 b.onclick=()=>{const on=b.getAttribute("aria-pressed")!=="true";b.setAttribute("aria-pressed",String(on));localStorage.setItem("veyra-"+b.id,on?"on":"off")};
}
model.onchange=updateMode;drawModels();updateMode();

function listen(){if(call.active)call.stop();const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){warn("Voice input is not supported by this browser.");return}
 const r=new Recognition();r.lang=$("language").value;r.onresult=e=>{prompt.value+=(prompt.value?" ":"")+e.results[0][0].transcript;warn("");prompt.focus()};r.onerror=e=>warn("Voice input unavailable: "+e.error);r.onend=()=>{$("mic").classList.remove("listening")};try{r.start();$("mic").classList.add("listening");warn("Listening through your browser's speech service…")}catch{warn("Could not start microphone.")}}
$("mic").onclick=listen;

// Messages
const nearBottom=()=>scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<120;
const toBottom=()=>scroller.scrollTop=scroller.scrollHeight;
function readAloud(content){
 if(call.active)call.stop();if(!("speechSynthesis"in window)){warn("Voice playback not supported.");return}
 speechSynthesis.cancel();sound.hush();
 const text=content.replace(/```[\s\S]*?```/g," ").replace(/[*_#`|>]/g,""),language=$("language").value;
 const browser=()=>{const u=new SpeechSynthesisUtterance(text),v=bestVoice(language);if(v)u.voice=v;u.lang=v?.lang||language;speechSynthesis.speak(u)};
 // Veyra's voice for short replies; the browser's voice for long ones or when the daily voice allowance is used up.
 sound.unlock();if(text.length>600)return browser();
 (async()=>{for(const piece of sound.pieces(text))if(!await sound.say(piece)){browser();break}})();
}
function tools(bubble,content){
 const bar=el("div",undefined,"bubble-tools");
 bar.append(button("Start thread",()=>startThread(bubble.closest(".message"))),button("Copy",e=>copy(content,e.target)),button("Read aloud",()=>readAloud(content)),button("Download",()=>save("veyra-answer.md",content)));
 bar.append(button("Try again",()=>{
  // Asks the last question above this answer once more, as a new turn.
  let item=bubble.closest(".message");while(item&&!item.classList.contains("user"))item=item.previousElementSibling;
  if(!item||busy||prompt.value.trim())return;
  prompt.value=item.dataset.md.replace(/^## You\n\n/,"");$("composer").requestSubmit();
 }));
 offerPluginImport(bar,content);bubble.append(bar);
}
// A thread is a copy of the conversation up to one answer, to explore without changing the original.
async function startThread(item){
 if(busy||!chatId){warn("Wait for the reply to be saved, then start a thread.");return}
 try{
  const count=[...$("messages").children].indexOf(item)+1;
  const made=await api("/api/chats/"+chatId+"/thread","POST",{count});
  await loadHistory();await openChat(made.chat_id);warn("");prompt.focus();
 }catch(e){warn(e.message)}
}
// Tasks: Veyra plans first, then each step is sent on its own, one after another.
let job=null;
function drawJob(){
 let box=$("task-run");
 if(!job){box?.remove();return}
 if(!box){box=el("div",undefined,"task-run");box.id="task-run";$("composer").before(box)}
 const head=el("div"),list=el("ol");
 head.append(el("strong","Tasks · "+Math.min(job.at+1,job.items.length)+" of "+job.items.length),button("Stop",()=>{job=null;drawJob();controller?.abort()},"tiny"));
 job.items.forEach((item,i)=>list.append(el("li",item,i<job.at?"done":i===job.at?"now":"")));
 box.replaceChildren(head,list,el("small","Each task uses one message from your plan."));
}
function nextTask(){
 // Typing something or opening another chat ends the run.
 if(!job)return;
 if(job.chat!==chatId||prompt.value.trim()){job=null;drawJob();return}
 if(busy){setTimeout(nextTask,400);return}
 prompt.value="Task "+(job.at+1)+" of "+job.items.length+": "+job.items[job.at]+"\nDo only this task, completely.";$("composer").requestSubmit();
}
function afterReply(answer,failed){
 if(job){
  if(failed||job.chat!==chatId||++job.at>=job.items.length)job=null;
 }else if(!failed){
  const items=tasksIn(answer);if(items.length>1)job={items,at:0,chat:chatId};
 }
 drawJob();if(job)setTimeout(nextTask,600);
}
document.addEventListener("veyra-choose",e=>{if(busy||prompt.value.trim())return;prompt.value=e.detail;$("composer").requestSubmit()});
function showMessage(role,content){
 $("welcome").hidden=true;const item=el("div",undefined,"message "+role);
 if(role==="assistant"){const logo=el("span",undefined,"message-logo");logo.append(mark());item.append(logo)}
 item.dataset.md="## "+(role==="assistant"?"Veyra":"You")+"\n\n"+content;
 const bubble=el("div",role==="user"?content:undefined,"bubble");bubble.dir="auto";
 if(role==="assistant"){const body=el("div",undefined,"answer");format(body,content);bubble.append(body);if(content)tools(bubble,content)}
 else bubble.append(button("Edit & resend",()=>{if(busy)return;prompt.value=content;prompt.focus();prompt.select();warn("Edit the message and press Send to add a new turn.")}));
 item.append(bubble);$("messages").append(item);toBottom();return item;
}
// Expandable summary of what actually happened for one reply.
function activity(bubble,label,steps){
 const d=el("details",undefined,"activity-log"),list=el("ol");
 for(const step of steps)list.append(el("li",step));
 d.append(el("summary",label),list);bubble.prepend(d);
}
function setBusy(on){
 busy=on;$("pick").disabled=on;model.disabled=on;$("send").hidden=on;$("stop").hidden=!on;
}
$("stop").onclick=()=>controller?.abort();
async function cloud(message,shown,used,query){
 const search=$("search").getAttribute("aria-pressed")==="true";
 setBusy(true);warn("");
 const pending=showMessage("user",shown),waiting=showMessage("assistant",""),bubble=waiting.querySelector(".bubble"),body=waiting.querySelector(".answer");
 const spoken_=call.active;
 const label=nameOf(model.value),mode=!spoken_&&thinking.getAttribute("aria-pressed")==="true"?"thinking":"fast";
 const start=performance.now(),seconds=()=>((performance.now()-start)/1000).toFixed(1)+" s";
 // What Veyra is doing now and what it has done, from the reply's own events.
 const live=el("div",undefined,"work"),list=el("ol"),timer=el("span");timer.setAttribute("aria-hidden","true");live.append(list);bubble.prepend(live);
 const done=[];let current=null;
 const step=(key,text)=>{
  if(current?.key===key){current.label.textContent=text;return}
  if(current){current.li.className="done";done.push(current.label.textContent)}
  const li=el("li",undefined,"now"),label=el("span",text);li.append(el("i"),label,timer);list.append(li);current={key,li,label};
 };
 if(search)step("search","Searching the web");else if(mode==="thinking")step("think",label+" is thinking");else step("write",label+" is replying");
 const tick=setInterval(()=>timer.textContent=seconds(),200);
 let answer="",first=null,finished=null,frame=0,thought=null,sites=null;
 canvas.reset();
 const think=text=>{
  step("think",label+" is thinking");
  if(!thought){const d=el("details",undefined,"thinking-log");d.open=true;d.append(el("summary","Thinking…"),el("div"));body.before(d);thought=d}
  const box=thought.lastChild,stick=nearBottom();box.append(text);box.scrollTop=box.scrollHeight;if(stick)toBottom();
 };
 const thoughtDone=()=>{if(thought?.open){thought.open=false;thought.firstChild.textContent="Thought for "+seconds()}};
 const showSites=(items,ok,scope)=>{
  const noun=scope==="wikipedia"?"Wikipedia page":"site";
  step("search",ok?"Read "+items.length+" "+noun+(items.length===1?"":"s"):"Web search didn’t work this time");
  if(ok){sites=el("div",undefined,"web-log");sites.append(sourceCards(items));body.before(sites)}
  if(mode!=="thinking")step("write",label+" is replying");
 };
 const paint=()=>{
  frame=0;const stick=nearBottom();format(body,answer,false);if(stick)toBottom();
  const shape=canvas.modelIn(answer);
  if(shape){
   const count=shape.text.split('"shape"').length-1;
   step("build",(shape.closed?"Built":"Building")+" a 3D model · "+count+" parts");
   if(!shape.closed)canvas.model(shape.text,true);
  }
  const film=canvas.videoIn(answer);
  if(film&&!film.closed)step("build","Writing the video scenes");
  const page=canvas.pageIn(answer);
  if(!page)return;
  step("build",(page.closed?"Built ":"Building ")+page.name+" · "+page.html.split("\n").length+" lines");
  if(!page.closed)canvas.live(page.html,page.name);
 };
 controller=new AbortController();
 const steps=()=>[...used,"Sent to "+label+(mode==="thinking"?" in thinking mode":""),...done,current?.label.textContent,first?"First words after "+first:null,finished?.usage?.total_tokens?finished.usage.total_tokens.toLocaleString()+" tokens":null].filter(Boolean);
 let failure=null;
 try{
  await stream("/api/chat",{chat_id:chatId,project_id:chatId?undefined:project?.id,instructions:agent?.instructions,model:model.value,message,mode,search,query,voice:spoken_},event=>{
   if(event.chat_id&&!event.done)chatId=event.chat_id;
   if(event.sources)showSites(event.sources,event.searched,event.scope);
   if(event.thinking)think(event.thinking);
   if(event.status){step(event.status,event.status);if(!body.firstChild&&/Painting/.test(event.status)){const stick=nearBottom();body.append(el("div",undefined,"painting"));if(stick)toBottom()}}
   if(event.delta){thoughtDone();if(current?.key!=="build")step("write",label+" is writing");first??=seconds();answer+=event.delta;body.classList.add("streaming");frame||=requestAnimationFrame(paint)}
   if(event.error)failure=event.error;
   if(event.done)finished=event;
  },controller.signal);
  if(failure)throw Error(failure);
  if(!finished)throw Error("The reply was interrupted.");
 }catch(e){failure=e.name==="AbortError"?"stopped":e.message}
 clearInterval(tick);thoughtDone();if(frame)cancelAnimationFrame(frame);live.remove();sites?.remove();
 const page=canvas.pageIn(answer);
 if(page?.html.trim()&&!spoken_)canvas.finish(page.html,page.name);
 const shape=canvas.modelIn(answer);if(shape&&!spoken_)canvas.model(shape.text,false);body.classList.remove("streaming");controller=null;
 if(!answer){
  waiting.remove();pending.remove();if(failure==="stopped")chatId=$("messages").children.length?chatId:null;
  prompt.value=shown===message?shown:shown+prompt.value;if(!$("messages").children.length)$("welcome").hidden=false;
  if(call.active)call.stop();if(failure!=="stopped")warn(failure);
 }else{
  attachments=[];drawAttachments();
  const spoken=answer;answer+=finished?.appendix||"";
  const stick=nearBottom();bubble.stick=stick;
  format(body,answer);waiting.dataset.md="## Veyra\n\n"+answer;tools(bubble,answer);
  activity(bubble,label+(failure?" · "+(failure==="stopped"?"Stopped":"Interrupted"):" · Replied in "+seconds()),steps());
  if(failure||["length","stopped","interrupted"].includes(finished?.finish_reason))bubble.append(button("Continue answer",e=>{if(!busy&&!prompt.value.trim()){e.target.remove();prompt.value="Continue exactly where you stopped, without repeating the previous text.";$("composer").requestSubmit()}},"launch"));
  if(failure&&failure!=="stopped")warn(failure);
  if(!failure)call.speak(spoken);else if(call.active)call.stop();
 }
 if(bubble.stick)toBottom();
 setBusy(false);meters().catch(()=>{});
 afterReply(answer,Boolean(failure)||!answer||spoken_);
 // A stopped reply is saved by the server a moment after the connection closes.
 setTimeout(()=>loadHistory().catch(()=>warn("Could not refresh history.")),failure?900:0);
}
$("composer").onsubmit=async e=>{e.preventDefault();let message=prompt.value.trim();if((!message&&!attachments.length)||busy||resolving)return;
 const typed=message;message=message||"Please look at the attached file.";
 const used=[];
 const names=[...(agent?.skills||[]).filter(s=>find(s)),...mentioned(message)];
 if(hasPluginMention(message)||agent?.skills?.length){
  if(!user){auth();return}
  resolving=true;
  try{
   const extra=(agent?.skills||[]).filter(s=>find(s)&&!mentioned(message).includes(s)).map(s=>"@"+s+" ").join("");
   message=await expandPluginMessage(extra+message,user);if(prompt.value.trim()!==typed)return;
   for(const name of new Set(names))used.push("Used @"+name);
  }catch(e){warn(e.message);return}finally{resolving=false}
 }
 if(!user){auth();return}if(!status.models.find(x=>x.id===model.value)?.available){if(call.active)call.stop();warn("This model is not yet connected to inference.");return}
 if(attachments.length){
  message=withFiles(message);
  if(message.length>60000){warn("The message and attachments are over 60,000 characters. Remove a file or shorten it.");return}
  used.push("Read "+attachments.map(f=>f.name).join(", "));
 }
 if(message.length>60000){warn("The message is too long.");return}
 prompt.value="";await cloud(message,typed||message,used,typed);
};
prompt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("composer").requestSubmit()}});

// History
async function openChat(id){
 if(workspacePage){location.assign("/chat?conversation="+encodeURIComponent(id));return}
 if(busy)return;if(call.active)call.stop();canvas.close();
 try{
  const data=await api("/api/chats/"+encodeURIComponent(id));chatId=data.chat.id;agent=null;
  project=projects.find(p=>p.id===chats.find(c=>c.id===chatId)?.project_id)||null;context();title(data.chat.title);
  pickModel(model,data.chat.model);updateMode();$("messages").replaceChildren();data.messages.forEach(x=>showMessage(x.role,x.content));$("welcome").hidden=!!data.messages.length;closeRail();drawHistory();
 }catch(e){warn(e.message)}
}
const patch=(id,data)=>api("/api/chats/"+id,"PATCH",data).then(loadHistory);
function chatMenu(chat){
 const dialog=el("dialog"),name=el("input"),place=el("select"),note=el("p"),form=el("form"),head=el("div",undefined,"dialog-head");
 name.value=chat.title;name.maxLength=80;name.required=true;
 place.add(new Option("No project",""));for(const p of projects)place.add(new Option(p.name,p.id));place.value=chat.project_id||"";
 const field=(text,input)=>{const l=el("label",text);l.append(input);return l};
 head.append(el("h2","Conversation"),button("Close",()=>dialog.close()));
 const run=async fn=>{try{await fn();dialog.close()}catch(e){note.textContent=e.message}};
 form.onsubmit=e=>{e.preventDefault();run(async()=>{await patch(chat.id,{title:name.value.trim(),project_id:place.value||null});if(chat.id===chatId){title(name.value.trim());project=projects.find(p=>p.id===place.value)||null;context()}})};
 const submit=el("button","Save","primary");
 form.append(field("Title",name),field("Project",place),submit,
  button(chat.pinned?"Unpin":"Pin to top",()=>run(()=>patch(chat.id,{pinned:!chat.pinned})),"secondary-btn"),
  button("Delete conversation",()=>{if(!confirm("Delete this conversation?"))return;run(async()=>{await api("/api/chats/"+chat.id,"DELETE");if(chatId===chat.id)newChat();await loadHistory()})},"secondary-btn danger"),note);
 dialog.append(head,form);document.body.append(dialog);dialog.addEventListener("close",()=>dialog.remove(),{once:true});dialog.showModal();
}
function drawHistory(){
 if(!user)return;
 const host=$("history"),query=$("find-chat").value.trim().toLowerCase();host.replaceChildren();
 const found=chats.filter(c=>c.title.toLowerCase().includes(query));
 $("no-results").hidden=!query||!!found.length;
 if(!query){
  host.append(el("h2","Projects","history-label"));
  for(const p of projects.slice(0,6)){const a=el("a",p.name,"history-project");a.href="/chat?project="+encodeURIComponent(p.id);host.append(a)}
  const add=el("a","+ New project","history-project");add.href="/projects";host.append(add);
 }
 if(!chats.length){host.append(el("p","Your conversations will appear here."));return}
 for(const [label,rows] of [["Pinned",found.filter(c=>c.pinned)],["Recent",found.filter(c=>!c.pinned)]]){
  if(!rows.length)continue;
  host.append(el("h2",label,"history-label"));
  for(const chat of rows){
   const row=el("div",undefined,"history-row"+(chat.id===chatId?" current":"")),open=button(chat.title,()=>openChat(chat.id),"history-open"),more=button("⋯",()=>chatMenu(chat),"history-more");
   more.setAttribute("aria-label","Options for "+chat.title);row.append(open,more);host.append(row);
  }
 }
}
async function loadHistory(){
 if(!user)return;
 chats=(await api("/api/chats")).chats;
 // Pins saved by the previous design lived in this browser; move them to the account.
 const old=chats.filter(c=>c.pinned===0&&localStorage.getItem("pin:"+user.id+":"+c.id)==="yes");
 for(const c of old){try{await api("/api/chats/"+c.id,"PATCH",{pinned:true});c.pinned=1;localStorage.removeItem("pin:"+user.id+":"+c.id)}catch{break}}
 chats.sort((a,b)=>(b.pinned||0)-(a.pinned||0));
 drawHistory();
}
$("find-chat").oninput=drawHistory;

try{
 [status,{user}]=await Promise.all([api("/api/capabilities"),api("/api/me")]);identities(status);offerModels(model,status);drawModels();
 const profile=await initProfile(user,status);
 if(!busy&&!chatId&&(requested||!prompt.value))pickModel(model,requested||profile?.model);
 updateMode();
 const online=status.models.some(x=>x.available);$("status-dot").classList.toggle("online",online);setText("status-text",online?"Models connected":"Cloud models offline");
 if(user){
  setText("account-name",user.name);const hour=new Date().getHours();setText("hello","Good "+(hour<12?"morning":hour<18?"afternoon":"evening")+", "+user.name.split(" ")[0]);$("avatar").textContent=user.name.trim()[0]?.toUpperCase()||"V";setText("account-sub",user.github_login);$("signin").hidden=true;setText("account-button","Profile");$("account-button").onclick=()=>$("profile-toggle").click();
  projects=await api("/api/projects").then(x=>x.projects).catch(()=>[]);
  await loadHistory();
 }
}catch(e){warn("Unable to connect to Qevora.");setText("status-text","Service unavailable")}
await initWorkspace(user,{projects,chats}).catch(e=>warn(e.message));
if(!workspacePage){
 if(params.get("conversation"))await openChat(params.get("conversation"));
 project=projects.find(p=>p.id===params.get("project"))||project;
 const chosen=find(params.get("agent"));
 if(chosen?.type==="agent"){agent=chosen;pickModel(model,chosen.model);updateMode()}
 context();
 if(params.size&&!params.has("next"))window.history.replaceState(null,"","/chat");
}
// On phones the composer always sits at the bottom, within thumb reach.
const small=matchMedia("(max-width:850px)");small.addEventListener("change",()=>dock());
function dock(){
 const target=$("welcome").hidden||small.matches?$("dock"):$("start-composer");
 if($("composer-wrap").parentElement!==target)target.append($("composer-wrap"));
}
new MutationObserver(dock).observe($("welcome"),{attributes:true,attributeFilter:["hidden"]});dock();
document.querySelector(".chat-main").addEventListener("click",e=>{if(!e.target.closest("#menu"))closeRail()});
document.addEventListener("keydown",event=>{
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]")){
  event.preventDefault();if($("rail").getBoundingClientRect().left<0)$("menu").click();$("find-chat").focus();$("find-chat").select()
 }
});
const incoming=sessionStorage.getItem("tool-draft");if(incoming){sessionStorage.removeItem("tool-draft");prompt.value=incoming;prompt.focus()}
