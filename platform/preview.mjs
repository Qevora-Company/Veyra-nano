import http from "node:http";
import worker from "./dist/worker.mjs";
const db={prepare(){throw new Error("No D1 in static preview")}};
http.createServer(async(req,res)=>{
 const headers=new Headers();for(const[k,v]of Object.entries(req.headers)){if(v)headers.set(k,Array.isArray(v)?v.join(","):v)}
 let body;if(!["GET","HEAD"].includes(req.method)){const chunks=[];for await(const c of req)chunks.push(c);body=Buffer.concat(chunks)}
 const response=await worker.fetch(new Request("http://localhost:4173"+req.url,{method:req.method,headers,body}),{DB:db});
 res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
}).listen(4173,"127.0.0.1");
