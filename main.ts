// news-image-20261126 — "The World in One Day"
// A newspaper front page summing up the world news of Thursday
// 26 November 2026, drawn entirely in code: own PNG encoder, own
// raster canvas, own vector stroke font. No assets, no network.
// Deterministic: two runs write byte-identical entry.png.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- PNG output
const TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(body), 0);
  return Buffer.concat([head, body, tail]);
}

function writePNG(w: number, h: number, rgb: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 2; // truecolour RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0; // no filter
    rgb.copy(raw, row + 1, y * w * 3, (y + 1) * w * 3);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------- drawing board
// Coordinates are in final pixels; the board renders at 2x and downsamples.
const SS = 2;
type RGB = [number, number, number];

class Board {
  w: number;
  h: number;
  buf: Uint8ClampedArray;
  constructor(w: number, h: number) {
    this.w = w * SS;
    this.h = h * SS;
    this.buf = new Uint8ClampedArray(this.w * this.h * 3);
  }
  dot(x: number, y: number, c: RGB) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
  }
  paint(c: RGB) {
    for (let i = 0; i < this.buf.length; i += 3) {
      this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
    }
  }
  box(x: number, y: number, w: number, h: number, c: RGB) {
    const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
    const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
    for (let yy = y0; yy < y1; yy++)
      for (let xx = x0; xx < x1; xx++) this.dot(xx, yy, c);
  }
  // thick segment with round ends, in final-pixel coordinates
  seg(x1: number, y1: number, x2: number, y2: number, wd: number, c: RGB) {
    const ax = x1 * SS, ay = y1 * SS, bx = x2 * SS, by = y2 * SS;
    const r = (wd * SS) / 2;
    const x0 = Math.floor(Math.min(ax, bx) - r - 1), x1b = Math.ceil(Math.max(ax, bx) + r + 1);
    const y0 = Math.floor(Math.min(ay, by) - r - 1), y1b = Math.ceil(Math.max(ay, by) + r + 1);
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy || 1;
    for (let yy = y0; yy <= y1b; yy++) {
      for (let xx = x0; xx <= x1b; xx++) {
        let t = ((xx - ax) * dx + (yy - ay) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = ax + t * dx, py = ay + t * dy;
        const ddx = xx - px, ddy = yy - py;
        if (ddx * ddx + ddy * ddy <= r * r) this.dot(xx, yy, c);
      }
    }
  }
  path(pts: number[][], wd: number, c: RGB) {
    for (let i = 0; i + 1 < pts.length; i++)
      this.seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wd, c);
    if (pts.length === 1) this.seg(pts[0][0], pts[0][1], pts[0][0], pts[0][1], wd, c);
  }
  // filled polygon, final-pixel coordinates
  poly(pts: number[][], c: RGB) {
    const P = pts.map((p) => [p[0] * SS, p[1] * SS]);
    let mn = Infinity, mx = -Infinity;
    for (const p of P) { mn = Math.min(mn, p[1]); mx = Math.max(mx, p[1]); }
    const y0 = Math.max(0, Math.floor(mn)), y1 = Math.min(this.h - 1, Math.ceil(mx));
    for (let yy = y0; yy <= y1; yy++) {
      const xs: number[] = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        if ((a[1] <= yy && b[1] > yy) || (b[1] <= yy && a[1] > yy))
          xs.push(a[0] + ((yy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xa = Math.max(0, Math.round(xs[i])), xb = Math.min(this.w - 1, Math.round(xs[i + 1]));
        for (let xx = xa; xx <= xb; xx++) this.dot(xx, yy, c);
      }
    }
  }
  disc(cx: number, cy: number, r: number, c: RGB) {
    this.oval(cx, cy, r, r, c);
  }
  oval(cx: number, cy: number, rx: number, ry: number, c: RGB) {
    const CX = cx * SS, CY = cy * SS, RX = rx * SS, RY = ry * SS;
    const x0 = Math.floor(CX - RX), x1 = Math.ceil(CX + RX);
    const y0 = Math.floor(CY - RY), y1 = Math.ceil(CY + RY);
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = x0; xx <= x1; xx++) {
        const nx = (xx - CX) / RX, ny = (yy - CY) / RY;
        if (nx * nx + ny * ny <= 1) this.dot(xx, yy, c);
      }
  }
  // average each 2x2 block back to final resolution
  pixels(): { width: number; height: number; rgb: Buffer } {
    const W = this.w / SS, H = this.h / SS;
    const out = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0, g = 0, b = 0;
        for (let dy = 0; dy < SS; dy++)
          for (let dx = 0; dx < SS; dx++) {
            const i = ((y * SS + dy) * this.w + (x * SS + dx)) * 3;
            r += this.buf[i]; g += this.buf[i + 1]; b += this.buf[i + 2];
          }
        const o = (y * W + x) * 3, n = SS * SS;
        out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
      }
    }
    return { width: W, height: H, rgb: out };
  }
}

