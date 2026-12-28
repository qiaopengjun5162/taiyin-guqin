"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { NoteColumn, Duration, JianpuOctave, LianmeiKind } from "@/lib/types";
import { getRhythmLineCount, getExtensionDashCount } from "@/lib/jianzi";
import {
  groupIntoBars,
  equalBarWidth,
  NOTE_COLUMN_WIDTH,
  SCORE_JIANZI_FONT_PX,
  RHYTHM_BEAM_STYLE,
  OCTAVE_DOT_STYLE,
  EXTENSION_DASH_STYLE,
  RHYTHM_BEAM_BAND_PX,
  RHYTHM_BEAM_TOP_GAP_PX,
  type Bar,
} from "@/lib/score-bars";
import {
  DENSITY_GAP,
  DENSITY_PADDING,
  type ScoreDensity,
  type ScoreLayout,
} from "@/lib/score-layout";
import {
  DRAG_THRESHOLD_PX,
  dragDuration,
  durationLabel,
  type DurationValue,
} from "@/lib/duration-drag";
import { lianmeiRoleAt } from "@/lib/client";
import { JianziBlock, StructureMarkBadge } from "./jianzi-block";

const SERIF_FONT =
  "var(--font-serif), 'Noto Serif SC', 'Songti SC', 'SimSun', 'STSong', serif";

/** 小节线占位宽度（px）。等宽小节算「每行能放几节」时要把它算进去。 */
const BAR_LINE_WIDTH = 16;

/**
 * 乐谱流视图 —— 三种排版：自然流式 / 小节换行 / 等宽小节。
 *
 * 三者的音符与减字渲染完全一致，差别只在「如何把小节组装成行」：
 * - `flow`：所有音符拍平成一串，小节线跟着流走，一行满了就换（默认，最紧凑）。
 * - `barline`：以小节为原子单位换行，一节不会被劈到两行。
 * - `equal`：小节宽度统一，右边缘对齐成一条线。
 *
 * 减字部分使用忘机减字谱楷体渲染，通过 OpenType 组字自动完成传统布局。
 */
