/** scripts/doc_fixtures.mjs 타입 선언 (테스트에서 strict 타입 검사용) */
export type SampleRow = readonly [label: string, value: string];

export declare const SAMPLE_TITLE: string;
export declare const SAMPLE_FOOTER: string;
export declare const SAMPLE_ROWS: readonly SampleRow[];
export declare const SAMPLE_ROWS_ALT: readonly SampleRow[];
export declare const HWP_FLAGS: { readonly compressed: number; readonly password: number; readonly distribution: number };

export declare function buildDocxXml(rows?: readonly SampleRow[], title?: string, footer?: string): string;
export declare function buildDocx(rows?: readonly SampleRow[], title?: string, footer?: string): Uint8Array;
export declare function buildHwpxSectionXml(rows?: readonly SampleRow[], title?: string, footer?: string): string;
export declare function buildHwpx(rows?: readonly SampleRow[], title?: string, footer?: string): Uint8Array;
export declare function buildHwpSection(rows?: readonly SampleRow[], title?: string, footer?: string): Uint8Array;
export declare function buildHwp(options?: { flags?: number; rows?: readonly SampleRow[]; title?: string; footer?: string }): Uint8Array;
export declare function buildCfb(streams: readonly { path: string; data: Uint8Array }[]): Uint8Array;
export type XlsxCellInput =
  | string
  | { type: "n"; value: number; style?: number }
  | { type: "inlineStr"; value: string }
  | { type: "b"; value: boolean };
export interface XlsxSheetInput {
  name: string;
  rows: readonly (readonly XlsxCellInput[])[];
}
export declare function buildXlsx(
  rowsOrSheets?: readonly (readonly XlsxCellInput[])[] | readonly XlsxSheetInput[],
  sheetName?: string,
): Uint8Array;
export declare function buildCsv(rows?: readonly (readonly string[])[], delimiter?: "," | "\t"): Uint8Array;
