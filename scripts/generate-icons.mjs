// public/icons/icon.svg と同じ絵柄の PNG アイコンを、外部ライブラリなしで描いて書き出す。
// 使い方: node scripts/generate-icons.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [0x0e, 0x0d, 0x0b];
const AMBER = [0xd6, 0xff, 0x3d]; // ボルト（蛍光イエロー）

function insideRoundRect(x, y, rx, ry, w, h, r) {
  if (x < rx || y < ry || x > rx + w || y > ry + h) return false;
  const cx = Math.min(Math.max(x, rx + r), rx + w - r);
  const cy = Math.min(Math.max(y, ry + r), ry + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insideTriangle(x, y) {
  // (220,186) (330,256) (220,326)
  if (x < 220) return false;
  const t = (x - 220) / 110;
  return y >= 186 + 70 * t && y <= 326 - 70 * t;
}

/** 512 座標系で 1 点の色を返す。full=false なら角丸の外は透明 */
function sample(x, y, full) {
  if (!full && !insideRoundRect(x, y, 0, 0, 512, 512, 112)) return null;
  if (insideTriangle(x, y)) return BG;
  if ((x - 256) ** 2 + (y - 256) ** 2 <= 160 * 160) return AMBER;
  return BG;
}

function render(size, full) {
  const ss = 4; // スーパーサンプリングで縁をなめらかにする
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    row[0] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) / size) * 512;
          const y = ((py + (sy + 0.5) / ss) / size) * 512;
          const c = sample(x, y, full);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = ss * ss;
      const alpha = a / n;
      const k = a > 0 ? 255 / a : 0;
      row[1 + px * 4] = Math.round(r * k);
      row[2 + px * 4] = Math.round(g * k);
      row[3 + px * 4] = Math.round(b * k);
      row[4 + px * 4] = Math.round(alpha);
    }
    rows.push(row);
  }
  return encodePng(size, size, Buffer.concat(rows));
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = new URL("../public/icons/", import.meta.url);
writeFileSync(new URL("icon-192.png", out), render(192, false));
writeFileSync(new URL("icon-512.png", out), render(512, true)); // maskable 兼用なので全面塗り
writeFileSync(new URL("apple-touch-icon.png", out), render(180, true)); // iOS が角を丸める
console.log("icons written");
