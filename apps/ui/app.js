// The Veyra apps' own screens. Answers come from the same server as the website.
import {$,el,api,stream,copy,toast,setText,onReach,Offline} from "./shared.js";
import * as host from "./host.js";
import * as store from "./store.js";
import {icon} from "./icons.js";
import {play} from "./opening.js";
import {format,save,sourceCards,tasksIn} from "./kit/markdown.js";
import * as canvas from "./kit/canvas.js";
import {mark} from "./kit/mark.js";
import * as sound from "./kit/speech.js";
import {voice,bestVoice} from "./kit/voice.js";
import {initWorkspace,expandPluginMessage,mentioned,offerPluginImport} from "./kit/workspace.js";
import * as pages from "./pages.js";
import * as palette from "./palette.js";
import * as settings from "./settings.js";

export const app={user:null,plan:null,models:[],chats:[],projects:[],project:null,chat:null,online:true,closed:false};
const root=document.documentElement,body=document.body,prompt=$("prompt"),scroller=$("scroll");
let model=localStorage.getItem("model")||"veyra-kestrel",busy=false,controller=null,files=[],job=null,resolving=false;
const name=m=>m?m.name.replace(/^Veyra | · Cloud$/g,""):"Kestrel";
export const current=()=>app.models.find(m=>m.id===model);
export const warn=text=>{$("notice").textContent=text||""};
export function button(label,fn,cls="pill line"){const b=el("button",label,cls);b.type="button";b.onclick=fn;return b}
export function iconButton(what,label,fn){const b=el("button",undefined,"round");b.type="button";b.title=label;b.setAttribute("aria-label",label);b.append(icon(what));b.onclick=fn;return b}
/** Changes the screen with a soft blend where the system can do it. */
export function blend(change){if(document.startViewTransition&&!root.classList.contains("calm")&&!body.classList.contains("arriving")&&!body.classList.contains("opening")){const t=document.startViewTransition(change);for(const p of [t.ready,t.finished])p.catch(()=>{});return t.updateCallbackDone.catch(()=>{})}return Promise.resolve(change())}
export const needUser=()=>{if(app.user)return true;$("gate-note").textContent="";$("gate").showModal();return false};

/* Sign-in */
$("signin").onclick=()=>needUser();
$("gate-go").onclick=()=>{host.signin();$("gate-note").textContent="Waiting for your browser. You can press the button again if it didn’t open."};
host.on("signed-in",()=>{$("gate").close();toast("You’re signed in");start()});
host.on("signin-failed",()=>{$("gate-note").textContent="Sign-in didn’t finish. Please try again.";if(!$("gate").open)toast("Sign-in didn’t finish. Please try again.")});
export async function signOut(){
 // Saved chats leave the device too, so the next person who uses it sees nothing.
 await store.wipe();await api("/api/logout","POST",{}).catch(()=>{});
 for(const k of Object.keys(localStorage))if(/^(draft|me|veyra-plugins)/.test(k))localStorage.removeItem(k);
 location.reload();
}
for(const b of document.querySelectorAll("[data-close]"))b.onclick=()=>b.closest("dialog").close();
for(const d of document.querySelectorAll("dialog"))d.addEventListener("click",e=>{if(e.target===d)d.close()});

