/* 1page / JPG — batch image & PDF to JPEG converter.
   Everything runs locally; only pdf.js and JSZip come from a CDN. */

const QUALITY = 0.8;
const PDF_MAX_EDGE = 2500;
const MAX_IMAGE_EDGE = 16384;
const MAX_IMAGE_PIXELS = 80_000_000; // keeps canvas memory sane on huge inputs
const PDF_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";

const SUPPORTED_EXT = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif", "ico", "tif", "tiff",
]);

const state = {
  items: [],
  results: [],
  zip: null,
  busy: false,
  finished: false,
  usedNames: new Set(),
  nextId: 1,
};

const els = {
  tray: document.getElementById("tray"),
  input: document.getElementById("fileInput"),
  queue: document.getElementById("queueSection"),
  fileList: document.getElementById("fileList"),
  fileCount: document.getElementById("fileCount"),
  queueActions: document.querySelector(".queue-actions"),
  clearAll: document.getElementById("clearAll"),
  queueHint: document.getElementById("queueHint"),
  convertBtn: document.getElementById("convertBtn"),
  progress: document.getElementById("progress"),
  progressLabel: document.getElementById("progressLabel"),
  progressPct: document.getElementById("progressPct"),
  progressFill: document.getElementById("progressFill"),
  results: document.getElementById("resultsSection"),
  resultList: document.getElementById("resultList"),
  resultsCount: document.getElementById("resultsCount"),
  downloadBtn: document.getElementById("downloadBtn"),
  zipHint: document.getElementById("zipHint"),
  newBatchBtn: document.getElementById("newBatchBtn"),
  notice: document.getElementById("notice"),
};

/* ---------- small helpers ---------- */

const stripExt = (name) => name.replace(/\.[^./\\]+$/, "");
const extOf = (name) => (name.match(/\.([^./\\]+)$/) || [])[1]?.toLowerCase() || "";
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

function baseNameFor(file) {
  return (stripExt(file.name) || "image").replace(/[\\/]/g, "-").replace(/[\u0000-\u001f]/g, "");
}

function allocateName(base) {
  const ext = "jpg";
  const candidate = `${base}.${ext}`;
  if (!state.usedNames.has(candidate.toLowerCase())) {
    state.usedNames.add(candidate.toLowerCase());
    return candidate;
  }
  let i = 1;
  while (true) {
    const next = `${base}-${String(i).padStart(2, "0")}.${ext}`;
    if (!state.usedNames.has(next.toLowerCase())) {
      state.usedNames.add(next.toLowerCase());
      return next;
    }
    i += 1;
  }
}

function showNotice(message) {
  els.notice.textContent = message;
  els.notice.hidden = false;
}

function hideNotice() {
  els.notice.hidden = true;
  els.notice.textContent = "";
}

function isPdf(file) {
  return file.type === "application/pdf" || extOf(file.name) === "pdf";
}

function isImage(file) {
  return file.type.startsWith("image/") || SUPPORTED_EXT.has(extOf(file.name));
}

/* ---------- adding files ---------- */

function addFiles(fileList) {
  if (state.busy || state.finished) return;
  const files = Array.from(fileList || []);
  if (!files.length) return;

  hideNotice();

  for (const file of files) {
    const kind = isPdf(file) ? "pdf" : isImage(file) ? "image" : null;
    const item = {
      id: state.nextId++,
      file,
      kind,
      status: kind ? "ready" : "error",
      error: kind ? "" : "Not an image or PDF.",
      progress: "",
      dims: null,
      thumbUrl: null,
      outputCount: 0,
      refs: null,
    };
    state.items.push(item);
    createRow(item);
  }

  updateQueueUI();
}

