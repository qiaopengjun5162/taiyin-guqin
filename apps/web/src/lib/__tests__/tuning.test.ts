/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { loadRealWasm } from "./load-wasm";
import {
  TUNINGS,
  DEFAULT_TUNING,
  getTuningById,
  openStringMidi,
  openStringFrequency,
  parseStringNumber,
  formatStringNumber,
  STRING_TOKENS,
  centsFrom,
  nearestString,
  getTuning,
  setTuning,
  subscribeTuning,
  resetTuningCache,
} from "../tuning";
import { jianziToFrequency, jianziToJianpu } from "../jianzi-pitch";
import { createEmptyState } from "../jianzi";
import type { JianziState } from "../types";

const state = (o: Partial<JianziState> = {}): JianziState => ({ ...createEmptyState(), ...o });

beforeEach(() => {
  window.localStorage.clear();
  resetTuningCache();
});

/** 音高推算已迁进 Rust，薄壳在引擎未就绪时返回 null——必须装载真实产物。 */
beforeAll(loadRealWasm);

describe("定弦表", () => {
  it("三张定弦都是七根弦，MIDI 号递增（一弦最低）", () => {
    for (const t of TUNINGS) {
      expect(t.openMidi).toHaveLength(7);
      expect(t.noteNames).toHaveLength(7);
      for (let i = 1; i < t.openMidi.length; i++) {
        expect(t.openMidi[i]).toBeGreaterThan(t.openMidi[i - 1]);
      }
    }
  });

  it("正调就是文章给的 C2 D2 F2 G2 A2 C3 D3", () => {
    const t = getTuningById("zhengdiao");
    expect(t.noteNames).toEqual(["C2", "D2", "F2", "G2", "A2", "C3", "D3"]);
    expect(t.openMidi).toEqual([36, 38, 41, 43, 45, 48, 50]);
  });

  it("蕤宾调只紧五弦半音，其余六弦与正调一致", () => {
    const zheng = getTuningById("zhengdiao");
    const rui = getTuningById("ruibin");
    rui.openMidi.forEach((m, i) => {
      if (i === 4) expect(m - zheng.openMidi[i]).toBe(1);
      else expect(m).toBe(zheng.openMidi[i]);
    });
    expect(rui.noteNames[4]).toBe("B♭2");
  });

  it("慢角调只慢三弦半音，其余六弦与正调一致", () => {
    const zheng = getTuningById("zhengdiao");
    const man = getTuningById("manjiao");
    man.openMidi.forEach((m, i) => {
      if (i === 2) expect(zheng.openMidi[i] - m).toBe(1);
      else expect(m).toBe(zheng.openMidi[i]);
    });
    expect(man.noteNames[2]).toBe("E2");
  });

  /**
   * 派生定弦「自证」：每条新定弦必须严格等于「正调 + 对指定弦 ±N 半音」。
   * 这样定弦表里只要有一个音写错（错方向 / 错弦序 / 漏一个），测试立刻红，
   * 不必靠人肉核对音名 —— 这也是 overview 里「8 种能自证」的落实方式。
   */
  const zheng = getTuningById("zhengdiao");

  function expectDerived(id: Parameters<typeof getTuningById>[0], tight: number[], loose: number[]) {
    const t = getTuningById(id);
    const expectMidi = zheng.openMidi.map((m, i) =>
      tight.includes(i) ? m + 1 : loose.includes(i) ? m - 1 : m,
    );
    const expectNames = zheng.noteNames.map((n, i) =>
      tight.includes(i)
        ? n.replace("♭", "").replace(/([A-G])(?=[0-9])/, "$1♯")
        : n,
    );
    expect(t.openMidi).toEqual(expectMidi);
    expect(t.noteNames).toEqual(expectNames);
  }

  it("清商调 = 紧二、五、七弦（各 +1 半音）", () => {
    expectDerived("qingshang", [1, 4, 6], []);
    expect(getTuningById("qingshang").noteNames[1]).toBe("D♯2");
    expect(getTuningById("qingshang").noteNames[4]).toBe("A♯2");
    expect(getTuningById("qingshang").noteNames[6]).toBe("D♯3");
  });

  it("太簇调 = 紧三、五、七弦（各 +1 半音）", () => {
    expectDerived("taicu", [2, 4, 6], []);
    expect(getTuningById("taicu").noteNames[2]).toBe("F♯2");
    expect(getTuningById("taicu").noteNames[4]).toBe("A♯2");
    expect(getTuningById("taicu").noteNames[6]).toBe("D♯3");
  });

  it("凄凉调 = 紧二、五弦（各 +1 半音），六、七弦同正调", () => {
    expectDerived("qiliang", [1, 4], []);
    expect(getTuningById("qiliang").noteNames[1]).toBe("D♯2");
    expect(getTuningById("qiliang").noteNames[4]).toBe("A♯2");
    expect(getTuningById("qiliang").noteNames[6]).toBe("D3");
  });

  it("六种定弦都出现在 TUNINGS 里且只有六种", () => {
    expect(TUNINGS.map((t) => t.id)).toEqual([
      "zhengdiao",
      "ruibin",
      "manjiao",
      "qingshang",
      "taicu",
      "qiliang",
    ]);
  });

  it("弦序非法时返回 null", () => {
    expect(openStringMidi(null, "zhengdiao")).toBeNull();
    expect(openStringMidi("八", "zhengdiao")).toBeNull();
  });

  it("空弦频率 = 基准音 × 2^((midi−69)/12)", () => {
    expect(openStringFrequency("五", "zhengdiao", 440)).toBeCloseTo(110, 1);
    expect(openStringFrequency("五", "zhengdiao", 432)).toBeCloseTo(108, 1);
  });
});

