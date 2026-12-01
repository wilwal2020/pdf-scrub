# pdf-scrub

Turn a PDF into a clean EPUB, in your browser.

`pdf-scrub.html` is a single file. Open it, drop in a PDF, and it pulls the text out,
strips the running headers, page numbers and contents pages, rebuilds paragraphs and
chapters, keeps bold, italics and links, and saves the result as an EPUB 3 (or HTML, or
plain text). The PDF never leaves your machine.

## Use it

1. Download [`pdf-scrub.html`](pdf-scrub.html) and open it in any modern browser.
   (It loads pdf.js and JSZip from cdnjs, so it needs an internet connection — to fetch
   code only; nothing is uploaded.)
2. Choose or drop a PDF.
3. Look over the preview. Anything about to be removed is shown struck out in red.
   - Untick a detected header or footer to keep it.
   - Add phrases to remove, one per line (`/like this/` for a regular expression), or
     highlight text in the preview and press **Remove this phrase**.
   - Narrow the page range, or switch off any of the rebuilding rules.
4. Fill in title, author and language, choose where chapter files split, and save.

**Inspect formatting** (above the preview) shows the font, size and style the tool read for
any word you tap — useful when something comes out in the wrong style.

## What it handles

- Running headers, footers and page numbers, found by what repeats in the margins
- Contents pages (dropped, and never mistaken for chapter openers)
- Paragraphs rebuilt from lines, across page breaks, with hyphenated words repaired
- Chapter openers: `Chapter One`, `CHAPTER` / `2` on two lines, `1 Beginnings`, `IV`,
  `Prologue`, `Part Two`, `Appendix A` — including Norwegian forms
- Bold and italic from font names, from sheared "fake" italics, and from double-struck
  "fake" bold
- Drop caps put back at the start of their word
- Web links kept; links inside the book re-pointed at the right chapter file

## What it doesn't

Scanned PDFs without a text layer (run OCR first), two-column layouts, footnotes, tables
and images. See [DEVELOPING.md](DEVELOPING.md#8-known-limits).

## Develop

```
npm install
npm test
```

The test suite runs the app's real pipeline headlessly against generated PDFs. How the
extraction works, why each threshold is what it is, and how to add a test case are all in
[DEVELOPING.md](DEVELOPING.md).

## License

[MIT](LICENSE)
