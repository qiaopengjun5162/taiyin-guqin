/**
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from "vitest";
import {
  formatAlignedRows,
  formatScoreAsStructured,
  formatScoreAsText,
  downloadTextFile,
  sectionHeadingsByNote,
} from "../score-export";
import { getWasmSync } from "../taiyin-wasm";
import { createEmptyState } from "@/lib/jianzi";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import type { NoteColumn, JianziState } from "../types";

/*
 * 导出走 `jianziToText`，它已迁进 Rust。不装载真实 WASM 时薄壳降级成
 * 字形拼接（「散乚一」），测不到字体连字规则。
 */
beforeAll(loadRealWasm);

function makeNote(overrides: Partial<NoteColumn> = {}): NoteColumn {
  const jianzi: JianziState = {
    ...createEmptyState(),
    toneType: "散",
    rightAction: "乚",
    stringNumber: "一",
  };
  return {
    id: "note-1",
    jianpuNumber: null,
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi,
    ...overrides,
  };
}

describe("formatScoreAsText", () => {
  it("includes title when provided", () => {
    const notes = [makeNote()];
    const text = formatScoreAsText(notes, { title: "测试曲" });
    expect(text).toContain("# 测试曲");
  });

  it("给了定弦就写在标题下一行（导出给别人弹，不讲定弦差半音）", () => {
    const notes = [makeNote()];
    const text = formatScoreAsText(notes, {
      title: "紧五弦曲",
      tuning: "蕤宾调 · 紧五弦 · 1=B♭",
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("# 紧五弦曲");
    expect(lines[1]).toBe("定弦：蕤宾调 · 紧五弦 · 1=B♭");
  });

  it("不给定弦时输出与从前一致（不多出空行）", () => {
    const notes = [makeNote()];
    const text = formatScoreAsText(notes, { title: "测试曲" });
    expect(text.split("\n")[1]).toBe("");
  });

  it("题跋按传统次序印在谱头谱尾：别名 → 定弦 → 解题 …… 后记", () => {
    const notes = [makeNote(), makeNote({ id: "note-2" })];
    const text = formatScoreAsText(notes, {
      title: "流水",
      alias: "七十二滚拂",
      tuning: "正调 · 1=F",
      annotation: "据《天闻阁琴谱》。",
      postscript: "句读从张子谦本。",
    });
    const lines = text.split("\n");
    // 谱头照明代琴谱的次序：标题 → 别名 → 所用调 → 琴操解题，其后空一行
    expect(lines.slice(0, 5)).toEqual([
      "# 流水",
      "别名：七十二滚拂",
      "定弦：正调 · 1=F",
      "解题：据《天闻阁琴谱》。",
      "",
    ]);
    // 后记在「共 N 音」之后；谱是谱，题跋是题跋
    expect(text.endsWith("共 2 音\n\n后记：句读从张子谦本。")).toBe(true);
  });

  it("题跋只有空白时等于没给（输出与从前逐字节相同）", () => {
    const notes = [makeNote()];
    expect(
      formatScoreAsText(notes, {
        title: "测试曲",
        alias: "  ",
        annotation: "",
        postscript: "\n ",
      }),
    ).toBe(formatScoreAsText(notes, { title: "测试曲" }));
  });

  it("分段：段头印在段首那一音之前，段号由核心顺次算出来", () => {
    // 段号不存盘（存了就会和实际位置打架），所以这里验的是「核心排出来了」
    const notes = [
      makeNote({ id: "n1", jianpuNumber: "5" }),
      makeNote({ id: "n2", jianpuNumber: "1", section: { title: "入慢" } }),
      makeNote({ id: "n3", jianpuNumber: "2" }),
    ];
    const text = formatScoreAsText(notes, { title: "流水" });
    const lines = text.split("\n");
    const at = lines.indexOf("一、入慢");
    expect(at).toBeGreaterThan(-1);
    // 段头自成一整行：前面是上一段的空行，后面紧接段首那一音的行
    expect(lines[at - 1]).toBe("");
    expect(lines[at + 1]).toBe("1    2");
    expect(text.endsWith("共 3 音")).toBe(true);
  });

  it("有段无题：只写段号「一」", () => {
    // `{}` 不是「没分段」——它明确说了「这一段开始了，只是没取名字」
    const text = formatScoreAsText([makeNote({ section: {} })], { title: "曲" });
    expect(text.split("\n")[2]).toBe("一");
  });

  it("没有段标记时输出与从前逐字节相同", () => {
    const notes = [
      makeNote({ id: "n1", jianpuNumber: "5" }),
      makeNote({ id: "n2", jianpuNumber: "6" }),
    ];
    const plain = formatScoreAsText(notes);
    expect(plain).not.toContain("一、");
    // 简谱 / 减字 / 空行 / 共 N 音 —— 没有段时多出一行就是加错
    expect(plain.split("\n").length).toBe(4);
  });

  it("纸上的段头与文本导出用同一张编号表", () => {
    // 屏幕只写段名，纸上要写「一、入慢」——编号回核心要，不在 TS 里另抄一份
    const notes = [
      makeNote({ id: "n1", section: { title: "引子" } }),
      makeNote({ id: "n2" }),
      makeNote({ id: "n3", section: {} }),
    ];
    const printed = sectionHeadingsByNote(notes);
    expect(printed.get(0)).toBe("一、引子");
    expect(printed.has(1)).toBe(false);
    expect(printed.get(2)).toBe("二");

    // 逐字对齐文本导出：两边一旦分家就会红
    const text = formatScoreAsText(notes);
    for (const heading of printed.values()) {
      expect(text.split("\n")).toContain(heading);
    }
  });

  it("段名两端空白不进纸：` 入慢 ` 与 `入慢` 印出来一样", () => {
    const printed = sectionHeadingsByNote([
      makeNote({ id: "n1", section: { title: "  入慢  " } }),
    ]);
    expect(printed.get(0)).toBe("一、入慢");
  });

  it("没有分段时纸上的段头表是空的（不去麻烦引擎）", () => {
    expect(sectionHeadingsByNote([makeNote(), makeNote()]).size).toBe(0);
  });

  it("formats jianpu and jianzi lines", () => {
    const notes = [
      makeNote({ jianpuNumber: "5", jianzi: { ...createEmptyState(), toneType: "散", rightAction: "乚", stringNumber: "一" } }),
      makeNote({ jianpuNumber: "6", jianzi: { ...createEmptyState(), toneType: "散", rightAction: "乚", stringNumber: "二" } }),
    ];
    const text = formatScoreAsText(notes);
    const [jianpuLine, jianziLine] = text.split("\n");
    expect(jianpuLine).toContain("5");
    expect(jianpuLine).toContain("6");
    expect(jianziLine).toContain("散挑一");
    expect(jianziLine).toContain("散挑二");
  });

  it("inserts bar lines based on beatsPerBar", () => {
    const notes = [
      makeNote({ jianpuNumber: "1" }),
      makeNote({ jianpuNumber: "2" }),
      makeNote({ jianpuNumber: "3" }),
      makeNote({ jianpuNumber: "4" }),
      makeNote({ jianpuNumber: "5" }),
    ];
    const text = formatScoreAsText(notes, { beatsPerBar: 4 });
    const lines = text.split("\n");
    expect(lines[0]).toContain("|");
  });

  it("renders dash for missing jianpu number", () => {
    const notes = [makeNote()];
    const text = formatScoreAsText(notes);
    expect(text).toContain("-");
  });

  it("renders octave markers", () => {
    const notes = [
      makeNote({ jianpuNumber: "5", jianpuOctave: "·" }),
      makeNote({ jianpuNumber: "3", jianpuOctave: "," }),
    ];
    const text = formatScoreAsText(notes);
    expect(text).toContain("5·");
    expect(text).toContain("3,");
  });

  it("renders double-octave markers", () => {
    const notes = [
      makeNote({ jianpuNumber: "1", jianpuOctave: "··" }),
      makeNote({ jianpuNumber: "1", jianpuOctave: ",," }),
    ];
    const text = formatScoreAsText(notes);
    expect(text).toContain("1··");
    expect(text).toContain("1,,");
  });

  it("给了编码就多输出一行码（没有码的位置写 -）", () => {
    const notes = [
      makeNote({ jianpuNumber: "5" }),
      makeNote({ jianpuNumber: "6" }),
    ];
    const lines = formatScoreAsText(notes, { codes: ["st1", null] }).split("\n");
    expect(lines).toHaveLength(5); // 简谱 / 减字 / 编码 / 空行 / 共 N 音
    expect(lines[0]).toContain("5");
    expect(lines[1]).toContain("散挑一");
    expect(lines[2]).toContain("st1");
    expect(lines[2]).toContain("-");
  });

  it("有歌词时在减字之后加一行歌词", () => {
    const notes = [
      makeNote({ jianpuNumber: "5", lyric: "清" }),
      makeNote({ jianpuNumber: "6", lyric: "和" }),
    ];
    const lines = formatScoreAsText(notes).split("\n");
    expect(lines[1]).toContain("散挑一");
    expect(lines[2]).toContain("清");
    expect(lines[2]).toContain("和");
  });

  it("简谱 / 减字 / 歌词 / 编码四行的顺序与纸谱一致", () => {
    const notes = [
      makeNote({ jianpuNumber: "5", lyric: "清" }),
      makeNote({ jianpuNumber: "6", lyric: "和" }),
    ];
    const lines = formatScoreAsText(notes, { codes: ["st1", "st2"] }).split("\n");
    expect(lines[0]).toContain("5");
    expect(lines[1]).toContain("散挑一");
    expect(lines[2]).toContain("清");
    expect(lines[3]).toContain("st1");
  });

  it("没有歌词也没有码时仍是老的两行（不多出空行）", () => {
    const notes = [makeNote(), makeNote()];
    const lines = formatScoreAsText(notes).split("\n");
    expect(lines).toHaveLength(4); // 简谱 / 减字 / 空行 / 共 N 音
  });

  it("减字上的结构记号导出时挂在减字串之后，不丢记号", () => {
    const notes = [
      makeNote({ jianzi: { ...createEmptyState(), toneType: "散", rightAction: "乚", stringNumber: "一", structureMark: "少息" } }),
      makeNote({ jianzi: { ...createEmptyState(), toneType: "散", rightAction: "乚", stringNumber: "二", structureMark: "再作" } }),
    ];
    const lines = formatScoreAsText(notes).split("\n");
    expect(lines[1]).toContain("散挑一〔少息〕");
    expect(lines[1]).toContain("散挑二〔再作〕");
  });

  it("没有结构记号时减字行与从前一致（不带多余的括号）", () => {
    const notes = [makeNote({ jianzi: { ...createEmptyState(), toneType: "散", rightAction: "乚", stringNumber: "一" } })];
    const lines = formatScoreAsText(notes).split("\n");
    // 末尾的 pad 空格会被 join 后的 trimEnd 收掉，所以行尾就是「散挑一」；
    // 关键是不该多出〔…〕括号。
    expect(lines[1]).toBe("散挑一");
    expect(lines[1]).not.toContain("〔");
  });

  // 码尾时值：不标就没有节奏，粘回去整首谱被拍平成一串四分音符。
  // 这里的写法必须与 Rust `decode_batch_json` 的解析一致（verify-wasm 验那一侧）。
  it("annotateRhythm：每个码尾带时值，附点加 .", () => {
    const notes = [
      makeNote({ jianpuNumber: "5", duration: "八分", jianpuDot: true }),
      makeNote({ jianpuNumber: "6", duration: "全" }),
      makeNote({ jianpuNumber: "1", duration: "十六分" }),
      makeNote({ jianpuNumber: "2", duration: "二分" }),
    ];
    const line = formatScoreAsText(notes, {
      codes: ["st1", "st2", "st3", "st4"],
      annotateRhythm: true,
    }).split("\n")[2];
    expect(line).toContain("st1:8.");
    expect(line).toContain("st2:1");
    expect(line).toContain("st3:16");
    expect(line).toContain("st4:2");
  });

  it("annotateRhythm：休止符写 r（没有码，但占拍）", () => {
    const notes = [
      makeNote({ jianpuNumber: "0", duration: "二分" }),
      makeNote({ jianpuNumber: "5", duration: "四分" }),
    ];
    const line = formatScoreAsText(notes, {
      codes: [null, "st1"],
      annotateRhythm: true,
    }).split("\n")[2];
    expect(line).toContain("r:2");
    expect(line).toContain("st1:4");
  });

  it("annotateRhythm：编不出码的位置仍是 -，不伪造一个头顶替", () => {
    const notes = [makeNote({ jianpuNumber: "5", duration: "四分" })];
    const line = formatScoreAsText(notes, {
      codes: [null],
      annotateRhythm: true,
    }).split("\n")[2];
    expect(line.trim()).toBe("-");
  });
});

describe("formatScoreAsStructured", () => {
  const rich: NoteColumn[] = [
    makeNote({
      id: "n1",
      jianpuNumber: "5",
      duration: "四分",
      lyric: "宫",
      jianzi: {
        ...createEmptyState(),
        toneType: "散",
        rightAction: "乚",
        stringNumber: "一",
      },
    }),
    makeNote({
      id: "n2",
      jianpuNumber: "6",
      jianpuOctave: "·",
      duration: "八分",
      jianpuDot: true,
      jianzi: {
        ...createEmptyState(),
        toneType: "按",
        leftFinger: "大",
        hui: "九",
        fen: "六",
        slide: "绰",
        rightAction: "勾",
        stringNumber: "四",
        structureMark: "少息",
      },
      lianmei: { kind: "同声", headId: "n1" },
      section: { title: "引子" },
    }),
    makeNote({
      id: "n3",
      jianpuNumber: "1",
      jianpuOctave: "··",
      duration: "全",
      jianzi: {
        ...createEmptyState(),
        toneType: "泛",
        rightAction: "挑",
        stringNumber: "七",
      },
      section: {},
    }),
    makeNote({
      id: "n4",
      jianpuNumber: "2",
      duration: "四分",
      jianzi: {
        ...createEmptyState(),
        toneType: "散",
        rightAction: "乚",
        stringNumber: "二",
      },
    }),
  ];

  it("导出的是带版本、小节与分段的中间层 JSON", () => {
    const doc = JSON.parse(
      formatScoreAsStructured(rich, {
        title: "测试曲",
        tuning: "正调 · 1=F",
        beatsPerBar: 4,
        alias: "别名",
        annotation: "解题",
        postscript: "后记",
      }),
    );
    expect(doc.schemaVersion).toBe(1);
    expect(doc.meta).toEqual({
      title: "测试曲",
      alias: "别名",
      tuning: "正调 · 1=F",
      annotation: "解题",
      postscript: "后记",
      beatsPerBar: 4,
    });
    expect(doc.notes).toHaveLength(4);
    expect(doc.notes[1].pitch).toEqual({
      number: "6",
      octave: "·",
      duration: "八分",
      dotted: true,
    });
    expect(doc.notes[1].fingering.structureMark).toBe("少息");
    expect(doc.notes[1].section).toEqual({ title: "引子" });
    expect(doc.notes[2].section).toEqual({});
    // 段首重置小节号；全音符满一小节，后一音进第 2 小节
    expect(doc.notes.map((n: { bar: number }) => n.bar)).toEqual([1, 1, 1, 2]);
    expect(doc.sections.map((s: { heading: string }) => s.heading)).toEqual([
      "一、引子",
      "二",
    ]);
    expect(
      doc.bars.map((b: { sectionOrdinal: number; bar: number }) => [
        b.sectionOrdinal,
        b.bar,
      ]),
    ).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
      [2, 2],
    ]);
    expect(doc.lossy.map((l: { field: string }) => l.field)).toEqual([
      "id",
      "lianmei",
    ]);
    expect(
      doc.lossy.every((l: { reason: string }) => l.reason.trim().length > 0),
    ).toBe(true);
  });

  it("过桥读回：音数、指法、音高节奏与分段一致，有损项只丢 id 与 lianmei", () => {
    const exported = formatScoreAsStructured(rich, {
      title: "测试曲",
      beatsPerBar: 4,
    });
    const doc = JSON.parse(exported);
    const parsed = JSON.parse(getWasmSync().parse_structured_json(exported));
    expect(parsed.meta).toEqual(doc.meta);
    expect(parsed.notes).toHaveLength(doc.notes.length);
    parsed.notes.forEach(
      (got: Record<string, unknown>, i: number) => {
        const src = rich[i];
        expect(got.id).toBe(`structured-${i}`);
        expect(got.jianpuNumber).toBe(src.jianpuNumber);
        expect(got.jianpuOctave).toBe(src.jianpuOctave);
        expect(got.duration).toBe(src.duration);
        expect(got.jianpuDot).toBe(src.jianpuDot);
        expect(got.jianzi).toEqual(doc.notes[i].fingering);
        expect(got.lyric ?? null).toBe(src.lyric ?? null);
        expect(got.section ?? null).toEqual(src.section ?? null);
        // 有损项真的丢了：lianmei 不在读回结果里
        expect("lianmei" in got).toBe(false);
      },
    );
  });

  it("时值名不认识时转抛核心原文", () => {
    expect(() =>
      formatScoreAsStructured([
        makeNote({ duration: "三十二分" as NoteColumn["duration"] }),
      ]),
    ).toThrow(/第 1 个音.*三十二分/);
  });
});

