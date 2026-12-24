"use client";

import { useT, useLocale } from "@/lib/i18n/use-t";
import { otherLocale, setLocale } from "@/lib/i18n/locale";

/**
 * 中 / EN 切换。
 *
 * 按钮上显示的是**将要切过去的语言**，不是当前语言——「EN」的意思是
 * 「点我变英文」。显示当前语言是常见错误：中文界面里一个「中」字，
 * 英文用户不知道它可点、也不知道点了会怎样。
 *
 * 定宽而不是自适应：切过去之后文字从「EN」变「中文」，宽度一变，
 * 顶栏会跟着抖一下。
 */
export function LanguageToggle() {
  const locale = useLocale();
  const t = useT();
  const next = otherLocale(locale);
  // 用目标语言的自称，而不是当前界面语言里的译名。
  const targetName = t(next === "en" ? "lang.english" : "lang.chinese");

  return (
    <button
      type="button"
      onClick={() => setLocale(next)}
      lang={next === "en" ? "en" : "zh-CN"}
      aria-label={t("lang.aria", { lang: targetName })}
      title={t("lang.aria", { lang: targetName })}
      className="flex h-9 w-11 shrink-0 items-center justify-center rounded-md border border-amber-700/30 text-[13px] tracking-wider text-amber-200/70 transition-colors hover:border-amber-600/50 hover:text-amber-100"
    >
      {next === "en" ? "EN" : "中"}
    </button>
  );
}
