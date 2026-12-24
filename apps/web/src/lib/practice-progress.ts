/**
 * 每句练到第几档速度 —— 这台设备上的一张练习备忘。
 *
 * ## 为什么要记
 *
 * 「这一句我练到 0.8× 了」是第二天坐下来最想先知道的一件事。
 * 不记的话，每次打开都要从最慢一档重新试：重复的试探会让人以为自己没长进，
 * 而这恰好是慢练最容易半途而废的地方。
 *
 * ## 为什么不是成就
 *
 * 曲谱一改，句的边界就变了，旧成绩立刻对不上（句的键里带着边界），
 * 宁可当没练过，也不留一个「已过原速」的假标记挂在别的句上。
 * 全部存在本机，不上传、不进社区：这是私人的练功记录，不是给人看的勋章。
 *
 * ## 为什么是 0.1 一档
 *
 * 老师傅调速度就一句话「再快十个数」。档位等距，`再快一档` 才永远指同一件事；
 * 原来那个 0.75× 看着合理，却让「再快一档」有时是 +0.1、有时是 +0.15，
 * 用户按两次就不知道自己在哪一档了。
 *
 * ## 口径已迁进核心（2026-12-03）
 *
 * 档梯、过关判定、「只升不降」、卡点排序现在只有一份实现：
 * `crates/taiyin-core/src/practice_progress.rs`。理由不是行数，而是这一组函数
 * **没有一个会报错，只会算错**——「再快一档」跳错方向、慢练一遍把昨天的成绩
 * 抹掉、卡点列表把最熟练的那句排在最前，页面上全都成立，只是不对。
 *
 * 这里剩下三件事：
 *   1. `localStorage` 的读写（浏览器事实，核心拿不到也不该拿）；
 *   2. 把档梯铺成按钮——**值仍由核心对照**，`practice-progress.test.ts` 里
 *      有一条对照用例，抄错一份立刻红；
 *   3. 引擎未就绪时的降级：一律朝「没练过」方向退（见各函数注释）。
 *
 * 降级方向的选取原则：宁可让人从最慢一档重新试一遍，也不要凭空画出一根
 * 「已到原速」的朱砂线。静默的假成绩比没有成绩更伤人。
 */

import { getWasmSync } from "./taiyin-wasm";

/**
 * 慢练档位，等距 0.1。`1×` 就是谱面当前标注的速度，不是「这首曲子的标准速度」。
 *
 * 只用来铺按钮（`TEMPO_LADDER.map`），**判定不读它**。值必须与核心的
 * `TEMPO_LADDER` 一致，由测试里的 `practice_tempo_ladder` 对照守。
 */
export const TEMPO_LADDER = [0.5, 0.6, 0.7, 0.8, 0.9, 1] as const;

/** 每个句键对应的最好成绩（倍率）。 */
export type PhraseProgress = Record<string, number>;

/** 一句「卡着」的记录：练过、还没到原速。 */
export interface StickingPoint {
  index: number;
  /** 这一句的最好档位。 */
  best: number;
}

/** 核心导出的类型化门面：名字写错会直接 `tsc` 红（不要退化成字符串索引）。 */
const CORE = {
  ladder: () => getWasmSync().practice_tempo_ladder(),
  isCleared: (json: string) => getWasmSync().practice_is_cleared(json),
  nextTempo: (json: string) => getWasmSync().practice_next_tempo(json),
  nearestTempo: (json: string) => getWasmSync().practice_nearest_tempo(json),
  scoreKey: (json: string) => getWasmSync().practice_score_progress_key(json),
  recordTempo: (json: string) => getWasmSync().practice_record_tempo(json),
  joinTempo: (json: string) => getWasmSync().practice_join_tempo(json),
  clearedCount: (json: string) => getWasmSync().practice_cleared_count(json),
  nextUncleared: (json: string) => getWasmSync().practice_next_uncleared_index(json),
  sticking: (json: string) => getWasmSync().practice_sticking_points(json),
};

/**
 * 调一次核心。引擎未就绪、核心返回 `{"error":…}`、载荷不对，一律 `null`
 * ——由各调用点决定朝哪边退化。
 */
function callCore<T>(fn: (json: string) => string, payload: unknown): T | null {
  try {
    const parsed = JSON.parse(fn(JSON.stringify(payload))) as {
      error?: string;
    } & T;
    return parsed.error ? null : parsed;
  } catch {
    return null;
  }
}

/**
 * 核心的档梯。给测试做对照用：按钮表抄错一份不该靠人眼发现。
 *
 * 引擎未就绪时返回 `null`（不是空数组）：`[]` 会被 `toEqual` 当成
 * 「核对通过」的反面证据不足，`null` 让对照断言直接红。
 */
export function coreTempoLadder(): number[] | null {
  const out = callCore<{ ladder: number[] }>(CORE.ladder, {});
  return out?.ladder ?? null;
}

/** 这一档是否已到原速。引擎未就绪时一律 `false`：不画假横线。 */
export function isCleared(tempo: number): boolean {
  return callCore<{ cleared: boolean }>(CORE.isCleared, { tempo })?.cleared ?? false;
}

