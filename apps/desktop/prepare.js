"use strict";
// Puts the app's screens (ui/) and the Qore part (core/) next to main.js.
const fs=require("node:fs"),path=require("node:path");
const ui=path.join(__dirname,"ui"),core=path.join(__dirname,"core");
for(const d of [ui,core])fs.rmSync(d,{recursive:true,force:true});
fs.cpSync(path.join(__dirname,"../ui"),ui,{recursive:true,filter:f=>!/(^|[\\/])(sync|mock)\.js$/.test(f)});
console.log("Qore part: "+require("../core/build.js").build(core));
