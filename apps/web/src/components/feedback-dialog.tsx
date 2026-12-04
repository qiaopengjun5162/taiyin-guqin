"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError } from "@/lib/client";
import { collectDiagnostics, formatDiagnostics, type DiagnosticSnapshot } from "@/lib/diagnostics";
import { useLocale, useT } from "@/lib/i18n/use-t";

type Kind = "bug" | "idea" | "content" | "other";
type SubmitState = "idle" | "submitting" | "ok" | "fallback";

const MIN_CHARS = 4;
const MAX_CHARS = 2000;
/** 比后端上限（2,000,000）低一档：给 JSON 转义留余量，免得被 413 挡回来。 */
const MAX_SCREENSHOT_BYTES = 1_900_000;

const KIND_KEYS = [
  { value: "bug", key: "feedback.kind.bug" },
  { value: "idea", key: "feedback.kind.idea" },
  { value: "content", key: "feedback.kind.content" },
  { value: "other", key: "feedback.kind.other" },
] as const;

/**
 * 截当前页面。
 *
 * 两个关键点：
 * 1. **先把自己藏起来**。弹窗盖在页面上，直接截图只会拍到这张弹窗本身，
 *    而用户想让你看的是弹窗背后出错的那个页面。
 * 2. 页面很长时按 0.6 倍再退到 0.35 倍重拍。不减就只能拒绝提交，
 *    而「反馈通道在长页面上不能用」恰恰会挡住最复杂的那个 bug。
 */
async function capturePage(node: HTMLElement | null): Promise<string> {
  if (node) node.style.visibility = "hidden";
  // 等两帧：样式改动要真的画到合成层，html-to-image 读到的才是隐藏后的
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  try {
    const { toJpeg } = await import("html-to-image");
    const base = {
      quality: 0.7,
      backgroundColor: "#141312",
      cacheBust: true,
    } as const;
    let data = await toJpeg(document.body, { ...base, pixelRatio: 0.6 });
    if (data.length > MAX_SCREENSHOT_BYTES) {
      data = await toJpeg(document.body, { ...base, pixelRatio: 0.35 });
    }
    if (data.length > MAX_SCREENSHOT_BYTES) throw new Error("screenshot too large");
    return data;
  } finally {
    if (node) node.style.visibility = "";
  }
}

