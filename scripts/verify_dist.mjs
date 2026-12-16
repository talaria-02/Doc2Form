#!/usr/bin/env node
/**
 * 빌드 산출물 검증 (Definition of Done / INV-1).
 *  1. dist/manifest.json 과 manifest 가 참조하는 파일(service worker, side panel, 아이콘), content.js 존재
 *  2. 로컬 번들 pdf.worker 존재 (외부 CDN 금지)
 *  3. manifest 에 host_permissions(상시 호스트 권한) 없음
 *  4. content.js 가 import/export 없는 classic script
 *  5. 외부 http(s) 리소스 로드 패턴(script src, import, fetch, Worker, importScripts, CSS url) 0건
 *  6. 그 밖의 URL 문자열은 비-네트워크 식별자 허용 목록에 있는 것만 허용(XML 네임스페이스 등)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const errors = [];
const notes = [];

const fail = (msg) => errors.push(msg);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// ---------------------------------------------------------------- 1~4 구조 검사
if (!existsSync(join(dist, "manifest.json"))) {
  console.error("❌ dist/manifest.json 이 없습니다. npm run build 를 먼저 실행하세요.");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const referenced = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.icons ?? {}),
  "content.js",
];
for (const file of referenced) {
  if (!file || !existsSync(join(dist, file))) fail(`manifest/빌드 참조 파일 없음: ${file}`);
}
if (manifest.manifest_version !== 3) fail("manifest_version 이 3 이 아닙니다");
if (manifest.host_permissions?.length) fail(`host_permissions 금지: ${manifest.host_permissions.join(", ")}`);
if (manifest.content_scripts?.length) fail("상시 content_scripts 금지 (온디맨드 주입 사용)");

const files = walk(dist);
const worker = files.find((f) => /pdf\.worker(\.min)?-[\w-]+\.mjs$/.test(f));
if (!worker) fail("로컬 pdf.worker 번들이 dist/ 에 없습니다");
else notes.push(`로컬 pdf.worker: ${relative(dist, worker)}`);

for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  if (!existsSync(join(dist, "pdfjs", dir))) fail(`로컬 pdf.js 리소스 없음: pdfjs/${dir}`);
}

const contentJs = readFileSync(join(dist, "content.js"), "utf8");
if (/^\s*(import|export)\s/m.test(contentJs)) fail("content.js 에 ES module import/export 가 있습니다 (classic script 필요)");

// ---------------------------------------------------------------- 5. 외부 리소스 로드 패턴
const TEXT_EXT = new Set([".js", ".mjs", ".html", ".css", ".json"]);
const URL_RE = String.raw`(?:https?|wss?):\/\/`;
const LOAD_PATTERNS = [
  ["<script src", new RegExp(String.raw`<script[^>]+src\s*=\s*["']?${URL_RE}`, "i")],
  ["<link href", new RegExp(String.raw`<link[^>]+href\s*=\s*["']?${URL_RE}`, "i")],
  ["import from", new RegExp(String.raw`\bfrom\s*["'\`]${URL_RE}`)],
  ["dynamic import()", new RegExp(String.raw`\bimport\s*\(\s*["'\`]${URL_RE}`)],
  ["importScripts()", new RegExp(String.raw`importScripts\s*\(\s*["'\`]${URL_RE}`)],
  ["fetch()", new RegExp(String.raw`\bfetch\s*\(\s*["'\`]${URL_RE}`)],
  ["new Worker()", new RegExp(String.raw`Worker\s*\(\s*["'\`]${URL_RE}`)],
  ["workerSrc", new RegExp(String.raw`workerSrc\s*=\s*["'\`]${URL_RE}`)],
  ["XMLHttpRequest.open", new RegExp(String.raw`\.open\s*\(\s*["'\`][A-Z]+["'\`]\s*,\s*["'\`]${URL_RE}`)],
  ["CSS url()/@import", new RegExp(String.raw`(?:url\(|@import\s+)["']?${URL_RE}`, "i")],
];

// ---------------------------------------------------------------- 6. 비-네트워크 URL 식별자 허용 목록
const ALLOWED_LITERALS = [
  /^http:\/\/www\.w3\.org\//, // XML/SVG/XHTML 네임스페이스
  /^http:\/\/www\.xfa\.org\/schema\//, // XFA 네임스페이스 (pdf.js worker)
  /^http:\/\/ns\.adobe\.com\//, // XMP/XDP 네임스페이스
  /^http:\/\/www\.apache\.org\/licenses\/LICENSE-2\.0$/, // 라이선스 주석
  /^http:\/\/example\.com$/, // pdf.js URL 파싱용 더미 base
  /^https:\/\/foo\.bar$/, // pdf.js URL 파싱용 더미 base
  /^https?:\/\/(\*\/\*)?$/, // 프로토콜 접두사 비교 / 선택 권한 매치 패턴
  /^http:\/\/\$$/, // pdf.js createValidAbsoluteUrl: PDF 링크의 "www." 에 프로토콜을 붙이는 문자열 연산 (`http://${e}`)
];
const LITERAL_RE = /https?:\/\/[A-Za-z0-9._~:/?#@!$&+,;=%*-]*/g;

const literalCounts = new Map();
for (const file of files.filter((f) => TEXT_EXT.has(extname(f)))) {
  const text = readFileSync(file, "utf8");
  const rel = relative(dist, file);
  for (const [name, re] of LOAD_PATTERNS) {
    if (re.test(text)) fail(`${rel}: 외부 리소스 로드 패턴 발견 (${name})`);
  }
  for (const match of text.matchAll(LITERAL_RE)) {
    const url = match[0].replace(/[.,;)]+$/, "");
    literalCounts.set(url, (literalCounts.get(url) ?? 0) + 1);
    if (!ALLOWED_LITERALS.some((re) => re.test(url))) fail(`${rel}: 허용되지 않은 외부 URL 문자열: ${url}`);
  }
}

// ---------------------------------------------------------------- report
notes.push(`검사 파일 ${files.length}개, URL 문자열 ${[...literalCounts.values()].reduce((a, b) => a + b, 0)}건 (전부 비-네트워크 식별자 허용 목록 대상)`);
for (const note of notes) console.log(`ℹ️  ${note}`);
if (errors.length) {
  for (const e of errors) console.error(`❌ ${e}`);
  process.exit(1);
}
console.log("✅ dist 검증 통과: 외부 http(s) 스크립트/리소스 참조 0건, manifest·로컬 worker·content.js 정상");
