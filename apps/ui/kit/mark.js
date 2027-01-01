// The Veyra icon as live geometry: six outer plates, a silver ring and a red core.
const PARTS={
 outer:[["p1 hi","25,0 60,0 0,60 0,25"],["p2 hi","68,0 112,0 93,19.6 48.6,19.6"],["p3 hi","0,68 19.6,48.6 19.6,93 0,112"],
  ["p4 lo","120,8 120,52 100.4,71.6 100.4,27.4"],["p5 lo","8,120 27.4,100.4 71.6,100.4 52,120"],["p6 lo","120,60 120,95 95,120 60,120"]],
 ring:[["p7 ring","43,25 87.3,25 71,42 52,42 42,52 42,71 25,87.3 25,43"],["p7 ring2","68,25 87.3,25 71,42 51,42"],["p7 ring2","25,68 42,51 42,71 25,87.3"]],
 core:[["p8 red","95,33 95,78 78,95 33,95 49.7,78.7 68.4,78.7 78.7,68.4 78.7,49"],["p8 red2","95,33 95,52.5 78.7,68.4 78.7,49"],["p8 red2","33,95 49.7,78.7 68.4,78.7 52.3,95"]]};
const NS="http://www.w3.org/2000/svg";
function draw(names,cls){
 const svg=document.createElementNS(NS,"svg");svg.setAttribute("viewBox","0 0 120 120");svg.setAttribute("aria-hidden","true");svg.setAttribute("class",cls);
 for(const name of names)for(const [c,points] of PARTS[name]){const p=document.createElementNS(NS,"polygon");p.setAttribute("points",points);p.setAttribute("class",c);svg.append(p)}
 return svg;
}
export function mark(deep=false){
 const root=document.createElement("span");root.className=deep?"mark deep":"mark";
 if(!deep){root.append(draw(["outer","ring","core"],"face"));return root}
 // Stacked copies give each part a real edge when the mark turns.
 const body=document.createElement("span");body.className="mark-body";
 for(const [name,z,depth] of [["outer",0,5],["ring",-14,4],["core",12,6]])for(let i=depth;i>=0;i--){
  const layer=draw([name],(i?"side ":"face ")+name);layer.style.transform="translateZ("+(z-i*2)+"px)";body.append(layer);
 }
 root.append(body);return root;
}
for(const host of document.querySelectorAll("[data-mark]"))host.prepend(mark(host.dataset.mark==="deep"));
if(matchMedia("(hover:hover) and (prefers-reduced-motion:no-preference)").matches){
 let frame=0;
 addEventListener("pointermove",e=>{frame||=requestAnimationFrame(()=>{frame=0;const s=document.documentElement.style;s.setProperty("--tx",(e.clientX/innerWidth-.5).toFixed(3));s.setProperty("--ty",(e.clientY/innerHeight-.5).toFixed(3))})},{passive:true});
}
