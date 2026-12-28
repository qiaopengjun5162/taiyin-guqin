"use client";

import { useEffect, useState } from "react";

/**
 * 六步聚光灯引导：选弦 → 定徽 → 选指法 → 成字 → 试听 → 导出。
 * 只首次自动出现（localStorage 标记），可跳过；每步高亮真实控件。
 *
 * 2026-12-28 大改版：首屏是全屏 hero（一床琴 + 单主按钮），引导
 * 不再一进门就压暗整屏盖住琴——第一眼先留住人。等用户滚过 hero
 * 进入工作台（或点「开始打谱」滚下去）才出现。
 *
 * 线上检查修复：首步不自动滚动（不劫持首访位置，用户点「下一步」
 * 才滚到对应控件）；跳过/完成回到顶部；页脚「重看新手引导」
 * 通过 REPLAY_EVENT 可随时重播。
 */
export const TOUR_REPLAY_EVENT = "taiyin:replay-tour";
const STEPS = [
  { target: "#keyboard-area", title: "选弦", body: "在录入区选要弹的弦，或直接打字输入减字读法，如「大九勾四」。" },
  { target: "#keyboard-area", title: "定徽", body: "按音选左手与徽位；散音不用徽位，泛音点在徽位上。" },
  { target: "#keyboard-area", title: "选指法", body: "右手勾、挑、抹、剔……按读谱顺序点选，确认按钮吸在底部。" },
  { target: "#score-area", title: "成字", body: "入谱后减字出现在谱面，简谱音高自动推算，点选谱字琴面同步高亮。" },
  { target: "#sec-console", title: "试听", body: "演奏控制台播放整谱，谱面就近显示正在播放与停止。" },
  { target: "#score-area", title: "导出", body: "工具栏导出曲谱（PNG/PDF/MIDI）或复制离线分享链接发给学生。" },
];
const KEY = "taiyin-tour-done";

export function GuidedTour() {
  const [step, setStep] = useState<number | null>(null);

  // 首次：滚过 hero 进入工作台才启动引导（见文件头注释）
  useEffect(() => {
    try {
      if (localStorage.getItem(KEY)) return;
    } catch { return; }
    const onScroll = () => {
      if (window.scrollY > window.innerHeight * 0.55) {
        setStep(0);
        window.removeEventListener("scroll", onScroll);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const [rect, setRect] = useState<DOMRect | null>(null);

  // 重播入口（页脚按钮派发事件）：先回顶部，再从第一步开始
  useEffect(() => {
    const replay = () => {
      window.scrollTo?.({ top: 0, behavior: "smooth" });
      setRect(null);
      setStep(0);
    };
    window.addEventListener(TOUR_REPLAY_EVENT, replay);
    return () => window.removeEventListener(TOUR_REPLAY_EVENT, replay);
  }, []);

  useEffect(() => {
    if (step === null) return;
    const el = document.querySelector(STEPS[step].target);
    if (!el) return;
    // 首步不滚：首访用户还站在 hero，先看清这是什么；点下一步才滚
    if (step > 0) el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    const update = () => setRect(el.getBoundingClientRect());
    const t = setTimeout(update, step > 0 ? 350 : 0);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [step]);

  if (step === null) return null;
  const done = () => {
    try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    setStep(null);
    setRect(null);
    // 跳过/完成都回到顶部，不把用户留在引导滚到的位置
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };
  const s = STEPS[step];
  return (
    <div className="fixed inset-0 z-[90]" role="dialog" aria-label="新手引导">
      {rect && (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-2xl border-2 border-amber-300/90 transition-all duration-300"
          style={{
            left: rect.left - 6, top: rect.top - 6,
            width: rect.width + 12, height: Math.min(rect.height, innerHeight * 0.6) + 12,
            boxShadow: "0 0 0 9999px rgba(10,8,6,0.72)",
          }}
        />
      )}
      <div className="absolute inset-x-4 bottom-6 mx-auto max-w-md rounded-2xl border border-amber-200/30 bg-[#171410]/95 p-5 text-amber-50 shadow-2xl backdrop-blur">
        <p className="text-xs tracking-[0.3em] text-amber-300/80">第 {step + 1} / {STEPS.length} 步</p>
        <h2 className="mt-1 text-xl font-semibold">{s.title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-amber-50/85">{s.body}</p>
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {STEPS.map((_, i) => (
            <span key={i} className={`h-1.5 w-6 rounded-full ${i <= step ? "bg-amber-300" : "bg-white/20"}`} />
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button onClick={done} className="rounded-full px-4 py-2 text-sm text-amber-50/70 hover:text-amber-50">跳过</button>
          <button
            onClick={() => (step + 1 < STEPS.length ? setStep(step + 1) : done())}
            className="rounded-full bg-gradient-to-b from-amber-200 to-amber-400 px-5 py-2 text-sm font-semibold text-stone-900"
          >
            {step + 1 < STEPS.length ? "下一步" : "完成，开始"}
          </button>
        </div>
      </div>
    </div>
  );
}
