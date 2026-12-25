// Browser host for the PocketJS web app.
//
// The PocketJS dev host (hosts/web/engine.js) draws a fixed 480x272 canvas for
// console apps. This host is the production page for a full-window app:
//   - the logical viewport follows the window (at least 1024x640: smaller
//     windows scale the canvas down; portrait windows get a narrow phone
//     viewport) and the core rasterizes at density 2;
//   - mouse / pen / touch reach the guest over the "pocket.overlay" service
//     channel (hover, press and the raw position for card hit tests);
//   - keyboard keys map to the console buttons the app also understands;
//   - text fields (deck builder search / deck name, the deck paste box) are
//     real <input>s / <textarea>s laid over the canvas where the guest asks
//     for them, so phones get their own keyboard and IME; typed text goes back
//     over the same channel;
//   - buttons that need the click itself (copy to the clipboard, save or
//     share the deck's QR image) are pressed here: the guest sends their
//     rectangles ("rs.actions") and hears back how it went;
//   - QR codes the guest computed are drawn into textures (globalThis.__rsQr);
//   - card images are decoded by the browser and uploaded as textures on
//     demand (globalThis.__rsCardArt);
//   - the rules engine is a separate ESM file (globalThis.__rsEngine);
//   - a frame is only rasterized and copied to the canvas when the draw list
//     changed.
import { createWasmUi } from "./pocket/wasm-ops.js";

const DENSITY = 2;
const MIN_W = 1024;
const MIN_H = 640;
const MAX_W = 1680;
const MAX_H = 1050;
const PORTRAIT_W = [360, 600];
/** Least logical height of an upright phone's page. The guest names it per screen ("rs.minHeight": the match goes lower). */
let portraitMinH = 640;
const OVERLAY = "pocket.overlay";
const PSM_8888 = 3;
const IMG_FLAG_LINEAR = 2;
const ART_W = 128;
const ART_H = 256;

const BTN = {
  SELECT: 0x0001, START: 0x0008, UP: 0x0010, RIGHT: 0x0020, DOWN: 0x0040, LEFT: 0x0080,
  LTRIGGER: 0x0100, RTRIGGER: 0x0200, TRIANGLE: 0x1000, CIRCLE: 0x2000, CROSS: 0x4000, SQUARE: 0x8000,
};
// The app reads these through client-core's ButtonRepeater (src/app.tsx lists the meanings).
const KEYMAP = {
  ArrowUp: BTN.UP, ArrowDown: BTN.DOWN, ArrowLeft: BTN.LEFT, ArrowRight: BTN.RIGHT,
  Enter: BTN.CIRCLE, KeyZ: BTN.CIRCLE,
  Escape: BTN.CROSS, Backspace: BTN.CROSS, KeyX: BTN.CROSS,
  Space: BTN.RTRIGGER, KeyE: BTN.RTRIGGER,
  KeyL: BTN.LTRIGGER, KeyQ: BTN.LTRIGGER,
  Tab: BTN.TRIANGLE, KeyS: BTN.TRIANGLE,
  Delete: BTN.SQUARE, KeyA: BTN.SQUARE,
};

const canvas = document.getElementById("screen");
const boot = document.getElementById("boot");
const statusEl = document.getElementById("status");
const barEl = document.querySelector("#bar > div");
const setStatus = (text, progress) => {
  statusEl.textContent = text;
  if (progress !== undefined) barEl.style.width = `${Math.round(progress * 100)}%`;
};

function fail(error) {
  console.error(error);
  boot.classList.add("error");
  boot.style.display = "flex";
  setStatus(`起動できませんでした: ${error && error.message ? error.message : error}`);
}

/**
 * Logical viewport for the window. Landscape: CSS px, at least MIN, at most
 * MAX (the canvas is CSS-scaled outside that range). Portrait (phones held
 * upright): a narrow logical width, PORTRAIT_W[0]..[1], and the window's
 * aspect; the app switches to its stacked phone layout. A phone too short for
 * the screen (inside Android Chrome's bars, 360x560 say) gets a wider page at
 * portraitMinH, scaled down, so that the bottom is not cut off.
 */
function viewportFor(cssW, cssH) {
  if (cssW < cssH) {
    const w = Math.max(PORTRAIT_W[0], Math.min(PORTRAIT_W[1], Math.round(cssW)));
    const h = Math.round((w * cssH) / cssW);
    if (h >= portraitMinH) return { w, h };
    return { w: Math.min(portraitMinH - 1, Math.round((portraitMinH * cssW) / cssH)), h: portraitMinH };
  }
  const up = Math.max(MIN_W / cssW, MIN_H / cssH, 1);
  let w = cssW * up;
  let h = cssH * up;
  const down = Math.min(MAX_W / w, MAX_H / h, 1);
  w *= down;
  h *= down;
  return { w: Math.max(MIN_W, Math.round(w)), h: Math.max(MIN_H, Math.round(h)) };
}

