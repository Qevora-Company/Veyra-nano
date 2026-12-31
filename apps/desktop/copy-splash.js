"use strict";
// Both apps share one opening animation. Electron needs its copy inside the app folder.
require("node:fs").cpSync(require("node:path").join(__dirname,"../shared"),require("node:path").join(__dirname,"splash"),{recursive:true});
