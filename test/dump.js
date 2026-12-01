/* Prints what the pipeline makes of a PDF: node test/dump.js test/fixtures/prose.pdf */
"use strict";
var h = require("./harness").load();
h.open(process.argv[2]).then(function(app){
  app.S.blocks.forEach(function(b){
    if (b.type === "pb") return console.log("---- page break");
    if (b.type === "cut") return console.log("  CUT [" + b.why + "] " + b.text);
    console.log((b.chap ? "*" : " ") + b.type.toUpperCase() + " p" + b.page + ": " + app.xhtmlOf(b, {map: {}, self: ""}));
  });
  console.log("\nchapters:", app.chapters().map(function(c){ return c.title + " (" + c.blocks.length + ")"; }).join(" | "));
}).catch(function(e){ console.error(e); process.exit(1); });