/* Layout */
const small=matchMedia("(max-width:820px)");
export const rail=open=>body.classList.toggle("rail-open",open);
function fold(){if(small.matches)return rail(!body.classList.contains("rail-open"));localStorage.setItem("folded",body.classList.toggle("folded")?"yes":"")}
if(localStorage.getItem("folded"))body.classList.add("folded");
$("fold").onclick=$("menu").onclick=fold;$("veil").onclick=()=>rail(false);
// A finger can pull the sidebar in from the left edge and push it back.
{let x0=0,y0=0,dx=0,on=false,open=false;const width=()=>$("rail").offsetWidth;
 addEventListener("touchstart",e=>{const t=e.touches[0];open=body.classList.contains("rail-open");on=small.matches&&(open||t.clientX<28)&&!document.querySelector("dialog[open]");x0=t.clientX;y0=t.clientY;dx=0},{passive:true});
 addEventListener("touchmove",e=>{
  if(!on)return;const t=e.touches[0];dx=t.clientX-x0;
  if(!$("rail").classList.contains("held")){if(Math.abs(t.clientY-y0)>14&&Math.abs(dx)<14){on=false;return}if(Math.abs(dx)<10)return;$("rail").classList.add("held")}
  $("rail").style.transform="translateX("+Math.max(-width(),Math.min(0,(open?0:-width())+dx))+"px)";
 },{passive:true});
 addEventListener("touchend",()=>{if(!$("rail").classList.contains("held"))return;$("rail").classList.remove("held");$("rail").style.transform="";rail(open?dx>-60:dx>60);on=false});
}
$("home").onclick=e=>{e.preventDefault();newChat()};
addEventListener("pointermove",e=>{const card=e.target.closest?.(".idea");if(card){const b=card.getBoundingClientRect();card.style.setProperty("--mx",e.clientX-b.left+"px");card.style.setProperty("--my",e.clientY-b.top+"px")}},{passive:true});
// Links that the website's parts write lead to this app's own pages.
document.addEventListener("click",e=>{const a=e.target.closest?.("a[href]");if(!a)return;const to=a.getAttribute("href");if(to==="/skills"||to==="/plugins"){e.preventDefault();go("skills")}else if(to==="/projects"){e.preventDefault();go("projects")}});
export function go(page){
 rail(false);canvas.close();
 return blend(()=>{
  $("page").hidden=!page;scroller.hidden=$("dock").hidden=!!page;$("latest").hidden=true;
  for(const b of document.querySelectorAll("[data-page]"))page===b.dataset.page?b.setAttribute("aria-current","page"):b.removeAttribute("aria-current");
  if(page){setText("title",page==="projects"?"Projects":"Skills");$("place").hidden=true;pages[page]($("page"));$("page").scrollTop=0}else heading();
 });
}
for(const b of document.querySelectorAll("[data-page]"))b.onclick=()=>go(b.dataset.page);
function heading(){
 const chat=app.chats.find(c=>c.id===app.chat);setText("title",chat?.title||(app.chat?"Chat":"New chat"));
 $("place").textContent=app.project?.name||"";$("place").hidden=!app.project;
}

/* Ideas on the first screen */
const IDEAS=[["page","Build a website","A full page, live as it is written","Build a complete website for"],["play","Make a video","Animated motion graphics","Make a video about","nova-loom"],["cube","Make a 3D model","Turn it, then save it","Make a 3D model of","nova-loom"],["picture","Make a picture","Human-made or AI style","Draw a picture of","nova-loom"],["code","Write code","Fix bugs, run JavaScript","Write JavaScript code that","nova-loom"],["steps","Plan a project","Steps and a diagram","Create a step-by-step plan with a diagram for"]];
IDEAS.forEach(([i,title,text,start,wanted],n)=>{
 const b=button(undefined,()=>{if(wanted&&app.models.find(m=>m.id===wanted)?.available)choose(wanted);prompt.value=start+" ";prompt.focus();grow()},"idea"),words=el("span");
 words.append(el("strong",title),el("small",text));b.style.setProperty("--i",n);b.append(icon(i),words);$("ideas").append(b);
});

