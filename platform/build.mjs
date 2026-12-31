import {readFile,readdir,mkdir,writeFile} from "node:fs/promises";
const root=new URL("./",import.meta.url);
const types={txt:"text/plain",html:"text/html; charset=utf-8",css:"text/css; charset=utf-8",js:"application/javascript; charset=utf-8",png:"image/png",webmanifest:"application/manifest+json",woff2:"font/woff2"};
const files=await readdir(new URL("public/",root)),assets={};
for(const f of files){const type=types[f.split(".").pop()];if(type)assets["/"+f]={type,data:(await readFile(new URL("public/"+f,root))).toString("base64")}}
const local=await readFile(new URL("public/local.template",root),"utf8");
const weights=Buffer.from(assets["/router.js"].data,"base64").toString().replace("export default ","const model=");
const classifier=Buffer.from(assets["/nano.js"].data,"base64").toString().replace(/^import .*?;$/m,"").replace("export function nano","function nano");
assets["/Veyra-Nano-Local.html"]={type:"text/html; charset=utf-8",data:Buffer.from(local.replace("__MODEL__",()=>weights+"\n"+classifier)).toString("base64")};
const digest=(await import("node:crypto")).createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0,12);
for(const [path,asset] of Object.entries(assets)){
 if(!/\.(js|html)$/.test(path))continue;
 const code=Buffer.from(asset.data,"base64").toString().replace(/(["'])\/(\w[\w-]*\.(?:js|css))\1/g,(_,q,name)=>q+"/static/"+digest+"/"+name+q);
 asset.data=Buffer.from(code).toString("base64");
}
await mkdir(new URL("dist/",root),{recursive:true});
await writeFile(new URL("dist/worker.mjs",root),"const ASSETS="+JSON.stringify(assets)+",BUILD=\""+digest+"\";\n"+await readFile(new URL("worker.mjs",root),"utf8"));
