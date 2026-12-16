#!/usr/bin/env node
/**
 * Chrome Web Store 업로드용 ZIP 패키저 (외부 의존성 0개 — 기존 fflate 사용).
 * dist/ 의 검증된 산출물만 release/local-pdf-form-autofill-v<version>.zip 으로 묶는다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const releaseDir = join(root, "release");

if (!existsSync(join(dist, "manifest.json"))) {
  console.error("❌ dist/manifest.json 이 없습니다. 먼저 npm run build 를 실행하세요.");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const version = String(manifest.version || "0.1.0").replace(/[^0-9A-Za-z._-]/g, "");

function collectFiles(dir, out = {}) {
  for (const name of readdirSync(dir)) {
    if (name === ".DS_Store" || name === "Thumbs.db") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      collectFiles(full, out);
    } else {
      const zipPath = relative(dist, full).replace(/\\/g, "/");
      out[zipPath] = new Uint8Array(readFileSync(full));
    }
  }
  return out;
}

const entries = collectFiles(dist);
const names = Object.keys(entries);
for (const required of ["manifest.json", "content.js", "service_worker.js", "_locales/en/messages.json", "_locales/ko/messages.json"]) {
  if (!entries[required]) {
    console.error(`❌ 필수 파일 누락: ${required}`);
    process.exit(1);
  }
}

mkdirSync(releaseDir, { recursive: true });
const outFile = join(releaseDir, `doc2form-v${version}.zip`);
const zipped = zipSync(entries, { level: 6 });
writeFileSync(outFile, zipped);

const mb = (zipped.byteLength / (1024 * 1024)).toFixed(2);
console.log(`✅ CWS 업로드 패키지 생성 완료: ${outFile} (${names.length}개 파일, ${mb} MB)`);
