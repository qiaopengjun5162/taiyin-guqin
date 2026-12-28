"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import { ime, rightActionName } from "@/lib/client";
import { useT } from "@/lib/i18n/use-t";
import type { MessageKey } from "@/lib/i18n/messages";

type ImeCommand = ime.ImeCommand;
type ImeSessionSnapshot = ime.ImeSessionSnapshot;
type SlotKey = ime.SlotKey;
type ValidationIssue = ime.ValidationIssue;

/** 分区标题保持旧键盘文案；缺件提示也指向这些「屏幕上真实存在」的字。 */
const SECTION_TITLES: Record<SlotKey, string> = {
  toneType: "音色",
  leftFinger: "左手",
  hui: "徽位",
  fen: "分",
  slide: "走手音",
  rightAction: "右手",
  stringNumber: "弦序",
  structureMark: "结构记号",
};

/** 视觉顺序按读谱顺序：左手→徽位→分→走手音→右手→弦序，结构记号最后；槽位是否出现由核心 config 决定。 */
const VISUAL_SLOTS: SlotKey[] = [
  "leftFinger",
  "hui",
  "fen",
  "slide",
  "rightAction",
  "stringNumber",
  "structureMark",
];

/**
 * 墨色按键组（视觉与无障碍契约沿用旧键盘）。
 *
 * - 按钮值始终是核心允许的字形/记号（如右手存「勹」），读音只用于展示；
 * - 无障碍名带上分区：`右手 · 勾` 与 `弦序 · 四` 不会混；
 * - 高亮只由外部 `active` 决定，组件自己不留选中态。
 */
