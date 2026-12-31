// Picks what this visitor most likely wants, and lets them pick anything else.
const $=id=>document.getElementById(id);
const TAG="apps-v1.0.0",REPO="Qevora-Company/Veyra-nano",FILES="https://github.com/"+REPO+"/releases/download/"+TAG+"/";
const APPS={
 windows:{name:"Windows",file:"Veyra-Windows.exe",needs:"Windows 10 or newer",steps:["Open the file you downloaded.","If Windows shows a blue warning, press “More info”, then “Run anyway”.","Veyra opens by itself when it’s installed."]},
 mac:{name:"Mac",file:"Veyra-Mac.dmg",needs:"macOS 13 or newer, Apple or Intel",steps:["Open the file and drag Veyra into Applications.","Open Veyra. If your Mac blocks it, go to System Settings, then Privacy & Security.","Scroll down and press “Open Anyway”."]},
 linux:{name:"Linux",file:"Veyra-Linux.deb",needs:"Ubuntu, Debian or Mint, 64-bit Intel or AMD",steps:["Open the .deb file and press Install.","Find Veyra in your app list."],other:["Veyra-Linux.AppImage","On another Linux system? Get the AppImage."]},
 android:{name:"Android",file:"Veyra-Android.apk",needs:"Android 8 or newer",steps:["Open the file you downloaded.","If Android asks, allow your browser to install apps.","Press Install, then open Veyra."]}};
const store={get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v)}catch{}}};

// What is this device?
const agent=navigator.userAgent,touchMac=/Macintosh/.test(agent)&&navigator.maxTouchPoints>1;
const apple=/iPhone|iPod/.test(agent)?"iPhone":/iPad/.test(agent)||touchMac?"iPad":"";
const device=apple||/CrOS/.test(agent)?"browser":/Android/.test(agent)?"android":/Windows NT/.test(agent)?"windows":/Macintosh/.test(agent)?"mac":/Linux|X11/.test(agent)?"linux":"browser";
// Apps like Facebook and TikTok open links in their own small browser, which can't install anything.
const trapped=/FBAN|FBAV|Instagram|TikTok|musical_ly|Snapchat|Line\//i.test(agent);
let armLinux=/Linux (aarch64|armv)/.test(agent),installer=null,sizes=null,missing=false;

function step(list,text){const li=document.createElement("li");if(typeof text==="string")li.textContent=text;else li.append(text);list.append(li)}
function browserSteps(){
 if(apple)return ["Put Veyra on your "+apple,["In Safari, press the Share button.","Choose “Add to Home Screen”.","Open Veyra from its new icon."]];
 return null;
}
function show(kind){
 const app=APPS[kind],down=app&&!missing&&!(kind==="linux"&&device==="linux"&&armLinux);
 const main=$("get-main"),other=$("get-other"),list=$("steps");list.replaceChildren();
 document.querySelector('.plate input[value="'+kind+'"]').checked=true;
 $("get-title").textContent=app?"Veyra for "+app.name:"Veyra in your browser";
 $("get-install").hidden=Boolean(app)||!installer;
 if(!app){
  $("get-lead").textContent="Chat, code and make images right here. There is nothing to install.";
  main.textContent="Open Veyra";main.href="/chat";other.hidden=true;
  $("get-facts").textContent=apple?"There is no "+apple+" app yet. The browser version works on it.":"Same account and chats as the apps.";
  const steps=browserSteps();$("get-steps").hidden=!steps;
  if(steps){$("steps-title").textContent=steps[0];steps[1].forEach(s=>step(list,s))}
  return;
 }
 $("get-lead").textContent="The same Veyra in its own "+(kind==="android"?"app":"window")+", with your account and chats.";
 if(!down){
  main.textContent="Use in browser";main.href="/chat";other.hidden=true;$("get-steps").hidden=true;
  $("get-facts").textContent=missing?"The "+app.name+" download isn’t ready yet. The browser version works now.":"The Linux app doesn’t run on ARM computers yet. The browser version does.";
  return;
 }
 main.textContent="Download for "+app.name;main.href=FILES+app.file;other.hidden=false;
 const bytes=sizes?.[app.file];
 $("get-facts").textContent=trapped?"To download, open this page in your phone’s own browser first.":app.needs+(bytes?" · "+(bytes<1e6?"under 1 MB":Math.round(bytes/1e6)+" MB"):"");
 $("get-steps").hidden=false;$("steps-title").textContent="After it downloads";
 app.steps.forEach(s=>step(list,s));
 if(app.other){const a=document.createElement("a");a.href=FILES+app.other[0];a.textContent=app.other[1];a.addEventListener("click",()=>store.set("veyra-uses",kind));step(list,a)}
 if(store.get("veyra-uses")===kind&&kind===device&&kind!=="android"){const a=document.createElement("a");a.href="veyra://open";a.textContent="Already installed? Open the app.";step(list,a)}
}
const current=()=>document.querySelector(".plate input:checked").value;

// Someone who chose before gets the same choice again, as long as it fits this device.
const before=store.get("veyra-uses"),first=before==="browser"||before===device?before:device;
$("plates-label").textContent=first!==device||before===device?"Same as last time. You can change it here.":device==="browser"?"Where do you want Veyra?":"We picked "+APPS[device].name+" for this "+(device==="android"?"phone":"computer")+". You can change it here.";
show(first);
for(const input of document.querySelectorAll(".plate input"))input.addEventListener("change",()=>show(input.value));
$("get-main").addEventListener("click",()=>store.set("veyra-uses",$("get-main").pathname==="/chat"&&$("get-main").host===location.host?"browser":current()));
$("get-other").addEventListener("click",()=>store.set("veyra-uses","browser"));

// Chrome and Edge can install the browser version as an app.
addEventListener("beforeinstallprompt",e=>{e.preventDefault();installer=e;show(current())});
$("get-install").addEventListener("click",async()=>{const ask=installer;installer=null;$("get-install").hidden=true;if(ask){await ask.prompt();const {outcome}=await ask.userChoice;if(outcome==="accepted")store.set("veyra-uses","browser")}});

// Only offer files that exist, and show their real size.
fetch("https://api.github.com/repos/"+REPO+"/releases/tags/"+TAG,{headers:{accept:"application/vnd.github+json"}}).then(async r=>{
 if(r.status===404)missing=true;else if(r.ok)sizes=Object.fromEntries((await r.json()).assets.map(a=>[a.name,a.size]));else return;
 show(current());
}).catch(()=>{});
navigator.userAgentData?.getHighEntropyValues?.(["architecture"]).then(v=>{if(device==="linux"&&v.architecture==="arm"){armLinux=true;show(current())}}).catch(()=>{});
fetch("/api/me").then(r=>r.json()).then(({user})=>{if(user){$("account").textContent="Your chats";$("account").href="/chat"}}).catch(()=>{});