// ------------------------------------------------------------- stroke font
// Each glyph lives on a 10 x 14 grid (y down, 0 = cap top, 14 = baseline).
// s: stroke polylines. d: filled dots [x, y, radius]. w: advance width.
type Glyph = { w: number; s?: number[][][]; d?: number[][] };
const FONT: Record<string, Glyph> = {
  A: { w: 11, s: [[[0, 14], [5, 0], [10, 14]], [[2.6, 9], [7.4, 9]]] },
  B: { w: 11, s: [[[0, 0], [0, 14]], [[0, 0], [6, 0], [8.6, 2], [8.6, 5], [6, 7], [0, 7]], [[6, 7], [8.8, 9], [8.8, 12], [6, 14], [0, 14]]] },
  C: { w: 11, s: [[[9.5, 3], [7, 0.8], [3.5, 0.8], [1.2, 3], [1.2, 11], [3.5, 13.2], [7, 13.2], [9.5, 11]]] },
  D: { w: 11, s: [[[0, 0], [0, 14]], [[0, 0], [5.5, 0], [8.6, 3.6], [8.6, 10.4], [5.5, 14], [0, 14]]] },
  E: { w: 10, s: [[[9.5, 0], [0, 0], [0, 14], [9.5, 14]], [[0, 7], [7, 7]]] },
  F: { w: 10, s: [[[9.5, 0], [0, 0], [0, 14]], [[0, 7], [7, 7]]] },
  G: { w: 11, s: [[[9.5, 3], [7, 0.8], [3.5, 0.8], [1.2, 3], [1.2, 11], [3.5, 13.2], [7, 13.2], [9.8, 10.6], [9.8, 7.6], [5.8, 7.6]]] },
  H: { w: 11, s: [[[0, 0], [0, 14]], [[10, 0], [10, 14]], [[0, 7], [10, 7]]] },
  I: { w: 6, s: [[[3, 0], [3, 14]], [[0.5, 0], [5.5, 0]], [[0.5, 14], [5.5, 14]]] },
  J: { w: 10, s: [[[9.5, 0], [9.5, 10], [7.5, 13], [3.5, 13.4], [1.2, 11]], [[6.5, 0], [9.5, 0]]] },
  K: { w: 11, s: [[[0, 0], [0, 14]], [[9.6, 0], [1.6, 7.6]], [[3, 6.2], [9.8, 14]]] },
  L: { w: 10, s: [[[0, 0], [0, 14], [9.5, 14]]] },
  M: { w: 12, s: [[[0, 14], [0, 0], [6, 8.5], [12, 0], [12, 14]]] },
  N: { w: 11, s: [[[0, 14], [0, 0], [11, 14], [11, 0]]] },
  O: { w: 11, s: [[[5, 0], [8.4, 1.4], [10, 4.5], [10, 9.5], [8.4, 12.6], [5, 14], [1.6, 12.6], [0, 9.5], [0, 4.5], [1.6, 1.4], [5, 0]]] },
  P: { w: 11, s: [[[0, 14], [0, 0]], [[0, 0], [6.4, 0], [9, 2.4], [9, 5.2], [6.4, 7.6], [0, 7.6]]] },
  Q: { w: 11, s: [[[5, 0], [8.4, 1.4], [10, 4.5], [10, 9.5], [8.4, 12.6], [5, 14], [1.6, 12.6], [0, 9.5], [0, 4.5], [1.6, 1.4], [5, 0]], [[6.8, 9.5], [10.4, 14]]] },
  R: { w: 11, s: [[[0, 14], [0, 0]], [[0, 0], [6.4, 0], [9, 2.4], [9, 5.2], [6.4, 7.6], [0, 7.6]], [[5.4, 7.6], [9.8, 14]]] },
  S: { w: 10, s: [[[9.2, 2.8], [7, 0.8], [3.8, 0.8], [1.6, 2.8], [2.1, 5.4], [4.6, 7.1], [8, 8.9], [9.1, 11.4], [7.2, 13.4], [3.6, 13.6], [0.9, 11.6]]] },
  T: { w: 11, s: [[[0, 0], [10, 0]], [[5, 0], [5, 14]]] },
  U: { w: 11, s: [[[0, 0], [0, 10], [2.2, 13], [5, 14], [7.8, 13], [10, 10], [10, 0]]] },
  V: { w: 11, s: [[[0, 0], [5, 14], [10, 0]]] },
  W: { w: 13, s: [[[0, 0], [2.5, 14], [6.5, 5.5], [10.5, 14], [13, 0]]] },
  X: { w: 11, s: [[[0, 0], [10, 14]], [[10, 0], [0, 14]]] },
  Y: { w: 11, s: [[[0, 0], [5, 6.8]], [[10, 0], [5, 6.8]], [[5, 6.8], [5, 14]]] },
  Z: { w: 11, s: [[[0, 0], [10, 0], [0, 14], [10, 14]]] },
  "0": { w: 10, s: [[[5, 0], [7.8, 1.4], [9.2, 4.4], [9.2, 9.6], [7.8, 12.6], [5, 14], [2.2, 12.6], [0.8, 9.6], [0.8, 4.4], [2.2, 1.4], [5, 0]]] },
  "1": { w: 9, s: [[[2.8, 3.2], [6.4, 0], [6.4, 14]], [[2.4, 14], [9.6, 14]]] },
  "2": { w: 10, s: [[[1.2, 3.2], [3.6, 0.8], [6.8, 0.8], [9, 3.2], [9, 6], [0.7, 14], [9.8, 14]]] },
  "3": { w: 10, s: [[[1.2, 2.2], [3.8, 0.7], [6.8, 0.8], [8.7, 3.2], [7, 6], [3.8, 6.7]], [[3.8, 6.7], [7.2, 7], [9, 9.3], [7.7, 12.8], [4.2, 13.9], [1.2, 11.8]]] },
  "4": { w: 11, s: [[[6.6, 14], [6.6, 0], [0.4, 9.8], [10.2, 9.8]]] },
  "5": { w: 10, s: [[[9.4, 0], [1.7, 0], [1.4, 6.2], [4.6, 5.5], [7.9, 6.7], [9.2, 9.3], [8, 12.8], [4.2, 14], [1.2, 11.8]]] },
  "6": { w: 10, s: [[[9, 2.2], [5.6, 0.7], [2.6, 2.6], [1.2, 7], [1.2, 10.8], [3.8, 13.5], [7.3, 13.1], [9, 10.2], [7.5, 7.2], [4, 6.8], [1.6, 8.8]]] },
  "7": { w: 10, s: [[[0.7, 0], [9.9, 0], [4.2, 14]]] },
  "8": { w: 10, s: [[[3.7, 7], [1.8, 4.7], [3, 1.4], [6.6, 1.4], [8.2, 4.7], [6.3, 7], [8.5, 9.7], [7.5, 13], [2.6, 13], [1.2, 9.7], [3.7, 7]]] },
  "9": { w: 10, s: [[[1.2, 11.8], [4.7, 13.3], [7.9, 11.4], [9, 7], [9, 3.2], [6.4, 0.5], [3, 0.9], [1.2, 4], [2.6, 6.7], [6.4, 7.2], [8.9, 4.9]]] },
  ".": { w: 5, d: [[2.5, 13, 0.95]] },
  ",": { w: 5, d: [[2.7, 12.6, 0.9]], s: [[[3.4, 13.2], [2.4, 16]]] },
  "'": { w: 5, s: [[[3.2, 0], [1.9, 3.8]]] },
  ":": { w: 5, d: [[2.5, 4, 0.95], [2.5, 11, 0.95]] },
  ";": { w: 5, d: [[2.5, 4, 0.95], [2.7, 10.6, 0.9]], s: [[[3.4, 11.6], [2.4, 14.2]]] },
  "-": { w: 9, s: [[[1, 7], [8, 7]]] },
  "·": { w: 5, d: [[2.5, 7, 0.95]] },
  "$": { w: 11, s: [[[9.2, 2.8], [7, 0.8], [3.8, 0.8], [1.6, 2.8], [2.1, 5.4], [4.6, 7.1], [8, 8.9], [9.1, 11.4], [7.2, 13.4], [3.6, 13.6], [0.9, 11.6]], [[5, -0.6], [5, 14.6]]] },
  "%": { w: 12, s: [[[10.4, 0.7], [1.6, 13.3]]], d: [[3.1, 3.3, 1.85], [9.4, 10.7, 1.85]] },
  "+": { w: 10, s: [[[5, 2.6], [5, 11.4]], [[0.4, 7], [9.6, 7]]] },
  "/": { w: 9, s: [[[0.8, 14], [8.4, 0]]] },
  "(": { w: 6, s: [[[6, 0.9], [3.8, 3.8], [2.8, 7], [3.8, 10.2], [6, 13.1]]] },
  ")": { w: 6, s: [[[-0.8, 0.9], [1.4, 3.8], [2.4, 7], [1.4, 10.2], [-0.8, 13.1]]] },
  "!": { w: 5, s: [[[2.5, 0], [2.5, 9.2]]], d: [[2.5, 13, 0.95]] },
  "?": { w: 10, s: [[[1.1, 3], [3.5, 0.9], [6.6, 1.1], [8.5, 3.5], [7.3, 6.5], [4.9, 8.2], [4.9, 10.6]]], d: [[4.9, 13.2, 0.95]] },
  " ": { w: 6 },
};

