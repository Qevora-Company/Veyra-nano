import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import worker,{validateCompletion} from "../dist/worker.mjs";
const db=new DatabaseSync(":memory:");db.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
function statement(sql,args=[]){return {bind:(...v)=>statement(sql,v),first:async()=>db.prepare(sql).get(...args)||null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>({meta:db.prepare(sql).run(...args)})}}
const env={DB:{prepare:statement,batch:async statements=>Promise.all(statements.map(s=>s.run()))}};
const request=(path,method="GET",body,cookie,origin="https://q.example")=>worker.fetch(new Request("https://q.example"+path,{method,headers:{...(body===undefined?{}:{"content-type":"application/json"}),...(cookie?{cookie}:{}),...(method==="GET"?{}:{origin})},body:body===undefined?undefined:JSON.stringify(body)}),env);
const raw="a".repeat(64),hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),x=>x.toString(16).padStart(2,"0")).join("");
db.prepare("INSERT INTO users VALUES(?,?,?,?)").run("gh_1","Tester","tester",0);db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash,"gh_1",Math.floor(Date.now()/1000)+600);
const session="__Host-qevora="+raw;
test("static sites and offline state",async()=>{for(const p of ["/","/developers","/logo.png"]){assert.equal((await request(p)).status,200)}const s=await(await request("/api/status")).json();assert.equal(s.auth,true);assert.equal(s.githubOAuth,false);assert.deepEqual(s.models.map(m=>m.id),["veyra-kestrel","nova-loom"]);assert.equal(s.models[0].available,false);assert.equal((await request("/auth/github")).status,503)});
test("auth and origin isolation",async()=>{assert.equal((await request("/api/keys")).status,401);assert.equal((await request("/api/keys","POST",{name:"test"},session,"https://evil.example")).status,403);assert.equal((await(await request("/api/me","GET",undefined,session)).json()).user.id,"gh_1");assert.equal((await request("/v1/chat/completions","POST",{})).status,401)});
test("API keys hashed and revoked",async()=>{const r=await request("/api/keys","POST",{name:"Test"},session);assert.equal(r.status,201);const k=await r.json();assert.match(k.key,/^qv_[a-f0-9]{64}$/);const rows=await(await request("/api/keys","GET",undefined,session)).json();assert.equal(rows.keys[0].name,"Test");assert.equal(rows.keys[0].key,undefined);assert.notEqual(db.prepare("SELECT hash FROM api_keys").get().hash,k.key);assert.equal((await request("/api/keys/"+k.id,"DELETE",undefined,session)).status,200);assert.equal(db.prepare("SELECT count(*) n FROM api_keys").get().n,0)});
test("completion never fakes a model",()=>{assert.match(validateCompletion({model:"veyra-kestrel-plus"},env),/not connected/);assert.match(validateCompletion({model:"other"},env),/Unknown/);const conf={INFERENCE_URL:"https://origin.example",INFERENCE_TOKEN:"secret",PLUS_ENABLED:"true"};assert.equal(validateCompletion({model:"veyra-kestrel-plus",messages:[{role:"user",content:"Hi"}]},conf),null);assert.match(validateCompletion({model:"veyra-kestrel-plus",messages:[{role:"user",content:"Hi"}],stream:true},conf),/Streaming/)});
// Accounts are made by Google, GitHub or verified email; tests create the rows those paths create.
let people=0;
async function signup(name){
 const id="t_"+ ++people,raw=String(people).padStart(64,"0");
 db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(id,name,"Email",Math.floor(Date.now()/1000));
 db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),x=>x.toString(16).padStart(2,"0")).join(""),id,Math.floor(Date.now()/1000)+600);
 return new Response(null,{headers:{"set-cookie":"__Host-qevora="+raw}});
}
test("personal-key sign-in and anonymous registration are gone",async()=>{
 for(const p of ["/api/register","/api/login"])assert.equal((await request(p,"POST",{name:"x",key:"veyra_"+raw})).status,401);
 const html=await(await request("/login")).text();assert.doesNotMatch(html,/personal key|access-form|create-tab/i);assert.match(html,/id="password"/);
});
test("search shows the sites, cites them and saves them; thinking is streamed",async t=>{
 const cookie=(await signup("Searcher")).headers.get("set-cookie");
 let sent,asked,fail=false,limited=false;
 t.mock.method(globalThis,"fetch",async(url,init)=>{
  if(String(url).includes("wikipedia.org"))return fail?new Response("no",{status:503}):Response.json({query:{pages:{7:{index:1,title:"Wiki page",fullurl:"https://en.wikipedia.org/wiki/X",extract:"Old fact"}}}});
  assert.equal(url,"https://api.tavily.com/search");asked=JSON.parse(init.body).query;assert.equal(init.headers["x-tavily-access-mode"],"keyless");
  if(limited)return new Response("no",{status:429});
  return Response.json({results:[{title:"A [page]",url:"https://example.com/a_(b)",content:"Fresh fact"},{title:"Bad",url:"javascript:alert(1)",content:"x"}]});
 });
 env.AI={run:async(id,input)=>{sent={id,input};return new ReadableStream({start(c){for(const d of [{reasoning_content:"Let me see."},{content:"Answer [1]."}])c.enqueue(new TextEncoder().encode("data: "+JSON.stringify({choices:[{delta:d}]})+"\n\n"));c.close()}})}};
 t.after(()=>delete env.AI);
 const ask=async extra=>(await(await request("/api/chat","POST",{model:"veyra-kestrel",message:"What is new? [Selected skill] secret",query:"What is new?",stream:true,...extra},cookie)).text()).split("\n\n").filter(Boolean).map(x=>JSON.parse(x.slice(6)));
 const events=await ask({search:true,mode:"thinking"});
 assert.equal(asked,"What is new?");assert.match(sent.id,/glm/);assert.match(sent.input.messages.at(-1).content,/Fresh fact/);
 assert.deepEqual(events.find(e=>e.sources).sources.map(x=>x.url),["https://example.com/a_%28b%29"]);
 assert.equal(events.find(e=>e.thinking).thinking,"Let me see.");
 const done=events.find(e=>e.done);assert.match(done.appendix,/\[A page\]\(https:\/\/example\.com/);
 const saved=db.prepare("SELECT role,content FROM messages WHERE chat_id=? ORDER BY id").all(done.chat_id);
 assert.doesNotMatch(saved[0].content,/Web results/);assert.match(saved[1].content,/\*\*Sources\*\*/);
 limited=true;const wiki=(await ask({search:true})).find(e=>e.sources);assert.equal(wiki.scope,"wikipedia");assert.match(sent.input.messages.at(-1).content,/Only Wikipedia/);
 fail=true;const off=await ask({search:true});assert.equal(off.find(e=>e.sources).searched,false);assert.match(sent.input.messages.at(-1).content,/search was tried and failed/);
 assert.equal(off.some(e=>e.thinking),false);
});
test("asking for a plugin adds the plugin brief",async t=>{
 const cookie=(await signup("Maker")).headers.get("set-cookie");let sent;
 env.AI={run:async(_,input)=>{sent=input;return {response:"ok"}}};t.after(()=>delete env.AI);
 const ask=content=>request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content}]},cookie);
 await ask("Make me a plugin for checking recipes");assert.match(sent.messages[0].content,/Review & add/);
 await ask("What is a plugin?");assert.doesNotMatch(sent.messages[0].content,/Review & add/);
});

