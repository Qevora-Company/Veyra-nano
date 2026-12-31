// A small WebGL viewer for the coloured models Veyra writes as a list of shapes, with a .glb export.
const SHAPES=["box","sphere","cylinder","cone","torus","pyramid","roof","dome","wedge","capsule"];
const num=(v,d,max=100)=>Number.isFinite(+v)?Math.max(-max,Math.min(max,+v)):d;
const triple=(v,d)=>Array.isArray(v)?[0,1,2].map(i=>num(v[i],d)):[d,d,d];
function part(p){
 if(!p||!SHAPES.includes(p.shape))return null;
 const color=/^#[0-9a-f]{6}$/i.test(p.color)?p.color:"#c3cad4";
 return {shape:p.shape,size:triple(p.size,1).map(v=>Math.max(.01,Math.abs(v))),position:triple(p.position,0),rotation:Array.isArray(p.rotation)?[0,1,2].map(i=>num(p.rotation[i],0,360)):[0,0,0],color,material:["metal","glass","glow"].includes(p.material)?p.material:""};
}
// Short forms for detail: a row of copies, a circle of copies and a mirrored pair.
function expand(source,made){
 let list=[made];
 const count=Math.round(num(source.repeat,1,64));
 if(count>1&&Array.isArray(source.step)){const step=triple(source.step,0);list=list.flatMap(p=>Array.from({length:count},(_,i)=>({...p,position:p.position.map((v,k)=>v+step[k]*i)})))}
 const around=Math.round(num(source.around,1,64));
 if(around>1){
  const [cx,cz]=Array.isArray(source.centre)?[num(source.centre[0],0),num(source.centre[1],0)]:[0,0];
  list=list.flatMap(p=>Array.from({length:around},(_,i)=>{
   const a=i/around*2*Math.PI,x=p.position[0]-cx,z=p.position[2]-cz;
   return {...p,position:[cx+x*Math.cos(a)+z*Math.sin(a),p.position[1],cz-x*Math.sin(a)+z*Math.cos(a)],rotation:[p.rotation[0],p.rotation[1]+i*360/around,p.rotation[2]]};
  }));
 }
 for(const [axis,k] of [["x",0],["z",2]]){
  if(!String(source.mirror||"").includes(axis))continue;
  list=list.flatMap(p=>Math.abs(p.position[k])<.001?[p]:[p,{...p,position:p.position.map((v,i)=>i===k?-v:v),rotation:p.rotation.map((v,i)=>i===1||i===(k?0:2)?-v:v)}]);
 }
 return list;
}
// Models often leave a roof hovering over or sunk into its walls, so it is set down on the widest box under it.
function seatRoofs(parts){
 for(const r of parts){
  if(r.shape!=="roof")continue;
  const tops=parts.filter(b=>b.shape==="box"&&b.size[1]>=1&&b.size[0]>=r.size[0]*.6&&b.size[2]>=r.size[2]*.6&&Math.abs(b.position[0]-r.position[0])<b.size[0]/2&&Math.abs(b.position[2]-r.position[2])<b.size[2]/2).map(b=>b.position[1]+b.size[1]/2);
  const top=Math.max(...tops);
  if(Math.abs(r.position[1]-r.size[1]/2-top)<=1.5)r.position=[r.position[0],top+r.size[1]/2,r.position[2]];
 }
}
// Reads the parts that are complete so far, so a model appears while it is still being written.
export function readModel(text){
 const parts=[];
 for(const m of text.matchAll(/\{[^{}]*"shape"[^{}]*\}/g)){
  if(parts.length>=900)break;
  try{const source=JSON.parse(m[0]),p=part(source);if(p)parts.push(...expand(source,p).slice(0,900-parts.length))}catch{}
 }
 seatRoofs(parts);
 return {name:(text.match(/"name"\s*:\s*"([^"\\]{1,60})"/)?.[1])||"3D model",parts};
}
const norm=v=>{const l=Math.hypot(...v)||1;return v.map(x=>x/l)};
// Unit shapes: one wide, tall and deep, centred, Y up. Returns flat triangles [positions, normals].
function mesh(shape){
 const P=[],N=[],tri=(a,b,c,na,nb,nc)=>{P.push(...a,...b,...c);const flat=norm([(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])]);N.push(...(na||flat),...(nb||flat),...(nc||flat))};
 const quad=(a,b,c,d,na,nb,nc,nd)=>{tri(a,b,c,na,nb,nc);tri(a,c,d,na,nc,nd)};
 const ring=(r,y,i,n)=>[r*Math.cos(i/n*2*Math.PI),y,-r*Math.sin(i/n*2*Math.PI)];
 if(shape==="box"){
  const v=(x,y,z)=>[x/2,y/2,z/2];
  for(const f of [[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]],[[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]],[[1,-1,1],[1,-1,-1],[1,1,-1],[1,1,1]],[[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,1,-1]],[[-1,1,1],[1,1,1],[1,1,-1],[-1,1,-1]],[[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]]])quad(...f.map(c=>v(...c)));
 }else if(shape==="roof"){
  const a=[-.5,-.5,.5],b=[.5,-.5,.5],c=[.5,.5,0],d=[-.5,.5,0],e=[-.5,-.5,-.5],f=[.5,-.5,-.5];
  quad(a,b,c,d);quad(f,e,d,c);quad(e,f,b,a);tri(a,d,e);tri(b,f,c);
 }else if(shape==="wedge"){
  const a=[-.5,-.5,.5],b=[.5,-.5,.5],d=[-.5,-.5,-.5],c=[.5,-.5,-.5],e=[-.5,.5,-.5],f=[.5,.5,-.5];
  quad(d,c,b,a);quad(c,d,e,f);quad(a,b,f,e);tri(d,a,e);tri(b,c,f);
 }else if(shape==="dome"||shape==="capsule"){
  const n=28,m=14,cap=shape==="capsule";
  // A dome fills its box from a flat base; a capsule is a cylinder with rounded ends.
  const at=(i,j)=>{const a=j/m*(cap?Math.PI:Math.PI/2)-(cap?Math.PI/2:0),r=Math.cos(a)/2,s=Math.sin(a);return ring(r,cap?s*.25+(j>m/2?.25:-.25):s-.5,i,n)};
  const normal=(i,j)=>{const a=j/m*(cap?Math.PI:Math.PI/2)-(cap?Math.PI/2:0);return norm(ring(Math.cos(a),Math.sin(a),i,n))};
  for(let j=0;j<m;j++)for(let i=0;i<n;i++)quad(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),normal(i,j),normal(i+1,j),normal(i+1,j+1),normal(i,j+1));
  if(cap)for(let i=0;i<n;i++){const q=[ring(.5,-.25,i,n),ring(.5,-.25,i+1,n),ring(.5,.25,i+1,n),ring(.5,.25,i,n)],s=[i,i+1,i+1,i].map(k=>norm(ring(1,0,k,n)));quad(...q,...s)}
  else for(let i=0;i<n;i++)tri([0,-.5,0],ring(.5,-.5,i+1,n),ring(.5,-.5,i,n));
 }else if(shape==="sphere"){
  const n=28,m=18,at=(i,j)=>{const a=j/m*Math.PI-Math.PI/2,r=Math.cos(a)/2;return ring(r,Math.sin(a)/2,i,n)};
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){const q=[at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)];quad(...q,...q.map(norm))}
 }else if(shape==="torus"){
  const n=36,m=14,R=.375,r=.125,at=(i,j)=>{const a=j/m*2*Math.PI;return ring(R+r*Math.cos(a),r*Math.sin(a),i,n)},nat=(i,j)=>{const p=at(i,j),c=ring(R,0,i,n);return norm(p.map((v,k)=>v-c[k]))};
  for(let j=0;j<m;j++)for(let i=0;i<n;i++)quad(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1),nat(i,j),nat(i+1,j),nat(i+1,j+1),nat(i,j+1));
 }else{
  const n=shape==="pyramid"?4:32,top=shape==="cylinder"?.5:0,side=(i)=>norm([Math.cos(i/n*2*Math.PI),(.5-top),-Math.sin(i/n*2*Math.PI)]);
  // A pyramid is a four-sided cone turned so its faces meet the axes and fill the unit square.
  const turn=shape==="pyramid"?.5:0,r=shape==="pyramid"?Math.SQRT1_2:.5;
  for(let i=0;i<n;i++){
   const a=ring(r,-.5,i+turn,n),b=ring(r,-.5,i+1+turn,n),c=ring(top,.5,i+1+turn,n),d=ring(top,.5,i+turn,n);
   const smooth=shape==="pyramid"?[]:[side(i),side(i+1),side(i+1),side(i)];
   if(top){quad(a,b,c,d,...smooth);tri([0,.5,0],d,c)}else tri(a,b,d,smooth[0],smooth[1],smooth.length?side(i+.5):undefined);
   tri([0,-.5,0],b,a);
  }
 }
 return [new Float32Array(P),new Float32Array(N)];
}
const MESHES={};const meshOf=s=>MESHES[s]||=mesh(s);
// Column-major 4x4 matrices.
const mul=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o};
function rotate([x,y,z]){
 const [a,b,c]=[x,y,z].map(v=>v*Math.PI/180),cx=Math.cos(a),sx=Math.sin(a),cy=Math.cos(b),sy=Math.sin(b),cz=Math.cos(c),sz=Math.sin(c);
 return [cy*cz,cy*sz,-sy, sx*sy*cz-cx*sz,sx*sy*sz+cx*cz,sx*cy, cx*sy*cz+sx*sz,cx*sy*sz-sx*cz,cx*cy];
}
// Model matrix and the matching normal matrix.
function place(p,lift=0,grow=1){
 const R=rotate(p.rotation),s=p.size.map(v=>v*grow),t=p.position;
 return [new Float32Array([R[0]*s[0],R[1]*s[0],R[2]*s[0],0,R[3]*s[1],R[4]*s[1],R[5]*s[1],0,R[6]*s[2],R[7]*s[2],R[8]*s[2],0,t[0],t[1]+lift,t[2],1]),
  new Float32Array([0,1,2].flatMap(c=>[0,1,2].map(r=>R[c*3+r]/s[c])))];
}
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
function bounds(parts){
 const min=[1e9,1e9,1e9],max=[-1e9,-1e9,-1e9];
 for(const p of parts){const r=Math.hypot(...p.size)/2;for(let i=0;i<3;i++){const h=p.rotation.some(Boolean)?r:p.size[i]/2;min[i]=Math.min(min[i],p.position[i]-h);max[i]=Math.max(max[i],p.position[i]+h)}}
 if(!parts.length)return {centre:[0,0,0],radius:3,floor:0};
 return {centre:min.map((v,i)=>(v+max[i])/2),radius:Math.max(.5,Math.hypot(...max.map((v,i)=>v-min[i]))/2),floor:min[1]};
}
const VS=`attribute vec3 p,n;uniform mat4 vp,m;uniform mat3 nm;varying vec3 N,W;void main(){vec4 w=m*vec4(p,1.);W=w.xyz;N=nm*n;gl_Position=vp*w;}`;
const FS=`precision mediump float;varying vec3 N,W;uniform vec3 color,eye;uniform float flatness,alpha,shine,glow;void main(){vec3 n=normalize(N),v=normalize(eye-W);if(dot(n,v)<0.)n=-n;
vec3 l=normalize(v*.7+vec3(.3,.8,.2));float sun=max(dot(n,l),0.),sky=.5+.5*n.y,rim=pow(1.-max(dot(n,v),0.),3.);vec3 h=normalize(l+v);
vec3 c=color*(.28+.3*sky+.62*sun)*(1.-shine*.35)+vec3(.35+shine*.5)*pow(max(dot(n,h),0.),48.+shine*80.)+color*shine*pow(sky,3.)*.5+vec3(.9,.12,.2)*rim*.35;
gl_FragColor=vec4(mix(mix(c,color*1.25,glow),color,flatness),alpha);}`;
export function viewer(){
 const canvas=document.createElement("canvas");canvas.className="view3d";canvas.tabIndex=0;canvas.setAttribute("role","img");
 const gl=canvas.getContext("webgl",{antialias:true,alpha:true,preserveDrawingBuffer:true});
 if(!gl)return null;
 const program=gl.createProgram();
 for(const [type,src] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]]){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);gl.attachShader(program,s)}
 gl.linkProgram(program);gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
 const at=n=>gl.getAttribLocation(program,n),un=n=>gl.getUniformLocation(program,n),buffers={};
 const bufferOf=shape=>buffers[shape]||=meshOf(shape).map(data=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);return [b,data.length/3]});
 let parts=[],born=[],yaw=.7,pitch=.38,zoom=1,view=bounds([]),spin=!matchMedia("(prefers-reduced-motion:reduce)").matches,frame=0,last=0;
 function draw(part,model,normal,flatness=0){
  const [[p,count],[n]]=bufferOf(part.shape);
  for(const [name,b] of [["p",p],["n",n]]){gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.enableVertexAttribArray(at(name));gl.vertexAttribPointer(at(name),3,gl.FLOAT,false,0,0)}
  gl.uniformMatrix4fv(un("m"),false,model);gl.uniformMatrix3fv(un("nm"),false,normal);gl.uniform3fv(un("color"),rgb(part.color));gl.uniform1f(un("flatness"),flatness);gl.uniform1f(un("alpha"),part.material==="glass"?.38:1);gl.uniform1f(un("shine"),part.material==="metal"||part.material==="glass"?1:0);gl.uniform1f(un("glow"),part.material==="glow"?1:0);gl.drawArrays(gl.TRIANGLES,0,count);
 }
 function render(now){
  frame=0;
  if(!canvas.isConnected)return;
  const ratio=Math.min(devicePixelRatio||1,2),w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);
  if(w&&h&&(canvas.width!==w||canvas.height!==h)){canvas.width=w;canvas.height=h}
  if(spin)yaw+=Math.min(50,now-(last||now))*.00035;last=now;
  const target=bounds(parts);view={centre:view.centre.map((v,i)=>v+(target.centre[i]-v)*.12),radius:view.radius+(target.radius-view.radius)*.12,floor:target.floor};
  const aspect=canvas.width/canvas.height||1,f=1/Math.tan(.32),far=view.radius*40,near=view.radius/20;
  const distance=view.radius*3.3*zoom/Math.min(1,aspect);
  const back=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)],eye=view.centre.map((v,i)=>v+back[i]*distance);
  const right=norm([Math.cos(yaw),0,-Math.sin(yaw)]),up=[back[1]*right[2]-back[2]*right[1],back[2]*right[0]-back[0]*right[2],back[0]*right[1]-back[1]*right[0]];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const look=new Float32Array([right[0],up[0],back[0],0,right[1],up[1],back[1],0,right[2],up[2],back[2],0,-dot(right,eye),-dot(up,eye),-dot(back,eye),1]);
  const proj=new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0]);
  gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix4fv(un("vp"),false,mul(proj,look));gl.uniform3fv(un("eye"),eye);
  // A round stage under the model.
  const d=view.radius*2.4;
  const stage={shape:"cylinder",size:[d,view.radius*.02,d],position:[view.centre[0],view.floor-view.radius*.03,view.centre[2]],rotation:[0,0,0],color:"#1c2029"};
  draw(stage,...place(stage),.85);
  // Soft shadows: each part pressed flat onto the floor, away from a light up and to the side.
  const floor=view.floor-view.radius*.012;
  for(const p of parts){
   if(p.material==="glass"||p.position[1]-p.size[1]/2-view.floor<.02&&p.size[1]<.3)continue;
   const [model,normal]=place(p),flat=new Float32Array(model);
   for(let c=0;c<4;c++){const height=model[c*4+1]-(c===3?floor:0);flat[c*4]-=.35*height;flat[c*4+2]-=.22*height;flat[c*4+1]=c===3?floor:0}
   draw({...p,color:"#0c0e13",material:""},flat,normal,1);
  }
  let moving=false;const clear=[];
  parts.forEach((p,i)=>{
   const age=Math.min(1,Math.max(0,(now-born[i])/520));if(age<1)moving=true;if(!age)return;
   const k=age-1,ease=1+2.7*k*k*k+1.7*k*k,placed=place(p,(1-age)**2*view.radius*1.2,Math.max(.01,ease));
   if(p.material==="glass")clear.push([p,placed]);else draw(p,...placed);
  });
  // Glass last, so what is behind it shows through.
  if(clear.length){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);for(const [p,placed] of clear)draw(p,...placed);gl.depthMask(true);gl.disable(gl.BLEND)}
  if(spin||moving||Math.abs(target.radius-view.radius)>.001)frame=requestAnimationFrame(render);
 }
 const wake=()=>{frame||=requestAnimationFrame(render)};
 const touches=new Map();let pinch=0;
 canvas.addEventListener("pointerdown",e=>{touches.set(e.pointerId,[e.clientX,e.clientY]);canvas.setPointerCapture?.(e.pointerId);spin=false});
 canvas.addEventListener("pointermove",e=>{
  const old=touches.get(e.pointerId);if(!old)return;touches.set(e.pointerId,[e.clientX,e.clientY]);
  if(touches.size===2){const [a,b]=[...touches.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)zoom=Math.max(.35,Math.min(3,zoom*pinch/d));pinch=d}
  else{yaw-=(e.clientX-old[0])*.008;pitch=Math.max(-1.3,Math.min(1.4,pitch+(e.clientY-old[1])*.008))}
  wake();
 });
 for(const type of ["pointerup","pointercancel"])canvas.addEventListener(type,e=>{touches.delete(e.pointerId);pinch=0});
 canvas.addEventListener("wheel",e=>{e.preventDefault();zoom=Math.max(.35,Math.min(3,zoom*Math.exp(e.deltaY*.001)));wake()},{passive:false});
 canvas.addEventListener("keydown",e=>{const k={ArrowLeft:[.15,0],ArrowRight:[-.15,0],ArrowUp:[0,.15],ArrowDown:[0,-.15]}[e.key];if(!k)return;e.preventDefault();spin=false;yaw+=k[0];pitch+=k[1];wake()});
 new ResizeObserver(wake).observe(canvas);
 return {canvas,set(next){
  const now=performance.now();
  born=next.map((_,i)=>born[i]??now+Math.min(1400,(i-parts.length)*(next.length>150?6:45)));parts=next;canvas.setAttribute("aria-label","3D model with "+next.length+" parts. Drag or use arrow keys to turn it.");wake();
 }};
}
// Binary glTF with one coloured material per colour, readable by Blender, Unity, Godot and phone viewers.
export function glb(model){
 const colors=[...new Set(model.parts.map(p=>p.color))],views=[],accessors=[],chunks=[],primitives=[];let size=0;
 const add=(data,bounded)=>{
  views.push({buffer:0,byteOffset:size,byteLength:data.byteLength,target:34962});chunks.push(data);size+=data.byteLength;
  const a={bufferView:views.length-1,componentType:5126,count:data.length/3,type:"VEC3"};
  if(bounded){a.min=[1e9,1e9,1e9];a.max=[-1e9,-1e9,-1e9];for(let i=0;i<data.length;i++){a.min[i%3]=Math.min(a.min[i%3],data[i]);a.max[i%3]=Math.max(a.max[i%3],data[i])}}
  accessors.push(a);return accessors.length-1;
 };
 for(const color of colors){
  const P=[],N=[];
  for(const p of model.parts.filter(x=>x.color===color)){
   const [sp,sn]=meshOf(p.shape),[m,n]=place(p);
   for(let i=0;i<sp.length;i+=3){
    const [x,y,z]=[sp[i],sp[i+1],sp[i+2]];
    for(let r=0;r<3;r++)P.push(m[r]*x+m[4+r]*y+m[8+r]*z+m[12+r]);
    N.push(...norm([0,1,2].map(r=>n[r]*sn[i]+n[3+r]*sn[i+1]+n[6+r]*sn[i+2])));
   }
  }
  const linear=rgb(color).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  primitives.push({attributes:{POSITION:add(new Float32Array(P),true),NORMAL:add(new Float32Array(N))},material:primitives.length,color:linear});
 }
 const json={asset:{version:"2.0",generator:"Veyra"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:model.name}],materials:primitives.map(p=>({pbrMetallicRoughness:{baseColorFactor:[...p.color,1],metallicFactor:.1,roughnessFactor:.6},doubleSided:true})),
  meshes:[{primitives:primitives.map(({color,...p})=>p)}],accessors,bufferViews:views,buffers:[{byteLength:size}]};
 let text=new TextEncoder().encode(JSON.stringify(json));const pad=(4-text.length%4)%4;
 text=new Uint8Array([...text,...Array(pad).fill(32)]);
 const out=new Uint8Array(12+8+text.length+8+size),view=new DataView(out.buffer);
 [0x46546C67,2,out.length,text.length,0x4E4F534A].forEach((v,i)=>view.setUint32(i*4,v,true));out.set(text,20);
 let at=20+text.length;view.setUint32(at,size,true);view.setUint32(at+4,0x004E4942,true);at+=8;
 for(const c of chunks){out.set(new Uint8Array(c.buffer),at);at+=c.byteLength}
 return out;
}
