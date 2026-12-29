/**
 * 分享链接纯逻辑：解析 `?score=` 与构造直达链接。
 *
 * 重点覆盖 basePath（GitHub Pages 部署在 /taiyin-guqin 下）、
 * 已有 query/hash 的清理，以及空值 / 编码边界。
 */
import { describe, it, expect } from "vitest";
import {
  buildScoreCodeShareUrl,
  buildScoreShareUrl,
  decodeScoreShareCode,
  encodeScoreShareCode,
  readSharedScoreCode,
  readSharedScoreId,
  type SharedScorePayload,
} from "../share-link";

describe("readSharedScoreId", () => {
  it("取出 ?score= 的 id", () => {
    expect(readSharedScoreId("?score=abc-123")).toBe("abc-123");
  });

  it("没有 score 参数时返回 null", () => {
    expect(readSharedScoreId("")).toBeNull();
    expect(readSharedScoreId("?foo=1&bar=2")).toBeNull();
  });

  it("空串 / 纯空白视为没有", () => {
    expect(readSharedScoreId("?score=")).toBeNull();
    expect(readSharedScoreId("?score=%20%20")).toBeNull();
  });

  it("容忍与其它参数并存，并去掉首尾空白", () => {
    expect(readSharedScoreId("?a=1&score=%20xyz%20&b=2")).toBe("xyz");
  });
});

describe("buildScoreShareUrl", () => {
  it("保留 origin 与 basePath，只带 ?score=", () => {
    expect(buildScoreShareUrl("abc", "https://example.github.io/taiyin-guqin/")).toBe(
      "https://example.github.io/taiyin-guqin/?score=abc",
    );
  });

  it("清掉已有的 query 与 hash，避免把调试参数/锚点带进分享", () => {
    expect(buildScoreShareUrl("abc", "https://h/taiyin-guqin/?foo=1&x=2#bar")).toBe(
      "https://h/taiyin-guqin/?score=abc",
    );
  });

  it("id 做 URL 编码", () => {
    expect(buildScoreShareUrl("a b&c", "https://h/p/")).toBe("https://h/p/?score=a+b%26c");
  });

  it("无 href 且无 window 时退化为相对链接", () => {
    const url = buildScoreShareUrl("abc");
    expect(url).toMatch(/score=abc/);
  });

  it("显式传空 href：不猜 window，直接给相对链接", () => {
    // jsdom 下 window 存在，只有注入空串才能真的走到「无 base」分支
    expect(buildScoreShareUrl("abc", "")).toBe("?score=abc");
  });

  it("href 是解析不了的垃圾时，也不抛错，退化为相对链接", () => {
    // 兜底路径用 encodeURIComponent（%20），不是 URLSearchParams 的 +
    expect(buildScoreShareUrl("a b", "::::not a url::::")).toBe("?score=a%20b");
  });
});

const payload: SharedScorePayload = {
  v: 1,
  title: "仙翁操",
  tuning: "zhengdiao",
  notes: [
    {
      id: "n1",
      jianpuNumber: "1",
      jianpuOctave: "",
      jianpuDot: false,
      duration: "四分",
      jianzi: {
        toneType: "散", rhythmMode: null, leftFinger: null, hui: null,
        fen: null, slide: null, rightAction: "勹", stringNumber: "四",
      },
    },
  ],
};

describe("离线分享码（?s=）", () => {
  it("编码→解码 round-trip 还原曲谱", () => {
    const code = encodeScoreShareCode(payload);
    expect(code).not.toBeNull();
    expect(decodeScoreShareCode(code!)).toEqual(payload);
  });

  it("分享码是 URL 安全字符集", () => {
    expect(encodeScoreShareCode(payload)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("构造链接保留 basePath 且只带 ?s=，打开可恢复", () => {
    const url = buildScoreCodeShareUrl(payload, "https://h/taiyin-guqin/?foo=1#x");
    expect(url).toMatch(/^https:\/\/h\/taiyin-guqin\/\?s=[A-Za-z0-9_-]+$/);
    expect(readSharedScoreCode(new URL(url!).search)).toEqual(payload);
  });

  it("畸形输入返回 null 不抛错", () => {
    expect(decodeScoreShareCode("")).toBeNull();
    expect(decodeScoreShareCode("!!!not-base64!!!")).toBeNull();
    expect(decodeScoreShareCode("aGVsbG8")).toBeNull(); // "hello" 非 JSON 载荷
    expect(readSharedScoreCode("?s=garbage")).toBeNull();
    expect(readSharedScoreCode("")).toBeNull();
  });

  it("空谱/版本不符拒绝载入", () => {
    const empty = encodeScoreShareCode({ ...payload, notes: [] });
    expect(decodeScoreShareCode(empty!)).toBeNull();
  });

  it("定弦非法时回退正调而不是拒绝整首谱", () => {
    const code = encodeScoreShareCode({ ...payload, tuning: "bogus" as never });
    expect(decodeScoreShareCode(code!)?.tuning).toBe("zhengdiao");
  });
});

import {
  buildSingleJianziShareUrl,
  readSingleJianziCode,
} from "../share-link";

describe("单字深链（?code=）", () => {
  it("取出合法单码", () => {
    expect(readSingleJianziCode("?code=sg4")).toBe("sg4");
    expect(readSingleJianziCode("?a=1&code=ad9g4")).toBe("ad9g4");
  });

  it("没有 code / 空串 / 畸形（多码、时值后缀、非法字符、超长）返回 null", () => {
    expect(readSingleJianziCode("")).toBeNull();
    expect(readSingleJianziCode("?code=")).toBeNull();
    expect(readSingleJianziCode("?code=sg4%20sg3")).toBeNull();
    expect(readSingleJianziCode("?code=sg4%3A8")).toBeNull();
    expect(readSingleJianziCode("?code=sg-4")).toBeNull();
    expect(readSingleJianziCode(`?code=${"a".repeat(33)}`)).toBeNull();
  });

  it("与整谱参数并存时整谱优先，单字不载入", () => {
    expect(readSingleJianziCode("?code=sg4&s=abc")).toBeNull();
    expect(readSingleJianziCode("?code=sg4&score=abc")).toBeNull();
  });

  it("构造链接保留 basePath、清旧 query/hash，只带 ?code=，且可读回", () => {
    const url = buildSingleJianziShareUrl(
      "sg4",
      "https://h/taiyin-guqin/?foo=1#bar",
    );
    expect(url).toBe("https://h/taiyin-guqin/?code=sg4");
    expect(readSingleJianziCode(new URL(url).search)).toBe("sg4");
    expect(buildSingleJianziShareUrl("sg4", "")).toBe("?code=sg4");
  });
});
