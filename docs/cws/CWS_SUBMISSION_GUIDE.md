# Chrome Web Store 출시 & 엣지케이스 수집 운영 가이드 (Doc2Form v0.1.0)

---

## 1. 업로드 파일 생성
```powershell
npm run package
```
- `npm run build` + `verify_dist.mjs`(외부 URL 0건 검증) 실행 후 `release/doc2form-v0.1.0.zip` 생성.

---

## 2. Chrome Web Store 심사 입력 항목 (그대로 복사·붙여넣기)

### Single Purpose Description (영어)
> Extracts selected fields from local documents (PDF, Word, HWP, Excel, CSV) and fills mapped web form inputs in the active tab with one-click Undo, running locally in the browser with no external network requests.

### Permission Justifications (영어)
- **`sidePanel`**: Shows the local document viewer (PDF, Word, HWP, Excel, CSV), region/cell picker, mapping list, and autofill controls next to the active web page.
- **`activeTab`**: Grants temporary access to the active tab only when the user clicks the extension icon or keyboard shortcut, avoiding broad persistent host permissions.
- **`scripting`**: Injects `content.js` on demand into the active tab (and same-origin frames) only when the user picks a field, runs autofill, or clicks Undo. No persistent `content_scripts` are registered.
- **`storage`**: Stores user-created templates (normalized coordinates, cell positions, selectors, transform rules) and UI preferences locally in `chrome.storage.local`. Document files and extracted text are never saved to storage.
- **Host permissions (`optional_host_permissions`)**: Requested only when the user explicitly clicks the site-access button for a single origin (`https://example.com/*` or `file:///*`). Wildcard all-site permission is never requested.
- **CSP `'wasm-unsafe-eval'`**: Used only by the locally bundled `pdfjs-dist` WebAssembly decoders (`dist/pdfjs/wasm/`). Outbound network requests are blocked by `connect-src 'self' blob: data:` and `object-src 'none'`.

### Privacy / Data Usage Tab
- **Are you collecting or transmitting any user data?** → **No** (전 항목 미체크)
- **Are you using remote code?** → **No, I am not using remote code**
- **Certify compliance** → 3개 체크박스 모두 체크
- **Privacy Policy URL**: `docs/cws/PRIVACY_POLICY.md` 공개 GitHub URL 입력

---

## 3. 4개국어 스토어 등록 문구 (자연스러운 현지 실무 툴 톤)

### English (Default)
- **Name:** `Doc2Form: Local Doc to Web Form Autofill`
- **Summary:** `Fill web forms from local PDF, Word, Excel, and CSV files. Runs offline in your browser with no uploads or account.`
- **Description:**
  Doc2Form copies fields from local documents straight into web form inputs without uploading anything to a server.
  It is built for people who repeatedly transfer data from test reports, invoices, applications, or spreadsheets into internal portals and web forms—especially where cloud tools cannot be used.

  What it does:
  - Supported files: digital PDF, Word (.docx), Excel (.xlsx), CSV/TSV, and Hancom (.hwpx / .hwp).
  - Simple 2-step mapping: drag a box on a PDF (or click a cell in Word/Excel/CSV), then click the target web input to link and fill it right away.
  - Multiple files in a row: drop a batch of files and step through them with arrows or Alt+Left / Alt+Right.
  - Practical input helpers: formats dates, times, and numbers, splits phone/ID/email values into separate inputs, and handles common custom dropdowns, date pickers, iframes, and Shadow DOM.
  - Safe defaults: never submits forms automatically, skips password/OTP/credit-card fields, and lets you revert changes with Undo.

  Privacy:
  Files stay in your browser's local memory and are never sent over the network. No login required.
  (Note: scanned image-only PDFs without a text layer are not supported yet.)

