/**
 * 界面语言：中文 / 英文，同页切换（不改路由）。
 *
 * ## 为什么不做 `/en` 子路径
 *
 * 站点是 `output: "export"` 静态导出，没有 Next middleware。按路径切语言要把
 * 所有页面搬进 `app/[locale]/` 并给每条路由加 `generateStaticParams`——
 * 那是一次整体路由树搬迁，测试、内链、`?score=` 分享链接全部要跟着改。
 * 第一版上线先用「同页切换 + localStorage」，代价是英文没有独立 URL、
 * 首屏 HTML 仍是中文（水合后切过去），换来的是零路由风险。
 *
 * 迁移留了门：所有文案都在 `messages.ts` 里按 key 取，组件不写死中文；
 * 将来搬进 `[locale]` 时，只需要把 `getLocale()` 换成从 params 读。
 *
 * ## 为什么**不**按 navigator.language 自动切英文
 *
 * 曾经想这么做：海外琴友第一次打开就不用先找切换按钮。但它有三个代价：
 *
 * 1. 用英文系统的中文用户会被切成英文——这群人恰恰是主力用户；
 * 2. 站内所有闸门（smoke、layout-budget、可读性）都按中文文本定位元素，
 *    而 Playwright 默认的浏览器语言是 en-US，一上线闸门就先集体变红；
 * 3. 静态导出的 HTML 永远是中文，"自动英文"只会变成一次水合闪切。
 *
 * 所以默认中文，英文靠顶栏那个固定的 EN 按钮——它在每个页面首屏都在。
 * 一旦用户点过，`localStorage` 记住选择，后续不再问。
 *
 * 本文件刻意不引入 react，供 node 测试与 `api.ts` 之类非组件模块安全 import。
 */

export type Locale = "zh" | "en";

export const LOCALES: readonly Locale[] = ["zh", "en"] as const;

const STORAGE_KEY = "taiyin.locale";

/** 把任意字符串收敛成受支持的语言；未知值返回 null。 */
export function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "zh" || v.startsWith("zh-") || v === "cn") return "zh";
  if (v === "en" || v.startsWith("en-")) return "en";
  return null;
}

function readStored(): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // 隐私模式 / 禁用存储：当作没选过
    return null;
  }
}

/** 当前语言：用户选过就用选的，没选过一律中文（理由见文件头）。 */
export function getLocale(): Locale {
  return readStored() ?? "zh";
}

const listeners = new Set<() => void>();

/** useSyncExternalStore 订阅。 */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 服务端快照固定中文。
 *
 * 静态导出的 HTML 是按中文生成的；这里若返回按浏览器的值，水合时会与
 * 服务端文本不一致。返回 `zh` 让 React 水合后用客户端快照再切一次。
 */
export function getServerLocaleSnapshot(): Locale {
  return "zh";
}

/** 客户端快照。 */
export function getLocaleSnapshot(): Locale {
  return getLocale();
}

/** 切换语言：写本地存储、同步 `<html lang>`、通知所有订阅者。 */
export function setLocale(locale: Locale): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // 存不下也不影响本次切换：只是刷新后会回到浏览器语言
    }
    applyDocumentLang(locale);
  }
  for (const listener of listeners) listener();
}

/** 把语言写到 `<html lang>`，读屏与浏览器翻译会据此判断。 */
export function applyDocumentLang(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
  document.documentElement.dataset.locale = locale;
}

/** 另一门语言（切换按钮用）。 */
export function otherLocale(locale: Locale): Locale {
  return locale === "zh" ? "en" : "zh";
}
