/**
 * 曲谱分享链接：让社区里的一首谱能被「链接直达」。
 *
 * 本项目是静态导出（GitHub Pages），没有服务端路由可做 `/s/<id>`，
 * 于是分享靠 URL query：`https://<host>/taiyin-guqin/?score=<id>`。
 * 页面挂载时读 query、自动拉取该谱并载入编辑器。
 *
 * 两个函数刻意做成纯逻辑（search / href 从参数注入），
 * 不直接读 window，便于单测覆盖 basePath、异常输入等边界。
 */

/** 从 query string 里取分享的曲谱 id；缺省或空串返回 null。 */
export function readSharedScoreId(search: string): string | null {
  try {
    const id = new URLSearchParams(search).get("score")?.trim();
    return id ? id : null;
  } catch {
    // 极老的宿主或畸形输入：当作没有分享参数，退回正常空页
    return null;
  }
}

/**
 * 构造某首谱的分享链接。
 *
 * 保留当前 origin 与 pathname（含 `/taiyin-guqin` 这类 basePath），
 * 清掉已有 query / hash，只留 `?score=<id>`——避免把 `#` 锚点或调试参数带进分享。
 *
 * @param id 曲谱 id（社区服务器 id）
 * @param href 当前页面完整地址；省略时取 `window.location.href`（便于测试注入）
 */
export function buildScoreShareUrl(id: string, href?: string): string {
  const base = href ?? (typeof window !== "undefined" ? window.location.href : "");
  if (!base) {
    // 无 window（极端情况）时退化成相对链接，仍可被浏览器解析
    return `?score=${encodeURIComponent(id)}`;
  }
  try {
    const url = new URL(base);
    url.search = "";
    url.hash = "";
    url.searchParams.set("score", id);
    return url.toString();
  } catch {
    return `?score=${encodeURIComponent(id)}`;
  }
}

// ──────────────────────────────────────────────
// 离线分享码（吸收减字拼字台 Skatophagos/Jianzipu 的 URL 分享码思路）
// ──────────────────────────────────────────────
//
// 上面的 `?score=<id>` 依赖社区后端：本机谱、未发布谱分享不出去，
// 对方没后端地址也打不开。离线分享码把曲谱本身编码进 URL（`?s=<code>`），
// 打开链接即恢复曲谱，不需要服务器、不需要账号——老师把一首谱发给学生，
// 学生点开就能看、能听、能改。代价是 URL 随曲谱变长，长谱请走社区分享。

import { DEFAULT_TUNING, isTuningId, type TuningId } from "./tuning";
import type { NoteColumn, ScoreMeta } from "./types";

/** 离线分享码载荷（版本化，旧链接永远可解）。 */
export interface SharedScorePayload {
  v: 1;
  title: string;
  tuning: TuningId;
  meta?: ScoreMeta;
  notes: NoteColumn[];
}

