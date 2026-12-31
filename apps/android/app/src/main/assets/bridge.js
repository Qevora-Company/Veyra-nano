// Runs on the Veyra site inside the Android app, before the page's own scripts.
(()=>{
 if(window.top!==window||!window.veyraApp)return;
 const app=window.veyraApp,send=m=>app.postMessage(JSON.stringify(m));

 // Theme, so the bars around the page match it.
 const root=document.documentElement;let last;
 const theme=()=>{const t=document.documentElement?.dataset.theme==="light"?"light":"dark";if(t!==last)send({type:"theme",value:last=t})};
 const watch=()=>{theme();new MutationObserver(theme).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]})};
 if(root)watch();else document.addEventListener("DOMContentLoaded",watch);

 // Downloads. Pages inside an app can't save files, so the app shows Android's save screen.
 const savable=a=>a.hasAttribute("download")&&/^(blob:|data:|https:)/.test(a.href)&&(!a.href.startsWith("https:")||new URL(a.href).origin===location.origin);
 const save=async a=>{
  const name=a.download||"veyra-file";
  try{
   const response=await fetch(a.href);if(!response.ok)throw 0;const blob=await response.blob(),reader=new FileReader();
   reader.onload=()=>send({type:"save",name,mime:blob.type,data:String(reader.result).split(",")[1]||""});reader.readAsDataURL(blob);
  }catch{alert("Couldn’t save that file.")}
 };
 const click=HTMLAnchorElement.prototype.click;
 HTMLAnchorElement.prototype.click=function(){if(savable(this))save(this);else click.call(this)};
 document.addEventListener("click",e=>{const a=e.target.closest?.("a[download]");if(a&&savable(a)&&!e.defaultPrevented){e.preventDefault();save(a)}});

 // Read aloud, using the phone's voice.
 if(!("speechSynthesis" in window)){
  const live=new Map();let next=1;
  class Utterance{constructor(text=""){this.text=text;this.lang="";this.voice=null;this.rate=this.pitch=this.volume=1}}
  window.SpeechSynthesisUtterance=Utterance;
  window.speechSynthesis={
   get speaking(){return live.size>0},pending:false,paused:false,getVoices:()=>[],addEventListener(){},removeEventListener(){},pause(){},resume(){},
   speak(u){const id=next++;live.set(id,u);send({type:"speak",id,text:String(u.text),lang:u.lang||"en-US"})},
   cancel(){live.clear();send({type:"hush"})}
  };
  window.veyraSpoken=(id,what)=>{const u=live.get(id);if(!u)return;if(what!=="start")live.delete(id);u["on"+what]?.({type:what,utterance:u,error:"synthesis-failed"})};
 }
})();
