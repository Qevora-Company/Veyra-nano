// Small intent classifier for local actions. No generated shell commands or cloud calls.
import model from "./router.js";
const vocabulary=new Map(model.vocab.map((t,i)=>[t,i]));
const unpack=([scale,bytes])=>Float32Array.from(atob(bytes),c=>((c.charCodeAt(0)<<24)>>24)*scale);
const a=unpack(model.a),b=unpack(model.b);
function predict(f){
 const ids=[...f].map(t=>vocabulary.get(t)).filter(i=>i!==undefined);
 if(!ids.length||ids.length/f.size<.52)return;
 const hidden=new Float32Array(24);
 for(const id of ids)for(let j=0;j<24;j++)hidden[j]+=a[id*24+j];
 const p=new Float32Array(model.actions.length);
 hidden.forEach((v,j)=>{
  const h=Math.tanh(v/Math.sqrt(ids.length));
  for(let i=0;i<p.length;i++)p[i]+=h*b[j*p.length+i];
 });
 const max=Math.max(...p);
 const confidence=1/p.reduce((sum,x)=>sum+Math.exp(x-max),0);
 const index=p.indexOf(max);
 if(confidence<.78||index===p.length-1)return;
 const [reply,tool]=model.actions[index];
 return {reply:reply.replace(/open the plugin gallery/gi,"browse the Tools page"),tool};
}
function features(s){
 const a=" "+s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()+" ";
 const f=new Set();
 for(let i=0;i<a.length-2;i++)f.add(a.slice(i,i+3));
 return f;
}
export function nano(input){
 const math=input.trim().match(/^(?:calculate\s+|what is\s+)?(-?\d+(?:\.\d+)?)\s*([+*/×÷-])\s*(-?\d+(?:\.\d+)?)\??$/i);
 if(math){
  const a=Number(math[1]),b=Number(math[3]),op=math[2];
  const value=op==="+"?a+b:op==="-"?a-b:"*×".includes(op)?a*b:a/b;
  return {reply:Number.isFinite(value)?a+" "+op+" "+b+" = "+Number(value.toPrecision(14)):"That calculation is undefined."};
 }
 const task=input.match(/^(sort(?: lines)?|deduplicate|remove duplicates|count words|format json|uppercase|lowercase|رتب|عد الكلمات)\s*[:\n]\s*([\s\S]+)$/i);
 if(task){
  const op=task[1].toLowerCase(),text=task[2];
  if(["count words","عد الكلمات"].includes(op))return {reply:String(text.trim().split(/\s+/).filter(Boolean).length)+" words"};
  let result;
  if(op==="format json"){
   try{result=JSON.stringify(JSON.parse(text),null,2)}catch{return {reply:"I couldn’t parse this JSON. Check the quotes, brackets and commas."}}
  }else if(op==="uppercase")result=text.toUpperCase();
  else if(op==="lowercase")result=text.toLowerCase();
  else {
   const lines=text.split(text.includes("\n")?"\n":",").map(l=>l.trim()).filter(Boolean);
   result=(op.startsWith("sort")||op==="رتب"?lines.sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})):[...new Set(lines)]).join("\n");
  }
  return {reply:"```"+(op==="format json"?"json":"txt")+"\n"+result+"\n```"};
 }
 return predict(features(input.slice(0,500)))||{reply:"This task is outside Nano Local’s tools. Switch to Kestrel for a cloud reply, or type “help” to see local actions.",retry:true};
}
