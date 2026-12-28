import type { JianziState, NoteColumn } from "./types";

/**
 * 常用减字卡片拖到谱面：落点语义。
 *
 * 借 MuseScore 减字插件「拖到音符上」的直观，但打谱者拖字时有两种意图：
 * 补一个音（插入）或换掉这个音（替换）。用落点在音符列内的横向位置区分，
 * 不用再弹菜单问：左三分之一插到它前面，右三分之一插到它后面，中间替换它。
 * 边界归中间——手指粗，替换是最常用的意图，给它最大的容错区。
 */
export type JianziDropMode = "insert-before" | "insert-after" | "replace";

export interface JianziDropTarget {
  index: number;
  mode: JianziDropMode;
}

/** 落点横坐标 → 模式。rect 是目标音符列的包围盒。 */
export function resolveDropMode(
  clientX: number,
  rect: { left: number; width: number },
): JianziDropMode {
  if (rect.width <= 0) return "replace";
  const ratio = (clientX - rect.left) / rect.width;
  if (ratio < 1 / 3) return "insert-before";
  if (ratio > 2 / 3) return "insert-after";
  return "replace";
}

/**
 * 把拖来的减字落进谱面，返回新数组（不改原数组）。
 *
 * 新音的简谱/时值继承落点音：拖字换的是指法，不是节奏；简谱数字若与新指法
 * 推算不一致，用户点开该音即可改——与键盘替换同一口径（meta 保留）。
 * 替换保留原 id 与歌词/段标记（它们长在「这个位置」上，不长在指法上），
 * 但去掉联袂：换了指法，原来的同度关系多半已不成立，留着会画错连音线。
 * 插入是新 id，不带歌词/段/联袂。
 * index 越界时原样返回，拖拽途中谱面被改也不至于写坏。
 */
export function applyJianziDrop(
  notes: NoteColumn[],
  state: JianziState,
  target: JianziDropTarget,
  makeId: () => string,
): NoteColumn[] {
  const base = notes[target.index];
  if (!base) return notes;
  if (target.mode === "replace") {
    const next = [...notes];
    const replaced: NoteColumn = { ...base, jianzi: state };
    delete replaced.lianmei;
    next[target.index] = replaced;
    return next;
  }
  const inserted: NoteColumn = {
    id: makeId(),
    jianpuNumber: base.jianpuNumber,
    jianpuOctave: base.jianpuOctave,
    jianpuDot: base.jianpuDot,
    duration: base.duration,
    jianzi: state,
  };
  const at = target.mode === "insert-before" ? target.index : target.index + 1;
  return [...notes.slice(0, at), inserted, ...notes.slice(at)];
}