describe("formatAlignedRows", () => {
  it("四行同列对齐，缺徽位时回溯指出断环而不猜音高", () => {
    const doc = formatAlignedRows([
      makeNote({ jianpuNumber: "5" }),
      makeNote({
        id: "n2",
        jianpuNumber: null,
        jianzi: {
          ...createEmptyState(),
          toneType: "按",
          leftFinger: "大",
          rightAction: "勾",
          stringNumber: "四",
        },
      }),
    ]);
    expect(doc.rows.staff).toHaveLength(2);
    expect(doc.rows.tab[0]).toBe("散·1弦");
    expect(doc.columns[0].jianpuSource).toBe("score");
    expect(doc.columns[1].staff).toBeNull();
    const pitch = doc.columns[1].trace.find((s) => s.stage === "pitch");
    expect(pitch?.status).toBe("missing");
    expect(pitch?.nextAction).toBeTruthy();
    expect(doc.summary.caveat).toContain("代理");
  });

  it("未知定弦报错，不回落正调", () => {
    expect(() =>
      formatAlignedRows([makeNote()], { tuningId: "nope" }),
    ).toThrow(/未知定弦/);
  });

  it("三行 / 拍号 / 出处形状齐全（#84，旧 .wasm 下薄壳归一不编造）", () => {
    const doc = formatAlignedRows(
      [makeNote({ jianpuNumber: "5" }), makeNote({ id: "n2" })],
      {
        meterChanges: [{ atIndex: 1, beatsPerBar: 3 }],
        provenance: {
          collection: " 某谱集 ",
          editionHolder: "",
          school: "浙派",
        },
      },
    );
    // 三行是四行子集、与列等长
    expect(doc.threeRows.staff).toEqual(doc.rows.staff);
    expect(doc.threeRows.jianpu).toEqual(doc.rows.jianpu);
    expect(doc.threeRows.jianzi).toEqual(doc.rows.jianzi);
    expect(doc.threeRows.staff).toHaveLength(2);
    // 拍号变化回显且列级标记对齐
    expect(doc.meterChanges).toEqual([{ atIndex: 1, beatsPerBar: 3 }]);
    expect(doc.columns[1].meterChange).toBe(true);
    expect(doc.columns[1].beatsPerBar).toBe(3);
    expect(doc.columns[0].meterChange).toBe(false);
    // 出处修剪空字段后回显；音色行与列等长（旧产物显「未知」不猜）
    expect(doc.provenance?.collection).toBe("某谱集");
    expect(doc.provenance?.school).toBe("浙派");
    expect(doc.provenance?.editionHolder ?? null).toBeNull();
    expect(doc.rows.toneMarker).toHaveLength(2);
    expect(doc.columns[0].toneMarker).toBeTruthy();
  });
});

