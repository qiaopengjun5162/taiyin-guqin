import { useEffect, useRef } from "react";
import type { ExampleScore } from "@/lib/example-scores";

interface SaveLoadToolbarProps {
  title: string;
  onTitleChange: (title: string) => void;
  onTitleBlur?: () => void;
  onSave: () => void;
  onLoad: () => void;
  /** 复制当前谱的分享直达链接 */
  onShare?: () => void;
  /** 当前谱已发布到社区（有服务器 id）时才可分享 */
  canShare?: boolean;
  onExportPng?: () => void;
  onExportSvg?: () => void;
  onExportText?: () => void;
  onExportWav?: () => void;
  onExportMidi?: () => void;
  onExportPdf?: () => void;
  isExportingAudio?: boolean;
  examples?: ExampleScore[];
  onLoadExample?: (id: string) => void;
  hasNotes: boolean;
  /** 谱上有未保存的修改时，在标题旁亮一个提示（曲谱只存内存，丢了就没了） */
  isDirty?: boolean;
  saveStatus: "idle" | "saving" | "saved" | "error";
  isExporting?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  /** server=存后端；browser=静态站点无后端，存本机浏览器 */
  storageMode?: "server" | "browser";
  /**
   * 核心引擎（WASM）还在加载。
   *
   * 导出里的 MIDI 由核心算字节，引擎没就绪时点下去只会失败。慢网络下这个
   * 窗口能有几秒（实测冷启动 + 代理时 4 秒才到），所以按钮先禁用、并说明
   * 原因——比「点了弹一句导出失败」清楚。其它几种导出（PNG/SVG/文本）不依赖
   * 引擎，但一个下拉里混着「有的能点有的不能」更让人迷惑，统一禁用。
   */
  enginePending?: boolean;
}

/**
 * 谱面工具栏：标题 + 存/取 + 导出。
 *
 * ## 为什么重做（2026-11-28）
 *
 * 旧版把所有东西铺成一行 flex-wrap：撤销、重做、标题、未保存标记、保存、
 * 「存即公开」徽标、加载、分享、示例下拉，再加六个导出按钮。1440px 下折成
 * 三行、390px 下折成五行，而且**整条工具栏浮在卡片外面的深墨底上**——
 * 看起来像散落的按钮，不像「这首谱」的操作区。
 *
 * 现在分两层：
 *   ① 常驻行：撤销 / 重做 / 标题 / 保存 / 加载 —— 打谱时每一秒都在用；
 *   ② 「导出」下拉：PNG / SVG / PDF / 文本 / MIDI / 音频 —— 打完才用一次，
 *      九个按钮并排只会让常用键被稀释。
 *
 * 「存即公开 / 存本机」降级成标题下方一行说明，不再占按钮位置：
 * 它是**状态说明**，不是可点操作，做成按钮只会让人去点。
 *
 * 导出的 aria-label 一律保留原样——外部脚本与测试按它定位。
 */
