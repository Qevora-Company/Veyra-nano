"use strict";
// Starts the Qore part and passes lines to and from it. If it stops, the next question starts it again.
const {spawn}=require("node:child_process"),readline=require("node:readline"),fs=require("node:fs");
module.exports=function(program,folder,answer){
 let child=null,opened=null,falls=0;const waiting=new Map();
 const fail=n=>answer({n,ok:false,value:null});
 function start(){
  if(child||falls>4||!fs.existsSync(program))return child;
  const own=child=spawn(program,[folder],{stdio:["pipe","pipe","ignore"],windowsHide:true});
  const gone=()=>{if(child!==own)return;child=null;falls++;for(const n of waiting.keys())fail(n);waiting.clear()};
  own.on("error",gone);own.on("exit",gone);own.stdin.on("error",()=>{});
  readline.createInterface({input:own.stdout}).on("line",line=>{let m;try{m=JSON.parse(line)}catch{return}if(waiting.delete(m.n))answer(m)});
  // A new start has to know whose chats to open.
  if(opened)own.stdin.write(JSON.stringify({...opened,n:-1})+"\n");
  return child;
 }
 return {
  ask(line){let m;try{m=JSON.parse(line)}catch{return}if(!Number.isSafeInteger(m.n))return;if(!start())return fail(m.n);if(m.op==="open")opened=m;waiting.set(m.n,true);child.stdin.write(JSON.stringify(m)+"\n")},
  stop(){const c=child;child=null;falls=99;c?.stdin.end()},get running(){return !!child}
 };
};
