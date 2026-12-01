/* Writes the test PDFs in test/fixtures/.
 *
 * Content streams are written by hand rather than through pdf-lib's drawText, so
 * each case can control exactly what the file does: text matrices, shear inside
 * one BT block, drawing order, drop-cap baselines, double-striking.
 *
 *   npm run fixtures
 */
"use strict";
var fs = require("fs");
var path = require("path");
var lib = require("pdf-lib");
var PDFDocument = lib.PDFDocument, StandardFonts = lib.StandardFonts,
    PDFName = lib.PDFName, PDFString = lib.PDFString;

var OUT = path.join(__dirname, "fixtures");
var W = 432, H = 648;              // 6 x 9 in
var LEFT = 54, RIGHT = W - 54;
var SIZE = 11, LEAD = 14;

function fmt(n){ return (Math.round(n * 1000) / 1000).toString(); }

function Book(){
  this.ready = PDFDocument.create().then(function(doc){
    this.doc = doc;
    return Promise.all([
      doc.embedFont(StandardFonts.TimesRoman),
      doc.embedFont(StandardFonts.TimesRomanBold),
      doc.embedFont(StandardFonts.TimesRomanItalic)
    ]).then(function(f){ this.fonts = {R: f[0], B: f[1], I: f[2]}; }.bind(this));
  }.bind(this));
}
Book.prototype.page = function(){
  var page = this.doc.addPage([W, H]);
  var keys = {};
  Object.keys(this.fonts).forEach(function(k){
    keys[k] = page.node.newFontDictionary("F" + k, this.fonts[k].ref).toString();
  }, this);
  return new Page(this, page, keys);
};
Book.prototype.save = function(name){
  return this.doc.save({useObjectStreams: false}).then(function(bytes){
    fs.writeFileSync(path.join(OUT, name), bytes);
    console.log("wrote " + name);
  });
};

function Page(book, page, keys){
  this.book = book; this.page = page; this.keys = keys; this.ops = []; this.annots = [];
}
Page.prototype.width = function(f, s, size){ return this.book.fonts[f].widthOfTextAtSize(s, size || SIZE); };
Page.prototype.hex = function(f, s){ return this.book.fonts[f].encodeText(s).toString(); };
/* one text object: BT, font, matrix, show, ET */
Page.prototype.text = function(f, size, x, y, s, skew){
  this.ops.push("BT " + this.keys[f] + " " + fmt(size) + " Tf 1 0 " + fmt(skew || 0) + " 1 " +
                fmt(x) + " " + fmt(y) + " Tm " + this.hex(f, s) + " Tj ET");
  return x + this.width(f, s, size);
};
/* a line of mixed runs: [[font, text], ...] laid out left to right */
Page.prototype.runs = function(x, y, runs, size){
  runs.forEach(function(r){ x = this.text(r[0], size || SIZE, x, y, r[1], r[2]); }, this);
  return x;
};
Page.prototype.raw = function(s){ this.ops.push(s); };
Page.prototype.link = function(x1, y1, x2, y2, target){
  var ctx = this.book.doc.context;
  var a = {Type: "Annot", Subtype: "Link", Rect: [x1, y1, x2, y2], Border: [0, 0, 0]};
  if (typeof target === "string") a.A = {Type: "Action", S: "URI", URI: PDFString.of(target)};
  else a.Dest = [target.page.ref, PDFName.of("XYZ"), null, null, null];
  this.annots.push(ctx.register(ctx.obj(a)));
};
Page.prototype.end = function(){
  var ctx = this.book.doc.context;
  var stream = ctx.stream(this.ops.join("\n"));
  this.page.node.addContentStream(ctx.register(stream));
  if (this.annots.length) this.page.node.set(PDFName.of("Annots"), ctx.obj(this.annots));
};
/* running head + folio */
Page.prototype.furniture = function(head, folio){
  if (head) this.text("R", 9, (W - this.width("R", head, 9)) / 2, 612, head);
  if (folio) this.text("R", 9, (W - this.width("R", String(folio), 9)) / 2, 36, String(folio));
};
/* set prose with a first-line indent, justified-ish (ragged is fine here) */
Page.prototype.prose = function(y, paras, opts){
  opts = opts || {};
  var self = this;
  paras.forEach(function(p, pi){
    var words = p.split(/\s+/), line = [], x0 = LEFT + ((pi === 0 && opts.noIndent) ? 0 : 18);
    function emit(last){
      self.text("R", SIZE, x0, y, line.join(" "));
      y -= LEAD; line = []; x0 = LEFT;
    }
    words.forEach(function(w){
      var trial = line.concat([w]).join(" ");
      if (x0 + self.width("R", trial) > RIGHT && line.length) emit(false);
      line.push(w);
    });
    if (line.length) emit(true);
  });
  return y;
};
/* lines given exactly, no wrapping: [text, indent?] */
Page.prototype.lines = function(y, list){
  list.forEach(function(L){
    var t = typeof L === "string" ? L : L[0], ind = typeof L === "string" ? 0 : L[1];
    this.text("R", SIZE, LEFT + ind, y, t);
    y -= LEAD;
  }, this);
  return y;
};

