"use client";

import { useCallback, useSyncExternalStore } from "react";
import { getLocaleSnapshot, getServerLocaleSnapshot, subscribeLocale, type Locale } from "./locale";
import { translate, type MessageKey } from "./messages";

/**
 * 当前界面语言。
 *
 * 服务端快照固定 `zh`（静态导出的 HTML 就是中文），水合后立刻切到客户端快照。
 * 这会让纯英文用户看到一次极短的中文首屏——同页切换方案绕不开，换成
 * `/en` 路径才能从 HTML 层面解决（见 `locale.ts` 的取舍说明）。
 */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getServerLocaleSnapshot);
}

/** 取词条的 hook：`const t = useT(); t("nav.settings")`。 */
export function useT(): (key: MessageKey, params?: Record<string, string | number>) => string {
  const locale = useLocale();
  return useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale],
  );
}
