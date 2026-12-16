/**
 * 필드별 전처리. 해석이 불가능한 입력은 추측하지 않고(무환각) 정리된 원문을 돌려준다.
 */
import type { TransformKind } from "../shared/types";

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** 숫자 토큰(선행 음수 부호, 숫자 사이의 . - 구분자 포함)만 이어 붙인다. "Tel. 02-1234" → "02-1234" */
export function digitsOnly(text: string): string {
  return (text.match(/-?\d+(?:[.\-]\d+)*/g) ?? []).join("");
}

export function removeSpaces(text: string): string {
  return text.replace(/\s+/g, "");
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

const DATE_PATTERNS: readonly RegExp[] = [
  // 2026. 12. 14 / 2026-12-14 / 2026/12/14 / 2026년 12월 14일 / 2026年12月14日
  /(?<![\d\-])(\d{4})\s*(?:[.\-/]|년|年)\s*(\d{1,2})\s*(?:[.\-/]|월|月)\s*(\d{1,2})(?!\d)\s*(?:일|日|\.)?/,
  // 20261214
  /(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/,
];

const EN_MONTHS: Readonly<Record<string, number>> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const EN_MDY_RE = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i;
const EN_DMY_RE = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/i;

/** 날짜를 YYYY-MM-DD 로 정규화 (한·일·중·영문 날짜 지원). 인식 실패 시 null */
export function toIsoDate(text: string): string | null {
  for (const pattern of DATE_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (isValidDate(year, month, day)) return `${year}-${pad2(month)}-${pad2(day)}`;
  }
  const mdy = EN_MDY_RE.exec(text);
  if (mdy) {
    const month = EN_MONTHS[mdy[1]!.toLowerCase()];
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month && isValidDate(year, month, day)) return `${year}-${pad2(month)}-${pad2(day)}`;
  }
  const dmy = EN_DMY_RE.exec(text);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = EN_MONTHS[dmy[2]!.toLowerCase()];
    const year = Number(dmy[3]);
    if (month && isValidDate(year, month, day)) return `${year}-${pad2(month)}-${pad2(day)}`;
  }
  return null;
}

/**
 * <input type="number"> 용 유효 실수 추출. 천단위 콤마·공백·단위를 걷어내고 숫자 토큰이 정확히 1개일 때만 반환.
 * "523.4 MPa" → "523.4", "1,234.5" → "1234.5", "-12 ℃" → "-12".
 * 숫자 토큰이 0개이거나 여러 개("02-1234-5678")면 어느 것인지 추측하지 않고 null (무환각).
 */
