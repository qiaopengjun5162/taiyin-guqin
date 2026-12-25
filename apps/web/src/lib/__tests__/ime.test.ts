/**
 * @vitest-environment jsdom
 *
 * 输入法门面（`@/lib/ime`）与真实 WASM 的契约测试。
 *
 * ## 为什么不用替身
 *
 * `ime-not-ready.test.ts` 钉住的是「没引擎时怎么降级」；这里钉的是反方向：
 * 引擎就绪后，门面的请求形状、响应拆包、错误码翻译与 Rust 线协议逐字对得上。
 * 替身要和 Rust 保持同步，而真实产物不会撒谎（与 `is-complete-parity.test.ts` 同一理由）。
 *
 * 覆盖六类行为：
 * - `new` 的快照骨架（版本、默认音色、焦点、历史栈）；
 * - 点选成字 → `Confirm` 恰一个 `Commit`，提交后清部件留音色；
 * - 连打 `InputText` 一键成字（`autoCommit`）与编辑模式（`originNoteId`）；
 * - `candidates` / `validate` / `renderPlan` 的业务形状；
 * - 契约错误（`E_IME_VERSION` / `E_IME_VALUE_NOT_ALLOWED`）翻成带 `code` 的 `ImeCallError`；
 * - `config()` 与前端回退表（`DEFAULT_KEYBOARD` / `RAPID_SLOTS_BY_TONE`）逐项一致。
 *
 * 同时钉住「门面不改入参」：快照 / 命令 / 状态对象前后逐字相等。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import * as ime from "@/lib/ime";
import { DEFAULT_KEYBOARD } from "@/lib/types";
import { RAPID_SLOTS_BY_TONE } from "@/lib/jianzi-rapid";
import type { JianziState as DomainJianziState } from "@/lib/types";

beforeAll(loadRealWasm);

/** 按音完整减字：大九勾四。 */
const AN_STATE: DomainJianziState = {
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: null,
  slide: null,
  rightAction: "勹",
  stringNumber: "四",
};

/** 抛 `ImeCallError` 并返回它；没抛或抛错类型不对直接失败。 */
function callError(fn: () => unknown): ime.ImeCallError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ime.ImeCallError);
    return err as ime.ImeCallError;
  }
  throw new Error("预期抛 ImeCallError，但调用成功返回了");
}