/** 分享码长度上限：超过多半是长谱，URL 会被聊天软件截断，宁可明确拒绝。 */
export const MAX_SHARE_CODE_LENGTH = 30000;
/** 载荷音符数上限：防畸形/恶意链接把页面拖死。 */
const MAX_SHARED_NOTES = 2000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(code: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  try {
    const bin = atob(padded);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** 把曲谱编码成离线分享码；太长返回 null（调用方提示改走社区分享）。 */
export function encodeScoreShareCode(payload: SharedScorePayload): string | null {
  const json = JSON.stringify(payload);
  const code = bytesToBase64Url(new TextEncoder().encode(json));
  return code.length <= MAX_SHARE_CODE_LENGTH ? code : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 解码分享码；任何畸形输入返回 null，绝不抛错、绝不半载入。 */
export function decodeScoreShareCode(code: string): SharedScorePayload | null {
  if (!code || code.length > MAX_SHARE_CODE_LENGTH) return null;
  const bytes = base64UrlToBytes(code.trim());
  if (!bytes) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.v !== 1) return null;
  if (typeof raw.title !== "string" || !Array.isArray(raw.notes)) return null;
  if (raw.notes.length === 0 || raw.notes.length > MAX_SHARED_NOTES) return null;
  for (const note of raw.notes) {
    if (!isRecord(note) || !isRecord(note.jianzi)) return null;
    if (typeof note.id !== "string" || typeof note.duration !== "string") return null;
  }
  return {
    v: 1,
    title: raw.title.slice(0, 200),
    tuning: isTuningId(raw.tuning) ? raw.tuning : DEFAULT_TUNING,
    meta: isRecord(raw.meta) ? (raw.meta as ScoreMeta) : undefined,
    notes: raw.notes as NoteColumn[],
  };
}

/** 从 query string 取离线分享码载荷；没有或畸形返回 null。 */
export function readSharedScoreCode(search: string): SharedScorePayload | null {
  try {
    const code = new URLSearchParams(search).get("s");
    return code ? decodeScoreShareCode(code) : null;
  } catch {
    return null;
  }
}

/** 构造离线分享链接（`?s=<code>`）；曲谱太长返回 null。 */
export function buildScoreCodeShareUrl(
  payload: SharedScorePayload,
  href?: string,
): string | null {
  const code = encodeScoreShareCode(payload);
  if (!code) return null;
  const base = href ?? (typeof window !== "undefined" ? window.location.href : "");
  if (!base) return `?s=${code}`;
  try {
    const url = new URL(base);
    url.search = "";
    url.hash = "";
    url.searchParams.set("s", code);
    return url.toString();
  } catch {
    return `?s=${code}`;
  }
}

// ──────────────────────────────────────────────
// 单字深链（?code=<减字码>，规格 docs/sdd/single-jianzi-deep-link）
// ──────────────────────────────────────────────
//
// 整谱分享（?s= / ?score=）解决「把一首谱发给琴友」；单字深链解决
// 「就这一个字」：老师讲一个指法、琴友请教一个字，链接打开后该字
// 落进录入区可看可改，不必整首谱陪跑。体验思路借減字拼字台的
// ?code= 单字深链（见 docs/competitive-analysis.md 二十四章），
// 码格式是太音自有 jianzi_code（如 sg4 = 散勾四），与对方不互通，
// 也不复制其代码/字体。

/** 单字码长度上限：最长的合法码（按音带分带走手）也远短于此，超长即畸形。 */
export const MAX_SINGLE_JIANZI_CODE_LENGTH = 32;

/**
 * 从 query string 取单字深链的减字码；没有、畸形或与整谱参数并存时返回 null。
 *
 * - 只认单个码：字符集限字母数字，多码（空格分隔）、时值后缀（`:8`）
 *   一律拒绝——单字链接只带字本身，时值等排版字段不进链接。
 * - 与 `?s=` / `?score=` 并存时整谱优先：对方发的是整首谱，
 *   不能让一个字抢在前面把录入区占了。
 * - 这里只判形状，码读不读得通由核心解码器判（调用方负责提示）。
 */
export function readSingleJianziCode(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    if (params.has("s") || params.has("score")) return null;
    const code = params.get("code")?.trim();
    if (!code || code.length > MAX_SINGLE_JIANZI_CODE_LENGTH) return null;
    if (!/^[A-Za-z0-9]+$/.test(code)) return null;
    return code;
  } catch {
    return null;
  }
}

/**
 * 构造单字深链（`?code=<减字码>`）。
 *
 * 与整谱分享同口径：保留 origin 与 pathname（含 basePath），
 * 清掉已有 query / hash，只留 `?code=`。
 */
export function buildSingleJianziShareUrl(code: string, href?: string): string {
  const base = href ?? (typeof window !== "undefined" ? window.location.href : "");
  if (!base) return `?code=${encodeURIComponent(code)}`;
  try {
    const url = new URL(base);
    url.search = "";
    url.hash = "";
    url.searchParams.set("code", code);
    return url.toString();
  } catch {
    return `?code=${encodeURIComponent(code)}`;
  }
}
