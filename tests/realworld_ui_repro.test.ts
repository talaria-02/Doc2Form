// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { fillFields, fillFieldsAsync, injectValue, isFillableElement, undoSnapshot } from "../src/content/injector";
import { ElementPicker, findFillableTarget, type PickerResult } from "../src/content/picker";
import { coerceForInputType } from "../src/core/postprocess";
import { buildSelector, extractLabelAnchor } from "../src/core/selector";

beforeEach(() => {
  document.body.innerHTML = "";
});

/** Ant Design v5 Select 모사: 클릭 시 document.body 포털에 .ant-select-dropdown > [role="option"] 을 띄운다 */
function mountAntSelect(id: string, options: string[], initial = ""): {
  wrapper: HTMLElement;
  placeholder: HTMLElement;
  input: HTMLInputElement;
  selectedValue: () => string;
} {
  let current = initial;
  const host = document.createElement("div");
  host.innerHTML = `
    <div class="ant-form-item">
      <div class="ant-form-item-label"><label for="${id}" title="시험구분">시험구분</label></div>
      <div class="ant-select ant-select-outlined" data-testid="ant-select-${id}">
        <div class="ant-select-selector">
          <span class="ant-select-selection-wrap">
            <span class="ant-select-selection-search">
              <input id="${id}" type="search" role="combobox" aria-expanded="false" aria-haspopup="listbox" aria-controls="${id}_list" readonly class="ant-select-selection-search-input" />
            </span>
            <span class="ant-select-selection-placeholder">${initial || "선택하세요"}</span>
          </span>
        </div>
        <span class="ant-select-arrow"><svg><path d="M0 0"></path></svg></span>
      </div>
    </div>`;
  document.body.appendChild(host);

  const wrapper = host.querySelector<HTMLElement>(".ant-select")!;
  const selectorBox = host.querySelector<HTMLElement>(".ant-select-selector")!;
  const placeholder = host.querySelector<HTMLElement>(".ant-select-selection-placeholder")!;
  const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
  let popup: HTMLElement | null = null;

  const openPopup = (): void => {
    if (popup) return;
    input.setAttribute("aria-expanded", "true");
    popup = document.createElement("div");
    popup.className = "ant-select-dropdown";
    popup.innerHTML = `<div id="${id}_list" role="listbox">${options
      .map(
        (opt) =>
          `<div role="option" class="ant-select-item-option" aria-selected="${opt === current}"><div class="ant-select-item-option-content">${opt}</div></div>`,
      )
      .join("")}</div>`;
    popup.addEventListener("click", (e) => {
      const optEl = (e.target as Element).closest<HTMLElement>('[role="option"]');
      if (!optEl) return;
      current = (optEl.textContent ?? "").trim();
      placeholder.textContent = current;
      input.setAttribute("aria-expanded", "false");
      popup?.remove();
      popup = null;
    });
    document.body.appendChild(popup);
  };

  selectorBox.addEventListener("mousedown", openPopup);
  input.addEventListener("mousedown", openPopup);
  input.addEventListener("click", openPopup);

  return { wrapper, placeholder, input, selectedValue: () => current };
}

/** Material UI Select 모사: <div role="combobox" aria-haspopup="listbox"> 클릭 시 ul[role="listbox"] 포털 오픈 */
function mountMuiSelect(id: string, options: string[], initial = ""): {
  combobox: HTMLElement;
  nativeHidden: HTMLInputElement;
  selectedValue: () => string;
} {
  let current = initial;
  const host = document.createElement("div");
  host.innerHTML = `
    <div class="MuiFormControl-root">
      <label id="${id}-label">판정</label>
      <div class="MuiInputBase-root MuiOutlinedInput-root">
        <div tabindex="0" role="combobox" aria-expanded="false" aria-haspopup="listbox" aria-labelledby="${id}-label ${id}" id="${id}" class="MuiSelect-select">${initial || "선택"}</div>
        <input aria-hidden="true" tabindex="-1" class="MuiSelect-nativeInput" value="${initial}" />
      </div>
    </div>`;
  document.body.appendChild(host);

  const combobox = host.querySelector<HTMLElement>(`#${id}`)!;
  const nativeHidden = host.querySelector<HTMLInputElement>(".MuiSelect-nativeInput")!;
  let popup: HTMLElement | null = null;

  const openPopup = (): void => {
    if (popup) return;
    combobox.setAttribute("aria-expanded", "true");
    popup = document.createElement("div");
    popup.setAttribute("role", "presentation");
    popup.innerHTML = `<ul role="listbox">${options
      .map((opt) => `<li role="option" data-value="${opt}">${opt}</li>`)
      .join("")}</ul>`;
    popup.addEventListener("click", (e) => {
      const optEl = (e.target as Element).closest<HTMLElement>('[role="option"]');
      if (!optEl) return;
      current = (optEl.textContent ?? "").trim();
      combobox.textContent = current;
      nativeHidden.value = current;
      combobox.setAttribute("aria-expanded", "false");
      popup?.remove();
      popup = null;
    });
    document.body.appendChild(popup);
  };

  combobox.addEventListener("mousedown", openPopup);
  combobox.addEventListener("click", openPopup);

  return { combobox, nativeHidden, selectedValue: () => current };
}

