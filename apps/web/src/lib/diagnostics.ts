/**
 * 现场信息采集：只留「能帮助复现」的那几条，不留用户隐私。
 *
 * ## 采什么、不采什么
 *
 * 采：当前路由、语言、视口、UA、版本号、最近 20 条 console 错误 / 未捕获异常、
 * 失败的网络请求（方法 + URL + 状态码，**不含请求体与响应体**）。
 *
 * 不采：localStorage 内容、曲谱 JSON、账号 / 会话令牌、任何表单输入。
 * 曲谱内容可能出现在用户勾选的截图里——那是显式同意过的，与自动采集分开。
 *
 * ## 为什么用环形缓冲而不是全量日志
 *
 * 一个长会话能积累上万条日志，全存会让内存涨、提交体也爆。20 条足够覆盖
 * 「刚点了一下就坏了」的时间窗；更早的事情用户自己也说不清。
 *
 * 本文件不引入 react，且所有函数对 `window` 缺失免疫——`api.ts` 与单测都会 import 它。
 */

import { isWasmReady } from "./taiyin-wasm";

export interface DiagnosticError {
  at: string;
  message: string;
}

export interface DiagnosticRequest {
  at: string;
  method: string;
  url: string;
  status?: number;
}

/** 业务侧补充的上下文（当前曲谱、当前步骤）。由页面按需写入。 */
export interface DiagnosticContext {
  scoreId?: string;
  scoreTitle?: string;
  step?: string;
}

export interface DiagnosticSnapshot {
  route: string;
  locale: string;
  viewport: string;
  userAgent: string;
  appVersion: string;
  wasmReady: boolean;
  context: DiagnosticContext;
  consoleErrors: DiagnosticError[];
  failedRequests: DiagnosticRequest[];
}

const MAX_ENTRIES = 20;
const MAX_MESSAGE_CHARS = 500;

const errors: DiagnosticError[] = [];
const requests: DiagnosticRequest[] = [];
let extra: DiagnosticContext = {};
let installed = false;

function nowIso(): string {
  try {
    return new Date().toISOString();
  } catch {
    return "";
  }
}

function clip(s: string): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > MAX_MESSAGE_CHARS ? `${flat.slice(0, MAX_MESSAGE_CHARS)}…` : flat;
}

function push<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > MAX_ENTRIES) list.shift();
}

/** 记一条错误。导出给单测与「用户手动补充」用。 */
export function recordError(message: string): void {
  push(errors, { at: nowIso(), message: clip(message) });
}

/** 记一条失败请求。 */
export function recordFailedRequest(method: string, url: string, status?: number): void {
  push(requests, { at: nowIso(), method: method.toUpperCase(), url: clip(url), status });
}

/** 页面把「用户当时在做什么」写进来（曲谱名、当前面板）。 */
export function setDiagnosticContext(ctx: DiagnosticContext): void {
  extra = { ...extra, ...ctx };
}

/** 清空缓冲（单测用；也可以给「提交成功后重置」留口）。 */
export function resetDiagnostics(): void {
  errors.length = 0;
  requests.length = 0;
  extra = {};
}

/**
 * 安装全局钩子。重复调用无害（HMR 下组件会重跑 effect）。
 *
 * fetch 的包装只在**出错时**记录，并且把响应原样返回——它不能改变任何
 * 现有调用的行为，否则「加个反馈功能把上传搞坏了」会是最难查的那种回归。
 */
export function installDiagnostics(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event) => {
    if (event instanceof ErrorEvent) {
      recordError(event.message || "script error");
      return;
    }
    // 资源加载失败（img/script/link）走的是**捕获阶段之外**的 error 事件，
    // target 是元素本身，没有 message。这类错在控制台只有一行红字，
    // 对「页面白了一块」最有用。
    //
    // 这里的断言是 TypeScript 的局限不是运行时事实：`addEventListener("error")`
    // 的重载把参数固定成 `ErrorEvent`，而资源错误的实际对象是普通 `Event`，
    // 两者在 DOM 里共用同一个事件名。
    const target = (event as unknown as { target: { src?: string; href?: string } | null }).target;
    const where = target?.src ?? target?.href;
    if (where) recordError(`resource failed to load: ${where}`);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    recordError(
      `unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
    );
  });

  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    recordError(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "));
    originalError.apply(console, args);
  };

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const [input, init] = args;
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      try {
        const res = await originalFetch(...args);
        if (res.status >= 500) recordFailedRequest(method, url, res.status);
        return res;
      } catch (err) {
        // 网络层失败（离线、DNS、CORS 预检失败）没有状态码
        recordFailedRequest(method, url);
        throw err;
      }
    };
  }
}

/** 当前 WASM 是否就绪（失败不影响反馈，只是多一条线索）。 */
function readWasmReady(): boolean {
  try {
    return isWasmReady();
  } catch {
    return false;
  }
}

/** 取一份快照。调用方只应把它放进提交体，不要渲染到界面上。 */
export function collectDiagnostics(): DiagnosticSnapshot {
  const inBrowser = typeof window !== "undefined";
  const locale = inBrowser
    ? (document.documentElement.dataset.locale ?? document.documentElement.lang)
    : "";
  return {
    route: inBrowser ? `${location.pathname}${location.search.split("&from=")[0]}` : "",
    locale: locale || "zh",
    viewport: inBrowser ? `${window.innerWidth}x${window.innerHeight}` : "",
    userAgent: inBrowser ? navigator.userAgent : "",
    appVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? "dev",
    wasmReady: readWasmReady(),
    context: { ...extra },
    consoleErrors: [...errors],
    failedRequests: [...requests],
  };
}

/**
 * 把快照拼成一段可读文本——后端连不上时给用户复制用。
 *
 * 标题用英文：报告可能被转发给任何维护者，英文版是最小公倍数；
 * 正文按用户原文保留，不翻译（翻译会改变他描述问题的方式）。
 */
export function formatDiagnostics(snapshot: DiagnosticSnapshot): string {
  const lines: string[] = [];
  lines.push(`route: ${snapshot.route}`);
  lines.push(`locale: ${snapshot.locale}`);
  lines.push(`viewport: ${snapshot.viewport}`);
  lines.push(`version: ${snapshot.appVersion}`);
  lines.push(`wasm: ${snapshot.wasmReady ? "ready" : "not-ready"}`);
  if (snapshot.context.scoreTitle || snapshot.context.scoreId) {
    const score = [snapshot.context.scoreTitle, snapshot.context.scoreId].filter(Boolean).join(" ");
    lines.push(`score: ${score}`);
  }
  if (snapshot.context.step) lines.push(`step: ${snapshot.context.step}`);
  lines.push(`user-agent: ${snapshot.userAgent}`);
  if (snapshot.consoleErrors.length) {
    lines.push("errors:");
    for (const e of snapshot.consoleErrors) lines.push(`- [${e.at}] ${e.message}`);
  }
  if (snapshot.failedRequests.length) {
    lines.push("failed requests:");
    for (const r of snapshot.failedRequests) {
      lines.push(`- [${r.at}] ${r.method} ${r.url}${r.status ? ` → ${r.status}` : ""}`);
    }
  }
  return lines.join("\n");
}