export function ScoreView({
  notes,
  beatsPerBar = 4,
  layout = "flow",
  density = "normal",
  onRemove,
  onEdit,
  onSeekLyric,
  onChangeDuration,
  showNoteIndex = true,
  editingIndex,
  playingIndex,
  printHeadings,
}: {
  notes: NoteColumn[];
  beatsPerBar?: number;
  layout?: ScoreLayout;
  density?: ScoreDensity;
  onRemove?: (id: string) => void;
  onEdit?: (index: number) => void;
  onSeekLyric?: (index: number) => void;
  /** 左右拖动音符改时值；不传则不可拖（例如播放中）。 */
  onChangeDuration?: (index: number, value: DurationValue) => void;
  /**
   * 音符列肩上那个 8px 小序号。
   *
   * 默认显示：编辑时「第几个音」有用（改时值、定位都要能对上号）。
   * 但样品/导出一类的**阅读态**该传 false——谱子上给每个音编号，
   * 是编辑器的事，不是乐谱的事；它也是首屏唯一低于 10px 的可见文字。
   */
  showNoteIndex?: boolean;
  editingIndex?: number | null;
  playingIndex?: number | null;
  /**
   * 纸上要印的段头（`noteIndex → "一、入慢"`）。
   *
   * 屏幕上的段头只写段名；纸上的谱要带段号。段号由核心顺次算出来
   * （`sectionHeadingsByNote`），组件自己不产段号、也不抄一张编号表。
   * 不给或引擎未就绪就退化为「只有段名」。
   */
  printHeadings?: ReadonlyMap<number, string>;
}) {
  /*
   * 空谱：什么都不画。
   *
   * 原先这里是一个 80px 高的虚线框 + 「在下方拼装减字后点确认，乐谱流会出现在这里」。
   * 对**还没打过谱的人**（也就是第一次打开的人），这是一块白占位置的噪声：
   * 他既不知道「拼装减字」是什么，也不需要知道这里将来会有什么——
   * 空框只会挤占首屏，把真正的键盘往下推 120px。
   *
   * 打了第一个字之后谱面自然出现，不需要预告。
   */
  if (notes.length === 0) return null;

  const bars = groupIntoBars(notes, beatsPerBar);
  const gap = DENSITY_GAP[density];
  const pad = DENSITY_PADDING[density];
  /**
   * 等宽小节的列宽下限：按最长的一节算，**并加上小节线占位**。
   * 少加这 16px 的表现是：音符刚好铺满后，小节线被挤到列外，右边缘就差一格。
   */
  const barWidth =
    layout === "equal" ? equalBarWidth(bars, gap) + BAR_LINE_WIDTH : 0;

  /** 同一音色连排时收窄减字，让"同一种指法连着走"在视线上成组。 */
  const isCompact = (index: number) =>
    index > 0 &&
    notes[index - 1].jianzi.toneType === notes[index].jianzi.toneType &&
    notes[index].jianzi.toneType !== null;

  const renderColumn = (note: NoteColumn, index: number) => {
    const role = lianmeiRoleAt(notes, index);
    // 组尾：下一个音不在同一组里（或已到末尾）。连音线只画到组尾为止。
    const next = notes[index + 1];
    const isLastInGroup =
      !role || !next?.lianmei || next.lianmei.headId !== note.lianmei?.headId;
    return (
      <NoteColumnView
        key={note.id}
        note={note}
        index={index}
        compact={isCompact(index)}
        onRemove={onRemove}
        onEdit={onEdit}
        onSeekLyric={onSeekLyric}
        // 播放中禁止拖动：时值一变，正在跑的音符时间表就失效了，播放器会走音
        onChangeDuration={playingIndex != null ? undefined : onChangeDuration}
        lianmei={role ? { ...role, isLast: isLastInGroup } : null}
        showIndex={showNoteIndex}
        tieGap={gap}
        isEditing={editingIndex === index}
        isPlaying={playingIndex === index}
      />
    );
  };

  const shell = (children: React.ReactNode) => (
    <ScoreShell layout={layout} barWidth={barWidth} gap={gap} pad={pad}>
      {children}
    </ScoreShell>
  );

  // ── 自然流式：拍平成一串，小节线是普通流元素 ──
  if (layout === "flow") {
    const flat: React.ReactNode[] = [];
    bars.forEach((bar, barIndex) => {
      // 最后一节后面不画线：谱尾多一根竖线不像谱，像表格没画完
      if (barIndex > 0) flat.push(<BarLine key={`bar-${barIndex}`} />);
      bar.notes.forEach((note, i) => {
        const index = bar.startIndex + i;
        const label = sectionLabel(note);
        // 段头通栏：flex-wrap 里占满一整行，下一音自然另起一行
        if (label)
          flat.push(
            <SectionHeading
              key={`sec-${index}`}
              label={label}
              printed={printHeadings?.get(index)}
            />,
          );
        flat.push(renderColumn(note, index));
      });
    });
    return shell(flat);
  }

  // ── 小节换行 / 等宽小节：小节是原子单位，整节换行 ──
  return shell(
    bars.flatMap((bar, barIndex) => {
      /*
       * 段头画在「含段首那一音的小节」之前，不插到小节内部：
       * 小节是不可拆的原子，拆开它画一条通栏线，就把一整节劈成两半。
       * 代价是段头可能比段首那一音早半个小节出现——比起把谱拆碎，这更合细看。
       */
      const headAt = bar.notes.findIndex((note) => note.section);
      const head = headAt >= 0 ? bar.notes[headAt] : null;
      const label = head ? sectionLabel(head) : null;
      const printed =
        headAt >= 0 ? printHeadings?.get(bar.startIndex + headAt) : undefined;
      const group = (
        <BarGroup
          key={`bar-group-${barIndex}`}
          bar={bar}
          // 等宽档交给 grid 的列宽决定，bar 自己撑满整列——这样右边缘才齐到页边
          fill={layout === "equal"}
          gap={gap}
          isLast={barIndex === bars.length - 1}
          equal={layout === "equal"}
        >
          {bar.notes.map((note, i) => renderColumn(note, bar.startIndex + i))}
        </BarGroup>
      );
      if (!label) return [group];
      return [
        <Fragment key={`sec-${barIndex}`}>
          <SectionHeading
            label={label}
            printed={printed}
            grid={layout === "equal"}
          />
        </Fragment>,
        group,
      ];
    }),
  );
}

/**
 * 一个小节的渲染容器。
 *
 * 为什么小节线和音符要包在同一个 flex 项里：若把小节线做成同级的独立 flex 项，
 * 换行时可能把小节线单独推到下一行行首，看起来像凭空多了一根线。包成一组，
 * 它就是不可分割的整体，换行只会发生在两组之间。
 */
