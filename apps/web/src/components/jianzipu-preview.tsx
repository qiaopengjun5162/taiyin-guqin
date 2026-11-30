"use client";

import type { JianziState } from "@/lib/types";
import { isComplete } from "@/lib/jianzi";
import { JianziBlock } from "./jianzi-block";

const SERIF_FONT = "var(--font-serif), 'Noto Serif SC', 'Songti SC', serif";

/**
 * 减字预览 —— 在宣纸质感框内展示减字块。
 *
 * ## 为什么先判完整再画（2026-11-18 实拍后改的）
 *
 * 原先只要有任意一个字段就调 `JianziBlock`，而 `jianziToText` 对不完整的字
 * 也照样拼字符串。实测：用户只点了「四弦」，预览框里就画出一个「散四」——
 * 那**不是一个存在的减字**，字体把「散」「四」硬连成一团，看起来像字但是假的。
 *
 * 用户的原话是「感觉根本不能用」，这是其中一处：界面在替用户编一个不存在的字，
 * 他既不知道自己还没打完，也不知道画出来的东西是什么。
 *
 * 现在：完整的字才画；不完整的显示「还缺 X、Y」，指路而不编造。
 * 这是「宁可说未完成，也不画假字」。
 */
export function JianzipuPreview({ state }: { state: JianziState }) {
  const complete = isComplete(state);

  /*
   * 进度从 **`isComplete` 的判定项**推导，不另立一套。
   *
   * ⚠️ 第一版我按「音色 + 右手指法 + 弦序 = 散音 3 步」写，而
   * `isComplete` 对散音只查后两项（音色选了「散」本身不算一步）。
   * 结果会显示 3/3 却仍然「未完成」——用户会以为界面坏了。
   *
   * 现在直接复用同一套判据：`isComplete` 查哪几项，进度就算哪几项。
   * 音色单独算一步前置（没选音色时 `isComplete` 恒 false，进度显示 0/N）。
   */
  const gates: boolean[] =
    state.toneType === "散"
      ? [state.rightAction !== null, state.stringNumber !== null]
      : state.toneType === "按" || state.toneType === "泛"
        ? [
            state.leftFinger !== null,
            state.hui !== null,
            state.rightAction !== null,
            state.stringNumber !== null,
          ]
        : [];
  const total = gates.length;
  // 音色还没选时整条链都没开始：显示 0/N 而不是 undefined/N
  const filled = total === 0 ? 0 : gates.filter(Boolean).length;

  return (
    <div className="flex items-center justify-center">
      <div className="relative p-2 rounded-sm bg-gradient-to-br from-amber-100 to-amber-50 shadow-inner shadow-amber-900/10">
        {/* 外框 */}
        <div
          className="relative w-28 h-32 border border-amber-700/30 bg-[#f8f3eb] flex items-center justify-center"
          style={{ fontFamily: SERIF_FONT }}
        >
          {/* ── 外侧标签（音色/节奏） ── */}
          <div className="absolute -top-3.5 left-0 flex gap-2 text-[10px] leading-none tracking-widest text-amber-600/50 select-none">
            <span>{state.toneType ?? ""}</span>
            <span>{state.rhythmMode ?? ""}</span>
          </div>

          {complete ? (
            /* 完整的字才画——不完整的会被字体连成一个不存在的假字 */
            <JianziBlock state={state} />
          ) : (
            /*
             * 未完成：这里只显示「几 / 几」的进度感，不复述缺哪个字段。
             *
             * 键盘底部已经有一句「还需要：点下面的「右手」「弦序」」——
             * 那才是可执行的指引。早先两处都写「还缺 X、Y」，
             * 同一句话在一屏里出现两次，既啰嗦又让人以为哪里出错了（实拍确认）。
             */
            <div className="flex flex-col items-center gap-1 px-2 text-center">
              {/*
               * 显示「已选几步 / 共几步」，而不是干巴巴一个「未完成」。
               *
               * 2026-11-29 实测：新手滚到键盘，看到空框里三个字「未完成」——
               * 他既不知道还差什么，也不知道离结束还有多远。
               * 而进度数字能回答第二个问题：2/4 说明「还有两步」，
               * 比「未完成」更容易让人愿意继续点。
               *
               * 仍然**不复述缺哪个字段**：全屏只留键盘底部那一句可执行指引，
               * 同一句话出现两次会让人以为哪里出错了（见组件头注释）。
               */}
              <span className="text-[11px] leading-none tracking-wider text-amber-700/60">
                {filled}/{total}
              </span>
              <span className="text-[10px] leading-none tracking-wider text-amber-600/40">
                步
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

