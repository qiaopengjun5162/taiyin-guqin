"use client";

import type { JianziState } from "@/lib/types";
import { SVG_PATHS } from "@/lib/svg-paths";
import { fenToGlyph, isInlineMark } from "@/lib/jianzi";
import { SCORE_JIANZI_BLOCK_EM } from "@/lib/score-bars";

// ── mapped into svg path keys ──────────────────

const HUI_MAP: Record<string, string> = {
  "一": "hui_1", "二": "hui_2", "三": "hui_3", "四": "hui_4", "五": "hui_5",
  "六": "hui_6", "七": "hui_7", "八": "hui_8", "九": "hui_9", "十": "hui_10",
  "十一": "hui_11", "十二": "hui_12", "十三": "hui_13",
};

const FEN_MAP: Record<string, string> = {
  "半": "fen_ban",
  "三分": "fen_3",
  "六分": "fen_6",
  "八分": "fen_8",
};

const LEFT_FINGER_MAP: Record<string, string | null> = {
  "大": "lh_da", "夕": "lh_ming", "名": "lh_ming",
  "中": "lh_zhong", "亻": null, "跪": "lh_gui",
};

/**
 * 右手指法 → SVG 字形键。
 *
 * 导出供契约测试使用：键盘新增指法时若忘记在此登记，
 * 字体 GSUB 分支仍能渲染，但 SVG 降级分支（泛音等）会静默渲染空白。
 */
export const RIGHT_ACTION_MAP: Record<string, string | null> = {
  "勾": "rh_gou", "勹": "rh_gou",
  "挑": "rh_tiao", "乚": "rh_tiao",
  "抹": "rh_mo", "木": "rh_mo",
  "托": "rh_tuo", "乇": "rh_tuo",
  "打": "rh_da", "丁": "rh_da",
  "擘": "rh_pi", "劈": "rh_pi", "尸": "rh_pi",
  "摘": "rh_zhai", "倽": "rh_zhai",
  "剔": "rh_ti",
  // 复合指法（双指法连字）——字体 GSUB 原生支持，SVG 降级时同样可渲染
  "抹挑": "rh_motiao",
  "勾剔": "rh_gouti",
  "抹勾": "rh_mogou",
  "打摘": "rh_dazhai",
  // 成块单指法（字体内折成块，GSUB 单字替换已核验真身）：
  // 轮/锁/涓/历/拂 有对应 lgw_*/lg_* 部件；蠲/剌 字体 cmap→placeholder 且无 GSUB 规则，不接入（rh_juan 复用涓字形）。
  "轮": "rh_lun",
  "锁": "rh_suo",
  "涓": "rh_juan",
  "历": "rh_li",
  "拂": "rh_fu",
  // 成块复合指法（GSUB 连字 lgw_* 已核验真身、有轮廓）：
  // 单字 拨/跪/撮/大撮/反撮 经渲染闸门实测按音块宽 1.533~2.0em（超 1em 方块），故不接；
  // 半蠲/反蠲/连蠲 因 蠲 是 placeholder 连锁缺口，不接入。
  "半扶": "rh_banfu",
  "长锁": "rh_changsuo",
  "短锁": "rh_duansuo",
  "背锁": "rh_beisuo",
  "圆锁": "rh_yuansuo",
  "半涓": "rh_banjuan",
  "反涓": "rh_fanjuan",
  "叠涓": "rh_diejuan",
  "连涓": "rh_lianjuan",
};

const STRING_MAP: Record<string, string> = {
  "一": "str_1", "二": "str_2", "三": "str_3", "四": "str_4",
  "五": "str_5", "六": "str_6", "七": "str_7",
};

/**
 * 装饰记号 → SVG 字形键，21 个必须全覆盖。
 *
 * 导出供契约测试使用：漏登记一个，字体 GSUB 分支仍能渲染，
 * 但 SVG 降级分支（泛音 / 打摘 / 两字徽位+分 / 抹+记号）会**静默空白**。
 *
 * 内折 3 个（绰/注/急）压在分数后、右手法前；吟猱族 18 个挂字尾右下，
 * 两类共用不上同一个槽位——`isInlineMark` 决定落哪一处。
 */
