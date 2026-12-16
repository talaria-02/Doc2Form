# Doc2Form — Local Doc to Web Form Autofill

Fill web forms from local **PDF, Word (`.docx`), Hancom (`.hwpx` / `.hwp`), Excel (`.xlsx`), and CSV/TSV** files—**100% locally in your browser** with zero external network requests.

- **Zero External Network Calls:** All parsing runs in browser memory (`connect-src 'self' blob: data:`, `object-src 'none'`). `pdf.worker` and CJK resources are bundled locally and verified on every build (`scripts/verify_dist.mjs`).
- **5 Document Formats:** Digital PDF, Word (`.docx`), Hancom (`.hwpx` / `.hwp 5.0`), Excel (`.xlsx` with merged cells & hidden-sheet skipping), and CSV/TSV (UTF-8 / EUC-KR).
- **2-Step Instant Fill:** Drag a region on PDF (with auto-snap to text) or click a table cell → click any web form input to link and fill immediately.
- **Batch Queue (`◀`/`▶`):** Drop multiple files and step through them (`Alt+←` / `Alt+→`).
- **Real-World Web Compatibility:** React/Vue controlled inputs (native setter), same-origin `iframe` (with lazy-iframe hang protection), Open Shadow DOM, `labelAnchor` fallback (`<label>`, `aria-label`, `placeholder`, table `<th>`), custom ARIA combobox/switch/radio, custom DatePicker (`Enter` commit), cascading dropdown retry, split inputs (`split_1`/`split_2`/`split_3`), and `maxlength` overflow protection.
- **4 Languages:** English, Korean (`한국어`), Japanese (`日本語`), and Simplified Chinese (`简体中文`), with multilingual date/time/boolean parsing.
- **Safe by Design:** Never auto-submits forms, blocks password/OTP/credit-card/hidden fields, enforces `event.isTrusted` on the field picker, requests single-origin permission only, and supports 1-click Undo.

---

## Requirements

- Node.js 22.13+
- Chrome 116+ (Side Panel API)

## Build, Test & Package

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run (30 test files, 394 tests)
npm run build       # vite build + content.js (IIFE) + scripts/verify_dist.mjs
npm run package     # build + release/doc2form-v<version>.zip for Chrome Web Store
```

## Load Unpacked in Chrome

1. Run `npm run build`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.
4. *(Optional)* To test local `file://` demo HTML pages, enable **Allow access to file URLs** on the extension details page.

## Local Demo & Scenario Harness

Open `demo/test-all-scenarios.html` in Chrome and drop `demo/sample-merged-hidden.xlsx` (or files from `demo/` / `demo/batch/`) into the Doc2Form side panel to test:
- Dark/light mode clean text injection & Undo
- Split inputs (phone / business ID / email) & `maxlength` protection
- Custom DatePicker (`Enter` commit), cascading dropdowns, AntD/MUI Select, Switch, disabled-field banner hint
- SPA route switching, page reload, forced ID mutation (`labelAnchor` recovery), legacy `<th>` tables, Open Shadow DOM, `iframe`, and `loading="lazy"` iframe handling

## Privacy & Permissions

- Privacy Policy: [`docs/cws/PRIVACY_POLICY.md`](docs/cws/PRIVACY_POLICY.md)
- Default permissions: `storage`, `activeTab`, `scripting`, `sidePanel` (no persistent `host_permissions` or `content_scripts`).
- Optional host permission is requested strictly for a **single origin** (`https://example.com/*` or `file:///*`) only when explicitly triggered by the user.
- Edge-case reporting uses opt-in local clipboard copy (**Copy anonymized diagnostics**) with automatic redaction of document text, filenames, field values, and URL queries.

## Known Limitations

- Scanned image-only PDFs without a text layer are not supported yet (shows an explicit warning).
- Non-DOM canvas/proprietary enterprise grids (e.g., Nexacro/WebSquare canvas cells) and cross-origin third-party iframes are not injected.
- Document bytes and extracted text stay in memory only and are cleared when the Side Panel closes.
