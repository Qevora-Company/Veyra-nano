// Hands-free conversation using the browser's own speech recognition and voices.
export function bestVoice(language="en-US"){
 const synth=window.speechSynthesis;if(!synth)return null;
 const prefix=new RegExp("^"+language.slice(0,2)+"(?:[-_]|$)","i");
 const score=v=>(/natural|neural|enhanced|premium/i.test(v.name)?12:0)+(/google|samantha|jenny|aria|ava|sonia/i.test(v.name)?5:0)+(v.lang===language?3:0)+(v.localService?2:0)+(v.default?1:0);
 return (synth.getVoices?.()||[]).filter(v=>prefix.test(v.lang)).sort((a,b)=>score(b)-score(a))[0]||null;
}
export function voice({send,warn,ready,interrupt,$,setText,sound}){
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 const toggle=$("call"),panel=$("voice-state"),orb=$("orb");
 let active=false,recognizer,epoch=0;
 let current="";
 const state=(name,label)=>{current=name;panel.setAttribute("data-state",name);setText("voice-label",label)};
 function stop(error=""){
  if(!active&&!error)return;
  active=false;epoch++;sound?.hush();
  recognizer?.abort();recognizer=null;
  window.speechSynthesis?.cancel();
  panel.hidden=true;toggle.setAttribute("aria-pressed","false");
  toggle.title="Start voice chat";toggle.setAttribute("aria-label",toggle.title);
  $("mic").disabled=false;warn(error);
 }
 function listen(retried){
  if(!active)return;
  const id=++epoch;
  const r=recognizer=new Recognition();r.lang=$("language").value;r.interimResults=true;
  let captured="";
  r.onstart=()=>{if(id===epoch)state("listening","Listening…")};
  r.onresult=e=>{captured=[...e.results].map(x=>x[0].transcript).join("").trim();if(id===epoch)setText("voice-caption",captured)};
  r.onerror=e=>{if(id===epoch&&e.error!=="no-speech")stop("Voice input stopped ("+e.error+"). Check microphone permission or try a supported browser.")};
  r.onend=()=>{
   if(id!==epoch)return;
   if(!captured)return retried?stop("No speech heard. Start voice chat to try again."):listen(true);
   state("thinking","Thinking…");send(captured);
  };
  try{r.start()}catch{stop("Unable to start the microphone.")}
 }
 toggle.onclick=()=>{
  if(active){stop();if($("language").value!=="ar-EG")sound?.line("bye");return}
  sound?.unlock();
  if(!ready())return;
  if(!Recognition||!window.speechSynthesis)return warn("Voice chat needs a browser with speech recognition and playback. Try Chrome or Edge.");
  if($("prompt").value.trim())return warn("Save or send the current draft before starting voice chat.");
  active=true;setText("voice-caption","");state("starting","Starting microphone…");$("mic").disabled=true;toggle.setAttribute("aria-pressed","true");
  toggle.title="End voice chat";toggle.setAttribute("aria-label",toggle.title);
  panel.hidden=false;warn("");$("hangup").focus?.();
  if(!sound||$("language").value==="ar-EG")return listen();
  // Greet first, then open the microphone so Veyra does not hear itself.
  const id=++epoch;state("speaking","Veyra is speaking…");
  sound.line("ready").then(()=>{if(active&&id===epoch)listen()});
 };
 $("hangup").onclick=()=>{interrupt?.();stop();if($("language").value!=="ar-EG")sound?.line("bye")};
 // Tapping the orb skips the current reply and listens again.
 orb.onclick=()=>{if(active&&current==="speaking"){epoch++;sound?.hush();speechSynthesis.cancel();listen()}};
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&active){interrupt?.();stop()}});
 document.addEventListener("visibilitychange",()=>{if(document.hidden&&active)stop()});
 return {stop,get active(){return active},speak(text){
  if(!active)return;
  const id=++epoch;
  const language=$("language").value;
  const spoken=text.replace(/```[\s\S]*?```/g,language==="ar-EG"?" الكود في المحادثة. ":" Code is in the chat. ").replace(/[*_#`|>]/g,"").trim();
  state("speaking","Speaking… tap the orb to interrupt");
  let parts=spoken.match(/.{1,145}(?:\s+|$)|.{1,145}/gsu)||[];
  // Veyra's voice reads English; the browser's voice covers Arabic and any part it cannot.
  const own=sound&&language!=="ar-EG"&&!/[\u0600-\u06ff]/.test(spoken);
  async function natural(){
   const chunks=spoken.match(/[\s\S]{1,300}(?:[.!?]\s+|\s+|$)|[\s\S]{1,300}/g)||[];
   for(let i=0;i<chunks.length;i++){
    if(id!==epoch||!active)return;
    if(!await sound.say(chunks[i],()=>{if(id===epoch)setText("voice-caption",chunks[i])})){
     if(id!==epoch||!active)return;
     parts=chunks.slice(i).join("").match(/.{1,145}(?:\s+|$)|.{1,145}/gsu)||[];return next();
    }
   }
   if(id===epoch&&active){setText("voice-caption","");listen()}
  }
  function next(){
   if(id!==epoch||!active)return;
   if(!parts.length){setText("voice-caption","");return listen()}
   const u=new SpeechSynthesisUtterance(parts.shift());
   const v=bestVoice(language);if(v)u.voice=v;
   u.lang=v?.lang||language;u.onstart=()=>{if(id===epoch)setText("voice-caption",u.text)};u.onend=next;
   u.onerror=()=>{if(id===epoch)stop("Speech playback unavailable.")};
   try{speechSynthesis.speak(u)}catch{stop("Speech playback unavailable.")}
  }
  own?natural():next();
 }};
}
