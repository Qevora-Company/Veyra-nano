"use strict";
const test=require("node:test"),assert=require("node:assert"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawn}=require("node:child_process"),readline=require("node:readline"),{build}=require("./build.js");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"veyra-core-")),program=process.env.VEYRA_CORE||build(tmp);
test.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
function start(home){
 const child=spawn(program,[home],{stdio:["pipe","pipe","inherit"]}),waiting=new Map();let n=0;
 readline.createInterface({input:child.stdout}).on("line",l=>{const m=JSON.parse(l);waiting.get(m.n)(m);waiting.delete(m.n)});
 return {ask:(op,more)=>new Promise(r=>{waiting.set(++n,r);child.stdin.write(JSON.stringify({n,op,...more})+"\n")}),
  raw:t=>child.stdin.write(t),close:()=>new Promise(r=>{child.on("exit",r);child.stdin.end()}),kill:()=>new Promise(r=>{child.on("exit",r);child.kill("SIGKILL")})};
}
const chat=(id,title,text,updated="2027-01-01")=>({id,title,updated,text,chat:JSON.stringify({chat:{id,title},messages:[{role:"user",content:text}]})});
test("keeps chats, finds words in them, and survives being killed",async()=>{
 const home=path.join(tmp,"Vé yra");let core=start(home);
 assert.equal((await core.ask("hello")).value.engine,"qore");
 assert.equal((await core.ask("list")).ok,false,"nothing works before an account is open");
 assert.deepEqual(await core.ask("open",{id:"user-1"}),{n:3,ok:true,value:0});
 await core.ask("save",chat("a","Trip to Cairo","Where can I see the pyramids?\nAnd \"quotes\" too"));
 await core.ask("save",chat("b","Rust help","The borrow checker and pyramids of doom pyramids"));
 await core.ask("save",chat("c","عربي","أين أجد أفضل القهوة في القاهرة؟"));
 assert.deepEqual((await core.ask("list")).value.map(x=>x.id),["a","b","c"]);
 assert.deepEqual((await core.ask("search",{query:"PYRAMIDS"})).value.map(x=>x.id),["b","a"]);
 assert.deepEqual((await core.ask("search",{query:"pyramids",limit:1})).value.length,1);
 assert.deepEqual((await core.ask("search",{query:"cairo pyramids"})).value.map(x=>x.id),["a"],"every word must be there, in the title or the text");
 const arabic=(await core.ask("search",{query:"القاهرة"})).value;
 assert.equal(arabic[0].id,"c");assert.ok(!arabic[0].snippet.includes("\ufffd"));assert.ok(arabic[0].snippet.includes("القاهرة"));
 assert.deepEqual((await core.ask("search",{query:"  "})).value,[]);
 await core.kill();core=start(home);
 assert.equal((await core.ask("open",{id:"user-1"})).value,3);
 assert.equal((await core.ask("chat",{id:"a"})).value.messages[0].content,"Where can I see the pyramids?\nAnd \"quotes\" too");
 assert.equal((await core.ask("chat",{id:"zzz"})).value,null);
 await core.ask("save",chat("a","Trip to Luxor","temples"));
 assert.deepEqual((await core.ask("search",{query:"cairo"})).value,[]);
 assert.equal((await core.ask("list")).value.length,3);
 await core.ask("drop",{id:"b"});assert.equal((await core.ask("list")).value.length,2);
 assert.equal((await core.ask("open",{id:"user-2"})).value,0,"another account sees nothing");
 assert.deepEqual((await core.ask("search",{query:"temples"})).value,[]);
 assert.equal(await core.close(),0);
});
test("refuses names that leave the folder, and ignores lines that are not questions",async()=>{
 const home=path.join(tmp,"safe"),core=start(home);
 assert.equal((await core.ask("open",{id:"../x"})).ok,false);
 core.raw("not json\n\n");
 await core.ask("open",{id:"me"});
 for(const id of ["../up","a/b","","x".repeat(81),"a\\b","."])assert.equal((await core.ask("save",chat(id,"t","x"))).ok,false,id);
 assert.equal((await core.ask("nonsense",{id:"a"})).ok,false);
 await core.ask("note",{id:"draft",value:"hi\nthere"});
 assert.equal((await core.ask("note",{id:"draft"})).value.value,"hi\nthere");
 await core.ask("save",chat("a","t","x"));
 // A damaged file is skipped.
 fs.writeFileSync(path.join(home,"me","broken.chat"),'{"title":"x"');
 assert.equal((await core.ask("open",{id:"me"})).value,1);
 await core.ask("wipe");
 assert.deepEqual(fs.readdirSync(path.join(home,"me")).filter(n=>!n.startsWith("broken")),[]);
 assert.deepEqual((await core.ask("list")).value,[]);
 await core.close();
});
test("searches 300 long chats quickly",async()=>{
 const core=start(path.join(tmp,"many"));await core.ask("open",{id:"me"});
 const long="Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(800);
 for(let i=0;i<300;i++)await core.ask("save",chat("c"+i,"Chat "+i,long+" needle"+i+" end"));
 const t=Date.now(),r=(await core.ask("search",{query:"needle27"})).value;const ms=Date.now()-t;
 assert.equal(r.length,11);assert.ok(ms<1500,ms+" ms");console.log("searched 14 MB in "+ms+" ms");
 await core.close();
});
