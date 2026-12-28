"use client";

/**
 * 「我的减字」工具栏。
 *
 * 放在预览下面：拼好一个字，顺手存起来；下次同一个字不用再走六步。
 * 导出/导入是一对——包里就是这些字的语义数据，换台电脑、发给琴友都能接着用。
 */

import { useRef, useState, useSyncExternalStore } from "react";
import { JianziBlock } from "./jianzi-block";
import { isComplete } from "@/lib/jianzi";
import {
  exportSaved,
  getSavedSnapshot,
  getServerSavedSnapshot,
  importSaved,
  removeSaved,
  saveJianzi,
  subscribeSaved,
  touchSaved,
  type SavedJianzi,
} from "@/lib/custom-jianzi";
import { downloadJianziImage, type JianziImageFormat } from "@/lib/jianzi-image";
import {
  resolveDropMode,
  type JianziDropTarget,
} from "@/lib/drag-drop-jianzi";
import type { JianziState } from "@/lib/types";

/** 拖拽启动阈值：小于它算点按（填入键盘），大于才算拖字去谱面。 */
const DRAG_THRESHOLD_PX = 8;

interface Notice {
  text: string;
  tone: "ok" | "warn";
}

export function SavedJianziBar({
  current,
  onPick,
  onDrop,
}: {
  current: JianziState;
  onPick: (state: JianziState) => void;
  /**
   * 把卡片拖到谱面音符上松手：左/右插入、中间替换（见 drag-drop-jianzi）。
   * 不传则卡片不可拖（例如独立页没有谱面），点按填入照常。
   */
  onDrop?: (state: JianziState, target: JianziDropTarget) => void;
}) {
  const saved = useSyncExternalStore(subscribeSaved, getSavedSnapshot, getServerSavedSnapshot);
  const [notice, setNotice] = useState<Notice | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // 每张卡片里「字块」那个节点：截图必须截它，不能连按钮和文字标签一起截进去。
  const glyphRefs = useRef<Record<string, HTMLSpanElement | null>>({});

  const canSave = isComplete(current);

  /*
   * 拖字到谱面（Pointer Events，鼠标/触摸同一套）。
   *
   * 为什么不用 HTML5 drag-and-drop：手机上根本不触发，琴友多在手机打谱。
   * 拖动中用 elementFromPoint 找脚下的音符列（data-note-index），
   * 落点模式由横向位置决定；幽灵字跟手走，目标列描边提示将落在哪。
   * 拖完紧接着的 click 必须吞掉，否则松手还会顺带把字填进键盘。
   */
  const dragRef = useRef<{
    item: SavedJianzi;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [ghost, setGhost] = useState<{
    item: SavedJianzi;
    x: number;
    y: number;
    target: JianziDropTarget | null;
  } | null>(null);

  function dropTargetAt(x: number, y: number): JianziDropTarget | null {
    const el = document.elementFromPoint?.(x, y);
    const column = el?.closest?.("[data-note-column]");
    if (!column) return null;
    const index = Number(column.getAttribute("data-note-index"));
    if (!Number.isInteger(index)) return null;
    return { index, mode: resolveDropMode(x, column.getBoundingClientRect()) };
  }

  function handlePointerDown(item: SavedJianzi, e: React.PointerEvent) {
    if (!onDrop) return;
    dragRef.current = { item, startX: e.clientX, startY: e.clientY, active: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    if (
      !drag.active &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD_PX
    ) {
      return;
    }
    drag.active = true;
    setGhost({
      item: drag.item,
      x: e.clientX,
      y: e.clientY,
      target: dropTargetAt(e.clientX, e.clientY),
    });
  }

  function endDrag(e: React.PointerEvent, commit: boolean) {
    const drag = dragRef.current;
    dragRef.current = null;
    setGhost(null);
    if (!drag?.active) return;
    suppressClickRef.current = true;
    if (!commit || !onDrop) return;
    const target = dropTargetAt(e.clientX, e.clientY);
    if (!target) return;
    touchSaved(drag.item.id);
    onDrop(drag.item.state, target);
    setNotice({
      text:
        target.mode === "replace"
          ? `已用「${drag.item.label}」替换第 ${target.index + 1} 音`
          : `已把「${drag.item.label}」插入第 ${target.index + 1} 音${target.mode === "insert-before" ? "前" : "后"}`,
      tone: "ok",
    });
  }

  function handleSave() {
    const result = saveJianzi(current);
    if (!result) {
      setNotice({ text: "这个减字还没填完，填完再存。", tone: "warn" });
      return;
    }
    setNotice({
      text: result.isNew
        ? `已存入「${result.item.label}」`
        : `「${result.item.label}」已在库中，使用次数 +1`,
      tone: "ok",
    });
  }

  function handlePick(item: SavedJianzi) {
    touchSaved(item.id);
    onPick(item.state);
    setNotice(null);
  }

  function handleExport() {
    const json = exportSaved();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `taiyin-jianzi-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice({ text: "已导出，换台机器导入即可接着用。", tone: "ok" });
  }

  async function handleImport(file: File) {
    const result = importSaved(await file.text());
    if (result.error) {
      setNotice({ text: result.error, tone: "warn" });
      return;
    }
    const skipped = result.skipped > 0 ? `、跳过 ${result.skipped}` : "";
    setNotice({
      text: `导入完成：新增 ${result.added}、合并 ${result.updated}${skipped}`,
      tone: "ok",
    });
  }

  /** 把这一个减字存成图片：给笔记 / 课件 / 文章配图用，不必导出一整首谱。 */
  async function handleSaveImage(item: SavedJianzi, format: JianziImageFormat) {
    // ref 理论上一定挂上了；万一没有，交给 downloadJianziImage 统一判空并回 false，
    // 失败提示走下面同一条路径，不另开一个平时跑不到的分支。
    const node = glyphRefs.current[item.id] ?? null;
    const ok = await downloadJianziImage(node, item.label, format);
    setNotice({
      text: ok
        ? `已存成 ${format.toUpperCase()}，可直接贴进笔记或课件。`
        : "存图失败，换个浏览器再试一次。",
      tone: ok ? "ok" : "warn",
    });
  }

  /*
   * 底色用 `--paper-dark` 而不是 `bg-amber-50/50`。
   *
   * 半透明的 amber-50 叠在宣纸（#f5efe6）上会混成「中间调」——
   * 既不像纸的延伸，也不像独立的区块，深色字与浅色字在这个中间调上
   * 都掉对比度。项目里已有一条全局兜底规则专门救这个坑（见 globals.css），
   * 但那是「事后纠正」；这里直接给一个不透明的、比纸略深一档的颜色，
   * 就能读作「纸上的一个分区」，而不是另一张卡。
   */
  return (
    <div
      className="w-full rounded-lg border border-stone-300/70 p-2.5"
      style={{ backgroundColor: "var(--paper-dark)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] tracking-wider text-stone-600">
          我的减字 {saved.length > 0 ? `· ${saved.length}` : ""}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={handleSave}
            disabled={!canSave}
            className="min-h-[30px] rounded border border-amber-700/35 px-2 text-[10px] text-stone-700 transition-colors hover:bg-amber-700/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            存为常用
          </button>
          <button
            onClick={handleExport}
            disabled={saved.length === 0}
            className="min-h-[30px] rounded border border-amber-700/35 px-2 text-[10px] text-stone-700 transition-colors hover:bg-amber-700/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            导出常用字
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="min-h-[30px] rounded border border-amber-700/35 px-2 text-[10px] text-stone-700 transition-colors hover:bg-amber-700/10"
          >
            导入
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="导入我的减字（JSON）"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleImport(file);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      {saved.length === 0 ? (
        /*
         * 空态只说一句话：这里会有什么、怎么让它出现。
         *
         * 2026-11-29 实测：原文 42px 三行，讲「卡片上的『图 / 矢』能存成
         * PNG/SVG」「导出的 JSON 可以备份」——而此刻**一个减字都没存过，
         * 卡片根本不存在**。用户读了一段关于看不见的东西的说明书。
         * 那些是「存了之后」才需要的知识，等有卡片时再讲不迟。
         */
        <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
          还没有存过。拼好一个字后点「存为常用」。
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {saved.map((item) => (
            <div
              key={item.id}
              className="group flex items-stretch overflow-hidden rounded border border-amber-700/25 bg-white/70"
            >
              <button
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  handlePick(item);
                }}
                onPointerDown={(e) => handlePointerDown(item, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => endDrag(e, true)}
                onPointerCancel={(e) => endDrag(e, false)}
                aria-label={`填入 ${item.label}`}
                title={`${item.label} · 用过 ${item.uses} 次${onDrop ? " · 可拖到谱面插入/替换" : ""}`}
                // touch-none：手指拖字时页面不能跟着滚，否则拖一半就被滚动抢走
                className={`flex items-center gap-1 px-1.5 py-1 transition-colors hover:bg-amber-700/10 ${onDrop ? "touch-none" : ""}`}
              >
                <span
                  ref={(el) => {
                    glyphRefs.current[item.id] = el;
                  }}
                  className="flex h-7 w-7 items-center justify-center bg-[#f8f3eb]"
                >
                  <JianziBlock state={item.state} fontSize="20px" />
                </span>
                <span className="max-w-[64px] truncate text-[10px] text-stone-700">{item.label}</span>
              </button>
              <button
                onClick={() => void handleSaveImage(item, "png")}
                aria-label={`存为图片 ${item.label}`}
                title="存成 PNG 图片，可直接贴进笔记 / 课件"
                className="border-l border-amber-700/20 px-1 text-[10px] text-stone-600 transition-colors hover:bg-amber-700/10 hover:text-amber-900"
              >
                图
              </button>
              <button
                onClick={() => void handleSaveImage(item, "svg")}
                aria-label={`存为矢量图 ${item.label}`}
                title="存成 SVG 矢量图，放大不糊"
                className="border-l border-amber-700/20 px-1 text-[10px] text-stone-600 transition-colors hover:bg-amber-700/10 hover:text-amber-900"
              >
                矢
              </button>
              <button
                onClick={() => removeSaved(item.id)}
                aria-label={`删除 ${item.label}`}
                className="border-l border-amber-700/20 px-1 text-[10px] text-stone-400 transition-colors hover:bg-amber-700/10 hover:text-stone-700"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {ghost && (
        <span
          data-drag-ghost
          data-drop-mode={ghost.target?.mode}
          className={`pointer-events-none fixed z-50 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded border bg-[#f8f3eb] shadow-lg ${
            ghost.target ? "border-amber-600 ring-2 ring-amber-500/50" : "border-stone-300 opacity-80"
          }`}
          style={{ left: ghost.x, top: ghost.y }}
        >
          <JianziBlock state={ghost.item.state} fontSize="26px" />
        </span>
      )}

      {notice && (
        <p
          role="status"
          className={`mt-1.5 text-[10px] ${notice.tone === "warn" ? "text-amber-800" : "text-stone-600"}`}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}
