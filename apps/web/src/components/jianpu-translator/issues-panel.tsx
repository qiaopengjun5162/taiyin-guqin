"use client";

/**
 * 三环统一归因面板：按环节分组的「第几个音 / 原音高 / 为什么 / 下一步做什么」。
 *
 * ## 只吃 `attribution`，不再各收一份 issues 与 fatal
 *
 * 归因表是三环唯一的真相源：适配器环的整份拒绝、归位环的半音与超八度、
 * 编排环的够不着落点，全在这里排成一张表。若面板同时接受 `issues` 与
 * `attribution`，同一件事就有两条渲染路径——改了一条、忘改另一条，
 * 界面上会出现「留白有解释」和「留白没解释」两种谱子，而没人知道是哪条旧了。
 *
 * ## 合计必须由明细数出来
 *
 * 「适配器 N / 归位 M / 编排 K，合计 T 条」里的 T 就是 `attribution.length`，
 * 各环节条数是对同一份数组逐段过滤出来的（REQ-ATTR-5），不是另写一份分类计数。
 * 分组标题里的条数同样来自那一段 `entries.length`。这样「分组合计 ≠ 明细数」
 * 在这段代码里无法被写出来——真要错，只可能是渲染漏了某一组，
 * 而那会被 `attribution-group-*` 的断言抓到。
 *
 * ## 定位用的是 `eventIndex`，不是 `sourceIndex`
 *
 * 界面点一条归因要跳到**谱面**上的那个音，而谱面含休止，`sourceIndex` 不含。
 * 两者相差休止的个数——按 `sourceIndex` 定位，前面的休止越多跳得越歪，
 * 用户会以为点错了行。整份拒绝（`eventIndex = -1`）没有可跳的位置，
 * 所以那种条目压根不渲染按钮，而不是跳去第 0 个音。
 */

import type {
  AttributionEntry,
  AttributionStage,
  MusicXmlWarning,
} from "@/lib/notation";

/** 流水线顺序，也是分组展示顺序：读不进来 → 搬不进网格 → 找不到落点。 */
const STAGES: { stage: AttributionStage; name: string }[] = [
  { stage: "adapter", name: "适配器" },
  { stage: "place", name: "归位" },
  { stage: "arrange", name: "编排" },
];

const STAGE_NAME = Object.fromEntries(
  STAGES.map(({ stage, name }) => [stage, name]),
) as Record<AttributionStage, string>;

/** 一行读法：位置 · 原音高 · 为什么 · 下一步做什么。 */
function rowText(entry: AttributionEntry): string {
  const where = entry.sourceIndex >= 0 ? `第 ${entry.sourceIndex + 1} 个音` : "整份谱";
  const pitch =
    entry.originalMidi === null ? "" : ` · 原音高 MIDI ${entry.originalMidi}`;
  // 「建议退给 X 环」被换掉了：分组标题已经写了是哪一环，而「环」是我们的内部词，
  // 用户读完只知道该骂谁、不知道下一步动什么。第四列改成这个界面做得到的动作。
  return `${where}${pitch} · ${entry.userMessage} · 下一步：${entry.nextAction}`;
}

export function IssuesPanel({
  attribution,
  warnings = [],
  onLocate,
}: {
  attribution: AttributionEntry[];
  warnings?: MusicXmlWarning[];
  onLocate?: (eventIndex: number) => void;
}) {
  if (attribution.length === 0 && warnings.length === 0) return null;

  const entriesOf = (stage: AttributionStage) =>
    attribution.filter((entry) => entry.stage === stage);
  const adapterEntries = entriesOf("adapter");
  // 逐音的两环共用一个框：它们解释的是「谱面上这些空格为什么空着」。
  const noteGroups = STAGES.map(({ stage, name }) => ({
    stage,
    name,
    entries: entriesOf(stage),
  })).filter((group) => group.stage !== "adapter" && group.entries.length > 0);

  const stageCounts = STAGES.map(({ stage, name }) => ({
    stage,
    name,
    count: entriesOf(stage).length,
  }));

  return (
    <div className="flex flex-col gap-1.5">
      {attribution.length > 0 && (
        <p
          data-testid="attribution-summary"
          className="text-[10px] leading-relaxed tracking-wider text-stone-600"
        >
          {stageCounts.map(({ stage, name, count }, i) => (
            <span key={stage}>
              {name} {count}
              {i < stageCounts.length - 1 ? " / " : ""}
            </span>
          ))}
          ，合计 {attribution.length} 条
        </p>
      )}

      {adapterEntries.length > 0 && (
        <div
          role="alert"
          data-testid="musicxml-fatal"
          className="rounded border border-red-700/40 bg-red-50 px-2 py-1 text-[10px] leading-relaxed text-red-800"
        >
          <p className="mb-1 font-medium">
            这份谱首期无法导入（{STAGE_NAME.adapter}环），整份没有产出：
          </p>
          <ul className="flex flex-col gap-0.5">
            {adapterEntries.map((entry) => (
              <li key={`adapter-${entry.reason}`}>{rowText(entry)}</li>
            ))}
          </ul>
        </div>
      )}

      {noteGroups.length > 0 && (
        <div
          role="alert"
          data-testid="issues-panel"
          className={`rounded border border-amber-700/40 bg-amber-50 px-2 py-1
            text-[10px] leading-relaxed text-amber-900`}
        >
          <p className="mb-1 font-medium">
            有 {attribution.length - adapterEntries.length} 个音在古琴上表示不了，
            已保留原谱位置（不吸附、不阻塞其余音）：
          </p>
          {noteGroups.map((group) => (
            <section key={group.stage} data-testid={`attribution-group-${group.stage}`}>
              <p className="font-medium">
                {group.name}环 {group.entries.length} 条
              </p>
              <ul className="flex flex-col gap-0.5">
                {group.entries.map((entry) => (
                  <li key={`${entry.stage}-${entry.sourceIndex}-${entry.reason}`}>
                    {entry.eventIndex >= 0 && onLocate ? (
                      <button
                        type="button"
                        onClick={() => onLocate(entry.eventIndex)}
                        className="text-left hover:underline"
                      >
                        {rowText(entry)}
                      </button>
                    ) : (
                      <span>{rowText(entry)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {warnings.length > 0 && (
        <div
          data-testid="musicxml-warnings"
          className={`rounded border border-stone-500/30 bg-stone-100 px-2 py-1
            text-[10px] leading-relaxed text-stone-600`}
        >
          时值提示 {warnings.length} 条（已按最近 1/8 拍取整）：
          {warnings.map((w) => (
            <span key={w.sourceIndex} className="ml-1">
              第 {w.sourceIndex + 1} 个事件 {w.original} → {w.rounded}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
