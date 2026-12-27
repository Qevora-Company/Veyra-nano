export async function github(data){
 const repo=String(data.repo||"").trim().replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"");
 if(!/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(repo)||repo.split("/")[1].startsWith("."))throw Error("Enter owner/repository");

 const headers={Accept:"application/vnd.github+json"};
 const path=data.type==="issues"?"/issues?state=open&per_page=8":data.type==="readme"?"/readme":"";
 if(data.type==="readme")headers.Accept="application/vnd.github.raw+json";
 const r=await fetch("https://api.github.com/repos/"+repo+path,{headers,credentials:"omit",referrerPolicy:"no-referrer"});
 if(!r.ok)throw Error("Public repository unavailable or GitHub rate limit reached");
 if(data.type==="readme")return {content:(await r.text()).slice(0,10000)};
 const item=await r.json();
 let content;
 if(data.type==="issues")content=item.map(i=>"#"+i.number+" "+i.title).join("\n")||"No open issues";
 else content=[item.full_name,item.description,item.language,item.stargazers_count+" stars",item.open_issues_count+" open issues and pull requests",item.html_url].join("\n");
 return {content};
}