import {nano} from "../public/nano.js";
test("local intent routing, text tools and unsupported tasks",()=>{
 assert.equal(nano("pleas open github").tool,"repo-form");
 assert.equal(nano("export my chat").tool,"export");
 assert.equal(nano("can you open Gmail").tool,"gmail-form");
 assert.equal(nano("what is the capital of France?").retry,true);
 assert.match(nano("sort: mango, lime, apple").reply,/apple\nlime\nmango/);
 assert.equal(nano("6 * 7").reply,"6 * 7 = 42");
 assert.match(nano("format json: {").reply,/parse/);
});
test("plan requests are reversible and never grant privileges",async()=>{
 assert.equal((await request("/api/plan")).status,401);
 for(const requested of ["team","plus",null]){
  const r=await (await request("/api/plan","POST",{requested},session)).json();
  assert.equal(r.tier,"free");assert.equal(r.requested,requested);assert.equal(r.day,10);
 }
});
test("verified email, password setup, phone and replay protection",async t=>{
 const {publicKey,privateKey}=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",publicKey);
 const issuer="https://auth.example",email="test@example.invalid",aud="testapp";
 const cf={...env,ACCESS_ISSUER:issuer,ACCESS_AUD:aud};
 t.mock.method(globalThis,"fetch",async url=>{
  assert.equal(url,issuer+"/cdn-cgi/access/certs");
  return Response.json({keys:[{...jwk,kid:"test"}]});
 });
 const cookie=r=>r.headers.getSetCookie().find(s=>s.startsWith("__Host-qevora=")).split(";")[0];
 const begin=await worker.fetch(new Request("https://q.example/auth/email?next=/developers"),cf);
 const encode=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const signed=encode({alg:"RS256",kid:"test"})+"."+encode({iss:issuer,email,aud:[aud],exp:Date.now()/1000+180});
 const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,new TextEncoder().encode(signed));
 const verify=()=>worker.fetch(new Request("https://q.example"+begin.headers.get("location"),{headers:{cookie:begin.headers.get("set-cookie").split(";")[0],"Cf-Access-Jwt-Assertion":signed+"."+Buffer.from(signature).toString("base64url")}}),cf);
 const verified=await verify();
 assert.equal(verified.headers.get("location"),"/developers?security=1");
 assert.equal((await verify()).status,401);
 const password=crypto.randomUUID();
 const setup=()=>request("/api/password/setup","POST",{password,phone:"+12025550100"},cookie(verified));
 assert.equal((await setup()).status,200);assert.equal((await setup()).status,401);
 assert.equal((await request("/api/password","POST",{email,password:password+"x"})).status,401);
 const login=await request("/api/password","POST",{email,password});
 assert.equal(login.status,200);
 assert.equal((await(await request("/api/me","GET",undefined,cookie(login))).json()).user.name,"test");
});
test("page modules reference a consistent version",async()=>{
 const chat=await(await request("/chat")).text();
 const path=chat.match(/src="(\/static\/[a-f0-9]+\/chat.js)"/)[1];
 const src=await(await request(path)).text();
 for(const p of src.matchAll(/from "(\/static\/[^"]+)"/g))assert.equal((await request(p[1])).status,200);
});
import {voice} from "../public/voice.js";
test("voice handoff, read aloud, restart and stop with browser doubles",t=>{
 const ui={},$=key=>ui[key]??={setAttribute(k,v){this[k]=v}};
 let rec,spoken,transcript;
 const browser={SpeechRecognition:class {start(){rec=this;this.onstart()}abort(){}},speechSynthesis:{speak(u){spoken=u},cancel(){}}};
 const globals={window:browser,speechSynthesis:browser.speechSynthesis,SpeechSynthesisUtterance:class {constructor(text){this.text=text}},document:{addEventListener(){}}};
 Object.assign(globalThis,globals);
 t.after(()=>{for(const k in globals)delete globalThis[k]});
 $("language").value="ar-EG";$("prompt").value="";
 const c=voice({$,setText:(k,v)=>$(k).textContent=v,send:text=>transcript=text,warn:()=>{},ready:()=>true});
 $("call").onclick();assert.equal(rec.lang,"ar-EG");
 const first=rec;
 rec.onresult({results:[[{transcript:"مرحبا"}]]});rec.onend();
 assert.equal(transcript,"مرحبا");
 c.speak("أهلا");assert.equal(spoken.text,"أهلا");spoken.onend();
 assert.notEqual(rec,first);const last=rec;
 $("hangup").onclick();spoken.onend();assert.equal(rec,last);assert.equal(c.active,false);
});
test("offline Nano download embeds the complete classifier",async()=>{
 const r=await request("/Veyra-Nano-Local.html");
 assert.match(r.headers.get("content-disposition"),/attachment/);
 const html=await r.text();
 assert.match(html,/function nano\(/);assert.match(html,/const model=/);
 assert.doesNotMatch(html,/__MODEL__|<script src=|^import /m);
 assert.match(html,/default-src 'none'/);
});
import {github} from "../public/github.js";
test("GitHub file imports restrict paths and decode UTF-8",async t=>{
 t.mock.method(globalThis,"fetch",async (url,opts)=>{
  assert.equal(url,"https://api.github.com/repos/org/demo/contents/src/My%20file.rs");
  assert.equal(opts.credentials,"omit");
  return Response.json({type:"file",size:10,path:"src/My file.rs",encoding:"base64",content:Buffer.from("مرحبا").toString("base64")});
 });
 const repo="org/demo",type="file";
 await assert.rejects(github({repo,type,path:"../config"}));
 assert.match((await github({repo,type,path:"src/My file.rs"})).content,/مرحبا/);
});

test("profile and weekly and five-hour windows persist separately",async()=>{
 const r=await request("/api/profile","POST",{name:"Tester",language:"ar-EG",model:"nano-local"},session);
 assert.equal((await r.json()).language,"ar-EG");
 db.prepare("INSERT OR REPLACE INTO budgets VALUES(?,?,?,?,?)").run("gh_1",1,15,Math.floor(Date.now()/1000)+4000,23);
 const state=await(await request("/api/plan","GET",undefined,session)).json();
 assert.equal(state.shortUsed,0);assert.equal(state.weekUsed,23);
 assert.equal(state.short,10);assert.equal(state.weekly,60);
});
for(const provider of ["github","gmail"])test(provider+" session connection, provider access and disconnect",async t=>{
 const github=provider==="github",id=github?"github":"google";
 const prefix=id.toUpperCase();
 for(const name of ["CLIENT_ID","CLIENT_SECRET"]){
  const key=prefix+"_"+name;env[key]="fixture";t.after(()=>delete env[key]);
 }
 const token="test-only-provider-token";
 const mock=t.mock.method(globalThis,"fetch",async(url,opts)=>{
  if(url.endsWith("token"))return Response.json({access_token:token,expires_in:3600});
  assert.equal(opts.headers.authorization,"Bearer "+token);
  if(url.endsWith("/user"))return Response.json({login:"octo",id:12});
  if(url.endsWith("/userinfo"))return Response.json({sub:"55",email_verified:true,email:"test@example.org"});
  if(url.endsWith("/drafts")){assert.equal(opts.method,"POST");return Response.json({id:"draft"})}
  if(url.includes("/user/repos?"))return Response.json([{full_name:"test/project"}]);
  throw Error("Unexpected provider operation")
 });
 const start=await request("/auth/"+id+"?connect=1","GET",undefined,session);
 const auth=new URL(start.headers.get("location"));
 const callback=new URL(auth.searchParams.get("redirect_uri")).pathname+"?code=test&state="+auth.searchParams.get("state");
 const cookies=session+"; "+start.headers.get("set-cookie").split(";")[0];
 assert.equal((await request(callback,"GET",undefined,cookies)).headers.get("location"),"/chat?connected="+provider);
 assert.ok((await request(callback,"GET",undefined,cookies)).status>=400);
 assert.ok(!db.prepare("SELECT secret FROM connections WHERE provider=?").get(provider).secret.includes(token));
 const path="/api/plugins/"+provider;
 const payload=github?{action:"list"}:{action:"draft",to:"test@example.org",subject:"Hi",text:"Hello"};
 const response=await request(path,"POST",payload,session);
 assert.equal(response.status,200);
 assert.equal(mock.mock.callCount(),3);
 assert.equal((await request(path,"DELETE",undefined,session)).status,200);
 assert.equal((await request(path,"POST",payload,session)).status,401);
});
test("workspace routes, provider limits and unauthenticated lookups",async()=>{
 for(const p of ["/home","/models","/tools","/plugins","/docs","/credits","/status","/login","/register"])assert.equal((await request(p)).status,200);
 assert.equal((await request("/api/lookup","POST",{tool:"news",query:"Rust"})).status,401);
 assert.equal((await request("/api/lookup","POST",{tool:"https://example.org",query:"x"},session)).status,400);
 const data={messages:[{role:"user",content:"hello"}],model:"veyra-kestrel",max_tokens:8192};
 assert.equal(validateCompletion(data,{AI:{}}),null);
 assert.match(validateCompletion({...data,max_tokens:8193},{AI:{}}),/8192/);
});
test("tools use fixed hosts, reject redirects, return source data",async t=>{
 const fixtures={"en.wikipedia.org":{query:{search:[{title:"Earth",snippet:"planet",pageid:1}]}},"geocoding-api.open-meteo.com":{results:[{name:"Cairo",country:"Egypt",latitude:30,longitude:31}]},"api.open-meteo.com":{current:{temperature_2m:21,wind_speed_10m:10,time:"12:00"}},"api.stackexchange.com":{items:[{title:"Question",answer_count:1,link:"https://stackoverflow.com"}]},"pypi.org":{info:{name:"example",version:"1",summary:"Package",package_url:"https://pypi.org"}},"registry.npmjs.org":{name:"react",version:"1",description:"test"},"api.dictionaryapi.dev":[{meanings:[{partOfSpeech:"noun",definitions:[{definition:"example"}]}]}],"hn.algolia.com":{hits:[{title:"Test",created_at:"2026-12-01",objectID:1}]}};
 t.mock.method(globalThis,"fetch",async(url,init)=>{assert.equal(init.redirect,"error");assert.ok(Object.hasOwn(fixtures,url.host));return Response.json(fixtures[url.host])});
 for(const tool of ["wikipedia","weather","stack","python","npm","dictionary","news"]){
  const r=await request("/api/lookup","POST",{tool,query:"test"},session);
  assert.equal(r.status,200);assert.equal((await r.json()).items.length,1);
 }
});
test("hosted prompt avoids mandatory introductions and allows continuation after a long answer",async t=>{
 let calls=0;
 env.AI={run:async(id,input)=>{
  assert.match(input.messages[0].content,/Do not introduce yourself/);
  assert.equal(input.max_tokens,16000);
  assert.ok(input.messages.slice(1).reduce((n,x)=>n+x.content.length,0)<=120000);
  return {choices:[{message:{content:calls++?"done":"x".repeat(18000)},finish_reason:calls===1?"length":"stop"}]};
 }};
 t.after(()=>delete env.AI);
 const data={model:"veyra-kestrel",message:"Explain a tree"};
 const first=await(await request("/api/chat","POST",data,session)).json();
 assert.equal(first.finish_reason,"length");
 const next=await(await request("/api/chat","POST",{...data,chat_id:first.chat_id,message:"continue"},session)).json();
 assert.equal(next.message.content,"done");
});
if(process.env.VEYRA_LIVE_TOOLS==="1")test("public APIs connectivity report",async()=>{
 for(const [tool,query] of Object.entries({wikipedia:"Cairo",weather:"Alexandria",stack:"javascript",python:"requests",npm:"react",dictionary:"hello",news:"Python"})){
  const res=await request("/api/lookup","POST",{tool,query},session);
  const data=await res.json();
  console.log("LIVE_TOOL",tool,res.status,data.items?.length||0);
 }
});
test("dictionary fails over without following arbitrary redirects",async t=>{
 t.mock.method(globalThis,"fetch",async(url,init)=>{
  assert.equal(init.redirect,"error");
  if(url.hostname==="api.dictionaryapi.dev")return new Response("",{status:502});
  assert.equal(url.hostname,"api.datamuse.com");return Response.json([{word:"hello",defs:["n\ta greeting"]}])
 });
 const r=await request("/api/lookup","POST",{tool:"dictionary",query:"hello"},session);
 assert.equal((await r.json()).items[0][1],"a greeting");
});

test("plugin route is a page, not a chat dialog",async()=>{
 const chat=await(await request("/chat")).text();
 assert.doesNotMatch(chat,/id="tool-dialog"/);
 assert.match(await(await request("/plugins")).text(),/class="chat-page"/);
 assert.match(await(await request("/plans")).text(),/class="chat-page"/);
});
test("dedicated Kestrel uses only explicitly configured HTTPS origin",async t=>{
 const model="veyra-kestrel-uncensored",data={model,messages:[{role:"user",content:"Hello"}],mode:"thinking"};
 assert.match(validateCompletion(data,{AI:{}}),/not connected/);
 assert.match(validateCompletion(data,{UNCENSORED_INFERENCE_URL:"http://example.org",UNCENSORED_INFERENCE_TOKEN:"fixture"}),/not connected/);
 env.UNCENSORED_INFERENCE_URL="https://origin.example";
 env.UNCENSORED_INFERENCE_TOKEN="fixture";
 t.after(()=>{delete env.UNCENSORED_INFERENCE_URL;delete env.UNCENSORED_INFERENCE_TOKEN});
 assert.equal(validateCompletion(data,env),null);
 assert.equal((await(await request("/api/status")).json()).models.some(m=>m.id===model),true);
 const reg=await signup("Dedicated origin test");
 const cookie=reg.headers.get("set-cookie").split(";")[0];
 let wrong=false;
 t.mock.method(globalThis,"fetch",async(url,init)=>{
   assert.equal(url,"https://origin.example/v1/chat/completions");
   assert.equal(init.redirect,"error");const payload=JSON.parse(init.body);
   assert.equal(payload.model,"kestrel-uncensored");assert.equal(payload.thinking,true);
   return Response.json({model:wrong?"other":"kestrel-uncensored",choices:[{message:{content:"Hello there."}}]});
 });
 const r=await request("/api/chat","POST",{model,message:"Hello",mode:"thinking"},cookie);
 assert.equal(r.status,200);assert.equal((await r.json()).message.content,"Hello there.");
 wrong=true;
 assert.equal((await request("/api/chat","POST",{model,message:"Hello",mode:"thinking"},cookie)).status,502);
});

test("Kestrel Plus models are hidden and blocked outside the Plus and Team plans",async()=>{
 const reg=await signup("Work test"),cookie=reg.headers.get("set-cookie").split(";")[0];
 const me=async()=>(await(await request("/api/me","GET",undefined,cookie)).json()).user,{id}=await me(),model="veyra-kestrel-plus-work";
 const {key}=await(await request("/api/keys","POST",{name:"Work"},cookie)).json();
 let sent;env.AI={run:async(_,input)=>{sent=input;return {response:"Done"}}};
 const paths=()=>Promise.all([
  request("/api/chat","POST",{model,message:"Plan a launch"},cookie),
  request("/api/chat","POST",{model,message:"Plan a launch",stream:true},cookie),
  request("/api/playground","POST",{model,messages:[{role:"user",content:"Plan a launch"}]},cookie),
  worker.fetch(new Request("https://q.example/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+key},body:JSON.stringify({model,messages:[{role:"user",content:"Plan a launch"}]})}),env)]);
 try{
  const listed=async()=>[(await(await request("/api/capabilities","GET",undefined,cookie)).json()).models.map(m=>m.id),(await(await worker.fetch(new Request("https://q.example/v1/models",{headers:{authorization:"Bearer "+key}}),env)).json()).data.map(m=>m.id)];
  assert.equal((await me()).plan,"free");assert.deepEqual(await listed(),[["veyra-kestrel","nova-loom"],["veyra-kestrel","nova-loom"]]);
  assert.equal((await request("/api/playground","POST",{model:"veyra-kestrel-plus",messages:[{role:"user",content:"Hi"}]},cookie)).status,403);
  assert.deepEqual((await paths()).map(r=>r.status),[403,403,403,403]);assert.equal(sent,undefined);
  db.prepare("INSERT INTO subscriptions(user_id,plan,updated) VALUES(?,'team',0)").run(id);
  assert.equal((await me()).plan,"team");const every=["veyra-kestrel","nova-loom","veyra-kestrel-plus","veyra-kestrel-plus-work"];assert.deepEqual(await listed(),[every,every]);
  assert.deepEqual((await paths()).map(r=>r.status),[200,200,200,200]);
  assert.match(sent.messages[0].content,/Veyra Kestrel Plus Work.*Work mode/s);
  await request("/api/playground","POST",{model:"veyra-kestrel-plus",messages:[{role:"user",content:"Hi"}]},cookie);
  assert.doesNotMatch(sent.messages[0].content,/Work mode/);
 }finally{delete env.AI}
});
test("owner dashboard needs the private link and the owner's session",async()=>{
 const link="c".repeat(64),digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(link))),x=>x.toString(16).padStart(2,"0")).join("");
 const other=(await signup("Asker")).headers.get("set-cookie").split(";")[0];
 const call=(cookie,key,data)=>worker.fetch(new Request("https://q.example/api/admin",{method:data?"POST":"GET",headers:{...(cookie?{cookie}:{}),...(key?{"x-veyra-link":key}:{}),origin:"https://q.example","content-type":"application/json"},body:data&&JSON.stringify(data)}),env);
 assert.equal((await request("/admin/"+link)).status,404);assert.equal((await request("/admin.html")).status,404);
 db.prepare("INSERT INTO admins VALUES(?,?)").run("gh_1",digest);
 const page=await request("/admin/"+link);assert.equal(page.status,200);assert.equal(page.headers.get("cache-control"),"no-store");assert.equal(page.headers.get("referrer-policy"),"no-referrer");
 assert.equal((await request("/admin/"+"d".repeat(64))).status,404);assert.equal((await request("/admin/"+digest)).status,404);
 const id=(await(await request("/api/me","GET",undefined,other)).json()).user.id;
 await request("/api/plan","POST",{requested:"plus"},other);
 assert.equal((await call(null,link)).status,401);
 for(const r of [await call(other,link),await call(session),await call(session,"d".repeat(64)),await call(other,link,{user_id:id,plan:"team"})])assert.equal(r.status,404);
 const planOf=async()=>(await(await request("/api/plan","GET",undefined,other)).json());
 assert.equal((await planOf()).tier,"free");
 const row=(await(await call(session,link)).json()).accounts[0];
 assert.equal(row.name,"Asker");assert.equal(row.requested,"plus");
 assert.equal((await call(session,link,{user_id:id,plan:"gold"})).status,400);assert.equal((await call(session,link,{user_id:id,plan:"toString"})).status,400);
 assert.equal((await call(session,link,{user_id:"nobody",plan:"plus"})).status,404);
 assert.equal((await call(session,link,{user_id:id,plan:"team"})).status,200);
 assert.equal((await planOf()).tier,"team");assert.equal((await planOf()).requested,null);
 await request("/api/plan","POST",{requested:"plus"},other);await call(session,link,{user_id:id,decline:true});
 assert.equal((await planOf()).tier,"team");assert.equal((await planOf()).requested,null);
 assert.equal((await worker.fetch(new Request("https://q.example/api/admin",{method:"POST",headers:{cookie:session,"x-veyra-link":link,origin:"https://evil.example","content-type":"application/json"},body:"{}"}),env)).status,403);
});
test("a file requested from another build is never cached",async()=>{
 const current=(await(await request("/chat")).text()).match(/\/static\/[a-f0-9]{12}\/chat\.js/)[0];
 assert.match((await request(current)).headers.get("cache-control"),/max-age/);
 assert.equal((await request("/static/000000000000/chat.js")).headers.get("cache-control"),"no-store");
});
test("privacy and terms pages are public",async()=>{
 for(const p of ["/privacy","/terms"]){const r=await request(p);assert.equal(r.status,200,p);assert.match(await r.text(),/Contact/)}
 assert.match(await(await request("/chat")).text(),/href="\/privacy"/);
});
test("website requests get the design brief and more room",async()=>{
 const reg=await signup("Site test"),cookie=reg.headers.get("set-cookie").split(";")[0];
 let sent,used;env.AI={run:async(id,input)=>{used=id;sent=input;return {response:"Done"}}};
 try{
  const ask=content=>request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content}]},cookie);
  await ask("Make me a website for a bakery");assert.match(sent.messages[0].content,/single fenced html block/);assert.equal(sent.max_tokens,32000);assert.match(used,/glm/);
  await ask("Explain recursion");assert.deepEqual(sent.chat_template_kwargs,{enable_thinking:false});assert.match(used,/glm/);assert.doesNotMatch(sent.messages[0].content,/single fenced html block/);assert.equal(sent.max_tokens,16000);
 }finally{delete env.AI}
});
test("spoken lines are made once; replies are spoken for signed-in users within a daily cap",async()=>{
 db.exec("DELETE FROM admins");// the owner has no daily cap
 let calls=0;env.AI={run:async(model,input)=>{calls++;assert.equal(model,"@cf/deepgram/aura-2-en");assert.equal(input.speaker,"thalia");return new Response("ID3fake")}};
 try{
  for(let i=0;i<2;i++){const r=await request("/voice/welcome/0");assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"audio/mpeg");assert.equal(await r.text(),"ID3fake")}
  assert.equal(calls,1);
  assert.equal((await request("/voice/welcome/99")).status,404);assert.equal((await request("/voice/nope/0")).status,404);
  assert.equal((await request("/api/speech","POST",{text:"Hello"})).status,401);
  const say=text=>request("/api/speech","POST",{text},session);
  assert.equal((await say("x".repeat(321))).status,400);
  for(let i=0;i<3;i++)assert.equal((await say("x".repeat(300))).status,200);
  assert.equal((await say("x")).status,429);assert.equal(calls,4);
 }finally{delete env.AI}
});
test("the free backup voice covers Arabic and a spent allowance, and says why when it cannot",async()=>{
 const asked=[],real=globalThis.fetch;let refuse=false;
 globalThis.fetch=async(url,init)=>{assert.equal(String(url),"https://api.groq.com/openai/v1/audio/speech");asked.push(JSON.parse(init.body));return refuse?Response.json({error:{code:"model_terms_required"}},{status:400}):new Response("RIFFwave")};
 env.AI={run:async()=>{throw Error("4006: you have used up your daily free allocation")}};env.GROQ_API_KEY="test";
 db.exec("DELETE FROM quotas");
 try{
  for(const [text,model] of [["مرحبا","canopylabs/orpheus-arabic-saudi"],["Hello","canopylabs/orpheus-v1-english"]]){
   const r=await request("/api/speech","POST",{text},session);
   assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"audio/wav");assert.equal(asked.at(-1).model,model);assert.equal(asked.at(-1).response_format,"wav");
  }
  refuse=true;const r=await request("/api/speech","POST",{text:"Hi"},session);
  assert.equal(r.status,503);assert.equal(r.headers.get("x-voice-spare"),"400 model_terms_required");
 }finally{globalThis.fetch=real;delete env.AI;delete env.GROQ_API_KEY}
});
test("long skills with a description sync to the account",async()=>{
 const item={name:"Long skill",slug:"long-skill",type:"skill",description:"Use for tests",instructions:"x".repeat(10000)};
 const r=await request("/api/library","PUT",{items:Array.from({length:14},(_,i)=>({...item,slug:"skill-"+i}))},session);
 assert.equal(r.status,200);const {items}=await r.json();assert.equal(items[13].description,"Use for tests");
 assert.equal((await request("/api/library","PUT",{items:[{...item,instructions:"x".repeat(10001)}]},session)).status,400);
});
test("pages list only models that work",async()=>{
 for(const path of ["/chat","/plans","/developers","/developers/models","/developers/playground","/developers/plans","/developers/docs","/models","/home"]){
  const html=await(await request(path)).text();assert.doesNotMatch(html,/Nano|Uncensored/,path);
 }
});
test("developer console URLs return different actual page sections",async()=>{
 const pages={overview:"/developers",models:"/developers/models",playground:"/developers/playground",keys:"/developers/keys",usage:"/developers/usage",plans:"/developers/plans",api:"/developers/docs",service:"/developers/status",account:"/developers/account"};
 for(const [id,path] of Object.entries(pages)){
  const r=await request(path);assert.equal(r.status,200,path);
  const html=await r.text(),main=html.match(/<main[^>]+id="console-content">([\s\S]+?)<\/main>/)[1];
  assert.match(main,new RegExp('<section[^>]*id="'+id+'"'));
  for(const other of Object.keys(pages).filter(x=>x!==id))assert.doesNotMatch(main,new RegExp('<section[^>]*id="'+other+'"'));
  assert.match(html,/aria-current="page"/);
 }
 assert.equal((await request("/developers/unknown")).status,404);
 const old=await request("/developers/downloads");assert.equal(old.status,303);assert.equal(old.headers.get("location"),"/developers/models");
});
test("Google redirect preserves allowlisted console and chat plan destination; rejects external redirect",async()=>{
 const configured={...env,GOOGLE_CLIENT_ID:"mock-client-id",GOOGLE_CLIENT_SECRET:"mock-client-secret"};
 for(const [next,expected] of [["/developers/usage","/developers/usage"],["/plans","/plans"],["https://evil.example","/chat"]]){
   const r=await worker.fetch(new Request("https://q.example/auth/google?next="+encodeURIComponent(next)),configured);
   assert.equal(r.status,303);
   const u=new URL(r.headers.get("location"));assert.equal(u.origin,"https://accounts.google.com");assert.equal(u.searchParams.get("redirect_uri"),"https://q.example/auth/google/callback");
   assert.equal(u.searchParams.get("scope"),"openid email profile");assert.equal(db.prepare("SELECT redirect_to FROM oauth_states WHERE redirect_to=?").get(expected).redirect_to,expected);
 }
});