// size = glyph-box height in final pixels; y = cap-top position.
function measure(text: string, size: number, ls = 0): number {
  const k = size / 14;
  let w = 0;
  for (const ch of text) w += (FONT[ch] || FONT[" "]).w * k + ls;
  return w - (text.length ? ls : 0);
}

function drawText(b: Board, text: string, x: number, y: number, size: number, c: RGB, weight = 1.35, ls = 0, align: "left" | "center" | "right" = "left") {
  const k = size / 14;
  const total = measure(text, size, ls);
  let cx = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
  const lw = Math.max(0.7, weight * k);
  for (const ch of text) {
    const g = FONT[ch] || FONT[" "];
    if (g.s) for (const st of g.s) b.path(st.map((p) => [cx + p[0] * k, y + p[1] * k]), lw, c);
    if (g.d) for (const d of g.d) b.disc(cx + d[0] * k, y + d[1] * k, Math.max(d[2] * k, lw * 0.62), c);
    cx += g.w * k + ls;
  }
  return total;
}

// greedy word wrap to maxWidth
function wrap(text: string, size: number, maxWidth: number, ls = 0): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (measure(trial, size, ls) <= maxWidth || !cur) cur = trial;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ------------------------------------------------------------------ the page
const PAPER: RGB = [246, 241, 229];
const INK: RGB = [25, 21, 16];
const RED: RGB = [176, 35, 24];
const BLUE: RGB = [29, 78, 121];
const GOLD: RGB = [154, 116, 20];
const GRAY: RGB = [92, 84, 72];
const WHITE: RGB = [250, 248, 242];
const BODY: RGB = [46, 41, 34];

