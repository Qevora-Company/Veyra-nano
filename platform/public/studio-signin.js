// Connects Qore Studio: one click makes a one-time code and hands it to Studio on this computer only.
const button=document.getElementById("open"),note=document.getElementById("note");
button.onclick=async()=>{
 button.disabled=true;note.textContent="Connecting…";
 const {port,challenge,state,want}=button.dataset;
 try{
  const r=await fetch("/api/studio/code",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({port,challenge,state,want})});
  const data=await r.json();if(!r.ok)throw Error(data.error?.message||"Try again.");
  location.href="http://127.0.0.1:"+Number(port)+"/connected?code="+encodeURIComponent(data.code)+"&state="+encodeURIComponent(state)+"&want="+want;
 }catch(e){note.textContent=e.message;button.disabled=false}
};
