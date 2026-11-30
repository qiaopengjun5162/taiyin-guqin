import type { JianziState, NoteColumn } from "./types";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/**
 * 谱例溯源 —— 「这个字在哪些曲子里出现过」。
 *
 * 为什么要做这件事：查字的工具（2015 年的爱搜减字、2021 年的华夏古琴网小程序）
 * 都能告诉你一个字读什么、什么意思，但到此为止。它们的曲谱是**图片索引**，
 * 点进去只能看图；我们的曲谱是一列结构化音，所以能回答更进一步的问题——
 * 这个字出现在哪首谱、第几句、第几个音，并且当场把它弹出来。
 *
 * 这里只做检索，不碰 UI，也不碰播放：给定一个待查的谱字和一批曲谱，
 * 返回命中位置。切句由调用方先算好传进来（前端不许自己抄气口阈值，
 * 句界只有 Rust 的 `phrase_ranges` 一处定义）。
 */

/** 一首可参与检索的曲谱。 */
export interface ConcordanceScore {
  id: string;
  title: string;
  /** 来源：内置示例谱，或存在本机「我的曲谱」里。 */
  source: "示例" | "我的";
  notes: NoteColumn[];
  /**
   * 句界（下标闭区间）。调用方用 `splitScorePhrases` 算好；
   * 还没切句或切句失败时给空数组——此时命中项的 `phraseIndex` 为 null，
   * 界面只说「第几个音」，不猜它是第几句。
   */
  phrases: Array<{ start: number; end: number }>;
}

/** 一处命中。 */
export interface ConcordanceHit {
  scoreId: string;
  title: string;
  source: "示例" | "我的";
  /** 这个音在曲谱里的下标（0 起）。 */
  index: number;
  /** 第几句（0 起）；没切句时为 null。 */
  phraseIndex: number | null;
  /**
   * exact = 同一个字（连弦号都一样）；
   * loose = 同指法但换了弦——「大九勾四」与「大九勾二」是同一个动作格局。
   */
  kind: "exact" | "loose";
  note: NoteColumn;
}

/**
 * 谱字的检索键 —— **薄壳**，实现在核心 `concordance.rs::jianzi_signature`。
 *
 * ## 为什么迁
 *
 * 迁移前这个键的拼法在本文件与 `scripts/glyph-inventory.ts` 的 `signature()`
 * 里**各有一份**，连归一化写法都一样（`leftFingerInfo(x)?.name ?? x`）。
 * 这种重复不会报错：两份漂开后，检索漏掉本该命中的谱例，
 * 而 `glyph-inventory` 统计的「不同减字数」也会与检索口径不一致——没有一处会红。
 *
 * ## 键里放什么（取舍见核心文档）
 *
 * - `toneType` 必须算：按音与泛音同形不同声
 * - `rhythmMode` 不算：板/散/宕解释的是时值，不改这个字怎么写
 * - `slide` 要算：「大九六绰勾四」与「大九六勾四」音高不同
 *
 * 音色或右手指法还没选时返回 null：用户还在拼字，查出来的是半截键。
 */
export function jianziSignature(
  state: JianziState,
  options: { ignoreString?: boolean } = {},
): string | null {
  if (!isWasmReady()) return null;
  const raw = getWasmSync().jianzi_signature(
    JSON.stringify({ state, ignoreString: options.ignoreString ?? false }),
  );
  const parsed = JSON.parse(raw) as { key?: string | null; error?: string };
  if (parsed.error) return null;
  return parsed.key ?? null;
}

const DEFAULT_LIMIT = 24;

/**
 * 在曲库里找这个字 —— **薄壳**，检索在核心 `concordance.rs::find_concordance`。
 *
 * 规则只有一条，但要说清：**先按严匹配找，一处都没有才退到宽匹配。**
 * 不把两种结果混在一起列，是因为「同一字」和「同指法换了弦」对学琴的人
 * 是两件事——前者是「这句里也有它」，后者是「这个动作还能落在别处」。
 * 混着排会让前者被后者稀释，而前者才是他想找的。
 *
 * ## 为什么整块迁，而不是前端循环调 `jianziSignature`
 *
 * 迁移的中间形态是「前端遍历音符，每个音调一次核心算键」。那会让一次检索
 * 产生 2 × 音符数 次 JSON 往返（一首 40 个音的谱 = 80 次）。整块传过去
 * 只往返 1 次，而且「严匹配优先」的规则也不会被前端抄走一份。
 */
export function findConcordance(
  target: JianziState,
  scores: ConcordanceScore[],
  options: { limit?: number } = {},
): ConcordanceHit[] {
  if (!isWasmReady()) return [];

  const raw = getWasmSync().find_concordance(
    JSON.stringify({
      target,
      scores: scores.map((s) => ({
        notes: s.notes.map((n) => n.jianzi),
        phrases: s.phrases,
      })),
      limit: options.limit ?? DEFAULT_LIMIT,
    }),
  );
  const parsed = JSON.parse(raw) as {
    hits?: Array<{
      score_index: number;
      note_index: number;
      phrase_index: number | null;
      kind: "exact" | "loose";
    }>;
    error?: string;
  };
  if (parsed.error || !parsed.hits) return [];

  // 核心只回下标（它不知道 NoteColumn 里还有简谱、歌词），这里补回去
  const hits: ConcordanceHit[] = [];
  for (const h of parsed.hits) {
    const score = scores[h.score_index];
    const note = score?.notes[h.note_index];
    if (!score || !note) continue;
    hits.push({
      scoreId: score.id,
      title: score.title,
      source: score.source,
      index: h.note_index,
      phraseIndex: h.phrase_index,
      kind: h.kind,
      note,
    });
  }
  return hits;
}

/** 命中分布在几首曲谱里——界面上「共 N 处 · M 首」的后半句。 */
export function countScores(hits: ConcordanceHit[]): number {
  return new Set(hits.map((hit) => hit.scoreId)).size;
}
