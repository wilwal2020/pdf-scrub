# pdf-scrub — notes for whoever works on this next

A single-file browser tool (`pdf-scrub.html`, titled **Proof** in its own UI) that opens a
PDF, strips the junk out of it, and exports an EPUB. Everything runs client-side; the PDF
never leaves the machine.

---

## 1. What it is

Open the HTML file in a browser. The left column is controls, the right is a live preview
of the cleaned text rendered as a book page. Red strike-through in the preview shows what
is about to be removed, in place, so nothing is deleted invisibly.

Outputs: EPUB 3 (primary), standalone HTML, plain text.

**Hard constraints — do not break these:**

- One self-contained HTML file. No build step, no bundler, no server needed to use it
  (opening it from disk works).
- Only two `<script>` tags, both from cdnjs: `pdf.js@3.11.174` and `jszip@3.10.1`.
  At runtime pdf.js also fetches its worker, standard fonts and CMaps from the same cdnjs
  path, so the page needs network access when a PDF is opened — but only to fetch code,
  never to send anything.
- No `localStorage` / `sessionStorage` (the page is also opened from artifact-style
  sandboxes where storage throws).
- ES5-style syntax (`var`, `function`, no arrow functions / template literals in the app
  code). This is a consistency choice, not a compatibility one — the code already uses
  ES2015+ *APIs* (`Promise`, `fetch`, `padStart`, `normalize`, `Math.hypot`). Match what's there.
- Plain CSS with custom properties on `:root`. No framework.

The test tooling under `test/` is Node and may use whatever it likes; it never ships.

---

## 2. Architecture

The script is one IIFE. After the state object and the pdf.js worker bootstrap (the worker
is fetched and blob-wrapped so it loads cross-origin, falling back to the plain URL), it is
divided into six commented sections:

| Section | Contents |
|---|---|
| 1. extraction | pdf.js → per-page line objects with styled runs |
| 2. analysis | body font size, repeated margin lines, contents pages, italic sanity |
| 3. build | line filtering, paragraph assembly, chapter detection, phrase removal |
| 4. render | preview HTML, stats line, inspect mode |
| 5. export | EPUB / HTML / TXT |
| 6. wiring | event listeners |

The test harness relies on the ` * pdf.js worker`, ` * 1. extraction` and ` * 6. wiring`
comment headers to cut the script apart, so keep those.

### Data model

```
page   = { num, w, h, lines[], links[] }
line   = { y, x0, x1, size, text, items[], entry?, capWrap? }
item   = { text, x, w, size, bold, italic, skew, skewIt?, font, link, cap? }
link   = { x1, x2, y1, y2, url, dest, page }
block  = { type: "p" | "h1" | "h2", runs[], page, chap?, anchor?, emptied? }
       | { type: "cut", text, why }          // removed line, preview only
       | { type: "pb" }                      // page boundary, preview + merge only
run    = { text, bold, italic, link, font, size, skew, skewIt?, cutText?, parts? }
```

`cut` blocks are removed content, kept in the stream so the preview can red-line them;
they never reach an export. `pb` is a page boundary marker, used only by the preview and
by the cross-page paragraph merge. `run.parts` (`[{t, cut}]`) exists only on runs a phrase
cut touched: it keeps kept and removed text in their original order for the preview.

State lives in a single `S` object. `build()` is pure-ish: it rebuilds every block from
`S.pages` on any option change, so options can be toggled freely without re-parsing the PDF.
Only `loadFile()` touches pdf.js.

---

## 3. Extraction (the part with all the landmines)

pdf.js gives text items with positions and a font id. Several things it does *not* give
you straightforwardly, each of which was a real bug:

**Fonts aren't named until the page is rendered.** `getTextContent()` leaves fonts as
`"sans-serif"`, which loses bold and italic entirely. `primeFonts()` calls
`page.getOperatorList()` when a page references a font id that isn't in `page.commonObjs`
yet. Font ids are document-global, so after the first few pages this is usually a no-op.

**Draw order is not reading order.** A word in a different font often carries a hundredth
of a point of baseline drift, which sorted it — and everything sharing its baseline — away
from its neighbours. Lines are grouped by baseline, then each line's parts are sorted by
`x` before being joined.

**pdf.js merges text items aggressively.** It flushes an item on a font change, but not on
a text-matrix change, and not between separate text objects (`BT … ET`) in the same font.
Three consequences:

- A word faked into italic by shearing drags the upright words after it into one item that
  reports only the first (sheared) matrix. `textSpans()` walks the operator list, tracking
  the CTM stack and the text/line matrices, and emits the real `{x, y, skew, text}` spans.
  `splitSheared()` aligns the merged item against those spans and cuts it back apart. This
  only runs on pages that contain a sheared item.
