"use strict";
// Which addresses open in the app, which open in the browser, and the sign-in hand-off.
const crypto=require("node:crypto");
const SITE="https://qevora-veyra.boykamel8989.workers.dev";

function where(address){
 let url;try{url=new URL(address)}catch{return "nowhere"}
 if(url.origin===SITE)return /^\/auth\/(google|github)\/?$/.test(url.pathname)?"signin":"app";
 // Email sign-in checks the address on Cloudflare Access, which works inside the app.
 if(url.protocol==="https:"&&url.hostname.endsWith(".cloudflareaccess.com"))return "app";
 return ["https:","http:","mailto:"].includes(url.protocol)?"browser":"nowhere";
}
const signinUrl=verifier=>SITE+"/app/signin?challenge="+crypto.createHash("sha256").update(verifier).digest("base64url");
function codeFrom(link){
 let url;try{url=new URL(link)}catch{return null}
 const code=url.searchParams.get("code");
 return url.protocol==="veyra:"&&url.hostname==="signin"&&/^[\w-]{16,200}$/.test(code||"")?code:null;
}
module.exports={SITE,where,signinUrl,codeFrom};
