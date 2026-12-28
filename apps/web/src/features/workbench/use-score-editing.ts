"use client";

import { useState, type SetStateAction } from "react";
import type { JianziState, NoteColumn } from "@/lib/types";
import {
  applyJianziDrop,
  type JianziDropTarget,
} from "@/lib/drag-drop-jianzi";
import {
  clearLianmei,
  lianmeiRelation,
  linkLianmei,
  normalizeLianmei,
  LIANMEI_OPTIONS,
  type LianmeiRelation,
} from "@/lib/client";
import { jianziToFrequency } from "@/lib/jianzi-pitch";
import type { TuningId } from "@/lib/tuning";

/** 段名上限。琴谱的小标题就是两三个字（「引子」「入慢」），二十字已经宽松。 */
export const SECTION_TITLE_MAX = 20;

type EditingOptions = {
  score: NoteColumn[];
  commitScore: (updater: SetStateAction<NoteColumn[]>) => void;
  setScore: (updater: SetStateAction<NoteColumn[]>) => void;
  tuning: TuningId;
  concertPitch: number;
};

/**
 * 编辑流：点击谱面音符进入编辑态，键盘确认后替换该音（否则追加）。
 *
 * 删除时若恰好删除编辑中的音符即时退出；删除发生在编辑音之前时索引减一，
 * 否则键盘会错位到别的音、确认时改错音。
 */
