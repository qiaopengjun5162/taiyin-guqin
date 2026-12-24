import { describe, it, expect } from "vitest";
import type { JianziState, NoteColumn } from "@/lib/types";
import { createEmptyState } from "@/lib/jianzi";
import {
  FINGERPRINT_COLUMNS_PER_NOTE,
  scoreFingerprint,
} from "@/lib/unsaved-guard";

function makeNote(overrides: Partial<NoteColumn> = {}): NoteColumn {
  return {
    id: "note-1",
    jianpuNumber: "5",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: createEmptyState(),
    ...overrides,
  };
}

const EMPTY = scoreFingerprint("未命名曲谱", [], "zhengdiao");

describe("scoreFingerprint", () => {
  it("空谱指纹稳定：同样输入得同样结果", () => {
    expect(scoreFingerprint("未命名曲谱", [], "zhengdiao")).toBe(EMPTY);
  });

  it("新增音符会改变指纹", () => {
    expect(scoreFingerprint("未命名曲谱", [makeNote()], "zhengdiao")).not.toBe(EMPTY);
  });

  it("改标题会改变指纹", () => {
    expect(scoreFingerprint("平沙落雁", [], "zhengdiao")).not.toBe(EMPTY);
  });

  it("改定弦会改变指纹（紧五弦差半音，属于曲谱属性）", () => {
    expect(scoreFingerprint("未命名曲谱", [], "ruibin")).not.toBe(EMPTY);
  });

  it("忽略 id：删掉一列再加回内容相同的一列不算改动", () => {
    const a = scoreFingerprint("x", [makeNote({ id: "a" })], "zhengdiao");
    const b = scoreFingerprint("x", [makeNote({ id: "b" })], "zhengdiao");
    expect(a).toBe(b);
  });

  it("忽略 jianzi 的键序：服务器返回的 JSON 与本地产出等价", () => {
    const local = makeNote({ jianzi: { ...createEmptyState(), leftFinger: "大", hui: "七" } });
    // 模拟从接口反序列化：键序被打乱，值完全一样
    const fromServer = {
      ...local,
      jianzi: Object.fromEntries(
        Object.entries(local.jianzi).reverse(),
      ) as NoteColumn["jianzi"],
    };
    expect(scoreFingerprint("x", [fromServer], "zhengdiao")).toBe(
      scoreFingerprint("x", [local], "zhengdiao"),
    );
  });

  it("减字里任一字段变化都能检出", () => {
    const base = scoreFingerprint("x", [makeNote()], "zhengdiao");
    const changed = scoreFingerprint(
      "x",
      [makeNote({ jianzi: { ...createEmptyState(), rightAction: "勾" } })],
      "zhengdiao",
    );
    expect(changed).not.toBe(base);
  });

  it("歌词变化能检出（歌词按字对齐，也算内容）", () => {
    const base = scoreFingerprint("x", [makeNote()], "zhengdiao");
    expect(scoreFingerprint("x", [makeNote({ lyric: "沧" })], "zhengdiao")).not.toBe(base);
    // 缺省 undefined 与空串视为同一件事
    expect(scoreFingerprint("x", [makeNote({ lyric: undefined })], "zhengdiao")).toBe(base);
  });

  it("音符顺序变化会改变指纹（顺序就是旋律）", () => {
    const a = scoreFingerprint("x", [makeNote({ id: "1" }), makeNote({ id: "2", jianpuNumber: "6" })], "zhengdiao");
    const b = scoreFingerprint("x", [makeNote({ id: "2", jianpuNumber: "6" }), makeNote({ id: "1" })], "zhengdiao");
    expect(a).not.toBe(b);
  });

  /**
   * 联袂关系也要进指纹：否则"只标了联袂"的谱会被判成没改过，
   * 关页面不提示保存，标记静默丢失。
   */
  it("标注联袂会改变指纹", () => {
    const plain = [makeNote({ id: "1" }), makeNote({ id: "2" })];
    const linked = [
      { ...plain[0], lianmei: { kind: "同声" as const, headId: "1" } },
      { ...plain[1], lianmei: { kind: "同声" as const, headId: "1" } },
    ];
    expect(scoreFingerprint("x", linked, "zhengdiao")).not.toBe(
      scoreFingerprint("x", plain, "zhengdiao"),
    );
  });

  it("联袂按「离组首多远」记账，换一批 id 不会让指纹变", () => {
    // 分享链接载入后列 id 会重新生成，指纹必须不受影响
    const a = [
      { ...makeNote({ id: "a" }), lianmei: { kind: "放合" as const, headId: "a" } },
      { ...makeNote({ id: "b" }), lianmei: { kind: "放合" as const, headId: "a" } },
    ];
    const b = [
      { ...makeNote({ id: "x" }), lianmei: { kind: "放合" as const, headId: "x" } },
      { ...makeNote({ id: "y" }), lianmei: { kind: "放合" as const, headId: "x" } },
    ];
    expect(scoreFingerprint("x", b, "zhengdiao")).toBe(
      scoreFingerprint("x", a, "zhengdiao"),
    );
  });
});