var LOREM = [
  "The house stood at the end of a lane that nobody used any more, and the hedges on either side had grown together over it so that walking down it in summer was like walking through a tunnel of leaves.",
  "Nobody in the village could remember who had built it. The oldest of them said it had always been there, which was not true, but which was the kind of thing the oldest of them liked to say.",
  "In the spring of that year a family moved in. They came with a single cart and a great many books, and for a week the lane was busy with the sound of boxes being carried and furniture being argued over."
];

/* ---------------------------------------------------------------- prose.pdf */
function prose(){
  var b = new Book();
  return b.ready.then(function(){
    // p1: chapter opener set low and large, then prose
    var p = b.page();
    p.furniture(null, 1);
    p.text("R", 18, LEFT, 470, "Chapter One");
    var y = p.prose(430, LOREM, {noIndent: true});
    p.end();

    // p2: prose that runs off the bottom mid-sentence, with a hyphenated break
    p = b.page();
    p.furniture("THE TEST BOOK", 2);
    y = p.prose(570, LOREM.slice(0, 2));
    y = p.lines(y, [
      ["They walked as far as the old moun-", 18],
      "tain road before turning back, and the river ran on toward the"
    ]);
    p.end();

    // p3: continues the sentence; most lines end in words like "said", "had",
    // "will" -- prose, not a contents page. One line has an ellipsis mid-line.
    p = b.page();
    p.furniture("A. N. AUTHOR", 3);
    p.lines(570, [
      "valley where the mill had stood. Nobody spoke. At last the father said",
      "that he had seen worse, and the mother said nothing at all, and the boy",
      "kept his hands in his pockets and thought about the mill. It was cold",
      "and the light was going. “Well…” the father began, and then he stopped and said",
      "nothing more. They went home the long way round, past the church and",
      "the green, where the geese were shouting at a dog that had wandered in",
      "from the farm, and the boy laughed for the first time that day, and",
      "the mother looked at him as if she had been waiting for it all along",
      "and was glad it had come at last. That night it rained, and it rained",
      "the next day too, and the day after, and by the end of the week the",
      "lane was a stream and the hedges were dripping and the house was cold."
    ]);
    p.end();

    // p4-p7: ordinary prose, so each running head turns up on three pages
    for (var n = 4; n <= 7; n++){
      p = b.page();
      p.furniture(n % 2 ? "A. N. AUTHOR" : "THE TEST BOOK", n);
      p.prose(570, LOREM);
      p.end();
    }
    return b.save("prose.pdf");
  });
}

/* ---------------------------------------------------------- contents.pdf */
function contents(){
  var b = new Book();
  return b.ready.then(function(){
    // p1: contents page, leader-dot and wide-gap styles mixed
    var p = b.page();
    p.text("R", 16, LEFT, 560, "Contents");
    var entries = [["Prologue", "2"], ["Chapter One", "3"], ["Chapter Two", "4"],
                   ["Beginnings", "5"], ["Epilogue", "6"]];
    entries.forEach(function(e, i){
      var y = 520 - i * 20;
      if (i % 2 === 0){
        var dots = " . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .";
        p.text("R", SIZE, LEFT, y, e[0] + dots);
      } else {
        p.text("R", SIZE, LEFT, y, e[0]);
      }
      p.text("R", SIZE, RIGHT - p.width("R", e[1]), y, e[1]);
    });
    p.end();

    // p2: named section
    p = b.page();
    p.furniture(null, 2);
    p.text("R", 16, LEFT, 470, "Prologue");
    p.prose(430, [LOREM[0]], {noIndent: true});
    p.end();

    // p3: "Chapter One" in body-sized type, plus two traps for the opener rules
    p = b.page();
    p.furniture(null, 3);
    p.text("R", SIZE, LEFT, 470, "Chapter One");
    var y = p.prose(440, [LOREM[1]], {noIndent: true});
    y = p.lines(y, [
      ["Chapter 5 explains the rest of the schedule in some detail.", 18],
      ["The committee had already met twice, as we saw in", 18],
      "Chapter 12. Then the committee met again, and nothing changed."
    ]);
    p.end();

    // p4: word and number on separate lines
    p = b.page();
    p.furniture(null, 4);
    p.text("B", 12, LEFT, 480, "CHAPTER");
    p.text("B", 24, LEFT, 450, "TWO");
    p.prose(410, [LOREM[2]], {noIndent: true});
    p.end();

    // p5: a numbered opener with a title, oversized, at the top of the page body
    p = b.page();
    p.furniture(null, 5);
    p.text("R", 18, LEFT, 470, "3 Beginnings");
    p.prose(430, [LOREM[0]], {noIndent: true});
    p.end();

    // p6: epilogue; also a body line that starts with a four-digit year
    p = b.page();
    p.furniture(null, 6);
    p.text("R", SIZE, LEFT, 570, "1984 Was The Year It All Began");
    p.prose(550, [LOREM[1]]);
    p.text("R", 16, LEFT, 420, "Epilogue");
    p.prose(390, [LOREM[2]], {noIndent: true});
    p.end();
    return b.save("contents.pdf");
  });
}

