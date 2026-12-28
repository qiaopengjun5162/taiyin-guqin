import { useEffect, useRef } from "react";
import type { ExampleScore } from "@/lib/example-scores";
import { useT } from "@/lib/i18n/use-t";

interface SaveLoadToolbarProps {
  title: string;
  onTitleChange: (title: string) => void;
  onTitleBlur?: () => void;
  onSave: () => void;
  onLoad: () => void;
  /** 复制当前谱的分享直达链接 */
  onShare?: () => void;
  /** 当前谱已发布到社区（仅用于存储去向说明；复制链接常驻，空谱禁用） */
  canShare?: boolean;
  onExportPng?: () => void;
  onExportSvg?: () => void;
  onExportText?: () => void;
  onExportStructured?: () => void;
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
   * 当前这首谱**只在本机**（`local-…`），还没进社区。
   *
   * 不能只看 `storageMode`：配了后端但刚才连不上时它会降级存本机，而
   * `storageMode` 仍是 `"server"`——按钮写着「发布到社区」、下面写着
   * 「已发布（公开）」，实际社区里根本没这首（2026-12-04 复查）。
   * 「谱存在哪儿」由这首谱自己说了算，`storageMode` 只说明「本页配了后端」。
   */
  localOnly?: boolean;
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
  onExportStructured,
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
  localOnly = false,
  enginePending = false,
}: SaveLoadToolbarProps) {
  const exportRef = useRef<HTMLDetailsElement>(null);
  const t = useT();
  // 对用户说话的口径：本机谱一律按「存本机」说，哪怕后端配着。
  const target = localOnly ? "browser" : storageMode;

  // 导出下拉：点外部关闭（details 不会自己关）
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      const el = exportRef.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  /*
   * 注意：下面所有 `aria` 字段保持**中文原文**，不接词条。
   * 它们不是给用户看的标签，而是外部脚本与闸门（smoke-browser、e2e）
   * 定位按钮的把手；跟着语言变会让英文模式下的自动化全部找不到元素。
   * 代价是英文用户的读屏仍会念中文名——已记在待办里，
   * 要改得连同闸门一起改，不能先改这里。
   */
  const exportItems: {
    label: string;
    aria: string;
    hint: string;
    onClick?: () => void;
    hidden: boolean;
  }[] = [
    {
      label: "PNG",
      aria: "导出图片（PNG）",
      hint: t("toolbar.exportPng"),
      onClick: onExportPng,
      hidden: !onExportPng,
    },
    {
      label: "SVG",
      aria: "导出矢量图（SVG）",
      hint: t("toolbar.exportSvg"),
      onClick: onExportSvg,
      hidden: !onExportSvg,
    },
    {
      label: "PDF",
      aria: "导出 PDF",
      hint: t("toolbar.exportPdf"),
      onClick: onExportPdf,
      hidden: !onExportPdf,
    },
    {
      label: t("toolbar.exportText"),
      aria: "导出文本",
      hint: t("toolbar.exportTextHint"),
      onClick: onExportText,
      hidden: !onExportText,
    },
    {
      label: t("toolbar.exportStructured"),
      aria: "导出结构化曲谱",
      hint: t("toolbar.exportStructuredHint"),
      onClick: onExportStructured,
      hidden: !onExportStructured,
    },
    {
      label: "MIDI",
      aria: "导出 MIDI",
      hint: t("toolbar.exportMidi"),
      onClick: onExportMidi,
      hidden: !onExportMidi,
    },
    {
      label: t("toolbar.exportWav"),
      aria: "导出音频",
      hint: t("toolbar.exportWavHint"),
      onClick: onExportWav,
      hidden: !onExportWav,
    },
  ];
  const visibleExports = exportItems.filter((it) => !it.hidden);

  return (
    <div className="no-print w-full">
      {/* ── 常驻行：改标题、存取 ── */}
      <div className="flex flex-wrap items-center gap-2">
        {/*
         * 撤销 / 重做只在**有历史可走**时出现（2026-12-03）。
         *
         * 刚打开页面时这两颗是灰的：一支按钮画在那里却按不动，等于告诉用户
         * 「你还没资格用」——它只占位与抢注意力。首屏本来就没几步路，
         * 不能交给两颗死按钮。
         *
         * 判据用 `canUndo || canRedo` 而不是 `hasNotes`：把新加的音全部撤掉
         * 之后谱是空的、但**重做可用**，那时按钮必须还在，否则用户回不去了。
         */}
        {(canUndo || canRedo) && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="撤销"
              title={
                canUndo ? t("toolbar.undoTitle") : t("toolbar.undoDisabled")
              }
              className="min-h-[40px] rounded-lg border border-stone-300 px-3 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← {t("toolbar.undo")}
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="重做"
              title={
                canRedo ? t("toolbar.redoTitle") : t("toolbar.redoDisabled")
              }
              className="min-h-[40px] rounded-lg border border-stone-300 px-3 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("toolbar.redo")} →
            </button>
          </div>
        )}
        <div className="relative min-w-[160px] flex-1">
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={onTitleBlur}
            aria-label="曲谱名称"
            className="w-full rounded-lg border border-stone-300/80 bg-transparent px-3 py-2 text-[15px] tracking-wider text-stone-900 outline-none transition-colors placeholder:text-stone-400 focus:border-amber-700/60"
            placeholder={t("toolbar.titlePlaceholder")}
          />
        </div>

        {isDirty && hasNotes && (
          <span
            aria-label={t("toolbar.dirtyAria")}
            title={t("toolbar.dirtyTitle")}
            className="whitespace-nowrap text-[13px] tracking-wider text-[#b4402a]"
          >
            {t("toolbar.dirty")}
          </span>
        )}

        {hasNotes && (
          <button
            onClick={onSave}
            disabled={saveStatus === "saving"}
            aria-label={target === "server" ? "发布到社区" : "保存"}
            title={
              !hasNotes
                ? t("toolbar.saveTitleEmpty")
                : target === "server"
                  ? t("toolbar.saveTitleServer")
                  : t("toolbar.saveTitleBrowser")
            }
            className="min-h-[40px] rounded-lg bg-amber-800 px-4 text-[14px] tracking-wider text-amber-50 transition-colors hover:bg-amber-900 disabled:opacity-40"
          >
            {saveStatus === "saving"
              ? t("toolbar.saving")
              : saveStatus === "saved"
                ? t("toolbar.saved")
                : saveStatus === "error"
                  ? t("toolbar.saveFailed")
                  : target === "server"
                    ? t("toolbar.publish")
                    : t("toolbar.save")}
          </button>
        )}

        <button
          onClick={onLoad}
          aria-label="加载曲谱"
          className="min-h-[40px] rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900"
        >
          {t("toolbar.load")}
        </button>

        {onShare && (
          <button
            onClick={onShare}
            disabled={!hasNotes && !canShare}
            aria-label="复制分享链接"
            title={
              hasNotes || canShare ? t("toolbar.shareTitle") : "先打一个音，才能复制链接发给琴友"
            }
            className="min-h-[40px] rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors hover:border-stone-500 hover:text-stone-900 disabled:cursor-not-allowed disabled:border-dashed disabled:opacity-55 disabled:hover:border-stone-300 disabled:hover:text-stone-600"
          >
            {t("toolbar.share")}
            {!hasNotes && !canShare && (
              <span className="ml-1 text-[12px]">（先打一个音）</span>
            )}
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
            <option value="">{t("toolbar.examples")}</option>
            {examples.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        )}

        {visibleExports.length > 0 && (
          <details ref={exportRef} className="relative">
            <summary
              aria-label="导出曲谱"
              aria-disabled={!hasNotes || undefined}
              title={hasNotes ? undefined : "先打一个音，才能导出曲谱"}
              onClick={(e) => {
                // 空谱时不打开全是禁用项的菜单：假可点比禁用更误导
                if (!hasNotes) e.preventDefault();
              }}
              className={`flex min-h-[40px] list-none items-center rounded-lg border border-stone-300 px-3.5 text-[14px] tracking-wider text-stone-600 transition-colors ${
                hasNotes
                  ? "cursor-pointer hover:border-stone-500 hover:text-stone-900"
                  : "cursor-not-allowed border-dashed opacity-55"
              }`}
            >
              {t("toolbar.export")}
              {!hasNotes && <span className="ml-1 text-[12px]">（先打一个音）</span>}
            </summary>
            <div className="absolute right-0 bottom-full z-30 mb-1.5 w-60 overflow-hidden rounded-lg border border-amber-700/25 bg-[#1b1a18] p-1 shadow-2xl shadow-black/60">
              {visibleExports.map((it) => {
                const busy =
                  isExporting || (it.aria === "导出音频" && isExportingAudio);
                const blocked = busy || enginePending || !hasNotes;
                return (
                  <button
                    key={it.aria}
                    onClick={() => {
                      if (exportRef.current) exportRef.current.open = false;
                      it.onClick?.();
                    }}
                    disabled={blocked}
                    aria-label={it.aria}
                    title={enginePending ? t("toolbar.enginePending") : it.hint}
                    className="flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <span className="text-[14px] tracking-wider text-amber-200/85">
                      {it.label}
                    </span>
                    <span className="text-[13px] text-stone-500">
                      {it.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </details>
        )}
      </div>
      {/*
       * 存储去向单独一行，**只在有谱时**出现（2026-12-03）。
       *
       * 原先它随工具栏常驻：一张空谱上先把「存即公开 · 保存即发布到社区共享池」
       * 读一遍，而此刻根本没有可存的东西。对一个刚打开页面的人，这是整屏
       * 最后一句，也是唯一一句带「公开」二字的话——第一印象就变成了免责声明。
       *
       * 可它确实是必须说的：点保存到底会发生什么，不能不说。所以留到
       * 「说过才成立」的那一刻：有谱了，保存才存在，这句话才出现在保存键旁边。
       */}
      {hasNotes && (
        <p className="mt-2 text-[13px] leading-relaxed tracking-wider text-stone-500">
          {target === "server" ? (
            canShare ? (
              <>
                <span className="text-[#b4402a]">
                  {t("toolbar.storage.published")}
                </span>
                {t("toolbar.storage.publishedTail")}
              </>
            ) : (
              <>
                <span>{t("toolbar.storage.server")}</span>
                {t("toolbar.storage.serverTail")}
              </>
            )
          ) : (
            <>
              <span>{t("toolbar.storage.browser")}</span>
              {t("toolbar.storage.browserTail")}
            </>
          )}
        </p>
      )}{" "}
    </div>
  );
}
