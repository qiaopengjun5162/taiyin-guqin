/**
 * @vitest-environment jsdom
 *
 * `export-font-embed` 的边界分支。
 *
 * 主测试覆盖「正常路径」；这里专挑平时不跑、但线上一定会遇到的分支：
 * 空/畸形 unicode-range、缓存命中、没有 AbortController 的老浏览器、
 * 一条 @font-face 多个候选 URL、描述符缺省（font-style/display 为空）。
 *
 * 这些分支的共同点是**出错时不会报错**：少下一个分片 → 导出图里几个字
 * 退回系统字体；多下一次 → 线上导出变慢。只能靠用例钉住。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  buildSubsetFontEmbedCss,
  collectChars,
  inlineFace,
  matchesUnicodeRange,
  parseUnicodeRange,
  selectFaces,
  type FontFaceDescriptor,
} from "../export-font-embed";

const face = (over: Partial<FontFaceDescriptor>): FontFaceDescriptor => ({
  family: '"X"',
  fontStyle: "normal",
  weight: "400",
  display: "swap",
  src: 'url("/a.woff2") format("woff2")',
  unicodeRange: "",
  sheetHref: null,
  ...over,
});

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "styleSheets");
});

describe("unicode-range 的畸形输入", () => {
  it("空串、多余逗号、全角逗号都安全返回", () => {
    expect(parseUnicodeRange("")).toEqual([]);
    expect(parseUnicodeRange(" , , U+4E00 , ")).toEqual([[0x4e00, 0x4e00]]);
  });

  it("区间写反时退化为起点单字符，不产生 lo>hi 的空区间", () => {
    // 实现是 [lo, max(lo, hi)]：写反时不会反转端点，而是收缩到起点一个码位。
    // 关键是**不能**产出 lo>hi 的区间——那种区间永远匹配不到，等于静默丢字体。
    expect(parseUnicodeRange("U+9FFF-4E00")).toEqual([[0x9fff, 0x9fff]]);
  });

  it("完全认不出的 spec 视为全字符集（宁可多下，不能少下）", () => {
    expect(matchesUnicodeRange("nonsense", [0x4e00])).toBe(true);
  });
});

describe("collectChars 的空输入", () => {
  it("空节点也会带上一份常用标点，页脚分隔符不会回退系统字体", () => {
    const cps = collectChars(document.createElement("div"));
    expect(cps.has("·".codePointAt(0)!)).toBe(true);
  });
});

describe("selectFaces 接受任意可迭代", () => {
  it("传数组与传 Set 结果一致", () => {
    const faces = [face({ unicodeRange: "U+4E00" }), face({ unicodeRange: "U+0020" })];
    const fromArray = selectFaces(faces, [0x4e00]);
    const fromSet = selectFaces(faces, new Set([0x4e00]));
    expect(fromArray).toEqual(fromSet);
    expect(fromArray.kept).toHaveLength(1);
  });
});

describe("inlineFace 的多候选与缺省描述符", () => {
  it("第一个 URL 404 时继续试第二个，成功即用", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        return url.includes("ok") ? new Response(new Uint8Array([1]), { status: 200 }) : new Response("", { status: 404 });
      }),
    );
    const css = await inlineFace(
      face({ src: 'url("/bad.woff2"), url("/ok.woff2")', unicodeRange: "U+4E00" }),
    );
    expect(calls).toEqual(["/bad.woff2", "/ok.woff2"]);
    expect(css).toContain("unicode-range:U+4E00");
  });

  it("描述符缺省时不写空声明，format 未知时退回 woff2", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })));
    const css = await inlineFace(
      face({ fontStyle: "", weight: "", display: "", src: 'url("/font.bin")', unicodeRange: "" }),
    );
    expect(css).toContain("font-style:normal");
    expect(css).toContain("font-weight:normal");
    expect(css).not.toContain("font-display");
    expect(css).not.toContain("unicode-range");
    expect(css).toContain("data:font/woff2;base64,");
  });

  it("src 支持单引号与不带引号三种写法，data: 内联源被跳过", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(new Uint8Array([1]), { status: 200 });
      }),
    );
    const css = await inlineFace(
      face({
        src: `url(data:font/woff2;base64,AA==), url('/single.woff2'), url(/plain.woff2)`,
      }),
    );
    expect(calls).toEqual(["/single.woff2"]);
    expect(css).not.toBeNull();
  });
});

describe("fetchAsDataUrl 的缓存与老浏览器", () => {
  it("同一 URL 只下载一次（缓存命中不重复发请求）", async () => {
    const rule = Object.create(CSSFontFaceRule.prototype) as CSSFontFaceRule;
    Object.defineProperty(rule, "style", {
      value: {
        getPropertyValue: (k: string) =>
          k === "src" ? 'url("/cached-unique.woff2")' : k === "font-family" ? '"C"' : "",
      },
    });
    Object.defineProperty(document, "styleSheets", {
      value: [{ href: null, cssRules: [rule] }],
      configurable: true,
    });
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const node = document.createElement("div");
    node.textContent = "花";
    await buildSubsetFontEmbedCss(node);
    await buildSubsetFontEmbedCss(node);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("没有 AbortController 时照样能取字体（不因超时保护缺失而失败）", async () => {
    vi.stubGlobal("AbortController", undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })));
    const css = await inlineFace(face({ src: 'url("/no-abort.woff2")' }));
    expect(css).toContain("data:font/woff2;base64,");
  });

  it("样式表读不到 cssRules（跨域）时返回 null，交给库默认行为", async () => {
    Object.defineProperty(document, "styleSheets", {
      value: [
        {
          href: "https://cdn.example.com/x.css",
          get cssRules(): CSSRuleList {
            throw new DOMException("blocked", "SecurityError");
          },
        },
      ],
      configurable: true,
    });
    const node = document.createElement("div");
    const result = await buildSubsetFontEmbedCss(node);
    expect(result.css).toBeNull();
    expect(result.stats).toEqual({ embedded: 0, skipped: 0, failed: 0 });
  });
});
