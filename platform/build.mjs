import {readFile,readdir,mkdir,writeFile} from "node:fs/promises";
const root=new URL("./",import.meta.url);
const types={txt:"text/plain",html:"text/html; charset=utf-8",css:"text/css; charset=utf-8",js:"application/javascript; charset=utf-8",png:"image/png"};
const files=await readdir(new URL("public/",root)),assets={};
for(const f of files){const type=types[f.split(".").pop()];if(type)assets["/"+f]={type,data:(await readFile(new URL("public/"+f,root))).toString("base64")}}
await mkdir(new URL("dist/",root),{recursive:true});
await writeFile(new URL("dist/worker.mjs",root),"const ASSETS="+JSON.stringify(assets)+";\n"+await readFile(new URL("worker.mjs",root),"utf8"));
