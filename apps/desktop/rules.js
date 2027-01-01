"use strict";
// Which addresses the app uses, which open in the browser, and the sign-in hand-off.
const crypto=require("node:crypto");
const SITE="https://qevora-veyra.boykamel8989.workers.dev",UI="veyra-app://ui";

// The window never leaves the app's own page, so every web link goes to the browser.
function where(address){
 let url;try{url=new URL(address)}catch{return "nowhere"}
 return ["https:","http:","mailto:"].includes(url.protocol)?"browser":"nowhere";
}
/** The server addresses that the app's page may use. */
const passes=p=>/^\/(?:api|media|icon|voice)\/[\w./-]+$/.test(p)&&!p.includes("..")||p==="/preview";
/** The app's own file for an address, or null. */
const uiFile=p=>/^\/(?:(?:kit|fonts)\/)?[\w-]+\.(?:html|js|css|woff2|txt)$/.test(p)?p.slice(1):null;
const signinUrl=verifier=>SITE+"/app/signin?challenge="+crypto.createHash("sha256").update(verifier).digest("base64url");
function codeFrom(link){
 let url;try{url=new URL(link)}catch{return null}
 const code=url.searchParams.get("code");
 return url.protocol==="veyra:"&&url.hostname==="signin"&&/^[\w-]{16,200}$/.test(code||"")?code:null;
}
module.exports={SITE,UI,passes,uiFile,where,signinUrl,codeFrom};
