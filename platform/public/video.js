// Motion-graphics videos: Veyra writes scenes as data, this draws them on a canvas and records them to a file.
const W=1280,H=720;
const num=(v,d,min=-4000,max=4000)=>Number.isFinite(+v)?Math.max(min,Math.min(max,+v)):d;
const color=(v,d)=>/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)?v:d;
const str=(v,max=160)=>typeof v==="string"||typeof v==="number"?String(v).slice(0,max):"";
const TYPES=["text","rect","circle","ring","line","bar","counter","star","polygon","donut","burst","card","bubble","code","cursor","browser","photo"];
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
  effect:str(s?.effect,12)||"aurora",camera:str(s?.camera,8)||"zoom",transition:str(s?.transition,8),
  elements:(Array.isArray(s?.elements)?s.elements:[]).filter(e=>e&&TYPES.includes(e.type)).slice(0,40),
 }));
 return {name:str(data.name,60)||"Video",scenes,seconds:scenes.reduce((n,s)=>n+s.seconds,0)};
}
const clamp=v=>Math.max(0,Math.min(1,v));
const out=t=>1-(1-t)**3;
const back=t=>1+2.7*(t-1)**3+1.7*(t-1)**2;
// Overshoots a little and settles, like a spring.
const spring=t=>t>=1?1:1-Math.exp(-6*t)*Math.cos(8*t);
const light=c=>{const x=c.length===4?[...c.slice(1)].map(d=>d+d):c.slice(1,7).match(/../g);return x.reduce((n,d,i)=>n+parseInt(d,16)*[.3,.59,.11][i],0)>150};
const SANS="'Veyra',system-ui,sans-serif",SERIF="Georgia,'Times New Roman',serif",MONO="ui-monospace,Menlo,Consolas,monospace";
// Real screenshots and photos, fetched through Veyra. The free browser takes one page every ten seconds,
// so pages are asked for one at a time and a busy answer is tried again.
const assets=new Map();let pages=Promise.resolve();
const assetKey=e=>e.type==="browser"?(str(e.url,600)?"url="+encodeURIComponent(str(e.url,600)):""):e.type==="photo"?(str(e.query,80)?"photo="+encodeURIComponent(str(e.query,80)):""):"";
async function ask(key){
 for(let tries=0;tries<6;tries++){
  const response=await fetch("/api/look?"+key),data=await response.json();
  if(response.status===429&&/busy/i.test(data.error?.message)){await new Promise(r=>setTimeout(r,11000));continue}
  return {response,data};
 }
 throw Error("busy");
}
// A browser element may aim at a button to click, or a heading to show.
const aimOf=e=>str(e.click,60)?"click:"+str(e.click,60):str(e.show,60)?"show:"+str(e.show,60):"";
// Finds it on the page and, for a click, opens the page it leads to.
async function follow(key,aim,act){
 try{
  const click=aim.startsWith("click:"),{data}=await ask(key+"&spots=1"),want=aim.slice(aim.indexOf(":")+1).toLowerCase(),has=(data.spots||[]).filter(s=>s.text.toLowerCase().includes(want)||want.includes(s.text.toLowerCase())&&s.text.length>3);
  has.sort((a,b)=>(b.text.toLowerCase()===want)-(a.text.toLowerCase()===want)||Boolean(a.heading)-Boolean(b.heading)||a.y-b.y);
  if(!click)has.sort((a,b)=>Boolean(b.heading)-Boolean(a.heading));
  act.spot=has[0];
  if(click&&act.spot?.href){const next="url="+encodeURIComponent(act.spot.href);let page=assets.get(next);if(!page){assets.set(next,page={});await fetchAsset(next,page)}act.page=page;act.address=act.spot.href}
 }catch{}
}
async function fetchAsset(key,asset){
 for(let tries=0;tries<1;tries++){
  try{
   const {response,data}=await ask(key);
   if(!response.ok){asset.why=data.error?.message;break}
   const img=new Image();img.src=data.image;await img.decode();Object.assign(asset,{img,credit:data.credit});return;
  }catch{break}
 }
 asset.failed=true;
}
export function loadAssets(video,changed){
 return Promise.all(video.scenes.flatMap(s=>s.elements).map(e=>{
  const key=assetKey(e);if(!key)return;
  let asset=assets.get(key);
  if(!asset){
   assets.set(key,asset={});
   if(e.type==="browser")asset.done=pages=pages.then(()=>fetchAsset(key,asset));else asset.done=fetchAsset(key,asset);
  }
  const aim=e.type==="browser"&&aimOf(e);
  if(aim&&!asset.acts?.[aim]){
   const act=(asset.acts||={})[aim]={};
   asset.done=pages=pages.then(()=>follow(key,aim,act));
  }
  return asset.done.then(()=>changed?.());
 }));
}
const ease=t=>t<.5?4*t*t*t:1-(-2*t+2)**3/2;
// A browser window showing the real page: the address is typed, the page loads, then it scrolls or zooms.
const clean=url=>url.replace(/^https?:\/\//,"").replace(/\/$/,"");
// A mouse wheel moves a page in flicks with a pause between them.
const flicks=(t,n=3)=>t>=1?1:(Math.floor(t*n)+ease(clamp((t*n%1)*1.5)))/n;
function browser(g,e,age,length){
 const w=num(e.w,1000,320,1260),h=num(e.h,600,200,710),bar=58,top=-h/2,left=-w/2,view=h-bar;
 let address=clean(str(e.url,600)),asset=assets.get(assetKey(e))||{};
 const act=asset.acts?.[aimOf(e)],target=act?.spot,spot=aimOf(e).startsWith("click:")?target:null,shown=spot?null:target;
 // The click comes a little past half way; the next page then loads in the same window.
 const press=Math.max(3.2,Math.min(length*.55,length-2.2)),went=spot&&age>press+.25&&act.page?.img;
 if(went){asset=act.page;address=clean(act.address)}
 const host=address.split("/")[0],since=went?age-press-.25:age;
 g.shadowColor="#00000055";g.shadowBlur=50;g.shadowOffsetY=22;g.fillStyle="#ffffff";box(g,left,top,w,h,16);g.fill();g.shadowColor="transparent";
 g.save();box(g,left,top,w,h,16);g.clip();
 g.fillStyle="#eceef2";g.fillRect(left,top,w,bar);
 ["#ff5f57","#febc2e","#28c840"].forEach((c,i)=>{g.fillStyle=c;g.beginPath();g.arc(left+24+i*22,top+bar/2,7,0,7);g.fill()});
 g.fillStyle="#ffffff";box(g,left+100,top+12,w-130,bar-24,17);g.fill();
 const typed=went?address:address.slice(0,Math.floor(age*Math.max(18,address.length/1.1)));
 g.fillStyle="#3c4049";g.font="500 19px "+SANS;g.textAlign="left";g.textBaseline="middle";g.fillText(typed,left+120,top+bar/2+1,w-170);
 const ready=went?clamp(since/.35):clamp((age-1.25)/.35),loading=went?clamp(since/.5):spot&&age>press?.4:clamp((age-1)/.6);
 let pointer=null;
 if(asset.img&&ready>0){
  const img=asset.img,src=img.width*view/w,most=Math.max(0,img.height-src);
  let x=0,y=0,span=img.width;
  if(went)y=e.scroll?Math.min(most,src*1.2)*flicks(clamp((since-1)/Math.max(1.2,length-press-1.5)),2):0;
  else if(spot){
   // Scroll until the button is comfortably in view, then go to it.
   y=Math.max(0,Math.min(most,spot.y+spot.h/2-src*.55))*flicks(clamp((age-1.8)/Math.max(.8,press-2.9)),2);
  }else if(shown){
   // Scroll to the named section, then lean in on it.
   y=Math.max(0,Math.min(most,shown.y-src*.2))*flicks(clamp((age-1.8)/1.8),3);
   const k=ease(clamp((age-3.6)/1.6));span=img.width*(1-.2*k);
   x=Math.max(0,Math.min(img.width-span,shown.x+shown.w/2-span/2))*k;y+=Math.max(0,Math.min(img.height-y-span*view/w,(shown.y-y)*.12))*k;
  }else if(e.scroll)y=Math.min(most,src*3)*flicks(clamp((age-2)/Math.max(1,length-2.6)),4);
  if(Array.isArray(e.focus)&&!target){
   // Fractions of the first screen, which is 1280 by 800.
   const screen=img.width*.625,[fx,fy,fw,fh]=[0,1,2,3].map(i=>num(e.focus[i],i<2?0:1,0,1)),to=Math.max(.2,fw,fh*screen/src*.9)*img.width,k=ease(clamp((age-1.9)/1.2));
   span=img.width+(Math.min(img.width,to)-img.width)*k;
   x=Math.max(0,Math.min(img.width-span,(fx+fw/2)*img.width-span/2))*k;
   y+=(Math.max(0,Math.min(img.height-span*view/w,(fy+fh/2)*screen-span*view/w/2))-y)*k;
  }
  const tall=Math.min(img.height-y,span*view/w),scale=w/span,base=g.globalAlpha;g.globalAlpha=base*ready;
  g.drawImage(img,x,y,span,tall,left,top+bar,w,tall*scale);
  g.globalAlpha=base;
  if(spot&&!went){
   const bx=left+(spot.x-x)*scale,by=top+bar+(spot.y-y)*scale,k=ease(clamp((age-press+1.1)/1))
   if(k>=1){g.strokeStyle="#3a7bff";g.lineWidth=3;box(g,bx-5,by-5,spot.w*scale+10,spot.h*scale+10,10);g.stroke()}
   if(age>press-1.4)pointer={x:left+w*.86+(bx+spot.w*scale*.55-left-w*.86)*k,y:top+h*.9+(by+spot.h*scale*.6-top-h*.9)*k};
  }
 }else{
  g.fillStyle="#e6e8ec";for(const [fx,fy,fw,fh] of [[.06,.1,.5,.09],[.06,.25,.7,.04],[.06,.33,.62,.04],[.06,.48,.27,.36],[.37,.48,.27,.36],[.68,.48,.26,.36]]){box(g,left+w*fx,top+bar+view*fy,w*fw,view*fh,10);g.fill()}
  g.fillStyle="#5b606b";g.textAlign="center";g.font="600 22px "+SANS;
  if(asset.failed)g.fillText(asset.why||"Couldn’t open "+host,0,top+bar+view*.42,w-40);
  else if(age>1)g.fillText("Opening "+host+"…",0,top+bar+view*.42,w-40);
 }
 if(loading>0&&loading<1){g.fillStyle="#3a7bff";g.fillRect(left,top+bar-3,w*loading,3)}
 if(pointer){
  const down=age-press;
  if(down>0&&down<.5){g.fillStyle="rgba(58,123,255,"+(.5-down)+")";g.beginPath();g.arc(pointer.x,pointer.y,8+down*90,0,7);g.fill()}
  g.translate(pointer.x,pointer.y);g.scale(down>0&&down<.18?.85:1,down>0&&down<.18?.85:1);
  g.beginPath();g.moveTo(0,0);g.lineTo(0,30);g.lineTo(8,23);g.lineTo(13,35);g.lineTo(19,32);g.lineTo(14,21);g.lineTo(24,21);g.closePath();
  g.fillStyle="#fff";g.strokeStyle="#111";g.lineWidth=2;g.fill();g.stroke();
 }
 g.restore();
}
// A real photograph, slowly moving, with its credit.
function photo(g,e,age,length){
 const w=num(e.w,560,80,W*1.2),h=num(e.h,400,80,H*1.2),asset=assets.get(assetKey(e))||{},radius=num(e.radius,18,0,400);
 g.save();box(g,-w/2,-h/2,w,h,radius);g.fillStyle="#d9d4cb";g.fill();g.clip();
 if(asset.img){
  const img=asset.img,grow=1.02+.1*clamp(age/length),scale=Math.max(w/img.width,h/img.height)*grow;
  g.drawImage(img,-img.width*scale/2,-img.height*scale/2,img.width*scale,img.height*scale);
  if(asset.credit){g.font="500 13px "+SANS;g.textAlign="right";g.textBaseline="bottom";g.fillStyle="#000000a0";const wide=Math.min(w,g.measureText(asset.credit).width+16);g.fillRect(w/2-wide,h/2-22,wide,22);g.fillStyle="#fff";g.fillText(asset.credit,w/2-8,h/2-4,w-16)}
 }
 g.restore();
}
// A fixed scatter, so every frame and every replay look the same.
const seed=n=>{const x=Math.sin(n*91.7)*43758.5;return x-Math.floor(x)};
// The scene's own accent: its first strongly coloured element, else the brand red.
function accentOf(scene){
 const hit=scene.elements.map(e=>color(e.color,"")).find(c=>c.length===7&&Math.max(...[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)))-Math.min(...[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)))>90);
 return hit||"#e4182b";
}
function backdrop(g,scene,t){
 const [a,b=a,c]=scene.background,grad=g.createLinearGradient(0,0,W,H);
 grad.addColorStop(0,a);if(c){grad.addColorStop(.5,b);grad.addColorStop(1,c)}else grad.addColorStop(1,b);
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 g.save();
 const accent=accentOf(scene);
 if(scene.effect==="blobs")for(let i=0;i<4;i++){
  const r=150+seed(i+2)*150,x=W*(i%2?.88:.1)+Math.sin(t*.45+i*2)*60,y=H*(i<2?.14:.88)+Math.cos(t*.35+i)*50;
  g.beginPath();for(let k=0;k<=40;k++){const a=k/40*Math.PI*2,d=r*(1+.13*Math.sin(a*3+t*.9+i)+.08*Math.sin(a*5-t*.7));g.lineTo(x+Math.cos(a)*d,y+Math.sin(a)*d)}
  g.fillStyle=(i%2?accent:"#e9b949")+(light(a)?"33":"26");g.fill();
 }
 if(scene.effect==="aurora")for(let i=0;i<4;i++){
  const x=W*(.15+.7*seed(i+1))+Math.sin(t*.5+i*2)*220,y=H*(.2+.6*seed(i+4))+Math.cos(t*.4+i)*140,glow=g.createRadialGradient(x,y,0,x,y,430);
  glow.addColorStop(0,(i%2?accent:"#3a5bff")+"55");glow.addColorStop(1,"#00000000");g.fillStyle=glow;g.fillRect(0,0,W,H);
 }
 if(scene.effect==="stars")for(let i=0;i<150;i++){const d=.3+seed(i+2),x=((seed(i)*W-t*30*d)%W+W)%W;g.globalAlpha=.25+.55*Math.abs(Math.sin(t*2+i));g.fillStyle="#fff";g.fillRect(x,seed(i+8)*H,d*2.4,d*2.4)}
 if(scene.effect==="waves")for(let i=0;i<4;i++){g.beginPath();g.moveTo(0,H);for(let x=0;x<=W;x+=32)g.lineTo(x,H*.66+i*48+Math.sin(x/180+t*(1.1+i*.3)+i)*(34-i*4));g.lineTo(W,H);g.fillStyle=accent+"2e";g.fill()}
 if(scene.effect==="bokeh")for(let i=0;i<22;i++){const r=20+seed(i)*70,y=((seed(i+6)*H-t*(10+seed(i)*30))%(H+200)+H+200)%(H+200)-100;g.globalAlpha=.07+seed(i+2)*.1;g.fillStyle=i%3?"#fff":accent;g.beginPath();g.arc(seed(i+3)*W,y,r,0,7);g.fill()}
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
 g.globalAlpha=num(e.opacity,1,0,1)*(enter==="none"||enter==="words"?1:clamp(p*1.6))*(e.until===undefined?1:clamp((num(e.until,length)-t)/.4));
 const rest=1-spring(p);
 if(enter==="up")y+=rest*90;if(enter==="down")y-=rest*90;if(enter==="left")x+=rest*220;if(enter==="right")x-=rest*220;
 if(enter==="pop")scale=Math.max(.01,spring(p));if(enter==="zoom")scale=1.8-.8*k;
 const loop=str(e.loop,8);
 if(loop==="float")y+=Math.sin(age*2)*10;if(loop==="pulse")scale*=1+Math.sin(age*4)*.04;if(loop==="spin")turn+=age;if(loop==="drift")x+=age*24;
 g.translate(x,y);g.rotate(turn);g.scale(scale,scale);
 const fill=color(e.color,"#ffffff");
 g.fillStyle=fill;g.strokeStyle=fill;
 if(e.glow){g.shadowColor=fill;g.shadowBlur=30}
 if(e.type==="text"||e.type==="counter"){
  const size=num(e.size,64,10,260);
  g.font=num(e.weight,700,100,900)+" "+size+"px "+(e.font==="serif"?SERIF:"'Veyra Display',system-ui,sans-serif");g.textAlign="center";g.textBaseline="middle";
  let words=str(e.text);
  if(e.type==="counter")words=str(e.prefix,12)+Math.round(num(e.to,100,-1e12,1e12)*out(clamp(age/num(e.duration,1.6,.2,8)))).toLocaleString("en-US")+str(e.suffix,12);
  const lines=fitted(g,words,num(e.w,1100,100,W)),wide=Math.max(1,...lines.map(line=>g.measureText(line).width)),step=size*1.18,at_=i=>(i-(lines.length-1)/2)*step;
  if(color(e.highlight,"")){g.fillStyle=e.highlight;lines.forEach((line,i)=>{const w=(g.measureText(line).width+size*.5)*out(clamp(age/.6));box(g,-(g.measureText(line).width+size*.5)/2,at_(i)-size*.62,w,size*1.2,size*.14);g.fill()});g.fillStyle=fill}
  if(Array.isArray(e.gradient)){const shade=g.createLinearGradient(-wide/2,0,wide/2,0);e.gradient.slice(0,4).forEach((c,i,a)=>shade.addColorStop(a.length>1?i/(a.length-1):0,color(c,fill)));g.fillStyle=shade}
  if(enter==="words"){
   // Each word springs up after the one before it.
   let n=0;g.textAlign="left";
   lines.forEach((line,i)=>{let left=-g.measureText(line).width/2;for(const word of line.split(" ")){const q=clamp((age-n++*.14)/.5);g.save();g.globalAlpha*=clamp(q*2);g.translate(left,at_(i)+(1-back(q||.001))*60);g.fillText(word,0,0);g.restore();left+=g.measureText(word+" ").width}});
  }else{
   let left=enter==="type"?Math.floor(age*28):Infinity;
   lines.forEach((line,i)=>{const part=line.slice(0,Math.max(0,left));left-=line.length;g.fillText(part,0,at_(i))});
  }
  if(color(e.underline,"")){
   // A hand-drawn stroke runs under the last line once the words have arrived.
   const end=g.measureText(lines.at(-1)).width/2,y0=at_(lines.length-1)+size*.62,u=out(clamp((age-.6)/.6));
   if(u>0){g.strokeStyle=e.underline;g.lineWidth=Math.max(4,size*.09);g.lineCap="round";g.beginPath();for(let s=0;s<=u+.001;s+=.04)g.lineTo(-end+s*end*2,y0+Math.sin(s*Math.PI)*-size*.1+Math.sin(s*9)*2);g.stroke()}
  }
 }else if(e.type==="browser")browser(g,e,age,Math.max(1,length-at));
 else if(e.type==="photo")photo(g,e,age,Math.max(1,length-at));
 else if(e.type==="card"){
  const w=num(e.w,380,160,1200),h=num(e.h,220,90,640),paper=color(e.background,"#ffffff"),ink=light(paper)?"#1f1e1d":"#ffffff";
  g.shadowColor="#00000033";g.shadowBlur=40;g.shadowOffsetY=16;g.fillStyle=paper;box(g,-w/2,-h/2,w,h,22);g.fill();g.shadowColor="transparent";
  g.fillStyle=color(e.color,"#d97757");g.beginPath();g.arc(-w/2+38,-h/2+42,10,0,7);g.fill();
  g.fillStyle=ink;g.textAlign="left";g.textBaseline="middle";g.font="700 28px "+SANS;g.fillText(str(e.title,60),-w/2+60,-h/2+43,w-84);
  g.font="400 22px "+SANS;const base=g.globalAlpha;
  fitted(g,str(e.text,240),w-60).slice(0,Math.floor((h-100)/32)+1).forEach((line,i)=>{g.globalAlpha=base*clamp((age-.3-i*.15)/.3)*.8;g.fillText(line,-w/2+30,-h/2+92+i*32)});
 }else if(e.type==="bubble"){
  const mine=e.side==="right",paper=color(e.color,mine?"#d97757":"#ffffff"),said=str(e.text,200),size=num(e.size,32,18,60);
  g.font="500 "+size+"px "+SANS;g.textAlign="left";g.textBaseline="middle";
  const lines=fitted(g,said,num(e.w,620,200,1000)),w=Math.max(120,...lines.map(line=>g.measureText(line).width))+48,h=lines.length*size*1.35+30;
  g.shadowColor="#00000026";g.shadowBlur=24;g.shadowOffsetY=8;g.fillStyle=paper;box(g,-w/2,-h/2,w,h,26);g.fill();g.shadowColor="transparent";
  g.fillStyle=light(paper)?"#1f1e1d":"#ffffff";
  // Three dots think for a moment, then the words are typed.
  if(age<.7)for(let i=0;i<3;i++){g.beginPath();g.arc(-22+i*22,Math.sin(age*9-i)*5,6,0,7);g.fill()}
  else{let left=Math.floor((age-.7)*36);lines.forEach((line,i)=>{g.fillText(line.slice(0,Math.max(0,left)),-w/2+24,-h/2+15+size*.68+i*size*1.35);left-=line.length})}
 }else if(e.type==="code"){
  const lines=str(e.text,700).split("\n").slice(0,14),w=num(e.w,760,240,1200),h=lines.length*32+84;
  g.shadowColor="#00000040";g.shadowBlur=40;g.shadowOffsetY=16;g.fillStyle="#1f1e1d";box(g,-w/2,-h/2,w,h,18);g.fill();g.shadowColor="transparent";
  ["#ff5f57","#febc2e","#28c840"].forEach((c,i)=>{g.fillStyle=c;g.beginPath();g.arc(-w/2+28+i*22,-h/2+26,7,0,7);g.fill()});
  g.fillStyle="#f5f0e8";g.font="400 22px "+MONO;g.textAlign="left";g.textBaseline="middle";
  let left=Math.floor(age*45),row=0;
  for(const line of lines){if(left<0)break;const part=line.slice(0,left);g.fillText(part,-w/2+28,-h/2+68+row*32,w-56);if(left<=line.length&&Math.sin(age*10)>0)g.fillRect(-w/2+30+Math.min(g.measureText(part).width,w-60),-h/2+57+row*32,11,22);left-=line.length+1;row++}
 }else if(e.type==="cursor"){
  // Glides to its target and clicks.
  const move=out(clamp(age/num(e.duration,1.1,.2,5))),dx=(num(e.x2,x)-num(e.x,W/2))*move,dy=(num(e.y2,y)-num(e.y,H/2))*move,click=clamp((age-num(e.duration,1.1,.2,5))/.5);
  g.translate(dx,dy);
  if(click>0&&click<1){const base=g.globalAlpha;g.globalAlpha=base*(1-click);g.lineWidth=5;g.strokeStyle=color(e.color,"#d97757");g.beginPath();g.arc(0,0,12+click*50,0,7);g.stroke();g.globalAlpha=base}
  g.beginPath();[[0,0],[0,38],[10,29],[17,45],[25,41],[18,26],[31,26]].forEach(([a,b],i)=>i?g.lineTo(a,b):g.moveTo(a,b));g.closePath();
  g.fillStyle="#ffffff";g.strokeStyle="#1f1e1d";g.lineWidth=3;g.fill();g.stroke();
 }else if(e.type==="rect"){
  let w=num(e.w,200,1,W*2),h=num(e.h,120,1,H*2);
  if(enter==="wipe")w=Math.max(1,w*k);
  box(g,-num(e.w,200,1,W*2)/2,-h/2,w,h,num(e.radius,0,0,400));g.fill();
 }else if(e.type==="star"||e.type==="polygon"){
  const r=num(e.r,90,2,900),sides=Math.round(num(e.sides,e.type==="star"?5:6,3,24)),points=e.type==="star"?sides*2:sides;
  g.beginPath();for(let i=0;i<points;i++){const a=i/points*Math.PI*2-Math.PI/2,d=e.type==="star"&&i%2?r*.45:r;g.lineTo(Math.cos(a)*d,Math.sin(a)*d)}g.closePath();g.fill();
 }else if(e.type==="donut"){
  const r=num(e.r,140,20,400),part=num(e.value,75,0,100)/100*out(clamp(age/1.4));
  g.lineWidth=r*.24;g.lineCap="round";g.strokeStyle="#ffffff1f";g.beginPath();g.arc(0,0,r,0,7);g.stroke();
  g.strokeStyle=fill;g.beginPath();g.arc(0,0,r,-Math.PI/2,-Math.PI/2+part*Math.PI*2);g.stroke();
  g.fillStyle="#fff";g.textAlign="center";g.textBaseline="middle";g.font="800 "+Math.round(r*.45)+"px 'Veyra Display',system-ui,sans-serif";g.fillText(Math.round(part*100)+"%",0,0);
 }else if(e.type==="burst"){
  // Confetti thrown from one point.
  const s=clamp(age/1.8),reach=num(e.r,320,40,900),base=g.globalAlpha;
  for(let i=0;i<60;i++){const a=seed(i)*Math.PI*2,d=out(s)*reach*(.35+seed(i+1)*.65);g.globalAlpha=base*(1-s);g.fillStyle=i%3===0?"#ffffff":i%3===1?fill:"#ffc53d";g.save();g.translate(Math.cos(a)*d,Math.sin(a)*d+s*s*160);g.rotate(a+age*6);g.fillRect(-7,-3,14,6);g.restore()}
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
 // A slow camera move keeps every scene alive.
 const q=t/scene.seconds;
 g.save();
 if(scene.camera!=="still"){const zoom=scene.camera==="pan"?1.06:1+.07*q;g.translate(W/2+(scene.camera==="pan"?(q-.5)*-50:0),H/2);g.scale(zoom,zoom);g.translate(-W/2,-H/2)}
 for(const e of scene.elements)element(g,e,t,scene.seconds);
 g.restore();
 const shade=g.createRadialGradient(W/2,H/2,H*.45,W/2,H/2,W*.68);shade.addColorStop(0,"#00000000");shade.addColorStop(1,light(scene.background[0])?"#00000012":"#00000066");g.fillStyle=shade;g.fillRect(0,0,W,H);
 // Between scenes a slanted band in the accent colour sweeps across, or a short fade.
 const cover=Math.max(i?1-t/.45:0,i<video.scenes.length-1?1-(scene.seconds-t)/.45:0);
 if(cover>0){
  const kind=scene.transition||(i%2?"fade":"wipe");
  if(kind==="fade"){g.globalAlpha=clamp(cover);g.fillStyle="#000";g.fillRect(0,0,W,H)}
  else{
   const leaving=i<video.scenes.length-1&&scene.seconds-t<.45,move=leaving?out(clamp(cover)):2-out(clamp(cover)),x=-W-400+move*(W+400);
   for(const [off,fill] of [[0,accentOf(scene)],[90,"#0b0d12"]]){g.fillStyle=fill;g.beginPath();g.moveTo(x+off,0);g.lineTo(x+off+W+200,0);g.lineTo(x+off+W,H);g.lineTo(x+off-200,H);g.fill()}
  }
 }
 g.restore();
}
// A player with play, scrub and record-to-file.
export function player(video){
 const root=document.createElement("div");root.className="player";
 const canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;canvas.setAttribute("role","img");canvas.setAttribute("aria-label",video.name+", "+Math.round(video.seconds)+" second animation");
 const g=canvas.getContext("2d"),bar=document.createElement("div"),play=document.createElement("button"),seek=document.createElement("input"),clock=document.createElement("small");
 play.type="button";play.className="tiny";seek.type="range";seek.min=0;seek.max=video.seconds;seek.step=.05;seek.setAttribute("aria-label","Position");
 bar.append(play,seek,clock);root.append(canvas,bar);
 canvas.onclick=()=>play.click();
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
 let seen=false;new IntersectionObserver(([entry])=>{if(done)return;if(!entry.isIntersecting){if(playing){seen=true;playing=false}}else if(seen){playing=true;seen=false;go()}}).observe(canvas);
 seek.oninput=()=>{playing=false;time=+seek.value;paint()};
 document.fonts?.ready.then(paint);paint();queueMicrotask(go);
 const loaded=loadAssets(video,paint);
 // Plays once from the start while recording; resolves with the file.
 const record=async()=>{
  // A recording waits for the real pages and photos.
  await loaded;
  return new Promise((resolve,reject)=>{
  if(!window.MediaRecorder||!canvas.captureStream)return reject(Error("This browser cannot save video"));
  const type=["video/mp4;codecs=avc1","video/webm;codecs=vp9","video/webm"].find(t=>MediaRecorder.isTypeSupported(t));
  if(!type)return reject(Error("This browser cannot save video"));
  const recorder=new MediaRecorder(canvas.captureStream(30),{mimeType:type,videoBitsPerSecond:6e6}),chunks=[];
  recorder.ondataavailable=e=>chunks.push(e.data);
  recorder.onstop=()=>{done=null;resolve({blob:new Blob(chunks,{type:type.split(";")[0]}),ext:type.startsWith("video/mp4")?"mp4":"webm"})};
  time=0;playing=true;done=()=>setTimeout(()=>recorder.stop(),200);recorder.start();go();
  });
 };
 return {root,record};
}
