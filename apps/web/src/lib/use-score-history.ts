"use client";

import { useCallback, useState, type SetStateAction } from "react";
import type { NoteColumn, ScoreMeta } from "./types";

type Snapshot = {
  score: NoteColumn[];
  title: string;
  /**
   * 谱面题跋。放进快照而不是单独 `useState`：题跋是谱的内容，
   * 用户写了半句解题又撤回去，撤回该和撤回一个谱字一样生效。
   */
  meta: ScoreMeta;
};

type History = {
  past: Snapshot[];
  present: Snapshot;
  future: Snapshot[];
};

const MAX_HISTORY = 50;

function snapshotEq(a: Snapshot, b: Snapshot): boolean {
  return (
    a.title === b.title &&
    JSON.stringify(a.meta) === JSON.stringify(b.meta) &&
    JSON.stringify(a.score) === JSON.stringify(b.score)
  );
}

export function useScoreHistory(
  initialScore: NoteColumn[] = [],
  initialTitle = "未命名曲谱",
  initialMeta: ScoreMeta = {},
) {
  const [history, setHistory] = useState<History>({
    past: [],
    present: { score: initialScore, title: initialTitle, meta: initialMeta },
    future: [],
  });

  const setScore = useCallback((updater: SetStateAction<NoteColumn[]>) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        score:
          typeof updater === "function"
            ? (updater as (prev: NoteColumn[]) => NoteColumn[])(prev.present.score)
            : updater,
      },
    }));
  }, []);

  const setTitle = useCallback((title: string) => {
    setHistory((prev) => ({
      ...prev,
      present: { ...prev.present, title },
    }));
  }, []);

  /** 题跋的**非提交**写入：与 `setTitle` 一样，不压撤销栈（每次按键压一帧会把栈冲掉）。 */
  const setMeta = useCallback((meta: ScoreMeta) => {
    setHistory((prev) => ({
      ...prev,
      present: { ...prev.present, meta },
    }));
  }, []);

  const commitScore = useCallback((updater: SetStateAction<NoteColumn[]>) => {
    setHistory((prev) => {
      const nextScore =
        typeof updater === "function"
          ? (updater as (prev: NoteColumn[]) => NoteColumn[])(prev.present.score)
          : updater;
      const nextPresent = { ...prev.present, score: nextScore };
      if (snapshotEq(prev.present, nextPresent)) return prev;
      const newPast = [...prev.past, prev.present];
      if (newPast.length > MAX_HISTORY) {
        newPast.splice(1, 1);
      }
      return {
        past: newPast,
        present: nextPresent,
        future: [],
      };
    });
  }, []);

  const commitTitle = useCallback((title: string) => {
    setHistory((prev) => {
      const nextPresent = { ...prev.present, title };
      if (snapshotEq(prev.present, nextPresent)) return prev;
      const newPast = [...prev.past, prev.present];
      if (newPast.length > MAX_HISTORY) {
        newPast.splice(1, 1);
      }
      return {
        past: newPast,
        present: nextPresent,
        future: [],
      };
    });
  }, []);

  const commitMeta = useCallback((meta: ScoreMeta) => {
    setHistory((prev) => {
      const nextPresent = { ...prev.present, meta };
      if (snapshotEq(prev.present, nextPresent)) return prev;
      const newPast = [...prev.past, prev.present];
      if (newPast.length > MAX_HISTORY) {
        newPast.splice(1, 1);
      }
      return {
        past: newPast,
        present: nextPresent,
        future: [],
      };
    });
  }, []);

  const undo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
  }, []);

  const redo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, []);

  return {
    score: history.present.score,
    title: history.present.title,
    meta: history.present.meta,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    setScore,
    setTitle,
    setMeta,
    commitScore,
    commitTitle,
    commitMeta,
    undo,
    redo,
  };
}