function SectionGroup({
  label,
  items,
  active,
  onSelect,
  showReading,
}: {
  label: string;
  items: string[];
  active: string | null;
  onSelect: (value: string) => void;
  showReading?: boolean;
}): ReactNode {
  const isFen = label === "分";

  return (
    <div>
      <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {isFen && (
          <button
            type="button"
            aria-pressed={active === null || active === ""}
            onClick={() => onSelect("")}
            className={`px-2.5 py-1 text-xs rounded border transition-all duration-150 ${
              active === null || active === ""
                ? "border-stone-800 bg-stone-800 text-amber-50"
                : "border-stone-300/60 text-stone-400 hover:border-stone-400 hover:text-stone-600"
            }`}
          >
            无
          </button>
        )}
        {items.map((item) => {
          const reading = showReading ? rightActionName(item) : item;
          const dual = showReading && reading !== item;
          return (
            <button
              type="button"
              key={item}
              aria-pressed={active === item}
              aria-label={`${label} · ${reading}`}
              title={
                dual
                  ? `${item} · ${reading}（${label}）`
                  : `${item}（${label}）`
              }
              onClick={() => onSelect(item)}
              className={`px-3 py-1.5 text-sm rounded border transition-all duration-150 active:scale-95 ${
                active === item
                  ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                  : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
              }`}
            >
              {dual ? (
                /* 上字形、下读音：字形才是真取值，读音帮新手上手 */
                <span className="flex flex-col items-center leading-tight">
                  <span>{item}</span>
                  <span
                    className={`text-[9px] ${active === item ? "text-amber-200/80" : "text-stone-400"}`}
                  >
                    {reading}
                  </span>
                </span>
              ) : (
                item
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface SlotPanelProps {
  /** 会话快照；引擎未就绪、命令仍在排队时为 `null`。 */
  snapshot: ImeSessionSnapshot | null;
  /** 唯一改状态出口：点选翻译成核心命令交给会话。 */
  onCommand: (command: ImeCommand) => void;
  /** 当前音色：会话未就绪（`snapshot` 为 `null`）时决定展示哪条槽位链；就绪后以快照为准。 */
  toneType?: string | null;
  /** 核心校验问题（来自 `useImeSession().issues`）；只读来渲染缺件提示，不本地判缺件。 */
  issues?: ValidationIssue[];
}

/**
 * 点选面板（设计 3.2 / T-M2-04）。
 *
 * - 只渲染 `config.slotsByTone[tone]` 允许的槽，值来自 `config.optionsByTone[tone]`；
 * - 高亮完全由 `snapshot.state` 派生，不在本地留选中态；
 * - 选中一个值只发 `SetSlot`，点已选值或分「无」发 `ClearSlot`——清理在核心，
 *   面板绝不顺手改别的槽（音色切换的整链清理由核心 `SetTone` 负责）；
 * - 缺件提示 `MissingFields` 只读 `issues` 的 `message_key` 与 `params.missing`，
 *   用 i18n 词条翻译，并把缺失槽映射到页面上可见的分区名。
 */
export function SlotPanel({
  snapshot,
  onCommand,
  toneType,
  issues = [],
}: SlotPanelProps): ReactNode {
  const config = useMemo(() => ime.config(), []);
  const tone = snapshot?.toneType ?? toneType ?? "散";
  const allowed = new Set<SlotKey>(config.slotsByTone[tone] ?? []);
  const optionsBySlot = config.optionsByTone[tone] ?? {};
  const activeOf = (slot: SlotKey): string | null => snapshot?.state[slot] ?? null;

  const select = (slot: SlotKey, value: string): void => {
    if (value === "" || activeOf(slot) === value) {
      onCommand({ type: "ClearSlot", slot });
      return;
    }
    onCommand({ type: "SetSlot", slot, value });
  };

  const sections = VISUAL_SLOTS.filter((slot) => allowed.has(slot)).map((slot) => {
    if (slot === "slide") {
      const slides = optionsBySlot.slide;
      const walk = slides.filter((s) => s === "绰" || s === "注");
      const urgent = slides.filter((s) => s === "急");
      const yinNao = slides.filter(
        (s) => s !== "绰" && s !== "注" && s !== "急",
      );
      const active = activeOf("slide");
      return (
        <Fragment key="slide">
          <SectionGroup
            label="走手音"
            items={walk}
            active={active}
            onSelect={(value) => select("slide", value)}
          />
          <SectionGroup
            label="弹法"
            items={urgent}
            active={active}
            onSelect={(value) => select("slide", value)}
          />
          <SectionGroup
            label="吟猱"
            items={yinNao}
            active={active}
            onSelect={(value) => select("slide", value)}
          />
        </Fragment>
      );
    }

    return (
      <SectionGroup
        key={slot}
        label={SECTION_TITLES[slot]}
        items={optionsBySlot[slot]}
        active={activeOf(slot)}
        onSelect={(value) => select(slot, value)}
        showReading={slot === "rightAction"}
      />
    );
  });

  return (
    <div className="w-full space-y-3.5">
      {sections}
      <MissingFields issues={issues} />
    </div>
  );
}

/**
 * 缺失字段提示（设计 2.2.2 / T-M2-04）。
 *
 * 不按状态自己算缺什么——`issues` 来自核心校验表，`message_key` 由 i18n 翻译；
 * 若核心在 `params.missing` 里给了缺失槽位，就把槽位名换成屏幕上的分区标题，
 * 让用户扫一眼就知道下一步点哪一块。
 */
export function MissingFields({ issues }: { issues: ValidationIssue[] }): ReactNode {
  const t = useT();
  const blocks = issues.filter((issue) => issue.level === "Block");
  if (blocks.length === 0) return null;

  return (
    <div className="mt-1 space-y-1 text-center text-[13px] tracking-wider text-amber-800/80 select-none">
      {blocks.map((issue) => {
        const missing = issue.params.missing;
        const sections = missing
          ? missing
              .split(",")
              .map((slot) => `「${SECTION_TITLES[slot as SlotKey] ?? slot}」`)
              .join("、")
          : "";
        return (
          <p key={issue.id}>
            <span>{t(issue.messageKey as MessageKey, issue.params)}</span>
            {sections && (
              <span className="block text-amber-800">
                {t("ime.input.needSections", { sections })}
              </span>
            )}
          </p>
        );
      })}
    </div>
  );
}
