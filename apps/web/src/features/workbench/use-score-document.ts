"use client";

import { useSyncExternalStore } from "react";
import { useScoreHistory } from "@/lib/use-score-history";
import {
  getServerTuning,
  getTuning,
  getTuningById,
  setTuning,
  subscribeTuning,
} from "@/lib/tuning";

/** 新谱的默认标题；同时是「用户是否动过标题」的判断基准。 */
export const UNTITLED_TITLE = "未命名曲谱";

/**
 * 曲谱文档状态：谱面 / 标题 / 题跋（同进撤销栈与草稿）以及定弦。
 *
 * 定弦用 useSyncExternalStore 读「仅浏览器可得」的 localStorage 值；
 * 同一组减字在不同定弦上音高不同，所以它既是「偏好」也是「曲谱属性」。
 */
export function useScoreDocument() {
  const {
    score,
    title,
    meta,
    setScore,
    setTitle,
    commitScore,
    commitTitle,
    setMeta,
    commitMeta,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useScoreHistory([], UNTITLED_TITLE);

  const tuning = useSyncExternalStore(
    subscribeTuning,
    getTuning,
    getServerTuning,
  );
  // 定弦显示名（名字 + 别名/宫音）。导出文本与打印页脚共用同一份写法。
  const tuningLabel = `${getTuningById(tuning).name} · ${getTuningById(tuning).alias}`;

  return {
    score,
    title,
    meta,
    setScore,
    setTitle,
    commitScore,
    commitTitle,
    setMeta,
    commitMeta,
    undo,
    redo,
    canUndo,
    canRedo,
    tuning,
    tuningLabel,
    setTuning,
  };
}