test("Google callback creates one verified session; rejects invalid state, unverified account, and replay",async t=>{
 const conf={...env,GOOGLE_CLIENT_ID:"test-client",GOOGLE_CLIENT_SECRET:"test-secret"};
 const req=(path,c)=>worker.fetch(new Request("https://q.example"+path,{headers:c?{cookie:c}:{}}),conf);
 let verified=true,exchange=0,profile=0;
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  if(url==="https://oauth2.googleapis.com/token"){
   exchange++;assert.equal(opts.method,"POST");assert.equal(opts.body.get("redirect_uri"),"https://q.example/auth/google/callback");assert.equal(opts.body.get("code"),"fixture-code");
   return Response.json({access_token:"fixture-grant",expires_in:3600});
  }
  assert.equal(url,"https://openidconnect.googleapis.com/v1/userinfo");assert.equal(opts.headers.authorization,"Bearer fixture-grant");profile++;
  return Response.json({sub:"test-google-019",name:"Google test",email:"fixture@example.invalid",email_verified:verified});
 });
 async function begin(){
  const r=await req("/auth/google?next=/plans");
  const state=new URL(r.headers.get("location")).searchParams.get("state"),c=r.headers.getSetCookie().find(x=>x.startsWith("__Host-google=")).split(";")[0];
  return {c,path:"/auth/google/callback?state="+state+"&code=fixture-code"};
 }
 const a=await begin();
 assert.equal((await req(a.path,"__Host-google=wrong")).status,400);assert.equal(exchange,0);
 verified=false;assert.equal((await req(a.path,a.c)).status,401);assert.equal(db.prepare("SELECT count(*) n FROM users WHERE id=?").get("google_test-google-019").n,0);
 assert.equal((await req(a.path,a.c)).status,401);assert.equal(exchange,1);
 verified=true;const b=await begin();
 const result=await req(b.path,b.c);assert.equal(result.status,303);assert.equal(result.headers.get("location"),"/plans");
 const cookie=result.headers.getSetCookie().find(x=>x.startsWith("__Host-qevora="));assert.match(cookie,/HttpOnly; Secure; SameSite=Lax/);
 const me=await(await req("/api/me",cookie.split(";")[0])).json();assert.equal(me.user.id,"google_test-google-019");
 assert.equal((await req(b.path,b.c)).status,401);assert.equal(exchange,2);assert.equal(profile,2);
});

