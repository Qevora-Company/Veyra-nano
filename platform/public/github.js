export async function github(data){
 const repo=String(data.repo||"").trim().replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"");
 if(!/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(repo)||repo.split("/")[1].startsWith("."))throw Error("Enter owner/repository");

 const headers={Accept:"application/vnd.github+json"};
 let path=data.type==="issues"?"/issues?state=open&per_page=8":data.type==="readme"?"/readme":"";
 if(data.type==="file"){
  const parts=String(data.path||"").trim().split("/");
  if(parts.some(p=>!p||p==="."||p===".."))throw Error("Enter a file path relative to the repository root.");
  path="/contents/"+parts.map(encodeURIComponent).join("/");
 }
 if(data.type==="readme")headers.Accept="application/vnd.github.raw+json";
 const r=await fetch("https://api.github.com/repos/"+repo+path,{headers,credentials:"omit",referrerPolicy:"no-referrer"});
 if(!r.ok)throw Error("Public repository unavailable or GitHub rate limit reached");
 if(data.type==="readme")return {content:(await r.text()).slice(0,10000)};
 const item=await r.json();
 if(data.type==="file"){
  if(item.type!=="file"||item.encoding!=="base64"||item.size>32000)throw Error("Choose a text file under 32 KB on the default branch.");
  const raw=Uint8Array.from(atob(item.content),c=>c.charCodeAt(0));
  if(raw.includes(0))throw Error("Choose a text file.");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(raw);
  return {content:repo+"/"+item.path+"\n"+text.slice(0,10000)+(text.length>10000?"\n[Truncated at 10,000 characters]":"")};
 }
 let content;
 if(data.type==="issues")content=item.map(i=>"#"+i.number+" "+i.title).join("\n")||"No open issues";
 else content=[item.full_name,item.description,item.language,item.stargazers_count+" stars",item.open_issues_count+" open issues and pull requests",item.html_url].join("\n");
 return {content};
}
