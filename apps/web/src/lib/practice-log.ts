/**
 * 练琴记录：打卡条目 + 练习录音。
 *
 * 两件事放一处，因为它们是同一次练习的两面：
 * 「今天练了 25 分钟《良宵引》」是记录，「这段录音」是证据。
 *
 * 为什么用 IndexedDB 而不是 localStorage：一段三分钟的 opus 录音就有 1MB 上下，
 * localStorage 只有 5MB 且只能存字符串，base64 编码后还要再胖三分之一。
 * 条目（纯 JSON）本可以进 localStorage，但拆两套存储会让「删录音时连带删记录」
 * 这类操作变成两处事务，不如统一放进 IndexedDB。
 *
 * 隐私模式 / 老浏览器下退化成内存：本次会话可用、刷新即失。UI 会如实说明，
 * 不假装已经存住。
 */

import { getWasmSync } from "./taiyin-wasm";

/** 一条练习记录。 */
export interface PracticeEntry {
  id: string;
  /** 练习发生的**本地**日期 `YYYY-MM-DD`（不是 UTC，否则晚上练琴会记到昨天）。 */
  date: string;
  createdAt: string;
  /** 曲目；空串会归到「未记曲目」。 */
  scoreTitle: string;
  seconds: number;
  note: string;
  /** 来自哪段录音（若有）。 */
  recordingId?: string;
  /** 怎么来的：录音结束 / 手动记一笔 / 专注计时 / 跟弹判定通过。 */
  source: "recording" | "manual" | "timer" | "judge";
}

/** 录音的元信息（不含音频本体，列表只读这份，避免把所有音频读进内存）。 */
export interface RecordingMeta {
  id: string;
  createdAt: string;
  name: string;
  scoreTitle: string;
  seconds: number;
  mime: string;
}

/** 一段时间内的汇总。 */
export interface RangeSummary {
  seconds: number;
  /** 有练习的天数（同一天记两笔只算一天）。 */
  days: number;
  entryCount: number;
  /** 按曲目聚合的时长，降序。 */
  byScore: { title: string; seconds: number }[];
}

/** 一段闭区间的日期范围。 */
export interface DateRange {
  from: string;
  to: string;
}

/**
 * 引擎未就绪时的空窗口。
 *
 * 空串做区间端点不是随手选的：`"" <= "2026-12-03"` 永远为真、`"2026-12-03" <= ""`
 * 永远为假，所以空区间会匹配到**零条**记录。换成 `0000-01-01` / `9999-12-31`
 * 反而会把全部记录算进来——那就是一个假读数。
 */
export const EMPTY_RANGE: DateRange = { from: "", to: "" };

/** 空汇总。只在引擎未就绪时用（那时记录也读不到）。 */
export const EMPTY_SUMMARY: RangeSummary = {
  seconds: 0,
  days: 0,
  entryCount: 0,
  byScore: [],
};

// ──────────────────────────────────────────────
// 纯函数：日历与汇总 —— **口径在 Rust**，这里只做调用
// ──────────────────────────────────────────────
//
// 2026-12-03 迁入 `crates/taiyin-core/src/practice_log.rs`。迁的理由不是
// 「行数少点」，而是这一组函数**没有一个会报错，只会算错**：
// 周从周日还是周一起、连续天数在跨年时断在哪、逐日条带缺一天不占位——
// 页面上全成立，数字都在、颜色都对，只是不对。
//
// 现在核心是唯一实现，两端（网页 / 将来的 App、小程序）问同一份代码。
// 这里剩下三件事：
//   1. 把「今天」换成**本地**日期键（时区是浏览器事实，核心拿不到也不该拿）；
//   2. 把整条记录压成核心只认的三个字段（date / seconds / scoreTitle）；
//   3. 引擎未就绪时的降级。
//
// 降级说明：`WASM` 在 SSR（静态导出预渲染）时一定不可用，但那时 `entries`
// 也一定是空的（记录在 IndexedDB 里，服务端读不到）。所以「返回空结果」在 SSR
// 是**真值**；浏览器里引擎挂了是全局故障，页面另有报错，不靠这里假装有数。