test("MCP denies unauthenticated and arbitrary endpoint requests, discovers tools, requires approval, performs one real protocol call",async t=>{
 const endpoint="https://learn.microsoft.com/api/mcp";
 const actions=[];let called=0;
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
  assert.equal(url,endpoint);assert.equal(opts.redirect,"error");
  if(opts.method==="DELETE"){assert.equal(opts.headers["mcp-session-id"],"mock-session");actions.push("DELETE");return new Response(null,{status:204})}
  const msg=JSON.parse(opts.body);actions.push(msg.method);
  if(msg.method!=="initialize"){assert.equal(opts.headers["mcp-session-id"],"mock-session");assert.equal(opts.headers["mcp-protocol-version"],"2025-06-18")}
  const response=result=>Response.json({jsonrpc:"2.0",id:msg.id,result});
  if(msg.method==="initialize")return Response.json({jsonrpc:"2.0",id:msg.id,result:{protocolVersion:"2025-06-18",capabilities:{tools:{}}}},{headers:{"mcp-session-id":"mock-session"}});
  if(msg.method==="notifications/initialized")return new Response(null,{status:202});
  if(msg.method==="tools/list")return response({tools:[{name:"microsoft_docs_search",description:"Search docs",inputSchema:{type:"object",properties:{query:{type:"string"}},required:["query"]}},{name:"unapproved_delete",inputSchema:{type:"object"}}]});
  assert.equal(msg.method,"tools/call");assert.deepEqual(msg.params,{name:"microsoft_docs_search",arguments:{query:"Python documentation"}});called++;
  return new Response("data: "+JSON.stringify({jsonrpc:"2.0",id:msg.id,result:{content:[{type:"text",text:"Actual fixture output"},{type:"image",data:"skip"}]}})+"\n\n",{headers:{"content-type":"text/event-stream"}});
 });
 const path="/api/plugins/mcp",list={action:"list",url:endpoint};
 assert.equal((await request(path,"POST",list)).status,401);
 assert.equal((await request(path,"POST",list,session,"https://evil.example")).status,403);
 for(const url of ["https://127.0.0.1/mcp","https://learn.microsoft.com/api/mcp?x=1","https://learn.microsoft.com.evil.example/api/mcp"]){
  assert.equal((await request(path,"POST",{...list,url},session)).status,403);
 }
 assert.equal(actions.length,0);
 const listed=await(await request(path,"POST",list,session)).json();assert.deepEqual(listed.tools.map(x=>x.name),["microsoft_docs_search"]);
 const call={action:"call",url:endpoint,tool:"microsoft_docs_search",arguments:{query:"Python documentation"}};
 assert.equal((await request(path,"POST",call,session)).status,403);
 assert.equal((await request(path,"POST",{...call,approved:true,tool:"unapproved_delete"},session)).status,403);
 const result=await(await request(path,"POST",{...call,approved:true},session)).json();assert.equal(result.content,"Actual fixture output");assert.equal(called,1);
 assert.deepEqual(actions,["initialize","notifications/initialized","tools/list","DELETE","initialize","notifications/initialized","tools/list","tools/call","DELETE"]);
});

// External smoke test in Linux GitHub Actions only; no credentials or user data.
test("live Microsoft Learn MCP discovers and calls documentation search",{
 skip:!(process.env.GITHUB_ACTIONS==="true"&&process.platform==="linux")
},async()=>{
 const endpoint="https://learn.microsoft.com/api/mcp";
 // Use a new user to avoid sharing rate limits with protocol fixtures.
 const id="mcp_live_test",rawLive="b".repeat(64),h=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(rawLive))),x=>x.toString(16).padStart(2,"0")).join("");
 db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(id,"CI","test",0);
 db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(h,id,Math.floor(Date.now()/1000)+600);
 const c="__Host-qevora="+rawLive,path="/api/plugins/mcp";
 const r=await request(path,"POST",{url:endpoint,action:"list"},c);
 assert.equal(r.status,200);const data=await r.json();
 assert.ok(data.tools.some(t=>t.name==="microsoft_docs_search"));
 const call=await request(path,"POST",{url:endpoint,action:"call",tool:"microsoft_docs_search",arguments:{query:"Microsoft PowerShell Get-Help command documentation"},approved:true},c);
 assert.equal(call.status,200);const result=await call.json();assert.ok(result.content.length>30);assert.match(result.content,/powershell|microsoft|Get-Help/i);
 console.log("LIVE MCP: Microsoft Learn tools/list and tools/call returned text");
});


