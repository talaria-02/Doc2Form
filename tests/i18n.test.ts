// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseBoolean } from "../src/content/injector";
import { ElementPicker, findBlockedReason } from "../src/content/picker";
import { toIsoDate, toIsoTime } from "../src/core/postprocess";
import { describeStatus } from "../src/core/preview";
import {
  SUPPORTED_LOCALES,
  normalizeBrowserLocale,
  setLocale,
  t,
  type I18nKey,
} from "../src/shared/i18n";
import { loadPanelPrefs, savePanelPrefs, type StorageAreaLike } from "../src/shared/storage";
import { computeSteps } from "../src/sidepanel/panel_logic";

afterEach(() => {
  setLocale("ko");
  document.body.innerHTML = "";
});

describe("i18n — 로캘 감지 · 번역 · 실시간 전환", () => {
  it("브라우저 언어 코드를 4개 지원 로캘(ko, en, ja, zh_CN)로 정규화한다", () => {
    expect(normalizeBrowserLocale("ko-KR")).toBe("ko");
    expect(normalizeBrowserLocale("ja")).toBe("ja");
    expect(normalizeBrowserLocale("ja-JP")).toBe("ja");
    expect(normalizeBrowserLocale("zh-CN")).toBe("zh_CN");
    expect(normalizeBrowserLocale("zh_TW")).toBe("zh_CN");
    expect(normalizeBrowserLocale("en-US")).toBe("en");
    expect(normalizeBrowserLocale("fr-FR")).toBe("en");
    expect(normalizeBrowserLocale(undefined)).toBe("en");
  });

  it("4개 로캘 모두 핵심 키와 변수 치환({count}, {host})이 비어 있지 않다", () => {
    const sampleKeys: I18nKey[] = [
      "templateLabel",
      "runFillBtn",
      "pickerBanner",
      "transform_split_1",
      "status_ready",
      "localPrivacy",
    ];
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of sampleKeys) {
        expect(t(key, undefined, locale).trim().length, `${locale}.${key}`).toBeGreaterThan(0);
      }
      expect(t("statusFillDone", { count: 5 }, locale)).toContain("5");
      expect(t("grantAccessHost", { host: "ktr.or.kr" }, locale)).toContain("ktr.or.kr");
    }
  });

  it("언어 전환 시 단계 안내·상태 배지·피커 배너가 즉시 전환된다", () => {
    setLocale("en");
    expect(computeSteps({ pdfLoaded: false, fields: [], filled: false })[0]?.title).toBe("Load document");
    expect(describeStatus("ready")).toBe("Ready");

    document.body.innerHTML = `<input id="pw" type="password" />`;
    const picker = new ElementPicker(document, () => undefined, "ja");
    picker.start();
    expect(document.getElementById("__pdf_autofill_picker_banner__")?.textContent).toContain("自動入力");
    expect(findBlockedReason(document.getElementById("pw"), "zh_CN")).toContain("密码");
    picker.cancel();
  });

  it("public/_locales 4개 messages.json 과 manifest.json 의 __MSG_*__ 키가 모두 일치한다", () => {
    const root = resolve(__dirname, "..");
    const manifestRaw = readFileSync(resolve(root, "public/manifest.json"), "utf8");
    const manifest = JSON.parse(manifestRaw);
    expect(manifest.default_locale).toBe("en");

    const msgKeys = [...manifestRaw.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)].map((m) => m[1]!);
    expect(msgKeys.length).toBeGreaterThan(0);

    for (const locale of SUPPORTED_LOCALES) {
      const msgs = JSON.parse(readFileSync(resolve(root, `public/_locales/${locale}/messages.json`), "utf8"));
      for (const key of msgKeys) {
        expect(typeof msgs[key]?.message, `${locale}:${key}`).toBe("string");
        expect(msgs[key].message.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("PanelPrefs.locale 저장·복원 및 구버전(locale 누락) 하위 호환을 보장한다", async () => {
    const store: Record<string, unknown> = { panelPrefs: { autoPick: false, autoFillOnLoad: true } };
    const area: StorageAreaLike = {
      get: async (k) => ({ [k]: store[k] }),
      set: async (items) => {
        Object.assign(store, items);
      },
    };
    const legacy = await loadPanelPrefs(area);
    expect(legacy).toEqual({ autoPick: false, autoFillOnLoad: true, locale: "auto" });

    await savePanelPrefs(area, { autoPick: true, autoFillOnLoad: true, locale: "ja" });
    expect(await loadPanelPrefs(area)).toEqual({ autoPick: true, autoFillOnLoad: true, locale: "ja" });
  });
});

describe("다국어 문서 값 보정 (한·영·일·중 날짜/시간/체크박스)", () => {
  it("일본어·중국어·영어 날짜를 YYYY-MM-DD 로 정규화한다", () => {
    expect(toIsoDate("2026年12月14日")).toBe("2026-12-14");
    expect(toIsoDate("Dec 14, 2026")).toBe("2026-12-14");
    expect(toIsoDate("December 5, 2026")).toBe("2026-12-05");
    expect(toIsoDate("14 Dec 2026")).toBe("2026-12-14");
  });

  it("일본어·중국어 오전/오후 시간을 24시간 HH:MM 으로 정규화한다", () => {
    expect(toIsoTime("午前 4:06")).toBe("04:06");
    expect(toIsoTime("午後 2時30分")).toBe("14:30");
    expect(toIsoTime("上午 9点05分")).toBe("09:05");
    expect(toIsoTime("下午 3点45分")).toBe("15:45");
  });

  it("일본어·중국어 체크박스 불리언 단어를 인식한다", () => {
    expect(parseBoolean("はい")).toBe(true);
    expect(parseBoolean("いいえ")).toBe(false);
    expect(parseBoolean("是")).toBe(true);
    expect(parseBoolean("否")).toBe(false);
  });
});