async function fetchBytes(url, label) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${label} (${url}) が見つかりません: ${res.status}`);
  return res.arrayBuffer();
}

async function start() {
  // Temporary (screenshots of #303 only, never merged): one CPU-against-CPU match, which is not recorded.
  if (location.search === "?capture" && !sessionStorage.captured) {
    sessionStorage.captured = "1";
    localStorage.setItem("rs.settings.v1", JSON.stringify({ ...JSON.parse(localStorage.getItem("rs.settings.v1") ?? "{}"), cpuDeck: "random:recipe" }));
    localStorage.setItem("rs.autoplay.v1", JSON.stringify({ games: 1, humanLevel: 2 }));
  }
  setStatus("ルールエンジンを読み込み中…", 0.1);
  const [engine, wasmBytes, pak, source, images] = await Promise.all([
    import("./engine.js"),
    fetchBytes("pocket/pocketjs.wasm", "PocketJS"),
    fetchBytes("app/main.pak", "app pak"),
    fetch("app/main.js").then((r) => (r.ok ? r.text() : Promise.reject(new Error(`app/main.js: ${r.status}`)))),
    fetch("card-images.json").then((r) => (r.ok ? r.json() : {})),
  ]);
  setStatus("画面を準備中…", 0.7);

  let view = viewportFor(window.innerWidth, window.innerHeight);
  const wasm = await createWasmUi(wasmBytes, { width: view.w, height: view.h, rasterDensity: DENSITY });
  const ctx = canvas.getContext("2d");
  let image = null;
  const sizeCanvas = () => {
    canvas.width = view.w * DENSITY;
    canvas.height = view.h * DENSITY;
    const scale = Math.min(window.innerWidth / view.w, window.innerHeight / view.h);
    canvas.style.width = `${Math.floor(view.w * scale)}px`;
    canvas.style.height = `${Math.floor(view.h * scale)}px`;
    image = ctx.createImageData(canvas.width, canvas.height);
    placeFields();
  };

  // ---- text inputs over the canvas (the guest sends {type:"rs.fields"})
  const inputs = new Map(); // field id -> <input>
  let fields = [];
  function placeFields() {
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / view.w;
    const shown = new Set();
    for (const f of fields) {
      shown.add(f.id);
      let el = inputs.get(f.id);
      if (!el) {
        el = document.createElement(f.multiline ? "textarea" : "input");
        if (!f.multiline) {
          el.type = f.id === "search" ? "search" : "text";
          el.enterKeyHint = f.id === "search" ? "search" : "done";
        }
        el.className = "field";
        el.dataset.field = f.id;
        el.autocomplete = "off";
        el.spellcheck = false;
        el.addEventListener("input", () => {
          inbox.push(JSON.stringify({ type: "state", value: { kind: "text", id: f.id, text: el.value } }));
        });
        // iOS pans the page up to keep the field above the keyboard and can leave it there.
        el.addEventListener("blur", () => window.scrollTo(0, 0));
        document.body.appendChild(el);
        inputs.set(f.id, el);
      }
      el.placeholder = f.placeholder;
      el.maxLength = f.maxLength;
      if (el.value !== f.text && document.activeElement !== el) el.value = f.text;
      Object.assign(el.style, {
        display: "block",
        left: `${rect.left + f.rect.x * scale}px`,
        top: `${rect.top + f.rect.y * scale}px`,
        width: `${f.rect.w * scale}px`,
        height: `${f.rect.h * scale}px`,
        // 16 px at least: smaller text makes iOS zoom the page when the field is focused.
        fontSize: `${Math.max(16, Math.round(15 * scale))}px`,
        padding: f.multiline ? `${Math.round(10 * scale)}px` : `0 ${Math.round(10 * scale)}px`,
      });
    }
    for (const [id, el] of inputs) {
      if (shown.has(id)) continue;
      if (document.activeElement === el) canvas.focus();
      el.style.display = "none";
    }
  }
  sizeCanvas();

  // ---- service channel: pointer events for the guest (framework overlay-host)
  const inbox = [];
  wasm.ops.svcOpen = (name) => name === OVERLAY;
  wasm.ops.svcPoll = () => (inbox.length ? `${inbox.splice(0).join("\n")}\n` : null);
  wasm.ops.svcSend = (line) => {
    // The guest asks for a pointer cursor over clickable things.
    try {
      const msg = JSON.parse(line);
      if (msg && msg.type === "rs.cursor") canvas.classList.toggle("pointer", !!msg.pointer);
      else if (msg && msg.type === "rs.fields") {
        fields = msg.fields || [];
        placeFields();
      } else if (msg && msg.type === "rs.actions") setActions(msg.actions || []);
      else if (msg && msg.type === "rs.minHeight" && msg.height > 0 && msg.height !== portraitMinH) {
        portraitMinH = msg.height;
        pendingResize = true;
      }
    } catch {
      // not ours
    }
  };
  const toLogical = (e) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(view.w - 1, ((e.clientX - rect.left) * view.w) / rect.width)),
      y: Math.max(0, Math.min(view.h - 1, ((e.clientY - rect.top) * view.h) / rect.height)),
    };
  };
  const send = (kind, e, extra = {}) => {
    const { x, y } = toLogical(e);
    // Framework desktop pointer (hover focus + press on focusable views)...
    if (kind === "move") inbox.push(JSON.stringify({ type: "pointer", event: { kind: "move", x, y } }));
    else if ((kind === "down" || kind === "up") && extra.button === 0) {
      inbox.push(JSON.stringify({ type: "pointer", event: { kind: "button", x, y, down: kind === "down" } }));
    }
    // ...and the raw event for the app's own card hit tests.
    inbox.push(JSON.stringify({ type: "state", value: { kind, x, y, ...extra } }));
  };
  canvas.addEventListener("pointermove", (e) => send("move", e));
  canvas.addEventListener("pointerdown", (e) => {
    actionDown = toLogical(e);
    canvas.focus();
    canvas.setPointerCapture?.(e.pointerId);
    send("down", e, { button: e.button });
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.button === 0) pressAction(e);
    send("up", e, { button: e.button });
  });
  canvas.addEventListener("pointerleave", () => {
    inbox.push(JSON.stringify({ type: "pointer", event: { kind: "move", x: null, y: null } }));
    inbox.push(JSON.stringify({ type: "state", value: { kind: "leave", x: -1, y: -1 } }));
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      send("wheel", e, { dy: Math.sign(e.deltaY) });
    },
    { passive: false },
  );

  // ---- keyboard -> console buttons
  // A key pressed and released between two frames still counts for one frame.
  let held = 0;
  let tapped = 0;
  window.addEventListener("keydown", (e) => {
    // Typing in a text field: keys are text, not buttons. Enter / Esc leave the field (Enter is a new line in the paste box).
    if (e.target instanceof HTMLTextAreaElement) {
      if (!e.isComposing && e.key === "Escape") {
        e.preventDefault();
        canvas.focus();
      }
      return;
    }
    if (e.target instanceof HTMLInputElement) {
      if (!e.isComposing && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        canvas.focus();
      }
      return;
    }
    if (e.key === "/" && inputs.get("search")?.style.display === "block") {
      e.preventDefault();
      inputs.get("search").focus();
      return;
    }
    const bit = KEYMAP[e.code];
    if (bit === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    held |= bit;
    tapped |= bit;
  });
  window.addEventListener("keyup", (e) => {
    const bit = KEYMAP[e.code];
    if (bit !== undefined) held &= ~bit;
  });
  window.addEventListener("blur", () => (held = 0));

  // ---- card images: decoded by the browser, uploaded as linear-filtered textures
  const art = new Map(); // cardId -> handle (-1 while loading or missing)
  let artVersion = 0;
  const scratch = document.createElement("canvas");
  scratch.width = ART_W;
  scratch.height = ART_H;
  const sctx = scratch.getContext("2d", { willReadFrequently: true });
  sctx.imageSmoothingQuality = "high";
  function loadArt(cardId) {
    const url = images[cardId];
    if (!url) return;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      sctx.clearRect(0, 0, ART_W, ART_H);
      sctx.drawImage(img, 0, 0, ART_W, ART_H);
      const rgba = sctx.getImageData(0, 0, ART_W, ART_H).data;
      const blob = new Uint8Array(8 + rgba.length);
      const dv = new DataView(blob.buffer);
      dv.setUint16(0, ART_W, true);
      dv.setUint16(2, ART_H, true);
      blob[4] = PSM_8888;
      blob[5] = IMG_FLAG_LINEAR;
      blob.set(rgba, 8);
      const handle = wasm.ops.uploadImgEntry ? wasm.ops.uploadImgEntry(blob) : wasm.ops.uploadTexture(blob.subarray(8), ART_W, ART_H, PSM_8888);
      art.set(cardId, handle);
      artVersion++;
    };
    img.src = url;
  }
  globalThis.__rsCardArt = {
    /** Texture handle for a card ("back" for the card back); -1 until it has loaded. */
    texture(cardId) {
      const known = art.get(cardId);
      if (known !== undefined) return known;
      art.set(cardId, -1);
      loadArt(cardId);
      return -1;
    },
    version: () => artVersion,
  };

  // ---- QR codes: the guest sends the modules ("1" = dark, row by row), drawn here as textures
  const QR_TEX = 512;
  const qrTextures = new Map(); // bits -> handle
  const drawQr = (c2d, bits, size, x, y, side) => {
    const quiet = 2;
    const cell = side / (size + quiet * 2);
    c2d.fillStyle = "#ffffff";
    c2d.fillRect(x, y, side, side);
    c2d.fillStyle = "#000000";
    for (let r = 0; r < size; r++) {
      for (let col = 0; col < size; col++) {
        if (bits.charCodeAt(r * size + col) !== 49) continue;
        // Whole pixels, so neighbouring modules leave no seams.
        const x0 = Math.round(x + (col + quiet) * cell);
        const y0 = Math.round(y + (r + quiet) * cell);
        c2d.fillRect(x0, y0, Math.round(x + (col + quiet + 1) * cell) - x0, Math.round(y + (r + quiet + 1) * cell) - y0);
      }
    }
  };
  globalThis.__rsQr = {
    texture(bits, size) {
      const known = qrTextures.get(bits);
      if (known !== undefined) return known;
      const qrCanvas = document.createElement("canvas");
      qrCanvas.width = QR_TEX;
      qrCanvas.height = QR_TEX;
      const c2d = qrCanvas.getContext("2d", { willReadFrequently: true });
      drawQr(c2d, bits, size, 0, 0, QR_TEX);
      const rgba = c2d.getImageData(0, 0, QR_TEX, QR_TEX).data;
      const blob = new Uint8Array(8 + rgba.length);
      const dv = new DataView(blob.buffer);
      dv.setUint16(0, QR_TEX, true);
      dv.setUint16(2, QR_TEX, true);
      blob[4] = PSM_8888;
      blob[5] = IMG_FLAG_LINEAR; // drawn smaller than this: smoothing keeps every module the same width
      blob.set(rgba, 8);
      const handle = wasm.ops.uploadImgEntry ? wasm.ops.uploadImgEntry(blob) : wasm.ops.uploadTexture(blob.subarray(8), QR_TEX, QR_TEX, PSM_8888);
      qrTextures.set(bits, handle);
      return handle;
    },
  };

  /** The PNG 「QR画像を保存」 saves: the title, the deck name, its size, the code and the URL. */
  function qrImage(qr) {
    const W = 600;
    const H = 690;
    const out = document.createElement("canvas");
    out.width = W * 2;
    out.height = H * 2;
    const c2d = out.getContext("2d");
    c2d.scale(2, 2);
    const bg = c2d.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#0b1426");
    bg.addColorStop(1, "#04070d");
    c2d.fillStyle = bg;
    c2d.fillRect(0, 0, W, H);
    const font = '"Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';
    c2d.textAlign = "center";
    c2d.textBaseline = "middle";
    c2d.fillStyle = "#7dd3fc";
    c2d.font = `700 18px ${font}`;
    c2d.fillText(qr.caption, W / 2, 48);
    // The deck name on one line: smaller type for a long name.
    let px = 24;
    c2d.font = `700 ${px}px ${font}`;
    while (px > 12 && c2d.measureText(qr.name).width > W - 48) c2d.font = `700 ${--px}px ${font}`;
    c2d.fillStyle = "#f1f5f9";
    c2d.fillText(qr.name, W / 2, 88);
    c2d.fillStyle = "#94a3b8";
    c2d.font = `400 17px ${font}`;
    c2d.fillText(qr.sub, W / 2, 122);
    const side = 420;
    const qx = (W - side) / 2;
    c2d.fillStyle = "#ffffff";
    c2d.beginPath();
    c2d.roundRect?.(qx - 10, 150, side + 20, side + 20, 14);
    c2d.fill();
    drawQr(c2d, qr.bits, qr.size, qx, 160, side);
    c2d.fillStyle = "#94a3b8";
    c2d.font = `400 15px ${font}`;
    // A long URL (no server) does not fit: its start is enough to tell where it goes.
    let url = qr.url;
    if (c2d.measureText(url).width > W - 40) {
      while (url.length > 20 && c2d.measureText(`${url}…`).width > W - 40) url = url.slice(0, -1);
      url += "…";
    }
    c2d.fillText(url, W / 2, 620);
    return out;
  }

  // ---- buttons pressed here inside the click (clipboard, share sheet, download)
  let actions = [];
  let actionDown = null;
  const qrFiles = new Map(); // action key -> { blob, file }
  function setActions(next) {
    actions = next;
    for (const a of actions) {
      if (!a.qr) continue;
      const key = JSON.stringify(a.qr);
      if (qrFiles.has(key)) continue;
      qrFiles.set(key, null);
      // Made ahead: a phone's share sheet only opens inside the click itself.
      qrImage(a.qr).toBlob((blob) => {
        if (!blob) return;
        const name = a.qr.file.replace(/[\\/:*?"<>|]/g, "_");
        qrFiles.set(key, { blob, file: typeof File === "function" ? new File([blob], name, { type: "image/png" }) : null, name });
      }, "image/png");
    }
  }
  const tell = (id, result) => inbox.push(JSON.stringify({ type: "state", value: { kind: "hostAction", id, result } }));
  function copyText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text));
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    canvas.focus();
    return ok;
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  function pressAction(e) {
    const up = toLogical(e);
    const down = actionDown;
    actionDown = null;
    const hit = (p) => actions.find((a) => p.x >= a.rect.x && p.x < a.rect.x + a.rect.w && p.y >= a.rect.y && p.y < a.rect.y + a.rect.h);
    const action = down && hit(up);
    if (!action || hit(down) !== action) return;
    if (action.copy !== undefined) {
      copyText(action.copy).then((ok) => tell(action.id, ok ? "copied" : "failed"));
      return;
    }
    if (action.qr) {
      const made = qrFiles.get(JSON.stringify(action.qr));
      if (!made) return tell(action.id, "failed");
      // A phone opens its share sheet (save to photos, send to a chat); a computer downloads the PNG.
      const phone = window.matchMedia?.("(pointer: coarse)").matches;
      if (phone && made.file && navigator.canShare?.({ files: [made.file] })) {
        navigator.share({ files: [made.file], title: action.qr.name }).then(
          () => tell(action.id, "shared"),
          (err) => tell(action.id, err && err.name === "AbortError" ? "cancelled" : "failed"),
        );
        return;
      }
      download(made.blob, made.name);
      tell(action.id, "saved");
    }
  }

  // ---- guest
  globalThis.__rsEngine = engine;
  globalThis.ui = wasm.ops;
  globalThis.frame = undefined;
  globalThis.__simHz = 60;
  globalThis.__pocketApp = "rangers-strike-web";
  globalThis.__pak = pak;
  new Function(`${source}\n//# sourceURL=app/main.js`)();
  if (typeof globalThis.frame !== "function") throw new Error("app bundle installed no frame()");
  const frame = globalThis.frame;

  // ---- resize
  let pendingResize = false;
  const applyResize = () => {
    pendingResize = false;
    const next = viewportFor(window.innerWidth, window.innerHeight);
    if (next.w !== view.w || next.h !== view.h) {
      view = next;
      wasm.resizeViewport(view.w, view.h);
      globalThis.__pocketResizeViewport?.(view.w, view.h);
    }
    sizeCanvas();
    lastHash = -1n;
  };
  window.addEventListener("resize", () => (pendingResize = true));

  // ---- loop: fixed 60 Hz steps, rasterize only when the draw list changed
  let lastHash = -1n;
  let acc = 0;
  let last = performance.now();
  const step = () => {
    const buttons = held | tapped;
    tapped = 0;
    frame(buttons, 0x8080);
    wasm.tick();
  };
  const blit = () => {
    const hash = wasm.drawHash ? wasm.drawHash() : -2n;
    if (hash === lastHash && hash !== -2n) return;
    lastHash = hash;
    image.data.set(wasm.renderScaledIncremental(DENSITY));
    ctx.putImageData(image, 0, 0);
  };
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (pendingResize) applyResize();
    let dt = Math.min(250, now - last);
    last = now;
    acc += dt;
    let steps = 0;
    while (acc >= 1000 / 60 && steps < 4) {
      try {
        step();
      } catch (e) {
        console.error("frame error", e);
      }
      acc -= 1000 / 60;
      steps++;
    }
    if (steps > 0) blit();
  };
  step();
  blit();
  boot.style.display = "none";
  canvas.focus();
  requestAnimationFrame(loop);
}

start().catch(fail);