function rule(b: Board, x: number, y: number, w: number, h: number, c: RGB = INK) {
  b.box(x, y, w, h, c);
}

// The lead scene: a container port at dawn. A ship stacked with
// containers stamped with tariff rates, gantry cranes behind it,
// the sea in front, and three rate badges above the quay.
function drawScene(b: Board) {
  const x0 = 36, y0 = 480, w = 952, h = 148, y1 = y0 + h;
  // sky, haze, sea
  b.box(x0, y0, w, 58, [196, 214, 224]);
  b.box(x0, y0 + 58, w, 26, [224, 232, 233]);
  b.box(x0, y0 + 84, w, h - 84, [52, 110, 138]);
  b.seg(x0, y0 + 84, x0 + w, y0 + 84, 1.6, [232, 240, 241]);
  // low sun
  b.disc(x0 + 866, y0 + 28, 16, [243, 214, 140]);
  b.disc(x0 + 866, y0 + 28, 20, [246, 228, 172]);
  b.disc(x0 + 866, y0 + 28, 16, [243, 214, 140]);
  // clouds
  for (const [cx, cy, r] of [[120, 506, 14], [150, 502, 18], [186, 508, 13], [640, 498, 12], [668, 494, 15]] as const)
    b.disc(x0 + cx, cy, r, [238, 242, 243]);
  // distant cranes on the quay
  const crane = (gx: number) => {
    b.box(gx, y0 + 18, 5, 66, [58, 64, 70]);
    b.box(gx + 62, y0 + 18, 5, 66, [58, 64, 70]);
    b.box(gx, y0 + 18, 67, 5, [58, 64, 70]);
    b.seg(gx + 2, y0 + 23, gx + 34, y0 + 66, 2.2, [58, 64, 70]);
    b.seg(gx + 64, y0 + 23, gx + 34, y0 + 66, 2.2, [58, 64, 70]);
  };
  crane(x0 + 690);
  crane(x0 + 780);
  // container ship: hull + stacked boxes
  const hullY = y0 + 96;
  b.poly([[x0 + 58, hullY], [x0 + 894, hullY], [x0 + 862, hullY + 30], [x0 + 96, hullY + 30]], [44, 46, 52]);
  b.box(x0 + 58, hullY + 30, 836, 4, [176, 35, 24]);
  const boxCols: RGB[] = [[176, 35, 24], [29, 78, 121], [154, 116, 20], [56, 120, 72], [120, 62, 96]];
  const rows = [0, 1, 2];
  for (const r of rows) {
    const bw = 62, bh = 24, gap = 4;
    const y = hullY - (r + 1) * (bh + 2) + 2;
    for (let i = 0; i < 12; i++) {
      const x = x0 + 72 + i * (bw + gap);
      b.box(x, y, bw, bh, boxCols[(i + r * 2) % boxCols.length]);
      b.box(x, y, bw, 2, [250, 248, 242]);
    }
  }
  // tariff stamps on three containers
  const stamp = (sx: number, sy: number, t: string) => {
    b.disc(sx, sy, 15, WHITE);
    b.disc(sx, sy, 15, INK);
    b.disc(sx, sy, 12.5, WHITE);
    drawText(b, t, sx, sy - 6.5, 13, RED, 1.7, 0.2, "center");
  };
  stamp(x0 + 170, hullY - 62, "20%");
  stamp(x0 + 430, hullY - 38, "15%");
  stamp(x0 + 700, hullY - 62, "35%");
  // bridge tower
  b.box(x0 + 812, hullY - 74, 46, 74, [232, 234, 235]);
  b.box(x0 + 818, hullY - 68, 34, 8, [29, 78, 121]);
  b.box(x0 + 818, hullY - 54, 34, 8, [29, 78, 121]);
  // waves
  for (const [wx, wy] of [[110, 606], [210, 616], [330, 606], [560, 612], [660, 604], [120, 620], [760, 616]] as const)
    b.seg(wx, wy, wx + 26, wy, 1.8, [120, 175, 200]);
  drawText(b, "PORT OF LOS ANGELES", x0 + 14, 584, 12, [214, 230, 238], 1.4, 1.6);
  // frame
  b.seg(x0, y0, x0 + w, y0, 2.4, INK);
  b.seg(x0, y1, x0 + w, y1, 2.4, INK);
  b.seg(x0, y0, x0, y1, 2.4, INK);
  b.seg(x0 + w, y0, x0 + w, y1, 2.4, INK);
}