/* Composer */
function grow(){
 if(!CSS.supports("field-sizing","content")){prompt.style.height="auto";prompt.style.height=prompt.scrollHeight+"px"}
 $("send").disabled=!prompt.value.trim()&&!files.length;
 const key="draft:"+(app.chat||"new");prompt.value?localStorage.setItem(key,prompt.value):localStorage.removeItem(key);
}
prompt.addEventListener("input",grow);
prompt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!(small.matches&&host.system==="android")){e.preventDefault();$("composer").requestSubmit()}});
const draft=()=>{prompt.value=localStorage.getItem("draft:"+(app.chat||"new"))||"";grow()};
function sheet(id,by,open){$(id).hidden=!open;$(by).setAttribute("aria-expanded",String(open))}
$("more").onclick=()=>sheet("tools","more",$("tools").hidden);$("pick").onclick=()=>{drawModels();sheet("models","pick",$("models").hidden)};
document.addEventListener("click",e=>{const inside=e.target.closest?.(".pop");if(!inside?.contains($("tools"))||e.target.closest("#tools button"))sheet("tools","more",false);if(!inside?.contains($("models"))||e.target.closest("#models button"))sheet("models","pick",false)});
for(const id of ["thinking","web"]){const b=$(id);b.setAttribute("aria-pressed",String(localStorage.getItem(id)==="on"));b.onclick=()=>{const on=b.getAttribute("aria-pressed")!=="true";b.setAttribute("aria-pressed",String(on));localStorage.setItem(id,on?"on":"off")}}
$("browse").onclick=()=>go("skills");
const ABOUT={"veyra-kestrel":"Everyday conversation, code reviews and quick fixes.","nova-loom":"Images, 3D models, websites, code and text in one chat.","veyra-kestrel-plus":"Longer problems, software design and reasoning.","veyra-kestrel-plus-work":"Hands back finished files: documents, tables, plans and code."};
export function choose(id){if(busy)return;model=id;localStorage.setItem("model",id);setText("model-name",name(current()))}
function drawModels(){
 $("models").replaceChildren(...app.models.map(m=>{const b=button(undefined,()=>choose(m.id),""),top=el("strong",name(m));top.append(el("em",m.available?"":"Not connected"));b.append(top,el("small",ABOUT[m.id]||m.description||""));b.disabled=!m.available;b.setAttribute("aria-pressed",String(m.id===model));return b}));
 if(!app.models.length)$("models").append(el("p","The models appear when Veyra is connected.","hint"));
}
function drawFiles(){$("files").hidden=!files.length;$("files").replaceChildren(...files.map((f,i)=>{const li=el("li",f.name);li.append(iconButton("close","Remove "+f.name,()=>{files.splice(i,1);drawFiles()}));return li}));grow()}
async function attach(list){
 warn();
 for(const f of list){
  if(f.size>50000){warn(f.name+" is over 50 KB.");continue}
  const text=await f.text();if(text.includes("\0")){warn(f.name+" is not a text file.");continue}
  if(files.length<5)files.push({name:f.name,text});else warn("You can add up to 5 files.");
 }
 drawFiles();prompt.focus();
}
$("attach").onclick=()=>$("file").click();$("file").onchange=async()=>{await attach($("file").files);$("file").value=""};
document.addEventListener("dragover",e=>{if(e.dataTransfer?.types.includes("Files")){e.preventDefault();$("composer").classList.add("drop")}});
document.addEventListener("dragleave",e=>{if(!e.relatedTarget)$("composer").classList.remove("drop")});
document.addEventListener("drop",e=>{$("composer").classList.remove("drop");if(!e.dataTransfer?.files.length)return;e.preventDefault();go();attach(e.dataTransfer.files)});
const withFiles=message=>message+files.map(f=>{const ext=f.name.split(".").pop().toLowerCase(),fence=f.text.includes("```")?"":"```";return "\n\nFile: "+f.name+"\n"+(fence?fence+ext+" "+f.name+"\n":"")+f.text+(fence?"\n"+fence:"")}).join("");
$("mic").onclick=async()=>{
 // Dictation uses the recorder and Veyra's own transcription, because app windows have no speech service.
 if(!needUser())return;if(recorder){recorder.stop();return}
 let sound_;try{sound_=await navigator.mediaDevices.getUserMedia({audio:true})}catch{warn("The microphone is blocked. Allow it for Veyra in your system settings.");return}
 const parts=[];recorder=new MediaRecorder(sound_);recorder.ondataavailable=e=>parts.push(e.data);
 const limit=setTimeout(()=>recorder?.stop(),60000);
 recorder.onstop=async()=>{
  clearTimeout(limit);const type=(recorder.mimeType||"audio/webm").split(";")[0];recorder=null;sound_.getTracks().forEach(t=>t.stop());warn("Writing down what you said…");
  try{const r=await fetch("/api/transcribe?lang="+$("language").value.slice(0,2),{method:"POST",headers:{"content-type":type},body:new Blob(parts,{type})}),d=await r.json();if(!r.ok)throw Error(d.error?.message);prompt.value+=(prompt.value?" ":"")+(d.text||"");warn(d.text?"":"No speech heard.");grow();prompt.focus()}catch(e){warn(e.message||"Dictation didn’t work.")}
 };
 recorder.start();warn();const n=$("notice");n.append("Listening… ",button("Done",()=>recorder?.stop(),"tiny"));
};
let recorder=null;
const call=voice({$,setText,warn,sound,interrupt:()=>controller?.abort(),ready:()=>!busy&&needUser(),send:text=>{if(busy||prompt.value.trim()){call.stop("Your draft was kept. Start voice chat again when ready.");return}submit(text)}});
function submit(text){if(text!==undefined)prompt.value=text;$("composer").requestSubmit()}
$("composer").onsubmit=async e=>{
 e.preventDefault();const typed=prompt.value.trim();if((!typed&&!files.length)||busy||resolving||!needUser())return;
 if(!current()?.available){if(call.active)call.stop();warn(app.online?"This model is not connected right now.":"You’re offline. Your message is kept here.");return}
 let message=typed||"Please look at the attached file.";const used=[];
 const names=mentioned(message);
 if(names.length){resolving=true;try{message=await expandPluginMessage(message,app.user);for(const n of new Set(names))used.push("Used @"+n)}catch(e){warn(e.message);return}finally{resolving=false}}
 if(files.length){message=withFiles(message);used.push("Read "+files.map(f=>f.name).join(", "))}
 if(message.length>60000){warn("That is over 60,000 characters. Remove a file or shorten it.");return}
 localStorage.removeItem("draft:"+(app.chat||"new"));prompt.value="";grow();await ask(message,typed||message,used);
};
$("stop").onclick=()=>controller?.abort();
function setBusy(on){busy=on;body.classList.toggle("busy",on);$("pick").disabled=on;$("send").hidden=on;$("stop").hidden=!on}

