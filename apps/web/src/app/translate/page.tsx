"use client";

/** 简谱转减字：独立的录入工具页。确认后把谱字带回打谱工作台。 */

import { useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { FeatureShell } from "@/components/feature-shell";
import { JianpuTranslator } from "@/components/jianpu-translator";
import { JianziCodeImport } from "@/components/jianzi-code-import";
import { MusicXmlMode } from "@/components/jianpu-translator/musicxml-mode";
import {
  MUSICXML_AVAILABLE,
  musicXmlTabLabel,
} from "@/components/jianpu-translator/musicxml-status";
import { queueNotesForWorkbench } from "@/lib/workbench-bridge";
import type { NoteColumn } from "@/lib/types";

const TAB_CLASS = (active: boolean) =>
  `min-h-[36px] rounded border px-3 py-1.5 text-[12px] tracking-wider transition-colors ${
    active
      ? "border-amber-600/60 bg-amber-800/25 text-amber-900"
      : "border-amber-700/25 text-stone-600 hover:border-amber-600/60"
  }`;

type TabId = "jianpu" | "musicxml" | "code";

export default function TranslatePage() {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("jianpu");

  const bringBack = (notes: NoteColumn[]) => {
    queueNotesForWorkbench(notes);
    router.push("/");
  };

  /*
   * 页签的 id 只在这一处出现，按钮和面板都由它派生。
   *
   * 之前三个按钮各写一遍字符串，「五线谱（MusicXML）」那处被复制粘贴成了 `"code"`：
   * 点了它切到文本码面板，而 MusicXML 入口谁都进不去。功能上线即隐形，
   * 且 `aria-selected` 与 `onClick` 一起写错，界面看上去完全自洽——没有任何信号。
   */
  const tabs: { id: TabId; label: string; panel: ReactElement }[] = [
    {
      id: "jianpu",
      label: "简谱数字",
      panel: <JianpuTranslator onSelect={bringBack} defaultMode="sequence" />,
    },
    {
      id: "musicxml",
      label: musicXmlTabLabel(),
      panel: <MusicXmlMode onSelect={bringBack} available={MUSICXML_AVAILABLE} />,
    },
    {
      id: "code",
      label: "减字文本码",
      panel: <JianziCodeImport onImport={bringBack} />,
    },
  ];

  return (
    <FeatureShell
      title="简谱转减字"
      description="把 5 6 1 2 3 这样的数字变成减字谱：每个候选都给出指法取舍理由。确认后回到打谱工作台继续编辑。"
    >
      <div className="mb-4 flex items-center gap-2" role="tablist" aria-label="录入方式">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={TAB_CLASS(tab === id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.find(({ id }) => id === tab)?.panel}
    </FeatureShell>
  );
}
