"use client";

import { useEffect } from "react";
import { applyDocumentLang, getLocale } from "@/lib/i18n/locale";
import { installDiagnostics } from "@/lib/diagnostics";

/**
 * 启动期的两件「不渲染界面」的事：
 *
 * 1. 安装诊断钩子（反馈窗口要靠它拿到最近的错误）。
 * 2. 把 `<html lang>` 对齐到用户选过的语言——layout 里那段内联脚本负责
 *    首帧，这里负责水合后（内联脚本被禁、或无 localStorage 时）的兜底。
 *
 * 放在 layout 而不是每个页面里：漏掉任何一个页面，反馈就少一块现场。
 */
export function RuntimeBoot() {
  useEffect(() => {
    installDiagnostics();
    applyDocumentLang(getLocale());
  }, []);

  return null;
}
