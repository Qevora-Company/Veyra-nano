"use strict";
// The Veyra desktop app. Its screens live inside the app (ui/), its chats are kept and searched by a
// small Qore program (core/), and answers come from the Veyra server.
const {app,BrowserWindow,Menu,shell,session,systemPreferences,screen,protocol,ipcMain,nativeTheme}=require("electron");
const path=require("node:path"),fs=require("node:fs"),crypto=require("node:crypto");
const rules=require("./rules.js"),core=require("./core.js");
const {where,signinUrl,codeFrom,passes,uiFile}=rules;
// Only the source version can be pointed at a test server. An installed app always uses the real one.
const SITE=!app.isPackaged&&process.env.VEYRA_TEST_SITE||rules.SITE,UI=rules.UI,HOME=UI+"/index.html";

const testDir=(process.argv.find(a=>a.startsWith("--self-test="))||"").slice(12);
if(testDir){
 app.setPath("userData",path.join(path.resolve(testDir),"profile"));
 // Test machines often have animations turned off, which would skip the thing being tested.
 app.commandLine.appendSwitch("force-prefers-no-reduced-motion");
}
const boundsFile=()=>path.join(app.getPath("userData"),"window.json"),GROUND="#07080b",mac=process.platform==="darwin";
const program=path.join(app.isPackaged?process.resourcesPath:__dirname,"core",process.platform==="win32"?"veyra-core.exe":"veyra-core");
let win=null,engine=null,verifier=null,waitingCode=null,loaded=false,opened=null;
const whenOpened=new Promise(r=>opened=r);
protocol.registerSchemesAsPrivileged([{scheme:"veyra-app",privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,codeCache:true}}]);

if(!app.requestSingleInstanceLock())app.quit();
else{
 if(app.isPackaged)app.setAsDefaultProtocolClient("veyra");
 app.on("second-instance",(_e,argv)=>{focus();const link=argv.find(a=>a.startsWith("veyra:"));if(link)finishSignin(link)});
 app.on("open-url",(e,url)=>{e.preventDefault();finishSignin(url)});
 app.on("window-all-closed",()=>{if(!mac)app.quit()});
 app.on("activate",()=>{if(app.isReady()&&!win)open()});
 app.on("will-quit",()=>engine?.stop());
 app.whenReady().then(()=>{setup();open()});
}
function focus(){if(!win)return;if(win.isMinimized())win.restore();win.show();win.focus()}
const tell=m=>{if(win&&!win.isDestroyed())win.webContents.send("veyra",m)};
const menu=what=>()=>{if(win)tell({event:"menu",value:what});else open()};

