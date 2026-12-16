# Local PDF-to-Web Form Autofill (v1) — 구현 명세서 (SPEC)

> **목적:** 디지털 PDF의 지정 영역(bbox)에서 텍스트를 **100% 브라우저 로컬(< 100ms, 외부 전송 0%, 무환각)**로 추출해, 미리 매핑해 둔 크롬 웹폼 입력 칸에 **단축키/버튼 1회로 자동 입력**하는 Manifest V3 크롬 확장 프로그램.  
> **v1 스코프 원칙:** 스캔 PDF OCR·LLM·계정/결제는 의도적으로 제외하고, **디지털 PDF(텍스트 레이어 보유 문서) + 표준 HTML/React/Vue 웹폼**을 1~2일 내에 완성도 높게 끝낸다.

---

## 1. 기술 스택 및 디렉터리 구조

- **런타임:** Chrome Extension Manifest V3 (Side Panel API + Content Script + Service Worker)
- **언어/빌드:** TypeScript + Vite (`vite build` → `dist/` 폴더를 Chrome "압축해제된 확장 프로그램 로드"로 즉시 로드)
- **PDF 파싱:** `pdfjs-dist` (로컬 번들 — **MV3 CSP 준수, 외부 CDN 로드 금지**)
- **테스트:** Vitest (순수 로직 단위 테스트) + 로컬 데모 페이지(`demo/test-form.html` + `demo/sample.pdf`)로 E2E 수동/자동 검증

```text
local-pdf-form-autofill/
├── CLAUDE.md                     # Claude Code 작업 규칙 및 완료 기준
├── PLAN.md                       # 현재 구현 명세서
├── package.json
├── tsconfig.json
├── vite.config.ts
├── public/
│   ├── manifest.json             # MV3 매니페스트
│   └── icons/                    # 16/48/128 아이콘 (단순 SVG→PNG 또는 단색 아이콘)
├── src/
│   ├── shared/
│   │   ├── types.ts              # Template, FieldMapping, ExtractResult, Message 타입 (SSOT)
│   │   ├── storage.ts            # chrome.storage.local CRUD + JSON 내보내기/불러오기
│   │   └── messages.ts           # SidePanel ↔ ContentScript 메시지 계약
│   ├── core/                     # Chrome API 비의존 순수 로직 (Vitest 100% 테스트 대상)
│   │   ├── pdf_extract.ts        # PDF.js 텍스트 아이템 수집, 좌표 정규화, 영역 필터링·정렬
│   │   ├── postprocess.ts        # 필드별 전처리(공백 정리, 숫자만 추출, 날짜 정규화 등)
│   │   └── selector.ts           # 안정적 CSS Selector 생성 및 유효성 검증
│   ├── sidepanel/
│   │   ├── index.html
│   │   ├── main.ts               # Side Panel UI 컨트롤러 (PDF 뷰어, 크롭 드래그, 매핑, 실행)
│   │   ├── pdf_canvas.ts         # PDF 페이지 렌더링 + 드래그 크롭 오버레이 캔버스
│   │   └── styles.css
│   ├── content/
│   │   ├── index.ts              # 요소 피커 모드 + 폼 자동 주입 + 하이라이트/Undo
│   │   └── injector.ts           # React/Vue 호환 native setter 주입기
│   └── background/
│       └── service_worker.ts     # 아이콘 클릭 시 Side Panel 열기 + 단축키(Alt+Shift+F) 중계
├── demo/
│   ├── test-form.html            # 표준 input/select/textarea + React 스타일 제어 입력 테스트 페이지
│   └── generate_sample_pdf.mjs   # 테스트용 한글·영문·숫자 포함 디지털 PDF(시험성적서 양식) 생성기
└── tests/
    ├── pdf_extract.test.ts       # 좌표 변환, 다중 줄 정렬, 경계값, 텍스트 0건 테스트
    ├── postprocess.test.ts       # trim/digits/date 정규화 테스트
    └── injector.test.ts          # jsdom 기반 input/textarea/select 주입 + 이벤트 발생 + undo 테스트
```

---

## 2. 불변 조건 (Invariants — 절대 위반 금지)

