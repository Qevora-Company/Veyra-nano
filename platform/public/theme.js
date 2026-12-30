(()=>{
 const root=document.documentElement;let stored;
 try{stored=localStorage.getItem("qevora-theme")}catch{}
 // Dark is the brand default, matching the icon. A saved choice always wins.
 root.dataset.theme=stored==="light"?"light":"dark";
 const bar=document.createElement("meta");bar.name="theme-color";document.head.append(bar);
 const paint=()=>bar.content=root.dataset.theme==="light"?"#f2f3f5":"#0a0c0f";
 paint();new MutationObserver(paint).observe(root,{attributes:true,attributeFilter:["data-theme"]});
})();