/* Messages */
let following=true;
const low=()=>scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<90;
scroller.addEventListener("scroll",()=>{following=low();$("latest").hidden=following||!$("messages").children.length},{passive:true});
const bottom=smooth=>{following=true;scroller.scrollTo({top:scroller.scrollHeight,behavior:smooth?"smooth":"instant"})};
$("latest").onclick=()=>bottom(true);
new ResizeObserver(()=>{$("latest").style.bottom=$("dock").offsetHeight+10+"px";if(following&&$("messages").children.length)bottom()}).observe($("dock"));
function readAloud(content){
 if(call.active)call.stop();sound.hush();window.speechSynthesis?.cancel();
 const text=content.replace(/```[\s\S]*?```/g," ").replace(/\[\[[^\]]*\]\]|[*_#`|>]/g,""),language=$("language").value;
 const own=()=>{if(!window.speechSynthesis)return toast("This device has no reading voice.");const u=new SpeechSynthesisUtterance(text),v=bestVoice(language);if(v)u.voice=v;u.lang=v?.lang||language;speechSynthesis.speak(u)};
 sound.unlock();if(text.length>600)return own();
 (async()=>{for(const piece of sound.pieces(text))if(!await sound.say(piece))return own()})();
}
function tools(bubble,content){
 const bar=el("div",undefined,"bubble-tools"),item=()=>bubble.closest(".message");
 bar.append(iconButton("copy","Copy",async()=>{try{await navigator.clipboard.writeText(content);toast("Copied")}catch{toast("Couldn’t copy")}}),iconButton("sound","Read aloud",()=>readAloud(content)),iconButton("save","Save as a file",()=>save("veyra-answer.md",content)),iconButton("branch","Start a thread from here",()=>thread(item())),
  iconButton("again","Try again",()=>{let m=item();while(m&&!m.classList.contains("user"))m=m.previousElementSibling;if(m&&!busy&&!prompt.value.trim())submit(m.said)}));
 offerPluginImport(bar,content);bubble.append(bar);
}
// A thread is a copy of the chat up to one answer, to explore without changing the original.
async function thread(item){
 if(busy||!app.chat)return toast("Wait for the reply to be saved, then start a thread.");
 try{const made=await api("/api/chats/"+app.chat+"/thread","POST",{count:[...$("messages").children].indexOf(item)+1});await loadChats();await openChat(made.chat_id);toast("This is a new thread. The first chat stays as it was.")}catch(e){warn(e.message)}
}
function show(role,content,fresh){
 $("welcome").hidden=true;
 const item=el("div",undefined,"message "+role+(fresh?" fresh":"")),bubble=el("div",undefined,"bubble");bubble.dir="auto";
 if(role==="assistant"){const logo=el("span",undefined,"message-logo"),answer=el("div",undefined,"answer");logo.append(mark());item.append(logo);if(content)format(answer,content);bubble.append(answer);if(content)tools(bubble,content)}
 else{item.said=content;const said=el("div",content,"said"),edit=button("Edit",()=>{if(busy)return;prompt.value=content;grow();prompt.focus();prompt.select()},"tiny edit");bubble.append(said,edit)}
 item.append(bubble);$("messages").append(item);return item;
}
// Short follow-ups for the last answer.
function follow(bubble,answer){
 if(job||/\[\[(?:choose|tasks):/.test(answer))return;
 const row=el("div",undefined,"next"),long=answer.length>900,code=/```(?!mermaid)/.test(answer);
 const ideas=code?[["Explain it","Explain how this works, step by step, in plain words."],["Make it better","Improve this: fix problems, make it cleaner and handle edge cases. Give the full result."],["Add more","Add the most useful missing feature to this. Give the full result."]]
  :[[long?"Make it shorter":"Tell me more",long?"Say that again in three short sentences.":"Explain that in more detail, with one example."],["Simpler words","Explain that in simpler words, as if I am new to it."],["Turn into steps","Turn that into clear steps I can follow."]];
 for(const [label,text] of ideas)row.append(button(label,()=>{if(!busy&&!prompt.value.trim())submit(text)},"pill"));
 bubble.append(row);
}
/** Draws a growing answer. Finished paragraphs are drawn once; only the end is drawn again, and letters flow
    in evenly even when the network sends them in lumps. */
function writer(box){
 let text="",shown=0,fixed=0,frame=0,last=0,cost=0,tail=el("div",undefined,"part");box.append(tail);box.classList.add("streaming");
 const split=s=>{let at=0,open=false,pos=0;for(const line of s.split("\n")){if(/^\s*```/.test(line))open=!open;pos+=line.length+1;if(!open&&!line.trim()&&pos<=s.length)at=pos}return at};
 function draw(now){
  frame=0;const left=text.length-shown;if(left<=0)return;
  if(now-last<Math.min(120,cost*3)){frame=requestAnimationFrame(draw);return}
  shown+=Math.min(left,Math.max(2,Math.ceil(left/9)));if(/[\ud800-\udbff]/.test(text[shown-1]))shown++;
  last=now;const from=performance.now(),visible=text.slice(fixed,shown),cut=split(visible);
  if(cut&&visible.slice(0,cut).trim()){const part=el("div",undefined,"part");format(part,visible.slice(0,cut),false);tail.before(part);fixed+=cut}
  format(tail,text.slice(fixed,shown),false);cost=performance.now()-from;
  if(following)scroller.scrollTop=scroller.scrollHeight;
  if(shown<text.length)frame=requestAnimationFrame(draw);
 }
 return {add(more){text+=more;frame||=requestAnimationFrame(draw)},end(){cancelAnimationFrame(frame);box.classList.remove("streaming")}};
}
async function ask(message,shown,used){
 const search=$("web").getAttribute("aria-pressed")==="true",spoken=call.active;
 setBusy(true);warn();
 const mine=show("user",shown,true),reply=show("assistant","",true),bubble=reply.querySelector(".bubble"),box=reply.querySelector(".answer");reply.classList.add("live");bottom(true);
 const label=name(current()),mode=!spoken&&$("thinking").getAttribute("aria-pressed")==="true"?"thinking":"fast",from=performance.now(),seconds=()=>((performance.now()-from)/1000).toFixed(1)+" s";
 const work=el("div",undefined,"work"),steps=el("ol"),timer=el("span");timer.setAttribute("aria-hidden","true");work.append(steps);bubble.prepend(work);
 const done=[];let now=null;
 const step=(key,text)=>{
  if(now?.key===key){now.label.textContent=text;return}
  if(now){now.li.className="done";done.push(now.label.textContent)}
  const li=el("li",undefined,"now"),label=el("span",text);li.append(el("i"),label,timer);steps.append(li);now={key,li,label};
 };
 if(search)step("search","Searching the web");else if(mode==="thinking")step("think",label+" is thinking");else step("write",label+" is replying");
 const tick=setInterval(()=>timer.textContent=seconds(),100);
 let answer="",first=null,finished=null,failure=null,thought=null,sites=null,pen=null,peek=0;canvas.reset();
 // Websites, 3D and video show in the side panel while they are being made.
 const look=()=>{
  peek=0;const shape=canvas.modelIn(answer),film=canvas.videoIn(answer),page=canvas.pageIn(answer);
  if(shape){step("build",(shape.closed?"Built":"Building")+" a 3D model · "+(shape.text.split('"shape"').length-1)+" parts");if(!shape.closed)canvas.model(shape.text,true)}
  if(film&&!film.closed)step("build","Writing the video scenes");
  if(page){step("build",(page.closed?"Built ":"Building ")+page.name+" · "+page.html.split("\n").length+" lines");if(!page.closed)canvas.live(page.html,page.name)}
 };
 controller=new AbortController();
 try{
  await stream("/api/chat",{chat_id:app.chat,project_id:app.chat?undefined:app.project?.id,model,message,mode,search,query:shown,voice:spoken},event=>{
   if(event.chat_id&&!event.done)app.chat=event.chat_id;
   if(event.sources){const noun=event.scope==="wikipedia"?"Wikipedia page":"site",n=event.sources.length;step("search",event.searched?"Read "+n+" "+noun+(n===1?"":"s"):"Web search didn’t work this time");if(event.searched){sites=el("div",undefined,"web-log");sites.append(sourceCards(event.sources));box.before(sites)}if(mode!=="thinking")step("write",label+" is replying")}
   if(event.thinking){
    step("think",label+" is thinking");if(!thought){thought=el("details",undefined,"thinking-log");thought.open=true;thought.append(el("summary","Thinking…"),el("div"));box.before(thought)}
    const t=thought.lastChild;t.append(event.thinking);t.scrollTop=t.scrollHeight;if(following)bottom();
   }
   if(event.status){step(event.status,event.status);if(!box.firstChild&&/Painting/.test(event.status)){box.append(el("div",undefined,"painting"));if(following)bottom()}}
   if(event.delta){
    if(thought?.open){thought.open=false;thought.firstChild.textContent="Thought for "+seconds()}
    if(now?.key!=="build")step("write",label+" is writing");first??=seconds();
    if(!pen){box.replaceChildren();pen=writer(box)}answer+=event.delta;pen.add(event.delta);peek||=setTimeout(look,160);
   }
   if(event.error)failure=event.error;if(event.done)finished=event;
  },controller.signal);
  if(!failure&&!finished)failure="The reply was interrupted.";
 }catch(e){failure=e.name==="AbortError"?"stopped":e.message}
 clearInterval(tick);clearTimeout(peek);pen?.end();work.remove();sites?.remove();reply.classList.remove("live");controller=null;
 if(thought){thought.open=false;if(thought.firstChild.textContent==="Thinking…")thought.firstChild.textContent="Thought for "+seconds()}
 if(!answer){
  reply.remove();mine.remove();if(!prompt.value)prompt.value=shown;grow();
  if(!$("messages").children.length){$("welcome").hidden=false;app.chat=null}
  if(call.active)call.stop();if(failure!=="stopped")warn(failure||"No answer came back. Please try again.");
 }else{
  files=[];drawFiles();
  const page=canvas.pageIn(answer),shape=canvas.modelIn(answer);if(page?.html.trim()&&!spoken)canvas.finish(page.html,page.name);if(shape&&!spoken)canvas.model(shape.text,false);
  const said=answer;answer+=finished?.appendix||"";const stick=following;
  format(box,answer);
  const log=el("details",undefined,"activity-log"),list=el("ol");
  for(const s of [...used,"Sent to "+label+(mode==="thinking"?" in thinking mode":""),...done,now?.label.textContent,first&&"First words after "+first,finished?.usage?.total_tokens&&finished.usage.total_tokens.toLocaleString()+" tokens"].filter(Boolean))list.append(el("li",s));
  log.append(el("summary",label+(failure?" · "+(failure==="stopped"?"Stopped":"Interrupted"):" · "+seconds())),list);bubble.prepend(log);tools(bubble,answer);
  if(failure||["length","stopped","interrupted"].includes(finished?.finish_reason))bubble.append(button("Continue the answer",e=>{if(!busy&&!prompt.value.trim()){e.target.remove();submit("Continue exactly where you stopped, without repeating the previous text.")}},"launch"));
  else if(!spoken)follow(bubble,answer);
  if(failure&&failure!=="stopped")warn(failure);
  if(!failure)call.speak(said);else if(call.active)call.stop();
  if(stick)bottom();
 }
 setBusy(false);fuel();runTasks(answer,Boolean(failure)||!answer||spoken);
 // The server saves a stopped reply a moment after the connection closes.
 setTimeout(async()=>{const id=app.chat;await loadChats();heading();if(id&&answer)api("/api/chats/"+id).then(store.keep).catch(()=>{})},failure?900:50);
}
/* Tasks: Veyra plans first, then each step is sent on its own, one after another. */
function drawJob(){
 let box=$("task-run");if(!job){box?.remove();return}
 if(!box){box=el("div",undefined,"task-run");box.id="task-run";$("composer").before(box)}
 const head=el("div"),list=el("ol");head.append(el("strong","Step "+Math.min(job.at+1,job.items.length)+" of "+job.items.length),button("Stop",()=>{job=null;drawJob();controller?.abort()},"tiny"));
 job.items.forEach((t,i)=>list.append(el("li",t,i<job.at?"done":i===job.at?"now":"")));box.replaceChildren(head,list,el("small","Each step uses one message from your plan."));
}
function runTasks(answer,failed){
 if(job){if(failed||job.chat!==app.chat||++job.at>=job.items.length)job=null}
 else if(!failed){const items=tasksIn(answer);if(items.length>1)job={items,at:0,chat:app.chat}}
 drawJob();if(job)setTimeout(next,600);
}
function next(){
 if(!job)return;if(job.chat!==app.chat||prompt.value.trim()){job=null;drawJob();return}
 if(busy){setTimeout(next,400);return}
 submit("Task "+(job.at+1)+" of "+job.items.length+": "+job.items[job.at]+"\nDo only this task, completely.");
}
document.addEventListener("veyra-choose",e=>{if(!busy&&!prompt.value.trim())submit(e.detail)});