| ID | 불변 조건 | 검증 방법 |
|---|---|---|
| **INV-1** | **외부 네트워크 요청 0건:** PDF 파일, 추출 텍스트, 템플릿 데이터는 절대 외부 URL로 전송하지 않는다. | `manifest.json`에 외부 `host_permissions` 없음; 코드에 `fetch`/`XMLHttpRequest` 외부 호출 없음 |
| **INV-2** | **자동 제출 금지 (HITL):** 확장 프로그램은 입력 칸 값만 채우고 하이라이트할 뿐, `form.submit()`이나 저장/제출 버튼 클릭을 절대 자동 실행하지 않는다. | `content/` 코드 검사 |
| **INV-3** | **원본 복구 가능 (Undo):** 직전 원클릭 자동 입력 1회는 "되돌리기(Undo)" 버튼으로 원래 값으로 복원할 수 있어야 한다. | `injector.test.ts` |
| **INV-4** | **해상도·줌 독립 좌표:** 모든 크롭 영역은 픽셀이 아닌 **정규화 좌표 `[0.0, 1.0]`** (좌상단 원점)으로 저장한다. | `pdf_extract.test.ts` |
| **INV-5** | **스캔 PDF 명시적 안내:** 추출된 페이지 전체 텍스트 아이템이 0개이면 빈 값으로 조용히 실패하지 않고 `"텍스트 레이어가 없는 스캔 PDF입니다 (v1은 디지털 PDF만 지원)"` 경고를 표시한다. | 단위 테스트 + UI 상태 확인 |

---

## 3. 데이터 스키마 (`src/shared/types.ts`)

```ts
/** 좌상단 원점 기준 [0.0, 1.0] 정규화 사각형 */
export interface NormalizedRect {
  x: number; // left   (0 <= x < 1)
  y: number; // top    (0 <= y < 1)
  w: number; // width  (0 < w <= 1 - x)
  h: number; // height (0 < h <= 1 - y)
}

export type TransformKind =
  | "trim"           // 앞뒤 공백 제거 + 연속 공백 1칸 (기본값)
  | "digits_only"    // 숫자와 소수점/하이픈만 유지 (예: 전화번호/수치)
  | "no_spaces"      // 모든 공백 제거 (예: 접수번호/코드)
  | "date_iso";      // "2026. 12. 14" / "2026년 12월 14일" -> "2026-12-14"

export interface FieldMapping {
  id: string;                 // uuid / crypto.randomUUID()
  label: string;              // 사용자 표시명 (예: "성적서 번호", "시료명")
  page: number;               // 1-based PDF 페이지 번호
  rect: NormalizedRect;       // PDF 내 크롭 영역
  selector: string | null;    // 타깃 웹폼 CSS Selector (미연결 시 null)
  selectorHint?: string;      // 사람이 알아볼 요소 힌트 (예: input[name="sampleName"])
  transform: TransformKind;   // 기본값 "trim"
}

export interface AutofillTemplate {
  id: string;
  name: string;               // 예: "KTR 시험성적서 -> 인트라넷 접수"
  urlPattern: string;         // 매칭용 URL prefix 또는 hostname+pathname (예: "intranet.example.com/register")
  fields: FieldMapping[];
  createdAt: string;
  updatedAt: string;
}

export interface FieldFillPreview {
  fieldId: string;
  label: string;
  selector: string | null;
  extractedText: string;
  status: "ready" | "empty_text" | "no_selector" | "page_out_of_range";
}

export interface FillExecutionResult {
  filledCount: number;
  missingSelectors: { fieldId: string; label: string; selector: string }[];
  failedFields: { fieldId: string; label: string; reason: string }[];
  canUndo: boolean;
}
```

---

## 4. 핵심 모듈별 상세 구현 명세

### 4.1 PDF 텍스트 추출 & 좌표 변환 (`src/core/pdf_extract.ts`)
- **PDF.js 좌표계 주의 (가장 흔한 버그):**
  - PDF 내부 `item.transform`은 `[scaleX, skewY, skewX, scaleY, tx, ty]`이며 **좌하단 원점**이다.
  - 반드시 `viewport = page.getViewport({ scale: 1.0 })`와 `pdfjsLib.Util.transform(viewport.transform, item.transform)`(또는 `viewport.convertToViewportPoint`)를 사용해 **좌상단 원점 기준**으로 변환한다.
  - 각 텍스트 아이템의 정규화 중심점 `(cx, cy)` 또는 겹침 박스 `(ix1, iy1, ix2, iy2)` 계산:
    - `ix1 = x / viewport.width`, `iy1 = (y - height) / viewport.height`, `ix2 = (x + width) / viewport.width`, `iy2 = y / viewport.height` (실제 `viewport.transform` 부호 방향을 단위 테스트로 반드시 검증할 것).