/* ------------------------------------------------------- formatting.pdf */
function formatting(){
  var b = new Book();
  return b.ready.then(function(){
    var p1 = b.page(), p2 = b.page();
    var p = p1, y = 570, x;
    p.furniture(null, 1);

    // drop cap: a big "O" whose baseline sits on the third line
    var capSize = 40, capW = p.width("R", "O", capSize);
    p.text("R", capSize, LEFT, y - 2 * LEAD, "O");
    var cx = LEFT + capW + 4;
    p.text("R", SIZE, cx, y, "nce upon a time there was a lane that nobody used, and");
    p.text("R", SIZE, cx, y - LEAD, "at the end of it a house that nobody wanted, and in the");
    p.text("R", SIZE, cx, y - 2 * LEAD, "house a cat that wanted nobody at all. That was how it");
    p.text("R", SIZE, LEFT, y - 3 * LEAD, "began, and nobody thought it would ever change.");
    y -= 5 * LEAD;

    // real bold and italic faces, mid-line
    p.runs(LEFT + 18, y, [["R", "This sentence has a "], ["B", "bold"], ["R", " word and an "],
                          ["I", "italic"], ["R", " one in it."]]);
    y -= LEAD;

    // fake italic: one BT block, sheared matrix then upright matrix, same font
    var w1 = p.width("R", "slanted");
    p.raw("BT " + p.keys.R + " 11 Tf 1 0 0.25 1 " + fmt(LEFT) + " " + fmt(y) + " Tm " + p.hex("R", "slanted") +
          " Tj 1 0 0 1 " + fmt(LEFT + w1 + 3) + " " + fmt(y) + " Tm " + p.hex("R", "words then upright ones follow here.") + " Tj ET");
    y -= LEAD;

    // drawn out of order: the italic middle word first, a hair off the baseline
    var a = "Drawn in a ", mid = "different", c = " order than it reads.";
    var xa = LEFT, xm = xa + p.width("R", a), xc = xm + p.width("I", mid);
    p.text("R", SIZE, xc, y, c);
    p.text("I", SIZE, xm, y + 0.01, mid);
    p.text("R", SIZE, xa, y, a);
    y -= LEAD;

    // double-struck bold
    x = p.text("R", SIZE, LEFT, y, "Struck twice: ");
    p.text("R", SIZE, x, y, "heavy");
    p.text("R", SIZE, x + 0.3, y, "heavy");
    p.text("R", SIZE, x + p.width("R", "heavy") + 0.3, y, " is the word.");
    y -= LEAD;

    // phrase-removal targets, one straddling a bold boundary
    y -= 8;
    p.runs(LEFT + 18, y, [["R", "Downloaded from example.com and kept for the test."]]);
    y -= LEAD;
    p.runs(LEFT + 18, y, [["R", "Copyright "], ["B", "Some"], ["R", " Publisher is printed here."]]);
    y -= LEAD;

    // links: one to the web, one to the next page
    y -= 8;
    x = p.text("R", SIZE, LEFT + 18, y, "See ");
    var xw = p.text("R", SIZE, x, y, "the website");
    p.link(x, y - 2, xw, y + 9, "https://example.com/a?b=1&c=\"2\"");
    x = p.text("R", SIZE, xw, y, " or ");
    var xn = p.text("R", SIZE, x, y, "the next page");
    p.link(x, y - 2, xn, y + 9, {page: p2.page});
    p.text("R", SIZE, xn, y, ".");
    p.end();

    p = p2;
    p.furniture(null, 2);
    p.text("R", 16, LEFT, 470, "Chapter Two");
    p.prose(430, [LOREM[0]], {noIndent: true});
    p.end();
    return b.save("formatting.pdf");
  });
}

fs.mkdirSync(OUT, {recursive: true});
prose().then(contents).then(formatting).catch(function(e){ console.error(e); process.exit(1); });