test("Google grants 30 minutes for MFA, rejects expired or missing-cookie callbacks, and offers safe browser recovery",async t=>{
 const conf={...env,GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture-secret"};
 const req=(path,headers={})=>worker.fetch(new Request("https://q.example"+path,{headers}),conf);
 let exchange=0;t.mock.method(globalThis,"fetch",async()=>{exchange++;throw Error("Invalid state must never be exchanged");});
 const start=await req("/auth/google?next=/chat");
 const c=start.headers.getSetCookie().find(x=>x.startsWith("__Host-google="));assert.match(c,/Max-Age=1800/);assert.match(c,/HttpOnly; Secure; SameSite=Lax/);
 const state=new URL(start.headers.get("location")).searchParams.get("state");
 const stateHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("google"+state))),x=>x.toString(16).padStart(2,"0")).join("");
 const expires=db.prepare("SELECT expires FROM oauth_states WHERE hash=?").get(stateHash).expires;
 assert.ok(expires>=Math.floor(Date.now()/1000)+1798);
 const callback="/auth/google/callback?state="+state+"&code=fixture-code";
 const missing=await req(callback,{accept:"text/html"});assert.equal(missing.status,303);assert.equal(missing.headers.get("location"),"/login?auth_error=google_state");assert.equal(missing.headers.get("referrer-policy"),"no-referrer");
 db.prepare("UPDATE oauth_states SET expires=? WHERE hash=?").run(Math.floor(Date.now()/1000)-1,stateHash);
 const expired=await req(callback,{accept:"text/html",cookie:c.split(";")[0]});assert.equal(expired.status,303);assert.equal(expired.headers.get("location"),"/login?auth_error=google_state");assert.equal(exchange,0);
 const jsonExpired=await req(callback,{cookie:c.split(";")[0]});assert.equal(jsonExpired.status,401);assert.equal(exchange,0);
});

const redesignCookie=async()=>{const r=await signup("Redesign");return r.headers.get("set-cookie").split(";")[0]};
const sse=text=>text.split("\n\n").filter(Boolean).map(line=>JSON.parse(line.slice(6)));
test("chat streams answer text only, saves it once and counts usage",async()=>{
 db.exec("DELETE FROM quotas");
 const cookie=await redesignCookie(),user=(await(await request("/api/me","GET",undefined,cookie)).json()).user;
 const frames=['data: {"response":"Hel"}\n','\ndata: {"choices":[{"delta":{"reasoning_content":"secret","content":"lo"}}]}\n\n','data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"total_tokens":7}}\n\ndata: [DONE]\n\n'];
 const more=['data: {"choices":[{"delta":{"content":" there"},"finish_reason":"stop"}],"usage":{"total_tokens":5}}\n\n'];let runs=0;
 const ai={DB:env.DB,AI:{run:async(model,input)=>{assert.equal(input.stream,true);const out=runs++?more:frames;if(runs>1)assert.match(input.messages.at(-1).content,/^Continue exactly/);return new ReadableStream({start(c){for(const f of out)c.enqueue(new TextEncoder().encode(f));c.close()}})}}};
 const r=await worker.fetch(new Request("https://q.example/api/chat",{method:"POST",headers:{origin:"https://q.example",cookie,"content-type":"application/json"},body:JSON.stringify({model:"veyra-kestrel",message:"Say hello",stream:true})}),ai);
 assert.match(r.headers.get("content-type"),/event-stream/);
 const text=await r.text();assert.doesNotMatch(text,/secret/);
 const events=sse(text),done=events.at(-1);
 assert.equal(events.filter(e=>e.delta).map(e=>e.delta).join(""),"Hello there");
 assert.equal(done.finish_reason,"stop");assert.equal(runs,2);
 assert.deepEqual(db.prepare("SELECT role,content FROM messages WHERE chat_id=? ORDER BY id").all(done.chat_id).map(x=>x.content),["Say hello","Hello there"]);
 assert.equal(db.prepare("SELECT tokens FROM usage WHERE user_id=?").get(user.id).tokens,12);
});
test("projects, pins and renames belong to their owner",async()=>{
 db.exec("DELETE FROM quotas");
 const cookie=await redesignCookie();
 const made=await request("/api/projects","POST",{name:"Docs",instructions:"Answer briefly."},cookie);assert.equal(made.status,201);
 const project=await made.json();
 let seen;
 const ai={DB:env.DB,AI:{run:async(model,input)=>{seen=input.messages;return {response:"ok"}}}};
 const sent=await(await worker.fetch(new Request("https://q.example/api/chat",{method:"POST",headers:{origin:"https://q.example",cookie,"content-type":"application/json"},body:JSON.stringify({model:"veyra-kestrel",message:"Hi",project_id:project.id})}),ai)).json();
 assert.deepEqual(seen[1],{role:"system",content:"Answer briefly."});
 assert.equal((await request("/api/chats/"+sent.chat_id,"PATCH",{title:"Renamed",pinned:true},cookie)).status,200);
 const [chat]=(await(await request("/api/chats","GET",undefined,cookie)).json()).chats;
 assert.deepEqual([chat.title,chat.pinned,chat.project_id],["Renamed",1,project.id]);
 const other=await redesignCookie();
 assert.equal((await request("/api/chats/"+sent.chat_id,"PATCH",{title:"x"},other)).status,404);
 assert.equal((await request("/api/projects/"+project.id,"DELETE",undefined,other)).status,404);
 assert.equal((await request("/api/projects/"+project.id,"DELETE",undefined,cookie)).status,200);
 assert.equal((await request("/api/chats/"+sent.chat_id,"DELETE",undefined,cookie)).status,200);
 assert.equal(db.prepare("SELECT count(*) n FROM chat_meta WHERE chat_id=?").get(sent.chat_id).n,0);
});
test("saved skills and agents are validated and private",async()=>{
 const cookie=await redesignCookie();
 const items=[{name:"Reviewer",slug:"reviewer",type:"skill",instructions:"Review code."},{name:"Helper",slug:"helper",type:"agent",instructions:"Help.",model:"veyra-kestrel",skills:["reviewer"]}];
 assert.equal((await request("/api/library","PUT",{items},cookie)).status,200);
 assert.equal((await(await request("/api/library","GET",undefined,cookie)).json()).items.length,2);
 assert.equal((await request("/api/library","PUT",{items:[{name:"bad",slug:"b",type:"mcp",url:"http://x"}]},cookie)).status,400);
 assert.equal((await(await request("/api/library","GET",undefined,await redesignCookie())).json()).items.length,0);
 assert.equal((await request("/api/library")).status,401);
 for(const p of ["/skills","/projects"])assert.equal((await request(p)).status,200);
 assert.equal((await(await request("/api/health")).json()).database.ok,true);
});
test("preview frame runs isolated, offline and same origin only",async()=>{
 const send=origin=>worker.fetch(new Request("https://q.example/preview",{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({html:"<script>x()</script><h1>Hi</h1>"}).toString()}),env);
 assert.equal((await send("https://evil.example")).status,403);
 const r=await send("https://q.example");assert.equal(r.status,200);
 const csp=r.headers.get("content-security-policy");assert.match(csp,/^sandbox allow-scripts; default-src 'none'/);assert.doesNotMatch(csp,/allow-same-origin|connect-src/);
});

test("speech to text needs a session and audio; site icons only fetch from the icon service; the live preview is isolated",async t=>{
 const cookie=(await signup("Speaker")).headers.get("set-cookie").split(";")[0];
 env.AI={run:async(id,input)=>{assert.match(id,/whisper/);assert.equal(input.language,"en");assert.equal(Buffer.from(input.audio,"base64").length,2000);return {text:" hello there "}}};
 t.after(()=>delete env.AI);
 const send=(type,size,who=cookie)=>worker.fetch(new Request("https://q.example/api/transcribe?lang=en",{method:"POST",headers:{"content-type":type,origin:"https://q.example",cookie:who},body:new Uint8Array(size)}),env);
 assert.equal((await(await send("audio/webm",2000)).json()).text,"hello there");
 assert.equal((await send("audio/webm",10)).status,400);assert.equal((await send("text/plain",2000)).status,400);assert.equal((await send("audio/webm",2000,"")).status,401);
 const seen=[];t.mock.method(globalThis,"fetch",async url=>{seen.push(url);return new Response("png",{headers:{"content-type":"image/png"}})});
 assert.equal((await request("/icon/example.com")).headers.get("content-type"),"image/png");
 for(const bad of ["/icon/localhost","/icon/a.com%2F..","/icon/a.com&x=1"])assert.equal((await request(bad)).status,404);
 assert.deepEqual(seen,["https://www.google.com/s2/favicons?sz=64&domain=example.com"]);
 const live=await request("/preview");assert.match(live.headers.get("content-security-policy"),/^sandbox allow-scripts; default-src 'none'/);
});

test("picture requests are drawn, kept private to their owner and deleted with the chat; 3D requests get the model brief",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Painter")).headers.get("set-cookie").split(";")[0],other=(await signup("Other")).headers.get("set-cookie").split(";")[0];
 const runs=[];let refuse=false;
 env.AI={run:async(id,input)=>{runs.push([id,input]);if(id.includes("flux"))return {image:btoa("jpegbytes")};return {choices:[{message:{content:refuse?"REFUSE":"A red [fox] in snow"}}]}}};
 t.after(()=>delete env.AI);
 const ask=async message=>sse(await(await request("/api/chat","POST",{model:"veyra-kestrel",message,stream:true},cookie)).text());
 const events=await ask("Draw me a fox"),done=events.at(-1),text=events.find(e=>e.delta).delta;
 assert.match(text,/^!\[A red  ?fox  ?in snow\]\(\/media\/[a-f0-9-]{36}\)/);assert.equal(events.filter(e=>e.status).length,2);
 const path=text.match(/\/media\/[a-f0-9-]+/)[0],mine=await request(path,"GET",undefined,cookie);
 assert.equal(await mine.text(),"jpegbytes");assert.equal(mine.headers.get("content-type"),"image/jpeg");
 assert.equal((await request(path,"GET",undefined,other)).status,404);assert.equal((await request(path)).status,404);
 refuse=true;const count=runs.length;assert.match((await ask("Draw something bad")).find(e=>e.delta).delta,/can’t make/);assert.equal(runs.length,count+1);
 assert.equal((await request("/api/chats/"+done.chat_id,"DELETE",undefined,cookie)).status,200);
 assert.equal((await request(path,"GET",undefined,cookie)).status,404);
 let brief;env.AI={run:async(_,input)=>{brief=input;return {response:"ok"}}};
 await request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content:"Make a 3D model of a rocket"}]},cookie);
 assert.match(brief.messages[0].content,/fenced block tagged 3d/);assert.equal(brief.max_tokens,8000);
});