function BarGroup({
  bar,
  fill,
  gap,
  isLast,
  equal,
  children,
}: {
  bar: Bar;
  fill?: boolean;
  gap: number;
  isLast: boolean;
  equal: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      data-bar-group
      data-bar-start={bar.startIndex}
      /*
       * `shrink-0` 是必须的，否则窄屏上音符会被吃掉。
       *
       * 2026-11-29 实测：390px 手机上「疏朗 + 小节约」时，每行第 4 个音
       * **被切掉一半**（右边缘 399px，视口 390px）。原因是小节组是 flex 项、
       * 默认 `flex-shrink: 1`，比容器宽时浏览器优先压缩它；而组内的音符列
       * 宽度固定，压缩不了，于是内容直接溢出被裁。
       *
       * 容器上其实早就写了 `overflowX: auto`，注释也说「比容器还宽时
       * 让它自己横向滚动」——但**没有 shrink-0 就永远等不到那一刻**：
       * 组被压缩了，滚动条不会出现，只有音符静默消失。
       *
       * 加上之后：窄屏上小节组保持原宽、容器横向滚动，第 4 个音看得见。
       */
      className="flex shrink-0 items-stretch"
      style={{
        gap,
        width: fill ? "100%" : undefined,
        // 等宽小节：音符在一个固定宽度的盒子里均匀铺开，右边缘才对得齐
        justifyContent: equal ? "space-around" : "flex-start",
        // 整节不被拆到两行；打印同理（见 globals.css 的 @media print）
        breakInside: "avoid",
      }}
    >
      {children}
      {!isLast && <BarLine />}
    </div>
  );
}

/**
 * 谱面外壳 —— 负责「小节换行 / 等宽小节」在窄屏上的横向滚动，以及可发现性提示。
 *
 * # 为什么单独拆成组件（2026-11-29）
 *
 * 原先它是 `ScoreView` 里的一个 `shell()` 辅助函数，返回 JSX。
 * 但要判断「当前是否溢出、是否已滚到最右」，需要 state + ref + 滚动监听——
 * 辅助函数里不能用 hook。拆成组件后它才有自己的生命周期。
 *
 * # 为什么需要提示
 *
 * 实测（390px 手机）：`barline` 与 `equal` 两种布局、全部三种疏密**都会溢出**
 * （14~96px）。而移动端滚动条默认不显示，用户看到的是「一行只有 3 个音」,
 * **不知道右边还有第 4 个**。
 *
 * 这不是 bug（数据在，能滚过去），但是**可发现性缺陷**：
 * 一个需要滚动才能看全的区域，必须让人看出「这里可以滚」。
 *
 * 提示形态的取舍：
 *   - 右侧渐变遮罩 + 小箭头：不占布局、不挡音符、滚动后自动消失
 *   - 文字提示（「左右滑动查看更多」）：占一整行高度，且每屏都在喊
 * 选前者。
 */
