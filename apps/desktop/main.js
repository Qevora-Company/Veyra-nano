"use strict";
// The Veyra desktop app: the live site in its own window, with the opening animation on top.
const {app,BrowserWindow,WebContentsView,Menu,shell,session,systemPreferences,screen}=require("electron");
const path=require("node:path"),fs=require("node:fs"),crypto=require("node:crypto");
const {SITE,where,signinUrl,codeFrom}=require("./rules.js");

const testDir=(process.argv.find(a=>a.startsWith("--self-test="))||"").slice(12);
if(testDir){
 app.setPath("userData",path.join(path.resolve(testDir),"profile"));
 // Test machines often have animations turned off, which would skip the thing being tested.
 app.commandLine.appendSwitch("force-prefers-no-reduced-motion");
}
const boundsFile=()=>path.join(app.getPath("userData"),"window.json");
const splashFile=path.join(__dirname,"splash","splash.html");
const GROUND="#0a0c0f";
let win=null,splash=null,splashLoaded=false,siteReady=false,trouble=null,again=null,verifier=null,waitingCode=null,loads=[];

if(!app.requestSingleInstanceLock())app.quit();
else{
 if(app.isPackaged)app.setAsDefaultProtocolClient("veyra");
 app.on("second-instance",(_e,argv)=>{focus();const link=argv.find(a=>a.startsWith("veyra:"));if(link)finishSignin(link)});
 app.on("open-url",(e,url)=>{e.preventDefault();finishSignin(url)});
 app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit()});
 app.on("activate",()=>{if(app.isReady()&&!win)open()});
 app.whenReady().then(()=>{setup();open()});
}

function focus(){if(!win)return;if(win.isMinimized())win.restore();win.show();win.focus()}

function setup(){
 app.setAppUserModelId("com.qevora.veyra");
 app.userAgentFallback=app.userAgentFallback.replace(/ (veyra|Electron)\/\S+/gi,"")+" VeyraApp/"+app.getVersion();
 const ours=url=>{try{return new URL(url).origin===SITE}catch{return false}};
 const allowed=new Set(["media","clipboard-sanitized-write","fullscreen"]);
 session.defaultSession.setPermissionRequestHandler(async(_wc,permission,done,details)=>{
  if(!ours(details.requestingUrl)||!allowed.has(permission))return done(false);
  if(permission!=="media")return done(true);
  if(!details.mediaTypes?.length||details.mediaTypes.some(t=>t!=="audio"))return done(false);
  done(process.platform==="darwin"?await systemPreferences.askForMediaAccess("microphone"):true);
 });
 session.defaultSession.setPermissionCheckHandler((_wc,permission,origin)=>ours(origin)&&allowed.has(permission));
 const mac=process.platform==="darwin",go=to=>()=>win?.webContents.loadURL(SITE+to);
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(mac?[{role:"appMenu"}]:[]),
  {label:"File",submenu:[{label:"New chat",accelerator:"CmdOrCtrl+N",click:go("/chat")},{type:"separator"},{role:mac?"close":"quit"}]},
  {role:"editMenu"},
  {label:"View",submenu:[
   {label:"Back",accelerator:mac?"Cmd+[":"Alt+Left",click:()=>win?.webContents.navigationHistory.goBack()},
   {label:"Reload",accelerator:"CmdOrCtrl+R",click:()=>win?.webContents.reload()},{type:"separator"},
   {role:"resetZoom"},{role:"zoomIn"},{role:"zoomOut"},{type:"separator"},{role:"togglefullscreen"},
   {label:"Play the opening",click:()=>{if(win&&!splash)play()}}]},
  {role:"windowMenu"}]));
}

function savedBounds(){
 try{
  const b=JSON.parse(fs.readFileSync(boundsFile(),"utf8"));
  // Only reuse a position that is still on a connected screen.
  if(screen.getAllDisplays().some(({workArea:a})=>b.x<a.x+a.width-80&&b.x+b.width>a.x+80&&b.y>=a.y-10&&b.y<a.y+a.height-80))return b;
 }catch{}
 return {width:1200,height:800};
}

function open(){
 win=new BrowserWindow({...savedBounds(),show:false,minWidth:380,minHeight:520,backgroundColor:GROUND,title:"Veyra",autoHideMenuBar:true,
  icon:process.platform==="linux"?path.join(__dirname,"icon.png"):undefined,
  webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,spellcheck:true}});
 const page=win.webContents;
 win.on("close",()=>{try{fs.writeFileSync(boundsFile(),JSON.stringify(win.getNormalBounds()))}catch{}});
 win.on("closed",()=>{splash?.webContents.close();win=null;splash=null});
 win.on("resize",fit);
 page.setWindowOpenHandler(({url})=>{follow(url,true);return {action:"deny"}});
 page.on("will-navigate",e=>{if(e.isMainFrame&&!follow(e.url))e.preventDefault()});
 page.on("will-redirect",e=>{if(e.isMainFrame&&!follow(e.url))e.preventDefault()});
 page.on("context-menu",(_e,p)=>{
  const items=[...p.dictionarySuggestions.slice(0,4).map(w=>({label:w,click:()=>page.replaceMisspelling(w)}))];
  if(p.isEditable)items.push({role:"cut"},{role:"copy"},{role:"paste"},{role:"selectAll"});
  else if(p.selectionText)items.push({role:"copy"});
  if(p.mediaType==="image")items.push({label:"Copy image",click:()=>page.copyImageAt(p.x,p.y)});
  if(items.length)Menu.buildFromTemplate(items).popup({window:win});
 });
 // Chromium's own error page also "finishes loading", so a failed load must not count as ready.
 let failed=false;
 page.on("did-start-navigation",e=>{if(e.isMainFrame&&!e.isSameDocument)failed=false});
 page.on("did-finish-load",()=>{if(failed)return;loads.push(page.getURL());siteReady=true;trouble=null;tellSplash();if(waitingCode){const c=waitingCode;waitingCode=null;exchange(c)}});
 page.on("did-fail-load",(_e,code,_text,_url,isMain)=>{
  if(!isMain||code===-3)return;
  failed=true;loads.push("failed "+code);siteReady=false;trouble="Can’t reach Veyra. Check your internet connection.";
  if(splash)tellSplash();else play();
  // Come back by itself once the internet does.
  clearTimeout(again);again=setTimeout(()=>{if(trouble&&win)win.webContents.loadURL(SITE+"/chat").catch(()=>{})},5000);
 });
 play();
 page.loadURL(testDir&&process.env.VEYRA_TEST_URL||SITE+"/chat").catch(()=>{});
 if(testDir)selfTest();
}