function createRow(item) {
  const li = document.createElement("li");
  li.className = "row";
  li.dataset.id = String(item.id);

  let thumb;
  if (item.kind === "image") {
    const url = URL.createObjectURL(item.file);
    item.thumbUrl = url;
    thumb = document.createElement("img");
    thumb.className = "thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.decoding = "async";
    thumb.src = url;
    thumb.addEventListener("error", () => {
      const tag = document.createElement("div");
      tag.className = "thumb thumb-tag";
      tag.textContent = extOf(item.file.name) || "IMG";
      thumb.replaceWith(tag);
    }, { once: true });
    thumb.addEventListener("load", () => {
      if (thumb.naturalWidth && thumb.naturalHeight) {
        item.dims = { w: thumb.naturalWidth, h: thumb.naturalHeight };
        updateRow(item);
      }
    }, { once: true });
  } else {
    thumb = document.createElement("div");
    thumb.className = "thumb thumb-tag";
    thumb.textContent = item.kind === "pdf" ? "PDF" : "FILE";
  }

  const main = document.createElement("div");
  main.className = "row-main";

  const name = document.createElement("p");
  name.className = "row-name";
  name.textContent = item.file.name;

  const meta = document.createElement("p");
  meta.className = "row-meta";

  main.append(name, meta);

  const status = document.createElement("span");
  status.className = "row-status";

  const remove = document.createElement("button");
  remove.className = "row-x";
  remove.type = "button";
  remove.setAttribute("aria-label", `Remove ${item.file.name}`);
  remove.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.5"/></svg>';
  remove.addEventListener("click", () => removeItem(item));

  li.append(thumb, main, status, remove);
  item.refs = { thumb, meta, status, remove };
  els.fileList.append(li);
  updateRow(item);
}

function metaText(item) {
  const parts = [];
  const ext = extOf(item.file.name);
  parts.push(ext ? ext.toUpperCase() : item.kind === "pdf" ? "PDF" : "File");
  if (item.dims) parts.push(`${item.dims.w}×${item.dims.h}`);
  parts.push(formatBytes(item.file.size));
  return parts.join(", ");
}

function statusText(item) {
  switch (item.status) {
    case "converting": return item.progress || "Converting…";
    case "done": return item.outputCount > 1 ? `${item.outputCount} pages` : "Done";
    case "error": return item.error;
    default: return "Ready";
  }
}

function updateRow(item) {
  if (!item.refs) return;
  const { meta, status, remove } = item.refs;
  meta.textContent = metaText(item);
  status.textContent = statusText(item);
  status.classList.toggle("is-active", item.status === "converting");
  status.classList.toggle("is-done", item.status === "done");
  status.classList.toggle("is-error", item.status === "error");
  remove.disabled = state.busy || state.finished;
}

function removeItem(item) {
  if (state.busy || state.finished) return;
  const idx = state.items.indexOf(item);
  if (idx === -1) return;
  state.items.splice(idx, 1);
  if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  item.refs?.status.closest(".row")?.remove();
  updateQueueUI();
}

function updateQueueUI() {
  const count = state.items.length;
  const ready = state.items.filter((i) => i.kind && i.status === "ready").length;
  const bytes = state.items.reduce((sum, i) => sum + i.file.size, 0);

  els.queue.hidden = count === 0;
  els.fileCount.textContent = String(count);

  if (count) {
    const skipped = state.items.filter((i) => !i.kind).length;
    els.queueHint.textContent = [
      `${ready} file${ready === 1 ? "" : "s"} to convert`,
      `${formatBytes(bytes)} in total`,
      skipped ? `${skipped} unsupported` : "",
    ].filter(Boolean).join(", ");
  }

  els.clearAll.disabled = state.busy;
  els.clearAll.hidden = state.finished;
  els.queueActions.hidden = state.finished;
  els.convertBtn.disabled = state.busy || state.finished || ready === 0;
  els.convertBtn.textContent = state.busy ? "Converting…" : "Convert to JPG";

  els.tray.hidden = state.finished;
  els.tray.classList.toggle("is-disabled", state.busy || state.finished);
  els.input.disabled = state.busy || state.finished;
}

/* ---------- conversion ---------- */

function canvasToJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("JPEG encoding failed."))),
      "image/jpeg",
      QUALITY,
    );
  });
}

function makeThumb(canvas) {
  const max = 72;
  const scale = Math.min(1, max / canvas.width, max / canvas.height);
  const thumb = document.createElement("canvas");
  thumb.width = Math.max(1, Math.round(canvas.width * scale));
  thumb.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = thumb.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, thumb.width, thumb.height);
  ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL("image/jpeg", 0.7);
}

async function canvasOutput(canvas, base) {
  const blob = await canvasToJpeg(canvas);
  return {
    base,
    blob,
    width: canvas.width,
    height: canvas.height,
    thumb: makeThumb(canvas),
    source: base,
  };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This browser can't decode the file as an image."));
    img.src = url;
  });
}