export function useScoreEditing({
  score,
  commitScore,
  setScore,
  tuning,
  concertPitch,
}: EditingOptions) {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  /**
   * 轻用卡的「去敲一个字」：滚到键盘区。
   * jsdom 不实现 scrollIntoView，typeof 挡一下（与 score-view 同一写法），
   * 否则测试环境点一下就抛 TypeError。
   */
  /**
   * 「开始打谱」→ 滚到键盘。
   *
   * ## 为什么用 block: "start" + CSS scroll-margin，而不是手算偏移
   *
   * 2026-11-29 实测：点击后页面滚到 `scrollY=567`，但键盘区**顶部还有 273px 空白**，
   * 而真正第一个要点的「散」在 621px——用户滚动完还得再往下找。
   *
   * 两个原因叠在一起：
   *   ① 顶栏是 `sticky h-14`（56px），`scrollIntoView` 不知道它，内容被压在下面；
   *   ② 卡片自身 `p-5`（20px）+ 上边距，容器顶部对齐到视口顶部会留下一条空带。
   *
   * 用全局 `html { scroll-padding-top: 72px }`（globals.css）一次解决：
   * 浏览器把「sticky 导航高度 + 一个呼吸间距」算作滚动留白，所有锚点
   * 共用一份，区块上不要再叠 scroll-mt（会双倍留白）。
   */
  function jumpToKeyboard() {
    const el = document.getElementById("keyboard-area");
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  /** 点击乐谱流音符 → 键盘回填数据 + 滚动到键盘区 */
  function handleEdit(index: number) {
    setEditingIndex(index);
    // 与 `jumpToKeyboard` 同一保护：jsdom 不实现 scrollIntoView，
    // 直接调用会让「点音符列」在测试环境抛 TypeError，看起来像交互坏了。
    const el = document.getElementById("keyboard-area");
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth" });
    }
  }

  function handleAppend(note: NoteColumn) {
    commitScore((prev) => {
      if (editingIndex !== null) {
        const next = [...prev];
        next[editingIndex] = note;
        return next;
      }
      return [...prev, note];
    });
    setEditingIndex(null);
  }

  /**
   * 拖动改时值：直接落到音符上，不再走「进编辑模式 → 改键盘时值 → 确认」。
   *
   * 顺手退出编辑模式：键盘里那份时值状态还是旧的，留着它再点「确认」
   * 会把刚拖好的时值改回去——这种"改完又被覆盖"最难查。
   */
  function handleChangeDuration(
    index: number,
    value: { duration: NoteColumn["duration"]; dotted: boolean },
  ) {
    commitScore((prev) =>
      prev.map((n, i) =>
        i === index
          ? { ...n, duration: value.duration, jianpuDot: value.dotted }
          : n,
      ),
    );
    if (editingIndex === index) setEditingIndex(null);
  }

  /**
   * 把「正在编辑的这一个音」与它后面那个音标成一组联袂。
   *
   * 只允许相邻成组：联袂在谱面上就是两个挨着的字，隔着别的音去连，
   * 谱面既画不出来、音乐上也讲不通。
   */
  function handleLinkLianmei(kind: (typeof LIANMEI_OPTIONS)[number]["kind"]) {
    if (editingIndex === null) return;
    commitScore((prev) =>
      normalizeLianmei(linkLianmei(prev, editingIndex, kind)),
    );
  }

  function handleClearLianmei() {
    if (editingIndex === null) return;
    commitScore((prev) => normalizeLianmei(clearLianmei(prev, editingIndex)));
  }

  /**
   * 把「正在编辑的这一个音」标成某一段的头一个音（或取消）。
   *
   * 段标记挂在音符上而不是另存一份下标表：段前插一个音、删一个音，
   * 「第几个音起段」就会整体错位，而挂在音上的标记自己跟着音走。
   */
  function handleToggleSection(enabled: boolean) {
    if (editingIndex === null) return;
    commitScore((prev) =>
      prev.map((note, i) => {
        if (i !== editingIndex) return note;
        if (enabled) return { ...note, section: note.section ?? {} };
        // 取消分段：把字段整个去掉，不在存档里留一个空对象
        const rest = { ...note };
        delete rest.section;
        return rest;
      }),
    );
  }

  /** 段名逐字不进撤销栈（每键一帧会把五十帧冲光），失焦时补一帧。 */
  function handleSectionTitleChange(value: string) {
    if (editingIndex === null) return;
    setScore((prev) =>
      prev.map((note, i) =>
        i === editingIndex
          ? { ...note, section: { ...note.section, title: value } }
          : note,
      ),
    );
  }

  /**
   * 正在编辑的音与下一个音的音程关系。
   *
   * 四种联袂都要求两声同度（放合可八度），所以这里直接把关系摆出来——
   * 不合的时候不禁用按钮，只是提示：古谱里确实有写法不规范的地方，
   * 硬拦着不让标，用户只会觉得功能坏了。
   */
  const lianmeiRelationInfo: {
    relation: LianmeiRelation;
    description: string;
  } | null = (() => {
    if (editingIndex === null || editingIndex + 1 >= score.length) return null;
    const ctx = { tuning, concertPitch };
    const a = jianziToFrequency(score[editingIndex].jianzi, ctx);
    const b = jianziToFrequency(score[editingIndex + 1].jianzi, ctx);
    const relation = lianmeiRelation(a, b);
    const description =
      relation === "同度"
        ? "两音同度，四种联袂都成立"
        : relation === "八度"
          ? "两音差八度，只合「放合」"
          : a == null || b == null
            ? "有一音推算不出音高（缺弦序或徽位），无法判断"
            : "两音既不同度也不成八度，标了会与实际发声对不上";
    return { relation, description };
  })();

  /**
   * 常用减字卡片拖到谱面：插入或替换（落点语义见 drag-drop-jianzi）。
   * 插入会让编辑索引错位、替换可能换掉正在编辑的音——两种都退出编辑态，
   * 与拖时值同一口径，避免键盘旧状态确认时覆盖刚拖好的结果。
   */
  function handleDropJianzi(state: JianziState, target: JianziDropTarget) {
    commitScore((prev) =>
      normalizeLianmei(
        applyJianziDrop(prev, state, target, () => crypto.randomUUID()),
      ),
    );
    setEditingIndex(null);
  }

  function handleRemove(id: string) {
    const removedIdx = score.findIndex((n) => n.id === id);
    // 删掉组首会让成员变成孤儿、删掉中间音会把组打断——都要顺手解组，
    // 否则谱面上会留下一条连不起来的连音线。
    commitScore((prev) => normalizeLianmei(prev.filter((n) => n.id !== id)));
    if (editingIndex === null) return;
    if (removedIdx === editingIndex) {
      setEditingIndex(null);
    } else if (removedIdx >= 0 && removedIdx < editingIndex) {
      // 删除发生在「正在编辑的音」之前：数组整体前移一位，
      // editingIndex 必须同步减一，否则键盘会错位到别的音、确认时改错音。
      setEditingIndex(editingIndex - 1);
    }
  }

  return {
    editingIndex,
    setEditingIndex,
    jumpToKeyboard,
    handleEdit,
    handleAppend,
    handleChangeDuration,
    handleLinkLianmei,
    handleClearLianmei,
    handleToggleSection,
    handleSectionTitleChange,
    lianmeiRelationInfo,
    handleRemove,
    handleDropJianzi,
  };
}
