"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/use-t";
import { FeedbackDialog } from "./feedback-dialog";

/**
 * 顶栏的「反馈」入口。
 *
 * 弹窗只在打开时才挂载：它带着截图与诊断逻辑，绝大多数访问用不到，
 * 没必要为每个首屏都付这笔解析成本。
 */
export function FeedbackLauncher() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md px-2.5 py-2 text-[14px] tracking-wider text-amber-200/60 transition-colors hover:bg-white/5 hover:text-amber-100 sm:px-3"
      >
        {t("feedback.button")}
      </button>
      {open && <FeedbackDialog onClose={() => setOpen(false)} />}
    </>
  );
}