- **영역 포함 판정:**
  - 텍스트 아이템의 **중심점 `(cx, cy)`가 `rect` 내부에 포함**되거나, 아이템 면적의 **50% 이상이 `rect`와 겹치면** 추출 대상으로 채택한다. (경계에 살짝 걸친 옆 칸 글자 혼입 방지!)
- **읽기 순서 정렬 및 문자열 조립:**
  1. 추출된 아이템들을 `cy` 기준 오름차순 정렬하되, 두 아이템의 `|cy_a - cy_b| <= lineTolerance` (예: 평균 글자 높이의 `0.5배`)이면 **같은 줄**로 묶는다.
  2. 같은 줄 안에서는 `cx` 오름차순으로 정렬한다.
  3. 같은 줄 내 인접 아이템 간 수평 간격이 평균 글자 폭의 `0.25배` 이상이면 공백 `" "`을 넣고, 미만이면 그대로 이어 붙인다(한글 음절 분리 현상 방지).
  4. 줄 사이는 공백 `" "`(단일 `<input>`용) 또는 줄바꿈 `"\n"`(`<textarea>`용 — 기본은 `" "`으로 결합 후 `transform` 적용).

### 4.2 안정적 DOM Selector 생성 (`src/core/selector.ts`)
웹페이지에서 사용자가 입력 칸을 클릭했을 때 아래 우선순위로 Selector를 생성한다.
1. `#id` — 단, `id`가 문서 내 유일하고 자동생성 난수 패턴(예: `:r1a:`, `ember1234`, `mui-98765`, UUID)이 아닐 때.
2. `[data-testid="..."]` 또는 `tag[name="..."]` — 문서 내 유일할 때.
3. `label[for]` 연결 또는 `tag[aria-label="..."]` / `tag[placeholder="..."]` — 유일할 때.
4. Fallback: 가장 가까운 안정적 조상(`#id` 또는 `form`)부터 `tag:nth-of-type(n)` 경로 구성.
- **검증:** 생성 직후 `document.querySelectorAll(selector).length === 1`인지 반드시 확인한다.

### 4.3 프레임워크 호환 DOM 값 주입 (`src/content/injector.ts`)
React, Vue, Angular, Svelte 제어 컴포넌트에서도 값이 날아가지 않도록 아래 절차를 따른다.

1. **지원 요소:** `<input>`(text, number, email, tel, date, search, url, checkbox, radio), `<textarea>`, `<select>`, `[contenteditable="true"]`.
2. **값 주입 방식:**
   - `<input>` / `<textarea>`:
     - `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value)` (또는 `HTMLTextAreaElement.prototype`) 사용.
     - 직후 `el.dispatchEvent(new Event("input", { bubbles: true }))` 및 `new Event("change", { bubbles: true })`, 필요 시 `blur` 이벤트 발송.
   - `<select>`:
     - 정확히 일치하는 `option.value` → 정확히 일치하는 `option.textContent.trim()` → 대소문자 무시 포함 매칭 순으로 찾아 선택 후 `change` 이벤트 발송. 매칭 실패 시 `failedFields`에 기록.
   - `<input type="checkbox">`: `"true" | "1" | "y" | "yes" | "예" | "해당"` 등 매핑 또는 boolean 처리.
   - `[contenteditable="true"]`: `el.textContent = value` + `input` 이벤트.
3. **시각적 피드백 & Undo:**
   - 주입 전 모든 대상 요소의 이전 값(및 `outline` 스타일)을 `lastFillSnapshot` 배열에 저장한다.
   - 주입 성공한 요소에 3초간 연한 초록 테두리 + 배지(`outline: 2px solid #16a34a; background-color: #f0fdf4`)를 표시한다(클릭/수정 시 해제).
   - `UNDO_LAST_FILL` 메시지를 받으면 스냅샷의 모든 요소를 원래 값으로 되돌리고 동일한 `input`/`change` 이벤트를 발송한다.

### 4.4 Side Panel UX 흐름 (`src/sidepanel/`)
복잡한 설정 화면 없이 **단일 세로 패널 3단계 흐름**으로 끝낸다.

1. **상단 바:** 템플릿 선택 드롭다운 / `+ 새 템플릿` / 템플릿 JSON 내보내기·불러오기
2. **PDF 뷰어 & 크롭 영역 (상단~중단):**
   - 로컬 PDF 드래그 앤 드롭 또는 파일 선택 (`<input type="file" accept="application/pdf">`)
   - 페이지 이동 (`< 1 / N >`) + 확대/축소
   - 캔버스 위에서 마우스 드래그로 사각형 크롭 → 즉시 필드 추가(추출된 텍스트 미리보기 바로 표시)
   - 기존 등록된 영역은 번호 라벨이 붙은 반투명 박스로 캔버스 위에 오버레이 표시
