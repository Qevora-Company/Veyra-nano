"use strict";
// The only door between the app's page and the computer. Small on purpose.
const {contextBridge,ipcRenderer}=require("electron");
const system={win32:"windows",darwin:"mac"}[process.platform]||"linux",version=(process.argv.find(a=>a.startsWith("--veyra-version="))||"").slice(16);
contextBridge.exposeInMainWorld("veyraHost",{system,version,send:m=>ipcRenderer.send("veyra",m),listen:fn=>{ipcRenderer.on("veyra",(_e,m)=>fn(m))}});