/** Decides where a link goes. Returns true when the app window itself may load it. */
function follow(url,newWindow=false){
 const to=where(url);
 if(to==="signin")startSignin();
 else if(to==="browser")shell.openExternal(url);
 else if(to==="app"){if(newWindow)win.webContents.loadURL(url);return true}
 return false;
}

/* The opening */
function fit(){if(win&&splash){const [width,height]=win.getContentSize();splash.setBounds({x:0,y:0,width,height})}}
// Keeps the opening in step with the site. Safe to call at any time, in any order of loading:
// waiting on isLoading() instead can miss the finish and leave the opening up for good.
function tellSplash(){
 if(!splash||!splashLoaded)return;
 const code=trouble?`veyraFail(${JSON.stringify(trouble)})`:siteReady?"veyraReady()":"";
 if(code)splash.webContents.executeJavaScript(code).catch(()=>{});
}
function play(){
 splashLoaded=false;
 splash=new WebContentsView({webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false}});
 splash.setBackgroundColor("#00000000");
 const own=splash;win.contentView.addChildView(own);fit();
 const drop=()=>{if(splash!==own)return;splash=null;win.contentView.removeChildView(own);own.webContents.close();win.webContents.focus()};
 own.webContents.on("did-finish-load",()=>{if(splash===own){splashLoaded=true;tellSplash()}});
 own.webContents.on("render-process-gone",()=>{win?.show();drop()});
 own.webContents.on("page-title-updated",(_e,title)=>{
  if(title==="done")drop();
  else if(title.startsWith("retry")){trouble=null;win.webContents.loadURL(SITE+"/chat").catch(()=>{})}
 });
 // Showing the window only now avoids a white flash before the opening.
 own.webContents.once("dom-ready",()=>win?.show());
 own.webContents.on("will-navigate",e=>e.preventDefault());
 own.webContents.setWindowOpenHandler(()=>({action:"deny"}));
 own.webContents.loadFile(splashFile);
}

/* Sign-in happens in the real browser, because Google refuses it inside app windows.
   The code that comes back only works together with the verifier kept here. */
function startSignin(){verifier=crypto.randomBytes(32).toString("base64url");shell.openExternal(signinUrl(verifier))}
function finishSignin(link){
 const code=codeFrom(link);if(!code||!verifier)return;
 focus();
 if(!win){waitingCode=code;if(app.isReady())open();return}
 if(new URL(win.webContents.getURL()||"about:blank").origin!==SITE||win.webContents.isLoading()){waitingCode=code;win.webContents.loadURL(SITE+"/chat").catch(()=>{});return}
 exchange(code);
}
async function exchange(code){
 const body=JSON.stringify({code,verifier});verifier=null;
 const ok=await win.webContents.executeJavaScript(`fetch("/api/app/session",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)}}).then(r=>r.ok,()=>false)`).catch(()=>false);
 if(ok)win.webContents.loadURL(SITE+"/chat");
 else win.webContents.executeJavaScript('alert("Sign-in did not finish. Please try again.")').catch(()=>{});
}

/* veyra --self-test=DIR opens the app, saves pictures and a report, and quits. The build uses it. */
async function selfTest(){
 const dir=path.resolve(testDir),wait=ms=>new Promise(r=>setTimeout(r,ms)),report={platform:process.platform,arch:process.arch,version:app.getVersion()};
 const shoot=async(contents,name)=>{try{fs.writeFileSync(path.join(dir,name),(await contents.capturePage()).toPNG())}catch(e){report[name]=String(e)}};
 fs.mkdirSync(dir,{recursive:true});
 const own=splash,start=Date.now();
 await wait(1500);if(splash===own)await shoot(own.webContents,"opening-1.png");
 await wait(900);if(splash===own)await shoot(own.webContents,"opening-2.png");
 while(splash&&Date.now()-start<40000)await wait(100);
 report.openingFinished=!splash;report.openingMs=Date.now()-start;
 await wait(1200);await shoot(win.webContents,"chat.png");
 report.url=win.webContents.getURL();report.title=win.webContents.getTitle();report.loads=loads;
 report.composer=await win.webContents.executeJavaScript("!!document.querySelector('textarea')").catch(()=>false);
 // The owner can close the site for a while. Showing that page means the app works too.
 report.closed=win.webContents.getTitle().includes("closed for now");
 report.agent=await win.webContents.executeJavaScript("navigator.userAgent").catch(()=>"");
 report.signinLinks=app.isDefaultProtocolClient("veyra");
 report.ok=report.openingFinished&&(report.composer||report.closed)&&report.url.startsWith(SITE);
 fs.writeFileSync(path.join(dir,"report.json"),JSON.stringify(report,null,1));
 app.exit(report.ok?0:1);
}
