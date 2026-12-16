/**
 * 뷰어 확대/축소 계산 (DOM 비의존 순수 로직).
 * 줌은 "뷰어 폭에 맞춘 크기" 대비 배율이며 MIN_ZOOM~MAX_ZOOM 으로 제한한다.
 */
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3.5;
export const DEFAULT_ZOOM = 1;
/** −/+ 버튼이 거치는 단계 */
export const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.5];
/** Ctrl+드래그: 100px 이동마다 약 e^(100*k) 배 */
const DRAG_SENSITIVITY = 0.006;
/** Ctrl+휠: deltaY 100 (마우스 한 칸) 마다 약 e^(100*k) 배 */
const WHEEL_SENSITIVITY = 0.0015;
/** 트랙패드의 아주 큰 delta 한 번이 급격히 튀지 않게 제한 */
const MAX_WHEEL_DELTA = 240;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Ctrl+드래그 줌: 위쪽(dy<0)·오른쪽(dx>0)으로 끌면 확대, 아래·왼쪽이면 축소.
 * 시작 시점 줌을 기준으로 누적 이동량을 지수로 바꿔 부드럽게 변한다.
 */
export function zoomFromDrag(startZoom: number, dx: number, dy: number): number {
  return clampZoom(startZoom * Math.exp((dx - dy) * DRAG_SENSITIVITY));
}

/** Ctrl+휠 줌: 휠을 위로(deltaY<0) 굴리면 확대 */
export function zoomFromWheel(zoom: number, deltaY: number): number {
  const delta = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, deltaY));
  return clampZoom(zoom * Math.exp(-delta * WHEEL_SENSITIVITY));
}

/** 버튼 줌: 현재 값에서 다음(dir=1)/이전(dir=-1) 단계로 이동 (연속 줌 값 사이에서도 자연스럽게) */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const eps = 1e-6;
  const next = dir > 0 ? ZOOM_STEPS.find((s) => s > zoom + eps) : [...ZOOM_STEPS].reverse().find((s) => s < zoom - eps);
  return clampZoom(next ?? zoom);
}

export const formatZoom = (zoom: number): string => `${Math.round(zoom * 100)}%`;