function ScoreShell({
  layout,
  barWidth,
  gap,
  pad,
  children,
}: {
  layout: ScoreLayout;
  barWidth: number;
  gap: number;
  pad: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** 内容是否比可视区宽（需要横向滚动）。 */
  const [overflowing, setOverflowing] = useState(false);
  /** 是否还停在最左侧（再也没往右滑过）。 */
  const [atLeft, setAtLeft] = useState(true);
  /** 是否已经滑到最右。 */
  const [atRight, setAtRight] = useState(false);

  /**
   * 重新测量溢出与两端位置。
   *
   * 依赖 `children` 而不是 `layout`：换排版、改疏密、加删音符都会改变内容宽度，
   * 而这些变化都体现在 `children` 的引用上。`ResizeObserver` 再兜一层窗口变化。
   */
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      const over = el.scrollWidth > el.clientWidth + 1;
      setOverflowing(over);

      /*
       * ⚠️ 未布局时（两种宽度都是 0，jsdom 与首帧都会这样）
       * `0 + 0 >= 0 - 2` 会判成「已到最右」，于是右提示永远不出现。
       *
       * 这是**变异验证逼出来的**：把 `showRightHint = overflowing && !atRight`
       * 改成 `= !atRight`（去掉溢出判断）后，测试仍然全绿——因为初始态
       * `atRight` 恰好是 true，两条错误互相抵消。
       *
       * 现在：没有可滚动空间时，两端都算「已到头」是没意义的，
       * 统一按「不在两端」处理（配合 `overflowing` 为假，提示依然不显示）。
       */
      const hasScrollSpace = el.scrollWidth > el.clientWidth + 1;
      if (!hasScrollSpace) {
        setAtLeft(false);
        setAtRight(false);
        return;
      }
      setAtLeft(el.scrollLeft <= 2);
      setAtRight(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
    };

    measure();
    el.addEventListener("scroll", measure, { passive: true });

    // 窗口宽度变化 / 字体加载完成都会改变 scrollWidth
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [children]);

  const showRightHint = overflowing && !atRight;
  const showLeftHint = overflowing && !atLeft;

  return (
    <div className="relative">
      <div
        ref={ref}
        data-score-layout={layout}
        data-overflowing={overflowing ? "1" : "0"}
        /*
         * 留白只够放下潜台词，不再固定 20（=80px 的视觉空档）。
         * 谱面高度应由内容决定：一首 8 个音的短片显示成一大片空白，
         * 用户会以为谱没加载出来。空态另由 page.tsx 的提示卡负责。
         */
        className="rounded bg-[var(--paper)]"
        style={{
          fontFamily: SERIF_FONT,
          padding: pad,
          ...(layout === "equal" && barWidth > 0
            ? {
                /*
                 * 等宽小节用 grid 而不用 flex + space-between：
                 * space-between 会把一行剩下的空间全塞进「唯一的那个间隙」，
                 * 一行两节时中间出现一个大洞。grid 的 auto-fill 让列数由可用宽度决定、
                 * 每列等宽，剩余空间均摊进每一列——小节既等宽、右边缘齐、又不留洞。
                 */
                display: "grid",
                gridTemplateColumns: `repeat(auto-fill, minmax(${barWidth}px, 1fr))`,
                columnGap: gap,
                rowGap: 16,
                overflowX: "auto",
              }
            : {
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-start",
                gap,
                justifyContent: "flex-start",
                // 小节成组后是「不可拆」的原子块，比容器还宽时无法像音符那样折行。
                // 让它自己横向滚动，而不是把整页撑出横向滚动条（手机上尤其明显）。
                overflowX: layout === "barline" ? "auto" : undefined,
              }),
        }}
      >
        {children}
      </div>

      {/*
       * 渐变遮罩：只在对应方向还有内容时出现。
       * `no-print` —— 打印稿上不能有这种只对屏幕有意义的提示。
       * `pointer-events-none` —— 不能挡住音符的点击与拖动。
       */}
      {showRightHint && (
        <div
          aria-hidden
          data-testid="scroll-hint-right"
          className="no-print pointer-events-none absolute inset-y-0 right-0 flex w-7 items-center justify-center bg-gradient-to-l from-[var(--paper)] via-[var(--paper)]/85 to-transparent"
        >
          {/*
           * 箭头放在半透明圆底上，而不是裸字符。
           *
           * 实拍（390px，barline 布局）：裸 `›` 在渐变里几乎看不见，
           * 而它要传达的是「右边还有内容」——看不见就等于没有。
           * 加圆底后它是一个明确的「可点/可滑」指示符，与谱面文字区分开。
           *
           * 位置**垂直居中**，不是贴顶。
           *
           * 试过贴顶（`items-start pt-3`）：实拍发现箭头正好压在右上角那个音符的
           * 序号「4」上，把内容挡住了。一个提示如果遮挡内容，它就在帮倒忙。
           * 居中虽然落在两行之间的空白带里、读起来像「第 4 个音旁的按钮」，
           * 但**不挡任何字**——宁可位置不完美，也不能遮内容。
           */}
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-800/12 text-[14px] leading-none text-amber-800/70">
            ›
          </span>
        </div>
      )}
      {showLeftHint && (
        <div
          aria-hidden
          data-testid="scroll-hint-left"
          className="no-print pointer-events-none absolute inset-y-0 left-0 flex w-7 items-center justify-center bg-gradient-to-r from-[var(--paper)] via-[var(--paper)]/85 to-transparent"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-800/12 text-[14px] leading-none text-amber-800/70">
            ‹
          </span>
        </div>
      )}
    </div>
  );
}

/** 段头上的文字：有段名就写段名，没写就用「段」占位。 */
function sectionLabel(note: NoteColumn): string | null {
  if (!note.section) return null;
  return note.section.title?.trim() || "段";
}

/**
 * 段头 —— 一段开始的地方。
 *
 * 屏幕上只写段名、不写段号「一、二、三」：编号的算法在核心
 * （`score_text.rs::chinese_ordinal`），屏幕上再抄一份，同一张表就有两个副本。
 *
 * 纸上是另一回事：印出来的谱是**给别人照着弹**的，「第二段」得能一眼点到。
 * 所以打印时把核心算好的段号印上（`printed`），屏幕文案同时隐藏。
 * 段号仍然只有一份——它从核心来，不在这里算。
 */
