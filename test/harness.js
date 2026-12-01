/* Runs the app's pipeline headlessly in Node.
 *
 * The app is one IIFE inside pdf-scrub.html. This pulls out its body, drops the
 * worker bootstrap (it fetches from the CDN) and the DOM wiring, stubs the few
 * elements the pipeline reads, and hands back the internal functions. The app
 * file itself is never modified for testing.
 */
"use strict";
var fs = require("fs");
var path = require("path");
var buffer = require("buffer");

var ROOT = path.join(__dirname, "..");
// PDF_SCRUB_HTML=path/to/other.html runs the suite against another copy of the app
var HTML_PATH = process.env.PDF_SCRUB_HTML || path.join(ROOT, "pdf-scrub.html");

function appScript(html){
  html = html.replace(/\r\n/g, "\n");
  var m = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
  if (!m) throw new Error("inline <script> not found in pdf-scrub.html");
  return m[1];
}

function appBody(html){
  var src = appScript(html);
  var start = src.indexOf('"use strict";');
  var end = src.lastIndexOf("})();");
  var body = src.slice(start + '"use strict";'.length, end);
  // drop the worker bootstrap: everything from its header to section 1
  var w0 = body.indexOf(" * pdf.js worker");
  var w1 = body.indexOf(" * 1. extraction");
  if (w0 < 0 || w1 < 0) throw new Error("section markers not found");
  body = body.slice(0, body.lastIndexOf("/*", w0)) + body.slice(body.lastIndexOf("/*", w1));
  // drop the DOM wiring
  var wire = body.indexOf(" * 6. wiring");
  if (wire < 0) throw new Error("wiring marker not found");
  return body.slice(0, body.lastIndexOf("/*", wire));
}

/* Element stubs: defaults come from the HTML, so the harness always runs with
   the same option settings a fresh page load would. */
function defaults(html){
  var d = {};
  html.replace(/<input\b[^>]*>/g, function(tag){
    var id = (tag.match(/\bid="([^"]+)"/) || [])[1];
    if (!id) return;
    var val = (tag.match(/\bvalue="([^"]*)"/) || [])[1];
    d[id] = {checked: /\schecked\b/.test(tag), value: val || ""};
  });
  html.replace(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g, function(_, id, opts){
    var sel = opts.match(/<option value="([^"]*)"[^>]*\bselected\b/) || opts.match(/<option value="([^"]*)"/);
    d[id] = {value: sel ? sel[1] : ""};
  });
  d.phrases = {value: ""};
  return d;
}

function makeEl(init){
  var el = {
    value: "", checked: false, hidden: false, disabled: false,
    textContent: "", innerHTML: "", href: "", download: "",
    style: {}, children: [],
    classList: {add: function(){}, remove: function(){}, contains: function(){ return false; }},
    addEventListener: function(){},
    appendChild: function(c){ el.children.push(c); return c; },
    remove: function(){}, click: function(){ if (el.onclickHook) el.onclickHook(el); },
    contains: function(){ return false; }
  };
  if (init) Object.keys(init).forEach(function(k){ el[k] = init[k]; });
  return el;
}

function load(opts){
  opts = opts || {};
  var html = fs.readFileSync(HTML_PATH, "utf8");
  // pdf.js warns that it can't polyfill canvas APIs; text extraction doesn't need them
  var log = console.log;
  console.log = function(){};
  var pdfjsLib;
  try { pdfjsLib = require("pdfjs-dist/legacy/build/pdf.js"); } finally { console.log = log; }
  var JSZip = require("jszip");
  var els = {}, defs = defaults(html), downloads = [];

  var document = {
    getElementById: function(id){
      if (!els[id]) els[id] = makeEl(defs[id]);
      return els[id];
    },
    createElement: function(tag){
      var el = makeEl();
      if (tag === "a") el.onclickHook = function(a){ downloads.push({name: a.download, href: a.href}); };
      return el;
    },
    body: makeEl()
  };
  var window = {pdfjsLib: pdfjsLib, crypto: globalThis.crypto};

  var exportsList = ["S", "extractPage", "resolveLinks", "analyse", "build", "cleanBlocks",
    "xhtmlOf", "chapters", "buildEpub", "buildHtml", "buildTxt", "compilePhrases",
    "isChapterText", "isNumberedOpener", "isNamedSection", "isEntryLine", "runsText", "esc"];
  var body = appBody(html) + "\nreturn {" + exportsList.map(function(n){ return n + ":" + n; }).join(",") + "};";
  var factory = new Function("window", "document", "JSZip", "URL", "setTimeout", body);
  var app = factory(window, document, JSZip, URL, function(fn){ /* keep blobs alive for the test */ });

  var $ = document.getElementById;

  function set(id, v){
    var el = $(id);
    if (typeof v === "boolean") el.checked = v; else el.value = v;
  }

  function open(file){
    var data = new Uint8Array(fs.readFileSync(file));
    return pdfjsLib.getDocument({
      data: data,
      standardFontDataUrl: path.join(ROOT, "node_modules/pdfjs-dist/standard_fonts/") ,
      verbosity: 0
    }).promise.then(function(doc){
      var pages = [], chain = Promise.resolve();
      for (var p = 1; p <= doc.numPages; p++){
        (function(p){
          chain = chain.then(function(){
            return doc.getPage(p).then(function(pg){
              return app.extractPage(pg, p).then(function(res){ pages.push(res); });
            });
          });
        })(p);
      }
      return chain.then(function(){ return app.resolveLinks(doc, pages); }).then(function(){
        app.S.pages = pages.sort(function(a, b){ return a.num - b.num; });
        app.S.name = path.basename(file, ".pdf");
        $("mTitle").value = app.S.name;
        app.analyse();
        app.build();
        return app;
      });
    });
  }

  /* Run an export and return the downloaded bytes. */
  function exported(fn){
    var before = downloads.length;
    var r = app[fn]();
    var tries = 0;
    return Promise.resolve(r).then(function wait(){
      if (downloads.length > before) return downloads[downloads.length - 1];
      if (++tries > 5000) throw new Error(fn + " produced no download: " + $("err").textContent);
      return new Promise(function(res){ setImmediate(res); }).then(wait);
    }).then(function(d){
      var blob = buffer.resolveObjectURL(d.href);
      return blob.arrayBuffer().then(function(ab){ return {name: d.name, bytes: Buffer.from(ab)}; });
    });
  }

  return {app: app, $: $, set: set, open: open, exported: exported};
}

module.exports = {load: load, appScript: appScript, HTML_PATH: HTML_PATH};