describe("실전 웹사이트 재현 1 — Ant Design 래퍼·Select·DatePicker·Switch", () => {
  it("AntD Select 의 placeholder 나 화살표 SVG 를 클릭해도 combobox 를 찍고 옵션을 선택한다", () => {
    const { placeholder, input, selectedValue } = mountAntSelect("category", ["인장강도", "경도 시험", "항복강도"]);

    // 1) placeholder span 클릭 시에도 combobox input 이 찾아져야 한다
    expect(findFillableTarget(placeholder)).toBe(input);

    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    picker.start();
    placeholder.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(results).toHaveLength(1);
    expect(results[0]?.kind).toBe("picked");

    // 2) readonly combobox 여도 드롭다운을 열어 "경도 시험" 을 선택해야 한다
    const { result, snapshot } = fillFields(document, [
      { fieldId: "f1", label: "시험구분", selector: "#category", value: "경도 시험" },
    ]);
    expect(result.filledCount).toBe(1);
    expect(selectedValue()).toBe("경도 시험");
    expect(undoSnapshot(snapshot)).toBe(1);
  });

  it("AntD affix-wrapper 나 DatePicker 아이콘/래퍼를 눌러도 내부 input 을 찍는다", () => {
    document.body.innerHTML = `
      <span class="ant-input-affix-wrapper">
        <span class="ant-input-prefix">🔍</span>
        <input id="affixInput" class="ant-input" type="text" />
        <span class="ant-input-suffix"><button type="button" class="clear">x</button></span>
      </span>
      <div class="ant-picker">
        <div class="ant-picker-input">
          <input id="antDate" placeholder="Select date" />
          <span class="ant-picker-suffix"><svg><path d="M0 0"></path></svg></span>
        </div>
      </div>`;

    expect(findFillableTarget(document.querySelector(".ant-input-prefix"))).toBe(document.getElementById("affixInput"));
    expect(findFillableTarget(document.querySelector(".ant-picker-suffix path"))).toBe(document.getElementById("antDate"));
  });

  it("AntD Switch(button[role=switch]) 와 Google Forms 커스텀 radio/checkbox 를 찍고 토글한다", () => {
    document.body.innerHTML = `
      <button type="button" role="switch" id="antSwitch" aria-checked="false"></button>
      <div role="radiogroup">
        <div role="radio" id="gPass" aria-checked="false" aria-label="적합">적합</div>
        <div role="radio" id="gFail" aria-checked="false" aria-label="부적합">부적합</div>
      </div>`;
    const sw = document.getElementById("antSwitch")!;
    sw.addEventListener("click", () => sw.setAttribute("aria-checked", sw.getAttribute("aria-checked") === "true" ? "false" : "true"));
    for (const r of [document.getElementById("gPass")!, document.getElementById("gFail")!]) {
      r.addEventListener("click", () => {
        document.getElementById("gPass")!.setAttribute("aria-checked", "false");
        document.getElementById("gFail")!.setAttribute("aria-checked", "false");
        r.setAttribute("aria-checked", "true");
      });
    }

    expect(isFillableElement(sw)).toBe(true);
    expect(injectValue(sw, "예")).toEqual({ ok: true });
    expect(sw.getAttribute("aria-checked")).toBe("true");

    expect(isFillableElement(document.getElementById("gPass")!)).toBe(true);
    expect(injectValue(document.getElementById("gPass")!, "부적합")).toEqual({ ok: true });
    expect(document.getElementById("gFail")!.getAttribute("aria-checked")).toBe("true");
  });

  it("AntD Form disabled 처럼 disabled 칸의 부모 래퍼를 누르면 무반응 대신 배너에 차단 이유를 안내한다", () => {
    document.body.innerHTML = `
      <form class="ant-form">
        <div class="ant-form-item-control-input-content" id="wrap">
          <input id="locked" class="ant-input ant-input-disabled" disabled value="잠김" />
        </div>
      </form>`;
    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    picker.start();

    document.getElementById("wrap")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    const bannerText = document.getElementById("__pdf_autofill_picker_banner__")?.textContent ?? "";
    expect(bannerText).toContain("비활성");
    expect(picker.isActive).toBe(true);
    picker.cancel();
  });
});

