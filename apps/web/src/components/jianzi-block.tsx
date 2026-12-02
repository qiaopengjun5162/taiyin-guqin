"use client";

import type { JianziState } from "@/lib/types";
import { jianziToText } from "@/lib/jianzi";
import { SCORE_JIANZI_BLOCK_EM } from "@/lib/score-bars";
import { SvgJianziBlock } from "./svg-jianzi-block";

const JIANZI_FONT = '"WangJiJianZiPuKaiTi", "KaiTi", "STKaiti", "Ma Shan Zheng", "Noto Serif SC", serif';
/** 只用来写「泛」这个标记。字体自带的顶帽把三点水糊成一点，见下面的注释。 */
const MARK_FONT = '"KaiTi", "STKaiti", "Noto Serif SC", serif';

/** 降级到 SVG 渲染的触发条件（字体 GSUB 确实做不到的情况）。 */
function needsSvg(state: JianziState): boolean {
  const ra = state.rightAction ?? "";
  const hui = state.hui ?? "";
  return (
    // 泛音曾经也在这里：早先字体把「泛」画在 em 上方，超出方块、撞到简谱数字，
    // 所以整类降级成 SVG 积木。2026-12-02 实测「大七勾六」「大九挑四」「中七勾二」
    // 用字体都是整整 1em 一个方块，主体笔画相连（「大」的撇直接延伸成「勾」的左竖），
    // 比积木拼装紧凑得多。现在改成：主体交给字体、只把「泛」用手写体叠在顶部，
    // 容器给它留 0.3em 的带（见下方 isFan 分支）。
    //
    // ⚠ 「打 / 摘 / 擘」曾经也在这里，理由是「实测散成 6em」。那是一次**测错对象**：
    // 量的是映射前的字符（丁 / 倽 / 擘），而 right_action_glyph() 会先把它们换成
    // 打 / 摘 / 劈 再交给字体。换成映射后的字符重测，全部 1em（5 手 × 6 徽 × 3 指 × 2 弦
    // 共 180 条抽样，无一条溢出）。这类字原本被无谓地拆成积木，现在回到字体整字。
    //
    // 两字徽位同理只有「十三」有问题：十一、十二接分数都是 1em，十三接分数是 2em
    // （分数被甩到主字下方，记成别的音位），所以条件收窄到 hui === "十三"。
    (hui === "十三" && state.fen !== null) ||
    // 「抹」+ 装饰记号字体没有对应连字，而「抹」单独用是好的——只在这个组合下降级，别一刀切。
    // 实测宽度：「大九六抹四」1.00em、「大九六绰抹四」1.50em；
    // 换成勾/挑/剔/托接绰，又都回到 1.00em。也就是说只差「抹」这一个右手。
    //
    // ⚠ 不是「宽一点也能凑合」——把它按字体渲染出来看，是**坏掉**：
    // 「大九」被顶到 em 框上方（80px 字号时越界约 20px），和底下的「抹四」断开成两截，
    // 上半截还会压到上一行的简谱数字。相比之下「大九六绰勾四」是完整一个方块。
    // 所以这条降级换不得。真要省掉它，得先补字体连字，不是改这里。
    //
    // 注意用 Boolean()：旧存档里 slide 字段整个不存在（undefined），
    // 写成 `!== null` 会把所有老谱子误判成有走手音、统统降级成 SVG。
    (Boolean(state.slide) && (ra === "抹" || ra === "木"))
  );
}

/**
 * 减字块 —— 渐进式混合渲染引擎。
 *
 * 第一层 FontJianziBlock：纯字体 GSUB 连字方案（绝大多数组合，含泛音主体）。
 *   - 忘机减字谱楷体本质是 OpenType GSUB 引擎：按上下文把每个字替换成部件字形，
 *     再用 GPOS 把部件摆到位（所以字形数不变、advance 收进 1em）
 *   - 输入完整字符串（如"大九勾五"），字体自动完成传统半包围嵌套排版
 *   - 泛音的「泛」例外：字体把它画在 em 上方、只剩 0.15em 高，改用手写体叠在顶部
 *
 * 第二层 SvgJianziBlock：SVG 积木四象限矩阵（只有字体确实做不到的两类）。
 *   - 降级条件见 needsSvg()，全表枚举过，不是估的
 *   - 使用从字体提取的 SVG path 积木手动装配布局
 */
