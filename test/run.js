/* End-to-end checks against the fixture PDFs.  npm test
 *
 * Every case here is one that broke at some point. Keep them all: most
 * regressions in this tool are one heuristic quietly eating another's input.
 */
"use strict";
var path = require("path");
var JSZip = require("jszip");
var XMLValidator = require("fast-xml-parser").XMLValidator;
var harness = require("./harness");

var FIX = path.join(__dirname, "fixtures");
var failed = 0, passed = 0, queue = [];

function test(name, fn){ queue.push({name: name, fn: fn}); }
function ok(cond, msg){ if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg){
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw new Error((msg ? msg + ": " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
}

function open(name, setup){
  var h = harness.load();
  if (setup) setup(h);
  return h.open(path.join(FIX, name)).then(function(app){ h.app = app; return h; });
}
function html(h){
  return h.app.cleanBlocks().map(function(b){ return h.app.xhtmlOf(b, {map: {}, self: ""}); });
}
function has(list, needle){ return list.some(function(s){ return s.indexOf(needle) >= 0; }); }
function openers(h){
  return h.app.S.blocks.filter(function(b){ return b.chap; })
    .map(function(b){ return h.app.runsText(b.runs).trim(); });
}
function cutsWhy(h, why){
  return h.app.S.blocks.filter(function(b){ return b.type === "cut" && b.why === why; })
    .map(function(b){ return b.text; });
}

/* ---------------------------------------------------------- unit checks */
test("chapter-word openers", function(){
  var a = harness.load().app;
  ["Chapter One", "CHAPTER 2", "Chapter III: The Return", "Kapittel fire", "Chapter 7 The Long Winter",
   "Chapter1"].forEach(function(t){ ok(a.isChapterText(t), t); });
  ["Chapter 5 explains the rest of the schedule", "Chapters of my life", "Chapterhouse"]
    .forEach(function(t){ ok(!a.isChapterText(t), t); });
});
test("numbered openers", function(){
  var a = harness.load().app;
  ["1", "7", "IV", "1 Beginnings", "1. Beginnings", "XII — The Wall"].forEach(function(t){ ok(a.isNumberedOpener(t), t); });
  ["1984 Was The Year", "CHAPTER", "MIX THE FLOUR", "1 of the great mowers", "3 Beginnings.", "IIII"]
    .forEach(function(t){ ok(!a.isNumberedOpener(t), t); });
});
test("named sections", function(){
  var a = harness.load().app;
  ["Prologue", "Part Two", "Part II: Winter", "Appendix A", "Forord", "Del en"].forEach(function(t){ ok(a.isNamedSection(t), t); });
  ["Partial results", "Boken", "Introduction to the second edition", "Part of the problem"]
    .forEach(function(t){ ok(!a.isNamedSection(t), t); });
});
test("escaping is safe for attributes and XML", function(){
  var a = harness.load().app;
  eq(a.esc('a "b" <c> & d\u0001'), "a &quot;b&quot; &lt;c&gt; &amp; d");
});
test("pattern flags merge instead of throwing", function(){
  var h = harness.load();
  h.set("phrases", "/abc/i\n/x+/gy\nplain (text)");
  var res = h.app.compilePhrases();
  eq(res.length, 3, "all three patterns compile");
  eq(res.map(function(r){ return r.flags; }), ["gi", "gi", "gi"]);
});

test("a heading directly above a chapter line shares its file", function(){
  var a = harness.load(), app = a.app;
  function blk(type, text, chap){ return {type: type, chap: chap, runs: [{text: text}], page: 1}; }
  app.S.blocks = [
    blk("h1", "Part One", true), blk("p", "Opening words."),
    blk("h1", "The Long Winter"), blk("h1", "Chapter 3", true), blk("p", "It snowed.")
  ];
  ["chap", "headtext", "head"].forEach(function(mode){
    a.set("mSplit", mode);
    eq(app.chapters().map(function(c){
      return c.title + ":" + c.blocks.map(function(b){ return app.runsText(b.runs); }).join("|");
    }), ["Part One:Part One|Opening words.",
         "Chapter 3:The Long Winter|Chapter 3|It snowed."], mode);
  });
});

/* ------------------------------------------------------------ prose.pdf */
test("prose: a prose page is not mistaken for a contents page", function(){
  return open("prose.pdf").then(function(h){
    eq(cutsWhy(h, "contents page"), [], "nothing cut as contents");
    ok(has(html(h), "At last the father said that he had seen worse"), "page 3 text survives");
  });
});
test("prose: an ellipsis mid-line doesn't make the line a contents entry", function(){
  return open("prose.pdf").then(function(h){
    ok(has(html(h), "“Well…” the father began, and then he stopped and said nothing more."), "line joined to its neighbours");
  });
});
test("prose: running heads and folios are cut", function(){
  return open("prose.pdf").then(function(h){
    eq(h.app.S.repeats.map(function(r){ return r.sample; }).sort(), ["A. N. AUTHOR", "THE TEST BOOK"]);
    eq(cutsWhy(h, "page number").length, 7, "every folio");
    ok(!has(html(h), "THE TEST BOOK") && !has(html(h), "AUTHOR"), "heads gone from output");
  });
});
test("prose: paragraphs continue across pages, hyphens are repaired", function(){
  return open("prose.pdf").then(function(h){
    ok(has(html(h), "the old mountain road"), "moun- / tain joined");
    ok(has(html(h), "the river ran on toward the valley where the mill had stood"), "joined across the page");
    eq(h.app.S.alias[3], 2, "page 3's links land on page 2's paragraph");
  });
});

/* --------------------------------------------------------- contents.pdf */
test("contents: the contents page is dropped", function(){
  return open("contents.pdf").then(function(h){
    eq(cutsWhy(h, "contents page").length, 6);
  });
});
test("contents: openers are found, and nothing else is", function(){
  return open("contents.pdf").then(function(h){
    eq(openers(h), ["Prologue", "Chapter One", "CHAPTER TWO", "3 Beginnings", "Epilogue"]);
    var out = html(h);
    ok(has(out, "<p>Chapter 5 explains the rest"), "sentence starting with Chapter 5 stays a paragraph");
    ok(has(out, "as we saw in Chapter 12. Then the committee"), "mid-sentence Chapter 12. stays in its paragraph");
    ok(has(out, ">1984 Was The Year It All Began</p>") && !has(out, "<h1 id=\"pg6\">1984"), "a year is not a chapter number");
  });
});
test("contents: kept contents pages still never open chapters", function(){
  return open("contents.pdf", function(h){ h.set("optToc", false); }).then(function(h){
    eq(openers(h), ["Prologue", "Chapter One", "CHAPTER TWO", "3 Beginnings", "Epilogue"]);
    var p1 = h.app.S.blocks.filter(function(b){ return b.page === 1 && b.runs; });
    ok(p1.length >= 5, "entries are not joined into one paragraph (" + p1.length + " blocks)");
  });
});
test("contents: chapter files", function(){
  return open("contents.pdf").then(function(h){
    eq(h.app.chapters().map(function(c){ return c.title; }),
       ["Prologue", "Chapter One", "CHAPTER TWO", "3 Beginnings", "Epilogue"]);
    h.set("mSplit", "none");
    eq(h.app.chapters().length, 1);
    h.set("mSplit", "page");
    eq(h.app.chapters().length, 5);
  });
});

/* ------------------------------------------------------- formatting.pdf */
test("formatting: drop cap rejoins its word", function(){
  return open("formatting.pdf").then(function(h){
    var first = h.app.cleanBlocks()[0];
    eq(first.type, "p");
    ok(/^Once upon a time .* That was how it began, and nobody/.test(h.app.runsText(first.runs)), h.app.runsText(first.runs));
  });
});
test("formatting: bold and italic from font names", function(){
  return open("formatting.pdf").then(function(h){
    ok(has(html(h), "has a <strong>bold</strong> word and an <em>italic</em> one"));
  });
});
test("formatting: sheared fake italic is split from the upright words after it", function(){
  return open("formatting.pdf").then(function(h){
    ok(has(html(h), "<em>slanted</em> words then upright ones"));
  });
});
test("formatting: reading order beats drawing order", function(){
  return open("formatting.pdf").then(function(h){
    ok(has(html(h), "Drawn in a <em>different</em> order than it reads."));
  });
});
test("formatting: double-struck text is bold", function(){
  return open("formatting.pdf").then(function(h){
    ok(has(html(h), "Struck twice: <strong>heavy</strong> is the word."));
  });
});
test("formatting: phrase removal, including across a bold boundary", function(){
  return open("formatting.pdf", function(h){
    h.set("phrases", "Downloaded from example.com\n/copyright some publisher/i");
  }).then(function(h){
    var out = html(h);
    ok(!has(out, "Downloaded") && !has(out, "Publisher"), "both phrases gone");
    ok(has(out, "and kept for the test. is printed here."), out.join("\n"));
    eq(h.app.S.matches, 2);
  });
});
test("formatting: EPUB is well-formed, links survive", function(){
  return open("formatting.pdf").then(function(h){
    return h.exported("buildEpub");
  }).then(function(file){
    var b = file.bytes;
    eq(b.slice(0, 4).toString("hex"), "504b0304", "zip signature");
    eq(b.readUInt16LE(8), 0, "mimetype stored, not deflated");
    eq(b.readUInt16LE(28), 0, "mimetype has no extra field");
    eq(b.slice(30, 38).toString(), "mimetype", "mimetype is the first entry");
    eq(b.slice(38, 58).toString(), "application/epub+zip");
    return JSZip.loadAsync(b).then(function(zip){
      var names = Object.keys(zip.files).filter(function(n){ return !zip.files[n].dir; });
      return Promise.all(names.map(function(n){
        return zip.file(n).async("string").then(function(s){ return [n, s]; });
      }));
    });
  }).then(function(files){
    var byName = {};
    files.forEach(function(f){
      byName[f[0]] = f[1];
      if (/\.(xhtml|opf|ncx|xml)$/.test(f[0])){
        var v = XMLValidator.validate(f[1]);
        ok(v === true, f[0] + " is not well-formed: " + JSON.stringify(v));
      }
    });
    var opf = byName["OEBPS/content.opf"];
    (opf.match(/href="([^"]+)"/g) || []).forEach(function(m){
      var href = m.slice(6, -1);
      ok(byName["OEBPS/" + href] !== undefined, "manifest item exists: " + href);
    });
    var ch1 = byName["OEBPS/ch001.xhtml"];
    ok(ch1.indexOf('<a href="https://example.com/a?b=1&amp;c=%222%22">the website</a>') >= 0, "web link");
    ok(ch1.indexOf('<a href="ch002.xhtml#pg2">the next page</a>') >= 0, "internal link re-pointed");
    ok(byName["OEBPS/ch002.xhtml"].indexOf('id="pg2"') >= 0, "link target anchor");
  });
});
test("formatting: HTML and text exports", function(){
  return open("formatting.pdf").then(function(h){
    return h.exported("buildHtml").then(function(f){
      var s = f.bytes.toString();
      ok(/^<!DOCTYPE html>/.test(s) && s.indexOf('<a href="#pg2">the next page</a>') >= 0, "html links in-page");
      return h.exported("buildTxt");
    }).then(function(f){
      var s = f.bytes.toString();
      ok(s.indexOf("CHAPTER TWO") >= 0 && s.indexOf("<") < 0, "plain text, headings upper-cased");
    });
  });
});

/* ---------------------------------------------------------------- run */
queue.reduce(function(p, t){
  return p.then(function(){ return t.fn(); }).then(function(){
    passed++; console.log("  ok   " + t.name);
  }, function(e){
    failed++; console.log("  FAIL " + t.name + "\n       " + (e && e.message || e));
  });
}, Promise.resolve()).then(function(){
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
});
