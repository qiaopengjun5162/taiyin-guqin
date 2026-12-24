import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDocumentLang,
  getLocale,
  getServerLocaleSnapshot,
  normalizeLocale,
  otherLocale,
  setLocale,
  subscribeLocale,
} from "../i18n/locale";
import { en, translate, zh, type MessageKey } from "../i18n/messages";

/**
 * 这组测试守的是「英文不会静默消失」：
 *
 * - 键值对齐本身由 TypeScript 保证（`en: Record<MessageKey, string>`），
 *   这里再在运行期确认一次，防止有人用 `as any` 绕过；
 * - 占位符集合必须一致——英文漏写 `{min}` 会让提示原样吐出 `{min}`；
 * - 英文表里不允许残留中文（除了语言切换按钮，它必须用目标语言自称）。
 */

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "zh-CN";
  delete document.documentElement.dataset.locale;
});

describe("locale store", () => {
  it("默认中文：没选过就不按浏览器语言自动切", () => {
    expect(getLocale()).toBe("zh");
    expect(getServerLocaleSnapshot()).toBe("zh");
  });

  it("normalizeLocale 收敛各地写法", () => {
    expect(normalizeLocale("zh")).toBe("zh");
    expect(normalizeLocale("zh-Hans-CN")).toBe("zh");
    expect(normalizeLocale("CN")).toBe("zh");
    expect(normalizeLocale("EN-us")).toBe("en");
    expect(normalizeLocale("fr")).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
  });

  it("切换后写入本地存储、改 html lang、通知订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);

    setLocale("en");

    expect(localStorage.getItem("taiyin.locale")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dataset.locale).toBe("en");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setLocale("zh");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("applyDocumentLang 只认两门语言", () => {
    applyDocumentLang("zh");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(otherLocale("zh")).toBe("en");
    expect(otherLocale("en")).toBe("zh");
  });
});

describe("messages", () => {
  it("中英键集合完全一致，且英文非空", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), `en 词条为空：${key}`).not.toBe("");
    }
  });

  it("英文表里不残留中文（语言切换按钮除外）", () => {
    const cjk = /[\u4e00-\u9fa5]/;
    for (const [key, value] of Object.entries(en)) {
      if (key.startsWith("lang.")) continue;
      expect(cjk.test(value), `en 词条仍是中文：${key} → ${value}`).toBe(false);
    }
  });

  it("同一键的占位符集合一致", () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(zh) as MessageKey[]) {
      expect(placeholders(en[key]), `占位符不一致：${key}`).toEqual(placeholders(zh[key]));
    }
  });

  it("translate 替换占位符并按语言取表", () => {
    expect(translate("zh", "feedback.required", { min: 4 })).toContain("4");
    expect(translate("en", "feedback.required", { min: 4 })).toContain("4");
    expect(translate("en", "nav.settings")).toBe("Settings");
    // 缺参数时保留原样，方便一眼看出是调用方漏传，而不是悄悄变空
    expect(translate("en", "feedback.required")).toContain("{min}");
  });
});
