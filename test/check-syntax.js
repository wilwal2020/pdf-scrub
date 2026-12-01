/* Syntax-checks the app's inline script without running it. */
"use strict";
var fs = require("fs");
var vm = require("vm");
var h = require("./harness");
var src = h.appScript(fs.readFileSync(h.HTML_PATH, "utf8"));
new vm.Script(src, {filename: "pdf-scrub.html <script>"});
console.log("syntax ok (" + src.split("\n").length + " lines)");