/** 核心导出的类型化门面：名字写错会直接 `tsc` 红（不要退化成字符串索引）。 */
const CORE = {
  week: (json: string) => getWasmSync().practice_week_range(json),
  month: (json: string) => getWasmSync().practice_month_range(json),
  summarize: (json: string) => getWasmSync().practice_summarize(json),
  streak: (json: string) => getWasmSync().practice_streak_days(json),
  recent: (json: string) => getWasmSync().practice_recent_days(json),
  lastGap: (json: string) => getWasmSync().practice_last_gap_days(json),
};

/**
 * 调一次核心。引擎未就绪、核心返回 `{"error":…}`、载荷不对，一律 `null`。
 *
 * 不再额外加 `isWasmReady()` 早退：`getWasmSync()` 本来就会抛，多一层判断
 * 只会让变异测试无法区分「哪一层在起作用」。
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

/** 只发核心用得上的三个字段。整条记录里有 `id` / `note` / `createdAt`，
 *  一张 200 条的记录表多传这些字段等于每次多搬一倍 JSON。 */
function wireEntries(entries: PracticeEntry[]) {
  return entries.map((e) => ({
    date: e.date,
    seconds: e.seconds,
    scoreTitle: e.scoreTitle,
  }));
}

/** 本地日期键。`toISOString()` 是 UTC，晚上八点之后在东八区会退一天。 */
export function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 本周范围，周一起算（琴课/练习周报都以周一开始，符合中文习惯）。 */
export function weekRange(today: Date): { from: string; to: string } {
  const out = callCore<DateRange>(CORE.week, { date: localDateKey(today) });
  return out ? { from: out.from, to: out.to } : EMPTY_RANGE;
}

/** 本月范围。 */
export function monthRange(today: Date): { from: string; to: string } {
  const out = callCore<DateRange>(CORE.month, { date: localDateKey(today) });
  return out ? { from: out.from, to: out.to } : EMPTY_RANGE;
}

/**
 * 汇总 `[from, to]` 闭区间内的条目。
 *
 * 区间是空串（引擎未就绪 / 上层无法算窗口）时返回空的汇总：空区间配上
 * 字符串比较本来就不匹配任何日期，与核心的行为一致。
 */
export function summarize(entries: PracticeEntry[], from: string, to: string): RangeSummary {
  const out = callCore<RangeSummary>(CORE.summarize, {
    entries: wireEntries(entries),
    from,
    to,
  });
  return out ?? EMPTY_SUMMARY;
}

/**
 * 连续练习天数。
 *
 * 今天还没练时从昨天往回数——早上打开 App 看到「连续 0 天」会把昨天之前的
 * 坚持一并抹掉，那是个假读数。规则细节（跨年、断点）在核心。
 */
export function streakDays(entries: PracticeEntry[], today: Date): number {
  const out = callCore<{ days: number }>(CORE.streak, {
    entries: wireEntries(entries),
    today: localDateKey(today),
  });
  return out?.days ?? 0;
}

/**
 * 上一次有练习是几天前：`0` = 今天练过，`null` = 还没练过。
 *
 * 迁之前这段日期算术写在 `practice-log-panel.tsx` 里（用毫秒差除以 86400000），
 * 是这一层唯一没被单测盖到的口径——面板只管画，不该负责算「几天前」。
 */
export function lastPracticeGapDays(entries: PracticeEntry[], today: Date): number | null {
  const out = callCore<{ days: number | null }>(CORE.lastGap, {
    entries: wireEntries(entries),
    today: localDateKey(today),
  });
  return out?.days ?? null;
}