test("Nova Loom is on the free plan, names itself, and makes pictures from a plain description and follow-ups",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Loom")).headers.get("set-cookie").split(";")[0];
 let drawn=0;env.AI={run:async(id,input)=>{if(id.includes("flux")){drawn++;return {image:btoa("x")}}return input.stream?{response:"text"}:{choices:[{message:{content:"a cat"}}]}}};
 t.after(()=>delete env.AI);
 const models=(await(await request("/api/capabilities","GET",undefined,cookie)).json()).models;
 assert.equal(models.find(m=>m.id==="nova-loom").available,true);
 const ask=async(message,chat_id)=>sse(await(await request("/api/chat","POST",{model:"nova-loom",message,chat_id,stream:true},cookie)).text());
 const first=await ask("logo for a coffee shop"),chat=first.at(-1).chat_id;
 assert.equal(drawn,0);assert.match(first.find(e=>e.delta).delta,/\[\[choose:Human\|AI\]\]/);
 await ask("Human",chat);assert.equal(drawn,1);
 await ask("make it blue",chat);assert.equal(drawn,2);
 await ask("What makes a good logo?",chat);assert.equal(drawn,2);
 assert.match((await ask("who are you")).find(e=>e.delta).delta,/^I’m Nova Loom,/);
});

test("3D requests and changes to them go to the model with spatial sense; other messages do not",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Builder")).headers.get("set-cookie").split(";")[0];let used;
 env.AI={run:async id=>{used=id;return {response:"ok"}}};t.after(()=>delete env.AI);
 const ask=messages=>request("/api/playground","POST",{model:"veyra-kestrel",messages},cookie);
 const made={role:"assistant",content:'```3d\n{"parts":[{"shape":"box"}]}\n```'},first={role:"user",content:"Make a 3D model of a car"};
 await ask([first]);assert.match(used,/qwen3/);
 await ask([first,made,{role:"user",content:"make it blue"}]);assert.match(used,/qwen3/);
 await ask([first,made,{role:"user",content:"What is the capital of Egypt?"}]);assert.match(used,/glm/);
});

test("a spent daily allowance is said plainly, and 3D is capped per day",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Spent")).headers.get("set-cookie").split(";")[0];let spent=true;
 env.AI={run:async()=>{if(spent)throw Error("AiError: you have used up your daily free allocation of 10,000 neurons");return {response:"ok"}}};t.after(()=>delete env.AI);
 const ask=content=>request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content}]},cookie);
 const r=await ask("hello");assert.equal(r.status,429);assert.match((await r.json()).error.message,/comes back within a day/);
 spent=false;db.exec("DELETE FROM quotas");
 assert.equal((await ask("Make a 3D model of a cat")).status,200);assert.equal((await ask("Make a 3D model of a dog")).status,200);
 const third=await ask("Make a 3D model of a fox");assert.equal(third.status,429);assert.match((await third.json()).error.message,/2 3D models a day/);assert.equal((await ask("hello")).status,200);
 db.prepare("INSERT INTO subscriptions VALUES((SELECT id FROM users WHERE name='Spent'),'plus',NULL,0)").run();db.exec("DELETE FROM quotas WHERE user_id LIKE 'model:%'");
 for(let i=0;i<6;i++)assert.equal((await ask("Make a 3D model of a bird")).status,i<5?200:429);
});

test("a spent allowance is answered by the free backup when its key is set",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Backup")).headers.get("set-cookie").split(";")[0];let asked;
 env.AI={run:async()=>{throw Error("4006: you have used up your daily free allocation")}};env.GROQ_API_KEY="k";
 t.mock.method(globalThis,"fetch",async(url,init)=>{assert.equal(url,"https://api.groq.com/openai/v1/chat/completions");asked=JSON.parse(init.body);return asked.stream?new Response('data: {"choices":[{"delta":{"content":"from backup"},"finish_reason":"stop"}]}\n\n'):Response.json({choices:[{message:{content:"from backup"}}]})});
 t.after(()=>{delete env.AI;delete env.GROQ_API_KEY});
 const events=sse(await(await request("/api/chat","POST",{model:"veyra-kestrel",message:"x".repeat(30000),stream:true},cookie)).text());
 assert.equal(events.find(e=>e.delta).delta,"from backup");assert.equal(asked.model,"openai/gpt-oss-120b");assert.ok(JSON.stringify(asked.messages).length<20000);assert.ok(asked.max_completion_tokens<=3500);
});
test("threads copy a chat up to one answer for its owner; Nova Loom codes with the coding model",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Threader")).headers.get("set-cookie").split(";")[0],other=(await signup("Stranger")).headers.get("set-cookie").split(";")[0];let used;
 env.AI={run:async id=>{used=id;return {response:"ok"}}};t.after(()=>delete env.AI);
 const ask=async(message,chat_id)=>(await request("/api/chat","POST",{model:"nova-loom",message,chat_id},cookie)).json();
 const {chat_id}=await ask("Hello there");assert.match(used,/glm/);await ask("Write a Python function",chat_id);assert.match(used,/qwen3/);
 assert.equal((await request("/api/chats/"+chat_id+"/thread","POST",{count:2},other)).status,404);
 const made=await(await request("/api/chats/"+chat_id+"/thread","POST",{count:2},cookie)).json();
 const copy=await(await request("/api/chats/"+made.chat_id,"GET",undefined,cookie)).json();
 assert.match(copy.chat.title,/^↳ Hello/);assert.deepEqual(copy.messages.map(m=>m.content),["Hello there","ok"]);
});

test("apps sign in with a one-time code tied to their secret",async()=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("App <user>")).headers.get("set-cookie").split(";")[0],verifier="v".repeat(50);
 const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))).toString("base64url");
 const out=await request("/app/signin?challenge="+challenge);assert.equal(out.status,303);assert.equal(out.headers.get("location"),"/login?next="+encodeURIComponent("/app/signin?challenge="+challenge));
 assert.equal((await request("/app/signin?challenge=short")).status,400);
 const page=await(await request("/app/signin?challenge="+challenge,"GET",undefined,cookie)).text();assert.match(page,/App &#60;user&#62;/);assert.doesNotMatch(page,/veyra:\/\//);
 assert.equal((await request("/api/app/code","POST",{challenge})).status,401);
 const make=async()=>(await(await request("/api/app/code","POST",{challenge},cookie)).json()).code;
 let code=await make();assert.equal((await request("/api/app/session","POST",{code,verifier:"w".repeat(50)})).status,400);
 assert.equal((await request("/api/app/session","POST",{code,verifier})).status,400);
 code=await make();assert.equal((await request("/api/app/session","POST",{code,verifier},undefined,"https://evil.example")).status,403);
 const ok=await request("/api/app/session","POST",{code,verifier});assert.equal(ok.status,200);
 const made=ok.headers.get("set-cookie").split(";")[0];assert.equal((await(await request("/api/me","GET",undefined,made)).json()).user.name,"App <user>");
 assert.equal((await request("/api/app/session","POST",{code,verifier})).status,400);
 code=await make();db.exec("UPDATE app_codes SET expires=0");assert.equal((await request("/api/app/session","POST",{code,verifier})).status,400);
});

test("with the allowance spent, a full backup model is skipped, hearing still works",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Spare")).headers.get("set-cookie").split(";")[0];
 env.AI={run:async()=>{throw Error("4006: you have used up your daily free allocation")}};env.GROQ_API_KEY="k";
 const tried=[];let full=1;
 t.mock.method(globalThis,"fetch",async(url,init)=>{
  if(url.endsWith("/audio/transcriptions")){assert.equal(init.body.get("model"),"whisper-large-v3-turbo");return Response.json({text:"heard you"})}
  tried.push(JSON.parse(init.body).model);
  return tried.length<=full?new Response("slow down",{status:429}):Response.json({choices:[{message:{content:"a red fox"}}]});
 });
 t.after(()=>{delete env.AI;delete env.GROQ_API_KEY});
 const ask=()=>request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content:"hello"}]},cookie);
 assert.equal((await ask()).status,200);assert.deepEqual(tried,["openai/gpt-oss-120b","qwen/qwen3.8-27b"]);
 tried.length=0;full=9;const busy=await ask();assert.equal(busy.status,429);assert.match((await busy.json()).error.message,/busy/);assert.equal(tried.length,3);
 full=0;const out=sse(await(await request("/api/chat","POST",{model:"veyra-kestrel",message:"draw me a picture of a fox",stream:true},cookie)).text());
 assert.match(out.find(e=>e.error).error,/free pictures are used up/);assert.ok(!out.some(e=>e.delta));
 const heard=await worker.fetch(new Request("https://q.example/api/transcribe?lang=en",{method:"POST",headers:{"content-type":"audio/webm",origin:"https://q.example",cookie},body:new Uint8Array(2000)}),env);
 assert.equal((await heard.json()).text,"heard you");
});

test("the owner makes admins, who have no limits, and can close Veyra to everyone else",async t=>{
 db.exec("DELETE FROM quotas;DELETE FROM admins;DELETE FROM roles;DELETE FROM site");
 const link="e".repeat(64),digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(link))),x=>x.toString(16).padStart(2,"0")).join("");
 const boss=(await signup("Boss")).headers.get("set-cookie").split(";")[0],helper=(await signup("Helper")).headers.get("set-cookie").split(";")[0],visitor=(await signup("Visitor")).headers.get("set-cookie").split(";")[0];
 const idOf=async c=>(await(await request("/api/me","GET",undefined,c)).json()).user.id;
 db.prepare("INSERT INTO admins VALUES(?,?)").run(await idOf(boss),digest);
 env.AI={run:async()=>({response:"ok"})};t.after(()=>{delete env.AI;db.exec("DELETE FROM site;DELETE FROM roles;DELETE FROM admins")});
 const dash=(cookie,data)=>worker.fetch(new Request("https://q.example/api/admin",{method:"POST",headers:{cookie,"x-veyra-link":link,origin:"https://q.example","content-type":"application/json"},body:JSON.stringify(data)}),env);
 const helperId=await idOf(helper);
 assert.equal((await dash(helper,{user_id:helperId,admin:true})).status,404);assert.equal((await dash(visitor,{closed:true})).status,404);
 assert.equal((await dash(boss,{user_id:helperId,admin:true})).status,200);
 const ask=c=>request("/api/playground","POST",{model:"veyra-kestrel",messages:[{role:"user",content:"Make a 3D model of a cat"}]},c);
 for(let i=0;i<14;i++)assert.equal((await ask(helper)).status,200);
 assert.equal((await(await request("/api/plan","GET",undefined,helper)).json()).admin,true);
 assert.equal((await(await dash(boss,{closed:true})).json()).closed,true);
 assert.equal((await ask(visitor)).status,503);assert.equal((await ask(helper)).status,200);assert.equal((await ask(boss)).status,200);
 for(const path of ["/","/chat","/developers"])assert.equal((await request(path,"GET",undefined,visitor)).status,503);
 assert.equal((await request("/chat","GET",undefined,helper)).status,200);
 for(const path of ["/login","/api/me","/admin/"+link])assert.equal((await request(path,"GET",undefined,visitor)).status,path==="/admin/"+link?200:200);
 assert.equal((await dash(boss,{closed:false})).status,200);assert.equal((await ask(visitor)).status,200);
 assert.equal((await dash(boss,{user_id:helperId,admin:false})).status,200);assert.notEqual((await(await request("/api/plan","GET",undefined,helper)).json()).admin,true);
});

