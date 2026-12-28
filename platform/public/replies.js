import {$,el,copy} from "/shared.js";
export function save(name,text){
 const a=el("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
const langs=new Map(Object.entries({python:"py",javascript:"js",typescript:"ts",rust:"rs",bash:"sh",shell:"sh",powershell:"ps1",markdown:"md",text:"txt",plaintext:"txt",tdt:"txt",csharp:"cs","c++":"cpp"}));
function file(parent,tag,text){
 const lang=tag.split(/\s/)[0].toLowerCase();
 const ext=langs.get(lang)||(/^[a-z0-9]{1,10}$/.test(lang)?lang:"txt");
 const name=tag.match(/[\w-]{1,60}\.[a-z0-9]{1,10}$/i)?.[0]||"snippet."+ext;
 const box=el("section",undefined,"snippet"),bar=el("div"),pre=el("pre"),code=el("code");
 const c=el("button","Copy","tiny"),d=el("button","Download","tiny"),w=el("button","Wrap","tiny");
 c.onclick=()=>copy(text,c);d.onclick=()=>save(name,text);w.onclick=()=>{w.textContent=pre.classList.toggle("wrapped")?"Unwrap":"Wrap"};
 bar.append(el("strong",name),w,c,d);
 if(["txt","md","csv"].includes(ext))code.textContent=text;
 else for(const part of text.split(/(#[^\n]*|\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:for|if|else|while|return|const|let|var|async|function|from|import|class|def|true|false|fn|pub|use|export|await|new|in|try|except)\b)/g).entries()){
  const [i,t]=part;code.append(i%2?el("span",t,/^['"]/.test(t)?"string":/^[#/]/.test(t)?"comment":"keyword"):document.createTextNode(t))
 }
 pre.append(code);box.append(bar,pre);parent.append(box);
}
export function format(parent,text){
 parent.replaceChildren();
 const chunks=text.split(/^```/m);
 chunks.forEach((s,i)=>{
  if(i%2){const n=s.indexOf("\n");file(parent,n<0?"":s.slice(0,n).trim(),n<0?s:s.slice(n+1));return}
  for(let line of s.trim().split("\n")){
   if(!line.trim())continue;
   const p=el(/^#{1,6} /.test(line)?"h3":"p");p.dir="auto";
   line=line.replace(/^#{1,6} /,"").replace(/^[-*] /,"• ");
   line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).forEach((t,i)=>p.append(i%2?t.startsWith("*")?el("strong",t.slice(2,-2)):el("code",t.slice(1,-1)):document.createTextNode(t)));
   if(/^Approach:/i.test(p.textContent)){
    const note=el("details",undefined,"activity-log");
    note.append(el("summary","Approach"),el("p",p.textContent.replace(/^Approach:\s*/i,"")));
    parent.append(note);
   }else parent.append(p);
  }
 })
}
export function tracker(node,label,thinking){
 const start=performance.now(),seconds=()=>((performance.now()-start)/1000).toFixed(1)+"s";
 const line=el("div",undefined,"activity"),timer=el("span");timer.setAttribute("aria-hidden","true");
 line.append(el("i"),el("span",label+(thinking?" · Thinking mode · awaiting reply":" · Awaiting reply")),timer);
 node.querySelector(".bubble").replaceChildren(line);
 const id=setInterval(()=>timer.textContent=seconds(),200);
 return (answer,usage)=>{
  clearInterval(id);node.remove();if(!answer)return;
  const details=el("details",undefined,"activity-log");
  details.append(el("summary",label+" · Replied in "+seconds()),el("p","Message submitted → Reply received"+(usage?.total_tokens?" · "+usage.total_tokens+" tokens":"")));
  answer.querySelector(".bubble").prepend(details);
 }
}
export function catalog(){
 const reset=()=>{$("empty").textContent="No matching plugins.";$("tool-panel").hidden=true;$("catalog").hidden=false;$("find").value="";$("find").oninput();$("tool-error").textContent=""};
 $("find").oninput=()=>{let count=0;for(const b of $("cards").children){b.hidden=!b.textContent.toLowerCase().includes($("find").value.toLowerCase().trim());if(!b.hidden)count++}$("empty").hidden=!!count};
 $("back").onclick=reset;
 $("browse").onclick=$("plugins").onclick=()=>{reset();$("tool-dialog").showModal();$("find").focus()};
 for(const b of $("cards").children)b.onclick=()=>{
  const id=b.dataset.tool;
  if(id==="gmail-form")$("mail-body").value=$("prompt").value;
  if(id==="export"){
   const text=[...$("messages").children].map(n=>n.dataset.md).filter(Boolean).join("\n\n");
   if(!text){$("empty").textContent="Start a conversation first.";$("empty").hidden=false;return}
   save("veyra-chat.md",text);$("tool-dialog").close();return;
  }
  if(id.startsWith("plugin-"))return $(id).click();
  $("catalog").hidden=true;$("tool-panel").hidden=false;
  for(const key of ["repo-form","gmail-form","math"])$(key).hidden=key!==id;
  $(id).querySelector("input").focus();
 };
}
