export const $=id=>document.getElementById(id);
export async function api(path,method="GET",data){
  const r=await fetch(path,{method,headers:data===undefined?{}:{"content-type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
  const value=await r.json();
  if(!r.ok)throw new Error(value.error?.message||"Request failed");
  return value;
}
export function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
export function setText(id,text){$(id).textContent=text}
export function statusLabel(node,available){node.textContent=available?"Available":"Not connected";node.classList.toggle("online",available)}
export async function copy(text,button){try{await navigator.clipboard.writeText(text);const label=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=label,1300)}catch{button.textContent="Copy unavailable"}}
