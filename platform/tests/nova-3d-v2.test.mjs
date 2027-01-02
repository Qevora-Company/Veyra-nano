import {readModel,glb,NOVA_3D_VERSION} from '../public/view3d.js';
import assert from 'node:assert/strict';
const parts=[
 {shape:'loft',size:[2.0,4.9,.9],rotation:[90,0,0],position:[0,.80,0],sections:[[-.5,.35,.20,0,0,4],[-.37,.5,.38,0,0,6],[.3,.48,.42,0,0,5],[.5,.32,.15,0,0,4]],color:'#a52429',material:'paint',roughness:.2},
 {shape:'loft',size:[1.5,2.2,.85],rotation:[90,0,0],position:[0,1.38,-.2],sections:[[-.5,.01,.1],[-.27,.43,.44],[.20,.43,.44],[.5,.02,.1]],color:'#596d82',material:'glass',opacity:.65},
 {shape:'cylinder',size:[.8,.3,.8],position:[.99,.42,1.58],rotation:[0,0,90],mirror:'xz',color:'#141414',material:'rubber'},
 {shape:'cylinder',size:[.56,.32,.56],position:[1.01,.42,1.58],rotation:[0,0,90],mirror:'xz',color:'#aeb3bc',material:'chrome'},
 {shape:'tube',size:[1.8,.5,2.4],position:[-.05,1.05,-.1],path:[[-.45,-.2,-.45,.03],[-.47,.1,-.18,.03],[-.47,.4,.2,.03],[-.38,.1,.46,.03]],mirror:'x',color:'#dfe3e8',material:'chrome'},
 {shape:'mesh',size:[1,.3,.15],position:[0,.73,2.47],vertices:[[-.5,-.5,0],[.5,-.5,0],[.45,.5,0],[-.45,.5,0]],faces:[[0,1,2],[0,2,3]],smooth:false,color:'#141821',material:'matte'},
 {shape:'box',size:[.58,.18,.1],position:[.61,.79,2.30],mirror:'x',color:'#e6fbff',material:'glow'},
 {shape:'box',size:[.58,.17,.1],position:[.61,.82,-2.30],mirror:'x',color:'#ff332e',material:'glow'},
 {shape:'box',size:[.24,.12,.4],position:[.91,1.44,.63],mirror:'x',color:'#a52429',material:'paint'},
 {shape:'box',size:[.12,.1,.17],position:[.8,1.35,.63],mirror:'x',color:'#17191c',material:'matte'},
];
const src=JSON.stringify({name:'Nova GT concept',parts});
const model=readModel(src);
assert.equal(NOVA_3D_VERSION,'2.0');assert.equal(model.parts.length,parts.reduce((s,p)=>s+(p.mirror==='xz'?4:p.mirror==='x'?2:1),0));assert(model.triangles>1000);
const out=glb(model);const dv=new DataView(out.buffer);assert.equal(dv.getUint32(0,true),0x46546c67);assert.equal(dv.getUint32(8,true),out.length);const doc=JSON.parse(new TextDecoder().decode(out.slice(20,20+dv.getUint32(12,true))));assert(doc.materials.some(m=>m.alphaMode==='BLEND'));assert(doc.materials.some(m=>m.pbrMetallicRoughness.metallicFactor===1));assert(doc.materials.some(m=>m.emissiveFactor));for(const a of doc.accessors)assert(a.count>0);
const bad=readModel(JSON.stringify({parts:[{shape:'mesh',vertices:[[0,0,0],[.5,0,0],[0,.5,0]],faces:[[0,0,2],[0,1,99]]}]}));assert.equal(bad.parts.length,0);
const limited=readModel(JSON.stringify({parts:[{shape:'sphere',repeat:64,step:[1,0,0],around:64,mirror:'xz',position:[1,0,0]}]}));assert(limited.parts.length<=900);assert(limited.triangles<=350000);
console.log('PASS GLB and geometry:',model.parts.length,'parts',model.triangles,'triangles',out.length,'bytes; bounded',limited.parts.length);
