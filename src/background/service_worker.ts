/**
 * Service Worker: 아이콘 클릭 시 Side Panel 열기 + 단축키(Alt+Shift+F) 중계.
 * INV-1: 네트워크 호출 없음.
 */
import type { RunAutofillCommand } from "../shared/messages";

const RUN_AUTOFILL = "run-autofill";

function enablePanelOnActionClick(): void {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error: unknown) => {
    console.error("[pdf-autofill] setPanelBehavior 실패", error);
  });
}

chrome.runtime.onInstalled.addListener(enablePanelOnActionClick);
chrome.runtime.onStartup.addListener(enablePanelOnActionClick);

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== RUN_AUTOFILL) return;
  // sidePanel.open 은 사용자 제스처가 필요하므로 await 이전에 동기적으로 호출한다.
  // 이미 열려 있으면 그대로 유지되고, 닫혀 있었다면 이번 입력은 패널을 여는 것으로 끝난다(PDF 를 먼저 불러와야 함).
  if (tab?.windowId !== undefined) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => {
      console.error("[pdf-autofill] Side Panel 열기 실패", error);
    });
  }
  const message: RunAutofillCommand = { type: "RUN_AUTOFILL_COMMAND" };
  chrome.runtime.sendMessage(message).catch(() => {
    // 패널이 방금 열려 아직 수신자가 없는 경우 — 무시
  });
});