3. **필드 매핑 리스트 & 실행 버튼 (하단):**
   - 각 필드 행: `[라벨 입력]` | `[추출 미리보기]` | `[전처리 선택]` | `[웹 칸 찍기 🎯]` | `[삭제]`
   - **`웹 칸 찍기 🎯`** 클릭 → 현재 활성 탭이 피커 모드 진입(마우스 호버 시 입력 칸 파란 테두리 강조, 클릭 시 Selector 저장, `ESC`로 취소)
   - **하단 고정 액션 바:**
     - **`원클릭 자동 입력 (Alt+Shift+F)`** — 누락된 Selector나 빈 텍스트는 경고 배지로 표시하고, 가능한 필드만 일괄 주입
     - **`되돌리기 (Undo)`** — 직전 자동 입력 원복

---

## 5. Manifest V3 권한 명세 (`public/manifest.json`)

```json
{
  "manifest_version": 3,
  "name": "Local PDF Form Autofill",
  "version": "0.1.0",
  "description": "100% 로컬 디지털 PDF 영역 추출 -> 웹폼 즉시 자동 입력",
  "permissions": ["storage", "activeTab", "scripting", "sidePanel"],
  "action": {
    "default_title": "PDF Form Autofill 열기"
  },
  "side_panel": {
    "default_path": "src/sidepanel/index.html"
  },
  "background": {
    "service_worker": "src/background/service_worker.ts",
    "type": "module"
  },
  "commands": {
    "run-autofill": {
      "suggested_key": { "default": "Alt+Shift+F" },
      "description": "현재 템플릿으로 웹폼 자동 입력 실행"
    }
  }
}
```

- **주의:** `<all_urls>` 상시 주입 대신 `activeTab` + `chrome.scripting.executeScript` 온디맨드 주입(또는 `content_scripts` 최소화)을 사용하면 권한 경고가 줄고 보안 심사에 유리하다. 다만 데모/실사용 편의상 `file://` 로컬 HTML 데모 테스트를 원하면 확장 세부정보에서 "파일 URL에 대한 액세스 허용" 안내를 README에 포함한다.

---

## 6. 구현 순서 (Opus 실행 슬라이스)

1. **Slice 1 (스캐폴딩 + 순수 코어):** `package.json`, Vite/TS/Vitest 설정, `types.ts`, `pdf_extract.ts`, `postprocess.ts`, `selector.ts` + `tests/*.test.ts` 통과.
2. **Slice 2 (데모 픽스처 생성):** `demo/generate_sample_pdf.mjs`(한글·영문·숫자 시험성적서 PDF 생성) + `demo/test-form.html`(표준 폼 + 제어 입력 시뮬레이션) 작성 및 `pdf_extract` 실전 테스트.
3. **Slice 3 (Content Script 주입기 & 피커):** `injector.ts`, `content/index.ts` (피커 호버·클릭·ESC 취소, 값 주입, 하이라이트, Undo) + `tests/injector.test.ts` 통과.
4. **Slice 4 (Side Panel UI & Storage):** PDF 캔버스 렌더링, 드래그 크롭 오버레이, 필드 매핑 CRUD, `chrome.storage.local` 저장/내보내기, 원클릭 실행 & Undo 연결.
5. **Slice 5 (빌드·검증·문서화):** `npm run typecheck`, `npm test`, `npm run build` 전부 통과 + `README.md`(설치·데모 실행·지원 범위·알려진 한계) 완성.

---

## 7. Non-Goals (절대 구현하지 말 것)

- ❌ 스캔 PDF OCR (`Tesseract.js`, `ONNX Runtime Web` 등) — v2 범위
- ❌ 클라우드 API / LLM 호출 / 백엔드 서버 / 로그인·결제
- ❌ 폼 자동 제출(`submit()` 자동 클릭)
- ❌ 넥사크로(Nexacro)·웹스퀘어·Canvas 그리드 전용 우회 해킹
- ❌ 복잡한 프론트엔드 프레임워크(React/Tailwind 등) — Side Panel UI는 경량 Vanilla TS + CSS로 유지해 빌드 복잡도와 번들 크기를 최소화한다.