function setup(){
 app.setAppUserModelId("com.qevora.veyra");
 app.userAgentFallback=app.userAgentFallback.replace(/ (veyra|Electron)\/\S+/gi,"")+" VeyraApp/"+app.getVersion();
 const ses=session.defaultSession,ours=url=>{try{const u=new URL(url);return u.protocol+"//"+u.host===UI}catch{return false}};
 protocol.handle("veyra-app",serve);
 const allowed=new Set(["media","clipboard-sanitized-write","fullscreen"]);
 ses.setPermissionRequestHandler(async(_wc,permission,done,details)=>{
  if(!ours(details.requestingUrl)||!allowed.has(permission))return done(false);
  if(permission!=="media")return done(true);
  if(!details.mediaTypes?.length||details.mediaTypes.some(t=>t!=="audio"))return done(false);
  done(mac?await systemPreferences.askForMediaAccess("microphone"):true);
 });
 ses.setPermissionCheckHandler((_wc,permission,origin)=>ours(origin)&&allowed.has(permission));
 engine=core(program,path.join(app.getPath("userData"),"chats"),tell);
 ipcMain.on("veyra",(e,m)=>{
  // Only the app's own page may ask, never a website preview inside it.
  if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||!ours(e.senderFrame.url))return;
  if(m?.type==="core")engine.ask(String(m.line));
  else if(m?.type==="signin")startSignin();
  else if(m?.type==="opened")opened();
  else if(m?.type==="theme"){nativeTheme.themeSource=m.value==="light"?"light":"dark";if(!mac)win.setTitleBarOverlay(bar(m.value))}
 });
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(mac?[{label:"Veyra",submenu:[{role:"about"},{type:"separator"},{label:"Settings…",accelerator:"Cmd+,",click:menu("settings")},{type:"separator"},{role:"hide"},{role:"hideOthers"},{role:"unhide"},{type:"separator"},{role:"quit"}]}]:[]),
  {label:"File",submenu:[{label:"New chat",accelerator:"CmdOrCtrl+N",click:menu("new")},{label:"Search everything",accelerator:"CmdOrCtrl+K",click:menu("search")},{type:"separator"},{role:mac?"close":"quit"}]},
  {role:"editMenu"},
  {label:"View",submenu:[{label:"Sidebar",accelerator:"CmdOrCtrl+B",click:menu("sidebar")},{label:"Reload",accelerator:"CmdOrCtrl+R",click:()=>win?.webContents.reload()},{type:"separator"},
   {role:"resetZoom"},{role:"zoomIn"},{role:"zoomOut"},{type:"separator"},{role:"togglefullscreen"},{label:"Play the welcome animation",click:menu("opening")}]},
  {role:"windowMenu"}]));
}
const bar=theme=>({color:"#00000000",symbolColor:theme==="light"?"#12151b":"#f3f5f8",height:40});
const TYPES={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".woff2":"font/woff2",".txt":"text/plain; charset=utf-8"};
/** The app's own files come from the app. Only the few server addresses it needs go out, with the sign-in cookie. */
async function serve(request){
 const url=new URL(request.url);if(url.host!=="ui")return new Response("",{status:404});
 if(!passes(url.pathname)){
  const file=uiFile(url.pathname);if(!file)return new Response("",{status:404});
  try{return new Response(await fs.promises.readFile(path.join(__dirname,"ui",file)),{headers:{"content-type":TYPES[path.extname(file)]||"application/octet-stream","x-content-type-options":"nosniff"}})}catch{return new Response("",{status:404})}
 }
 const headers={origin:SITE};for(const k of ["content-type","accept","range"])if(request.headers.get(k))headers[k]=request.headers.get(k);
 const body=["GET","HEAD"].includes(request.method)?undefined:Buffer.from(await request.arrayBuffer());
 try{return await session.defaultSession.fetch(SITE+url.pathname+url.search,{method:request.method,headers,body,signal:request.signal})}catch{return Response.error()}
}

function savedBounds(){
 try{
  const b=JSON.parse(fs.readFileSync(boundsFile(),"utf8"));
  // Only reuse a position that is still on a connected screen.
  if(screen.getAllDisplays().some(({workArea:a})=>b.x<a.x+a.width-80&&b.x+b.width>a.x+80&&b.y>=a.y-10&&b.y<a.y+a.height-80))return b;
 }catch{}
 return {width:1240,height:820};
}
function open(){
 loaded=false;
 win=new BrowserWindow({...savedBounds(),show:false,minWidth:380,minHeight:520,backgroundColor:GROUND,title:"Veyra",autoHideMenuBar:true,
  titleBarStyle:mac?"hiddenInset":"hidden",...(mac?{trafficLightPosition:{x:18,y:20}}:{titleBarOverlay:bar("dark")}),
  icon:process.platform==="linux"?path.join(__dirname,"icon.png"):undefined,
  webPreferences:{preload:path.join(__dirname,"preload.js"),additionalArguments:["--veyra-version="+app.getVersion()],contextIsolation:true,sandbox:true,nodeIntegration:false,spellcheck:true}});
 const page=win.webContents;
 win.on("close",()=>{try{fs.writeFileSync(boundsFile(),JSON.stringify(win.getNormalBounds()))}catch{}});
 win.on("closed",()=>{win=null});
 win.once("ready-to-show",()=>win?.show());
 page.setWindowOpenHandler(({url})=>{follow(url);return {action:"deny"}});
 page.on("will-navigate",e=>{if(e.isMainFrame&&e.url!==HOME){e.preventDefault();follow(e.url)}});
 page.on("will-redirect",e=>{if(e.isMainFrame)e.preventDefault()});
 page.on("render-process-gone",(_e,d)=>{if(d.reason!=="clean-exit"&&win)page.reload()});
 page.on("context-menu",(_e,p)=>{
  const items=[...p.dictionarySuggestions.slice(0,4).map(w=>({label:w,click:()=>page.replaceMisspelling(w)}))];
  if(p.isEditable)items.push({role:"cut"},{role:"copy"},{role:"paste"},{role:"selectAll"});
  else if(p.selectionText)items.push({role:"copy"});
  if(p.mediaType==="image")items.push({label:"Copy image",click:()=>page.copyImageAt(p.x,p.y)});
  if(items.length)Menu.buildFromTemplate(items).popup({window:win});
 });
 page.on("did-finish-load",()=>{loaded=true;if(waitingCode){const c=waitingCode;waitingCode=null;exchange(c)}});
 page.loadURL(HOME).catch(()=>{});
 if(testDir)selfTest().catch(e=>{fs.writeFileSync(path.join(path.resolve(testDir),"report.json"),JSON.stringify({ok:false,error:String(e.stack||e)},null,1));app.exit(1)});
}
/** Links in answers open in the browser. The window itself never leaves the app's own page. */
function follow(url){if(where(url)==="browser")shell.openExternal(url)}

