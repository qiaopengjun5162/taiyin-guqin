"use client";

import type { JianziState } from "@/lib/types";
import { ime, jianziToText } from "@/lib/client";
import { SCORE_JIANZI_BLOCK_EM } from "@/lib/score-bars";
import { SvgJianziBlock } from "./svg-jianzi-block";

const JIANZI_FONT = '"WangJiJianZiPuKaiTi", "KaiTi", "STKaiti", "Ma Shan Zheng", "Noto Serif SC", serif';
/** 只用来写「泛」这个标记。字体自带的顶帽把三点水糊成一点，见下面的注释。 */
const MARK_FONT = '"KaiTi", "STKaiti", "Noto Serif SC", serif';

/** 渲染热路径缓存：按状态的稳定序列化 key 记住核心渲染计划。 */
const renderPlanCache = new Map<string, ime.RenderPlan>();
const RENDER_PLAN_CACHE_LIMIT = 512;

/**
 * 状态的稳定 key：字段排序、忽略 null / undefined（核心都当未设置），
 * 因此同一语义的状态换一个属性顺序也能命中。
 */
function stateKey(state: JianziState): string {
  const entries = Object.entries(state)
    .filter(([, value]) => value !== null && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

/**
 * 降级判据唯一来源是核心 `render_plan`（`crates/taiyin-core/src/ime/render.rs`）：
 * 只有两类走 SVG —— ① 两字徽位「十三」接分位；②「抹 / 木」+ 走手音。
 * 泛音、打/摘/擘、十一十二徽都由字体整字渲染（历史实测见台账 L-055）。
 * 引擎未就绪时门面返回字体优先的回退计划，**不入缓存**，以免就绪后仍读旧回退。
 */
function renderPlanFor(state: JianziState): ime.RenderPlan {
  if (!ime.isImeReady()) return ime.renderPlan(state);
  const key = stateKey(state);
  const hit = renderPlanCache.get(key);
  if (hit) return hit;
  const plan = ime.renderPlan(state);
  if (renderPlanCache.size >= RENDER_PLAN_CACHE_LIMIT) {
    const oldest = renderPlanCache.keys().next().value;
    if (oldest !== undefined) renderPlanCache.delete(oldest);
  }
  renderPlanCache.set(key, plan);
  return plan;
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
 *   - 降级条件由核心 `render_plan` 给出（见 `crates/taiyin-core/src/ime/render.rs`），
 *     全表枚举过，不是估的；组件不再保留本地判据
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
  if (renderPlanFor(state).surface === "Svg") {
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