/* Chats */
export async function newChat(project=null){
 if(busy)return;canvas.close();if(call.active)call.stop();job=null;drawJob();app.chat=null;app.project=project;warn();
 await go();$("messages").replaceChildren();$("welcome").hidden=false;heading();drawHistory();draft();if(!small.matches)prompt.focus();
}
$("new-chat").onclick=()=>newChat();
function fill(data){$("messages").replaceChildren();for(const m of data.messages)show(m.role,m.content);$("welcome").hidden=!!data.messages.length}
export async function openChat(id,words){
 if(busy)return toast("Wait for the answer, or stop it first.");if(call.active)call.stop();warn();job=null;drawJob();
 app.chat=id;app.project=app.projects.find(p=>p.id===app.chats.find(c=>c.id===id)?.project_id)||null;
 await go();
 // The copy on this device shows at once. The account's copy replaces it only if it is different.
 const kept=await store.read(id);if(app.chat!==id)return;
 const put=data=>{fill(data);if(app.models.find(m=>m.id===data.chat.model)?.available)choose(data.chat.model);heading();drawHistory();draft();if(words)find(words);else bottom()};
 if(kept)await blend(()=>put(kept));else $("messages").replaceChildren();
 try{const data=await api("/api/chats/"+encodeURIComponent(id));if(app.chat!==id||busy)return;if(JSON.stringify(data.messages)!==JSON.stringify(kept?.messages))put(data);store.keep(data)}
 catch(e){if(!kept){app.chat=null;await newChat();warn(e instanceof Offline?"This chat isn’t saved on this device yet. Connect to the internet to open it.":e.message)}}
}
function find(words){
 const low=words.toLowerCase().trim(),hit=[...$("messages").children].find(m=>m.textContent.toLowerCase().includes(low))||[...$("messages").children].find(m=>low.split(/\s+/).some(w=>m.textContent.toLowerCase().includes(w)));
 if(!hit)return bottom();following=false;hit.scrollIntoView({block:"start"});hit.animate([{background:"color-mix(in srgb,var(--core) 22%,transparent)"},{background:"transparent"}],{duration:1600,easing:"ease-out"});
}
export async function loadChats(){
 if(!app.user)return;
 try{app.chats=(await api("/api/chats")).chats}catch(e){if(!app.chats.length)app.chats=store.list();drawHistory();return}
 drawHistory();store.sync(app.chats);
}
export function drawHistory(){
 const box=$("history");
 if(!app.user){box.replaceChildren(el("p","Sign in and your chats appear here, on every device.","hint"));return}
 if(!app.chats.length){box.replaceChildren(el("p",app.closed?"Veyra is closed for now.":"Your chats appear here.","hint"));return}
 const day=86400,today=new Date().setHours(0,0,0,0)/1000,groups=[["Pinned",c=>c.pinned],["Today",c=>c.updated>=today],["Yesterday",c=>c.updated>=today-day],["Last 7 days",c=>c.updated>=today-7*day],["Earlier",()=>true]],left=[...app.chats],out=[];
 for(const [title,test] of groups){
  const rows=[];for(let i=0;i<left.length;)test(left[i])?rows.push(...left.splice(i,1)):i++;
  if(!rows.length)continue;out.push(el("h3",title));
  for(const c of rows){const row=el("div",undefined,"talk"+(c.id===app.chat?" now":""));row.append(button(c.title,()=>openChat(c.id),""),iconButton("dots","Options for "+c.title,()=>pages.chatOptions(c)));out.push(row)}
 }
 box.replaceChildren(...out);
}
/** How much of the plan is left, shown as the thin line under the name. */
export async function fuel(){
 if(!app.user)return;
 try{app.plan=await api("/api/plan")}catch{return}
 const p=app.plan;$("fuel").hidden=p.admin;if(p.admin){setText("usage","Admin · no limits");return}
 const left=Math.max(0,Math.min(p.day-p.used,p.short-p.shortUsed,p.weekly-p.weekUsed)),parts=[[p.day,p.used],[p.short,p.shortUsed],[p.weekly,p.weekUsed]];
 $("fuel").firstChild.style.width=Math.max(0,100-Math.max(...parts.map(([m,u])=>u/m*100)))+"%";setText("usage",p.tier[0].toUpperCase()+p.tier.slice(1)+" · "+left+(left===1?" message left":" messages left"));
}
$("account").onclick=()=>settings.open();$("find").onclick=()=>palette.open();