export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [kind, setKind] = useState<Kind>("bug");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [shot, setShot] = useState<string | null>(null);
  const [shotState, setShotState] = useState<"idle" | "capturing" | "error">("idle");
  const [wantShot, setWantShot] = useState(false);
  const [state, setState] = useState<SubmitState>("idle");
  const [error, setError] = useState("");
  const [fallback, setFallback] = useState("");
  const [copied, setCopied] = useState(false);
  const [snapshot, setSnapshot] = useState<DiagnosticSnapshot | null>(null);

  // 打开时聚焦正文；关闭由父组件卸载本组件完成。
  useEffect(() => {
    textareaRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Esc 关闭。挂在 document 上而不是面板上：焦点可能落在任何子元素里。
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const capture = useCallback(async () => {
    setShotState("capturing");
    setError("");
    try {
      const data = await capturePage(overlayRef.current);
      setShot(data);
      setShotState("idle");
    } catch {
      setShot(null);
      setShotState("error");
    }
  }, []);

  const toggleShot = useCallback(
    (checked: boolean) => {
      setWantShot(checked);
      if (checked) void capture();
      else {
        setShot(null);
        setShotState("idle");
      }
    },
    [capture],
  );

  const trimmed = message.trim();
  const chars = trimmed.length;

  const submit = useCallback(async () => {
    if (chars < MIN_CHARS) {
      setError(t("feedback.required", { min: MIN_CHARS }));
      return;
    }
    if (chars > MAX_CHARS) {
      setError(t("feedback.tooLong", { max: MAX_CHARS, over: chars - MAX_CHARS }));
      return;
    }
    setError("");
    setState("submitting");

    const diag = collectDiagnostics();
    setSnapshot(diag);

    try {
      await api.submitFeedback({
        kind,
        message: trimmed,
        contact: contact.trim() || undefined,
        route: diag.route,
        locale: diag.locale,
        app_version: diag.appVersion,
        user_agent: diag.userAgent,
        viewport: diag.viewport,
        context: {
          wasmReady: diag.wasmReady,
          scoreId: diag.context.scoreId,
          scoreTitle: diag.context.scoreTitle,
          step: diag.context.step,
          consoleErrors: diag.consoleErrors,
          failedRequests: diag.failedRequests,
        },
        screenshot: shot ?? undefined,
      });
      setState("ok");
    } catch (err) {
      // 只有「没配后端」这一种是确定发不出去的；其它错误（断网、超时、500）
      // 都值得再试一次，所以两种都进兜底面板，只是文案不同。
      const reason =
        err instanceof ApiError && err.status === 0
          ? t("feedback.offlineHint")
          : err instanceof Error
            ? err.message
            : String(err);
      setError(t("feedback.fail", { reason }));
      setFallback(
        [
          `[Taiyin feedback] ${kind}`,
          `locale: ${locale}`,
          trimmed,
          contact.trim() ? `contact: ${contact.trim()}` : "",
          "--- diagnostics ---",
          formatDiagnostics(diag),
        ]
          .filter(Boolean)
          .join("\n"),
      );
      setState("fallback");
    }
  }, [chars, contact, kind, locale, shot, t, trimmed]);

  const copyFallback = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(fallback);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // 剪贴板被拒（非安全上下文 / 无权限）：让用户手动选中复制
      panelRef.current?.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.select();
    }
  }, [fallback]);

  const feedbackEmail = process.env.NEXT_PUBLIC_FEEDBACK_EMAIL;

  // 必须传送到 body：顶栏是 sticky + backdrop-blur，backdrop-filter 会让它
  // 成为 fixed 后代的包含块。弹窗留在顶栏里时，inset-0 量的是那条 54px 高的
  // 导航条，整个面板被推到屏幕上方、z-index 也被关在顶栏的层叠上下文里。
  // 这个组件只在用户点开反馈后才挂载，服务端渲染不会走到这里；typeof 判断是
  // 保险，免得将来有人把它塞进首屏。
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={overlayRef}
      className="no-print fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-amber-700/25 bg-[#1b1a18] p-5 shadow-2xl shadow-black/60"
      >
        {/*
          标题栏粘住顶部。面板正文会变长（勾了截图多一张预览、提交失败又多出
          兜底框），在 390px 手机上整块会超过一屏——此时关闭按钮若跟着滚出去，
          用户就被困在一个关不掉的窗口里。Esc 是备用路径，但不能指望所有人都知道。
        */}
        <div className="sticky top-0 z-10 -mx-5 -mt-5 flex items-start justify-between gap-4 rounded-t-xl border-b border-stone-800/60 bg-[#1b1a18] px-5 py-3">
          <h2 id={titleId} className="text-[17px] tracking-wider text-amber-100">
            {t("feedback.title")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("feedback.close")}
            className="shrink-0 rounded-md px-2 py-1 text-[18px] leading-none text-stone-500 transition-colors hover:text-amber-100"
          >
            ×
          </button>
        </div>

        {state === "ok" ? (
          <div className="mt-4">
            <p className="text-[14px] leading-relaxed text-amber-100">{t("feedback.ok")}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 min-h-[40px] rounded-lg bg-amber-800 px-4 text-[14px] tracking-wider text-amber-50 hover:bg-amber-900"
            >
              {t("feedback.close")}
            </button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-[13px] leading-relaxed text-stone-400">{t("feedback.intro")}</p>

            <fieldset className="mt-4">
              <legend className="text-[13px] tracking-wider text-stone-400">
                {t("feedback.kind")}
              </legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {KIND_KEYS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={kind === k.value}
                    onClick={() => setKind(k.value)}
                    className={`min-h-[36px] rounded-md border px-3 text-[13px] tracking-wider transition-colors ${
                      kind === k.value
                        ? "border-amber-600/60 bg-amber-800/30 text-amber-100"
                        : "border-stone-700 text-stone-400 hover:border-stone-500 hover:text-stone-200"
                    }`}
                  >
                    {t(k.key)}
                  </button>
                ))}
              </div>
            </fieldset>

            <label className="mt-4 block text-[13px] tracking-wider text-stone-400">
              {t("feedback.message")}
              <textarea
                ref={textareaRef}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={5}
                maxLength={MAX_CHARS + 200}
                placeholder={t("feedback.messagePlaceholder")}
                className="mt-1.5 w-full resize-y rounded-lg border border-stone-700 bg-transparent px-3 py-2 text-[14px] leading-relaxed text-stone-100 outline-none placeholder:text-stone-600 focus:border-amber-700/60"
              />
            </label>
            <p className="mt-1 text-right text-[12px] tabular-nums text-stone-600">
              {chars}/{MAX_CHARS}
            </p>

            <label className="mt-2 block text-[13px] tracking-wider text-stone-400">
              {t("feedback.contact")}
              <input
                type="text"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={120}
                className="mt-1.5 w-full rounded-lg border border-stone-700 bg-transparent px-3 py-2 text-[14px] text-stone-100 outline-none focus:border-amber-700/60"
              />
            </label>
            <p className="mt-1 text-[12px] text-stone-600">{t("feedback.contactHint")}</p>

            <div className="mt-4 rounded-lg border border-stone-800 p-3">
              <label className="flex items-start gap-2 text-[13px] text-stone-300">
                <input
                  type="checkbox"
                  checked={wantShot}
                  onChange={(e) => toggleShot(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-amber-700"
                />
                <span>
                  {t("feedback.screenshot")}
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-stone-500">
                    {t("feedback.screenshotHint")}
                  </span>
                </span>
              </label>

              {shotState === "capturing" && <p className="mt-2 text-[12px] text-stone-500">…</p>}
              {shotState === "error" && (
                <p className="mt-2 text-[12px]" style={{ color: "#d08770" }}>
                  {t("feedback.screenshotFailed")}
                </p>
              )}
              {shot && (
                <div className="mt-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={shot}
                    alt=""
                    className="max-h-40 w-full rounded border border-stone-800 object-cover object-top"
                  />
                  <p className="mt-1 text-[12px] text-stone-600">
                    {t("feedback.screenshotPrivacy")}
                  </p>
                  <div className="mt-1.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void capture()}
                      className="text-[12px] text-amber-200/80 underline underline-offset-2 hover:text-amber-100"
                    >
                      {t("feedback.screenshotRetake")}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleShot(false)}
                      className="text-[12px] text-stone-500 underline underline-offset-2 hover:text-stone-300"
                    >
                      {t("feedback.screenshotRemove")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 现场信息是可展开的，不是藏起来的：用户有权知道交上去的是什么。 */}
            <details className="mt-3 text-[12px] text-stone-500">
              <summary className="cursor-pointer select-none hover:text-stone-300">
                {t("feedback.diagnostics")}
              </summary>
              <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded border border-stone-800 p-2 text-[11px] leading-relaxed text-stone-500">
                {formatDiagnostics(snapshot ?? collectDiagnostics())}
              </pre>
            </details>

            {error && (
              <p
                role="alert"
                className="mt-3 text-[13px] leading-relaxed"
                style={{ color: "#d08770" }}
              >
                {error}
              </p>
            )}

            {state === "fallback" ? (
              <div className="mt-3 rounded-lg border border-amber-700/30 bg-amber-900/10 p-3">
                <p className="text-[13px] tracking-wider text-amber-100">
                  {t("feedback.fallbackTitle")}
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-stone-400">
                  {t("feedback.fallbackBody")}
                </p>
                <textarea
                  readOnly
                  value={fallback}
                  rows={5}
                  className="mt-2 w-full resize-y rounded border border-stone-700 bg-black/30 px-2 py-1.5 text-[11px] leading-relaxed text-stone-300"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyFallback()}
                    className="min-h-[36px] rounded-md border border-amber-700/40 px-3 text-[13px] text-amber-100 hover:bg-amber-800/20"
                  >
                    {copied ? t("feedback.copied") : t("feedback.copy")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void submit()}
                    className="min-h-[36px] rounded-md border border-stone-700 px-3 text-[13px] text-stone-300 hover:border-stone-500"
                  >
                    {t("feedback.retry")}
                  </button>
                  {feedbackEmail && (
                    <a
                      href={`mailto:${feedbackEmail}?subject=${encodeURIComponent(
                        "[Taiyin feedback]",
                      )}&body=${encodeURIComponent(fallback)}`}
                      className="flex min-h-[36px] items-center rounded-md border border-stone-700 px-3 text-[13px] text-stone-300 hover:border-stone-500"
                    >
                      {t("feedback.mailto")}
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] rounded-lg border border-stone-700 px-4 text-[14px] tracking-wider text-stone-400 hover:border-stone-500 hover:text-stone-200"
                >
                  {t("feedback.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={state === "submitting"}
                  className="min-h-[40px] rounded-lg bg-amber-800 px-5 text-[14px] tracking-wider text-amber-50 transition-colors hover:bg-amber-900 disabled:opacity-50"
                >
                  {state === "submitting" ? t("feedback.submitting") : t("feedback.submit")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
