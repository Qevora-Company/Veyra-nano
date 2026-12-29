"""Self-contained loopback client. The key lives only in the current page."""
PAGE = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kestrel Uncensored · Qevora</title>
<style nonce="NONCE">
*{box-sizing:border-box}body{color-scheme:dark;background:#101114;color:#f7f8ff;max-width:800px;margin:auto;padding:24px;font:16px/1.6 system-ui}
header,form{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between}small,summary{color:#acb5cb}
input,textarea,button{padding:13px;border:1px solid #424454;border-radius:16px;font:inherit;background:#202229;color:inherit}
textarea,input[type=password]{flex:1;min-width:160px}button{cursor:pointer;background:#b9aaff;color:#131318;font-weight:600}button:disabled{opacity:.5}
article,details{white-space:pre-wrap;overflow-wrap:anywhere;margin:24px 0}article.user{margin-left:auto;width:fit-content;background:#282938;padding:12px 20px;border-radius:22px}form{position:sticky;bottom:0;background:#101114;padding:12px 0}h1{font-size:clamp(23px,4vw,34px);letter-spacing:-1px}
</style><header><h1>Kestrel Uncensored</h1><small>Qevora · Local PC</small></header>
<form id="unlock"><input id="key" type="password" autocomplete="off" placeholder="Local API key" required aria-label="Local API key"><button>Unlock</button></form>
<section id="room" hidden><label><input id="think" type="checkbox"> Show model thinking</label> <button id="clear">Clear chat</button>
<div id="messages"></div><form id="chat"><textarea required id="prompt" placeholder="Ask Kestrel…" aria-label="Message"></textarea><button id="send">Send</button></form></section>
<p role="status" id="status"></p>
<script nonce="NONCE">
const $=id=>document.getElementById(id);let secret="",historyRows=[];
async function call(path,body){
 const res=await fetch(path,{method:"POST",headers:{Authorization:"Bearer "+secret,"Content-Type":"application/json"},body:JSON.stringify(body)});
 const data=await res.json();if(!res.ok)throw Error(data.error||"Request failed");return data
}
$("unlock").onsubmit=async e=>{e.preventDefault();secret=$("key").value.trim();
 try{await call("/unlock",{});$("unlock").hidden=true;$("room").hidden=false;$("status").textContent="";$("prompt").focus()}
 catch(err){secret="";$("status").textContent=err.message}finally{$("key").value=""}};
$("clear").onclick=()=>{historyRows=[];$("messages").replaceChildren();$("status").textContent=""};
function add(role,text){const a=document.createElement("article");a.className=role;a.textContent=text;$("messages").append(a);return a}
$("chat").onsubmit=async e=>{e.preventDefault();const q=$("prompt").value.trim();if(!q||$("send").disabled)return;
 const message={role:"user",content:q},node=add("user",q);$("prompt").value="";$("clear").disabled=$("send").disabled=true;$("status").textContent="Generating on this PC…";
 try{const result=await call("/v1/chat/completions",{messages:[...historyRows,message],thinking:$("think").checked});
 const {message:m,finish_reason}=result.choices[0];if(m.thinking){const d=document.createElement("details"),s=document.createElement("summary");s.textContent="Model thinking";d.append(s,m.thinking);$("messages").append(d)}
 add("assistant",m.content);historyRows.push(message,{role:"assistant",content:m.content});$("status").textContent=finish_reason==="length"?"Token limit reached. Ask to continue.":""}
 catch(err){node.remove();$("prompt").value=q;$("status").textContent=err.message}finally{$("clear").disabled=$("send").disabled=false;$("prompt").focus()}};
</script></html>"""
