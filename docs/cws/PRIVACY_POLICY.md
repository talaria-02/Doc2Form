# Privacy Policy — Doc2Form (Local Doc to Web Form Autofill)

**Last Updated:** December 16, 2026

## English

**Doc2Form** is designed as a local, offline-only Chrome extension.

### 1. Data Collection
We **do not collect, transmit, store on any remote server, sell, or share** any user data, documents, form inputs, browsing history, or analytics.
- All document parsing (PDF, Word `.docx`, Hancom `.hwpx`/`.hwp`, Excel `.xlsx`, CSV/TSV) runs exclusively inside your browser's local memory.
- Extension Content Security Policy (`connect-src 'self' blob: data:`) strictly blocks outbound network requests from the extension.
- No telemetry, tracking pixels, cookies, or third-party SDKs are used.

### 2. Local Storage
The extension uses Chrome's local storage (`chrome.storage.local`) solely on your own device to store:
- Your saved form-mapping templates (normalized region coordinates, table cell indices, CSS selectors, label anchors, transform rules, and optional URL filter notes).
- Your UI preferences (language, instant-fill toggle, document-switch autofill toggle).
- **Document file contents and extracted text values are never persisted to disk or storage**; they exist only transiently in memory while the Side Panel is open.

### 3. Optional Diagnostic Copy
If you explicitly click **"Copy anonymized diagnostics"** in the menu, the extension copies a minimal JSON summary (extension version, UI language, document format type, site origin without path/query, and redacted error reason) to your local clipboard. Nothing is sent automatically; you can inspect, edit, or discard it before sharing.

### 4. Permissions
- `activeTab`, `scripting`, `sidePanel`, `storage`, and user-approved single-origin `optional_host_permissions` are used solely to inject form values into the page you explicitly interact with.

### 5. Contact
For privacy questions or bug reports, please open an issue on the project's GitHub repository.

---

## 한국어 (개인정보처리방침)

**Doc2Form**은 외부 통신 없이 사용자 PC 안에서만 동작하도록 만든 크롬 확장 프로그램입니다.

### 1. 개인정보 수집 및 외부 전송 없음
본 확장 프로그램은 사용자의 문서 파일, 추출 텍스트, 웹폼 입력 내용, 방문 기록, 사용 통계를 **어떠한 외부 서버로도 수집·전송·저장·공유하지 않습니다.**
- 모든 문서(PDF, Word `.docx`, 한글 `.hwpx`/`.hwp`, Excel `.xlsx`, CSV/TSV) 처리는 사용자 PC의 브라우저 메모리 내부에서만 이루어집니다.
- 확장 프로그램의 CSP(`connect-src 'self' blob: data:`)로 외부 네트워크 요청을 차단하며, 분석 도구·트래커·외부 SDK를 일절 사용하지 않습니다.

### 2. 로컬 저장소(`chrome.storage.local`) 사용 범위
사용자 기기 내부에만 아래 설정을 저장합니다:
- 사용자가 생성한 템플릿 구조(정규화 영역 좌표, 표 셀 위치, CSS 선택자, 라벨 앵커, 전처리 규칙, 대상 URL 메모)
- 패널 환경설정(언어, 바로 입력 토글, 문서 전환 시 자동 입력 토글)
- **문서 원본 바이트와 추출된 텍스트 값은 저장소에 기록되지 않으며**, 사이드 패널을 닫으면 즉시 메모리에서 해제됩니다.

### 3. 익명 진단 리포트 복사 (선택 기능)
사용자가 메뉴에서 **"안 되는 사이트 진단 복사 (익명)"**을 직접 누른 경우에만 문서 내용·파일명·값·URL 경로/쿼리가 모두 제거된 구조 정보만 로컬 클립보드에 복사됩니다. 자동 전송은 절대 이루어지지 않습니다.

### 4. 문의
개인정보 및 보안 관련 문의는 프로젝트 GitHub 저장소의 Issues를 통해 접수해 주세요.