async function convertImage(item) {
  const url = URL.createObjectURL(item.file);
  try {
    let img;
    try {
      img = await loadImage(url);
    } catch (err) {
      const ext = extOf(item.file.name);
      if (ext === "heic" || ext === "heif") {
        throw new Error("HEIC isn't supported in browsers. Export a JPG first.");
      }
      if (ext === "tif" || ext === "tiff") {
        throw new Error("TIFF isn't supported in this browser. Export a JPG first.");
      }
      throw err;
    }
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error("The image has no readable width and height.");

    const edgeScale = Math.min(1, MAX_IMAGE_EDGE / Math.max(w, h));
    const pixelScale = Math.min(1, Math.sqrt(MAX_IMAGE_PIXELS / (w * h)));
    const scale = Math.min(edgeScale, pixelScale);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas isn't available in this browser.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cw, ch);

    return [await canvasOutput(canvas, baseNameFor(item.file))];
  } finally {
    URL.revokeObjectURL(url);
  }
}

let pdfjsPromise = null;

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(`${PDF_BASE}build/pdf.min.mjs`).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${PDF_BASE}build/pdf.worker.min.mjs`;
      return lib;
    }).catch((err) => {
      pdfjsPromise = null;
      throw new Error("Couldn't load the PDF engine. Check your connection and try again.");
    });
  }
  return pdfjsPromise;
}

async function convertPdf(item, onPage) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await item.file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${PDF_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDF_BASE}standard_fonts/`,
  });

  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    if (err?.name === "PasswordException") throw new Error("This PDF is password-protected.");
    if (err?.name === "InvalidPDFException") throw new Error("This file isn't a valid PDF.");
    throw err;
  }

  const pageCount = pdf.numPages;
  const pad = String(pageCount).length;
  const base = baseNameFor(item.file);
  const outputs = [];

  try {
    for (let p = 1; p <= pageCount; p += 1) {
      onPage?.(p, pageCount);
      const page = await pdf.getPage(p);
      const unscaled = page.getViewport({ scale: 1 });
      const scale = PDF_MAX_EDGE / Math.max(unscaled.width, unscaled.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Canvas isn't available in this browser.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;

      const pageBase = pageCount > 1 ? `${base}-${String(p).padStart(pad, "0")}` : base;
      outputs.push(await canvasOutput(canvas, pageBase));

      page.cleanup();
      canvas.width = canvas.height = 0;
    }
  } finally {
    pdf.destroy().catch(() => {});
  }

  return outputs;
}

async function convertAll() {
  if (state.busy) return;
  const convertible = state.items.filter((i) => i.kind && i.status === "ready");
  if (!convertible.length) return;

  state.busy = true;
  state.finished = false;
  state.results = [];
  state.zip = null;
  state.usedNames.clear();
  els.downloadBtn.disabled = true;
  els.resultList.replaceChildren();
  els.results.hidden = true;
  els.progress.hidden = false;
  hideNotice();
  updateQueueUI();

  const total = convertible.length;
  let done = 0;
  const overall = () => Math.round((done / total) * 100);

  for (const item of state.items) {
    if (!item.kind || item.status !== "ready") continue;

    item.status = "converting";
    item.progress = "";
    updateRow(item);
    setProgress(`Converting ${item.file.name}`, overall());

    try {
      const outputs = item.kind === "pdf"
        ? await convertPdf(item, (p, n) => {
          item.progress = `Page ${p} of ${n}…`;
          updateRow(item);
          setProgress(`${item.file.name}, page ${p} of ${n}`, overall());
        })
        : await convertImage(item);

      for (const out of outputs) {
        out.name = allocateName(out.base);
        state.results.push(out);
      }
      item.status = "done";
      item.outputCount = outputs.length;
    } catch (err) {
      console.error(err);
      item.status = "error";
      item.error = err?.message || "Conversion failed.";
    }

    done += 1;
    item.progress = "";
    updateRow(item);
    setProgress("Converting…", overall());
    await nextFrame();
  }

  if (state.results.length) {
    setProgress("Packing the zip…", 100);
    try {
      state.zip = await buildZip();
    } catch (err) {
      console.error(err);
      showNotice("The JPGs were made, but the zip couldn't be assembled. Reload the page and try again.");
    }
  }

  state.busy = false;
  state.finished = state.results.length > 0;
  els.progress.hidden = true;
  updateQueueUI();

  const failed = state.items.filter((i) => i.status === "error");
  if (state.finished) {
    renderResults();
    if (failed.length) {
      showNotice(`${failed.length} file${failed.length === 1 ? "" : "s"} couldn't be converted. The zip contains the rest.`);
    }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    els.results.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  } else {
    showNotice("Nothing could be converted. Check the file list for the reason.");
  }
}