export function JianziBlock({
  state,
  fontSize = "36px",
  compact,
}: {
  state: JianziState;
  fontSize?: string;
  /** 紧凑模式：隐藏音色标记（用于连续同音省略） */
  compact?: boolean;
}) {
  // SVG 降级分支
  if (needsSvg(state)) {
    return <SvgJianziBlock state={state} fontSize={fontSize} compact={compact} />;
  }

  // 字体 GSUB 分支（默认，处理 80% 常用组合）
  //
  // 泛音：主体交给字体（连字完整），但**「泛」不交给字体**——它被画在 em 上方
  // 只剩 0.15em 高，40px 下是 6px 的一小块，三点水糊成一个点。所以这里把
  // toneType 拿掉再交给字体，另用楷体写一个 0.28em 的「泛」叠在顶部。
  const isFan = state.toneType === "泛";
  const text = jianziToText(compact || isFan ? { ...state, toneType: null } : state);
  if (!text) return null;
  const px = parseFloat(fontSize) || 36;

  return (
    <div
      // 与 SVG 分支同一个锚点：块内文字按方块等比缩放，不是正文小字。
      // 缺了它，可读性审查会把「泛」那个 0.24em 的标记（40px 下 9.6px）当成
      // 「正文小于 10px」告警；按方块定位的脚本也抓不到字体分支。
      data-jianzi-block=""
      className="inline-flex justify-center select-none no-underline"
      style={{
        position: "relative",
        /*
         * 用 minWidth 而不是 width。
         *
         * 字体连字在个别平台会漏掉某些组合：CI 的 Linux Chromium 上
         * 「大九六绰挑四」是 1.5em（本地 macOS 是 1em），写死 40px 会把字裁掉 20px
         * ——几何闸门当场报「span 被 div 裁掉 20px」。宁可让块撑宽一点，
         * 也不能把字吃掉；列宽 52px 时最多溢出到相邻列，看得见、能读。
         */
        minWidth: fontSize,
        height: px * SCORE_JIANZI_BLOCK_EM,
        /*
         * 主体一律居中（上下各 0.15em）。
         * 试过泛音单独贴底、给它上方 0.3em 放「泛」——那样泛音字比同行的散音
         * 低 6px，混排时一眼看出「这一段的字往下掉了」。宁可让「泛」小一点、
         * 与主体上沿轻微相接（刻本里本来就是这样贴着的），也不动基线。
         */
        alignItems: "center",
        fontFamily: JIANZI_FONT,
        fontSize: fontSize,
        color: "#1c1b1a",
        fontVariantLigatures: "common-ligatures",
        fontFeatureSettings: '"liga" on, "clig" on',
        // 高度由容器给死，行盒收成 1em，字身才能贴着容器底边排。
        lineHeight: 1,
        textDecoration: "none",
      }}
    >
      {isFan && !compact && (
        <span
          className="absolute left-1/2 -translate-x-1/2 select-none"
          style={{
            /*
             * 0.24em（40px 下 9.6px）、贴顶放。主体居中后上方只有 0.15em，
             * 装不下一个 0.28em 的字，所以这里比 SVG 分支小一号：
             * 底边 9.6px 会压到主体墨迹上沿约 1.6px——刻本的「泛」本来就贴着主字，
             * 只要不盖住「大」的起笔就成立。宁可小，不要为了大而把基线拽下去。
             */
            top: 0,
            fontFamily: MARK_FONT,
            fontSize: px * 0.24,
            lineHeight: 1,
          }}
        >
          泛
        </span>
      )}
      <span>{text}</span>
    </div>
  );
}

/**
 * 谱面结构记号徽章——独立于减字四宫格的谱面层标记（少息/大息/再作/从头再作/入拍）。
 *
 * 字体直渲：忘机字体里有专属 `sm_*` 字形（sm_shaoxi 等），输入纯文本即触发 GSUB 合成，
 * 不需要 SVG 四象限提取（已用 measure-jianzi-block 量过：0.5~1.0em 紧凑真身，非占位框）。
 * 渲染在减字块下方作为小注释，琥珀色与减字区分。
 */
export function StructureMarkBadge({
  mark,
  size = "16px",
}: {
  mark: string;
  size?: string;
}) {
  return (
    <span
      data-structure-mark={mark}
      className="inline-block select-none leading-none"
      style={{
        fontFamily: JIANZI_FONT,
        fontSize: size,
        color: "#b45309",
        fontVariantLigatures: "common-ligatures",
        fontFeatureSettings: '"liga" on, "clig" on',
      }}
    >
      {mark}
    </span>
  );
}
