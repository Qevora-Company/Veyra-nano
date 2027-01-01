"use strict";
// Copies the parts of the website that turn answers into pictures, 3D, video, diagrams and code:
//   node sync.js /path/to/platform/public
// The apps carry their own copy, so a change on the website cannot break an installed app.
const fs=require("node:fs"),path=require("node:path"),from=process.argv[2];
const KIT=["markdown","canvas","view3d","video","diagram","mark","speech","voice","library","starters","workspace"];
if(!from)throw Error("Give the folder of the website's public files.");
for(const name of KIT){
 const code=fs.readFileSync(path.join(from,name+".js"),"utf8").replace(/from "\/([\w-]+)\.js"/g,(_,x)=>{
  if(x==="shared")return 'from "../shared.js"';
  if(!KIT.includes(x))throw Error(name+".js now needs "+x+".js. Add it to the list.");
  return 'from "./'+x+'.js"';
 });
 fs.writeFileSync(path.join(__dirname,"kit",name+".js"),code);
}
console.log("Copied "+KIT.length+" parts.");