function SectionHeading({
  label,
  printed,
  grid,
}: {
  label: string;
  printed?: string;
  grid?: boolean;
}) {
  return (
    <div
      data-section-heading
      style={
        grid ? { gridColumn: "1 / -1" } : { flex: "0 0 100%", width: "100%" }
      }
      className="flex items-center gap-2 pb-0.5 pt-1"
    >
      <span className="h-px flex-1 bg-amber-700/20" />
      <span className="whitespace-nowrap text-[11px] tracking-[0.18em] text-amber-800/70">
        {printed && (
          <span data-section-heading-print className="hidden print:inline">
            {printed}
          </span>
        )}
        <span className={printed ? "print:hidden" : undefined}>{label}</span>
      </span>
      <span className="h-px flex-1 bg-amber-700/20" />
    </div>
  );
}

/** 小节线 —— 竖直分隔符。 */
function BarLine() {
  return (
    <div
      data-testid="bar-line"
      className="flex flex-col items-center justify-center self-stretch"
      style={{ width: BAR_LINE_WIDTH }}
    >
      <div className="w-px h-full bg-amber-700/30" />
    </div>
  );
}

// ──────────────────────────────────────────────
// 单个复合音符列
// ──────────────────────────────────────────────

function NoteColumnView({
  note,
  index,
  compact,
  onRemove,
  onEdit,
  onSeekLyric,
  onChangeDuration,
  lianmei,
  tieGap,
  isEditing,
  isPlaying,
  showIndex = true,
}: {
  note: NoteColumn;
  index: number;
  compact?: boolean;
  onRemove?: (id: string) => void;
  onEdit?: (index: number) => void;
  onSeekLyric?: (index: number) => void;
  onChangeDuration?: (index: number, value: DurationValue) => void;
  /** 联袂角色（不在任何联袂里为 null）；`isLast` 决定连音线画到哪儿收尾 */
  lianmei?: { kind: LianmeiKind; isHead: boolean; isLast: boolean } | null;
  /** 列间距，连音线要跨过这段空隙才能连上 */
  tieGap?: number;
  isEditing?: boolean;
  isPlaying?: boolean;
  /** 是否画列首那个 8px 序号（阅读态不画，见 ScoreView 的 showNoteIndex）。 */
  showIndex?: boolean;
}) {
  const { jianzi } = note;

  // 双谱联动高亮：悬停简谱↔减字互相反向强调，让"音高"与"指法"的对应一眼可见。
  const [linkHover, setLinkHover] = useState<"jianpu" | "jianzi" | null>(null);

  // 拖动改时值：位移超过阈值才算拖，否则仍是点击（进编辑模式）。
  // 两者共用同一个手势起点，必须靠这个阈值分开，否则"点一下"会被判成拖动。
  const [dragPreview, setDragPreview] = useState<DurationValue | null>(null);
  const dragRef = useRef<{
    startX: number;
    start: DurationValue;
    active: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const draggable = Boolean(onChangeDuration) && !isPlaying;

  // 播放时把当前音符列滚动进视野，长曲不跟丢（仅在浏览器支持 scrollIntoView 时）
  const columnRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isPlaying && typeof columnRef.current?.scrollIntoView === "function") {
      columnRef.current.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [isPlaying]);

  function endDrag() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.active && dragPreview) {
      // 拖完紧接着会来一次 click，别让它再进编辑模式
      suppressClickRef.current = true;
      const unchanged =
        dragPreview.duration === note.duration &&
        dragPreview.dotted === note.jianpuDot;
      if (!unchanged) onChangeDuration?.(index, dragPreview);
    }
    setDragPreview(null);
  }

  return (
    <div
      ref={columnRef}
      data-note-column
      data-note-index={index}
      data-dragging={dragPreview ? true : undefined}
      data-lianmei={lianmei?.kind}
      data-lianmei-role={
        lianmei ? (lianmei.isHead ? "head" : "member") : undefined
      }
      data-playing={isPlaying || undefined}
      className={`group flex flex-col items-center select-none rounded pt-1 transition-all duration-150 ${
        draggable ? "cursor-ew-resize" : "cursor-pointer"
      } hover:bg-amber-50/50 ${
        isPlaying
          ? "ring-1 ring-emerald-600/50 bg-emerald-50 shadow-sm shadow-emerald-500/10"
          : isEditing
            ? "ring-1 ring-amber-500/40 bg-amber-50 shadow-sm shadow-amber-500/10"
            : dragPreview
              ? "ring-1 ring-rose-400/60 bg-rose-50"
              : ""
      }`}
      style={{
        width: NOTE_COLUMN_WIDTH,
        flex: "0 0 auto",
        position: "relative",
        // 横向拖拽归我们，纵向滚动仍交给页面——否则手机上拖时值会拖不动页面
        touchAction: draggable ? "pan-y" : undefined,
      }}
      onPointerDown={(e) => {
        if (!draggable) return;
        dragRef.current = {
          startX: e.clientX,
          start: { duration: note.duration, dotted: note.jianpuDot },
          active: false,
        };
        // 指针捕获：手指滑出音符范围后仍能收到 move/up，否则拖一半就断
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag) return;
        const dx = e.clientX - drag.startX;
        if (!drag.active && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        drag.active = true;
        setDragPreview(dragDuration(drag.start, dx));
      }}
      onPointerUp={endDrag}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragPreview(null);
      }}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        onEdit?.(index);
      }}
    >
      {/* 拖动时浮出目标时值：没有这个反馈，用户不知道拖到哪一档了 */}
      {dragPreview && (
        <span
          data-drag-preview
          className="absolute -top-2 -right-1 z-10 px-1 py-px rounded bg-rose-600 text-white text-[9px] leading-tight tracking-wider shadow"
        >
          {durationLabel(dragPreview)}
        </span>
      )}

      {/* 联袂指法名：挂在列首右上角。放在正常流里会让整列比同排其它列高出一截。 */}
      {lianmei?.isHead && (
        <span
          data-lianmei-label
          className="absolute top-[1px] right-0 px-0.5 rounded bg-rose-100 text-rose-700/90 text-[8px] leading-none"
        >
          {lianmei.kind}
        </span>
      )}

      {/* 序号：屏幕上的定位刻度（「第 4 个音」），照着弹的纸上不需要它。 */}
      {showIndex && (
        <span className="mb-0.5 text-[8px] leading-none text-stone-400/25 print:hidden">
          {index + 1}
        </span>
      )}

      {/*
       * 联袂连音线挂在这一块的下沿（简谱 + 减字 + 节奏），而不是整列的下沿：
       * 整列下面还有歌词与删除按钮（触控区 44px），挂到列底会离音符很远，
       * 看起来像页脚多了一根红线，而不是"这两个音连在一起"。
       * 两端各向列间距里多伸半格，相邻两列伸出的部分拼成一条连续的线。
       */}
      <div className="relative flex w-full flex-col items-center">
        {lianmei && (
          <span
            aria-hidden
            data-lianmei-tie
            className="absolute bg-rose-500/50"
            style={{
              bottom: -3,
              height: 1.5,
              left: lianmei.isHead ? 10 : -(tieGap ?? 12) / 2,
              right: lianmei.isLast ? 10 : -(tieGap ?? 12) / 2,
            }}
          />
        )}

        {/*
         * ── 简谱区域（音高 + 节奏单元）──
         *
         * 数字、八度点、附点、增时线、减时线同属简谱单元：减时线必须紧贴数字下方，
         * 而不是挂在 52px 高的减字块下面（对照《雪落下的声音》双谱：上简谱、下减字）。
         */}
        <div
          data-jianpu-unit=""
          data-duration={note.duration}
          onMouseEnter={() => setLinkHover("jianpu")}
          onMouseLeave={() => setLinkHover(null)}
          className={`flex flex-col items-center rounded transition-shadow ${
            linkHover === "jianzi"
              ? "ring-1 ring-amber-400/60 bg-amber-50/40"
              : ""
          }`}
        >
          <JianpuView note={note} />
          <RhythmView duration={note.duration} />
        </div>

        {/* ── 减字区域（手指动作指令层；休止符 `0` 下方留空、不摆减字） ── */}
        <div
          data-jianzi-region=""
          onMouseEnter={() => setLinkHover("jianzi")}
          onMouseLeave={() => setLinkHover(null)}
          /*
           * `flex justify-center` 不只是居中：减字块是 inline-flex，放在 block 容器里
           * 会按基线排，底部留下 6px 的 descent 空白（实测宿主 58px 装 52px 的块）。
           * 这 6px 全部堆在减字与下方节奏线之间，一行谱看下来字下面像空了一块。
           * 改成 flex 容器后宿主高就等于块高，两条渲染路径一起收紧。
           */
          className={`flex justify-center rounded transition-shadow ${
            linkHover === "jianpu"
              ? "ring-1 ring-amber-400/60 bg-amber-50/40"
              : ""
          }`}
        >
          {/*
           * 减字字号 24 → 34 → 40（2026-11-18 首次放大；2026-12-02 重定比例）。
           *
           * 34px 时列宽还是 72px，字只占 47%：远看是一排符号漂在白框里，
           * 字与字之间空了 1.47em；3 倍屏放大看，「大七勾三」的部件也偏小。
           * 现在字号 40px、列宽 52px，字占列宽 77%，净空 0.3em——先像一行字，
           * 再谈读谱。列宽与字号必须同改，别只放大字号把列撑开。
           */}
          {note.jianpuNumber !== "0" && (
            <JianziBlock
              state={jianzi}
              fontSize={`${SCORE_JIANZI_FONT_PX}px`}
              compact={compact}
            />
          )}
        </div>

        {/* ── 谱面结构记号（少息/大息/再作/从头再作/入拍）：减字下方小注释 ── */}
        {jianzi.structureMark && (
          <div className="mt-0.5 flex justify-center" data-structure-mark-host>
            <StructureMarkBadge mark={jianzi.structureMark} />
          </div>
        )}
      </div>

      {/* ── 歌词区域（按字对齐到音符下方；播放时高亮当前字） ── */}
      <div className="mt-0.5 min-h-[14px] flex items-center justify-center px-0.5">
        {note.lyric && (
          <span
            onClick={(e) => {
              e.stopPropagation();
              onSeekLyric?.(index);
            }}
            title="点击从此音开始播放"
            className={`text-[11px] leading-none font-medium cursor-pointer hover:text-rose-900 transition-colors ${
              isPlaying ? "text-rose-700" : "text-rose-700/70"
            }`}
          >
            {note.lyric}
          </span>
        )}
      </div>

      {/*
       * stopPropagation 防止点击删除时触发外层 div 的 onClick（即进入编辑模式）。
       * 删除和编辑是互斥操作，用户期望点 × 只删除不编辑。
       */}
      {onRemove && isEditing && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove(note.id);
          }}
          aria-label="删除此音"
          className="mt-1 min-w-[44px] min-h-[44px] -my-2 flex items-center justify-center rounded-full
                     text-stone-400/30 hover:text-amber-600/70 hover:bg-amber-50
                     transition-all duration-200
                     opacity-0 group-hover:opacity-100
                     [@media(hover:none)]:opacity-100
                     text-xs leading-none"
          title="删除此音"
        >
          ×
        </button>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────
