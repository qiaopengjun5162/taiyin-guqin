import type { JianziState, NoteColumn, ScoreMeta } from "./types";

/**
 * 覆盖前的确认文案：说清「会丢什么」，而不是干巴巴一句「确定吗」。
 */
export const UNSAVED_CONFIRM_MESSAGE =
  "当前曲谱有未保存的修改，载入别的内容会丢失这些修改。确定继续吗？";

/**
 * 减字各字段的取值函数。**对象键的顺序就是指纹里的顺序**。
 *
 * `satisfies Record<keyof JianziState, …>` 不是装饰：它要求这里覆盖
 * `JianziState` 的**每一个**键。以后给减字加字段而忘了加进指纹，
 * `tsc --noEmit` 立刻报错——这一条是 2026-12-01 补的，
 * 起因是 `structureMark` 加进类型时没人想起指纹，只改结构记号被判成
 * 「没改过」：关页面不提示、载入别的谱也不拦，标记静默丢失。
 *
 * 为什么不用 `JSON.stringify(jianzi)` 直接了事：键序取决于数据来源
 * （本地构造 vs 服务器返回的 JSON），键序不同会让刚载入的谱立刻被判成
 * 「有未保存修改」——一打开分享链接就弹确认框。固定顺序才稳。
 */
const JIANZI_FIELDS = {
  toneType: (s: JianziState) => s.toneType,
  rhythmMode: (s: JianziState) => s.rhythmMode,
  leftFinger: (s: JianziState) => s.leftFinger,
  hui: (s: JianziState) => s.hui,
  fen: (s: JianziState) => s.fen,
  slide: (s: JianziState) => s.slide,
  // `structureMark` 是可选字段（缺省即「无」，见 jianzi.ts 里刻意不写进空状态），
  // 归一成 null 让「从没设过」和「设了又清空」算同一件事。
  structureMark: (s: JianziState) => s.structureMark ?? null,
  rightAction: (s: JianziState) => s.rightAction,
  stringNumber: (s: JianziState) => s.stringNumber,
} satisfies Record<keyof JianziState, (s: JianziState) => unknown>;

/**
 * 音符自身参与指纹的字段。**不含** `id`（只是 React 列的 key，删一列再加回
 * 内容相同的一列，音乐上没变化）、`jianzi`（单独展开）、`lyric` 与 `lianmei`
 * （另有归一化规则，见 `scoreFingerprint`）。
 *
 * 同样用 `satisfies` 卡住：`NoteColumn` 加字段而这里没跟上就编译不过。
 */
const NOTE_FIELDS = {
  jianpuNumber: (n: NoteColumn) => n.jianpuNumber,
  jianpuOctave: (n: NoteColumn) => n.jianpuOctave,
  jianpuDot: (n: NoteColumn) => (n.jianpuDot ? 1 : 0),
  duration: (n: NoteColumn) => n.duration,
  // 分段：只记「此音起段 + 段名」。段号是顺序算出来的、不落盘，所以也不比。
  // 去空白是为了不让「段名末尾多一个空格」一直挂着未保存标记。
  section: (n: NoteColumn) => (n.section ? (n.section.title ?? "").trim() : null),
} satisfies Record<
  Exclude<keyof NoteColumn, "id" | "jianzi" | "lyric" | "lianmei">,
  (n: NoteColumn) => unknown
>;

// 显式标注数组类型：`Object.values` 会把联合函数类型凑在一起，直接调用会报错。
const NOTE_GETTERS: Array<(n: NoteColumn) => unknown> = Object.values(NOTE_FIELDS);
const JIANZI_GETTERS: Array<(s: JianziState) => unknown> = Object.values(JIANZI_FIELDS);

/** 每列进指纹的项数：音符 5 + 减字 9 + 歌词 1 + 联袂 1。 */
export const FINGERPRINT_COLUMNS_PER_NOTE =
  NOTE_GETTERS.length + JIANZI_GETTERS.length + 2;

/**
 * 曲谱指纹：判断「当前内容是否与上次保存 / 载入时一致」。
 *
 * 把每列摊平成**固定顺序**的元组再序列化，只保留真正会被保存的内容。
 * 字段清单由上面两张表定义，加字段靠类型系统强制同步，别再回来手写元组。
 *
 * 题跋（别名 / 解题 / 后记）也进指纹：不进去的话，用户只改了后记，
 * 界面会认为「没有未保存修改」——既不会提醒，也不会写草稿，保存时全丢。
 */
export function scoreFingerprint(
  title: string,
  notes: NoteColumn[],
  tuning: string,
  meta?: ScoreMeta,
): string {
  // 联袂关系记「离组首多远」而不是组首的 id：id 不进指纹（见 NOTE_FIELDS 注释），
  // 分享链接换个 id 就会让刚载入的谱被判成已修改。
  const indexById = new Map(notes.map((n, i) => [n.id, i]));
  const columns = notes.map((n, i) => [
    ...NOTE_GETTERS.map((get) => get(n)),
    ...JIANZI_GETTERS.map((get) => get(n.jianzi)),
    n.lyric ?? "",
    n.lianmei
      ? `${n.lianmei.kind}|${i - (indexById.get(n.lianmei.headId) ?? i)}`
      : "",
  ]);
  return JSON.stringify([title, tuning, columns, metaKey(meta)]);
}

/**
 * 题跋进指纹的形态：三项去首尾空白后按固定顺序拼，全空时为空串。
 *
 * 去空白是为了不让「末尾多一个空格」一直挂着未保存标记；
 * 顺序固定是因为对象键序在 JS 里不保证与书写顺序一致（数字键会提前）。
 */
function metaKey(meta: ScoreMeta | undefined): string {
  if (!meta) return "";
  const parts = [meta.alias ?? "", meta.annotation ?? "", meta.postscript ?? ""].map(
    (s) => s.trim(),
  );
  return parts.some(Boolean) ? parts.join("\u0000") : "";
}

/**
 * 有未保存修改时拦下覆盖动作。
 *
 * 抽成函数是为了让调用点语义明确（`if (!confirmDiscard()) return;`），
 * 也便于在测试里替换 `window.confirm`。
 */
export function confirmDiscard(): boolean {
  return window.confirm(UNSAVED_CONFIRM_MESSAGE);
}
