// The app around this page calls veyraReady() or veyraFail(text). This page answers through its
// title ("done", "retry 1", "retry 2"...), so it needs no bridge into the app.
const PARTS={
 outer:[["hi",-1,-1,"25,0 60,0 0,60 0,25",0],["hi",.9,-1.1,"68,0 112,0 93,19.6 48.6,19.6",.07],["hi",-1.1,.9,"0,68 19.6,48.6 19.6,93 0,112",.35],
  ["lo",1.1,-.9,"120,8 120,52 100.4,71.6 100.4,27.4",.14],["lo",-.9,1.1,"8,120 27.4,100.4 71.6,100.4 52,120",.28],["lo",1,1,"120,60 120,95 95,120 60,120",.21]],
 ring:[["ring",-.8,-.8,"43,25 87.3,25 71,42 52,42 42,52 42,71 25,87.3 25,43",.5],["ring2",-.8,-.8,"68,25 87.3,25 71,42 51,42",.5],["ring2",-.8,-.8,"25,68 42,51 42,71 25,87.3",.5]],
 core:[["red",.8,.8,"95,33 95,78 78,95 33,95 49.7,78.7 68.4,78.7 78.7,68.4 78.7,49",.68],["red2",.8,.8,"95,33 95,52.5 78.7,68.4 78.7,49",.68],["red2",.8,.8,"33,95 49.7,78.7 68.4,78.7 52.3,95",.68]]};
const $=id=>document.getElementById(id),NS="http://www.w3.org/2000/svg",calm=matchMedia("(prefers-reduced-motion:reduce)").matches;
for(const [name,z,depth] of [["outer",0,4],["ring",-16,3],["core",14,5]])for(let i=depth;i>=0;i--){
 const svg=document.createElementNS(NS,"svg");svg.setAttribute("viewBox","0 0 120 120");svg.setAttribute("class",(i?"side ":"face ")+name);svg.style.transform="translateZ("+(z-i*3)+"px)";
 for(const [c,x,y,points,delay] of PARTS[name]){const p=document.createElementNS(NS,"polygon");p.setAttribute("points",points);p.setAttribute("class",c);
  p.style.setProperty("--x",x);p.style.setProperty("--y",y);p.style.setProperty("--d",delay+"s");svg.append(p)}
 $("mark").append(svg);
}
[..."veyra"].forEach((letter,i)=>{const s=document.createElement("span");s.textContent=letter;s.style.setProperty("--i",i);$("word").append(s)});
$("ground").className="shut";document.body.classList.toggle("calm",calm);

// Steel shards are pulled into the centre while the mark builds, and thrown out when the core lights.
const canvas=$("shards"),g=canvas.getContext("2d"),born=performance.now(),HIT=1420;let shards=[],running=!calm;
function size(){const r=Math.min(devicePixelRatio||1,2);canvas.width=innerWidth*r;canvas.height=innerHeight*r;g.setTransform(r,0,0,r,0,0)}
addEventListener("resize",size);size();
for(let i=0;i<90;i++)shards.push({a:Math.random()*Math.PI*2,r:.35+Math.random()*.9,s:.6+Math.random()*.8,w:1+Math.random()*2,red:Math.random()<.22});
function frame(now){
 if(!running)return;
 const t=now-born,cx=innerWidth/2,cy=innerHeight*.44,R=Math.max(innerWidth,innerHeight)*.7;g.clearRect(0,0,innerWidth,innerHeight);
 for(const p of shards){
  let r,a,len;
  if(t<HIT){const k=Math.min(1,t/HIT*p.s*1.15);r=p.r*R*(1-k*k)+4;a=Math.min(1,t/300)*(1-k*.4);len=8+60*k*(1-k)*p.s}
  else{const k=Math.min(1,(t-HIT)/1100);r=(1-Math.pow(1-k,3))*p.r*R;a=(1-k)*.9;len=26*(1-k)}
  if(a<=0)continue;
  const x=Math.cos(p.a),y=Math.sin(p.a);g.globalAlpha=a;g.strokeStyle=p.red?"#ff5263":"#c3cad4";g.lineWidth=p.w;g.beginPath();g.moveTo(cx+x*r,cy+y*r);g.lineTo(cx+x*(r+len),cy+y*(r+len));g.stroke();
 }
 if(t<HIT+1100)requestAnimationFrame(frame);else g.clearRect(0,0,innerWidth,innerHeight);
}
if(running)requestAnimationFrame(frame);

const LENGTH=calm?500:2650;let ready=false,shown=false,left=false,tries=0;
if(!calm)setTimeout(()=>$("ground").classList.add("lit"),HIT);
function introOver(){if(shown)return;shown=true;if(ready)leave();else document.body.classList.add("waiting")}
setTimeout(introOver,LENGTH);
// A tap or key skips to the end of the opening, but never past a site that isn't ready.
const skip=()=>{if(ready)introOver()};addEventListener("pointerdown",skip);addEventListener("keydown",skip);

function leave(){
 if(left)return;left=true;running=false;canvas.remove();document.body.classList.remove("waiting");
 const ground=$("ground");
 if(calm){document.body.animate([{opacity:1},{opacity:0}],{duration:200,fill:"forwards"}).finished.then(()=>document.title="done");return}
 ground.className="";
 for(const id of ["word","by"])$(id).animate([{opacity:1},{opacity:0,transform:"translateY(18px)"}],{duration:200,fill:"forwards"});
 // Fly through the opening in the mark.
 $("lens").animate([{transform:"none"},{transform:"scale(.9)",offset:.2,easing:"cubic-bezier(.6,0,.9,.5)"},{transform:"scale(11) rotateZ(24deg)",opacity:1,offset:.9},{transform:"scale(15) rotateZ(30deg)",opacity:0}],{duration:820,fill:"forwards"});
 const start=performance.now(),far=Math.hypot(innerWidth/2,innerHeight*.56)+40;
 (function open(now){
  const k=Math.max(0,Math.min(1,((now||start)-start-180)/620));ground.style.setProperty("--hole",(k*k*k*far).toFixed(1)+"px");
  if(k<1)requestAnimationFrame(open);
 })();
 // A timer, not the last frame: frames stop while the window is hidden.
 setTimeout(()=>document.title="done",840);
}
window.veyraReady=()=>{ready=true;$("trouble").hidden=true;if(shown)leave()};
window.veyraFail=text=>{if(left)return;$("why").textContent=text;$("trouble").hidden=false};
$("retry").onclick=()=>{$("trouble").hidden=true;document.title="retry "+ ++tries};
