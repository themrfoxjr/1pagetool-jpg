# 1page / JPG

A static, browser-only batch converter: drop in images and PDFs, get back a zip of
quality-80 JPEGs. No server, no uploads, no build step.

Live at <https://jpg.1pagetool.com/> — GitHub Pages served through Cloudflare
(proxied, SSL mode Full). The `themrfoxjr.github.io/1pagetool-jpg/` URL redirects
to the custom domain.

## What it does

- Accepts PNG, JPEG, WebP, GIF (first frame), BMP, SVG, AVIF, and PDF.
- Converts every image to JPEG at its own pixel dimensions, quality 80.
- Renders each PDF page at up to **2500 px on the long edge**, quality 80.
- Flattens transparency onto white.
- Keeps the original file name. Multi-page PDFs get a page number:
  `doc.pdf` → `doc-1.jpg`, `doc-2.jpg` (zero-padded when there are 10+ pages).
- Resolves duplicate names with a numeric suffix: `photo.png` + `photo.jpg` →
  `photo.jpg`, `photo-01.jpg`; further collisions count up.
- Packs everything into one zip and downloads it.

Everything runs on the visitor's machine with the Canvas API. The only network
requests are the page's two CDN dependencies: pdf.js and JSZip.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Markup and CDN includes |
| `styles.css` | All styling |
| `app.js` | Queue, conversion, naming, zip |
| `favicon.svg` | Icon |

## Run locally

```bash
python3 -m http.server 8123
```

Then open <http://localhost:8123>. Any static server works.

## Deploy to GitHub Pages

The site is plain static files at the repository root, so Pages can serve it
directly:

1. Push this folder to a GitHub repository.
2. Settings → Pages → Build and deployment → Deploy from a branch →
   `main` / `/ (root)`.
3. The site appears at `https://<user>.github.io/<repo>/`.

To attach `1pagetool.com`, add the domain under Settings → Pages → Custom
domain and point the DNS records at GitHub Pages. A `CNAME` file with the
domain is added by GitHub when the custom domain is saved.

## Notes and limits

- HEIC/HEIF and TIFF depend on the browser's decoder. Chrome does not decode
  either; the UI reports that instead of failing silently.
- Images larger than 80 megapixels (or 16,384 px on an edge) are scaled down
  to stay within canvas memory limits. Normal photos are untouched.
- Very large batches are held in memory until the zip is built; a few hundred
  full-size images may need a lot of RAM.
- pdf.js and JSZip are pinned to specific CDN versions (`pdfjs-dist@4.10.38`,
  `jszip@3.10.1`).
