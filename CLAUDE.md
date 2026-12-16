# CLAUDE.md — Local PDF-to-Web Form Autofill (v1)

> 100% 브라우저 로컬 디지털 PDF 영역 추출 → 크롬 웹폼 원클릭 자동 입력(MV3 확장 프로그램).  
> 상세 아키텍처·스키마·테스트 기준은 `PLAN.md`를 단일 기준(Source of Truth)으로 따른다.

## 1. 구현 원칙 (반드시 준수)

1. **Zero Network (INV-1):** 어떠한 외부 API/CDN도 호출하지 않는다. `pdfjs-dist` worker(`pdf.worker.min.mjs`)는 반드시 로컬 번들링해 MV3 CSP를 준수한다.
2. **No Auto-Submit (INV-2):** 입력 칸 채우기 + 시각 하이라이트까지만 수행한다. 폼 제출/저장 버튼은 절대 자동 클릭하지 않는다.
3. **Undo 필수 (INV-3):** 직전 자동 입력을 원래 값으로 되돌리는 Undo 스냅샷을 반드시 제공한다.
4. **정규화 좌표 (INV-4):** 크롭 영역은 좌상단 원점 기준 `[0.0, 1.0]` 정규화 좌표(`NormalizedRect`)로만 저장한다.
5. **스캔 PDF 감지 (INV-5):** 페이지 텍스트 아이템이 0개이면 명시적 안내 메시지를 표시한다.
6. **프레임워크 호환 주입:** `<input>`/`<textarea>`는 `HTMLInputElement.prototype` native setter + `input`/`change` 이벤트로 주입한다.
7. **경량 스택 유지:** Side Panel UI는 React/무거운 UI 프레임워크 없이 TypeScript + 순수 CSS로 구현한다.

## 2. 범위 동결 (Scope Freeze — 건드리지 말 것)

- OCR(Tesseract/ONNX), LLM 호출, 백엔드/결제/인증, 넥사크로·웹스퀘어 특수 우회는 v1 범위 밖이다.

## 3. 구현 순서

`PLAN.md` §6의 Slice 1 → 2 → 3 → 4 → 5 순서대로 진행하며, 각 슬라이스마다 테스트를 통과시킨 뒤 다음으로 넘어간다.

## 4. 완료 검증 명령 (Definition of Done)

구현 종료 전 아래 명령이 모두 에러 없이 통과해야 한다.

```bash
npm run typecheck    # tsc --noEmit
npm test             # vitest run (pdf_extract, postprocess, injector)
npm run build        # vite build -> dist/manifest.json 및 로컬 pdf.worker 번들 존재 확인
```

추가로 `dist/` 내부에 외부 `http://` / `https://` 스크립트 참조가 없는지 확인하고, `demo/test-form.html`과 `demo/sample.pdf`로 Chrome 로드 후 수동 검증 절차를 `README.md`에 남긴다.