test("Qore Studio gets an API key or the GitHub token only with the one-time code and its secret",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Studio")).headers.get("set-cookie").split(";")[0];
 const verifier="v".repeat(50),challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))).toString("base64url"),state="ab12".repeat(5);
 const page=want=>"/studio/signin?port=4123&challenge="+challenge+"&state="+state+"&want="+want;
 const out=await request(page("veyra"));assert.equal(out.status,303);assert.equal(out.headers.get("location"),"/login?next="+encodeURIComponent(page("veyra")));
 for(const bad of [page("veyra").replace("4123","80"),page("veyra").replace(state,"zz"),page("other")])assert.equal((await request(bad,"GET",undefined,cookie)).status,400);
 assert.match(await(await request(page("veyra"),"GET",undefined,cookie)).text(),/Connect Qore Studio/);
 const link=await request(page("github"),"GET",undefined,cookie);assert.equal(link.headers.get("location"),"/auth/github?connect=1&next="+encodeURIComponent(page("github")));
 const code=async want=>(await(await request("/api/studio/code","POST",{port:"4123",challenge,state,want},cookie)).json()).code;
 const swap=(body)=>worker.fetch(new Request("https://q.example/api/studio/session",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),env);
 assert.equal((await swap({code:await code("veyra"),verifier:"w".repeat(50)})).status,400);
 const one=await code("veyra"),{key}=await(await swap({code:one,verifier})).json();assert.match(key,/^qv_[a-f0-9]{64}$/);
 assert.equal((await swap({code:one,verifier})).status,400);
 assert.equal((await worker.fetch(new Request("https://q.example/v1/models",{headers:{authorization:"Bearer "+key}}),env)).status,200);
 // Link GitHub the way the site does, then hand the token over.
 env.GITHUB_CLIENT_ID="id";env.GITHUB_CLIENT_SECRET="secret";
 t.mock.method(globalThis,"fetch",async url=>url.includes("access_token")?Response.json({access_token:"gho_example"}):Response.json({id:7,login:"octo"}));
 t.after(()=>{delete env.GITHUB_CLIENT_ID;delete env.GITHUB_CLIENT_SECRET});
 const start=await request("/auth/github?connect=1&next="+encodeURIComponent(page("github")),"GET",undefined,cookie);
 const oauthState=new URL(start.headers.get("location")).searchParams.get("state");
 const back=await request("/auth/callback?code=c&state="+oauthState,"GET",undefined,cookie+"; __Host-qstate="+oauthState);
 assert.equal(back.headers.get("location"),page("github"));
 assert.match(await(await request(page("github"),"GET",undefined,cookie)).text(),/all your repositories/);
 const two=await code("github");assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM studio_codes").all()),/gho_example/);
 assert.deepEqual(await(await swap({code:two,verifier})).json(),{login:"octo",token:"gho_example"});
});

test("a closed site shows visitors a repair picture with no sign-in; app sign-in goes to login",async t=>{
 db.exec("INSERT OR REPLACE INTO site VALUES('closed','1')");t.after(()=>db.exec("DELETE FROM site"));
 for(const path of ["/","/chat","/register"]){
  const r=await request(path);assert.equal(r.status,503);const page=await r.text();
  assert.match(page,/isn’t working right now/);assert.match(page,/class="fix-art"/);assert.doesNotMatch(page,/auth\/|\/login"|[Ss]ign.?in/);
 }
 const app="/app/signin?challenge="+"A".repeat(43),r=await request(app);
 assert.equal(r.status,303);assert.equal(r.headers.get("location"),"/login?next="+encodeURIComponent(app));
 assert.equal((await request("/login")).status,200);
});

test("a bad address shows a page to people and data to programs",async()=>{
 const visit=(path,accept)=>worker.fetch(new Request("https://q.example"+path,{headers:{accept}}),env);
 const page=await visit("/admin","text/html,*/*");assert.equal(page.status,404);assert.match(await page.text(),/This page isn’t here/);
 assert.equal((await(await visit("/admin","*/*")).json()).error.message,"Not found");
 assert.match((await visit("/api/nothing","text/html")).headers.get("content-type"),/json/);
});

test("Nova Loom writes videos, and goes to Groq first with Cloudflare behind it",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Filmer")).headers.get("set-cookie").split(";")[0];
 const cloud=[],groq=[];let down=false;
 env.AI={run:async(id,input)=>{assert.equal(input.long,undefined);cloud.push(id);return {response:"cloud"}}};env.GROQ_API_KEY="k";
 t.mock.method(globalThis,"fetch",async(url,init)=>{groq.push(JSON.parse(init.body));return down?new Response("no",{status:503}):Response.json({choices:[{message:{content:"groq"}}]})});
 t.after(()=>{delete env.AI;delete env.GROQ_API_KEY});
 const ask=(model,content)=>request("/api/playground","POST",{model,messages:[{role:"user",content}]},cookie);
 await ask("nova-loom","Make a video about Cairo");assert.equal(cloud.length,0);assert.match(groq[0].messages[0].content,/tagged video/);assert.ok(groq[0].max_completion_tokens>3500);
 await ask("veyra-kestrel","hello");assert.equal(cloud.length,0);assert.equal(groq.length,2);
 down=true;assert.equal((await ask("nova-loom","hello")).status,200);assert.equal(cloud.length,1);
});

test("pages still load when the database is unavailable",async()=>{
 const r=await worker.fetch(new Request("https://q.example/chat"),{DB:{prepare(){throw Error("down")}}});
 assert.equal(r.status,200);
});

test("the home page is at /, and links that carry a query still reach the chat",async()=>{
 const page=async(path,agent="Mozilla/5.0")=>(await worker.fetch(new Request("https://q.example"+path,{headers:{"user-agent":agent}}),env)).text();
 assert.match(await page("/"),/id="get-main"/);
 for(const html of [await page("/chat"),await page("/?connected"),await page("/?security=1"),await page("/","Mozilla/5.0 VeyraApp/1.0.0")])assert.match(html,/class="chat-page"/);
 const manifest=await request("/veyra.webmanifest");assert.equal(manifest.headers.get("content-type"),"application/manifest+json");
 for(const icon of (await manifest.json()).icons)assert.equal((await request(icon.src)).status,200);
});

