import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function crc32(buf) {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function png(size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint(x, y, size);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function iconPaint(x, y, size) {
  const nx = (x + 0.5) / size;
  const ny = (y + 0.5) / size;
  const cx = 0.5;
  const cy = 0.5;
  const dx = nx - cx;
  const dy = ny - cy;
  const r = Math.hypot(dx, dy);
  const bg = [0, 122, 255, 255];
  if (r > 0.46) return [0, 0, 0, 0];
  const ring = Math.abs(r - 0.28);
  if (ring < 0.035) return [255, 255, 255, 255];
  const ray = Math.abs(Math.atan2(dy, dx) % (Math.PI / 4));
  if (r > 0.34 && r < 0.42 && (ray < 0.12 || ray > Math.PI / 4 - 0.12)) {
    return [255, 255, 255, 255];
  }
  if (r < 0.12) return [255, 255, 255, 255];
  return [lerp(10, bg[0], 1), bg[1], bg[2], 255];
}

const dir = resolve("public/icons");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "apple-touch-icon.png"), png(180, iconPaint));
writeFileSync(resolve(dir, "icon-192.png"), png(192, iconPaint));
writeFileSync(resolve(dir, "icon-512.png"), png(512, iconPaint));
console.log("wrote icons");
