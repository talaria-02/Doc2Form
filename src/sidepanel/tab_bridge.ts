/**
 * Side Panel → 활성 탭 Content Script 통신 (최상위 프레임 + 동일 출처·허용된 iframe 지원).
 * activeTab + chrome.scripting.executeScript(allFrames: true) 온디맨드 주입을 기본으로 하고,
 * 접근 권한이 없으면 사용자 클릭으로 현재 사이트 Origin 1개(최소 권한)만 요청한다.
 */
import { CONTENT_SCRIPT_FILE, type ContentRequest, type FillResponse, type PingResponse, type UndoResponse } from "../shared/messages";
import type { FillItem } from "../shared/types";

export class TabAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TabAccessError";
  }
}

export interface ActiveTabInfo {
  id: number;
  url?: string;
}

export async function getActiveTabInfo(): Promise<ActiveTabInfo> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) throw new TabAccessError("활성 탭을 찾을 수 없습니다");
  return { id: tab.id, url: tab.url };
}

export async function getActiveTabId(): Promise<number> {
  return (await getActiveTabInfo()).id;
}

export const ALL_FRAMES_TIMEOUT_MS = 350;

/**
 * 탭의 최상위 프레임(0)을 먼저 즉시 주입하고, 하위 iframe(allFrames: true)은 짧은 타임아웃 내에서만 병합한다.
 * Chromium 의 `allFrames: true` 는 아직 스크롤되지 않은 `<iframe loading="lazy">` 가 있으면
 * Promise 가 영원히 멈추는 문제가 있으므로, 메인 프레임 주입과 타임아웃 가드로 hang 을 원천 차단한다.
 */
export async function resolveFrameIdsWithTimeout(
  injectTopFrame: () => Promise<void>,
  injectAllFrames: () => Promise<number[]>,
  timeoutMs = ALL_FRAMES_TIMEOUT_MS,
): Promise<number[]> {
  await injectTopFrame();
  const ids = new Set<number>([0]);
  const extra = await Promise.race<number[]>([
    injectAllFrames().catch(() => [0]),
    new Promise<number[]>((resolve) => setTimeout(() => resolve([0]), timeoutMs)),
  ]);
  for (const id of extra) {
    if (typeof id === "number") ids.add(id);
  }
  return Array.from(ids).sort((a, b) => a - b);
}

/**
 * 탭의 최상위 프레임 및 접근 가능한 모든 로드된 iframe 에 content script 를 주입하고,
 * 주입에 성공한 frameId 목록(0 우선)을 반환한다.
 */
export async function ensureContentScript(tabId: number): Promise<number[]> {
  try {
    return await resolveFrameIdsWithTimeout(
      async () => {
        await chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          files: [CONTENT_SCRIPT_FILE],
        });
      },
      async () => {
        const results = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: [CONTENT_SCRIPT_FILE],
        });
        return results.map((r) => r.frameId).filter((id): id is number => typeof id === "number");
      },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TabAccessError(
      `이 페이지에 접근할 수 없습니다. 확장 아이콘/단축키로 다시 열거나 '이 사이트 접근 허용'을 눌러 주세요. (${detail})`,
    );
  }
}

async function sendToFrame<TResponse>(tabId: number, frameId: number, request: ContentRequest): Promise<TResponse> {
  const response: unknown = await chrome.tabs.sendMessage(tabId, request, { frameId });
  if (typeof response === "object" && response !== null && "error" in response) {
    throw new Error(String((response as { error: unknown }).error));
  }
  return response as TResponse;
}

/**
 * 여러 프레임(최상위 + iframe)에 걸쳐 FILL_FIELDS 를 순차 실행·집계한다 (Chrome 비의존 순수 로직).
 * 앞 프레임에서 찾지 못한(missingSelectors) 항목만 다음 프레임으로 전달하여 중복 주입을 막는다.
 */
