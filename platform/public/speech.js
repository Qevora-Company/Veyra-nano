// One voice everywhere: audio made by Veyra's server, played through Web Audio so phones
// allow it after the first tap. Every call resolves false when it cannot play, and the
// caller then falls back to the browser's own voice.
let context,source,turn=0;
function audio(){
 const Context=window.AudioContext||window.webkitAudioContext;
 return Context?context||=new Context():null;
}
// Call from a click or key press: browsers keep sound locked until then.
export async function unlock(){
 const c=audio();if(!c)return false;
 if(c.state!=="running")await Promise.race([c.resume().catch(()=>{}),new Promise(r=>setTimeout(r,250))]);
 return c.state==="running";
}
// Loudness of the microphone, 0 to 1, so Veyra knows when you have stopped talking.
export function meter(stream){
 const c=audio();if(!c)return null;
 const input=c.createMediaStreamSource(stream),analyser=c.createAnalyser();analyser.fftSize=1024;input.connect(analyser);
 const data=new Uint8Array(analyser.fftSize);
 return {level(){analyser.getByteTimeDomainData(data);let sum=0;for(const v of data)sum+=((v-128)/128)**2;return Math.sqrt(sum/data.length)},close(){input.disconnect()}};
}
export function hush(){turn++;try{source?.stop()}catch{}source=null}
async function play(request,started){
 hush();const id=turn;
 try{
  if(!await unlock())return false;
  const response=await request();if(!response.ok)return false;
  const buffer=await context.decodeAudioData(await response.arrayBuffer());
  if(id!==turn)return true;
  await new Promise(done=>{source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);source.onended=done;started?.();source.start()});
  return true;
 }catch{return false}
}
// Fixed lines: welcome (sign-in screen), ready (voice chat starts), bye (voice chat ends).
export const COUNTS={welcome:12,ready:8,bye:4};
export function line(kind,started){
 let n=Math.floor(Math.random()*COUNTS[kind]);
 const last=Number(sessionStorage.getItem("voice-"+kind));if(n===last)n=(n+1)%COUNTS[kind];
 sessionStorage.setItem("voice-"+kind,n);
 return play(()=>fetch("/voice/"+kind+"/"+n),started);
}
// The server voice takes short pieces, cut at the end of a sentence where there is one.
export const pieces=(text,size=190)=>(text.match(new RegExp("[\\s\\S]{1,"+size+"}(?:[.!?\u061f\u060c,]\\s+|\\s+|$)|[\\s\\S]{1,"+size+"}","g"))||[]).map(x=>x.trim()).filter(Boolean);
export const say=(text,started)=>play(()=>fetch("/api/speech",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text})}),started);
