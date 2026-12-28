/**
 * 联袂指法：成组 / 解组 / 归一化 / 音程判断。
 *
 * 这一层最容易出的错是"孤儿"：组首被删、或中间插了别的音之后，
 * 成员还挂着一条指向不存在组首的 link。谱面上表现为一条连不起来的
 * 连音线，不报错、也不崩，只能靠用例挡住。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  LIANMEI_OPTIONS,
  clearLianmei,
  confirmLianmeiCandidate,
  detectLianmeiCandidates,
  lianmeiGroups,
  lianmeiRelation,
  lianmeiRoleAt,
  linkLianmei,
  normalizeLianmei,
  relationFits,
} from "../lianmei";
import { createEmptyState } from "../jianzi";
import type { NoteColumn } from "../types";

/**
 * 成组/解组/音程判定的唯一实现在 Rust（`crates/taiyin-core/src/lianmei.rs`），
 * 所以这一套用例跑**真实 WASM 产物**，不是替身——用 mock 测等于只测了薄壳的 JSON 搬运。
 */
beforeAll(async () => {
  const bytes = readFileSync(
    resolve(__dirname, "../../../wasm/taiyin_core_bg.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("taiyin_core_bg.wasm")) {
        return new Response(bytes, {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
  const { initWasmSync } = await import("../taiyin-wasm");
  await initWasmSync();
});

function makeNote(id: string): NoteColumn {
  return {
    id,
    jianpuNumber: "5",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      ...createEmptyState(),
      toneType: "散",
      rightAction: "勹",
      stringNumber: "五",
    },
  };
}

const four = () => ["a", "b", "c", "d"].map(makeNote);

describe("LIANMEI_OPTIONS", () => {
  it("四种指法齐全，且只有放合允许八度", () => {
    expect(LIANMEI_OPTIONS.map((o) => o.kind)).toEqual([
      "同声",
      "应合",
      "放合",
      "分开",
    ]);
    for (const o of LIANMEI_OPTIONS) {
      expect(o.hint.length).toBeGreaterThan(0);
      expect(o.memberCount).toBeGreaterThan(0);
      expect(o.allowOctave).toBe(o.kind === "放合");
    }
  });
});

describe("linkLianmei", () => {
  it("组首与紧随其后的音共享同一个 headId", () => {
    const notes = linkLianmei(four(), 0, "同声");
    expect(notes[0].lianmei).toEqual({ kind: "同声", headId: "a" });
    expect(notes[1].lianmei).toEqual({ kind: "同声", headId: "a" });
    expect(notes[2].lianmei).toBeUndefined();
  });

  it("越界（组首已是最后一音）时原样返回，不硬凑一组", () => {
    const notes = four();
    expect(linkLianmei(notes, 3, "同声")).toBe(notes);
  });

  it("成员数可以多于一个（应合可二声以上）", () => {
    const notes = linkLianmei(four(), 0, "应合", 2);
    expect(notes[0].lianmei?.headId).toBe("a");
    expect(notes[1].lianmei?.headId).toBe("a");
    expect(notes[2].lianmei?.headId).toBe("a");
    expect(notes[3].lianmei).toBeUndefined();
  });

  it("把音从旧组里摘出来，不会一音属两组", () => {
    // 先 a+b 成组，再让 b+c 成组 → a 的组应当只剩自己，归一化后解掉
    const first = linkLianmei(four(), 0, "同声");
    const second = linkLianmei(first, 1, "分开");
    expect(second[1].lianmei?.headId).toBe("b");
    expect(second[2].lianmei?.headId).toBe("b");
    expect(second[0].lianmei?.headId).toBe("a");

    // a 已经没有成员了，归一化必须把它的孤立标记清掉
    const normalized = normalizeLianmei(second);
    expect(normalized[0].lianmei).toBeUndefined();
    expect(normalized[1].lianmei?.kind).toBe("分开");
  });
});

describe("clearLianmei", () => {
  it("从组首或成员任一处解除，整组都解开", () => {
    const notes = linkLianmei(four(), 0, "放合");
    const fromMember = clearLianmei(notes, 1);
    expect(fromMember[0].lianmei).toBeUndefined();
    expect(fromMember[1].lianmei).toBeUndefined();
  });

  it("不在组里时原样返回", () => {
    const notes = four();
    expect(clearLianmei(notes, 0)).toBe(notes);
  });
});

describe("lianmeiGroups", () => {
  it("找出连续的一组", () => {
    const groups = lianmeiGroups(linkLianmei(four(), 1, "同声"));
    expect(groups).toEqual([{ kind: "同声", headIndex: 1, memberIndexes: [2] }]);
  });

  it("只挂着一个孤零零的组首时不算组", () => {
    const notes = four();
    notes[0] = { ...notes[0], lianmei: { kind: "同声", headId: "a" } };
    expect(lianmeiGroups(notes)).toEqual([]);
  });
});

describe("normalizeLianmei", () => {
  /**
   * 核心返回错误时**不抛异常**，而是保持谱面原样。
   *
   * 这条守的是「运行期别把整个编辑器拖死」：`normalizeLianmei` 由
   * `page.tsx` 的 `commitScore` 调用，每次删音/改指法都会跑。
   * 它若是抛错，用户点一次删除就白屏。
   *
   * 用 spy 让 `normalize_lianmei` 返回错误载荷，模拟「某条数据异常」。
   */
  it("核心报错时保持原样且不抛，不让编辑器崩掉", async () => {
    const { getWasmSync } = await import("../taiyin-wasm");
    const wasm = getWasmSync();
    const spy = vi
      .spyOn(wasm, "normalize_lianmei")
      .mockReturnValue(JSON.stringify({ error: "模拟：某条数据坏了" }));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const notes = four();
    let result: typeof notes;
    expect(() => {
      result = normalizeLianmei(notes);
    }).not.toThrow();
    // 必须是**同一引用**：渲染路径靠它判断「谱面没变」
    expect(result!).toBe(notes);
    expect(errSpy).toHaveBeenCalled();

    // `mockRestore` 会把原函数放回去，不需要手工赋值
    // （手工赋值会撞上「模块导出只有 getter」而报错）
    spy.mockRestore();
    errSpy.mockRestore();
  });

  it("组首被删后，成员的孤儿标记被清掉", () => {
    const notes = linkLianmei(four(), 0, "同声");
    const afterDelete = [notes[1], notes[2], notes[3]];
    const fixed = normalizeLianmei(afterDelete);
    expect(fixed[0].lianmei).toBeUndefined();
  });

  it("中间插进别的音后，原本的组被解开", () => {
    const notes = linkLianmei(four(), 0, "同声"); // a + b
    const inserted = [notes[0], makeNote("x"), notes[1], notes[2], notes[3]];
    const fixed = normalizeLianmei(inserted);
    expect(fixed[0].lianmei).toBeUndefined();
    expect(fixed[2].lianmei).toBeUndefined();
  });

  it("组内 kind 不一致时解组（只可能来自手改存档）", () => {
    const notes = linkLianmei(four(), 0, "同声");
    const tampered = notes.map((n, i) =>
      i === 1 && n.lianmei
        ? { ...n, lianmei: { ...n.lianmei, kind: "分开" as const } }
        : n,
    );
    const fixed = normalizeLianmei(tampered);
    expect(fixed.every((n) => n.lianmei === undefined)).toBe(true);
  });

  it("没有要清的东西时返回同一引用（渲染路径每帧都会跑它）", () => {
    const notes = linkLianmei(four(), 0, "同声");
    expect(normalizeLianmei(notes)).toBe(notes);
    const plain = four();
    expect(normalizeLianmei(plain)).toBe(plain);
  });
});

describe("lianmeiRoleAt", () => {
  it("区分组首与成员", () => {
    const notes = linkLianmei(four(), 0, "同声");
    expect(lianmeiRoleAt(notes, 0)).toEqual({ kind: "同声", isHead: true });
    expect(lianmeiRoleAt(notes, 1)).toEqual({ kind: "同声", isHead: false });
    expect(lianmeiRoleAt(notes, 2)).toBeNull();
  });
});

describe("lianmeiRelation", () => {
  it("同频判同度", () => {
    expect(lianmeiRelation(440, 440)).toBe("同度");
    // 1% 容差吃掉浮点与徽位换算误差
    expect(lianmeiRelation(440, 442)).toBe("同度");
  });

  it("倍频判八度", () => {
    expect(lianmeiRelation(220, 440)).toBe("八度");
    expect(lianmeiRelation(440, 220)).toBe("八度");
  });

  it("半音（约 6%）判不合，不会被容差吃成同度", () => {
    expect(lianmeiRelation(440, 466)).toBe("不合");
  });

  it("推算不出音高时判不合", () => {
    expect(lianmeiRelation(null, 440)).toBe("不合");
    expect(lianmeiRelation(0, 440)).toBe("不合");
  });
});

describe("detectLianmeiCandidates + confirmLianmeiCandidate", () => {
  /** 按/散音符：正调下按一弦七徽与散六弦同为 C3。 */
  function pitched(
    id: string,
    toneType: "散" | "按",
    stringNumber: string,
    hui: string | null = null,
  ): NoteColumn {
    return {
      ...makeNote(id),
      jianzi: {
        ...createEmptyState(),
        toneType,
        leftFinger: toneType === "按" ? "大" : null,
        hui,
        rightAction: "勹",
        stringNumber,
      },
    };
  }

  it("按→异弦散同度给出同声候选，且不自动成组", () => {
    const notes = [pitched("a", "按", "一", "七"), pitched("b", "散", "六")];
    const got = detectLianmeiCandidates(notes);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      kind: "同声",
      headIndex: 0,
      memberIndexes: [1],
      relation: "同度",
      confidence: "中",
    });
    expect(got[0].reason.length).toBeGreaterThan(0);
    // 只给候选：识别本身不许动谱面
    expect(notes.every((n) => n.lianmei === undefined)).toBe(true);
  });

  it("确认后才成组；已成组的音不再重复报候选", () => {
    const notes = [pitched("a", "按", "一", "七"), pitched("b", "散", "六")];
    const [candidate] = detectLianmeiCandidates(notes);
    const confirmed = confirmLianmeiCandidate(notes, candidate);
    expect(confirmed[0].lianmei).toEqual({ kind: "同声", headId: "a" });
    expect(confirmed[1].lianmei).toEqual({ kind: "同声", headId: "a" });
    expect(detectLianmeiCandidates(confirmed)).toEqual([]);
  });

  it("三音型确认时三个音都进组（成员数取候选的，不取默认一员）", () => {
    // 同弦三按首尾同度、中间异音 = 分开
    const notes = [
      pitched("a", "按", "一", "七"),
      pitched("b", "按", "一", "九"),
      pitched("c", "按", "一", "七"),
    ];
    const got = detectLianmeiCandidates(notes);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: "分开", memberIndexes: [1, 2] });
    const confirmed = confirmLianmeiCandidate(notes, got[0]);
    expect(confirmed.map((n) => n.lianmei?.headId)).toEqual(["a", "a", "a"]);
    expect(lianmeiGroups(confirmed)).toEqual([
      { kind: "分开", headIndex: 0, memberIndexes: [1, 2] },
    ]);
  });

  it("核心报错或旧产物缺导出时抛中文原因，不假装没有候选", async () => {
    const notes = [pitched("a", "按", "一", "七"), pitched("b", "散", "六")];
    const { getWasmSync } = await import("../taiyin-wasm");
    const wasm = getWasmSync() as unknown as Record<string, unknown>;
    const spy = vi
      .spyOn(wasm, "detect_lianmei_candidates")
      .mockReturnValue(JSON.stringify({ error: "模拟：请求体坏了" }));
    try {
      expect(() => detectLianmeiCandidates(notes)).toThrow("模拟：请求体坏了");
    } finally {
      spy.mockRestore();
    }
    const original = wasm.detect_lianmei_candidates;
    wasm.detect_lianmei_candidates = undefined;
    try {
      expect(() => detectLianmeiCandidates(notes)).toThrow(
        /缺少 detect_lianmei_candidates 导出/,
      );
    } finally {
      wasm.detect_lianmei_candidates = original;
    }
  });

  it("普通旋律无候选；音高算不出的音不参与", () => {
    const melody = [pitched("a", "散", "一"), pitched("b", "散", "二")];
    expect(detectLianmeiCandidates(melody)).toEqual([]);
    const noHui = [pitched("a", "按", "一"), pitched("b", "散", "六")];
    expect(detectLianmeiCandidates(noHui)).toEqual([]);
  });
});

describe("relationFits", () => {
  it("同度对四种都成立", () => {
    for (const o of LIANMEI_OPTIONS) {
      expect(relationFits(o.kind, "同度")).toBe(true);
    }
  });

  it("八度只对放合成立", () => {
    expect(relationFits("放合", "八度")).toBe(true);
    expect(relationFits("同声", "八度")).toBe(false);
    expect(relationFits("应合", "八度")).toBe(false);
    expect(relationFits("分开", "八度")).toBe(false);
  });

  it("不合对谁都不成立", () => {
    for (const o of LIANMEI_OPTIONS) {
      expect(relationFits(o.kind, "不合")).toBe(false);
    }
  });
});