export async function fillAcrossFrames(
  items: readonly FillItem[],
  frameIds: readonly number[],
  dispatchFrame: (frameId: number, remaining: FillItem[]) => Promise<FillResponse>,
): Promise<FillResponse> {
  let remaining: FillItem[] = [...items];
  let filledCount = 0;
  let canUndo = false;
  const failedFields: FillResponse["failedFields"] = [];
  const itemByFieldId = new Map(items.map((item) => [item.fieldId, item]));
  let lastMissing: FillResponse["missingSelectors"] = items.map((i) => ({
    fieldId: i.fieldId,
    label: i.label,
    selector: i.selector,
  }));

  for (const frameId of frameIds) {
    if (remaining.length === 0) break;
    let res: FillResponse;
    try {
      res = await dispatchFrame(frameId, remaining);
    } catch {
      // 일부 iframe 이 닫혔거나 통신 불가여도 나머지 프레임은 계속 시도
      continue;
    }
    filledCount += res.filledCount;
    if (res.canUndo) canUndo = true;
    failedFields.push(...res.failedFields);
    lastMissing = res.missingSelectors;
    remaining = res.missingSelectors
      .map((m) => itemByFieldId.get(m.fieldId))
      .filter((item): item is FillItem => item !== undefined);
  }

  return {
    filledCount,
    missingSelectors: lastMissing,
    failedFields,
    canUndo,
  };
}

export async function sendToTab<TResponse>(tabId: number, request: ContentRequest): Promise<TResponse> {
  const frameIds = await ensureContentScript(tabId);
  if (request.type === "START_PICKER" || request.type === "CANCEL_PICKER") {
    const settled = await Promise.allSettled(frameIds.map((fid) => sendToFrame(tabId, fid, request)));
    const ok = settled.find((s): s is PromiseFulfilledResult<unknown> => s.status === "fulfilled");
    if (!ok) {
      const firstErr = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
      throw firstErr?.reason ?? new Error("탭 프레임과 통신하지 못했습니다");
    }
    return ok.value as TResponse;
  }
  if (request.type === "UNDO_LAST_FILL") {
    const settled = await Promise.allSettled(
      frameIds.map((fid) => sendToFrame<UndoResponse>(tabId, fid, request)),
    );
    let restoredCount = 0;
    for (const s of settled) {
      if (s.status === "fulfilled" && typeof s.value?.restoredCount === "number") {
        restoredCount += s.value.restoredCount;
      }
    }
    return { restoredCount } as TResponse;
  }
  if (request.type === "FILL_FIELDS") {
    // H-4: 하위 iframe 으로 넘길 때 최상위 프레임의 출처(origin)를 조회해 동일 출처 프레임에만 주입한다
    let expectedOrigin = request.expectedOrigin;
    if (!expectedOrigin && frameIds.length > 1) {
      const ping = await sendToFrame<PingResponse>(tabId, 0, { type: "PING" }).catch(() => null);
      if (ping?.origin && ping.origin !== "null") expectedOrigin = ping.origin;
    }
    const merged = await fillAcrossFrames(request.items, frameIds, (fid, remaining) =>
      sendToFrame<FillResponse>(tabId, fid, {
        type: "FILL_FIELDS",
        items: remaining,
        ...(fid !== 0 && expectedOrigin ? { expectedOrigin } : {}),
      }),
    );
    return merged as TResponse;
  }
  return sendToFrame<TResponse>(tabId, frameIds[0] ?? 0, request);
}

/**
 * 버튼 클릭 핸들러에서 await 이전에 동기적으로 호출해야 사용자 제스처로 인정된다.
 * H-4 최소 권한 원칙: 단일 사이트 Origin 패턴(예: https://example.com/*)이 확보된 경우에만 요청하며,
 * 전체 인터넷(*:\/\/*\/*) 와일드카드 권한으로는 절대 폴백하지 않는다.
 */
export function requestSiteAccess(originPattern: string | null): Promise<boolean> {
  if (!originPattern) return Promise.resolve(false);
  return chrome.permissions.request({ origins: [originPattern] });
}
