// Motion-graphics videos: Veyra writes scenes as data, this draws them on a canvas and records them to a file.
const W=1280,H=720;
const num=(v,d,min=-4000,max=4000)=>Number.isFinite(+v)?Math.max(min,Math.min(max,+v)):d;
const color=(v,d)=>/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)?v:d;
const str=(v,max=160)=>typeof v==="string"||typeof v==="number"?String(v).slice(0,max):"";
const TYPES=["text","rect","circle","ring","line","bar","counter"];
// An answer cut off midway still plays: keep every finished scene and close the brackets.
function parse(text){
 try{return JSON.parse(text)}catch{}
 const stack=[];let quoted=false,cut=-1,closers="";
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==="\\")i++;else if(c==='"')quoted=false;continue}
  if(c==='"')quoted=true;else if(c==="{"||c==="[")stack.push(c==="{"?"}":"]");
  else if(c==="}"||c==="]"){stack.pop();if(stack.length>=1&&stack.length<=2){cut=i+1;closers=[...stack].reverse().join("")}}
 }
 try{return JSON.parse(text.slice(0,cut)+closers)}catch{return null}
}
export function readVideo(text){
 const data=parse(text.trim())||{};
 const scenes=(Array.isArray(data.scenes)?data.scenes:[]).slice(0,20).map(s=>({
  seconds:num(s?.seconds,3,1,12),
  background:(Array.isArray(s?.background)?s.background:[s?.background]).slice(0,3).map(c=>color(c,"#0b0d12")),
  effect:str(s?.effect,12),
  elements:(Array.isArray(s?.elements)?s.elements:[]).filter(e=>e&&TYPES.includes(e.type)).slice(0,40),
 }));
 return {name:str(data.name,60)||"Video",scenes,seconds:scenes.reduce((n,s)=>n+s.seconds,0)};
}
const clamp=v=>Math.max(0,Math.min(1,v));
const out=t=>1-(1-t)**3;
const back=t=>1+2.7*(t-1)**3+1.7*(t-1)**2;
// A fixed scatter, so every frame and every replay look the same.
const seed=n=>{const x=Math.sin(n*91.7)*43758.5;return x-Math.floor(x)};
function backdrop(g,scene,t){
 const [a,b=a,c]=scene.background,grad=g.createLinearGradient(0,0,W,H);
 grad.addColorStop(0,a);if(c){grad.addColorStop(.5,b);grad.addColorStop(1,c)}else grad.addColorStop(1,b);
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 g.save();
 if(scene.effect==="particles")for(let i=0;i<70;i++){
  const y=(seed(i)*H-t*(18+seed(i+9)*50))%H;g.globalAlpha=.12+seed(i+3)*.4;g.fillStyle="#fff";
  g.beginPath();g.arc(seed(i+5)*W+Math.sin(t+i)*14,y<0?y+H:y,1+seed(i+7)*3,0,7);g.fill();
 }
 if(scene.effect==="grid"){
  g.strokeStyle="#ffffff18";g.lineWidth=1;const shift=(t*30)%80;
  for(let x=shift-80;x<=W;x+=80){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke()}
  for(let y=shift-80;y<=H;y+=80){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke()}
 }
 if(scene.effect==="rings"){g.strokeStyle="#ffffff20";g.lineWidth=3;for(let i=0;i<6;i++){g.beginPath();g.arc(W/2,H/2,(t*90+i*140)%840,0,7);g.stroke()}}
 g.restore();
}
function box(g,x,y,w,h,r){g.beginPath();g.roundRect(x,y,w,h,Math.min(r,w/2,h/2))}
function fitted(g,text,max){
 const lines=[];
 for(const paragraph of text.split("\n")){
  let line="";
  for(const word of paragraph.split(" ")){const next=line?line+" "+word:word;if(line&&g.measureText(next).width>max){lines.push(line);line=word}else line=next}
  lines.push(line);
 }
 return lines.slice(0,8);
}
function element(g,e,t,length){
 const at=num(e.at,0,0,length),age=t-at;
 if(age<0)return;
 const p=clamp(age/num(e.duration,.7,.1,5)),k=out(p),enter=str(e.enter,8)||"fade";
 let x=num(e.x,W/2),y=num(e.y,H/2),scale=1,turn=num(e.rotate,0,-360,360)*Math.PI/180;
 g.save();
 g.globalAlpha=num(e.opacity,1,0,1)*(enter==="none"?1:clamp(p*1.6))*(e.until===undefined?1:clamp((num(e.until,length)-t)/.4));
 if(enter==="up")y+=(1-k)*90;if(enter==="down")y-=(1-k)*90;if(enter==="left")x+=(1-k)*220;if(enter==="right")x-=(1-k)*220;
 if(enter==="pop")scale=Math.max(.01,back(p));if(enter==="zoom")scale=1.8-.8*k;
 const loop=str(e.loop,8);
 if(loop==="float")y+=Math.sin(age*2)*10;if(loop==="pulse")scale*=1+Math.sin(age*4)*.04;if(loop==="spin")turn+=age;if(loop==="drift")x+=age*24;
 g.translate(x,y);g.rotate(turn);g.scale(scale,scale);
 const fill=color(e.color,"#ffffff");
 g.fillStyle=fill;g.strokeStyle=fill;
 if(e.glow){g.shadowColor=fill;g.shadowBlur=30}
 if(e.type==="text"||e.type==="counter"){
  const size=num(e.size,64,10,260);
  g.font=num(e.weight,700,100,900)+" "+size+"px 'Veyra Display',system-ui,sans-serif";g.textAlign="center";g.textBaseline="middle";
  let words=str(e.text);
  if(e.type==="counter")words=str(e.prefix,12)+Math.round(num(e.to,100,-1e12,1e12)*out(clamp(age/num(e.duration,1.6,.2,8)))).toLocaleString("en-US")+str(e.suffix,12);
  const lines=fitted(g,words,num(e.w,1100,100,W));
  let left=enter==="type"?Math.floor(age*28):Infinity;
  lines.forEach((line,i)=>{const part=line.slice(0,Math.max(0,left));left-=line.length;g.fillText(part,0,(i-(lines.length-1)/2)*size*1.18)});
 }else if(e.type==="rect"){
  let w=num(e.w,200,1,W*2),h=num(e.h,120,1,H*2);
  if(enter==="wipe")w=Math.max(1,w*k);
  box(g,-num(e.w,200,1,W*2)/2,-h/2,w,h,num(e.radius,0,0,400));g.fill();
 }else if(e.type==="circle"){g.beginPath();g.arc(0,0,num(e.r,60,1,900),0,7);g.fill()}
 else if(e.type==="ring"){g.lineWidth=num(e.width,10,1,200);g.beginPath();g.arc(0,0,num(e.r,120,1,900),-Math.PI/2,-Math.PI/2+(enter==="draw"?k:1)*Math.PI*2);g.stroke()}
 else if(e.type==="line"){
  const dx=num(e.x2,x+200)-num(e.x,W/2),dy=num(e.y2,y)-num(e.y,H/2),to=enter==="draw"?k:1;
  g.lineWidth=num(e.width,6,1,100);g.lineCap="round";g.beginPath();g.moveTo(0,0);g.lineTo(dx*to,dy*to);g.stroke();
 }else if(e.type==="bar"){
  const items=(Array.isArray(e.items)?e.items:[]).slice(0,10).map(i=>[str(i?.[0],18),num(i?.[1],0,0,1e12)]),top=Math.max(1,...items.map(i=>i[1]));
  const w=num(e.w,800,100,W),h=num(e.h,360,60,H),step=w/(items.length||1);
  g.textAlign="center";g.font="600 24px 'Veyra',system-ui,sans-serif";
  items.forEach(([label,value],i)=>{
   const grow=out(clamp((age-i*.12)/.9)),tall=(h-70)*value/top*grow,left=-w/2+i*step+step*.18;
   g.fillStyle=fill;box(g,left,h/2-36-tall,step*.64,tall,10);g.fill();
   g.fillStyle="#ffffff";g.fillText(label,left+step*.32,h/2-8);g.fillText(Math.round(value*grow).toLocaleString("en-US"),left+step*.32,h/2-52-tall);
  });
 }
 g.restore();
}
export function frameAt(g,video,time){
 let t=Math.max(0,Math.min(video.seconds-.001,time)),i=0;
 while(i<video.scenes.length-1&&t>=video.scenes[i].seconds){t-=video.scenes[i].seconds;i++}
 const scene=video.scenes[i];if(!scene){g.fillStyle="#0b0d12";g.fillRect(0,0,W,H);return}
 g.save();backdrop(g,scene,time);
 for(const e of scene.elements)element(g,e,t,scene.seconds);
 // Scenes fade through black into each other.
 const edge=Math.min(i?t/.35:1,i<video.scenes.length-1?(scene.seconds-t)/.35:1);
 if(edge<1){g.globalAlpha=1-clamp(edge);g.fillStyle="#000";g.fillRect(0,0,W,H)}
 g.restore();
}
// A player with play, scrub and record-to-file.
export function player(video){
 const root=document.createElement("div");root.className="player";
 const canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;canvas.setAttribute("role","img");canvas.setAttribute("aria-label",video.name+", "+Math.round(video.seconds)+" second animation");
 const g=canvas.getContext("2d"),bar=document.createElement("div"),play=document.createElement("button"),seek=document.createElement("input"),clock=document.createElement("small");
 play.type="button";play.className="tiny";seek.type="range";seek.min=0;seek.max=video.seconds;seek.step=.05;seek.setAttribute("aria-label","Position");
 bar.append(play,seek,clock);root.append(canvas,bar);
 let time=0,last=0,playing=!matchMedia("(prefers-reduced-motion:reduce)").matches,frame=0,done=null;
 const paint=()=>{frameAt(g,video,time);seek.value=time;clock.textContent=Math.floor(time)+" / "+Math.round(video.seconds)+" s";play.textContent=playing?"Pause":"Play"};
 function tick(now){
  frame=0;if(!canvas.isConnected&&!done)return;
  if(playing){time+=Math.min(100,now-(last||now))/1000;last=now;
   if(time>=video.seconds){if(done){playing=false;time=video.seconds;paint();done();return}time=0}
  }
  paint();if(playing)frame=requestAnimationFrame(tick);
 }
 const go=()=>{last=0;frame||=requestAnimationFrame(tick)};
 play.onclick=()=>{playing=!playing;go()};
 seek.oninput=()=>{playing=false;time=+seek.value;paint()};
 document.fonts?.ready.then(paint);paint();queueMicrotask(go);
 // Plays once from the start while recording; resolves with the file.
 const record=()=>new Promise((resolve,reject)=>{
  if(!window.MediaRecorder||!canvas.captureStream)return reject(Error("This browser cannot save video"));
  const type=["video/mp4;codecs=avc1","video/webm;codecs=vp9","video/webm"].find(t=>MediaRecorder.isTypeSupported(t));
  if(!type)return reject(Error("This browser cannot save video"));
  const recorder=new MediaRecorder(canvas.captureStream(30),{mimeType:type,videoBitsPerSecond:6e6}),chunks=[];
  recorder.ondataavailable=e=>chunks.push(e.data);
  recorder.onstop=()=>{done=null;resolve({blob:new Blob(chunks,{type:type.split(";")[0]}),ext:type.startsWith("video/mp4")?"mp4":"webm"})};
  time=0;playing=true;done=()=>setTimeout(()=>recorder.stop(),200);recorder.start();go();
 });
 return {root,record};
}
