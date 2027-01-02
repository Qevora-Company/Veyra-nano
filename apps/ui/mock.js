"use strict";
// A stand-in for the Veyra server, for trying the app's screens without an account: node mock.js [port]
// It keeps everything in memory and its answers are fixed texts. Nothing here ships in the apps.
const http=require("node:http"),crypto=require("node:crypto");
const now=()=>Math.floor(Date.now()/1000),chats=new Map(),projects=[{id:"p1",name:"School app",instructions:"We use Kotlin. Keep answers short.",created:now()}];let library=[],signedIn=process.env.SIGNED_OUT!=="1",used=3;
const add=(id,title,ago,messages,extra={})=>chats.set(id,{chat:{id,title,model:"veyra-kestrel",updated:now()-ago},messages,pinned:0,project_id:null,...extra});
add("c1","Trip to Luxor",300,[{role:"user",content:"Plan two days in Luxor"},{role:"assistant",content:"Day one: **Karnak** at sunrise, then the Luxor Museum.\n\nDay two: the Valley of the Kings, and a felucca at sunset."}],{pinned:1});
add("c2","Fix the login bug",4000,[{role:"user",content:"Why does my login loop?"},{role:"assistant",content:"The cookie is set with `Secure`, but the page is on plain http. The browser drops it, so every request looks signed out."}],{project_id:"p1"});
add("c3","قهوة في القاهرة",90000,[{role:"user",content:"أين أجد أفضل قهوة؟"},{role:"assistant",content:"جرّب المقاهي القديمة في وسط البلد."}]);
add("c4","Names for a cat",400000,[{role:"user",content:"Names for a grey cat"},{role:"assistant",content:"1. Pewter\n2. Slate\n3. Misty"}]);
const ANSWER="Here is a small timer that counts down and stops at zero.\n\n## How it works\n\nIt asks the clock every time instead of counting ticks, so it stays **exact** even when the page is busy.\n\n```js timer.js\n// Counts down and stops at zero\nconst end = Date.now() + 5000;\nconst id = setInterval(() => {\n  const left = Math.max(0, end - Date.now());\n  console.log((left / 1000).toFixed(1) + \" s\");\n  if (left === 0) clearInterval(id);\n}, 100);\n```\n\n| Part | What it does |\n|---|---|\n| `end` | The moment it must stop |\n| `left` | Time that is left |\n\n- Change `5000` to any number of milliseconds\n- Press **Run** to try it here\n";
const MODELS=[["veyra-kestrel","Veyra Kestrel",true],["nova-loom","Nova Loom",true],["veyra-kestrel-plus","Veyra Kestrel Plus",false]].map(([id,name,available])=>({id,name,available,capabilities:{streaming:true,thinking:true,maxOutputTokens:8000}}));
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,"http://x"),p=url.pathname,parts=[];for await(const c of req)parts.push(c);const raw=Buffer.concat(parts);
 const send=(v,status=200,type="application/json")=>{res.writeHead(status,{"content-type":type});res.end(type==="application/json"?JSON.stringify(v):v)},fail=(m,s=400)=>send({error:{message:m}},s);
 let body={};try{body=JSON.parse(raw)}catch{}
 if(!["GET","HEAD"].includes(req.method)&&req.headers.origin!=="http://"+req.headers.host)return fail("Origin not allowed",403);
 if(p==="/preview")return res.writeHead(200,{"content-type":"text/html; charset=utf-8","x-frame-options":"SAMEORIGIN","content-security-policy":"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'"}),res.end(req.method==="POST"?new URLSearchParams(raw.toString()).get("html"):"<script>parent.postMessage('veyra-preview-ready','*')</script>");
 if(p.startsWith("/native/")&&!p.includes("..")){const f=require("node:path").join(__dirname,p.slice(8));return require("node:fs").existsSync(f)?send(require("node:fs").readFileSync(f),200,{html:"text/html",js:"text/javascript",css:"text/css",woff2:"font/woff2"}[f.split(".").pop()]||"text/plain"):fail("Not found",404)}
 if(p==="/api/me")return send({user:signedIn?{id:"user-1",name:"Nour Hassan",plan:"plus"}:null});
 if(p==="/api/capabilities")return send({auth:true,models:MODELS});
 if(p==="/api/app/session"){signedIn=body.code&&body.verifier;return signedIn?send({ok:true}):fail("Bad code",401)}
 if(!signedIn)return fail("Sign in to continue",401);
 if(p==="/api/logout"){signedIn=false;return send({ok:true})}
 if(p==="/api/plan")return send({tier:"plus",day:40,used,short:20,shortUsed:used,shortEnd:now()+9000,weekly:150,weekUsed:31,weekEnd:now()+300000,requested:null,remaining:null});
 if(p==="/api/profile")return send({name:"Nour Hassan",language:"en-US",model:"veyra-kestrel",connections:[]});
 // A plain two-color picture stands in for a real page or photo.
 if(p==="/api/look")return send({image:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGO4WR6ulX+bAYiBLAArKgY34AnR1QAAAABJRU5ErkJggg==",credit:"Photo: Test"})
 if(p==="/api/library"){if(req.method==="PUT")library=body.items;return send({items:library})}
 if(p==="/api/projects"){if(req.method==="POST")projects.push({id:crypto.randomUUID(),...body});return send({projects})}
 if(p==="/api/chats")return send({chats:[...chats.values()].map(c=>({...c.chat,pinned:c.pinned,project_id:c.project_id})).sort((a,b)=>b.pinned-a.pinned||b.updated-a.updated)});
 const one=p.match(/^\/api\/chats\/([\w-]+)(\/thread)?$/),chat=one&&chats.get(one[1]);
 if(one){
  if(!chat)return fail("Chat not found",404);
  if(one[2]){const id=crypto.randomUUID();add(id,"Thread: "+chat.chat.title,0,chat.messages.slice(0,body.count));return send({chat_id:id})}
  if(req.method==="DELETE"){chats.delete(one[1]);return send({ok:true})}
  if(req.method==="PATCH"){if(body.title)chat.chat.title=body.title;if("pinned" in body)chat.pinned=body.pinned?1:0;if("project_id" in body)chat.project_id=body.project_id;return send({ok:true})}
  return send({chat:chat.chat,messages:chat.messages});
 }
 if(p==="/api/chat"){
  used++;const id=body.chat_id||crypto.randomUUID();if(!chats.has(id))add(id,body.query.slice(0,40),0,[],{project_id:body.project_id||null});const c=chats.get(id);
  res.writeHead(200,{"content-type":"text/event-stream"});const event=v=>res.write("data: "+JSON.stringify(v)+"\n\n"),wait=ms=>new Promise(r=>setTimeout(r,ms));let gone=false;res.on("close",()=>gone=true);
  event({chat_id:id});await wait(200);if(body.search)event({sources:[{title:"Timers on the web",url:"https://developer.mozilla.org/x"}],searched:true});
  if(body.mode==="thinking")for(const t of ["The person wants a timer. ","Counting ticks drifts, ","so I should use the clock."]){event({thinking:t});await wait(150)}
  const text=/film/.test(body.message)?"```video\n"+JSON.stringify({name:"A trip",background:"#101418",scenes:[{seconds:4,elements:[{type:"photo",query:"pyramids",x:330,y:360,w:500,h:420},{type:"browser",url:"https://example.com",x:930,y:360,w:620,h:460,scroll:true}]}]})+"\n```\n":/website/.test(body.message)?"Here it is.\n\n```html index.html\n<!doctype html><title>Blue Nile Coffee</title><style>body{margin:0;font:18px sans-serif;background:#10243a;color:#fff;display:grid;place-items:center;height:100vh}</style>\n<h1>Blue Nile Coffee</h1>\n```\n":/picture/.test(body.message)?"Which style would you like?\n\n[[choose:Human-made|AI style]]\n":ANSWER;
  let said="";for(let i=0;i<text.length&&!gone;i+=23){const d=text.slice(i,i+23);said+=d;event({delta:d});await wait(Number(process.env.PACE||18))}
  c.messages.push({role:"user",content:body.message},{role:"assistant",content:said});c.chat.updated=now();
  if(!gone){event({done:true,finish_reason:"stop",usage:{total_tokens:812}});res.end()}return;
 }
 fail("Not found",404);
});
if(require.main===module)server.listen(Number(process.argv[2]||4199),"127.0.0.1",()=>console.log("http://127.0.0.1:"+server.address().port));
module.exports={server,chats};
