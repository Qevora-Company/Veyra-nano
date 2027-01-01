"use strict";
// Builds the Qore part for this computer: node build.js <folder>. Used by the desktop builds.
const {execFileSync}=require("node:child_process"),path=require("node:path"),fs=require("node:fs");
const source=path.join(__dirname,"veyra-core.c"),flags=["-std=gnu11","-O2","-w","-fno-math-errno","-fno-trapping-math","-ffp-contract=off"];
function build(folder){
 fs.mkdirSync(folder,{recursive:true});
 const windows=process.platform==="win32",mac=process.platform==="darwin",out=path.join(folder,windows?"veyra-core.exe":"veyra-core");
 // Linked with everything it needs, so it runs on older systems too. The Mac one holds both processor types.
 const how=windows?["-static","-o",out,source,"-lws2_32","-lshell32"]:mac?["-arch","x86_64","-arch","arm64","-mmacosx-version-min=12.0","-o",out,source]:["-static","-s","-o",out,source,"-lm","-lpthread"];
 execFileSync(windows?"gcc":"cc",[...flags,...how],{stdio:["ignore","inherit","pipe"]});
 return out;
}
module.exports={build};
if(require.main===module)console.log(build(path.resolve(process.argv[2]||"out")));
