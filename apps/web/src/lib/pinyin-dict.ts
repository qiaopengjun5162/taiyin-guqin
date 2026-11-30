/**
 * 拼音 → 减字部件查询 —— **薄壳**。
 *
 * 实现在核心：`crates/taiyin-core/src/pinyin.rs`（2026-11-29 迁入）。
 *
 * 这个文件的头注释原本写着「后续可编译进 Rust WASM 内核，前端仅做渲染」，
 * 这一轮兑现了。迁进来的直接好处不是性能（实测整轮输入跨端只花 0.039ms，
 * 占人类按键间隔的 0.05%），而是这张表不再散落在前端：
 * 「打 d 提示大」是键盘的行为规则，与减字模型有关，不属于渲染。
 *
 * ## ⚠️ 前缀匹配，不是精确匹配
 *
 * `lookupPinyin("d")` 会连带命中 `da` / `da4` / `dang` / `dang4`，
 * 所以「打 d」同时给出「大」和「宕」。这是**既有行为**（原实现是
 * `key.startsWith(prefix)`），不是迁移引入的 bug。
 *
 * 我在迁移时一度按「精确匹配」写 Rust 测试，被自己的用例抓到——
 * 这类「把前缀当精确」的误读在迁移中最常见，因为搬家时容易只看表、
 * 不看查找方式。
 */

import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/**
 * 拼音前缀 → 候选部件（去重，按首次出现排序）。
 *
 * 引擎未就绪时返回空数组：输入法候选是即时反馈，晚一拍出来就不会再被看。
 */
export function lookupPinyin(prefix: string): string[] {
  if (!prefix || !isWasmReady()) return [];
  const raw = getWasmSync().lookup_pinyin(JSON.stringify({ prefix }));
  const parsed = JSON.parse(raw) as { candidates?: string[]; error?: string };
  if (parsed.error || !parsed.candidates) return [];
  return parsed.candidates;
}

/** 判断字符串是否包含拼音（含字母）。 */
export function isPinyin(text: string): boolean {
  return /[a-zA-Z]/.test(text);
}

/**
 * 简谱读法 → 数字。
 *
 * 精确匹配（不是前缀）：`san` → `"3"`，但 `sa` 与 `san4` 都不命中。
 * 与徽位的 `san`（三）是两张表：这里要的是确定的一个数字。
 *
 * 实现在核心 `pinyin_to_jianpu`；映射只有 7 条，本地保留一份是为了
 * 避免每次敲数字都跨端——不过若哪天要改映射，改核心那一份，
 * 这里的 `PinyinDict` 闸门会红。
 */
const JIANPU_ENTRIES: Record<string, string> = {
  yi: "1",
  er: "2",
  san: "3",
  si: "4",
  wu: "5",
  liu: "6",
  qi: "7",
};

/** 尝试将拼音 token 转为简谱数字。 */
export function pinyinToJianpu(pinyin: string): string | null {
  return JIANPU_ENTRIES[pinyin.toLowerCase()] ?? null;
}
