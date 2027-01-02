"use strict";
// Uses the whole app against the stand-in server (ui/mock.js). Not part of the installed app.
module.exports=async({run,until,shoot,wait,report,ask})=>{
 const check=(name,ok)=>{(report.tour||=[]).push((ok?"PASS ":"FAIL ")+name);if(!ok)report.problems.push(name)};
 const type=(id,text)=>run(`{const n=document.getElementById(${JSON.stringify(id)});n.value=${JSON.stringify(text)};n.dispatchEvent(new Event("input",{bubbles:true}))}`);
 const key=(id,key)=>run(`document.getElementById(${JSON.stringify(id)}).dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},bubbles:true}))`);
 check("the chats of the account are listed",await until('document.querySelectorAll("#history .talk").length===4'));
 check("the name is shown",await until('document.getElementById("hello").textContent.includes("Nour")'));
 await ask("open",'{id:"user-1"}');
 check("the chats are saved on this device",await until('import("./host.js").then(h=>h.core("list")).then(l=>l&&l.length===4)'));
 await type("prompt","Write a timer");await run('document.getElementById("composer").requestSubmit()');
 await until('document.querySelector(".streaming .snippet")');await shoot("writing.png");
 check("an answer is written and finished",await until('!document.body.classList.contains("busy")&&document.querySelectorAll(".answer .snippet,.answer table").length===2'));
 await wait(900);await shoot("chat.png");
 check("the sidebar shows the new chat",await until('document.querySelector(".talk.now")?.textContent.includes("Write a timer")'));
 check("the new chat is saved on this device",await until('import("./host.js").then(h=>h.core("search",{query:"counts down"})).then(l=>l&&l.length===1)'));
 await run('[...document.querySelectorAll(".answer .snippet button")].find(b=>b.textContent==="Run").click()');
 check("code runs in the side panel",await until('document.querySelector(".canvas iframe")&&document.querySelector(".canvas span").textContent==="Live preview"'));await wait(1500);await shoot("panel.png");
 await run('document.querySelector(".canvas header>div:last-child>button:last-child").click()');
 await run('document.getElementById("find").click()');await type("query","secure cookie");
 check("search finds words inside a message",await until('[...document.querySelectorAll("#found mark")].some(m=>/secure/i.test(m.textContent))'));await wait(300);await shoot("search.png");
 await key("query","Enter");check("the found chat opens",await until('document.getElementById("title").textContent==="Fix the login bug"&&document.querySelectorAll(".message").length===2'));
 check("its project is shown",await run('document.getElementById("place").textContent')==="School app");
 await run('document.querySelector("[data-page=projects]").click()');check("projects open",await until('document.querySelector("#page .card h3")?.textContent==="School app"'));await wait(500);await shoot("projects.png");
 await run('document.querySelector("[data-page=skills]").click()');check("skills open",await until('document.querySelectorAll("#page .card").length>=6'));await run('document.querySelector("#page .card .pill").click()');check("a skill is added",await until('document.querySelector("#page .card small")?.textContent.startsWith("@")'));
 await run('document.getElementById("account").click()');check("the plan is shown",await until('document.querySelectorAll(".meter").length===3'));await wait(900);await shoot("settings.png");
 await run('[...document.querySelectorAll("#settings .choice button")].find(b=>b.textContent==="Light").click();document.getElementById("settings").close();document.getElementById("new-chat").click()');await wait(900);await shoot("light.png");
 // Both stand-in pictures are orange in their top left corner.
 await type("prompt","Make a film of a trip");await run('document.getElementById("composer").requestSubmit()');
 check("a video shows a real page and a photo",await until('!document.body.classList.contains("busy")&&document.querySelector(".film canvas")&&(c=>[[170,230],[690,260]].every(([x,y])=>{const k=c.width/1280,[r,,b]=c.getContext("2d").getImageData(x*k,y*k,1,1).data;return r-b>60}))(document.querySelector(".film canvas"))'));await shoot("video.png");
 await type("prompt","Write a timer again");await run('document.getElementById("composer").requestSubmit()');await until('document.querySelector(".streaming")');await run('document.getElementById("stop").click()');
 check("an answer can be stopped",await until('!document.body.classList.contains("busy")&&[...document.querySelectorAll("summary")].some(s=>s.textContent.includes("Stopped"))'));
};