test("Nova Loom paints real pictures for any wording and never falls back to a drawing",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Painter")).headers.get("set-cookie").split(";")[0];
 const ran=[];let reply="a cat",spent=false;
 env.AI={run:async(id,input)=>{ran.push(id);if(spent&&id.includes("flux"))throw Error("4006: you have used up your daily free allocation");
  if(id.includes("klein")){assert.ok(input.multipart.contentType.startsWith("multipart/form-data"));return {image:"iVBORabc"}}
  if(id.includes("schnell"))return {image:btoa("x")};
  return input.stream?{response:reply}:{choices:[{message:{content:reply}}]}}};
 t.after(()=>delete env.AI);
 const ask=async(message,chat_id)=>sse(await(await request("/api/chat","POST",{model:"nova-loom",message,chat_id,stream:true},cookie)).text());
 for(const wording of ["make me two images of a lion","عايز صور لمنتج القهوة"])assert.match((await ask(wording)).find(e=>e.delta).delta,/\[\[choose:Human\|AI\]\]/);
 reply="Here it comes.\n[[image: a lion at dawn, photograph]]";
 const events=await ask("I was thinking a lion would look nice on our cover");
 assert.ok(ran.at(-1).includes("klein"));assert.match(events.at(-1).appendix,/!\[a lion at dawn, photograph\]\(\/media\//);
 const chat=await(await request("/api/chats/"+events[0].chat_id,"GET",undefined,cookie)).json();
 assert.doesNotMatch(chat.messages.at(-1).content,/\[\[image/);assert.match(chat.messages.at(-1).content,/\/media\//);
 spent=true;const made=ran.length;
 const out=await ask("and one more for the back page");
 assert.match(out.at(-1).appendix,/free pictures are used up/);assert.ok(ran.slice(made).every(id=>!id.includes("gpt-oss")));
});

test("a video reply without its fence still plays, and asking politely for a picture draws it",async()=>{
 const source=readFileSync(new URL("../public/canvas.js",import.meta.url),"utf8");
 const pick=source.slice(source.indexOf("export function fenceVideo"));
 const fence=new Function(pick.slice(0,pick.indexOf("\n}\n")+3).replace("export ","")+"return fenceVideo")();
 const json='{"name":"Coffee","scenes":[{"elements":[{"type":"text","text":"a } b"}]}]}';
 assert.equal(fence("Approach: six scenes.\n\nvideo\n"+json+"\n\n**Sources**"),"Approach: six scenes.\n\n```video\n"+json+"\n```\n\n**Sources**");
 assert.equal(fence("```video\n"+json+"\n```"),"```video\n"+json+"\n```");
 assert.equal(fence('{"name":"not a video"}'),'{"name":"not a video"}');
 assert.ok(fence(json.slice(0,40)).startsWith("```video\n"));
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Polite")).headers.get("set-cookie").split(";")[0];
 const out=sse(await(await request("/api/chat","POST",{model:"nova-loom",message:"can i have cool image about ramadan",stream:true},cookie)).text());
 assert.match(out.find(e=>e.delta).delta,/\[\[choose:Human\|AI\]\]/);
});

test("pictures come from Pollinations when its key is set, within each plan's number a day",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Pollinator")).headers.get("set-cookie").split(";")[0];let asked=0;
 env.AI={run:async id=>{if(id.includes("flux"))throw Error("4006: you have used up your daily free allocation");return {choices:[{message:{content:"a fox"}}]}}};env.POLLINATIONS_API_KEY="sk_test";
 t.mock.method(globalThis,"fetch",async(url,init)=>{assert.match(url,/^https:\/\/gen\.pollinations\.ai\/image\/a%20fox\?/);assert.equal(init.headers.authorization,"Bearer sk_test");asked++;return new Response(new Uint8Array([255,216,255]),{headers:{"content-type":"image/jpeg"}})});
 t.after(()=>{delete env.AI;delete env.POLLINATIONS_API_KEY});
 const draw=()=>request("/api/chat","POST",{model:"veyra-kestrel",message:"draw me a picture of a fox",stream:true},cookie);
 for(let i=0;i<2;i++)assert.match(sse(await(await draw()).text()).find(e=>e.delta).delta,/\/media\//);
 const over=await draw();assert.equal(over.status,429);assert.match((await over.json()).error.message,/2 pictures a day/);assert.equal(asked,2);
});

test("the model is told how to ask for pictures and tasks, and how to code",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Prompted")).headers.get("set-cookie").split(";")[0];let system;
 env.AI={run:async(id,input)=>{system=input.messages[0].content;return {response:"ok"}}};t.after(()=>delete env.AI);
 const ask=async message=>(await request("/api/chat","POST",{model:"nova-loom",message,stream:true},cookie)).text();
 await ask("Write a Python function that sorts names");
 assert.match(system,/\[\[image:/);assert.match(system,/\[\[tasks:/);assert.match(system,/senior engineer/);
});

test("a picture or 3D model that fails does not use up the day's number, and a limit says which one",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Unlucky")).headers.get("set-cookie").split(";")[0];let broken=true;
 env.AI={run:async id=>{if(broken)throw Error("4006: you have used up your daily free allocation");return id.includes("flux")?{image:btoa("x")}:{choices:[{message:{content:"a fox"}}],response:"ok"}}};t.after(()=>delete env.AI);
 const ask=(message,model="veyra-kestrel")=>request("/api/chat","POST",{model,message,stream:true},cookie);
 for(let i=0;i<3;i++)await(await ask("draw me a picture of a fox")).text();
 for(let i=0;i<3;i++)await(await ask("Make a 3D model of a bird","nova-loom")).text();
 broken=false;
 assert.match(sse(await(await ask("draw me a picture of a fox")).text()).find(e=>e.delta).delta,/\/media\//);
 assert.equal((await ask("Make a 3D model of a bird","nova-loom")).status,200);
 let last;for(let i=0;i<4;i++){db.exec("DELETE FROM quotas WHERE bucket LIKE 'w60-%'");last=await ask("hello")}
 assert.equal(last.status,429);assert.match((await last.json()).error.message,/10 messages in 5 hours are used\. It resets in \d+ (minutes|hours)/);
});

test("when the spare painter fails too, the message says so",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Nospare")).headers.get("set-cookie").split(";")[0];
 env.AI={run:async id=>{if(id.includes("flux"))throw Error("4006: you have used up your daily free allocation");return {choices:[{message:{content:"a fox"}}]}}};env.POLLINATIONS_API_KEY="sk_test";
 t.mock.method(globalThis,"fetch",async()=>Response.json({error:{code:"INSUFFICIENT_BALANCE"}},{status:402}));
 t.after(()=>{delete env.AI;delete env.POLLINATIONS_API_KEY});
 const out=sse(await(await request("/api/chat","POST",{model:"veyra-kestrel",message:"draw me a picture of a fox",stream:true},cookie)).text());
 assert.match(out.find(e=>e.error).error,/Pollinations backup failed too \(402 INSUFFICIENT_BALANCE\)/);
});

test("the built-in browser shows only public pages, keeps them, and gives back a failed try",async t=>{
 db.exec("DELETE FROM quotas");
 const cookie=(await signup("Looker")).headers.get("set-cookie").split(";")[0];let opened=[],fail=false;
 env.BROWSER={quickAction:async(kind,options)=>{opened.push([kind,options.url]);if(fail)throw Error("429 Rate limit");return new Response(new Uint8Array([255,216,255,224]))}};t.after(()=>delete env.BROWSER);
 const look=q=>request("/api/look?"+q,"GET",undefined,cookie);
 for(const bad of ["url=http://127.0.0.1/","url=localhost","url=http://router.local/","url=https://user@example.com","url=file:///etc/passwd",""])assert.equal((await look(bad)).status,400,bad);
 assert.equal(opened.length,0);
 const first=await(await look("url=mozilla.org/firefox")).json();assert.match(first.image,/^data:image\/jpeg;base64,\/9j/);
 assert.equal((await look("url=https://mozilla.org/firefox")).status,200);assert.deepEqual(opened,[["screenshot","https://mozilla.org/firefox"]]);
 fail=true;assert.equal((await look("url=example.com")).status,429);
 assert.equal(db.prepare("SELECT count FROM quotas WHERE user_id LIKE 'browse:%'").get().count,1);
 assert.equal((await request("/api/look?url=mozilla.org")).status,401);
});

test("a video about a website gets the video instructions, on any model",async t=>{
 let sent;const real=env.AI;env.AI={run:async(id,input)=>{sent=input;return {choices:[{message:{content:"ok"}}]}}};
 db.exec("DELETE FROM quotas");
 const real2=globalThis.fetch;globalThis.fetch=async()=>Response.json({results:[]});
 const ask=async(model,messages)=>{sent=null;db.exec("DELETE FROM quotas");db.exec("INSERT OR IGNORE INTO admins SELECT DISTINCT user_id,'t-'||user_id FROM sessions");const r=await request("/api/chat","POST",{model,message:messages},session);assert.equal(r.status,200,messages+" "+(r.status===200?"":await r.clone().text()));await r.text();return sent.messages[0].content};
 try{
  for(const model of ["veyra-kestrel","nova-loom"])for(const text of ["make video about website like sourecode","make a video about the website source code","do a video for my landing page","اعمل فيديو عن موقع","make a website promo video"]){
   const system=await ask(model,text);assert.match(system,/fenced block tagged video/,model+" "+text);assert.doesNotMatch(system,/named index\.html/,text);
  }
  for(const text of ["make a website with an animation","make an animated website","write a python script to trim a video"])assert.doesNotMatch(await ask("nova-loom",text),/fenced block tagged video/,text);
 }finally{env.AI=real;globalThis.fetch=real2;db.exec("DELETE FROM admins")}
});

test("pages and code use Gemini when its key is set, and fall back when it refuses",async()=>{
 const real=globalThis.fetch,realAI=env.AI,asked=[];let refuse=false,ran="";
 globalThis.fetch=async(url,init)=>{asked.push([String(url),JSON.parse(init.body).model]);return refuse?new Response("{}",{status:429}):Response.json({choices:[{message:{content:"from gemini"}}]})};
 env.AI={run:async id=>{ran=id;return {choices:[{message:{content:"from cloudflare"}}]}}};env.GEMINI_API_KEY="test";
 db.exec("INSERT OR IGNORE INTO admins SELECT DISTINCT user_id,'t-'||user_id FROM sessions");
 const ask=async message=>{const r=await request("/api/chat","POST",{model:"nova-loom",message},session);assert.equal(r.status,200);return r.text()};
 try{
  assert.match(await ask("Make me a login page"),/from gemini/);assert.deepEqual(asked.at(-1),["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions","gemini-3.8-flash"]);
  refuse=true;assert.match(await ask("Build a calculator app"),/from cloudflare/);assert.match(ran,/qwen3/);
 }finally{globalThis.fetch=real;env.AI=realAI;delete env.GEMINI_API_KEY;db.exec("DELETE FROM admins")}
});
test("a video can find a real button and where it leads",async()=>{
 const realB=env.BROWSER;env.BROWSER={quickAction:async()=>Response.json({success:true,result:[{results:[{text:" Download\n Firefox ",left:500,top:400,width:200,height:50,attributes:[{name:"href",value:"/download/"}]},{text:"hidden",left:0,top:0,width:0,height:0},{text:"bad",left:10,top:10,width:50,height:20,attributes:[{name:"href",value:"http://127.0.0.1/"}]}]}]})};
 db.exec("DELETE FROM quotas");
 try{
  const r=await request("/api/look?url="+encodeURIComponent("https://www.mozilla.org/firefox/")+"&spots=1","GET",undefined,session);assert.equal(r.status,200);
  const {spots}=await r.json();assert.deepEqual(spots.map(s=>[s.text,s.href]),[["Download Firefox","https://www.mozilla.org/download/"],["bad",""]]);
 }finally{env.BROWSER=realB}
});

test("before a video Nova is shown the page's real headings and buttons",async()=>{
 const realB=env.BROWSER,realAI=env.AI;let sent,calls=0;
 env.BROWSER={quickAction:async kind=>{calls++;assert.equal(kind,"scrape");const at=(text,top,href)=>({text,left:100,top,width:300,height:40,attributes:href?[{name:"href",value:href}]:[]});return Response.json({result:[{results:[at("Fast and private",900)]},{results:[at("Get Firefox",80,"/new/")]},{results:[]}]})}};
 env.AI={run:async(id,input)=>{sent=input;return {choices:[{message:{content:"ok"}}]}}};
 db.exec("DELETE FROM quotas");db.exec("DELETE FROM shots");db.exec("INSERT OR IGNORE INTO admins SELECT DISTINCT user_id,'t-'||user_id FROM sessions");
 try{
  const r=await request("/api/chat","POST",{model:"nova-loom",message:"make a video about mozilla.org"},session);assert.equal(r.status,200);await r.text();
  const asked=sent.messages.at(-1).content;assert.match(asked,/Headings: Fast and private/);assert.match(asked,/Buttons and links: Get Firefox/);
  // The player uses the kept list, without opening the page again.
  const spots=await(await request("/api/look?url="+encodeURIComponent("https://mozilla.org/")+"&spots=1","GET",undefined,session)).json();
  assert.equal(spots.spots.length,2);assert.equal(calls,1);
 }finally{env.BROWSER=realB;env.AI=realAI;db.exec("DELETE FROM admins")}
});
