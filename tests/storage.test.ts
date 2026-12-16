import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  STORAGE_KEY,
  addField,
  createField,
  createTemplate,
  exportTemplatesJson,
  importTemplatesJson,
  isAutofillTemplate,
  loadTemplates,
  mergeTemplates,
  removeField,
  removeTemplate,
  saveTemplates,
  updateField,
  upsertTemplate,
  type StorageAreaLike,
} from "../src/shared/storage";
import type { AutofillTemplate } from "../src/shared/types";

const T0 = "2026-12-14T00:00:00.000Z";
const T1 = "2026-12-14T01:00:00.000Z";

function memoryArea(initial: Record<string, unknown> = {}): StorageAreaLike & { data: Record<string, unknown> } {
  const data = { ...initial };
  return {
    data,
    get: async (key) => (key in data ? { [key]: data[key] } : {}),
    set: async (items) => {
      Object.assign(data, items);
    },
  };
}

function sampleTemplate(id = "t1"): AutofillTemplate {
  const base = createTemplate("성적서", T0, id);
  return addField(base, createField({ id: "f1", label: "시료명", page: 1, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 } }), T0);
}

describe("pure template operations (immutable)", () => {
  it("creates a template and a field with defaults", () => {
    const t = sampleTemplate();
    expect(t.fields[0]).toEqual({
      id: "f1",
      label: "시료명",
      page: 1,
      rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
      selector: null,
      transform: "trim",
    });
    expect(isAutofillTemplate(t)).toBe(true);
  });

  it("updates and removes fields without mutating the original", () => {
    const t = sampleTemplate();
    const updated = updateField(t, "f1", { selector: "#sample", transform: "no_spaces" }, T1);
    expect(t.fields[0]?.selector).toBeNull();
    expect(updated.fields[0]?.selector).toBe("#sample");
    expect(updated.updatedAt).toBe(T1);
    const removed = removeField(updated, "f1", T1);
    expect(removed.fields).toEqual([]);
    expect(updated.fields).toHaveLength(1);
  });

  it("upserts, removes and merges templates by id", () => {
    const a = sampleTemplate("a");
    const b = sampleTemplate("b");
    const list = upsertTemplate(upsertTemplate([], a), b);
    expect(list.map((t) => t.id)).toEqual(["a", "b"]);
    const renamed = { ...a, name: "새 이름" };
    expect(upsertTemplate(list, renamed)[0]?.name).toBe("새 이름");
    expect(list[0]?.name).toBe("성적서");
    expect(removeTemplate(list, "a").map((t) => t.id)).toEqual(["b"]);
    expect(mergeTemplates([a], [renamed, b]).map((t) => [t.id, t.name])).toEqual([
      ["a", "새 이름"],
      ["b", "성적서"],
    ]);
  });
});

describe("validation", () => {
  it.each([
    ["missing id", { ...sampleTemplate(), id: "" }],
    ["bad rect (INV-4)", { ...sampleTemplate(), fields: [{ ...sampleTemplate().fields[0], rect: { x: 0.9, y: 0, w: 0.5, h: 0.1 } }] }],
    ["pixel rect", { ...sampleTemplate(), fields: [{ ...sampleTemplate().fields[0], rect: { x: 120, y: 30, w: 200, h: 20 } }] }],
    ["page 0", { ...sampleTemplate(), fields: [{ ...sampleTemplate().fields[0], page: 0 }] }],
    ["unknown transform", { ...sampleTemplate(), fields: [{ ...sampleTemplate().fields[0], transform: "llm" }] }],
    ["selector number", { ...sampleTemplate(), fields: [{ ...sampleTemplate().fields[0], selector: 3 }] }],
    ["fields not array", { ...sampleTemplate(), fields: {} }],
  ])("rejects %s", (_name, value) => {
    expect(isAutofillTemplate(value)).toBe(false);
  });
});

describe("JSON export / import", () => {
  it("round-trips through export and import", () => {
    const templates = [sampleTemplate("a"), sampleTemplate("b")];
    const json = exportTemplatesJson(templates);
    expect(JSON.parse(json)).toMatchObject({ format: "local-pdf-form-autofill", version: 1 });
    expect(importTemplatesJson(json)).toEqual({ templates, rejected: 0 });
  });

  it("accepts a bare array or a single template and strips unknown keys", () => {
    const withExtra = { ...sampleTemplate(), secret: "x", fields: [{ ...sampleTemplate().fields[0], extra: 1 }] };
    const fromArray = importTemplatesJson(JSON.stringify([withExtra]));
    expect(fromArray.templates[0]).toEqual(sampleTemplate());
    expect(importTemplatesJson(JSON.stringify(sampleTemplate())).templates).toHaveLength(1);
  });

  it("counts invalid entries as rejected", () => {
    const result = importTemplatesJson(JSON.stringify([sampleTemplate(), { id: "bad" }, 3]));
    expect(result.templates).toHaveLength(1);
    expect(result.rejected).toBe(2);
  });

  it("throws a friendly error on malformed JSON", () => {
    expect(() => importTemplatesJson("{oops")).toThrow("JSON 형식이 올바르지 않습니다");
  });

  it("imports the generated demo template file", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "demo", "sample-template.json"), "utf8");
    const { templates, rejected } = importTemplatesJson(text);
    expect(rejected).toBe(0);
    expect(templates[0]?.fields).toHaveLength(9);
  });
});

describe("chrome.storage.local persistence", () => {
  it("saves and loads templates under a single key", async () => {
    const area = memoryArea();
    await saveTemplates(area, [sampleTemplate()]);
    expect(Object.keys(area.data)).toEqual([STORAGE_KEY]);
    expect(await loadTemplates(area)).toEqual([sampleTemplate()]);
  });

  it("returns an empty list when nothing or garbage is stored", async () => {
    expect(await loadTemplates(memoryArea())).toEqual([]);
    expect(await loadTemplates(memoryArea({ [STORAGE_KEY]: "corrupt" }))).toEqual([]);
    expect(await loadTemplates(memoryArea({ [STORAGE_KEY]: [sampleTemplate(), { bad: true }] }))).toHaveLength(1);
  });
});