/* Keys and menus */
if(host.system==="mac"){for(const k of document.querySelectorAll("#find kbd"))k.textContent="⌘ K";$("fold").title="Hide the sidebar (⌘ B)"}
const act={new:()=>newChat(),search:()=>palette.open(),settings:()=>settings.open(),sidebar:fold,opening:()=>replay()};
host.on("menu",what=>act[what]?.());
document.addEventListener("keydown",e=>{
 const key=e.key.toLowerCase();
 if(e.ctrlKey||e.metaKey){const what={k:"search",n:"new",b:"sidebar",",":"settings"}[key];if(what&&!e.shiftKey&&!e.altKey&&!document.querySelector("dialog[open]")){e.preventDefault();act[what]()}return}
 if(key==="escape"&&busy&&!call.active&&!document.querySelector("dialog[open]"))controller?.abort();
});
/** Android's back button. True when it closed something here. */
window.veyraBack=()=>{
 const top=[...document.querySelectorAll("dialog[open]")].at(-1);if(top){top.close();return true}
 if(call.active){call.stop();return true}if(body.classList.contains("rail-open")){rail(false);return true}
 if(body.classList.contains("canvas-open")){canvas.close();return true}if(!$("page").hidden){go();return true}
 if(app.chat&&!busy){newChat();return true}return false;
};
let arrived;const ready=new Promise(r=>arrived=r),homeMark=()=>$("page").hidden&&!$("welcome").hidden?$("hero"):small.matches?null:document.querySelector(".brand .mark");
export const replay=()=>play({ready,place:homeMark});
export function look(){const t=localStorage.getItem("look")||"dark";root.dataset.theme=t==="auto"?matchMedia("(prefers-color-scheme:light)").matches?"light":"dark":t;root.dataset.accent=localStorage.getItem("accent")||"red";host.paint(root.dataset.theme)}
matchMedia("(prefers-color-scheme:light)").addEventListener("change",look);