/** 逐日格子：一天一格，用来看出「哪天断了」。 */
export interface DayCell {
  date: string;
  seconds: number;
  /** 有记录的条目数（同一天记多笔会 > 1）。 */
  entries: number;
  isToday: boolean;
}

/**
 * 人话时长：45 秒 / 12 分 30 秒 / 1 小时 5 分。
 *
 * **这条故意不迁**：它是中文文案，不是口径。什么时候练琴统计要做英文，
 * 它得跟着 i18n 走；塞进核心只会把中文字符串焊死在 Rust 里（与定弦提示
 * 文案同一个理由）。而且它在明细列表里逐行调用，过一趟 JSON 边界只为
 * 拼一个字符串，不值得。
 */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  const totalMinutes = Math.floor(s / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const rest = s % 60;
  if (h === 0) return rest === 0 ? `${m} 分钟` : `${m} 分 ${rest} 秒`;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

/**
 * 最近 `days` 天的逐日汇总，**从最早排到今天**。
 *
 * 为什么不复用 `summarize`：「练习天数 5 天」回答不了「上一次练是几天前」。
 * 断没断这件事必须看得见连续的空格，而不是一个总数——这是「日课」和
 * 「本周小结」的区别。
 *
 * 空记录的日子也占位（`seconds: 0`，由核心保证），否则空格会被挤掉，
 * 补出来的条带看起来像「天天练」。
 */
export function recentDays(entries: PracticeEntry[], today: Date, days = 14): DayCell[] {
  const span = Math.max(1, Math.floor(days));
  const out = callCore<{ cells: DayCell[] }>(CORE.recent, {
    entries: wireEntries(entries),
    today: localDateKey(today),
    days: span,
  });
  return out?.cells ?? [];
}

// ──────────────────────────────────────────────
// 存储
// ──────────────────────────────────────────────

const DB_NAME = "taiyin.practice";
const DB_VERSION = 1;
const ENTRY_STORE = "entries";
const META_STORE = "recordings";
const BLOB_STORE = "recording-blobs";

/** IndexedDB 不可用时的兜底：只在内存里，刷新即失。 */
const memoryEntries = new Map<string, PracticeEntry>();
const memoryMetas = new Map<string, RecordingMeta>();
const memoryBlobs = new Map<string, Blob>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ENTRY_STORE)) {
        db.createObjectStore(ENTRY_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    // 隐私模式、配额耗尽、被其他标签页占住：一律降级，不抛给调用方
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB 操作失败"));
  });
}

/** 单店读写；数据库不可用或操作失败时返回 `null`，由调用方走内存兜底。 */
async function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await request(run(db.transaction(storeName, mode).objectStore(storeName)));
  } catch {
    return null;
  }
}

function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function byCreatedDesc<T extends { createdAt: string }>(a: T, b: T): number {
  return b.createdAt.localeCompare(a.createdAt);
}

/** 录音能不能真正存住（决定 UI 要不要提示「本次有效」）。 */
export async function isPersistentStorage(): Promise<boolean> {
  return (await openDb()) !== null;
}

export async function listEntries(): Promise<PracticeEntry[]> {
  const rows = await tx<PracticeEntry[]>(ENTRY_STORE, "readonly", (s) => s.getAll());
  if (rows) return rows.sort(byCreatedDesc);
  return [...memoryEntries.values()].sort(byCreatedDesc);
}

export interface NewEntryInput {
  scoreTitle: string;
  seconds: number;
  note?: string;
  /** 缺省为今天。 */
  date?: string;
  recordingId?: string;
  source?: PracticeEntry["source"];
}

export async function addEntry(input: NewEntryInput): Promise<PracticeEntry> {
  const now = new Date();
  const entry: PracticeEntry = {
    id: newId(),
    date: input.date ?? localDateKey(now),
    createdAt: now.toISOString(),
    scoreTitle: input.scoreTitle.trim(),
    seconds: Math.max(0, Math.round(input.seconds)),
    note: input.note?.trim() ?? "",
    recordingId: input.recordingId,
    source: input.source ?? "manual",
  };
  const stored = await tx(ENTRY_STORE, "readwrite", (s) => s.put(entry));
  if (stored === null) memoryEntries.set(entry.id, entry);
  return entry;
}

