// A small WebGL viewer for the coloured models Veyra writes as a list of shapes, with a .glb export.
export const NOVA_3D_VERSION="2.0";
const SHAPES=["box","sphere","cylinder","cone","torus","pyramid","roof","dome","wedge","capsule","extrude","lathe","loft","tube","mesh"];
const FINISHES={metal:[1,.25,1],chrome:[1,.12,1],gold:[1,.24,1],paint:[.18,.27,1],ceramic:[0,.23,1],plastic:[0,.42,1],rubber:[0,.91,1],glass:[.05,.08,.35],glow:[0,.35,1],wood:[0,.68,1],brick:[0,.82,1],stone:[0,.81,1],fabric:[0,.95,1],matte:[0,.9,1]};
const unit=(v,d)=>Math.max(0,Math.min(1,num(v,d,1)));
const finishOf=p=>{const f=FINISHES[p.material]||[0,.56,1];return {metallic:unit(p.metallic,f[0]),roughness:Math.max(.045,unit(p.roughness,f[1])),opacity:unit(p.opacity,f[2]),emission:unit(p.emission,p.material==="glow"?1:0)}};
const TEXTURES={wood:1,brick:2,stone:3,fabric:4};
const num=(v,d,max=100)=>Number.isFinite(+v)?Math.max(-max,Math.min(max,+v)):d;
const triple=(v,d)=>Array.isArray(v)?[0,1,2].map(i=>num(v[i],d)):[d,d,d];
function part(p){
 if(!p||!SHAPES.includes(p.shape))return null;
 const color=/^#[0-9a-f]{6}$/i.test(p.color)?p.color:"#c3cad4";
 // The outline of an extrude or lathe, inside the part's own box.
 let profile;
 if(p.shape==="extrude"||p.shape==="lathe"){
  profile=(Array.isArray(p.profile)?p.profile:[]).slice(0,40).filter(Array.isArray).map(q=>[num(q[0],0,.5),num(q[1],0,.5)]);
  if(profile.length<(p.shape==="lathe"?2:3))return null;
 }
 const geometry={};
 if(p.shape==="loft"){
  geometry.sections=(Array.isArray(p.sections)?p.sections:[]).slice(0,32).filter(q=>Array.isArray(q)&&q.length>=3).map(q=>[num(q[0],0,.5),Math.max(.002,Math.abs(num(q[1],.4,.5))),Math.max(.002,Math.abs(num(q[2],.4,.5))),num(q[3],0,.5),num(q[4],0,.5),Math.max(1,Math.min(8,num(q[5],2,8)))]).sort((a,b)=>a[0]-b[0]);
  if(geometry.sections.length<2)return null;
 }
 if(p.shape==="tube"){
  geometry.path=(Array.isArray(p.path)?p.path:[]).slice(0,48).filter(q=>Array.isArray(q)&&q.length>=3).map(q=>[...q.slice(0,3).map(v=>num(v,0,.5)),Math.max(.002,Math.abs(num(q[3],.035,.3)))]);
  geometry.path=geometry.path.filter((q,i,a)=>i===0||Math.hypot(...q.slice(0,3).map((v,k)=>v-a[i-1][k]))>.00001);
  if(geometry.path.length<2)return null;
 }
 if(p.shape==="mesh"){
  geometry.vertices=(Array.isArray(p.vertices)?p.vertices:[]).slice(0,512).filter(q=>Array.isArray(q)&&q.length>=3).map(q=>q.slice(0,3).map(v=>num(v,0,.5)));
  geometry.faces=(Array.isArray(p.faces)?p.faces:[]).slice(0,1024).filter(q=>Array.isArray(q)&&q.length===3&&q.every(i=>Number.isInteger(i)&&i>=0&&i<geometry.vertices.length)&&new Set(q).size===3);
  geometry.smooth=p.smooth!==false;
  if(geometry.vertices.length<3||!geometry.faces.length)return null;
 }
 const mat=Object.hasOwn(FINISHES,p.material)?p.material:"";
 return {shape:p.shape,...(profile?{profile}:{}),...geometry,size:triple(p.size,1).map(v=>Math.max(.01,Math.abs(v))),position:triple(p.position,0),rotation:Array.isArray(p.rotation)?[0,1,2].map(i=>num(p.rotation[i],0,360)):[0,0,0],color,material:mat,...finishOf({...p,material:mat})};
}
// Short forms for detail: a row of copies, a circle of copies and a mirrored pair.
function expand(source,made,limit=900){
 let list=[made];
 const count=Math.round(num(source.repeat,1,64));
 if(count>1&&Array.isArray(source.step)){const step=triple(source.step,0);list=list.flatMap(p=>Array.from({length:count},(_,i)=>({...p,position:p.position.map((v,k)=>v+step[k]*i)}))).slice(0,limit)}
 const around=Math.round(num(source.around,1,64));
 if(around>1){
  const [cx,cz]=Array.isArray(source.centre)?[num(source.centre[0],0),num(source.centre[1],0)]:[0,0];
  list=list.flatMap(p=>Array.from({length:Math.min(around,Math.ceil(limit/list.length))},(_,i)=>{
   const a=i/around*2*Math.PI,x=p.position[0]-cx,z=p.position[2]-cz;
   return {...p,position:[cx+x*Math.cos(a)+z*Math.sin(a),p.position[1],cz-x*Math.sin(a)+z*Math.cos(a)],rotation:[p.rotation[0],p.rotation[1]+i*360/around,p.rotation[2]]};
  })).slice(0,limit);
 }
 for(const [axis,k] of [["x",0],["z",2]]){
  if(!String(source.mirror||"").includes(axis))continue;
  list=list.flatMap(p=>Math.abs(p.position[k])<.001?[p]:[p,{...p,position:p.position.map((v,i)=>i===k?-v:v),rotation:p.rotation.map((v,i)=>i===1||i===(k?0:2)?-v:v)}]);
 }
 return list.slice(0,limit);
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
 const parts=[];let triangles=0;
 for(const m of text.matchAll(/\{[^{}]*"shape"[^{}]*\}/g)){
  if(parts.length>=900)break;
  try{const source=JSON.parse(m[0]),p=part(source);if(p){const cost=meshOf(p)[0].length/9;if(!cost)continue;const remaining=Math.min(900-parts.length,Math.floor((350000-triangles)/Math.max(1,cost)));if(remaining>0){const next=expand(source,p,remaining);parts.push(...next);triangles+=cost*next.length}}}catch{}
 }
 seatRoofs(parts);
 return {name:(text.match(/"name"\s*:\s*"([^"\\]{1,60})"/)?.[1])||"3D model",parts,triangles:Math.round(triangles)};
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
// Boxes get rounded edges, which catch the light the way real objects do. Normals are stored scaled by the size,
// because the normal matrix divides by it again.
function roundedBox(size){
 const P=[],N=[],radius=Math.min(.12,Math.min(...size)*.16),r=size.map(v=>radius/v),steps=3;
 // Grid lines bunch up at both edges of a face, where the surface bends.
 const lines=k=>{const a=[];for(let i=0;i<=steps;i++)a.push(-.5+r[k]*(i/steps));for(let i=0;i<=steps;i++)a.push(.5-r[k]+r[k]*(i/steps));return a};
 const point=q=>{
  const core=q.map((v,k)=>Math.max(-.5+r[k],Math.min(.5-r[k],v))),d=norm(q.map((v,k)=>(v-core[k])*size[k]));
  return [core.map((v,k)=>v+d[k]*r[k]),d.map((v,k)=>v*size[k])];
 };
 for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
  const [u,w]=[(axis+1)%3,(axis+2)%3],us=lines(u),ws=lines(w),at=(i,j)=>{const q=[0,0,0];q[axis]=side*.5;q[u]=us[i];q[w]=ws[j];return point(q)};
  for(let i=0;i<us.length-1;i++)for(let j=0;j<ws.length-1;j++){
   const a=at(i,j),b=at(i+1,j),c=at(i+1,j+1),d=at(i,j+1);
   for(const v of side>0?[a,b,c,a,c,d]:[a,c,b,a,d,c]){P.push(...v[0]);N.push(...v[1])}
  }
 }
 return [new Float32Array(P),new Float32Array(N)];
}
// Neighbouring faces that meet gently share a normal; sharp corners stay sharp.
const soften=(normals,i,other)=>{const a=normals[i],b=normals[other];return b&&a[0]*b[0]+a[1]*b[1]>.7?norm([a[0]+b[0],a[1]+b[1]]):a};
// A side outline ([front-back, up]) pushed across the width: car bodies, roofs, wings, tools.
function extrude(profile){
 const P=[],N=[],n=profile.length,area=profile.reduce((sum,[x,y],i)=>sum+x*profile[(i+1)%n][1]-profile[(i+1)%n][0]*y,0),flip=area<0?-1:1;
 const put=(x,[z,y],normal)=>{P.push(x,y,z);N.push(...normal)};
 const normals=profile.map(([z,y],i)=>{const [z2,y2]=profile[(i+1)%n];return norm([(y2-y)*flip,-(z2-z)*flip])});
 profile.forEach((a,i)=>{
  const b=profile[(i+1)%n],na=soften(normals,i,(i+n-1)%n),nb=soften(normals,i,(i+1)%n),va=[0,na[1],na[0]],vb=[0,nb[1],nb[0]];
  put(-.5,a,va);put(.5,a,va);put(.5,b,vb);put(-.5,a,va);put(.5,b,vb);put(-.5,b,vb);
 });
 // The two flat ends, cut into triangles one ear at a time.
 const left=profile.map((_,i)=>i),cross=(a,b,c)=>((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))*flip;
 for(let guard=0;left.length>2&&guard<2000;guard++){
  const k=guard%left.length,[a,b,c]=[left[(k+left.length-1)%left.length],left[k],left[(k+1)%left.length]].map(i=>profile[i]);
  if(cross(a,b,c)<=0||left.some(i=>{const p=profile[i];return p!==a&&p!==b&&p!==c&&cross(a,b,p)>=0&&cross(b,c,p)>=0&&cross(c,a,p)>=0}))continue;
  for(const x of [-.5,.5])for(const q of [a,b,c])put(x,q,[x*2,0,0]);
  left.splice(k,1);
 }
 return [new Float32Array(P),new Float32Array(N)];
}
// An outline ([radius, up]) turned around the upright axis: bottles, vases, bulbs, columns, tree trunks.
function lathe(profile){
 const P=[],N=[],around=36;
 const line=profile.map(([r,y])=>[Math.abs(r),y]),normals=line.slice(1).map(([r,y],i)=>norm([y-line[i][1],-(r-line[i][0])]));
 normals.forEach((_,i)=>{
  const ends=[[line[i],soften(normals,i,i-1)],[line[i+1],soften(normals,i,i+1)]];
  for(let k=0;k<around;k++){
   const at=([[r,y],[nr,ny]],j)=>{const a=j/around*2*Math.PI;return [[r*Math.cos(a),y,-r*Math.sin(a)],[nr*Math.cos(a),ny,-nr*Math.sin(a)]]};
   const a=at(ends[0],k),b=at(ends[0],k+1),c=at(ends[1],k+1),d=at(ends[1],k);
   for(const v of [a,b,c,a,c,d]){P.push(...v[0]);N.push(...v[1])}
  }
 });
 return [new Float32Array(P),new Float32Array(N)];
}
// Smooth indexed geometry, with weighted vertex normals and explicit cap faces.
const minus=(a,b)=>a.map((v,i)=>v-b[i]),cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot3=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function indexed(vertices,faces,smooth=true){
 const sums=vertices.map(()=>[0,0,0]),valid=[];
 for(const f of faces){const n=cross3(minus(vertices[f[1]],vertices[f[0]]),minus(vertices[f[2]],vertices[f[0]]));if(Math.hypot(...n)<1e-10)continue;valid.push([f,n]);if(smooth)for(const i of f)for(let k=0;k<3;k++)sums[i][k]+=n[k]}
 const P=[],N=[];for(const [f,n] of valid)for(const i of f){P.push(...vertices[i]);const v=smooth&&Math.hypot(...sums[i])>1e-10?sums[i]:n;N.push(...norm(v))}
 return [new Float32Array(P),new Float32Array(N)];
}
function ringGeometry(rings,cap=true){
 const n=rings[0].length,v=rings.flat(),f=[];
 for(let j=0;j<rings.length-1;j++)for(let i=0;i<n;i++){let a=j*n+i,b=j*n+(i+1)%n,c=b+n,d=a+n;f.push([a,b,c],[a,c,d])}
 let out=indexed(v,f),extrasP=[],extrasN=[];
 if(cap)for(const end of [0,rings.length-1]){const ring=rings[end];const center=ring.reduce((a,q)=>a.map((x,k)=>x+q[k]/n),[0,0,0]);for(let i=0;i<n;i++){const a=ring[i],b=ring[(i+1)%n],tri=end?[center,a,b]:[center,b,a],normal=norm(cross3(minus(tri[1],tri[0]),minus(tri[2],tri[0])));if(Math.hypot(...normal)<.1)continue;for(const q of tri){extrasP.push(...q);extrasN.push(...normal)}}}
 const combine=(a,b)=>{const o=new Float32Array(a.length+b.length);o.set(a);o.set(b,a.length);return o};return [combine(out[0],extrasP),combine(out[1],extrasN)];
}
// Lofted superellipse sections make continuous car bodies, aircraft and organic silhouettes.
function loft(sections){
 const n=32,rings=sections.map(([y,rx,rz,cx,cz,power])=>Array.from({length:n},(_,i)=>{const a=i/n*2*Math.PI,c=Math.cos(a),s=Math.sin(a),f=v=>Math.sign(v)*Math.pow(Math.abs(v),2/power);return [cx+rx*f(c),y,cz-rz*f(s)]}));
 return ringGeometry(rings);
}
// Parallel-transport cross sections avoid the twists and seams of disconnected cylinders.
function sweep(path){
 const n=16;let u;
 const rings=path.map((q,i)=>{const tangent=norm(minus(path[Math.min(path.length-1,i+1)].slice(0,3),path[Math.max(0,i-1)].slice(0,3)));let a=u?minus(u,tangent.map(v=>v*dot3(u,tangent))):cross3(Math.abs(tangent[1])>.8?[1,0,0]:[0,1,0],tangent);if(Math.hypot(...a)<.0001)a=cross3(Math.abs(tangent[1])>.8?[1,0,0]:[0,1,0],tangent);u=norm(a);const w=norm(cross3(tangent,u));return Array.from({length:n},(_,j)=>{const a=j/n*2*Math.PI;return q.slice(0,3).map((x,k)=>x+q[3]*(u[k]*Math.cos(a)-w[k]*Math.sin(a)))})});
 return ringGeometry(rings);
}
const MESHES=new Map();
const keyOf=p=>p.shape==="box"?"box "+p.size.join(" "):p.profile?p.shape+" "+p.profile.join(" "):p.sections?"loft "+JSON.stringify(p.sections):p.path?"tube "+JSON.stringify(p.path):p.vertices?"mesh "+JSON.stringify([p.vertices,p.faces,p.smooth]):p.shape;
function meshOf(p){
 const key=keyOf(p);
 if(!MESHES.has(key)){
  if(MESHES.size>2000)MESHES.clear();
  MESHES.set(key,p.shape==="box"?roundedBox(p.size):p.shape==="extrude"?extrude(p.profile):p.shape==="lathe"?lathe(p.profile):p.shape==="loft"?loft(p.sections):p.shape==="tube"?sweep(p.path):p.shape==="mesh"?indexed(p.vertices,p.faces,p.smooth):mesh(p.shape));
 }
 return MESHES.get(key);
}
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
const VS=`attribute vec3 p,n;uniform mat4 vp,m,lvp;uniform mat3 nm;varying vec3 N,W;varying vec4 L;void main(){vec4 w=m*vec4(p,1.);W=w.xyz;N=nm*n;L=lvp*w;gl_Position=vp*w;}`;
// The view from the sun, written as distance, so the main pass knows what is in shadow.
const DEPTH=`precision highp float;void main(){vec4 d=fract(gl_FragCoord.z*vec4(1.,255.,65025.,16581375.));gl_FragColor=d-d.yzww*vec4(1./255.,1./255.,1./255.,0.);}`;
const FS=`precision highp float;varying vec3 N,W;varying vec4 L;uniform vec3 color,eye,sun;uniform float alpha,shine,glow,roughness,pattern,stage,ground,height,grain;uniform sampler2D shadows;
float hash(vec3 q){return fract(sin(dot(q,vec3(12.9898,78.233,37.719)))*43758.5453);}
float noise(vec3 q){vec3 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);
return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
// A studio around the model: dark floor, bright horizon, cool sky and one soft lamp, for reflections.
vec3 room(vec3 r){vec3 c=r.y<0.?mix(vec3(.28),vec3(.05,.05,.06),min(-r.y*2.,1.)):mix(vec3(.75,.74,.72),vec3(.16,.22,.34),sqrt(r.y));return c+vec3(1.4)*pow(max(dot(r,sun),0.),24.);}
float lit(float slope){vec3 q=L.xyz/L.w*.5+.5;if(q.x<0.||q.x>1.||q.y<0.||q.y>1.||q.z>1.)return 1.;float bias=.0016+.004*(1.-slope),sum=0.;
for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){float d=dot(texture2D(shadows,q.xy+vec2(x,y)/1024.),vec4(1.,1./255.,1./65025.,1./16581375.));sum+=q.z-bias>d?0.:1.;}return sum/9.;}
void main(){vec3 n=normalize(N),v=normalize(eye-W);if(dot(n,v)<-.2)n=-n;
vec3 base=pow(color,vec3(2.2)),q=W*grain;
if(pattern>0.5&&pattern<1.5){float g=noise(q*vec3(1.5,14.,1.5))*.6+noise(q*40.)*.4;base*=.7+.55*g;}
else if(pattern<2.5&&pattern>1.5){vec2 b=vec2(abs(n.x)>.5?q.z:q.x,abs(n.y)>.5?q.z:q.y)*vec2(3.2,7.);b.x+=mod(floor(b.y),2.)*.5;vec2 f=fract(b);float joint=step(.06,f.x)*step(.12,f.y);base=mix(vec3(.42,.4,.37),base*(.8+.4*hash(vec3(floor(b),1.))),joint);}
else if(pattern>2.5&&pattern<3.5)base*=.72+.4*noise(q*7.)+.2*noise(q*31.);
else if(pattern>3.5)base*=.85+.3*noise(q*70.);
float direct=max(dot(n,sun),0.),shade=lit(direct),face=max(dot(n,v),0.),fresnel=.04+.96*pow(1.-face,5.);
vec3 sky=mix(vec3(.17,.14,.12),vec3(.52,.6,.75),.5+.5*n.y),fill=vec3(.2,.24,.34)*max(dot(n,normalize(vec3(-.6,.3,-.5))),0.);
// Surfaces close to the floor get less of the sky, which grounds the model.
float open=mix(.55,1.,clamp((W.y-ground)/(height*.3+.001),0.,1.));
float rough=1.-roughness*.8;vec3 h=normalize(sun+v),r=reflect(-v,n);
vec3 c=base*(sky*.75*open+fill+vec3(2.1,1.95,1.75)*direct*shade)+vec3(1.)*pow(max(dot(n,h),0.),mix(12.,220.,1.-roughness))*(.25+shine*1.6)*shade*rough;
c+=room(r)*fresnel*.5*rough;
c=mix(c,base*room(r)*1.5+room(r)*fresnel*.35+base*direct*shade*.5,shine*.9);
c=mix(c,base*2.6,glow);
if(stage>.5){c=base*(.55+1.5*shade);}
c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
gl_FragColor=vec4(pow(c,vec3(1./2.2)),alpha<1.?alpha+fresnel*.4:1.);}`;
const SUN=norm([.48,.78,.4]);
export function viewer(){
 const canvas=document.createElement("canvas");canvas.className="view3d";canvas.tabIndex=0;canvas.setAttribute("role","img");
 const gl=canvas.getContext("webgl",{antialias:true,alpha:true,preserveDrawingBuffer:true});
 if(!gl)return null;
 const build=fragment=>{
  const made=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,fragment]]){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);gl.attachShader(made,s)}
  gl.bindAttribLocation(made,0,"p");gl.bindAttribLocation(made,1,"n");gl.linkProgram(made);return made;
 };
 const program=build(FS),depth=build(DEPTH);gl.enable(gl.DEPTH_TEST);
 let current=program;const un=n=>gl.getUniformLocation(current,n),buffers=new Map();
 const bufferOf=part=>{
  const key=keyOf(part);
  if(!buffers.has(key))buffers.set(key,meshOf(part).map(data=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);return [b,data.length/3]}));
  return buffers.get(key);
 };
 // The shadow picture.
 const SIZE=1024,shadows=gl.createTexture(),sunFrame=gl.createFramebuffer(),behind=gl.createRenderbuffer();
 gl.bindTexture(gl.TEXTURE_2D,shadows);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,SIZE,SIZE,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
 for(const [name,value] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,name,value);
 gl.bindRenderbuffer(gl.RENDERBUFFER,behind);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,SIZE,SIZE);
 gl.bindFramebuffer(gl.FRAMEBUFFER,sunFrame);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,shadows,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,behind);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 let parts=[],born=[],yaw=.7,pitch=.38,zoom=1,view=bounds([]),spin=!matchMedia("(prefers-reduced-motion:reduce)").matches,frame=0,last=0;
 function draw(part,model,normal,stage=0){
  const [[p,count],[n]]=bufferOf(part);
  [p,n].forEach((b,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,0,0)});
  gl.uniformMatrix4fv(un("m"),false,model);gl.uniformMatrix3fv(un("nm"),false,normal);gl.uniform3fv(un("color"),rgb(part.color));gl.uniform1f(un("stage"),stage);const f=finishOf(part);gl.uniform1f(un("alpha"),f.opacity);gl.uniform1f(un("shine"),f.metallic);gl.uniform1f(un("roughness"),f.roughness);gl.uniform1f(un("glow"),f.emission);gl.uniform1f(un("pattern"),TEXTURES[part.material]||(part.material==="matte"?5:0));gl.drawArrays(gl.TRIANGLES,0,count);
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
  let moving=false;const placed=[];
  parts.forEach((p,i)=>{
   const age=Math.min(1,Math.max(0,(now-born[i])/520));if(age<1)moving=true;if(!age)return;
   const k=age-1,ease=1+2.7*k*k*k+1.7*k*k;placed.push([p,place(p,(1-age)**2*view.radius*1.2,Math.max(.01,ease))]);
  });
  // First from the sun, for the shadows.
  const span=view.radius*1.9,side=norm([SUN[2],0,-SUN[0]]),over=[SUN[1]*side[2]-SUN[2]*side[1],SUN[2]*side[0]-SUN[0]*side[2],SUN[0]*side[1]-SUN[1]*side[0]];
  const from=view.centre.map((v,i)=>v+SUN[i]*span*2),sunView=new Float32Array([side[0],over[0],SUN[0],0,side[1],over[1],SUN[1],0,side[2],over[2],SUN[2],0,-dot(side,from),-dot(over,from),-dot(SUN,from),1]);
  const flat=new Float32Array([1/span,0,0,0,0,1/span,0,0,0,0,-2/(span*4),0,0,0,-1,1]),light=mul(flat,sunView);
  current=depth;gl.useProgram(depth);gl.bindFramebuffer(gl.FRAMEBUFFER,sunFrame);gl.viewport(0,0,SIZE,SIZE);gl.clearColor(1,1,1,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix4fv(un("vp"),false,light);gl.uniformMatrix4fv(un("lvp"),false,light);
  for(const [p,at] of placed)if(finishOf(p).opacity>=.99&&finishOf(p).emission<.99)draw(p,...at);
  current=program;gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix4fv(un("vp"),false,mul(proj,look));gl.uniformMatrix4fv(un("lvp"),false,light);gl.uniform3fv(un("eye"),eye);gl.uniform3fv(un("sun"),SUN);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,shadows);gl.uniform1i(un("shadows"),0);
  gl.uniform1f(un("ground"),view.floor);gl.uniform1f(un("height"),view.radius);gl.uniform1f(un("grain"),4/view.radius);
  // A round stage under the model.
  const d=view.radius*2.6;
  const stage={shape:"cylinder",size:[d,view.radius*.02,d],position:[view.centre[0],view.floor-view.radius*.012,view.centre[2]],rotation:[0,0,0],color:"#23262e"};
  draw(stage,...place(stage),1);
  const clear=[];
  for(const [p,at] of placed)if(finishOf(p).opacity<.99)clear.push([p,at]);else draw(p,...at);
  // Glass last, so what is behind it shows through.
  if(clear.length){clear.sort((a,b)=>dot(back,minus(a[0].position,b[0].position)));gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);for(const [p,placed] of clear)draw(p,...placed);gl.depthMask(true);gl.disable(gl.BLEND)}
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
 return {canvas,reset(){yaw=.7;pitch=.38;zoom=1;spin=false;wake()},orbit(){spin=!spin;wake();return spin},preset(name){spin=false;if(name==="front"){yaw=0;pitch=0}else if(name==="top"){yaw=0;pitch=1.45}else if(name==="side"){yaw=Math.PI/2;pitch=0}else{yaw=.7;pitch=.38}wake()},set(next){
  const now=performance.now();
  born=next.map((_,i)=>born[i]??now+Math.min(1400,(i-parts.length)*(next.length>150?6:45)));parts=next;canvas.setAttribute("aria-label","3D model with "+next.length+" parts. Drag or use arrow keys to turn it.");wake();
 }};
}
// Binary glTF with one coloured material per colour, readable by Blender, Unity, Godot and phone viewers.
export function glb(model){
 // One glTF material for each colour and finish.
 const finish=p=>JSON.stringify([p.color,finishOf(p)]),looks=[...new Set(model.parts.map(finish))],views=[],accessors=[],chunks=[],primitives=[];let size=0;
 const add=(data,bounded)=>{
  views.push({buffer:0,byteOffset:size,byteLength:data.byteLength,target:34962});chunks.push(data);size+=data.byteLength;
  const a={bufferView:views.length-1,componentType:5126,count:data.length/3,type:"VEC3"};
  if(bounded){a.min=[1e9,1e9,1e9];a.max=[-1e9,-1e9,-1e9];for(let i=0;i<data.length;i++){a.min[i%3]=Math.min(a.min[i%3],data[i]);a.max[i%3]=Math.max(a.max[i%3],data[i])}}
  accessors.push(a);return accessors.length-1;
 };
 for(const look of looks){
  const [color,finishProps]=JSON.parse(look);
  const P=[],N=[];
  for(const p of model.parts.filter(x=>finish(x)===look)){
   const [sp,sn]=meshOf(p),[m,n]=place(p);
   for(let i=0;i<sp.length;i+=3){
    const [x,y,z]=[sp[i],sp[i+1],sp[i+2]];
    for(let r=0;r<3;r++)P.push(m[r]*x+m[4+r]*y+m[8+r]*z+m[12+r]);
    N.push(...norm([0,1,2].map(r=>n[r]*sn[i]+n[3+r]*sn[i+1]+n[6+r]*sn[i+2])));
   }
  }
  const linear=rgb(color).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  primitives.push({attributes:{POSITION:add(new Float32Array(P),true),NORMAL:add(new Float32Array(N))},material:primitives.length,color:linear,finishProps});
 }
 const json={asset:{version:"2.0",generator:"Qevora Nova Loom 3D 2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:model.name}],materials:primitives.map(({color,finishProps:f})=>({pbrMetallicRoughness:{baseColorFactor:[...color,f.opacity],metallicFactor:f.metallic,roughnessFactor:f.roughness},...(f.opacity<.99?{alphaMode:"BLEND"}:{}),...(f.emission?{emissiveFactor:color.map(v=>v*f.emission)}:{}),doubleSided:true})),
  meshes:[{primitives:primitives.map(({color,finishProps,...p})=>p)}],accessors,bufferViews:views,buffers:[{byteLength:size}]};
 let text=new TextEncoder().encode(JSON.stringify(json));const pad=(4-text.length%4)%4;
 text=new Uint8Array([...text,...Array(pad).fill(32)]);
 const out=new Uint8Array(12+8+text.length+8+size),view=new DataView(out.buffer);
 [0x46546C67,2,out.length,text.length,0x4E4F534A].forEach((v,i)=>view.setUint32(i*4,v,true));out.set(text,20);
 let at=20+text.length;view.setUint32(at,size,true);view.setUint32(at+4,0x004E4942,true);at+=8;
 for(const c of chunks){out.set(new Uint8Array(c.buffer),at);at+=c.byteLength}
 return out;
}
