#!/usr/bin/env node
/**
 * 단색 확장 아이콘(16/48/128 PNG) 생성기 — 외부 의존성 없이 zlib 로 PNG 를 직접 인코딩한다.
 * 파란 둥근 사각형 위에 흰색 "문서 + 화살표" 형태를 픽셀로 그린다.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function pixel(size, x, y) {
  const u = (x + 0.5) / size;
  const v = (y + 0.5) / size;
  const r = 0.18; // 모서리 반경
  const cx = Math.min(Math.max(u, r), 1 - r);
  const cy = Math.min(Math.max(v, r), 1 - r);
  if (Math.hypot(u - cx, v - cy) > r) return [0, 0, 0, 0];
  const inDoc = u > 0.22 && u < 0.62 && v > 0.18 && v < 0.82;
  const docLine = inDoc && u > 0.29 && u < 0.55 && [0.34, 0.46, 0.58, 0.7].some((ly) => Math.abs(v - ly) < 0.03);
  const arrowShaft = v > 0.47 && v < 0.55 && u > 0.6 && u < 0.78;
  const arrowHead = u >= 0.74 && u < 0.86 && Math.abs(v - 0.51) < (0.86 - u) * 1.1;
  if (docLine) return [37, 99, 235, 255];
  if (inDoc || arrowShaft || arrowHead) return [255, 255, 255, 255];
  return [37, 99, 235, 255];
}

function png(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const offset = y * stride + 1 + x * 4;
      pixel(size, x, y).forEach((c, i) => {
        raw[offset + i] = c;
      });
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(6, 9); // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  writeFileSync(join(outDir, `icon${size}.png`), png(size));
}
process.stdout.write(`아이콘 생성 완료: ${outDir}\n`);
