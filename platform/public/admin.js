import "/mark.js";
const $=id=>document.getElementById(id),link=location.pathname.split("/").pop();
const NAMES={free:"Free",plus:"Plus",team:"Team"};
let accounts=[],closed=false,asking=false;
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n}
async function api(data){
 const r=await fetch("/api/admin",{method:data?"POST":"GET",headers:{"x-veyra-link":link,...(data?{"content-type":"application/json"}:{})},body:data&&JSON.stringify(data)});
 const out=await r.json();
 if(!r.ok)throw Object.assign(Error(out.error?.message||"Something went wrong"),{status:r.status});
 return out;
}
const day=t=>new Date(t*1000).toLocaleDateString([],{day:"numeric",month:"short",year:"numeric"});
function row(a){
 const card=el("article",null,"admin-row"),info=el("div"),actions=el("div",null,"admin-actions"),pick=el("select"),save=el("button",a.requested?"Give plan":"Save",a.requested?"primary":"secondary-btn"),note=el("p",null,"notice");
 const title=el("h3",a.name);if(a.requested)title.append(" ",el("span","Wants "+NAMES[a.requested],"status-chip online"));
 // GitHub accounts show their login. Other accounts show how they signed up.
 if(a.admin||a.owner)title.append(" ",el("span",a.owner?"Owner":"Admin","status-chip online"));
 info.append(title,el("p",[a.email||a.login,a.admin||a.owner?"No limits":"Now on "+NAMES[a.plan],a.requests+" requests",a.requested?"Asked "+day(a.updated):"Joined "+day(a.created)].join(" · ")));
 for(const [id,name] of Object.entries(NAMES))pick.add(new Option(name,id));
 pick.value=a.requested||a.plan;pick.setAttribute("aria-label","Plan for "+a.name);save.type="button";note.setAttribute("role","alert");
 const sync=()=>save.disabled=!a.requested&&pick.value===a.plan;pick.onchange=sync;sync();
 const send=async(data,done)=>{
  for(const b of actions.children)b.disabled=true;
  try{({accounts,closed}=await api({user_id:a.id,...data}));draw(done)}
  catch(e){note.textContent=e.message;for(const b of actions.children)b.disabled=false;sync()}
 };
 save.onclick=()=>send({plan:pick.value},a.name+" is now on "+NAMES[pick.value]+".");
 actions.append(pick,save);
 if(a.requested){const no=el("button","Decline","secondary-btn");no.type="button";no.onclick=()=>send({decline:true},"Declined. "+a.name+" stays on "+NAMES[a.plan]+".");actions.append(no)}
 if(!a.owner){const role=el("button",a.admin?"Remove admin":"Make admin","secondary-btn");role.type="button";role.onclick=()=>send({admin:!a.admin},a.admin?a.name+" is no longer an admin.":a.name+" is now an admin.");actions.append(role)}
 card.append(info,actions,note);return card;
}
function site(){
 $("site").hidden=false;$("site-state").textContent=closed?"Veyra is closed":"Veyra is open";
 $("site-note").textContent=asking?"Everyone except admins will be locked out until you open it again.":closed?"Only admins can use it right now.":"Anyone can use it.";
 const b=$("site-toggle");b.textContent=closed?"Open to everyone":asking?"Yes, close it":"Close to everyone but admins";b.className=closed?"primary":"secondary-btn";
}
// Closing locks people out, so it takes a second press.
$("site-toggle").onclick=async()=>{
 if(!closed&&!asking){asking=true;return site()}
 $("site-toggle").disabled=true;
 try{({accounts,closed}=await api({closed:!closed}));asking=false;draw(closed?"Veyra is now closed.":"Veyra is open again.")}
 catch(e){$("site-note").textContent=e.message}
 $("site-toggle").disabled=false;
};
function draw(done){
 site();
 const waiting=accounts.filter(a=>a.requested),text=$("search").value.trim().toLowerCase();
 $("summary").textContent=(done?done+" ":"")+(waiting.length?waiting.length+(waiting.length===1?" request is":" requests are")+" waiting for you.":"No requests are waiting.");
 $("requests").replaceChildren(...waiting.map(row));
 const rest=accounts.filter(a=>!a.requested&&[a.name,a.email,a.login].some(x=>x?.toLowerCase().includes(text)));
 $("everyone").hidden=false;$("accounts").replaceChildren(...(rest.length?rest.map(row):[el("p","No accounts match.","muted")]));
}
$("search").oninput=()=>draw();
try{({accounts,closed}=await api());draw()}
catch(e){
 if(e.status!==401&&e.status!==404)$("summary").textContent=e.message;
 else{
  $("summary").textContent=e.status===401?"Sign in with the owner’s GitHub account to open this page.":"This account can’t open this page. Sign in with the owner’s GitHub account.";
  const a=el("a","Continue with GitHub","primary");a.href="/auth/github?next="+encodeURIComponent(location.pathname);$("requests").append(a);
 }
}
