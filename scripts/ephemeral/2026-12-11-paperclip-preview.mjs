// 2026-12-11 — preview the chat page's paperclip icon (ADR-0013 attach button) as a PNG, since
// no SVG renderer is installed here. Draws the same path as PaperclipIcon in
// src/client/App.tsx: vertical lines and circular arcs, sampled into thick dots, written as a
// PNG with node's zlib.
// Usage: node scripts/ephemeral/2026-12-11-paperclip-preview.mjs <out.png>
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// The icon's path in a 24x24 box: [x, y] points of vertical legs, and arcs {cx, cy, r, from, to}
// (angles in degrees, SVG orientation: 0 = right, 90 = down, 180 = left, 270 = up).
const segments = [
  { line: [[10.5, 16], [10.5, 7]] },
  { arc: { cx: 12.5, cy: 7, r: 2, from: 180, to: 360 } },
  { line: [[14.5, 7], [14.5, 17]] },
  { arc: { cx: 11, cy: 17, r: 3.5, from: 0, to: 180 } },
  { line: [[7.5, 17], [7.5, 5.5]] },
  { arc: { cx: 12, cy: 5.5, r: 4.5, from: 180, to: 360 } },
  { line: [[16.5, 5.5], [16.5, 13]] },
];
const SCALE = 8;
const SIZE = 24 * SCALE;
const STROKE = 1.8;
const px = new Uint8Array(SIZE * SIZE).fill(255);

function dot(x, y) {
  const r = (STROKE / 2) * SCALE;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const X = Math.round(x * SCALE + dx);
      const Y = Math.round(y * SCALE + dy);
      if (X >= 0 && Y >= 0 && X < SIZE && Y < SIZE) px[Y * SIZE + X] = 40;
    }
  }
}
for (const s of segments) {
  if (s.line) {
    const [[x1, y1], [x2, y2]] = s.line;
    for (let t = 0; t <= 1; t += 0.002) dot(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
  } else {
    const { cx, cy, r, from, to } = s.arc;
    for (let a = from; a <= to; a += 0.5) {
      const rad = (a * Math.PI) / 180;
      dot(cx + r * Math.cos(rad), cy + r * Math.sin(rad));
    }
  }
}

// Minimal grayscale PNG.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 0; // grayscale
const raw = Buffer.alloc(SIZE * (SIZE + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE + 1)] = 0;
  raw.set(px.subarray(y * SIZE, (y + 1) * SIZE), y * (SIZE + 1) + 1);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(process.argv[2] ?? "paperclip.png", png);
console.log(`wrote ${process.argv[2] ?? "paperclip.png"} (${SIZE}x${SIZE})`);

// Used 2026-12-11: drew the path in a 192x192 PNG (in the session scratchpad) and checked it
// shows a complete upright paperclip; the same path went into PaperclipIcon in App.tsx.