describe("실전 웹사이트 재현 2 — MUI Select (div[role=combobox])", () => {
  it("MUI Select div[role=combobox] 를 찍고 팝업 listbox 에서 일치 옵션을 클릭해 선택한다", () => {
    const { combobox, selectedValue } = mountMuiSelect("muiVerdict", ["적합", "부적합", "보류"]);
    expect(findFillableTarget(combobox)).toBe(combobox);

    const { result } = fillFields(document, [
      { fieldId: "f-mui", label: "판정", selector: "#muiVerdict", value: "적합" },
    ]);
    expect(result.filledCount).toBe(1);
    expect(selectedValue()).toBe("적합");
  });

  it("React 18/19 처럼 포털 팝업이 비동기(30ms 뒤)로 마운트되는 드롭다운도 fillFieldsAsync 로 정상 선택한다", async () => {
    document.body.innerHTML = `<div id="asyncCombo" role="combobox" aria-haspopup="listbox" aria-expanded="false" tabindex="0">선택</div>`;
    const combo = document.getElementById("asyncCombo")!;
    let picked = "";
    combo.addEventListener("mousedown", () => {
      setTimeout(() => {
        const ul = document.createElement("ul");
        ul.setAttribute("role", "listbox");
        ul.innerHTML = `<li role="option">적합</li><li role="option">부적합</li>`;
        ul.addEventListener("click", (e) => {
          const opt = (e.target as Element).closest('[role="option"]');
          if (!opt) return;
          picked = (opt.textContent ?? "").trim();
          combo.textContent = picked;
          ul.remove();
        });
        document.body.appendChild(ul);
      }, 30);
    });

    const { result } = await fillFieldsAsync(document, [
      { fieldId: "f-async", label: "판정", selector: "#asyncCombo", value: "부적합" },
    ]);
    expect(result.filledCount).toBe(1);
    expect(picked).toBe("부적합");
    expect(combo.textContent).toBe("부적합");
  });
});

describe("실전 웹사이트 재현 3 — httpbin <input type=time>", () => {
  it("오전/오후/시분/AM/PM 문자열을 HH:MM 으로 보정해 <input type=time> 에 입력한다", () => {
    expect(coerceForInputType("time", "오전 04:06")).toBe("04:06");
    expect(coerceForInputType("time", "오후 2시 30분")).toBe("14:30");
    expect(coerceForInputType("time", "4:06 PM")).toBe("16:06");
    expect(coerceForInputType("time", "12:15 AM")).toBe("00:15");
    expect(coerceForInputType("time", "14:05")).toBe("14:05");
    expect(coerceForInputType("time", "KTR-2026-10002")).toBeNull();

    document.body.innerHTML = `<input id="delivery" type="time" name="delivery" />`;
    const input = document.getElementById("delivery") as HTMLInputElement;
    expect(injectValue(input, "오전 04:06")).toEqual({ ok: true });
    expect(input.value).toBe("04:06");
  });
});

describe("실전 웹사이트 재현 4 — 한국 테이블 <th> 라벨 & 다중 <form> selector 버그", () => {
  it("<label> 이 없는 <table><tr><th>접수일자</th><td><input></td></tr></table> 에서 <th> 텍스트를 labelAnchor 로 뽑는다", () => {
    document.body.innerHTML = `
      <table>
        <tr><th>접수일자 *</th><td><input name="rcpt_dt" /></td></tr>
      </table>`;
    const input = document.querySelector("input")!;
    expect(extractLabelAnchor(input)).toBe("접수일자");
  });

  it("Ant Design 문서처럼 여러 <section><form> 이 있을 때도 유효하고 유일한 selector 를 생성한다", () => {
    document.body.innerHTML = `
      <section class="demo-1"><form><input type="text" /></form></section>
      <section class="demo-2"><form><input type="text" /></form></section>
      <section class="demo-3"><form><input type="text" /></form></section>`;
    const target = document.querySelectorAll("input")[1]!;
    const selector = buildSelector(target, document);
    expect(selector).not.toBeNull();
    expect(document.querySelectorAll(selector!)).toHaveLength(1);
    expect(document.querySelector(selector!)).toBe(target);
  });
});