describe("ime 门面 · 真实 WASM 契约", () => {
  it("引擎就绪后 isImeReady 为真，new() 给出默认骨架", () => {
    expect(ime.isImeReady()).toBe(true);

    const snap = ime.new();
    expect(snap.version).toBe(ime.IME_WIRE_VERSION);
    expect(snap.toneType).toBe("散");
    expect(snap.rhythmMode).toBeNull();
    expect(snap.phase).toBe("Idle");
    expect(snap.focus).toBe("rightAction");
    expect(snap.history).toEqual({ entries: [], cursor: 0, limit: 32 });
    expect(snap.origin).toBeNull();
    expect(snap.rejected).toBeNull();
    expect(snap.state.structureMark).toBeNull();
  });

  it("new({ toneType }) 的首焦点落在该音色链的第一个必填槽", () => {
    expect(ime.new({ toneType: "按" }).focus).toBe("leftFinger");
    expect(ime.new({ toneType: "泛" }).focus).toBe("leftFinger");
    expect(ime.new({ toneType: "散" }).focus).toBe("rightAction");
  });

  it("点选按音四槽 → Ready → Confirm 恰产出一个 Commit，提交后清部件留音色", () => {
    let snap = ime.new({ toneType: "按" });
    expect(snap.focus).toBe("leftFinger");

    for (const [slot, value] of [
      ["leftFinger", "大"],
      ["hui", "九"],
      ["rightAction", "勹"],
      ["stringNumber", "四"],
    ] as const) {
      const snapBefore = JSON.stringify(snap);
      const upd = ime.apply(snap, { type: "SetSlot", slot, value });
      // 纯函数：入参快照不得被就地改动
      expect(JSON.stringify(snap), `${slot} 改动入参`).toBe(snapBefore);
      expect(upd.effects, `${slot} 不应触发提交`).toEqual([]);
      snap = upd.snapshot;
    }

    expect(snap.phase).toBe("Ready");
    expect(snap.state).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勹",
      stringNumber: "四",
    });

    const confirmed = ime.apply(snap, { type: "Confirm" });
    expect(confirmed.effects).toHaveLength(1);
    const effect = confirmed.effects[0];
    expect(effect.type).toBe("Commit");
    expect(effect.noteDraft.originNoteId).toBeNull();
    expect(effect.noteDraft.jianzi).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勹",
      stringNumber: "四",
      structureMark: null,
    });

    // 下一字语境：只保留音色与节奏，清空部件、历史与来源
    expect(confirmed.snapshot.state.toneType).toBe("按");
    expect(confirmed.snapshot.state.leftFinger).toBeNull();
    expect(confirmed.snapshot.phase).toBe("Idle");
    expect(confirmed.snapshot.history.entries).toEqual([]);
    expect(confirmed.snapshot.origin).toBeNull();
  });

  it("连打 InputText autoCommit 一键成字：djg4 → 大九勾四并直接提交", () => {
    const snap = ime.new({ toneType: "按" });
    const upd = ime.apply(snap, {
      type: "InputText",
      text: "djg4",
      autoCommit: true,
    });
    expect(upd.effects).toHaveLength(1);
    expect(upd.effects[0].noteDraft.jianzi).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勹",
      stringNumber: "四",
    });
    expect(upd.snapshot.phase).toBe("Idle");
    expect(upd.snapshot.state.leftFinger).toBeNull();
  });

  it("编辑模式：收前端窄状态（无 structureMark），提交沿用 originNoteId", () => {
    const editing: DomainJianziState = { ...AN_STATE };
    const snap = ime.new({ editing, noteId: "note-42" });
    expect(snap.phase).toBe("Ready");
    expect(snap.origin).toEqual({ noteId: "note-42" });

    const upd = ime.apply(snap, { type: "Confirm" });
    expect(upd.effects).toHaveLength(1);
    expect(upd.effects[0].noteDraft.originNoteId).toBe("note-42");
    expect(upd.effects[0].noteDraft.jianzi).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勹",
      stringNumber: "四",
      structureMark: null,
    });
  });

  it("契约错误翻成带 code 的 ImeCallError，而不是普通 Error", () => {
    const snap = ime.new();
    const stale = { ...snap, version: 999 };
    const versionErr = callError(() => ime.apply(stale, { type: "Confirm" }));
    expect(versionErr.code).toBe("E_IME_VERSION");
    expect(versionErr.message).toContain("999");
    expect(versionErr.name).toBe("ImeCallError");

    const san = ime.new({ toneType: "散" });
    const valueErr = callError(() =>
      ime.apply(san, { type: "SetSlot", slot: "slide", value: "吟" }),
    );
    expect(valueErr.code).toBe("E_IME_VALUE_NOT_ALLOWED");
    expect(valueErr.message).toContain("slide");
    expect(valueErr.message).toContain("音色 散");
  });

  it("未完整时 Confirm 不抛错、不产出 Commit，issues 报出 Block", () => {
    const snap = ime.new({ toneType: "按" });
    const upd = ime.apply(snap, { type: "Confirm" });
    expect(upd.effects).toEqual([]);
    expect(upd.snapshot.state).toEqual(snap.state);

    const block = upd.issues.find((i) => i.id === "C-COMPLETE-FAN-AN");
    expect(block).toBeDefined();
    expect(block?.level).toBe("Block");
    expect(block?.slot).toBe("leftFinger");
    expect(block?.messageKey).toBe("ime.issue.completeFanAn");
    expect(block?.params.missing).toBe(
      "leftFinger,hui,rightAction,stringNumber",
    );
  });

  it("不可解析输入标记 Rejected 并以 IME-REJECTED 呈现，状态不变", () => {
    const snap = ime.new({ toneType: "按" });
    const upd = ime.apply(snap, {
      type: "InputText",
      text: "乱写",
      autoCommit: false,
    });
    expect(upd.snapshot.state).toEqual(snap.state);
    expect(upd.snapshot.phase).toBe("Rejected");
    expect(upd.snapshot.rejected).toBe("ime.issue.inputUnparsed");
    expect(
      upd.issues.some(
        (i) =>
          i.id === "IME-REJECTED" &&
          i.level === "Block" &&
          i.messageKey === "ime.issue.inputUnparsed",
      ),
    ).toBe(true);
  });

  it("candidates 按焦点槽过滤候选，空前缀给空表，版本不符由门面先拦", () => {
    let snap = ime.new({ toneType: "按" });
    snap = ime.apply(snap, {
      type: "SetSlot",
      slot: "leftFinger",
      value: "大",
    }).snapshot;
    snap = ime.apply(snap, { type: "SetSlot", slot: "hui", value: "九" })
      .snapshot;
    expect(snap.focus).toBe("rightAction");

    expect(ime.candidates(snap, "gou")).toEqual([
      {
        slot: "rightAction",
        value: "勹",
        label: "勾",
        source: "Pinyin",
        rank: 0,
      },
    ]);
    expect(ime.candidates(snap, "")).toEqual([]);
    expect(ime.candidates(snap, "   ")).toEqual([]);

    const stale = { ...snap, version: 999 };
    const err = callError(() => ime.candidates(stale, "gou"));
    expect(err.code).toBe("E_IME_VERSION");
    expect(err.message).toContain("999");
  });

  it("validate 对完整状态给空表，缺件报 Block 并带上缺项参数", () => {
    expect(ime.validate(AN_STATE)).toEqual([]);

    const incomplete: DomainJianziState = { ...AN_STATE, stringNumber: null };
    const issues = ime.validate(incomplete);
    const issue = issues.find((i) => i.id === "C-COMPLETE-FAN-AN");
    expect(issue).toBeDefined();
    expect(issue?.level).toBe("Block");
    expect(issue?.slot).toBe("leftFinger");
    expect(issue?.messageKey).toBe("ime.issue.completeFanAn");
    expect(issue?.params.missing).toBe("stringNumber");

    // 散音带左手：C-SAN-NO-LEFT 也要报出来
    const dirty: DomainJianziState = { ...AN_STATE, toneType: "散" };
    expect(
      ime
        .validate(dirty)
        .some((i) => i.id === "C-SAN-NO-LEFT" && i.slot === "leftFinger"),
    ).toBe(true);
  });

  it("renderPlan 覆盖默认字体与两类 SVG 降级", () => {
    expect(ime.renderPlan(AN_STATE)).toEqual({
      surface: "Font",
      reason: "Default",
    });
    expect(ime.renderPlan({ ...AN_STATE, hui: "十三", fen: "六分" })).toEqual({
      surface: "Svg",
      reason: "Hui13WithFen",
    });
    for (const rightAction of ["抹", "木"]) {
      expect(
        ime.renderPlan({ ...AN_STATE, slide: "绰", rightAction }),
        rightAction,
      ).toEqual({ surface: "Svg", reason: "MoWithSlide" });
    }
    // 十三徽无分位仍走字体
    expect(ime.renderPlan({ ...AN_STATE, hui: "十三" })).toEqual({
      surface: "Font",
      reason: "Default",
    });
  });

  it("config() 与前端回退表 DEFAULT_KEYBOARD / RAPID_SLOTS_BY_TONE 逐项一致", () => {
    const cfg = ime.config();
    expect(cfg.toneTypes).toEqual(DEFAULT_KEYBOARD.toneTypes);
    expect(cfg.rhythmModes).toEqual(DEFAULT_KEYBOARD.rhythmModes);
    expect(cfg.slotsByTone).toEqual(RAPID_SLOTS_BY_TONE);
    expect(cfg.optionalSlots).toEqual([
      "toneType",
      "fen",
      "slide",
      "structureMark",
    ]);
    expect(cfg.labels).toEqual({
      toneType: "音色",
      leftFinger: "左手",
      hui: "徽位",
      fen: "分位",
      slide: "装饰",
      rightAction: "右手",
      stringNumber: "弦序",
      structureMark: "结构记号",
    });

    for (const tone of ["散", "泛", "按"] as const) {
      const opts = cfg.optionsByTone[tone];
      expect(opts.toneType, `${tone}/toneType`).toEqual(
        DEFAULT_KEYBOARD.toneTypes,
      );
      expect(opts.leftFinger, `${tone}/leftFinger`).toEqual(
        tone === "散" ? [] : DEFAULT_KEYBOARD.leftFingers,
      );
      expect(opts.hui, `${tone}/hui`).toEqual(
        tone === "散" ? [] : DEFAULT_KEYBOARD.huiPositions,
      );
      expect(opts.fen, `${tone}/fen`).toEqual(
        tone === "散" ? [] : DEFAULT_KEYBOARD.fenOptions,
      );
      expect(opts.slide, `${tone}/slide`).toEqual(
        tone === "按" ? DEFAULT_KEYBOARD.slides : [],
      );
      expect(opts.rightAction, `${tone}/rightAction`).toEqual(
        DEFAULT_KEYBOARD.rightActions,
      );
      expect(opts.stringNumber, `${tone}/stringNumber`).toEqual(
        DEFAULT_KEYBOARD.stringNumbers,
      );
      expect(opts.structureMark, `${tone}/structureMark`).toEqual(
        DEFAULT_KEYBOARD.structureMarks,
      );
    }
  });

  it("门面不修改入参：init / 命令 / 状态 JSON 前后逐字相等", () => {
    const init = { toneType: "按" };
    const initBefore = JSON.stringify(init);
    const snap = ime.new(init);
    expect(JSON.stringify(init)).toBe(initBefore);

    const cmd = { type: "SetSlot", slot: "leftFinger", value: "大" } as const;
    const cmdBefore = JSON.stringify(cmd);
    ime.apply(snap, cmd);
    expect(JSON.stringify(cmd)).toBe(cmdBefore);

    const state = { ...AN_STATE };
    const stateBefore = JSON.stringify(state);
    ime.validate(state);
    ime.renderPlan(state);
    expect(JSON.stringify(state)).toBe(stateBefore);
  });
});