export async function updateEntryNote(id: string, note: string): Promise<void> {
  const all = await listEntries();
  const found = all.find((e) => e.id === id);
  if (!found) return;
  const next: PracticeEntry = { ...found, note: note.trim() };
  const stored = await tx(ENTRY_STORE, "readwrite", (s) => s.put(next));
  if (stored === null) memoryEntries.set(next.id, next);
}

export async function deleteEntry(id: string): Promise<void> {
  const stored = await tx(ENTRY_STORE, "readwrite", (s) => s.delete(id));
  if (stored === null) memoryEntries.delete(id);
}

export interface SaveRecordingInput {
  blob: Blob;
  seconds: number;
  scoreTitle?: string;
  name?: string;
}

export async function saveRecording(input: SaveRecordingInput): Promise<RecordingMeta> {
  const now = new Date();
  const meta: RecordingMeta = {
    id: newId(),
    createdAt: now.toISOString(),
    name: input.name?.trim() || defaultRecordingName(input.scoreTitle),
    scoreTitle: input.scoreTitle?.trim() ?? "",
    seconds: Math.max(0, Math.round(input.seconds)),
    mime: input.blob.type || "audio/webm",
  };
  const [metaOk, blobOk] = await Promise.all([
    tx(META_STORE, "readwrite", (s) => s.put(meta)),
    tx(BLOB_STORE, "readwrite", (s) => s.put({ id: meta.id, blob: input.blob })),
  ]);
  if (metaOk === null || blobOk === null) {
    memoryMetas.set(meta.id, meta);
    memoryBlobs.set(meta.id, input.blob);
  }
  return meta;
}

/**
 * 录音默认名。
 *
 * 只放曲名，不带日期：列表第二行已经写着「11-02 14:04 · 2 秒」，
 * 名字里再来一遍时间只会让人多读一遍同样的字。
 */
export function defaultRecordingName(scoreTitle?: string): string {
  return scoreTitle?.trim() || "练习";
}

export async function listRecordings(): Promise<RecordingMeta[]> {
  const rows = await tx<RecordingMeta[]>(META_STORE, "readonly", (s) => s.getAll());
  if (rows) return rows.sort(byCreatedDesc);
  return [...memoryMetas.values()].sort(byCreatedDesc);
}

export async function getRecordingBlob(id: string): Promise<Blob | null> {
  const row = await tx<{ id: string; blob: Blob } | undefined>(BLOB_STORE, "readonly", (s) =>
    s.get(id),
  );
  if (row) return row.blob;
  return memoryBlobs.get(id) ?? null;
}

export async function renameRecording(id: string, name: string): Promise<void> {
  const all = await listRecordings();
  const found = all.find((r) => r.id === id);
  if (!found) return;
  const trimmed = name.trim();
  if (!trimmed) return;
  const next: RecordingMeta = { ...found, name: trimmed };
  const stored = await tx(META_STORE, "readwrite", (s) => s.put(next));
  if (stored === null) memoryMetas.set(next.id, next);
}

export async function deleteRecording(id: string): Promise<void> {
  const [a, b] = await Promise.all([
    tx(META_STORE, "readwrite", (s) => s.delete(id)),
    tx(BLOB_STORE, "readwrite", (s) => s.delete(id)),
  ]);
  if (a === null || b === null) {
    memoryMetas.delete(id);
    memoryBlobs.delete(id);
  }
}

/** 只给测试用：清空内存兜底并允许重新探测 IndexedDB。 */
export function __resetPracticeStoreForTests(): void {
  memoryEntries.clear();
  memoryMetas.clear();
  memoryBlobs.clear();
  dbPromise = null;
}
