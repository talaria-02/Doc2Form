#!/usr/bin/env node
/**
 * pdf.js 보조 리소스(CJK cMap, 표준 폰트, wasm 디코더, ICC 프로파일)를 dist/pdfjs/ 로 복사한다.
 * 확장 내부 URL(chrome-extension://…/pdfjs/…)로만 로드되므로 외부 네트워크를 쓰지 않는다 (INV-1).
 */
import { cpSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const dest = join(root, "dist", "pdfjs");

for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  const from = join(src, dir);
  if (!existsSync(from)) {
    process.stderr.write(`pdfjs-dist/${dir} 가 없습니다 — npm install 을 확인하세요\n`);
    process.exit(1);
  }
  cpSync(from, join(dest, dir), { recursive: true });
}
process.stdout.write(`pdf.js 리소스 복사 완료: ${dest}\n`);
