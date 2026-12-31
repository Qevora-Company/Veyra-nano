// Signs the desktop or phone app in: one click makes a one-time code and hands it to the app.
const button=document.getElementById("open"),note=document.getElementById("note");
button.onclick=async()=>{
 button.disabled=true;note.textContent="Opening Veyra…";
 try{
  const r=await fetch("/api/app/code",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({challenge:button.dataset.challenge})});
  const data=await r.json();if(!r.ok)throw Error(data.error?.message||"Try again.");
  location.href="veyra://signin?code="+encodeURIComponent(data.code);
  note.textContent="Go back to the Veyra app. If nothing opened, press the button again.";
 }catch(e){note.textContent=e.message}
 button.disabled=false;
};
