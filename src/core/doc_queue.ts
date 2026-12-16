/**
 * 다중 문서 일괄 큐 순수 로직 (DOM/Chrome 비의존).
 * 여러 PDF·Word·한글 파일을 한꺼번에 올려두고 이전/다음 화살표로 순차 이동하며 처리 상태를 추적한다.
 */

export type QueueItemStatus = "pending" | "loaded" | "filled" | "error";

export interface NamedFileLike {
  readonly name: string;
}

export interface DocQueueItem<TFile extends NamedFileLike = File> {
  readonly id: string;
  readonly name: string;
  readonly file: TFile;
  readonly status: QueueItemStatus;
  readonly filledCount?: number;
  readonly error?: string;
}

export interface DocQueueState<TFile extends NamedFileLike = File> {
  readonly items: readonly DocQueueItem<TFile>[];
  readonly currentIndex: number;
}

const naturalCompare = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export function createQueue<TFile extends NamedFileLike = File>(): DocQueueState<TFile> {
  return { items: [], currentIndex: -1 };
}

export function currentQueueItem<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
): DocQueueItem<TFile> | null {
  if (state.currentIndex < 0 || state.currentIndex >= state.items.length) return null;
  return state.items[state.currentIndex] ?? null;
}

/**
 * 파일 목록을 큐에 등록한다.
 * - mode="replace": 기존 큐를 비우고 새 파일들을 자연어 숫자 순(sample_2 < sample_10)으로 정렬해 0번을 선택
 * - mode="append": 기존 큐 뒤에 새 파일들을 추가(같은 이름 파일은 새 파일로 교체하고 상태를 pending 으로 초기화)
 */
export function enqueueFiles<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
  files: readonly TFile[],
  mode: "replace" | "append",
  nextId: (index: number) => string,
): DocQueueState<TFile> {
  if (files.length === 0) return state;
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name));

  if (mode === "replace" || state.items.length === 0) {
    const seen = new Set<string>();
    const items: DocQueueItem<TFile>[] = [];
    for (const file of sorted) {
      if (seen.has(file.name)) continue;
      seen.add(file.name);
      items.push({ id: nextId(items.length), name: file.name, file, status: "pending" });
    }
    return { items, currentIndex: items.length > 0 ? 0 : -1 };
  }

  const nextItems = [...state.items];
  for (const file of sorted) {
    const existingIdx = nextItems.findIndex((item) => item.name === file.name);
    if (existingIdx >= 0) {
      const prev = nextItems[existingIdx]!;
      nextItems[existingIdx] = { id: prev.id, name: file.name, file, status: "pending" };
    } else {
      nextItems.push({ id: nextId(nextItems.length), name: file.name, file, status: "pending" });
    }
  }
  const currentIndex = state.currentIndex >= 0 ? state.currentIndex : 0;
  return { items: nextItems, currentIndex };
}

export function stepQueue<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
  delta: number,
): DocQueueState<TFile> {
  if (state.items.length === 0) return state;
  const nextIndex = Math.min(state.items.length - 1, Math.max(0, state.currentIndex + delta));
  if (nextIndex === state.currentIndex) return state;
  return { ...state, currentIndex: nextIndex };
}

export function selectQueueIndex<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
  index: number,
): DocQueueState<TFile> {
  if (index < 0 || index >= state.items.length || index === state.currentIndex) return state;
  return { ...state, currentIndex: index };
}

export function removeQueueItem<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
  index: number,
): DocQueueState<TFile> {
  if (index < 0 || index >= state.items.length) return state;
  const items = state.items.filter((_, i) => i !== index);
  if (items.length === 0) return { items: [], currentIndex: -1 };
  let currentIndex = state.currentIndex;
  if (index < currentIndex) currentIndex -= 1;
  else if (currentIndex >= items.length) currentIndex = items.length - 1;
  return { items, currentIndex };
}

export function markQueueItem<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
  id: string,
  patch: { status: QueueItemStatus; filledCount?: number; error?: string },
): DocQueueState<TFile> {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return {
      id: item.id,
      name: item.name,
      file: item.file,
      status: patch.status,
      ...(patch.filledCount !== undefined ? { filledCount: patch.filledCount } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
    };
  });
  return changed ? { ...state, items } : state;
}

export function queueProgress<TFile extends NamedFileLike>(
  state: DocQueueState<TFile>,
): { total: number; filled: number; position: number } {
  const filled = state.items.filter((i) => i.status === "filled").length;
  return {
    total: state.items.length,
    filled,
    position: state.currentIndex >= 0 ? state.currentIndex + 1 : 0,
  };
}