function panel(b: Board, x: number, y: number, w: number, accent: RGB, kicker: string, heads: string[], body: string) {
  rule(b, x, y, w, 3.5, accent);
  drawText(b, kicker, x + 1, y + 9, 12.5, accent, 1.5, 0.8);
  heads.forEach((ln, i) => drawText(b, ln, x + 1, y + 28 + i * 27, 21.5, INK, 1.65, 0.2));
  const lines = wrap(body, 15, w - 4, 0.1);
  lines.forEach((ln, i) => drawText(b, ln, x + 1, y + 85 + i * 19, 15, BODY, 1.25, 0.1));
}

function drawPage(): Board {
  const b = new Board(1024, 1024);
  b.paint(PAPER);
  const CX = 512;
  // masthead
  rule(b, 36, 26, 952, 3);
  rule(b, 36, 33, 952, 1);
  drawText(b, "THE WORLD IN ONE DAY", CX, 42, 36, INK, 1.8, 5, "center");
  rule(b, 36, 90, 952, 4);
  rule(b, 36, 98, 952, 1);
  drawText(b, "THURSDAY", CX, 106, 100, INK, 2.1, 3, "center");
  rule(b, 56, 243, 140, 3, RED);
  rule(b, 828, 243, 140, 3, RED);
  drawText(b, "26 NOVEMBER 2026", CX, 216, 54, INK, 1.9, 2, "center");
  drawText(b, "FROM WIRE REPORTS · EVERY STORY DATED TODAY", CX, 280, 13, GRAY, 1.3, 1.2, "center");
  rule(b, 36, 294, 952, 2);
  // lead story
  drawText(b, "TRADE · WASHINGTON", 36, 304, 14, RED, 1.6, 0.8);
  drawText(b, "THE LEAD STORY", 988, 304, 14, INK, 1.5, 0.8, "right");
  drawText(b, "US PROPOSES TARIFFS ON 14", 36, 322, 38, INK, 1.95, 0.4);
  drawText(b, "PARTNERS, CHINA UP TO 20%", 36, 374, 38, INK, 1.95, 0.4);
  drawText(b, "DUTIES TARGET EXCESS FACTORY CAPACITY; ALLIES PUSH BACK", 36, 424, 21.5, RED, 1.6, 0.4);
  drawScene(b);
  const cap = wrap("WASHINGTON PROPOSED DUTIES OF 15% TO 35% ON GOODS FROM CHINA, THE EU, JAPAN AND 11 OTHERS, CITING EXCESS FACTORY CAPACITY. A PUBLIC HEARING IS SET FOR JANUARY 25.", 16, 952, 0.1);
  cap.forEach((ln, i) => drawText(b, ln, 36, 640 + i * 20, 16, BODY, 1.3, 0.1));
  rule(b, 36, 690, 952, 2);
  // panels
  panel(b, 36, 698, 464, RED, "CONFLICT · KUWAIT",
    ["DRONE STRIKE IN KUWAIT KILLS", "TWO ITALIAN TECHNICIANS"],
    "TEHRAN DENIES ANY ROLE AS GULF TENSIONS RISE AFTER THE ATTACK.");
  panel(b, 524, 698, 464, BLUE, "WAR · UKRAINE",
    ["RUSSIA HITS KYIV MALL;", "113 DRONES OVERNIGHT"],
    "TRUMP URGED PUTIN TO PULL BACK ALL MILITARY AGGRESSION IN EUROPE.");
  panel(b, 36, 824, 464, GOLD, "WEATHER · UNITED STATES",
    ["STORMS BLACK OUT 800,000", "ON THANKSGIVING"],
    "MACY'S PARADE POSTPONED FOR THE FIRST TIME IN ITS 100-YEAR HISTORY.");
  panel(b, 524, 824, 464, INK, "EUROPE · FRANKFURT",
    ["DE COS PICKED TO LEAD", "EUROPEAN CENTRAL BANK"],
    "SPAIN'S FORMER CENTRAL BANK CHIEF TAKES THE ECB'S TOP JOB.");
  // ticker
  b.box(36, 952, 952, 64, INK);
  drawText(b, "ALSO TODAY · HOUTHIS HIT SAUDI REFINERY · ISRAELI STRIKES KILL 9 IN GAZA", CX, 959, 14.5, WHITE, 1.35, 0.3, "center");
  drawText(b, "NETANYAHU JUDGES URGE DROPPING BRIBERY CHARGE · EBOLA IN DR CONGO PASSES 12,000", CX, 978, 14.5, WHITE, 1.35, 0.3, "center");
  drawText(b, "HIV PREVENTION JAB REACHES AFRICA · UK NET MIGRATION FALLS TO 77,000", CX, 997, 14.5, WHITE, 1.35, 0.3, "center");
  return b;
}

function main() {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "out";
  mkdirSync(outDir, { recursive: true });
  const img = drawPage().pixels();
  const png = writePNG(img.width, img.height, img.rgb);
  const file = join(outDir, "entry.png");
  writeFileSync(file, png);
  console.log(`wrote ${file}: ${img.width}x${img.height}, ${png.length} bytes`);
}

main();