export function toNumberString(text: string): string | null {
  const unGrouped = text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  // 하이픈은 앞이 글자/숫자/점이 아닐 때만 음수 부호로 본다 ("Grade-3" 의 '-' 는 부호 아님)
  const tokens = unGrouped.match(/(?:(?<![\w.])-)?\d+(?:\.\d+)?/g) ?? [];
  return tokens.length === 1 ? (tokens[0] ?? null) : null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const PLAIN_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

function to24Hour(hour: number, meridiem: string | undefined): number | null {
  if (!meridiem) return hour >= 0 && hour <= 23 ? hour : null;
  const m = meridiem.toLowerCase();
  if (hour < 1 || hour > 12) return null;
  if (m === "오전" || m === "午前" || m === "上午" || m === "am") return hour === 12 ? 0 : hour;
  if (m === "오후" || m === "午後" || m === "下午" || m === "pm") return hour === 12 ? 12 : hour + 12;
  return null;
}

/**
 * <input type="time"> 용 24시간 HH:MM 정규화 (한·일·중·영문 오전/오후 지원).
 * "오전 04:06" → "04:06", "午後 2時30分" → "14:30", "下午 2点30分" → "14:30", "4:06 PM" → "16:06".
 * 시간으로 해석할 수 없으면 null (무환각).
 */
export function toIsoTime(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const patterns: readonly { re: RegExp; h: number; min: number; mer?: number }[] = [
    // 한/일/중 오전·오후 + 시/분 또는 :
    { re: /(오전|오후|午前|午後|上午|下午)\s*(\d{1,2})\s*(?:(?::|시|時|点|點)\s*(\d{1,2})\s*[분分]?|[시時点點])/, h: 2, min: 3, mer: 1 },
    // 4:06 PM / 12:15 AM
    { re: /(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)\b/i, h: 1, min: 2, mer: 3 },
    // AM 4:06 / PM 12:15
    { re: /\b(am|pm)\s*(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)/i, h: 2, min: 3, mer: 1 },
    // 14시 30분 / 14時30分 / 14点30分
    { re: /(?<!\d)(\d{1,2})\s*[시時点點](?:\s*(\d{1,2})\s*[분分]?)?/, h: 1, min: 2 },
    // 14:05 / 4:06
    { re: /(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)/, h: 1, min: 2 },
  ];
  for (const p of patterns) {
    const match = p.re.exec(trimmed);
    if (!match) continue;
    const rawHour = Number(match[p.h]);
    const minute = match[p.min] !== undefined ? Number(match[p.min]) : 0;
    const hour = to24Hour(rawHour, p.mer !== undefined ? match[p.mer] : undefined);
    if (hour !== null && minute >= 0 && minute <= 59) {
      return `${pad2(hour)}:${pad2(minute)}`;
    }
  }
  return null;
}

/**
 * 비텍스트 input type 에 맞춘 최종 값 보정 (주입기 fallback).
 * 이미 형식에 맞으면 그대로, 변환 가능하면 변환값, 불가능하면 null.
 */
export function coerceForInputType(type: string, value: string): string | null {
  if (type !== "date" && type !== "number" && type !== "time") return value;
  const trimmed = value.trim();
  if (trimmed === "") return "";
  if (type === "date") return ISO_DATE_RE.test(trimmed) ? trimmed : toIsoDate(trimmed);
  if (type === "time") return ISO_TIME_RE.test(trimmed) ? trimmed : toIsoTime(trimmed);
  return PLAIN_NUMBER_RE.test(trimmed) ? trimmed : toNumberString(trimmed);
}

/**
 * 한국형 쪼개진 입력칸(전화번호 3칸, 사업자번호 3칸, 이메일 2칸, 성적서번호 등)용 조각 추출.
 *  - 이메일(@ 포함): 이메일 토큰을 찾아 '@' 로 분할 (["user", "company.com"])
 *  - 하이픈 토큰(- 포함): 접두어("Tel. ", "전화: ")를 제외하고 하이픈 결합 토큰을 '-' 로 분할
 *  - 그 외: '/', '.', 공백으로 분할
 */
export function extractSplitPart(text: string, index: 0 | 1 | 2): string {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return "";
  const emailMatch = /[^\s@,;<>]+@[^\s@,;<>]+/.exec(cleaned);
  if (emailMatch) {
    const parts = emailMatch[0].split("@");
    return parts[index] ?? "";
  }
  const hyphenMatch = /[^\s-]+(?:-[^\s-]+)+/.exec(cleaned);
  if (hyphenMatch) {
    const parts = hyphenMatch[0].split("-");
    return parts[index] ?? "";
  }
  const parts = cleaned.split(/[/.\s]+/).filter(Boolean);
  return parts[index] ?? "";
}

export function applyTransform(text: string, kind: TransformKind): string {
  switch (kind) {
    case "trim":
      return normalizeWhitespace(text);
    case "digits_only":
      return digitsOnly(text);
    case "no_spaces":
      return removeSpaces(text);
    case "date_iso":
      return toIsoDate(text) ?? normalizeWhitespace(text);
    case "split_1":
      return extractSplitPart(text, 0);
    case "split_2":
      return extractSplitPart(text, 1);
    case "split_3":
      return extractSplitPart(text, 2);
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}
