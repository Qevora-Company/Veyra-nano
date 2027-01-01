// The welcome animation. Loose sparks are pulled together into the Veyra mark, it turns solid with
// a flash, turns once, and then flies to its place on the first screen while the app lands around it.
import {$,el} from "./shared.js";
import {mark} from "./kit/mark.js";
const SHAPES=[["#f4f6f8","25,0 60,0 0,60 0,25|68,0 112,0 93,19.6 48.6,19.6|0,68 19.6,48.6 19.6,93 0,112"],["#aeb7c4","120,8 120,52 100.4,71.6 100.4,27.4|8,120 27.4,100.4 71.6,100.4 52,120|120,60 120,95 95,120 60,120|43,25 87.3,25 71,42 52,42 42,52 42,71 25,87.3 25,43"],[null,"95,33 95,78 78,95 33,95 49.7,78.7 68.4,78.7 78.7,68.4 78.7,49"]];
const ease=k=>1-Math.pow(1-k,4),FORM=1050;
/** Points spread evenly over the mark, found by drawing it small and reading the pixels. */
function points(count,hot){
 const c=document.createElement("canvas"),g=c.getContext("2d",{willReadFrequently:true}),all=[];c.width=c.height=120;
 SHAPES.forEach(([color,shapes],n)=>{
  g.clearRect(0,0,120,120);g.fillStyle="#fff";
  for(const s of shapes.split("|")){g.beginPath();s.split(" ").forEach((p,i)=>g[i?"lineTo":"moveTo"](...p.split(",").map(Number)));g.fill()}
  const d=g.getImageData(0,0,120,120).data;
  for(let y=0;y<120;y+=1)for(let x=0;x<120;x+=1)if(d[(y*120+x)*4+3]>128)all.push([x/120-.5,y/120-.5,color||hot,n]);
 });
 for(let i=all.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[all[i],all[j]]=[all[j],all[i]]}
 return all.slice(0,count);
}
export async function play(home){
 const root=$("opening"),logo=$("logo"),spin=$("spin"),body=document.body,calm=document.documentElement.classList.contains("calm");
 root.hidden=false;body.classList.add("opening");root.style.opacity="";
 spin.replaceChildren(mark(true));$("name").replaceChildren(...[..."veyra"].map(c=>el("span",c)));$("by").style.opacity="";logo.style.opacity="";
 const done=()=>{root.hidden=true;body.classList.remove("opening","arriving");document.documentElement.dataset.opened="yes"};
 if(calm){body.classList.remove("opening");return done()}
 let over=false,skip;const skipped=new Promise(r=>skip=r);
 root.onpointerdown=()=>skip();const key=()=>skip();addEventListener("keydown",key,{once:true});
 const rest=ms=>Promise.race([new Promise(r=>setTimeout(r,ms)),skipped]);
 // Sparks
 const canvas=$("sparks"),g=canvas.getContext("2d"),ratio=Math.min(devicePixelRatio||1,2),W=innerWidth,H=innerHeight,hot=getComputedStyle(document.documentElement).getPropertyValue("--hot").trim()||"#ff3b4e";
 canvas.width=W*ratio;canvas.height=H*ratio;g.scale(ratio,ratio);
 const size=logo.offsetWidth,cx=W/2,cy=H*.42,far=Math.max(W,H)*.62;
 const sparks=points(W<700?1100:2100,hot).map(([x,y,color,n])=>{const a=Math.atan2(y,x)+(Math.random()-.5)*1.3,r=far*(.35+Math.random()*.8);return {x:x*size,y:y*size,a,r,color,wait:Math.random()*.32+n*.05,twist:1.6+Math.random()*1.9,s:.8+Math.random()*1.5}}).sort((a,b)=>a.color<b.color?-1:1);
 const start=performance.now();
 (function draw(now){
  if(over)return;
  const t=now-start;g.globalCompositeOperation="source-over";g.clearRect(0,0,W,H);g.globalCompositeOperation="lighter";let color="";
  for(const p of sparks){
   let x,y,alpha;
   const k=Math.max(0,Math.min(1,(t/FORM-p.wait)/(1-.42)));
   if(t<FORM+60){const e=ease(k),r=p.r*(1-e),a=p.a+p.twist*(1-e);x=cx+p.x*e+Math.cos(a)*r;y=cy+p.y*e+Math.sin(a)*r;alpha=Math.min(1,k*5)}
   else{const b=(t-FORM-60)/900;if(b>=1)continue;const d=1+ease(b)*p.twist*1.5;x=cx+p.x*d;y=cy+p.y*d+b*b*70;alpha=(1-b)*.85}
   if(alpha<=0)continue;
   if(color!==p.color)g.fillStyle=color=p.color;
   g.globalAlpha=alpha;g.fillRect(x,y,p.s,p.s);
  }
  if(t<FORM+1000)requestAnimationFrame(draw);else g.clearRect(0,0,W,H);
 })(start);
 await rest(FORM);
 // Solid, with a flash and two rings
 $("glow").animate([{opacity:0},{opacity:1,offset:.15},{opacity:.45}],{duration:1500,fill:"both"});
 logo.animate([{opacity:0,transform:"scale(1.28)",filter:"brightness(4) blur(5px)"},{opacity:1,transform:"scale(.97)",filter:"brightness(1.5) blur(0)",offset:.4},{opacity:1,transform:"none",filter:"none"}],{duration:620,easing:"cubic-bezier(.2,.8,.2,1)",fill:"both"});
 spin.animate([{transform:"rotateX(14deg) rotateY(-28deg)"},{transform:"rotateX(-8deg) rotateY(372deg)",offset:.85},{transform:"rotateX(0) rotateY(360deg)"}],{duration:1550,easing:"cubic-bezier(.35,.15,.2,1)",fill:"both"});
 for(const delay of [0,130]){const w=el("i",undefined,"wave");logo.append(w);w.animate([{opacity:.9,transform:"scale(.85)"},{opacity:0,transform:"scale("+(delay?4:3)+")"}],{duration:1050,delay,easing:"cubic-bezier(.1,.7,.3,1)"}).finished.then(()=>w.remove(),()=>{})}
 [...$("name").children].forEach((s,i)=>s.animate([{opacity:0,transform:"translateY(.8em) rotateX(-80deg)",filter:"blur(8px)"},{opacity:1,transform:"none",filter:"blur(0)"}],{duration:620,delay:260+i*62,easing:"cubic-bezier(.2,.9,.2,1)",fill:"both"}));
 $("by").animate([{opacity:0,transform:"translateY(10px)"},{opacity:1,transform:"none"}],{duration:500,delay:720,fill:"both"});
 await rest(1650);
 // Hand over: the mark travels to where the app shows it
 removeEventListener("keydown",key);await home.ready;
 body.classList.add("arriving");body.classList.remove("opening");
 const from=logo.getBoundingClientRect(),target=home.place(),to=target?.getBoundingClientRect();
 const fast={duration:640,easing:"cubic-bezier(.6,0,.15,1)",fill:"forwards"};
 for(const id of ["name","by","glow"])$(id).animate([{opacity:getComputedStyle($(id)).opacity},{opacity:0,transform:"translateY(-14px)"}],{duration:220,fill:"forwards"});
 if(to?.width){
  target.style.opacity="0";
  root.animate([{backgroundColor:"#07080b"},{backgroundColor:"#07080b00"}],{...fast,duration:460});
  await logo.animate([{transform:"none"},{transform:`translate(${to.left+to.width/2-from.left-from.width/2}px,${to.top+to.height/2-from.top-from.height/2}px) scale(${to.width/from.width})`}],{...fast,composite:"replace"}).finished.catch(()=>{});
  target.style.opacity="";
 }else await root.animate([{opacity:1},{opacity:0,transform:"scale(1.06)"}],{...fast,duration:420}).finished.catch(()=>{});
 over=true;for(const a of root.getAnimations({subtree:true}))a.cancel();root.hidden=true;
 await new Promise(r=>setTimeout(r,700));if(root.hidden)done();
}