/*
 * 2026-12-01 的回归：`structureMark` 加进 `JianziState` 时没人想起指纹，
 * 元组里没这一项 → 只改结构记号被判成「没改过」→ 关页面不提示、
 * 载入别的谱也不拦，标记静默丢失。
 *
 * 修法不是「补一项」，是把字段清单交给类型系统（`satisfies Record<keyof JianziState, …>`），
 * 下面这组测试再从行为侧兜一层：任何字段改了指纹都必须变。
 */
describe("scoreFingerprint 覆盖减字全部字段", () => {
  /**
   * 每个减字字段取一个「非空」样本。`Record<keyof JianziState, string>`
   * 同样强制覆盖全键——加字段时这里不补就编译不过。
   */
  const SAMPLE: Record<keyof JianziState, string> = {
    toneType: "按",
    rhythmMode: "板",
    leftFinger: "大",
    hui: "九",
    fen: "六",
    slide: "绰",
    structureMark: "少息",
    rightAction: "勾",
    stringNumber: "四",
  };

  it("只改结构记号也会改变指纹", () => {
    const plain = scoreFingerprint("x", [makeNote()], "zhengdiao");
    const marked = scoreFingerprint(
      "x",
      [makeNote({ jianzi: { ...createEmptyState(), structureMark: "少息" } })],
      "zhengdiao",
    );
    expect(marked).not.toBe(plain);
  });

  it("结构记号「从没设过」与「设了又清空」算同一件事", () => {
    const never = makeNote({ jianzi: createEmptyState() });
    const cleared = makeNote({
      jianzi: { ...createEmptyState(), structureMark: null },
    });
    expect(scoreFingerprint("x", [cleared], "zhengdiao")).toBe(
      scoreFingerprint("x", [never], "zhengdiao"),
    );
  });

  it("逐个字段单独改动都能检出", () => {
    const base = scoreFingerprint("x", [makeNote()], "zhengdiao");
    for (const field of Object.keys(SAMPLE) as Array<keyof JianziState>) {
      const changed = scoreFingerprint(
        "x",
        [makeNote({ jianzi: { ...createEmptyState(), [field]: SAMPLE[field] } })],
        "zhengdiao",
      );
      expect(changed, `${field} 改了但指纹没变`).not.toBe(base);
    }
  });

  it("只给某个音加了分段，也算改过", () => {
    // 段标记不进指纹的话，它就和「只写题跋」是同一类坑：
    // 界面认为没改、不提醒、不写草稿，段就静默没了。
    const base = scoreFingerprint("x", [makeNote()], "zhengdiao");
    const marked = scoreFingerprint(
      "x",
      [makeNote({ section: { title: "入慢" } })],
      "zhengdiao",
    );
    expect(marked).not.toBe(base);
    // 只有「起段」没有段名，也和没分段不同（它会让导出多出一行段号）
    expect(
      scoreFingerprint("x", [makeNote({ section: {} })], "zhengdiao"),
    ).not.toBe(base);
    // 段名前后多敲了空格不算改动
    expect(
      scoreFingerprint(
        "x",
        [makeNote({ section: { title: " 入慢 " } })],
        "zhengdiao",
      ),
    ).toBe(marked);
  });

  it("每列项数固定（5 简谱 + 9 减字 + 歌词 + 联袂）", () => {
    const parsed = JSON.parse(
      scoreFingerprint("x", [makeNote()], "zhengdiao"),
    ) as [string, string, unknown[][]];
    expect(parsed[2][0]).toHaveLength(FINGERPRINT_COLUMNS_PER_NOTE);
    expect(FINGERPRINT_COLUMNS_PER_NOTE).toBe(16);
  });
});