/* Sign-in happens in the real browser, because Google refuses it inside app windows.
   The code that comes back only works together with the verifier kept here. */
function startSignin(){verifier=crypto.randomBytes(32).toString("base64url");shell.openExternal(signinUrl(verifier))}
function finishSignin(link){
 const code=codeFrom(link);if(!code||!verifier)return;
 focus();
 if(!win||!loaded){waitingCode=code;if(!win&&app.isReady())open();return}
 exchange(code);
}
async function exchange(code){
 const body=JSON.stringify({code,verifier});verifier=null;
 const ok=await session.defaultSession.fetch(SITE+"/api/app/session",{method:"POST",headers:{"content-type":"application/json",origin:SITE},body}).then(r=>r.ok,()=>false);
 tell({event:ok?"signed-in":"signin-failed"});
}

/* veyra --self-test=DIR opens the app, saves pictures and a report, and quits. The build uses it. */
async function selfTest(){
 const dir=path.resolve(testDir),wait=ms=>new Promise(r=>setTimeout(r,ms)),report={platform:process.platform,arch:process.arch,version:app.getVersion(),problems:[]};
 const page=win.webContents,run=code=>page.executeJavaScript(code),start=Date.now();
 const shoot=async name=>{try{fs.writeFileSync(path.join(dir,name),(await page.capturePage()).toPNG())}catch(e){report[name]=String(e)}};
 const until=async(code,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await run(code).catch(()=>null);if(v)return v;await wait(100)}report.problems.push("waited for: "+code);return null};
 fs.mkdirSync(dir,{recursive:true});
 page.on("console-message",e=>{if(e.level==="error")(report.console||=[]).push(e.message.slice(0,300))});
 await wait(900);await shoot("opening-1.png");await wait(700);await shoot("opening-2.png");
 report.openingFinished=await Promise.race([whenOpened.then(()=>true),wait(25000).then(()=>false)]);report.openingMs=Date.now()-start;
 await wait(500);await shoot("home.png");
 report.url=page.getURL();report.agent=await run("navigator.userAgent");
 // Asks the Qore part through the page, the same way the app does.
 const ask=(op,more="{}")=>run(`import("./host.js").then(h=>h.core(${JSON.stringify(op)},${more}))`);
 report.qore=await ask("hello");
 await ask("open",'{id:"self-test"}');
 await ask("save",'{id:"t1",title:"Self test",updated:"1",text:"a needle in the haystack",chat:JSON.stringify({messages:[]})}');
 report.search=(await ask("search",'{query:"needle"}'))?.[0]?.title;await ask("wipe");
 // The real server answers, whether the site is open or closed.
 report.server=await run('fetch("/api/me").then(r=>r.status,()=>0)');
 report.signinLinks=app.isDefaultProtocolClient("veyra");
 if(process.env.VEYRA_TEST_SITE&&!app.isPackaged)await require("./tour.js")({run,until,shoot,wait,report,ask});
 report.ok=report.openingFinished&&report.qore?.engine==="qore"&&report.search==="Self test"&&report.server===200&&report.url===HOME&&!report.problems.length;
 fs.writeFileSync(path.join(dir,"report.json"),JSON.stringify(report,null,1));
 app.exit(report.ok?0:1);
}
