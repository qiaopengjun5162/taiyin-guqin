"use client";

import type { Duration } from "./types";
import * as wasm from "./taiyin-wasm";

/**
 * 时值 → 拍数（以四分音符为 1 拍）。
 *
 * # 唯一实现在 Rust（2026-11-29 迁入 `jianpu_parse::duration_to_beats`）
 *
 * 迁移前这里是一段 TS switch。它只有 9 行，看着不值得搬——**但它被三个端
 * 各抄了一遍的风险是真实的**：附点 ×1.5 这种细节，任何一端算错都会让时值
 * 差 50%，而这种错听起来像跑调、看起来像排版错，查起来像玄学。
 * 现在真值只在 `crates/taiyin-core/src/jianpu_parse.rs` 一处。
 *
 * # 为什么要缓存
 *
 * 它是**渲染热路径**：谱面每画一个音就要问一次（画小节线、算慢练时长、
 * 导出对照谱）。而时值只有 `Duration` × 附点 = 10 种组合（全音符附点按约定
 * 被拒），所以第一次问完就记住，之后不再跨 WASM 边界。
 *
 * 缓存按「定弦无关」设计——拍数是纯记谱时值，与哪根弦、哪个调都无关。
 *
 * # WASM 未就绪时的降级
 *
 * 启动预加载还没完成时（`wasm-bootstrap` 挂载后的头几十毫秒）会有一批渲染
 * 请求。这时**必须给出正确的值**而不是 0：用一个与 Rust 同表的降级分支。
 * 两侧一致由 `durationToBeats` 的单测 + Rust 侧
 * `duration_to_beats_matches_frontend_table` 双向钉住。
 */

/** 一拍对应的「极简表」——仅用于 WASM 未就绪的几十毫秒。 */
const FALLBACK_BEATS: Record<Duration, number> = {
  全: 4,
  二分: 2,
  四分: 1,
  八分: 0.5,
  十六分: 0.25,
} as Record<Duration, number>;

/** 缓存：键是 `时值|附点`，值是拍数。命中的话连 WASM 都不碰。 */
const cache = new Map<string, number>();

function cacheKey(duration: Duration, dotted: boolean): string {
  return `${duration}|${dotted ? 1 : 0}`;
}

/**
 * 问 Rust 要拍数；拿不到就返回 null（**不抛错、不猜**）。
 *
 * 为什么不直接 `import { isWasmReady, getWasmSync }`：
 * 有 11 个测试文件用 `vi.mock("@/lib/taiyin-wasm")` **整体替身**这个模块，
 * 只提供它们各自需要的那几个导出。用具名 import 时，mock 缺一个导出就会抛
 * `No "isWasmReady" export is defined on the mock`——本函数的调用方遍布
 * 7 个模块（`score-bars` / `player` / `midi-export` …），逐个补 mock 是治标。
 *
 * 改成命名空间访问 + try 包住：mock 缺什么就自然退回降级表，
 * 与「WASM 还没预加载完」是同一个分支，不需要两套处理。
 */
function askRust(duration: Duration, dotted: boolean): number | null {
  try {
    if (!wasm.isWasmReady()) return null;
    const raw = wasm.getWasmSync().duration_to_beats(
      JSON.stringify({ duration, dotted }),
    );
    const parsed = JSON.parse(raw) as { beats?: number | null; error?: string };
    if (typeof parsed.beats === "number") return parsed.beats;
    // 时值名不认识：只可能是类型系统被绕过（如存档手改）。
    // 静默返回 0 会让整首谱的小节线全错，所以留一条 warn。
    console.warn(`duration_to_beats 拒绝「${duration}」：${parsed.error}`);
    return null;
  } catch {
    // 模块被 mock、或 WASM 刚被销毁：都不是致命情况，走降级表。
    return null;
  }
}

/**
 * 将时值转换为以四分音符为 1 拍的拍数；dotted 为附点（×1.5）。
 *
 * 附点全音符（6 拍）按约定不存在——传统减字谱没有这个记号，
 * 界面（`duration-drag.ts::DURATION_LADDER`）也到不了那里。
 */
export function durationToBeats(duration: Duration, dotted = false): number {
  const key = cacheKey(duration, dotted);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const fromRust = askRust(duration, dotted);
  const beats =
    fromRust ?? (FALLBACK_BEATS[duration] ?? 1) * (dotted ? 1.5 : 1);

  cache.set(key, beats);
  return beats;
}

/** 仅供测试：丢弃缓存（换 WASM 产物 / 改配置后重算）。 */
export function resetDurationCache(): void {
  cache.clear();
}
