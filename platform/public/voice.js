// Hands-free conversation. The browser's speech recognition is used where it works; otherwise the
// recording is turned into text by Veyra's server.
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
 let current="",record=null,useRecorder=!Recognition;
 const canRecord=!!(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder);
 const state=(name,label)=>{current=name;panel.setAttribute("data-state",name);setText("voice-label",label)};
 function stop(error=""){
  if(!active&&!error)return;
  active=false;epoch++;sound?.hush();
  recognizer?.abort();recognizer=null;record?.cancel();
  window.speechSynthesis?.cancel();
  panel.hidden=true;toggle.setAttribute("aria-pressed","false");
  toggle.title="Start voice chat";toggle.setAttribute("aria-label",toggle.title);
  $("mic").disabled=false;warn(error);
 }
 const heard=text=>{setText("voice-caption",text);state("thinking","Thinking…");send(text)};
 // Some browsers offer speech recognition that hears nothing, so the second silence switches to recording.
 const silent=retried=>{
  if(!retried)return listen(true);
  if(!useRecorder&&canRecord){useRecorder=true;return listen(true)}
  stop("No speech heard. Start voice chat to try again.");
 };
 function listen(retried){
  if(!active)return;
  if(useRecorder)return listenByRecording(retried);
  const id=++epoch;
  const r=recognizer=new Recognition();r.lang=$("language").value;r.interimResults=true;
  let captured="";
  // Recognition that never starts gives no error either.
  const stuck=setTimeout(()=>{if(id===epoch&&canRecord){useRecorder=true;recognizer=null;r.abort();listen()}},4000);
  r.onstart=()=>{clearTimeout(stuck);if(id===epoch)state("listening","Listening…")};
  r.onresult=e=>{captured=[...e.results].map(x=>x[0].transcript).join("").trim();if(id===epoch)setText("voice-caption",captured)};
  r.onerror=e=>{
   clearTimeout(stuck);if(id!==epoch||e.error==="no-speech")return;
   if(canRecord&&e.error!=="aborted"){useRecorder=true;recognizer=null;return listen()}
   stop("Voice input stopped ("+e.error+"). Check microphone permission.");
  };
  r.onend=()=>{clearTimeout(stuck);if(id===epoch)captured?heard(captured):silent(retried)};
  try{r.start()}catch{if(canRecord){useRecorder=true;listen()}else stop("Unable to start the microphone.")}
 }
 // Records until a pause after speech, then asks the server for the words. Tapping the orb sends at once.
 async function listenByRecording(retried){
  const id=++epoch;state("starting","Starting microphone…");
  let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}
  catch{if(id===epoch)stop("Microphone access is blocked. Allow it in your browser and try again.");return}
  const release=()=>stream.getTracks().forEach(t=>t.stop());
  if(id!==epoch||!active)return release();
  const recorder=new MediaRecorder(stream),parts=[],level=sound?.meter(stream);
  const began=Date.now();let spoke=0,cancelled=false,watch=0;
  const finish=()=>{if(recorder.state!=="inactive")recorder.stop()};
  record={finish,cancel:()=>{cancelled=true;finish()}};
  recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data)};
  recorder.onstop=async()=>{
   clearInterval(watch);level?.close();release();record=null;orb.style.transform="";
   if(cancelled||id!==epoch||!active)return;
   if(level&&!spoke)return silent(retried);
   state("thinking","Writing down what you said…");
   const type=(recorder.mimeType||"audio/webm").split(";")[0];
   try{
    const language=$("language").value.slice(0,2);
    const response=await fetch("/api/transcribe?lang="+language,{method:"POST",headers:{"content-type":type},body:new Blob(parts,{type})});
    const data=await response.json();
    if(id!==epoch||!active)return;
    if(!response.ok)return stop(data.error?.message||"Voice input failed.");
    data.text?heard(data.text):silent(retried);
   }catch{if(id===epoch&&active)stop("Voice input failed. Check your connection.")}
  };
  recorder.start();state("listening","Listening… tap the orb when you are done");
  watch=setInterval(()=>{
   const volume=level?.level()||0,time=Date.now();
   orb.style.transform="scale("+(1+Math.min(volume*1.6,.22)).toFixed(3)+")";
   if(volume>.025)spoke=time;
   if(time-began>30000||spoke&&time-spoke>1400||level&&!spoke&&time-began>9000)finish();
  },90);
 }
 toggle.onclick=()=>{
  if(!active)useRecorder=!Recognition;
  if(active){stop();if($("language").value!=="ar-EG")sound?.line("bye");return}
  sound?.unlock();
  if(!ready())return;
  if(!Recognition&&!canRecord)return warn("This browser cannot use the microphone. Try Chrome, Edge, Safari or Firefox.");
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
 orb.onclick=()=>{
  if(active&&current==="listening")record?.finish();
  else if(active&&current==="speaking"){epoch++;sound?.hush();window.speechSynthesis?.cancel();listen()}
 };
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&active){interrupt?.();stop()}});
 document.addEventListener("visibilitychange",()=>{if(document.hidden&&active)stop()});
 // Switch between English and Arabic without leaving the conversation.
 const flip=$("voice-lang");
 const label=()=>{if(flip)flip.textContent=$("language").value==="ar-EG"?"Speaking Arabic · switch to English":"Speaking English · التبديل إلى العربية"};
 if(flip)flip.onclick=()=>{
  $("language").value=$("language").value==="ar-EG"?"en-US":"ar-EG";label();
  if(!active)return;
  epoch++;recognizer?.abort();recognizer=null;record?.cancel();sound?.hush();window.speechSynthesis?.cancel();setText("voice-caption","");listen();
 };
 $("language").addEventListener?.("change",label);label();
 return {stop,get active(){return active},speak(text){
  if(!active)return;
  const id=++epoch;
  const arabic=/[\u0600-\u06ff]/.test(text),language=arabic?"ar-EG":"en-US";
  let spoken=text.replace(/```[\s\S]*?```/g,arabic?" الكود في المحادثة. ":" Code is in the chat. ").replace(/\[\[[^\]]*\]\]|\[\d{1,2}\]|https?:\/\/\S+/g,"").replace(/[*_#`|>]/g,"").replace(/^[\s:-]{3,}$/gm,"").replace(/\n\s*\n+/g,"\n").trim();
  // A long answer is for reading; the first part is read out.
  if(spoken.length>700)spoken=spoken.slice(0,600).replace(/\s\S*$/,"")+(arabic?". الباقي في المحادثة.":". The rest is in the chat.");
  state("speaking","Speaking… tap the orb to interrupt");
  const done=()=>{if(id===epoch&&active){setText("voice-caption","");listen()}};
  // The browser's voice covers whatever the server's voice cannot.
  function browserSpeak(rest){
   let parts=rest.match(/.{1,145}(?:\s+|$)|.{1,145}/gsu)||[];
   const synth=window.speechSynthesis,v=bestVoice(language);
   // Without a voice for the language, leave the words on screen long enough to read.
   if(!synth||language==="ar-EG"&&synth.getVoices?.().length&&!v){
    setText("voice-caption",rest);return setTimeout(done,Math.min(1500+rest.length*45,9000));
   }
   function next(){
    if(id!==epoch||!active)return;
    if(!parts.length)return done();
    const u=new SpeechSynthesisUtterance(parts.shift());
    if(v)u.voice=v;
    u.lang=v?.lang||language;u.onstart=()=>{if(id===epoch)setText("voice-caption",u.text)};u.onend=next;
    u.onerror=e=>{if(id===epoch&&!/interrupted|canceled/.test(e?.error||"")){setText("voice-caption",rest);setTimeout(done,3000)}};
    try{synth.speak(u)}catch{done()}
   }
   next();
  }
  if(!sound)return browserSpeak(spoken);
  (async()=>{
   const chunks=sound.pieces?sound.pieces(spoken):[spoken];
   for(let i=0;i<chunks.length;i++){
    if(id!==epoch||!active)return;
    if(!await sound.say(chunks[i],()=>{if(id===epoch)setText("voice-caption",chunks[i])})){
     if(id===epoch&&active)browserSpeak(chunks.slice(i).join(" "));
     return;
    }
   }
   done();
  })();
 }};
}