export const SLIDE_MAP: Record<string, string> = {
  "绰": "mod_chuo", "注": "mod_zhu", "急": "mod_ji",
  "吟": "mod_yin", "猱": "mod_nao",
  "绰吟": "mod_chuoyin", "绰猱": "mod_chuonao",
  "注吟": "mod_zhuyin", "注猱": "mod_zhunao",
  "细吟": "mod_xiyin", "细猱": "mod_xinao",
  "游吟": "mod_youyin", "游猱": "mod_younao",
  "荡吟": "mod_dangyin", "荡猱": "mod_dangnao",
  "飞吟": "mod_feiyin", "飞猱": "mod_feinao",
  "圆吟": "mod_yuanyin", "圆猱": "mod_yuanniao",
  "定吟": "mod_dingyin", "定猱": "mod_dingnao",
};

// ── glyph rendering helper ────────────────────

interface BBox {
  xMin: number; yMin: number; xMax: number; yMax: number;
}

/*
 * 将字体坐标系中的 glyph path（y 轴向上）映射到 SVG 坐标系（y 轴向下）。
 * 字体提取的 SVG path 使用 font coordinate space（原点在左下），
 * 而 SVG viewBox 的原点在左上，因此需要 y 翻转 + 平移。
 */
function GlyphSVG({ d, bbox, stretch = false }: { d: string; bbox: BBox; stretch?: boolean }) {
  const w = bbox.xMax - bbox.xMin;
  const h = bbox.yMax - bbox.yMin;
  if (w <= 0 || h <= 0) return null;
  return (
    <svg
      viewBox={`${bbox.xMin} 0 ${w} ${h}`}
      /*
       * 默认等比（meet）。字体里的弦序是**压扁排**的（「大九六抹四」实测「四」占
       * 54% 宽 × 20% 高，而字形本身接近方形 0.95），等比缩放塞进扁槽只剩 20% 宽，
       * 看起来像木底下的一粒芝麻。要追平字体就得非等比缩放，只有弦序这一处这么用。
       */
      preserveAspectRatio={stretch ? "none" : "xMidYMid meet"}
      className="w-full h-full"
    >
      <g transform={`scale(1, -1) translate(0, ${-bbox.yMax})`}>
        <path d={d} fill="#1c1b1a" />
      </g>
    </svg>
  );
}

// ── main component ─────────────────────────────

/**
 * SVG 四象限减字块（CSS 绝对定位版）。
 *
 * 完全绕过字体 GSUB，用积木式 SVG path 手动装配减字布局。
 *
 * 降级条件（唯一来源是核心 `ime::render::render_plan`，`JianziBlock` 只按计划选分支）：
 *   仅两类——十三徽接分位（Hui13WithFen）；「抹 / 木」+ 走手音（MoWithSlide）。
 *   其余（含泛音、打/摘/擘、十一十二徽）都走字体整字。
 */
