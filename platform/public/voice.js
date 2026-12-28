
export function voice({send,warn,ready,$,setText}){
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 const toggle=$("call");
 let active=false,recognizer,epoch=0;
 function stop(error=""){
  active=false;epoch++;
  recognizer?.abort();recognizer=null;
  window.speechSynthesis?.cancel();
  $("voice-state").hidden=true;toggle.setAttribute("aria-pressed","false");
  toggle.title="Start voice chat";toggle.setAttribute("aria-label",toggle.title);
  $("mic").disabled=false;warn(error);
 }
 function listen(){
  if(!active)return;
  const id=epoch;
  const r=recognizer=new Recognition();r.lang=$("language").value;
  let captured="";
  r.onstart=()=>{if(id===epoch)setText("voice-label","Listening…")};
  r.onresult=e=>{captured=e.results[0][0].transcript.trim()};
  r.onerror=e=>{if(id===epoch)stop("Voice input stopped ("+e.error+"). Check microphone permission or try a supported browser.")};
  r.onend=()=>{
   if(id!==epoch)return;
   if(!captured)return stop("No speech heard. Start voice chat to try again.");
   setText("voice-label","Waiting for a reply…");send(captured);
  };
  try{r.start()}catch{stop("Unable to start the microphone.")}
 }
 toggle.onclick=()=>{
  if(active)return stop();
  if(!ready())return;
  if(!Recognition||!window.speechSynthesis)return warn("Voice chat needs a browser with speech recognition and playback. Try Chrome or Edge.");
  if($("prompt").value.trim())return warn("Save or send the current draft before starting voice chat.");
  active=true;epoch++;setText("voice-label","Starting microphone…");$("mic").disabled=true;toggle.setAttribute("aria-pressed","true");
  toggle.title="End voice chat";toggle.setAttribute("aria-label",toggle.title);
  $("voice-state").hidden=false;warn("");listen()
 };
 $("hangup").onclick=()=>stop();
 document.addEventListener("visibilitychange",()=>{if(document.hidden&&active)stop()});
 return {stop,get active(){return active},speak(text){
  if(!active)return;
  const id=epoch;setText("voice-label","Speaking…");
  const language=$("language").value;
  const spoken=text.replace(/```[\s\S]*?```/g,language==="ar-EG"?" الكود في المحادثة. ":" Code is in the chat. ").replace(/[*_#`]/g,"").trim();
  const parts=spoken.match(/.{1,145}(?:\s+|$)|.{1,145}/gu)||[];
  function next(){
   if(id!==epoch||!active)return;
   if(!parts.length)return listen();
   const u=new SpeechSynthesisUtterance(parts.shift());
  u.lang=language;u.onend=next;
  u.onerror=()=>{if(id===epoch)stop("Speech playback unavailable.")};
   try{speechSynthesis.speak(u)}catch{stop("Speech playback unavailable.")}
  }
  next();
 }};
}
