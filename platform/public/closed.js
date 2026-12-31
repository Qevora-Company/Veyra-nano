// The admin's way in: five quick taps on the picture.
const art=document.getElementById("art");let taps=0,timer;
art.addEventListener("click",async()=>{
 clearTimeout(timer);timer=setTimeout(()=>taps=0,1500);
 if(++taps<5)return;
 // Someone signed in to the wrong account is signed out first.
 await fetch("/api/logout",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).catch(()=>{});
 location.href="/login?next="+encodeURIComponent(art.dataset.back||"/chat");
});