- A link in the middle of a line comes back inside one long item. `linkPieces()` cuts each
  item at the edges of the link rectangles it overlaps. Character positions are estimated
  from the item's width (pdf.js gives no per-glyph positions), so each cut is snapped to the
  nearest word boundary, and trailing sentence punctuation is kept out of the link.
- Double-struck "bold" (the same text drawn twice, a fraction of a point apart) arrives as
  one item ending in the word and a second item starting with it and carrying on. In line
  assembly, an item that starts back over the previous one is checked by `struckTwice()`:
  if its opening characters repeat the previous item's tail at the same position, that
  tail is split off and marked bold, and the duplicate is dropped.

**Drop caps.** A big opening letter has its baseline on the *last* line it covers, so it
sorts to the end of the first line and its display size reads as a heading. Caps are lifted
out before lines are assembled (lone letter, ≥1.7× the page's dominant size) and put back at
the head of the line they open, at normal weight. Lines wrapping around the cap are flagged
`capWrap` so their indent doesn't start a new paragraph.

**Italic detection**, in priority order:
1. font name (`/bold|black|heavy|semib|demib/`, `/italic|oblique/`, plus `-Bd`/`-It` style
   abbreviations and `w600`–`w900` weights)
2. shear, measured as deviation from the *page's* dominant skew (`> 0.18`), not from zero —
   some files carry a slant on the whole text object
3. sanity pass in `analyse()`: a font whose name says italic but which sets >60% of the
   book's characters is the body face with a misleading name, so the flag is ignored for it.
   Same for slant if >50% of the book leans.

---

## 4. Heuristics, and why each threshold is what it is

These were tuned against real books. Changing one usually breaks a case that used to work,
so change them with a test PDF in hand — and add that PDF's case to the suite.

**Running junk.** A line is margin junk only if it is (a) in the top or bottom 10% of the
page, (b) one of the two outermost lines at either end, and (c) no larger than 1.15× body
size. Headers and footers are found by normalizing digits to `#` and counting lines that
recur in the margin on at least 25% of pages *and* at least 3 pages; the 25 most frequent
are listed in the UI with a checkbox each. Page numbers (arabic, roman, `p. 12`,
`— 12 —`) are recognized on their own and need no repetition.

**Contents pages.** An entry line is a short line ending in a page number that is a token
of its own — digits, or a *valid* roman numeral — reached either by leader dots (`.....`
or `. . . .`, running straight into the number) or by a gap wider than 2em. The
token-of-its-own rule matters: a bare `/[ivxlcdm]+$/` matches the end of "said", "would"
and "him", which used to turn ordinary prose lines into entries and whole prose pages into
contents pages. A page counts as contents when ≥4 lines, making up ≥50% of its non-margin
lines, are entries (or are short lines whose last token is such a number). Contents pages
are dropped by default, and are never a source of chapter openers even when kept (their
entries would otherwise duplicate every chapter). Entry lines are never joined to their
neighbours even when the page isn't flagged.

**Paragraph assembly.** A new paragraph starts on a large vertical gap (>1.45× the page's
median line gap), a first-line indent (more than max(6pt, 0.7× body size)), or a short
previous line that ended a sentence. Three guards sit on top:
- an indent shared by consecutive lines is a block, not a series of paragraphs
- `capWrap` lines never count as indented
- **nothing starts a paragraph mid-sentence**: if the text so far hasn't closed its sentence
  and the next line begins lowercase, only a very large gap (>1.9× median) can break it

**Cross-page continuation.** Looks back past page breaks *and* cut lines to find the
last real paragraph. Merges if that paragraph didn't close its sentence. It deliberately does
not require the next page to start lowercase — that failed on every sentence continuing into
a name or a quote. Hyphen repair across the page break uses the same rule as within a page
(only when the next word starts lowercase, so `self-` + `Aware` keeps its hyphen).

**Chapter openers** — three independent toggles, all producing `h1` blocks with `chap: true`:
- word + number: `Chapter One`, `CHAPTER 2`, `Chapter III: The Return`, `Kapittel fire`,
  including when the word and the number are on separate lines
- numbered: `1 Beginnings`, `IV Blades`, or a bare `7` — only as the first body line of a
  page, and only when oversized (≥1.15× body), set below the top 18% of the page, or a
  short line. The number must end at a non-letter, non-digit and be 1–300 (roman numerals
  too): otherwise `1984 Was The Year` reads as chapter 198, `CHAPTER` as the roman numeral
  C, and `MIX THE FLOUR` as chapter 1009.
- named: `Prologue`, `Part Two`, `Appendix A`, `Forord`

Between the word and the number there must be a separator or a space (or nothing, before
digits: `Chapter1`); otherwise `Partial` is Part I and `Boken` is Bok en.

What may follow the number:
- word + number and named sections: nothing; or a separator (`:`, `.`, `—`, `|`, `·`) and
  anything; or up to 40 characters not starting lowercase (`Chapter 7 The Long Winter`)
- numbered openers: nothing; or at most 9 words / 60 characters, not starting lowercase and
  not ending in `.`, `,`, `;` or `:`

The lowercase rule is what keeps "Chapter 5 explains the rest of the schedule…" from being
treated as an opener. On top of that, **nothing opens a chapter mid-sentence**: a body-sized
line that sits at normal line spacing under an unfinished sentence is text, even when a wrap
makes it read `Chapter 12. Then the committee met again…`.

Norwegian forms are included throughout (`kapittel`, `del`, `bok`, `bind`, `forord`,
`etterord`, `innledning`, `vedlegg`, `tillegg`, number words `en` … `tolv`).

**Phrase removal.** One phrase per line; a line wrapped in slashes is a regex, and its own
flags are merged with the case setting (so `/x/i` works; `g` and `y` are ignored). Matching
runs over the concatenated text of a block and then rebuilds the runs, so a phrase is removed
even when it straddles a bold/italic boundary. Removed characters move to `run.cutText` and
`run.parts`, which is what the preview red-lines. Whitespace left doubled by a cut is
collapsed, also across run boundaries.

---

## 5. Links

`page.getAnnotations()` gives link rectangles; items are split at their edges (see §3) and
each piece is matched by centre point. Internal links point at a destination rather than a
page, so `resolveLinks()` resolves each one through `getDestination()` / `getPageIndex()`
after extraction.

In the EPUB, the first surviving block of every page carries `id="pgN"`, and `buildEpub()`
builds a page→file map before writing any chapter body so internal links can be rewritten as
`ch003.xhtml#pg41`. When a page's only paragraph was merged into one that began on an earlier
page, that page has no anchor of its own; `S.alias` records where it went and the link lands
there instead. A link whose target page was filtered out degrades to plain text.

---

## 6. EPUB output

Structure: `mimetype` (stored, first entry, no extra field), `META-INF/container.xml`,
`OEBPS/content.opf` (EPUB 3), `nav.xhtml`, `toc.ncx` (for older readers), `style.css`,
`chNNN.xhtml`. Everything except `mimetype` is deflated. `esc()` escapes quotes for
attributes and strips the control characters XML forbids — PDFs do contain them, and a
single one makes a chapter unreadable.

Chapter splitting is a dropdown: every chapter opener (default), every heading, both, every
page, or nowhere. Files over 1200 blocks are split and suffixed "(cont.)". Plain headings
directly above a chapter line travel with it — one file, not two — whether or not those
headings opened a file of their own. A chapter opener directly above another (`Part One`
then `Chapter 1`) still gets its own file.

---

## 7. Testing

```
npm install
npm test            # syntax check + every fixture case
npm run fixtures    # regenerate test/fixtures/*.pdf
node test/dump.js some.pdf   # print the block stream and chapter list for any PDF
```

- `test/make-fixtures.js` writes the fixture PDFs with `pdf-lib`, building content streams
  by hand so each case controls the exact operators: shear inside one `BT` block, draw
  order, drop-cap baselines, double-striking, link annotations. To add a case, add a page
  (or a file) there, regenerate, and commit the PDF.
- `test/harness.js` pulls the app's script out of `pdf-scrub.html`, drops the worker
  bootstrap and the DOM wiring, stubs the handful of elements the pipeline reads (defaults
  come from the HTML, so tests run with a fresh page's settings), and drives it with
  `pdfjs-dist@3.11.174` — the same version the page loads. The app file is never modified
  for testing.
- `test/run.js` holds the assertions, including an EPUB check that unzips the export,
  verifies the `mimetype` entry byte by byte, parses every XML file and checks the manifest.
- `PDF_SCRUB_HTML=path/to/copy.html npm test` runs the suite against another copy of the
  app — handy for checking whether a case was already broken before your change.

Always run the whole suite. Most regressions here have been one heuristic quietly
eating another's input.

**Inspect mode** in the UI is the first-line diagnostic for anything formatting-related:
tick it and tap a word to see the font name, size, flags and measured slant. That is how the
item-merging bug was identified.

---

## 8. Known limits

- Scanned PDFs with no text layer produce nothing. OCR is out of scope.
- Two-column layouts interleave, because lines are grouped by baseline across the full
  page width. Column detection would be the single biggest improvement.
- Small caps come through as capitals; the PDF stores no distinction.
- Footnotes, tables and figure captions get no special handling and land in the text flow.
- Images are ignored entirely — text only.
- Link edges inside merged items are estimated from average character width, so a link
  can be off by a word in lines with very uneven letter widths.
- The preview red-lines a removed phrase in body style; bold/italic inside the removed
  text isn't shown.

## 9. Possible next steps

Column detection; keeping images; a dedicated footnote pass; recognising block quotes as
their own element; a cover image for the EPUB; per-chapter preview navigation for long books;
fixtures cut from real books (with permission) alongside the synthetic ones.
