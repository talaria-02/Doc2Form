/**
 * 100% 로컬 다국어(i18n) 모듈 — 한국어(ko), 영어(en), 일본어(ja), 중국어 간체(zh_CN).
 *  - Chrome 런타임에서는 `chrome.i18n.getUILanguage()` 로 브라우저 언어를 자동 감지한다.
 *  - 사용자가 사이드 패널 `⋯` 메뉴에서 직접 언어를 바꾸면 즉시 UI·피커 배너에 반영되고 저장된다.
 *  - 테스트/Node 환경(chrome API 없음)에서는 기존 한국어 기준 테스트 호환을 위해 `ko` 를 기본값으로 사용한다.
 */

export const SUPPORTED_LOCALES = ["ko", "en", "ja", "zh_CN"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePref = "auto" | SupportedLocale;

export const LOCALE_NAMES: Record<SupportedLocale, string> = {
  ko: "한국어",
  en: "English",
  ja: "日本語",
  zh_CN: "简体中文",
};

export function isSupportedLocale(v: unknown): v is SupportedLocale {
  return typeof v === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(v);
}

export function isLocalePref(v: unknown): v is LocalePref {
  return v === "auto" || isSupportedLocale(v);
}

/** 브라우저 언어 코드(예: "en-US", "ja", "zh-CN", "ko-KR") → 지원 로캘 */
export function normalizeBrowserLocale(lang: string | undefined): SupportedLocale {
  const lower = (lang ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (lower.startsWith("ko")) return "ko";
  if (lower.startsWith("ja")) return "ja";
  if (lower.startsWith("zh")) return "zh_CN";
  return "en";
}

export function detectBrowserLocale(): SupportedLocale {
  if (typeof chrome !== "undefined" && typeof chrome.i18n?.getUILanguage === "function") {
    return normalizeBrowserLocale(chrome.i18n.getUILanguage());
  }
  return "ko";
}

export function resolveLocale(pref: LocalePref): SupportedLocale {
  return pref === "auto" ? detectBrowserLocale() : pref;
}

const KO = {
  // 헤더 & 메뉴
  templateLabel: "템플릿",
  newTemplateTitle: "새 템플릿",
  moreMenuTitle: "템플릿 설정·내보내기",
  menuName: "이름",
  menuNamePlaceholder: "템플릿 이름",
  menuUrl: "대상 URL 메모",
  menuUrlPlaceholder: "예: intranet.example.com/register",
  menuLanguage: "언어 / Language",
  langAuto: "자동 (브라우저 언어)",
  exportTemplates: "⇩ 템플릿 내보내기 (JSON)",
  importTemplates: "⇧ 템플릿 불러오기 (JSON)",
  copyDiagnostics: "🐞 안 되는 사이트 진단 복사 (익명)",
  deleteTemplate: "현재 템플릿 삭제",
  // 단계 안내
  step1Title: "문서 올리기",
  step1Hint: "PDF·Word(.docx)·한글(.hwpx/.hwp)·Excel(.xlsx)·CSV를 끌어다 놓거나 ‘열기’를 누르세요",
  step2Title: "영역 선택",
  step2Hint: "PDF는 값 영역을 드래그, Word·한글·Excel·CSV는 값 셀(문단)을 클릭하세요 — 바로 웹 칸 찍기가 켜집니다",
  step3Title: "웹 칸 클릭 = 즉시 입력",
  step3Hint: "왼쪽 웹 페이지의 입력 칸을 한 번 클릭하면 연결과 동시에 값이 입력됩니다",
  step3BatchHint: "저장된 칸이 모두 연결돼 있습니다 — ‘원클릭 자동 입력(Alt+Shift+F)’으로 한 번에 채우세요",
  stepNextPrefix: "다음: {hint}",
  stepAllDone: "완료! 웹 페이지에서 입력값을 확인한 뒤 직접 제출하세요.",
  // 뷰어
  noDocument: "문서 없음",
  openBtn: "열기",
  dropTitle: "문서를 여기로 끌어다 놓으세요 (여러 개 가능)",
  dropFormats: "PDF · Word(.docx) · 한글(.hwpx/.hwp) · Excel(.xlsx) · CSV",
  openEmptyBtn: "문서 열기",
  localPrivacy: "파일은 이 컴퓨터 밖으로 나가지 않습니다",
  // 필드 매핑
  fieldsTitle: "필드 매핑",
  autoPickLabel: "바로 입력",
  autoPickTitle: "영역 선택 직후 자동으로 웹 칸 찍기를 켜고, 웹 칸 클릭 시 즉시 값을 입력합니다",
  linkedCount: "웹 칸 연결 {linked}/{total}",
  emptyFieldsTitleLoaded: "아직 필드가 없습니다",
  emptyFieldsTitleEmpty: "문서를 먼저 올려 주세요",
  emptyFieldsHintLoaded: "위 문서에서 값 영역을 드래그하거나 표 셀을 클릭하면 필드가 추가됩니다.",
  emptyFieldsHintEmpty: "위쪽 뷰어에 PDF·문서를 끌어다 놓거나 '열기'를 누르세요.",
  labelPlaceholder: "라벨",
  transformTitle: "전처리",
  transform_trim: "공백 정리",
  transform_digits_only: "숫자만",
  transform_no_spaces: "공백 제거",
  transform_date_iso: "날짜 YYYY-MM-DD",
  transform_split_1: "조각 1 (앞)",
  transform_split_2: "조각 2 (중간)",
  transform_split_3: "조각 3 (뒤)",
  status_ready: "준비됨",
  status_empty_text: "추출 텍스트 없음",
  status_no_selector: "웹 칸 미연결",
  status_page_out_of_range: "페이지 범위 밖",
  status_source_mismatch: "다른 문서 형식",
  previewEmptyDoc: "문서를 올리면 추출값이 보입니다",
  previewEmptyVal: "(빈 값)",
  noTarget: "연결된 웹 칸 없음",
  pickStart: "🎯 웹 칸 찍기",
  pickAgain: "다시 찍기",
  pickActive: "찍는 중… ESC",
  duplicateFieldTitle: "같은 위치 복제 (쪼개진 입력칸용)",
  // 하단 실행 바
  autoFillLabel: "문서 전환 시 자동 입력",
  autoFillTitle: "다른 문서를 열거나 ◀/▶로 전환하면 연결된 웹 칸에 자동으로 값을 입력합니다",
  queueProgress: "문서 {pos}/{total} · 완료 {filled}",
  runFillBtn: "자동 입력",
  undoBtn: "↶ Undo",
  grantAccessDefault: "이 사이트 접근 허용",
  grantAccessHost: "이 사이트만 접근 허용 ({host})",
  grantAccessFile: "로컬 파일(file://) 접근 허용",
  // 상태 메시지
  initReady: "① PDF·Word·한글·Excel·CSV 문서를 1개 또는 여러 개 올려 시작하세요",
  statusUrlMismatch: "현재 페이지가 템플릿 대상 URL(\"{pattern}\")과 달라 자동 입력을 건너뛰었습니다 — 의도한 페이지라면 '자동 입력' 버튼을 직접 누르세요",
  statusUrlSwitched: "현재 페이지 URL에 맞는 템플릿 \"{name}\"으로 자동 전환됨",
  statusNeedFields: "먼저 문서에서 값 위치를 지정해 필드를 추가하세요",
  statusNeedDoc: "문서(PDF·Word·한글·Excel·CSV)를 먼저 불러오세요",
  statusNoReadyFields: "입력할 수 있는 필드가 없습니다 (웹 칸 연결/추출값을 확인하세요)",
  statusFillDone: "{count}개 입력 완료",
  statusFillSkipped: "건너뜀 {count} ({labels})",
  statusFillMissing: "칸 없음 {labels}",
  statusFillFailed: "실패 {details}",
  statusFillFooter: "제출은 직접 확인 후 진행하세요.",
  statusUndoDone: "{count}개 칸을 원래 값으로 되돌렸습니다",
  statusUndoNone: "되돌릴 자동 입력이 없습니다",
  statusPickPrompt: "왼쪽 웹 페이지에서 입력 칸(또는 그 라벨)을 1번 클릭하면 바로 입력됩니다 · ESC 취소",
  statusPickCancelled: "웹 칸 찍기를 취소했습니다",
  statusPickCancelledReason: "칸 찍기 취소: {reason}",
  statusAccessGranted: "{origin} 접근이 허용되었습니다. 다시 시도하세요.",
  statusAccessDenied: "접근 권한이 거부되었습니다",
  statusLangChanged: "언어가 {lang}(으)로 변경되었습니다",
  statusDiagnosticsCopied: "익명 진단 리포트가 복사되었습니다 (문서 내용·개인정보 제외) — 이슈 제보에 바로 붙여넣으세요",
  confirmDeleteTemplate: "\"{name}\" 템플릿을 삭제할까요?",
  // 콘텐츠 피커 배너
  pickerBanner: "🎯 자동 입력할 칸을 클릭하세요 (ESC: 취소)",
  pickerBlockedPassword: "⚠️ 비밀번호(password) 칸은 보안상 자동 입력을 지원하지 않습니다",
  pickerBlockedDisabled: "⚠️ 비활성(disabled) 칸은 자동 입력할 수 없습니다",
  pickerBlockedReadonly: "⚠️ 읽기 전용(readonly) 칸은 자동 입력할 수 없습니다",
} as const;

export type I18nKey = keyof typeof KO;
type Dict = Record<I18nKey, string>;

const EN: Dict = {
  templateLabel: "Template",
  newTemplateTitle: "New template",
  moreMenuTitle: "Template settings & import/export",
  menuName: "Name",
  menuNamePlaceholder: "Template name",
  menuUrl: "Target URL filter",
  menuUrlPlaceholder: "e.g. intranet.example.com/register",
  menuLanguage: "Language",
  langAuto: "Auto (Browser)",
  exportTemplates: "⇩ Export templates (JSON)",
  importTemplates: "⇧ Import templates (JSON)",
  copyDiagnostics: "🐞 Copy anonymized diagnostics",
  deleteTemplate: "Delete current template",
  step1Title: "Load document",
  step1Hint: "Drop PDF, Word (.docx), HWP (.hwpx/.hwp), Excel (.xlsx), or CSV here, or click 'Open'",
  step2Title: "Pick value",
  step2Hint: "Drag a region on PDF, or click a cell/paragraph in Word/Excel/CSV — web picker starts automatically",
  step3Title: "Click field = Instant fill",
  step3Hint: "Click any input on the web page to link and fill it immediately",
  step3BatchHint: "All fields are linked — press 'Autofill (Alt+Shift+F)' to fill everything in one click",
  stepNextPrefix: "Next: {hint}",
  stepAllDone: "Done! Review the filled values on the page and submit manually.",
  noDocument: "No document",
  openBtn: "Open",
  dropTitle: "Drop documents here (multiple files supported)",
  dropFormats: "PDF · Word (.docx) · HWP (.hwpx/.hwp) · Excel (.xlsx) · CSV",
  openEmptyBtn: "Open file",
  localPrivacy: "Files never leave your computer (100% local)",
  fieldsTitle: "Field Mapping",
  autoPickLabel: "Instant fill",
  autoPickTitle: "Automatically start web picker after selecting a value and fill immediately on click",
  linkedCount: "Linked {linked}/{total}",
  emptyFieldsTitleLoaded: "No fields yet",
  emptyFieldsTitleEmpty: "Load a document first",
  emptyFieldsHintLoaded: "Drag a region on the PDF or click a table cell above to add a field.",
  emptyFieldsHintEmpty: "Drop a document into the viewer above or click 'Open'.",
  labelPlaceholder: "Label",
  transformTitle: "Transform",
  transform_trim: "Trim spaces",
  transform_digits_only: "Digits only",
  transform_no_spaces: "Remove spaces",
  transform_date_iso: "Date YYYY-MM-DD",
  transform_split_1: "Part 1 (first)",
  transform_split_2: "Part 2 (middle)",
  transform_split_3: "Part 3 (last)",
  status_ready: "Ready",
  status_empty_text: "Empty text",
  status_no_selector: "Unlinked",
  status_page_out_of_range: "Out of range",
  status_source_mismatch: "Format mismatch",
  previewEmptyDoc: "Load a document to preview extracted values",
  previewEmptyVal: "(empty)",
  noTarget: "No web field linked",
  pickStart: "🎯 Pick field",
  pickAgain: "Re-pick",
  pickActive: "Picking… ESC",
  duplicateFieldTitle: "Duplicate source (for split inputs)",
  autoFillLabel: "Autofill on doc switch",
  autoFillTitle: "Automatically fill linked fields when opening or switching documents with ◀/▶",
  queueProgress: "Doc {pos}/{total} · Done {filled}",
  runFillBtn: "Autofill",
  undoBtn: "↶ Undo",
  grantAccessDefault: "Allow access to this site",
  grantAccessHost: "Allow only {host}",
  grantAccessFile: "Allow local file:// access",
  initReady: "① Drop one or more PDF, Word, HWP, Excel, or CSV files to begin",
  statusUrlMismatch: "Skipped autofill because this page does not match template URL (\"{pattern}\") — click 'Autofill' manually if intended",
  statusUrlSwitched: "Auto-switched to matching template \"{name}\" for this URL",
  statusNeedFields: "Select a value in the document first to add fields",
  statusNeedDoc: "Load a document (PDF, Word, HWP, Excel, CSV) first",
  statusNoReadyFields: "No ready fields to fill (check web field links and extracted text)",
  statusFillDone: "Filled {count} field(s)",
  statusFillSkipped: "Skipped {count} ({labels})",
  statusFillMissing: "Not found: {labels}",
  statusFillFailed: "Failed: {details}",
  statusFillFooter: "Review values before submitting.",
  statusUndoDone: "Restored {count} field(s) to previous values",
  statusUndoNone: "Nothing to undo",
  statusPickPrompt: "Click an input field (or its label) on the web page to link & fill · ESC to cancel",
  statusPickCancelled: "Field picker cancelled",
  statusPickCancelledReason: "Picker cancelled: {reason}",
  statusAccessGranted: "Access granted for {origin}. Please try again.",
  statusAccessDenied: "Site access permission was denied",
  statusLangChanged: "Language changed to {lang}",
  statusDiagnosticsCopied: "Anonymized diagnostics copied (no document text or personal data) — paste into an issue report",
  confirmDeleteTemplate: "Delete template \"{name}\"?",
  pickerBanner: "🎯 Click a form field to autofill (ESC to cancel)",
  pickerBlockedPassword: "⚠️ Password fields are blocked for security",
  pickerBlockedDisabled: "⚠️ Disabled fields cannot be autofilled",
  pickerBlockedReadonly: "⚠️ Read-only fields cannot be autofilled",
};

const JA: Dict = {
  templateLabel: "テンプレート",
  newTemplateTitle: "新規テンプレート",
  moreMenuTitle: "テンプレート設定・入出力",
  menuName: "名前",
  menuNamePlaceholder: "テンプレート名",
  menuUrl: "対象 URL メモ",
  menuUrlPlaceholder: "例: intranet.example.com/register",
  menuLanguage: "言語 / Language",
  langAuto: "自動 (ブラウザ言語)",
  exportTemplates: "⇩ テンプレート書き出し (JSON)",
  importTemplates: "⇧ テンプレート読み込み (JSON)",
  copyDiagnostics: "🐞 匿名診断レポートをコピー",
  deleteTemplate: "現在のテンプレートを削除",
  step1Title: "文書を開く",
  step1Hint: "PDF・Word(.docx)・Excel(.xlsx)・CSVをドロップ、または「開く」を押してください",
  step2Title: "値を選択",
  step2Hint: "PDFは範囲ドラッグ、Word・Excel・CSVはセルをクリックすると自動でWeb欄選択が始まります",
  step3Title: "Web欄クリック＝即時入力",
  step3Hint: "Webページの入力欄を1回クリックすると紐付けと同時に値が入力されます",
  step3BatchHint: "すべての欄が紐付け済みです — 「自動入力 (Alt+Shift+F)」で一括入力できます",
  stepNextPrefix: "次へ: {hint}",
  stepAllDone: "完了！Webページ上で入力内容を確認してから手動で送信してください。",
  noDocument: "文書なし",
  openBtn: "開く",
  dropTitle: "ここに文書をドラッグ＆ドロップ（複数可）",
  dropFormats: "PDF · Word(.docx) · HWP(.hwpx/.hwp) · Excel(.xlsx) · CSV",
  openEmptyBtn: "文書を開く",
  localPrivacy: "ファイルはPC外へ一切送信されません（100%ローカル）",
  fieldsTitle: "フィールド対応",
  autoPickLabel: "即時入力",
  autoPickTitle: "値を選択後すぐにWeb欄選択を開始し、クリックと同時に自動入力します",
  linkedCount: "紐付け {linked}/{total}",
  emptyFieldsTitleLoaded: "フィールドがありません",
  emptyFieldsTitleEmpty: "先に文書を開いてください",
  emptyFieldsHintLoaded: "上の文書で範囲をドラッグするか表のセルをクリックすると追加されます。",
  emptyFieldsHintEmpty: "上のビューアに文書をドロップするか「開く」を押してください。",
  labelPlaceholder: "ラベル",
  transformTitle: "前処理",
  transform_trim: "空白整理",
  transform_digits_only: "数字のみ",
  transform_no_spaces: "空白削除",
  transform_date_iso: "日付 YYYY-MM-DD",
  transform_split_1: "分割 1 (先頭)",
  transform_split_2: "分割 2 (中央)",
  transform_split_3: "分割 3 (末尾)",
  status_ready: "準備完了",
  status_empty_text: "抽出値なし",
  status_no_selector: "未接続",
  status_page_out_of_range: "範囲外",
  status_source_mismatch: "形式不一致",
  previewEmptyDoc: "文書を開くと抽出プレビューが表示されます",
  previewEmptyVal: "(空)",
  noTarget: "未接続のWeb欄",
  pickStart: "🎯 Web欄を選択",
  pickAgain: "再選択",
  pickActive: "選択中… ESC",
  duplicateFieldTitle: "同じ位置を複製（分割入力欄用）",
  autoFillLabel: "文書切替時に自動入力",
  autoFillTitle: "◀/▶で別文書に切り替えると紐付け済みWeb欄へ自動で値を反映します",
  queueProgress: "文書 {pos}/{total} · 完了 {filled}",
  runFillBtn: "自動入力",
  undoBtn: "↶ 元に戻す",
  grantAccessDefault: "このサイトへのアクセスを許可",
  grantAccessHost: "{host} のみ許可",
  grantAccessFile: "ローカルファイル(file://)を許可",
  initReady: "① PDF・Word・Excel・CSV文書を1つ以上ドロップして開始してください",
  statusUrlMismatch: "現在のページがテンプレートURL(\"{pattern}\")と異なるため自動入力をスキップしました — 必要なら手動で「自動入力」を押してください",
  statusUrlSwitched: "現在のURLに一致するテンプレート「{name}」へ自動切替しました",
  statusNeedFields: "先に文書内の値位置を指定してフィールドを追加してください",
  statusNeedDoc: "先に文書(PDF・Word・Excel・CSV)を読み込んでください",
  statusNoReadyFields: "入力可能なフィールドがありません（Web欄接続・抽出値を確認）",
  statusFillDone: "{count}件を入力完了",
  statusFillSkipped: "スキップ {count} ({labels})",
  statusFillMissing: "欄なし: {labels}",
  statusFillFailed: "失敗: {details}",
  statusFillFooter: "内容を確認のうえ手動で送信してください。",
  statusUndoDone: "{count}件の欄を元の値に戻しました",
  statusUndoNone: "元に戻す自動入力がありません",
  statusPickPrompt: "Webページ上の入力欄（またはラベル）をクリックすると即座に入力されます · ESCで中止",
  statusPickCancelled: "Web欄選択をキャンセルしました",
  statusPickCancelledReason: "選択キャンセル: {reason}",
  statusAccessGranted: "{origin} へのアクセスを許可しました。もう一度お試しください。",
  statusAccessDenied: "アクセス権限が拒否されました",
  statusLangChanged: "表示言語を {lang} に変更しました",
  statusDiagnosticsCopied: "匿名診断レポートをコピーしました（文書内容・個人情報は除外）— 不具合報告に貼り付けてください",
  confirmDeleteTemplate: "テンプレート「{name}」を削除しますか？",
  pickerBanner: "🎯 自動入力する欄をクリックしてください (ESC: キャンセル)",
  pickerBlockedPassword: "⚠️ パスワード欄はセキュリティ上、自動入力できません",
  pickerBlockedDisabled: "⚠️ 無効(disabled)な欄には自動入力できません",
  pickerBlockedReadonly: "⚠️ 読み取り専用(readonly)欄には自動入力できません",
};

const ZH_CN: Dict = {
  templateLabel: "模板",
  newTemplateTitle: "新建模板",
  moreMenuTitle: "模板设置与导入/导出",
  menuName: "名称",
  menuNamePlaceholder: "模板名称",
  menuUrl: "目标 URL 匹配",
  menuUrlPlaceholder: "例: intranet.example.com/register",
  menuLanguage: "语言 / Language",
  langAuto: "自动 (跟随浏览器)",
  exportTemplates: "⇩ 导出模板 (JSON)",
  importTemplates: "⇧ 导入模板 (JSON)",
  copyDiagnostics: "🐞 复制匿名诊断报告",
  deleteTemplate: "删除当前模板",
  step1Title: "打开文档",
  step1Hint: "拖入 PDF、Word(.docx)、Excel(.xlsx) 或 CSV，或点击“打开”",
  step2Title: "选择内容",
  step2Hint: "PDF 拖动框选区域，Word/Excel/CSV 点击单元格即可自动进入网页取框",
  step3Title: "点击网页框 = 即时填写",
  step3Hint: "在左侧网页点击目标输入框，绑定并立即填入提取值",
  step3BatchHint: "所有字段已绑定 — 点击“自动填写 (Alt+Shift+F)”一键填完",
  stepNextPrefix: "下一步：{hint}",
  stepAllDone: "完成！请在网页核对内容后手动提交。",
  noDocument: "未打开文档",
  openBtn: "打开",
  dropTitle: "将文档拖放到此处（支持多文件）",
  dropFormats: "PDF · Word(.docx) · HWP(.hwpx/.hwp) · Excel(.xlsx) · CSV",
  openEmptyBtn: "打开文档",
  localPrivacy: "所有文件仅在本地处理，绝不上传至外部服务器",
  fieldsTitle: "字段映射",
  autoPickLabel: "即时填写",
  autoPickTitle: "选取文档内容后自动开启网页取框，点击网页输入框即刻填入",
  linkedCount: "已绑定 {linked}/{total}",
  emptyFieldsTitleLoaded: "暂无字段",
  emptyFieldsTitleEmpty: "请先打开文档",
  emptyFieldsHintLoaded: "在上方 PDF 框选区域或点击表格单元格即可添加字段。",
  emptyFieldsHintEmpty: "将文档拖入上方预览区或点击“打开”。",
  labelPlaceholder: "字段名",
  transformTitle: "格式化",
  transform_trim: "清理空格",
  transform_digits_only: "仅保留数字",
  transform_no_spaces: "去除空格",
  transform_date_iso: "日期 YYYY-MM-DD",
  transform_split_1: "分段 1 (前段)",
  transform_split_2: "分段 2 (中段)",
  transform_split_3: "分段 3 (后段)",
  status_ready: "就绪",
  status_empty_text: "无提取文本",
  status_no_selector: "未绑定网页框",
  status_page_out_of_range: "超出范围",
  status_source_mismatch: "文档类型不匹配",
  previewEmptyDoc: "打开文档后将显示提取预览",
  previewEmptyVal: "(空)",
  noTarget: "未绑定网页输入框",
  pickStart: "🎯 选取网页框",
  pickAgain: "重新选取",
  pickActive: "选取中… ESC",
  duplicateFieldTitle: "复制同位置字段（用于分段输入框）",
  autoFillLabel: "切换文档时自动填写",
  autoFillTitle: "使用 ◀/▶ 切换文档时自动将值填入已绑定的网页表单",
  queueProgress: "文档 {pos}/{total} · 已填 {filled}",
  runFillBtn: "自动填写",
  undoBtn: "↶ 撤销",
  grantAccessDefault: "允许访问此网站",
  grantAccessHost: "仅允许访问 {host}",
  grantAccessFile: "允许访问本地文件 (file://)",
  initReady: "① 拖入一个或多个 PDF、Word、Excel、CSV 文档开始使用",
  statusUrlMismatch: "当前页面与模板 URL (\"{pattern}\") 不匹配，已跳过自动填写 — 如确认无误请手动点击“自动填写”",
  statusUrlSwitched: "已根据当前网址自动切换至模板“{name}”",
  statusNeedFields: "请先在文档中选取内容以添加字段",
  statusNeedDoc: "请先加载文档 (PDF、Word、Excel、CSV)",
  statusNoReadyFields: "没有可填写的字段（请检查绑定与提取值）",
  statusFillDone: "已填写 {count} 项",
  statusFillSkipped: "跳过 {count} ({labels})",
  statusFillMissing: "未找到输入框: {labels}",
  statusFillFailed: "失败: {details}",
  statusFillFooter: "请核对无误后再手动提交。",
  statusUndoDone: "已将 {count} 个输入框恢复为原值",
  statusUndoNone: "没有可撤销的自动填写记录",
  statusPickPrompt: "点击左侧网页中的输入框（或标签）即可绑定并填写 · 按 ESC 取消",
  statusPickCancelled: "已取消网页取框",
  statusPickCancelledReason: "已取消取框：{reason}",
  statusAccessGranted: "已授权访问 {origin}，请重试。",
  statusAccessDenied: "网站访问权限被拒绝",
  statusLangChanged: "界面语言已切换为 {lang}",
  statusDiagnosticsCopied: "已复制匿名诊断报告（不含任何文档内容或隐私）— 可直接粘贴用于问题反馈",
  confirmDeleteTemplate: "确定删除模板“{name}”吗？",
  pickerBanner: "🎯 请点击要自动填写的网页输入框 (按 ESC 取消)",
  pickerBlockedPassword: "⚠️ 出于安全考虑，不支持自动填写密码框",
  pickerBlockedDisabled: "⚠️ 无法填写已禁用 (disabled) 的输入框",
  pickerBlockedReadonly: "⚠️ 无法填写只读 (readonly) 输入框",
};

const DICTS: Record<SupportedLocale, Dict> = {
  ko: KO,
  en: EN,
  ja: JA,
  zh_CN: ZH_CN,
};

let activeLocale: SupportedLocale = detectBrowserLocale();

export function getLocale(): SupportedLocale {
  return activeLocale;
}

export function setLocale(locale: SupportedLocale): void {
  activeLocale = locale;
}

export function setLocalePref(pref: LocalePref): SupportedLocale {
  activeLocale = resolveLocale(pref);
  return activeLocale;
}

export function t(key: I18nKey, vars?: Record<string, string | number>, locale: SupportedLocale = activeLocale): string {
  let text = DICTS[locale][key] ?? KO[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      const replacement = String(v);
      text = text.replaceAll(`{${k}}`, () => replacement);
    }
  }
  return text;
}