function setProgress(label, pct) {
  els.progressLabel.textContent = label;
  els.progressPct.textContent = `${pct}%`;
  els.progressFill.style.width = `${pct}%`;
  els.progressFill.parentElement.setAttribute("aria-valuenow", String(pct));
}

async function buildZip() {
  if (!window.JSZip) throw new Error("JSZip didn't load.");
  const zip = new window.JSZip();
  for (const out of state.results) {
    zip.file(out.name, out.blob);
  }
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}

/* ---------- results ---------- */

function renderResults() {
  els.resultList.replaceChildren();

  for (const out of state.results) {
    const li = document.createElement("li");
    li.className = "row";

    const thumb = document.createElement("img");
    thumb.className = "thumb";
    thumb.alt = "";
    thumb.src = out.thumb;

    const main = document.createElement("div");
    main.className = "row-main";
    const name = document.createElement("p");
    name.className = "row-name";
    name.textContent = out.name;
    const meta = document.createElement("p");
    meta.className = "row-meta";
    meta.textContent = `${out.width}×${out.height}, ${formatBytes(out.blob.size)}`;
    main.append(name, meta);

    li.append(thumb, main);
    els.resultList.append(li);
  }

  const n = state.results.length;
  els.resultsCount.textContent = `${n} file${n === 1 ? "" : "s"}`;
  els.results.hidden = false;
  els.downloadBtn.disabled = !state.zip;
  els.downloadBtn.textContent = "Download .zip";
  els.zipHint.textContent = state.zip
    ? `${n} JPG${n === 1 ? "" : "s"}, ${formatBytes(state.zip.size)}`
    : "Zip unavailable";
}

function downloadZip() {
  if (!state.zip) return;
  const stamp = new Date();
  const date = [
    stamp.getFullYear(),
    String(stamp.getMonth() + 1).padStart(2, "0"),
    String(stamp.getDate()).padStart(2, "0"),
  ].join("-");
  const url = URL.createObjectURL(state.zip);
  const a = document.createElement("a");
  a.href = url;
  a.download = `1page-jpg-${date}.zip`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/* ---------- reset ---------- */

function newBatch() {
  if (state.busy) return;
  for (const item of state.items) {
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  }
  state.items = [];
  state.results = [];
  state.zip = null;
  state.usedNames.clear();
  state.finished = false;

  els.fileList.replaceChildren();
  els.resultList.replaceChildren();
  els.results.hidden = true;
  els.queue.hidden = true;
  els.progress.hidden = true;
  setProgress("Converting…", 0);
  els.downloadBtn.disabled = true;
  hideNotice();
  updateQueueUI();
  els.input.focus({ preventScroll: true });
  els.tray.scrollIntoView({ behavior: "auto", block: "center" });
}

/* ---------- wiring ---------- */

els.input.addEventListener("change", () => {
  addFiles(els.input.files);
  els.input.value = "";
});

for (const type of ["dragenter", "dragover"]) {
  els.tray.addEventListener(type, (e) => {
    e.preventDefault();
    if (state.busy || state.finished) return;
    e.dataTransfer.dropEffect = "copy";
    els.tray.classList.add("is-dragging");
  });
}

els.tray.addEventListener("dragleave", (e) => {
  if (!els.tray.contains(e.relatedTarget)) els.tray.classList.remove("is-dragging");
});

els.tray.addEventListener("drop", (e) => {
  e.preventDefault();
  els.tray.classList.remove("is-dragging");
  if (state.busy || state.finished) return;
  addFiles(e.dataTransfer.files);
});

// Don't let a missed drop navigate the page away.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

els.convertBtn.addEventListener("click", convertAll);
els.clearAll.addEventListener("click", () => {
  if (state.busy || state.finished) return;
  for (const item of state.items) {
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  }
  state.items = [];
  els.fileList.replaceChildren();
  hideNotice();
  updateQueueUI();
});
els.downloadBtn.addEventListener("click", downloadZip);
els.newBatchBtn.addEventListener("click", newBatch);

updateQueueUI();

// Small hook used by the test harness; harmless in production.
window.__jpgTool = {
  addFiles,
  convert: convertAll,
  state,
  allocateName,
};