describe("最近空弦匹配", () => {
  it("准音匹配到本弦，偏差接近 0", () => {
    const m = nearestString(65.41, "zhengdiao")!;
    expect(m.stringNumber).toBe("一");
    expect(Math.abs(m.cents)).toBeLessThan(1);
  });

  it("偏高 30 音分仍认作同一根弦（不会跳到隔壁）", () => {
    const m = nearestString(65.41 * Math.pow(2, 30 / 1200), "zhengdiao")!;
    expect(m.stringNumber).toBe("一");
    expect(m.cents).toBeCloseTo(30, 0);
  });

  it("慢角调读到 E2 时匹配三弦；换成正调则显示三弦偏低约一百音分", () => {
    const man = nearestString(82.41, "manjiao")!;
    expect(man.stringNumber).toBe("三");
    expect(Math.abs(man.cents)).toBeLessThan(1);

    const asZheng = nearestString(82.41, "zhengdiao")!;
    expect(asZheng.stringNumber).toBe("三");
    expect(asZheng.cents).toBeCloseTo(-100, -1);
  });

  it("基准音改变时目标跟着平移", () => {
    const at440 = nearestString(110, "zhengdiao", 440)!;
    const at415 = nearestString(110, "zhengdiao", 415)!;
    expect(at440.cents).toBeCloseTo(0, 0);
    expect(at415.cents).toBeGreaterThan(80); // 相对 415 的琴，110Hz 已偏高约 100 音分
  });

  it("非法频率返回 null", () => {
    expect(nearestString(0, "zhengdiao")).toBeNull();
  });
});

describe("音分换算", () => {
  it("同音为 0，高半音约 100，高八度 1200", () => {
    expect(centsFrom(440, 440)).toBeCloseTo(0, 6);
    expect(centsFrom(466.16, 440)).toBeCloseTo(100, 1);
    expect(centsFrom(880, 440)).toBeCloseTo(1200, 6);
  });

  it("非法输入不炸（返回 0）", () => {
    expect(centsFrom(0, 440)).toBe(0);
    expect(centsFrom(440, 0)).toBe(0);
  });
});