/**
 * 下一档。已在顶档（或高于顶档）返回 `null`。
 *
 * 核心按「第一个严格更大的档位」算，不按下标 +1：旧版本存过 0.75×，
 * 按下标算会跳回 0.7×，等于原地踏步。引擎未就绪时也返回 `null`，
 * 按钮退化成不可点——比按一个跳错方向的档好。
 */
export function nextTempo(tempo: number): number | null {
  return callCore<{ tempo: number | null }>(CORE.nextTempo, { tempo })?.tempo ?? null;
}

/** 把任意倍率吸附到最近的档位（用于旧数据 / 手滑传入）。降级时原样返回。 */
export function nearestTempo(tempo: number): number {
  return callCore<{ tempo: number }>(CORE.nearestTempo, { tempo })?.tempo ?? tempo;
}

/**
 * 一份谱的身份：社区 id（没有就 local）+ 曲名 + 音数。
 *
 * 音数是廉价的内容指纹：改了谱面音数一变，旧进度就不再被读出。
 * 改音不改数的情况拦不住，但那点成绩本来也只是备忘，
 * 不值得为了它算一遍全谱哈希。
 *
 * 降级时返回**空串**：空键从来没被写过，`readProgress("")` 读回 `{}`，
 * 于是「换了谱就是另一份进度」这条不变量在最坏情况下仍然成立。
 * 换成 `local||0` 之类的兜底值，反而会让这份谱读到另一份谱的成绩。
 */
export function scoreProgressKey(scoreId: string | null, title: string, noteCount: number): string {
  const out = callCore<{ key: string }>(CORE.scoreKey, { scoreId, title, noteCount });
  return out?.key ?? "";
}

const STORAGE_PREFIX = "taiyin.practiceProgress.v1:";

function storageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`;
}

/** 读一份谱的进度。存储不可用 / 内容坏了都当「还没练过」。 */
export function readProgress(key: string): PhraseProgress {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey(key));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PhraseProgress = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeProgress(key: string, progress: PhraseProgress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(key), JSON.stringify(progress));
  } catch {
    // 隐私模式 / 配额满：记不住就算了，本次会话内的进度仍然有效
  }
}

/**
 * 记一条成绩，**只升不降**。
 *
 * 判定在核心；这里只负责两件必须留在 JS 的事：
 * 把当前最好成绩取出来喂给核心，以及**没升档时返回原对象引用**
 * ——`usePhrasePractice` 靠 `next === prev` 决定要不要写存储与重渲染。
 *
 * 引擎未就绪时同样返回原引用：这一次成绩没记上，但绝不覆盖已有记录。
 */
export function recordTempo(
  progress: PhraseProgress,
  phraseKey: string,
  tempo: number,
): PhraseProgress {
  const out = callCore<{ changed: boolean; best: number }>(CORE.recordTempo, {
    prevBest: progress[phraseKey] ?? 0,
    tempo,
  });
  if (!out || !out.changed) return progress;
  return { ...progress, [phraseKey]: out.best };
}

/**
 * 合练用哪一档：**取两句里更慢的那一句**。
 *
 * 合练不是考试，是让手在气口处别停。只要有一句还没到这个速度，
 * 跨气口时就必然赶或者拖——那时练的已经不是连接，而是补救。
 * 快的那句等一等，慢的那句不追，这是唯一能让两句话都成立的速度。
 *
 * 没练过的那句（记 0）按当前手选的档位算：生地方不该比手选的更快。
 * 降级时退回手选档位——那是人刚刚亲手拨上去的，比任何默认值都可信。
 */
export function joinTempo(bestA: number, bestB: number, fallback: number): number {
  return callCore<{ tempo: number }>(CORE.joinTempo, { bestA, bestB, fallback })?.tempo ?? fallback;
}

/** 有几句到了原速。降级时 `0`：少报成绩，不多报。 */
export function clearedCount(phraseKeys: string[], progress: PhraseProgress): number {
  return callCore<{ count: number }>(CORE.clearedCount, { keys: phraseKeys, progress })?.count ?? 0;
}

/**
 * 下一个还没到原速的句（按谱面顺序），全过了返回 `null`。
 *
 * 降级时指向**第一句**（有句子的话）：让人从开头再走一遍，而不是说
 * 「全过了，没什么可练的」——后者会把人直接劝离面板。
 */
export function nextUnclearedIndex(phraseKeys: string[], progress: PhraseProgress): number | null {
  const out = callCore<{ index: number | null }>(CORE.nextUncleared, {
    keys: phraseKeys,
    progress,
  });
  if (!out) return phraseKeys.length > 0 ? 0 : null;
  return out.index;
}

/**
 * 卡住的句子——练过、但还没到原速，最慢的排前面。
 *
 * 三个过滤条件各有理由（核心注释里逐条写了）：
 * 练过才叫卡住、到原速就不算、零档位不算。排序按档位升序、同档按谱面顺序。
 *
 * `limit <= 0` 视为不限制（面板的「展开全部」就是传 0）。
 * 降级时返回空列表：一张编不出理由的「卡点」列表没有可用价值。
 */
export function stickingPoints(
  phraseKeys: string[],
  progress: PhraseProgress,
  limit = 3,
): StickingPoint[] {
  return (
    callCore<{ points: StickingPoint[] }>(CORE.sticking, {
      keys: phraseKeys,
      progress,
      limit,
    })?.points ?? []
  );
}
