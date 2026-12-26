"use client";

import { useEffect, useState } from "react";
import type { NoteColumn } from "./types";
import { splitScorePhrases, type ScorePhrase } from "./score-phrases";

const NO_PHRASES: ScorePhrase[] = [];

/**
 * 订阅「当前这份谱切成哪几句」。
 *
 * 用 `source` 做同一性检查而不是直接存结果：谱面改动后、新一轮切句回来之前，
 * 旧句界会指向已经不存在的音——照着它画线或按它循环，会练到别的音上去。
 * 宁可这一瞬间不显示分隔线，也不要显示一条错的。
 */
export function useScorePhrases(notes: NoteColumn[]): ScorePhrase[] {
  const [state, setState] = useState<{
    source: NoteColumn[] | null;
    phrases: ScorePhrase[];
  }>({ source: null, phrases: NO_PHRASES });

  useEffect(() => {
    // 空谱没有句可切：不必起一次异步请求，也免得每次都触发一轮状态更新
    if (notes.length === 0) return;
    let cancelled = false;
    splitScorePhrases(notes)
      .then((phrases) => {
        if (!cancelled) setState({ source: notes, phrases });
      })
      .catch(() => {
        // WASM 加载失败 / 旧产物没有这个导出：不显示分句，其余功能照旧。
        // 这里刻意不报错——练习的人不需要知道「切句这次没跑成」。
        if (!cancelled) setState({ source: notes, phrases: NO_PHRASES });
      });
    return () => {
      cancelled = true;
    };
  }, [notes]);

  return state.source === notes ? state.phrases : NO_PHRASES;
}