describe("downloadTextFile", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:url"),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a link and triggers download", () => {
    const clickSpy = vi.fn();
    const appendSpy = vi.fn();
    const removeSpy = vi.fn();

    vi.stubGlobal("document", {
      createElement: vi.fn(() => ({
        href: "",
        download: "",
        click: clickSpy,
      })),
      body: {
        appendChild: appendSpy,
        removeChild: removeSpy,
      },
    });

    downloadTextFile("hello", "test.txt");

    expect(appendSpy).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalled();
  });
});

/*
 * 黄金文本：**迁移前的 TS 实现**在 2026-12-01 产出的，与 Rust 侧
 * `score_text.rs::golden_matches_typescript_implementation` 是同一批字符串。
 *
 * 两侧各钉一遍不是重复劳动，钉的是不同的东西：Rust 侧钉排版规则
 * （小节线断点、结构记号挂哪、格子怎么补），这里钉**桥接**——
 * wire 上的字段名有没有对上、`structureMark` / `lyric` / `codes` 有没有在路上丢掉。
 * 前端如果把 `structureMark` 忘了塞进 payload，Rust 单测照样全绿，
 * 导出的文本却少了〔少息〕，用户读回去就丢了一个记号。
 */
describe("formatScoreAsText 黄金文本", () => {
  const st = (o: Partial<JianziState>): JianziState => ({
    ...createEmptyState(),
    ...o,
  });

  const RICH: NoteColumn[] = [
    makeNote({
      id: "1",
      jianpuNumber: "5",
      duration: "全",
      lyric: "花",
      jianzi: st({ toneType: "散", rightAction: "乚", stringNumber: "一" }),
    }),
    makeNote({
      id: "2",
      jianpuNumber: "1",
      jianpuOctave: "·",
      duration: "二分",
      jianpuDot: true,
      lyric: "非",
      jianzi: st({
        toneType: "按",
        leftFinger: "大",
        hui: "九",
        rightAction: "乚",
        stringNumber: "四",
      }),
    }),
    makeNote({
      id: "3",
      jianpuNumber: "0",
      duration: "四分",
      lyric: "",
      jianzi: createEmptyState(),
    }),
    makeNote({
      id: "4",
      duration: "八分",
      lyric: "花",
      jianzi: st({
        toneType: "泛",
        leftFinger: "中",
        hui: "十",
        rightAction: "勹",
        stringNumber: "二",
        structureMark: "少息",
      }),
    }),
    makeNote({
      id: "5",
      jianpuNumber: "6",
      jianpuOctave: ",",
      duration: "十六分",
      lyric: "雾",
      jianzi: st({
        toneType: "按",
        leftFinger: "名",
        hui: "十",
        rightAction: "木",
        stringNumber: "三",
        slide: "绰",
      }),
    }),
    makeNote({
      id: "6",
      duration: "四分",
      lyric: "",
      jianzi: st({ toneType: "散", rightAction: "乚", stringNumber: "七" }),
    }),
    makeNote({
      id: "7",
      jianpuNumber: "2",
      duration: "二分",
      jianpuDot: true,
      lyric: "散",
      jianzi: st({
        toneType: "按",
        leftFinger: "食",
        hui: "七",
        fen: "六",
        rightAction: "勾",
        stringNumber: "五",
        slide: "吟",
      }),
    }),
  ];

  const CODES: (string | null)[] = [
    "st1",
    null,
    null,
    "ad9k4",
    "ad9g4",
    null,
    "st7",
  ];

  it("逐字符相同（含结构记号、歌词、空码位、时值标注）", () => {
    expect(
      formatScoreAsText(RICH, {
        title: "测试曲",
        tuning: "正调 · 1=F",
        beatsPerBar: 4,
        codes: CODES,
        annotateRhythm: true,
      }),
    ).toBe(
      "# 测试曲\n定弦：正调 · 1=F\n\n5    | 1·   0    | -    6,   -    | 2\n散挑一  | 大九挑四      | 泛 中十勾二〔少息〕 名十绰抹三 散挑七  | 食七六勾五吟\n花    | 非         | 花    雾         | 散\nst1:1 | -    r:4  | ad9k4:8 ad9g4:16 -    | st7:2.\n\n共 7 音",
    );
  });

  it("不给码、不给标题时是纯三行（旧格式不受影响）", () => {
    expect(formatScoreAsText(RICH, { beatsPerBar: 3 })).toBe(
      "5    | 1·   | 0    -    6,   -    | 2\n散挑一  | 大九挑四 |      泛 中十勾二〔少息〕 名十绰抹三 散挑七  | 食七六勾五吟\n花    | 非    |      花    雾         | 散\n\n共 7 音",
    );
  });
});

describe("formatScoreAsText 核心报错", () => {
  /*
   * 时值名不在表里时，核心抛异常、薄壳原样转抛。
   * 这条路径不走「降级」：导出一份时值错位的文本，比不出文件更难查。
   */
  it("时值名不认识时抛出核心给的原文（带上第几个音）", () => {
    const notes = [
      makeNote({ duration: "三十二分" as NoteColumn["duration"] }),
    ];
    expect(() =>
      formatScoreAsText(notes, { codes: ["st1"], annotateRhythm: true }),
    ).toThrow(/第 1 个音.*三十二分/);
  });
});