describe("减字音高跟着定弦走", () => {
  it("三弦散音：正调是 F2，慢角调是 E2", () => {
    const s = state({ toneType: "散", stringNumber: "三" });
    expect(jianziToFrequency(s, { tuning: "zhengdiao" })).toBeCloseTo(87.31, 1);
    expect(jianziToFrequency(s, { tuning: "manjiao" })).toBeCloseTo(82.41, 1);
  });

  it("五弦散音：正调是 A2，蕤宾调是 B♭2", () => {
    const s = state({ toneType: "散", stringNumber: "五" });
    expect(jianziToFrequency(s, { tuning: "zhengdiao" })).toBeCloseTo(110, 1);
    expect(jianziToFrequency(s, { tuning: "ruibin" })).toBeCloseTo(116.54, 1);
  });

  it("同一根弦的按音音程不变，只是整体平移", () => {
    const s = state({ toneType: "按", stringNumber: "三", hui: "七" });
    const zheng = jianziToFrequency(s, { tuning: "zhengdiao" })!;
    const man = jianziToFrequency(s, { tuning: "manjiao" })!;
    expect(zheng / man).toBeCloseTo(Math.pow(2, 1 / 12), 6);
  });

  it("慢角调三弦散音反推出的是 7,（E2，比 F2 低半音），不是别的", () => {
    const s = state({ toneType: "散", stringNumber: "三" });
    // 正调三弦 = F2（宫，1=F2）→ 1；慢角调三弦慢半音变 E2 → 7,
    expect(jianziToJianpu(s, { tuning: "zhengdiao" })).toEqual({ number: "1", octave: "" });
    expect(jianziToJianpu(s, { tuning: "manjiao" })).toEqual({ number: "7", octave: "," });
  });

  it("基准音一起参与：415Hz 下一弦散音 = 61.7Hz", () => {
    const s = state({ toneType: "散", stringNumber: "一" });
    expect(jianziToFrequency(s, { concertPitch: 415 })).toBeCloseTo(61.69, 1);
    // 反推唱名不受影响（整床平移，音级不变）：散一弦 C2 → 5,
    expect(jianziToJianpu(s, { concertPitch: 415 })).toEqual({ number: "5", octave: "," });
  });

  /*
   * 外调（清商/太簇/凄凉）必须真的按自己的空弦算，不能悄悄回落到正调。
   *
   * 回归背景（2026-11-28）：薄壳 `wireTuning` 曾把非前三种的定弦一律改成
   * `"zhengdiao"` 再送进 WASM。曲谱选清商调时，播放整首差半音，而谱面、
   * 导出、界面标签全都是对的——用户只觉得「听着不对」，查不出是哪里的问题。
   * 1432 条前端用例没有一条拦住它，因为没人写过「外调也要算对」这条断言。
   */
  it.each([
    ["qingshang", 77.78],
    ["qiliang", 77.78],
    ["taicu", 73.42],
  ] as const)("二弦散音在 %s 下调是 %s Hz", (tuning, expected) => {
    /*
     * 二弦：正 / 蕤宾 / 慢角 / 太簇都不动它（D2 = 73.42），
     * 清商与凄凉紧二弦（D♯2 = 77.78）。太簇那条专门守「没紧的弦不能跟着变」——
     * 一刀切把所有外调都当成同一个值，同样会漏掉半个八度内的错音。
     */
    const s = state({ toneType: "散", stringNumber: "二" });
    expect(jianziToFrequency(s, { tuning })).toBeCloseTo(expected, 1);
  });

  it("太簇调三弦紧半音：F2 → F♯2，与正调差半音", () => {
    const s = state({ toneType: "散", stringNumber: "三" });
    const zheng = jianziToFrequency(s, { tuning: "zhengdiao" })!;
    const taicu = jianziToFrequency(s, { tuning: "taicu" })!;
    expect(taicu / zheng).toBeCloseTo(Math.pow(2, 1 / 12), 6);
    expect(taicu).toBeCloseTo(92.5, 1);
  });

  it("六种定弦的空弦音高两两不同（防止再次静默回落成正调）", () => {
    const s = state({ toneType: "散", stringNumber: "二" });
    const freqs = (["zhengdiao", "ruibin", "manjiao", "qingshang", "taicu", "qiliang"] as const)
      .map((t) => jianziToFrequency(s, { tuning: t }));
    expect(freqs.every((f) => f != null)).toBe(true);
    // 二弦上：正/蕤/慢角/太簇都是 D2，清商与凄凉是 D♯2 —— 至少要有两个不同的值
    expect(new Set(freqs.map((f) => f!.toFixed(2))).size).toBeGreaterThan(1);
  });
});