export function SvgJianziBlock({
  state,
  fontSize = "36px",
  compact,
}: {
  state: JianziState;
  fontSize?: string;
  compact?: boolean;
}) {
  const toneType = compact ? null : state.toneType;
  const leftFinger = toneType !== "散" ? state.leftFinger : null;
  const hui = toneType !== "散" ? state.hui : null;
  const fen = toneType !== "散" ? state.fen : null;

  const topKey = toneType === "泛" ? "top_fan" : toneType === "散" ? "top_san" : null;
  const lhKey = leftFinger ? LEFT_FINGER_MAP[leftFinger] ?? null : null;
  const huiKey = hui ? HUI_MAP[hui] : null;
  const fenKey = fen ? FEN_MAP[fen] : null;
  // 装饰记号：泛音滑不动（一滑就脱离徽位节点），只给按音画；
  // 绰/注/急 三个字形共用字体里的同一个槽位，SVG 用同一处槽位落下
  const slideKey =
    toneType !== "泛" && state.slide
      ? SLIDE_MAP[state.slide] ?? null
      : null;
  /** 吟猱族在字体里挂字尾（右下小字），SVG 也照此摆，不能塞进内折槽。 */
  const isTailSlide = Boolean(state.slide && !isInlineMark(state.slide));
  const actionKey = state.rightAction ? RIGHT_ACTION_MAP[state.rightAction] ?? null : null;
  /** 抹（木）不是半包围外壳：字体把弦序排在木的下方，不在木的肚子里。 */
  const isFlatAction = actionKey === "rh_mo";
  const strKey = state.stringNumber ? STRING_MAP[state.stringNumber] : null;

  const topEntry = topKey ? SVG_PATHS[topKey] : null;
  const lhEntry = lhKey ? SVG_PATHS[lhKey] : null;
  const huiEntry = huiKey ? SVG_PATHS[huiKey] : null;
  const fenEntry = fenKey ? SVG_PATHS[fenKey] : null;
  const slideEntry = slideKey ? SVG_PATHS[slideKey] : null;
  const actionEntry = actionKey ? SVG_PATHS[actionKey] : null;
  const strEntry = strKey ? SVG_PATHS[strKey] : null;

  /**
   * 抹 + 绰/急 要另排一套。
   *
   * 字体对这组给的是 1.5em（把大/徽位上移、记号压在它们下面、木整体右移半格），
   * 我们的谱列固定 1em，装不下。折中：照 1em 的「勾+内折」版式把上半部上移，
   * 记号落在字体给的槽，木缩到 2/3 并下移——宁可木小一号，也不能让记号糊在大上。
   * 「注」是竖排三点水，现有左沿位置读起来像偏旁，是实测最清楚的一版，不动。
   */
  const isFlatInline = isFlatAction && Boolean(slideEntry) && !isTailSlide && state.slide !== "注";
  /** 抹 + 吟猱尾饰：弦序要让位，否则 60% 横条会粘住右下角的尾饰。 */
  const hasTail = isFlatAction && isTailSlide && Boolean(slideEntry);

  // 左手指法 亻 无 svg path -> 用系统楷体回退
  const textFinger: string | null =
    leftFinger && !lhEntry ? (leftFinger === "亻" ? "食" : leftFinger) : null;

  const hasAnything =
    topEntry || lhEntry || huiEntry || fenEntry || slideEntry || actionEntry || strEntry || textFinger;
  if (!hasAnything) return null;

  // fontSize may contain "px" like "36px" or "24px"
  const numPx = parseFloat(fontSize);

  /*
   * 方块 = 1em 正文 + 上下留白，两种情况的**总高都是 1.3em**。
   *
   * 泛音要在正文上方多留一条 0.3em 的「泛」带，否则那个字只能压在「大」的起笔上；
   * 没有泛音时上下各留 0.15em。总高与字体分支共用 `SCORE_JIANZI_BLOCK_EM`
   * ——各写一份时（这里 1.3 / 字体块 1.2 行盒）同一行里泛音列和散音列差 4px，
   * 肉眼不看列高也能觉出"这行有点抖"。
   */
  const hasFanBand = topKey === "top_fan";
  const blockHeight = numPx * SCORE_JIANZI_BLOCK_EM;
  const bodyTop = numPx * (hasFanBand ? 0.3 : 0.15);

  /*
   * 带分位时徽位要让位。
   *
   * 字体里「九徽六分」是**一个合体字形**（sm_9.6，268×379）：设计师把「九」重画成
   * 26.8% 宽的瘦版、把「六分」压扁垫在下面，两者一起塞进一个 em 方块。
   * SVG 手里只有独立的「九」（36.8% 宽）和独立的分位字（26.6% 宽的竖长条），
   * 两个都按原尺寸摆必然打架——这就是「分位糊在徽位上」的根。
   * 所以带分位时徽位按合体的宽度收窄到 27%，分位沿徽位右下竖向排开，
   * 两块的纵向范围 5%~30.7% 与 28%~50.7% 只交叠 2.7%，读得出是两个字。
   */
  const hasFen = Boolean(fen);

  /*
   * 部件坐标：单位是「正文 em 的百分比」。方块宽就是 1em，所以 x 直接当百分比用，
   * y 要加上 bodyTop 再乘 numPx（不能用百分比——方块高 1.3em，百分比会串味）。
   *
   * 这些数字不是手调的，是**从字体自带的合成结果里量出来的**（2026-12-02）：
   * 600px 渲染「大七勾六 / 大九勾五 / 中七挑四 / 散勾六 / 大七六勾三」，
   * 逐个连通域取包围盒再换成 em 百分比（脚本 .tmp-ink.mjs，临时、未入库）。
   *
   * 旧表与字体差得很远，所以远看像「一个框里散着几块零件」，不像一个字：
   *   · 大 与 七 之间空 26%，字体里只空 1.3%（两块几乎相接）；
   *   · 右手外壳占满 100% 宽，字体里只有 65%——外壳是字的骨架，不顶格；
   *   · 大 只有 28% 高、七 只有 27%，字体里是 34.5% / 32%。
   */
  const part = (x: number, y: number, w: number, h: number) => ({
    left: `${x}%`,
    top: bodyTop + (y / 100) * numPx,
    width: `${w}%`,
    height: (h / 100) * numPx,
  });

  /*
   * 槽的宽高比一律贴着字形自身（见下方各部分的注释）。
   *
   * `preserveAspectRatio="meet"` 只会按短边缩、长边留白，所以**槽的宽高比
   * 与字形不一致时字形就被压扁**——分位最典型：字形是 0.74 的竖条
   * （270×363），旧槽却是 25×19 的横扁框（1.32），一缩宽只剩 13%、还被压成扁饼，
   * 再叠在徽位上就成了「糊成一团」。
   *
   * ⚠ 这里不能像别处那样「由 bbox 反推 em 尺寸」：svg-paths 里的字形来源是混合的
   * （勾/挑与忘机字体同源，652×663 与字体完全一致；分位、部分徽位来自明代刻本），
   * 坐标尺度不是 1000 units/em（「大」是 753 而非 374），拿 bbox 当 em 会大一倍。
   * 所以只能给死宽高，靠上面的比例保证不变形。
   */

  // data-jianzi-block 是「这是一个减字方块」的 DOM 锚点：块内文字构件的字号
  // 按方块尺寸等比缩放（如 30px 方块的左手指法只有 8.4px），不是正文小字，
  // 可读性审查脚本据此排除，见 scripts/audit-readability.mjs。
  return (
    <div
      data-jianzi-block=""
      className="relative inline-flex items-center justify-center select-none"
      style={{ width: numPx, height: blockHeight }}
    >
      {/* ── 顶帽（音色标记） ──
          泛音：「泛」用正文字体写，不用字体里的顶帽 path——那个 path 在 40px 方块里
          只剩 16.8px 宽，三点水糊成一个点，读起来像「反」。它是音色标记、不是谱字主体，
          宁可换正文字体也要让人认出这个字。字号 0.3em，正好填满上面那条 0.3em 顶带，
          底边贴住「大」的上沿（顶带再窄就只能缩字，缩到 0.24em 就与主字脱开）。
          散音：字形是一道横贯的「散」，量出来是 x 19.2%~80.5%、y 4.4%~32.6%（em）。
          以前把它塞进 42% 宽的顶帽里，只有量出来的一半宽。 */}
      {topKey === "top_fan" ? (
        <span
          className="absolute left-1/2 -translate-x-1/2 select-none"
          style={{
            /*
             * 0.28em、下移 0.01em。三个约束同时满足才好看：
             *   ① 底边落在 11.6px，贴住左手槽顶（-1.9% ≈ 11.24px），不压「大」的起笔；
             *   ② 顶边落在 0.4px，与块顶留 0.4px，加上列内 4px 净空，不与上方简谱数字粘住；
             *   ③ 字号不小于 0.24em——再小就与主字脱开成两截，放大看像两个字。
             * 试过 0.3em + 上提 0.02em：字更大，但顶边越过块顶 0.8px，和简谱数字 5 挤成
             * 「5泛」一坨，整行第一眼的注意力全被这个标记抢走。宁可小一号，也要留出呼吸。
             */
            top: 0.01 * numPx,
            fontFamily: "'KaiTi', 'STKaiti', 'Noto Serif SC', serif",
            fontSize: numPx * 0.28,
            lineHeight: 1,
            color: "#1c1b1a",
          }}
        >
          泛
        </span>
      ) : (
        topEntry?.bbox && (
          <div data-part="top" className="absolute" style={part(19.2, 4.4, 61.3, 28.2)}>
            <GlyphSVG d={topEntry.d} bbox={topEntry.bbox} />
          </div>
        )
      )}

      {/* ── 左手指法（左上象限） ──
          量出来 x 12.3%~49.5%、y -1.9%~33.7%：几乎顶到方块上沿，右边紧贴「七」。
          「注」是三点水，字体把它排在谱字左沿、把「大」整体右移让位，
          SVG 里靠这里让槽：缩到 33% 宽、往右挪，给三点水腾出左沿。 */}
      {lhEntry?.bbox && (
        <div
          data-part="lh"
          className="absolute"
          style={
            state.slide === "注" && toneType !== "泛"
              ? part(17, 0, 33, 31.4)
              : isFlatInline
                ? part(12.3, -10.8, 37.4, 35.6)
                : part(12.3, -1.9, 37.4, 35.6)
          }
        >
          <GlyphSVG d={lhEntry.d} bbox={lhEntry.bbox} />
        </div>
      )}
      {textFinger && (
        <span
          className="absolute"
          style={{
            top: bodyTop + 0.13 * numPx,
            left: "20%",
            transform: "translate(-50%, -50%)",
            fontSize: numPx * 0.28,
            fontFamily: "'KaiTi', 'STKaiti', 'Noto Serif SC', serif",
            color: "#1c1b1a",
            lineHeight: 1,
          }}
        >
          {textFinger}
        </span>
      )}

      {/* ── 徽位（右上象限） ──
          量出来 x 50.8%~87%、y -0.7%~36.3%。下端会探进外壳上沿——
          字体里本来就咬在一起，不是重叠错误，别为了「不重叠」把它往上推。
          带分位时收窄到 27%（见上方 hasFen 的说明）。 */}
      {huiEntry?.bbox && (
        <div
          data-part="hui"
          className="absolute"
          style={
            hasFen
              ? isFlatInline ? part(50.9, -13.5, 27, 27.6) : part(50.9, -0.7, 27, 27.6)
              : isFlatInline ? part(50.9, -13.5, 36.2, 37) : part(50.9, -0.7, 36.2, 37)
          }
        >
          <GlyphSVG d={huiEntry.d} bbox={huiEntry.bbox} />
        </div>
      )}

      {/* ── 分位（徽位右下，竖向窄条） ──
          分位字（三分/六分/八分/半）在字体里是**竖长条**（约 26.6%×37.7%），
          不是横扁的分数写法——它本来就是给「徽位右下角」留的一条窄位。
          旧槽给的是 25×19 的宽扁框，竖长条塞进去 meet 只按高度缩，
          宽只剩 13.4%，而且框覆盖了整块徽位区，两者叠在一起糊成一坨。
          现在按竖向窄槽摆：宽 18%、高 24.3%（与字形 0.74 同比例），落在徽位右侧、
          外壳上沿之上；横向 78%~96% 与徽位 50.9%~77.9% 只差 0.1%，几乎相接不相压。 */}
      {fenEntry?.bbox && (
        <div
          data-part="fen"
          className="absolute"
          style={isFlatInline ? part(78, -9, 18, 24.3) : part(78, 6, 18, 24.3)}
        >
          <GlyphSVG d={fenEntry.d} bbox={fenEntry.bbox} />
        </div>
      )}
      {/* 有分位但没抽到对应字形（一分/二分/四分/五分/七分/九分）时用文字兜底，
          否则这些微分在泛音/打摘分支会静默丢掉分数，谱面记错音位。
          ⚠ 位置要跟着字形分位走（见上一条）：旧值 left 58% 落在徽位框正中间，
          兜底的字直接压在徽位上——和分位字形那条是同一个错，只是没人注意。 */}
      {fen && !fenEntry && (
        <span
          data-part="fen"
          className="absolute"
          style={{
            top: bodyTop + 0.06 * numPx,
            left: "78%",
            fontSize: numPx * 0.2,
            fontFamily: "'KaiTi', 'STKaiti', 'Noto Serif SC', serif",
            color: "#1c1b1a",
            lineHeight: 1,
          }}
        >
          {fenToGlyph(fen)}
        </span>
      )}

      {/* ── 内折装饰记号（绰/注/急） ──
          字体把这些笔画用 GPOS 压在谱字块里：绰是夹在「大」和徽位之间的一个短竖，
          注是沿左沿排开的三点水，急是同一位置的横折（与绰同槽）。
          SVG 没有 GPOS，位置靠这里的槽位给。槽宽高比贴着字形本身
          （绰 226×213≈1.06、急 274×218≈1.26、注 223×670≈0.33），
          扁槽会让 preserveAspectRatio=meet 把字形缩得很小。
          抹 + 绰/急 走 isFlatInline 那套：上半部上移、木缩到 2/3 下移，
          记号才不压在「大」右下角；注走左沿原版。 */}
      {slideEntry?.bbox && !isTailSlide && (
        <div
          data-part="slide-inline"
          className="absolute"
          style={
            state.slide === "注"
              ? part(0, -6.2, 21, 63.6)
              : isFlatInline
                ? state.slide === "急"
                  ? part(32.3, 22.3, 27.4, 22)
                  : part(41.7, 23.4, 22.6, 21.5)
                : part(30, 11.1, 22, 20.8)
          }
        >
          <GlyphSVG d={slideEntry.d} bbox={slideEntry.bbox} />
        </div>
      )}

      {/* ── 挂尾装饰记号（吟猱族 18 个） ──
          字体把它们排成谱字右下的一枚小字（实测约 0.33em 见方，
          「大九六勾四细吟」是 1em 方块 + 右侧小字；塞进内折槽会散成 1.5em）。
          字形本身接近方形（约 320×350），槽也按近方形给，别用扁槽压小。 */}
      {slideEntry?.bbox && isTailSlide && (
        <div data-part="slide-tail" className="absolute" style={part(76, 76, 24, 24)}>
          <GlyphSVG d={slideEntry.d} bbox={slideEntry.bbox} />
        </div>
      )}

      {/* ── 右手（下半部） ──
          量出来 x 14.3%~79.5%、y 33.6%~100%：外壳不是画框，左右各留一成半空。
          旧槽左右顶格（width 100%）、又只给 58% 高，等于把勾放大到满格再压扁，
          跟上面的大/七完全不是一套比例——「拼装感」主要就来自这里。
          勾/挑/劈/打/摘 是半包围外壳，弦序嵌在壳里；
          「抹」（木）不是包围结构——字体把木排在中间、弦序排在它**下面**。 */}
      {actionEntry?.bbox && (
        <div
          data-part="action"
          className="absolute"
          style={
            // 抹（木）的锚点单算：「大九六抹四」实测木的墨迹是 x 11.6%、y 44.5%（距 em 顶），
            // 与勾/挑那套半包围外壳不是一个位置——字体把木排在字的中段、弦序排在它下面。
            // 带绰/急时木缩到 2/3（51.5×31.6，宽高比仍是 1.63）并下移到 em 顶 59.9%，
            // 让字体给的记号槽（距 em 顶 38.4%~59.9%）有地方落。木和弦序再右移 8%：
            // 字体是把木整体右移半格来错开竖笔，1em 里只移得动 8%，但足够让绰的竖笔不接上木的竖笔。
            isFlatInline
              ? part(32.3, 44.9, 51.5, 31.6)
              : isFlatAction
                ? part(11.6, 24, 76.8, 47)
                : part(14.3, 33.6, 65.2, 66.4)
          }
        >
          <GlyphSVG d={actionEntry.d} bbox={actionEntry.bbox} />
        </div>
      )}

      {/* ── 弦序（嵌入右手壳内；抹时排在木下方） ── */}
      {strEntry?.bbox && actionEntry && (
        <div
          data-part="str"
          className="absolute"
          style={
            // 抹时弦序排在木的下方。字体里弦序的墨迹是 x 20.2%~80%（59.8% 宽）、
            // y 73%~99.8%（26.8% 高）——**横条**，比字形本身的 0.95 宽高比扁 2.3 倍，
            // 所以这一处要 stretch。旧值 part(34,79,32,21) 等比缩放后只剩 20% 宽，
            // 像木底下的一粒芝麻。
            //
            // 带吟猱尾饰时收窄到 52%：尾饰槽从 x 76% 起，弦序 60% 宽会占到 x 80%，
            // 两者在 x 76~80% 交叠 4%——放大看「四」的右端直接粘住「吟/猱」的起笔，
            // 读成一个错字。收窄后右沿 72%，与尾饰留 4% 净空。
            // 这也更贴字体：字体带尾饰时弦序挪到右侧列、只有 35.7% 宽（见 probe-tail.py）。
            // 只在 isTailSlide 时收：绰/急是内折记号（在字中间），弦序仍用满宽。
            isFlatInline
              ? part(28, 75, 60, 27)
              : isFlatAction
                ? hasTail
                  ? part(20, 73, 52, 27)
                  : part(20, 73, 60, 27)
                : part(22.2, 46, 41.6, 39.6)
          }
        >
          <GlyphSVG d={strEntry.d} bbox={strEntry.bbox} stretch={isFlatAction} />
        </div>
      )}
      {strEntry?.bbox && !actionEntry && (
        <div data-part="str" className="absolute" style={part(31, 38.3, 38, 37.6)}>
          <GlyphSVG d={strEntry.d} bbox={strEntry.bbox} />
        </div>
      )}
    </div>
  );
}