// 简谱数字渲染
// ──────────────────────────────────────────────

/**
 * 八度标记 → 圆点组：`·` / `··` 是数字上方 1 / 2 个点，`,` / `,,` 是下方 1 / 2 个点。
 *
 * 不再把 `·`、`,` 当文本字符画：字符的点径与基线随字体漂移，`,` 还带一个向下的
 * 尾巴（竖向拖影下直接和圆点粘成一条）。改成显式圆点后几何由
 * `OCTAVE_DOT_STYLE` 固定，与 `lib/score-legibility.ts` 的实验参数同源。
 */
function octaveDotSpec(
  octave: JianpuOctave,
): { side: "high" | "low"; count: 1 | 2 } | null {
  if (octave === "·") return { side: "high", count: 1 };
  if (octave === "··") return { side: "high", count: 2 };
  if (octave === ",") return { side: "low", count: 1 };
  if (octave === ",,") return { side: "low", count: 2 };
  return null;
}

function JianpuView({ note }: { note: NoteColumn }) {
  const { jianpuNumber, jianpuOctave, jianpuDot, duration } = note;
  if (!jianpuNumber) {
    return <div className="h-8 w-full" />;
  }
  // 休止符 `0` 不唱音高，不画八度点；附点与减时/增时线照画（`0_`/`0.` 是合法简谱）。
  const octaveDots =
    jianpuNumber === "0" ? null : octaveDotSpec(jianpuOctave);
  const dashCount = getExtensionDashCount(duration);
  const dotSize = {
    width: OCTAVE_DOT_STYLE.sizePx,
    height: OCTAVE_DOT_STYLE.sizePx,
  };

  return (
    // w-full：让绝对定位的八度点与增时线都以「列中心」（也是减字中心）为基准
    <div
      data-jianpu-digit=""
      className="relative h-8 w-full flex items-center justify-center"
    >
      {/*
       * 高 8（32px）给上下各留 8px：16px 数字居中后，上/下各余 8px 才装得下
       * 直径 4px、净距 2px 的圆点（旧 h-6 只剩 4px，点只能压到数字上沿，
       * 竖向拖影一糊就粘成一体）。双点横排而不是竖排：竖向散光会把竖排双点
       * 拉成一根竖条、退化成单点（见 score-legibility 的实测）。
       */}
      {octaveDots && (
        <span
          data-octave-dots={octaveDots.side}
          data-dot-count={octaveDots.count}
          className="absolute left-1/2 -translate-x-1/2 flex items-center"
          style={{
            [octaveDots.side === "high" ? "top" : "bottom"]:
              OCTAVE_DOT_STYLE.gapPx,
            gap: OCTAVE_DOT_STYLE.doubleGapPx,
          }}
        >
          {Array.from({ length: octaveDots.count }).map((_, i) => (
            <span
              key={i}
              data-octave-dot=""
              className="rounded-full bg-stone-800"
              style={dotSize}
            />
          ))}
        </span>
      )}
      <span className="flex items-center text-base font-bold leading-none text-stone-800">
        {jianpuNumber}
        {jianpuDot && (
          <span
            data-augmentation-dot=""
            className="ml-0.5 inline-block rounded-full bg-stone-800"
            style={dotSize}
          />
        )}
      </span>
      {dashCount > 0 && (
        /*
         * 增时线（`5 –` / `5 – – –`）：写在数字右侧同一高度，每条加一拍。
         * 从 `50% + 12px` 起排，避开附点圆点右沿，也不随附点有无左右漂移。
         */
        <span
          data-extension-dashes={dashCount}
          className="absolute top-1/2 -translate-y-1/2 flex items-center"
          style={{
            left: "calc(50% + 12px)",
            gap: EXTENSION_DASH_STYLE.gapPx,
          }}
        >
          {Array.from({ length: dashCount }).map((_, i) => (
            <span
              key={i}
              data-extension-dash=""
              className="bg-stone-700 rounded-full"
              style={{
                width: EXTENSION_DASH_STYLE.widthPx,
                height: RHYTHM_BEAM_STYLE.thicknessPx,
              }}
            />
          ))}
        </span>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────
// 减时线带（简谱数字正下方的横线）
// ──────────────────────────────────────────────

/**
 * 减时线带 —— 紧贴简谱数字框下方（在 `data-jianpu-unit` 内），不再挂在减字块下面。
 *
 * 为什么挪位置：简谱里减时线是「数字的下划线」，属于音高节奏层；减字是手指动作层。
 * 旧版把它排在减字块之后，线离它修饰的数字隔了一整个减字高度，还靠 6px 小字
 * （`八分`/`十六分`/`二分`/`全`）说明时值——6px 远低于 10px 可读性底线。
 * 现在固定带高 `RHYTHM_BEAM_BAND_PX`（12px）：0/1/2 条减时占同一高度，
 * 下方减字上沿严格对齐成一行（与《雪落下的声音》双谱的行结构一致）。
 */
function RhythmView({ duration }: { duration: Duration }) {
  const count = getRhythmLineCount(duration);

  return (
    <div
      data-rhythm-band={count}
      className="flex items-start justify-center"
      style={{
        height: RHYTHM_BEAM_BAND_PX,
        paddingTop: RHYTHM_BEAM_TOP_GAP_PX,
      }}
    >
      {count > 0 && (
        /*
         * 几何走 `RHYTHM_BEAM_STYLE`（粗细 2px、净间距 3px），与辨识度实验同源。
         * 旧版 `h-[1.5px]` + `gap-[0.5px]`：1x 屏上 0.5px 缝隙经抗锯齿后覆盖度
         * 仍高于可见阈值，2 条线与 3 条线在竖向散光拖影下全部融成 1 条
         * （实测辨识率 0.50，新参数 1.00）。条数本身按标准简谱 0/1/2 画。
         */
        <div
          data-rhythm-beams={count}
          className="flex flex-col"
          style={{ gap: RHYTHM_BEAM_STYLE.gapPx }}
        >
          {Array.from({ length: count }).map((_, i) => (
            <div
              key={i}
              data-rhythm-line=""
              className="bg-stone-700 rounded-full"
              style={{
                width: RHYTHM_BEAM_STYLE.widthPx,
                height: RHYTHM_BEAM_STYLE.thicknessPx,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