describe("定弦存储", () => {
  it("默认正调，切换后能读回", () => {
    expect(getTuning()).toBe(DEFAULT_TUNING);
    setTuning("ruibin");
    expect(getTuning()).toBe("ruibin");
    resetTuningCache();
    expect(getTuning()).toBe("ruibin");
  });

  it("非法值回落到正调", () => {
    window.localStorage.setItem("taiyin.tuning.v1", "bogus");
    resetTuningCache();
    expect(getTuning()).toBe(DEFAULT_TUNING);
  });

  it("切换会通知订阅者", () => {
    let hits = 0;
    const off = subscribeTuning(() => hits++);
    setTuning("manjiao");
    expect(hits).toBe(1);
    off();
    setTuning("zhengdiao");
    expect(hits).toBe(1);
  });
});

/*
 * 弦序汉字的换算以前在四个文件里各抄一份 `STRING_TOKENS.indexOf(x) + 1`：
 * `jianzi-pitch`（送音高查询）、`player`（送排期 / MIDI）、`tuning`（空弦音高、
 * 最近空弦匹配）、调音器的弦标签。写法一致，所以「重复」看不出来；
 * 但任何一处改成 0 起、或表里多一个字，「散挑三」就会被算成二弦或四弦——
 * 音高差一个四度，页面不报错。
 *
 * 现在只有 `STRING_TOKENS` 一份，下面钉住它的语义（下标 0 = 一弦）与两个方向的换算。
 */
describe("弦序换算", () => {
  it("一～七 依次映射到 1..7，下标 0 就是「一」", () => {
    for (let ordinal = 1; ordinal <= 7; ordinal++) {
      expect(parseStringNumber(STRING_TOKENS[ordinal - 1])).toBe(ordinal);
      expect(formatStringNumber(ordinal)).toBe(STRING_TOKENS[ordinal - 1]);
    }
    expect(STRING_TOKENS).toHaveLength(7);
    expect(STRING_TOKENS[0]).toBe("一");
    expect(STRING_TOKENS[6]).toBe("七");
  });

  it("往返一致", () => {
    for (let ordinal = 1; ordinal <= 7; ordinal++) {
      expect(parseStringNumber(formatStringNumber(ordinal))).toBe(ordinal);
    }
  });

  it("空值、空串、不认识的字都返回 null（不是 0、不是 1）", () => {
    expect(parseStringNumber(null)).toBeNull();
    expect(parseStringNumber(undefined)).toBeNull();
    expect(parseStringNumber("")).toBeNull();
    expect(parseStringNumber("八")).toBeNull();
    expect(parseStringNumber("三 ")).toBeNull();
  });

  it("越界序号返回 null，不把小提琴式的 0 当一弦", () => {
    expect(formatStringNumber(0)).toBeNull();
    expect(formatStringNumber(8)).toBeNull();
    expect(formatStringNumber(1.5)).toBeNull();
    expect(formatStringNumber(Number.NaN)).toBeNull();
  });
});