/* Start */
onReach(on=>{app.online=on;$("offline").hidden=on;if(on)start();else retry()});
let again=0;const retry=()=>{clearTimeout(again);again=setTimeout(()=>api("/api/me").catch(()=>retry()),6000)};
addEventListener("online",()=>api("/api/me").catch(()=>{}));
function greet(){
 const u=app.user;if($("avatar").textContent!==(u?.name.trim()[0]?.toUpperCase()||"")||!$("avatar").firstChild)$("avatar").replaceChildren(u?u.name.trim()[0]?.toUpperCase()||"V":mark());
 setText("who",u?.name||"Guest");if(!u)setText("usage","Not signed in");else if(!app.online)setText("usage","Offline · saved chats open");$("signin").hidden=!!u||!app.online;
 const hour=new Date().getHours();setText("hello",app.closed?"Veyra is closed for now":u?"Good "+(hour<12?"morning":hour<18?"afternoon":"evening")+", "+u.name.split(" ")[0]:"Meet Veyra");
 setText("line",app.closed?"You can still read your saved chats. Please come back later.":"Ask, build, draw or plan. Start anywhere.");
}
let starting=null;
export const start=()=>starting||=begin().finally(()=>starting=null);
async function begin(){
 // Who was here last is kept, so saved chats open without internet too.
 const before=JSON.parse(localStorage.getItem("me")||"null");let user=null;
 try{const [me,can]=await Promise.all([api("/api/me"),api("/api/capabilities")]);user=me.user;app.models=can.models||[];user?localStorage.setItem("me",JSON.stringify({id:user.id,name:user.name})):localStorage.removeItem("me")}
 catch{user=before;app.models=app.models.map(m=>({...m,available:false}))}
 const changed=user?.id!==app.user?.id;app.user=user;
 if(changed||!store.working())await store.open(user);
 if(!app.chats.length)app.chats=store.list();
 drawHistory();
 if(user&&app.online){
  try{app.projects=(await api("/api/projects")).projects;app.closed=false}catch(e){app.closed=e.status===503}
  if(!app.closed){const p=await api("/api/profile").catch(()=>null);if(p){app.profile=p;$("language").value=p.language||"en-US";if(!localStorage.getItem("model")&&p.model)model=p.model}}
  if(app.closed)drawHistory();else{await loadChats();fuel()}
 }else if(!user)app.closed=(await fetch("/api/projects").then(r=>r.status,()=>0))===503;
 if(app.models.length&&!current()?.available)model=app.models.find(m=>m.available)?.id||model;
 setText("model-name",name(current()));greet();heading();
 if(changed||!$("mention-list"))await initWorkspace(user,{projects:app.projects,chats:app.chats}).catch(()=>{});
}
look();draft();greet();drawHistory();
const first=start().catch(e=>console.error(e));
// The opening waits for the account for a moment, so the screen it lands on is already the right one.
Promise.race([first,new Promise(r=>setTimeout(r,3000))]).then(arrived);
replay().then(host.opened);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&app.user&&app.online&&!busy)loadChats()});