export function SaveLoadToolbar({
  title,
  onTitleChange,
  onTitleBlur,
  onSave,
  onLoad,
  onShare,
  canShare,
  onExportPng,
  onExportSvg,
  onExportText,
  onExportWav,
  onExportMidi,
  onExportPdf,
  isExportingAudio,
  examples,
  onLoadExample,
  hasNotes,
  isDirty,
  saveStatus,
  isExporting,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  storageMode = "server",
  enginePending = false,
}: SaveLoadToolbarProps) {
  const exportRef = useRef<HTMLDetailsElement>(null);

  // 导出下拉：点外部关闭（details 不会自己关）
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      const el = exportRef.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const exportItems: { label: string; aria: string; hint: string; onClick?: () => void; hidden: boolean }[] = [
    { label: "PNG", aria: "导出图片（PNG）", hint: "位图，适合发给别人看", onClick: onExportPng, hidden: !onExportPng },
    { label: "SVG", aria: "导出矢量图（SVG）", hint: "无损缩放，适合排版", onClick: onExportSvg, hidden: !onExportSvg },
    { label: "PDF", aria: "导出 PDF", hint: "走浏览器打印，「另存为 PDF」", onClick: onExportPdf, hidden: !onExportPdf },
    { label: "导出文本", aria: "导出文本", hint: "简谱 + 减字两行对照", onClick: onExportText, hidden: !onExportText },
    { label: "MIDI", aria: "导出 MIDI", hint: "可导入 MuseScore / DAW", onClick: onExportMidi, hidden: !onExportMidi },
    { label: "导出音频", aria: "导出音频", hint: "WAV，直接能听", onClick: onExportWav, hidden: !onExportWav },
  ];
  const visibleExports = exportItems.filter((it) => !it.hidden);

  return (
    <div className="no-print w-full">
      {/* ── 常驻行：改标题、存取 ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="撤销"
            title={canUndo ? "撤销 (Ctrl+Z / Cmd+Z)" : "先敲一个音或改动曲谱，才有可撤销的操作"}
            className="min-h-[40px] rounded-lg border border-stone-300 px-3 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← 撤销
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="重做"
            title={canRedo ? "重做 (Ctrl+Shift+Z / Cmd+Shift+Z)" : "撤销一次之后，才能重做"}
            className="min-h-[40px] rounded-lg border border-stone-300 px-3 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            重做 →
          </button>
        </div>

        <div className="relative min-w-[160px] flex-1">
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={onTitleBlur}
            aria-label="曲谱名称"
            className="w-full rounded-lg border border-stone-300/80 bg-transparent px-3 py-2 text-[15px] tracking-wider text-stone-900 outline-none transition-colors placeholder:text-stone-400 focus:border-amber-700/60"
            placeholder="曲谱名称"
          />
        </div>

        {isDirty && hasNotes && (
          <span
            aria-label="有未保存的修改"
            title="曲谱只存在这个页面里，刷新或关闭页面会丢失"
            className="whitespace-nowrap text-[13px] tracking-wider text-[#b4402a]"
          >
            ● 未保存
          </span>
        )}

        {hasNotes && (
        <button
          onClick={onSave}
          disabled={saveStatus === "saving"}
          aria-label={storageMode === "server" ? "发布到社区" : "保存"}
          title={
            !hasNotes
              ? "先敲一个音，或点「先听一首」载入示例曲，才能保存"
              : storageMode === "server"
                ? "保存即发布到社区共享池（公开）"
                : "保存到本机浏览器，换设备或清缓存会丢失"
          }
          className="min-h-[40px] rounded-lg bg-amber-800 px-4 text-[14px] tracking-wider text-amber-50 transition-colors hover:bg-amber-900 disabled:opacity-40"
        >
          {saveStatus === "saving"
            ? "保存中…"
            : saveStatus === "saved"
              ? "已保存"
              : saveStatus === "error"
                ? "保存失败"
                : storageMode === "server"
                  ? "发布到社区"
                  : "保存"}
        </button>
        )}

        <button
          onClick={onLoad}
          aria-label="加载曲谱"
          className="min-h-[40px] rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900"
        >
          加载
        </button>

        {canShare && onShare && (
          <button
            onClick={onShare}
            aria-label="复制分享链接"
            title="复制这首谱的直达链接：琴友打开即可看到同一首谱"
            className="min-h-[40px] rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900"
          >
            分享
          </button>
        )}

        {examples && examples.length > 0 && onLoadExample && (
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) {
                onLoadExample(e.target.value);
                e.target.value = "";
              }
            }}
            aria-label="加载示例"
            className="min-h-[40px] rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] tracking-wider text-stone-600 outline-none transition-colors hover:border-stone-500 hover:text-stone-900"
          >
            <option value="">示例</option>
            {examples.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        )}

        {hasNotes && visibleExports.length > 0 && (
          <details ref={exportRef} className="relative">
            <summary className="flex min-h-[40px] cursor-pointer list-none items-center rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900">
              导出
            </summary>
            <div className="absolute right-0 bottom-full z-30 mb-1.5 w-60 overflow-hidden rounded-lg border border-amber-700/25 bg-[#1b1a18] p-1 shadow-2xl shadow-black/60">
              {visibleExports.map((it) => {
                const busy = isExporting || (it.aria === "导出音频" && isExportingAudio);
                const blocked = busy || enginePending;
                return (
                  <button
                    key={it.aria}
                    onClick={() => {
                      if (exportRef.current) exportRef.current.open = false;
                      it.onClick?.();
                    }}
                    disabled={blocked}
                    aria-label={it.aria}
                    title={enginePending ? "核心引擎还在加载，几秒后再试" : it.hint}
                    className="flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-white/5 disabled:opacity-40"
                  >
                    <span className="text-[14px] tracking-wider text-amber-200/85">{it.label}</span>
                    <span className="text-[13px] text-stone-500">{it.hint}</span>
                  </button>
                );
              })}
            </div>
          </details>
        )}
      </div>

      {/*
       * 存储去向单独一行。
       *
       * 原先它缩在标题输入框下面，宽度受输入框约束，桌面被截成
       * 「存即公开 · 保存即发布到…」、手机直接看不见后半句——
       * 而这句话讲的正是「点保存会发生什么」，截断在那里等于没说。
       * 现在横跨整行，永远读得全。
       */}
      <p className="mt-2 text-[13px] leading-relaxed tracking-wider text-stone-500">
        {storageMode === "server" ? (
          canShare ? (
            <>
              <span className="text-[#b4402a]">已发布（公开）</span>
              {" · 任何人都看得到，再保存会直接改社区那一份"}
            </>
          ) : (
            <>
              <span>存即公开</span>
              {" · 保存即发布到社区共享池，之后任何人都看得到"}
            </>
          )
        ) : (
          <>
            <span>存本机</span>
            {" · 换设备或清缓存会丢失，可用「导出」里的文本备份"}
          </>
        )}
      </p>
    </div>
  );
}