### 한국어
- **이름:** `Doc2Form: 문서 내용을 웹폼에 자동 입력`
- **요약:** `PDF·워드·한글·엑셀·CSV에서 원하는 칸만 골라 웹페이지에 바로 입력합니다. 내 PC에서만 동작해 외부 전송이 없습니다.`
- **상세 설명:**
  시험성적서, 거래명세서, 신청서 같은 문서의 내용을 사내 인트라넷이나 웹페이지에 옮겨 적을 때 쓰는 로컬 자동 입력 도구입니다.
  파일을 외부 서버로 보내지 않고 브라우저 안에서만 처리하기 때문에, 보안 때문에 클라우드 도구를 쓰기 어려운 환경에서도 그대로 사용할 수 있습니다.

  주요 기능:
  - 지원 파일: 디지털 PDF, Word(.docx), 한글(.hwpx / .hwp), Excel(.xlsx), CSV/TSV
  - 2단계 연결·입력: PDF에서 영역을 드래그하거나 표 셀을 클릭한 뒤, 웹페이지 입력 칸을 누르면 연결과 동시에 값이 들어갑니다.
  - 여러 문서 연속 처리: 파일을 한꺼번에 올려두고 화살표(Alt+← / Alt+→)로 넘기면서 차례대로 입력할 수 있습니다.
  - 한국 웹폼 대응: 전화번호·사업자번호·이메일처럼 2~3칸으로 나뉜 입력 칸(조각 1/2/3), 날짜·시간·숫자 형식 보정, iframe 및 커스텀 드롭다운·달력을 지원합니다.
  - 안전 장치: 폼을 자동으로 제출하지 않으며 비밀번호·카드번호·인증번호 칸은 건드리지 않습니다. 실수해도 Undo 버튼으로 바로 되돌릴 수 있습니다.

  개인정보 안내:
  문서 파일과 추출된 글자는 저장되거나 외부로 전송되지 않습니다. 로그인도 필요 없습니다.
  (참고: 글자 선택이 안 되는 스캔 이미지 PDF는 현재 지원하지 않습니다.)

### 日本語
- **名前:** `Doc2Form: 文書からWebフォームへ自動入力`
- **概要:** `PDF・Word・Excel・CSVの項目をWebフォームにそのまま転記。ブラウザ内だけで動くので外部送信はありません。`
- **詳細説明:**
  検査成績書、請求書、申請書などの内容を社内システムやWebフォームへ転記する作業を省力化するためのローカル入力ツールです。
  ファイルの解析から入力まですべてブラウザ内で完結し、外部サーバーへの送信やログインは一切ありません。クラウドサービスを使えない業務文書でも安心して利用できます。

  主な機能:
  - 対応形式: テキスト付きPDF、Word(.docx)、Excel(.xlsx)、CSV/TSV、HWP(.hwpx / .hwp)
  - かんたん紐付け: PDFは範囲をドラッグ、Word・Excel・CSVはセルをクリックし、Web側の入力欄をクリックするだけで紐付けと入力が同時に完了します。
  - 複数ファイルの連続処理: 複数の文書をまとめて読み込み、矢印ボタン（Alt+← / Alt+→）で切り替えながら順番に入力できます。
  - 入力補助: 日付（2026年12月14日など）・時刻・数値の自動変換、電話番号やメールの分割入力欄、iframe・Shadow DOM・カスタムセレクトに対応しています。
  - 安全設計: フォームの自動送信は行いません。パスワード・カード番号・ワンタイムコード欄は対象外とし、入力後も「元に戻す（Undo）」ですぐ復元できます。

  ※ スキャン画像のみのPDF（テキスト層がないもの）には現在対応していません。

### 简体中文
- **名称:** `Doc2Form: 本地文档自动填表`
- **简介:** `从本地 PDF、Word、Excel、CSV 提取内容直接填入网页表单，支持一键撤销。纯本地运行，不上传文件，无需登录。`
- **详细说明:**
  Doc2Form 用于把本地文档里的字段直接填入网页表单，适合经常需要把检测报告、发票、申请表或表格数据录入内网系统的办公场景。
  所有文档解析均在浏览器本地内存完成，不发起外部网络请求，也不需要注册账号，适合对数据保密有要求的环境。

  主要功能：
  - 支持格式：可选中文本的 PDF、Word(.docx)、Excel(.xlsx)、CSV/TSV、HWP(.hwpx / .hwp)。
  - 两步绑定并填写：在 PDF 上框选区域（或在 Word/Excel/CSV 中点击单元格），再点击网页输入框，即可完成绑定并立刻填入内容。
  - 多文档连续处理：一次拖入多个文件，用箭头或快捷键（Alt+← / Alt+→）切换文档依次填写。
  - 常用格式处理：自动整理日期、时间、数字与勾选状态，支持把电话/编号/邮箱拆分填入多个分段输入框，并兼容常见 iframe、Shadow DOM 与自定义下拉框。
  - 安全保护：绝不自动提交表单，自动跳过密码、银行卡和验证码输入框，填写后可随时一键撤销（Undo）。

  说明：当前暂不支持无文字层的纯扫描图片 PDF。

---

## 4. Zero-Telemetry 엣지케이스 수집 운영 루프
1. **익명 진단 복사**: 사이드 패널 `⋯ → 🐞 안 되는 사이트 진단 복사 (익명)` (문서 내용·파일명·추출값·URL 쿼리 자동 제거)
2. **GitHub Issues 제보**: `.github/ISSUE_TEMPLATE/edge_case.md` + CWS `Support URL` 연결
3. **TDD 재현 → 패치**: 제보 HTML 1~2줄을 `tests/realworld_ui_repro.test.ts`에 재현 → 수정 → `manifest.json` 버전 업 → `npm run package` 재업로드
