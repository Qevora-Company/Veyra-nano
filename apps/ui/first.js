// Runs before anything is drawn, so the colors never flash.
(()=>{
 const root=document.documentElement,read=k=>{try{return localStorage.getItem(k)}catch{return null}};
 const look=read("look")||"dark";
 root.dataset.theme=look==="auto"?matchMedia("(prefers-color-scheme:light)").matches?"light":"dark":look;
 root.dataset.accent=read("accent")||"red";
 const system=window.veyraHost?.system||(window.veyraApp?"android":"browser");
 root.dataset.system=system;
 if(read("calm")==="yes"||matchMedia("(prefers-reduced-motion:reduce)").matches)root.classList.add("calm");
})();
