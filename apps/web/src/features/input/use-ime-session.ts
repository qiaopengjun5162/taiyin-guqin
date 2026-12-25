"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ime, useWasmInit } from "@/lib/client";

type Candidate = ime.Candidate;
type ImeCommand = ime.ImeCommand;
type ImeInit = ime.ImeInit;
type ImeSessionSnapshot = ime.ImeSessionSnapshot;
type NoteDraft = ime.NoteDraft;
type ValidationIssue = ime.ValidationIssue;

/**
 * 引擎未就绪时最多缓存的命令条数（设计 L553）。
 *
 * 超出时丢**最早**的、保留最近 16 条：等待期间用户还在打字，
 * 就绪后要重放的是此刻正在拼的这个字，而不是几十个按键前的那一下。
 */
export const IME_PENDING_LIMIT = 16;

export interface UseImeSessionOptions {
  /** 会话初始上下文（含编辑模式的 `editing` / `noteId`）。只在会话创建时读一次。 */
  init?: ImeInit;
  /** 宿主的提交回调：收到核心产出的 `NoteDraft`，由工作台决定追加还是替换、是否进撤销栈。 */
  onCommit: (draft: NoteDraft) => void;
}

export interface UseImeSessionResult {
  /** 当前会话快照；引擎未就绪、命令仍在排队时为 `null`。 */
  snapshot: ImeSessionSnapshot | null;
  /** 派发一条语义命令；未就绪时排队，就绪后按序重放。 */
  dispatch: (command: ImeCommand) => void;
  /** 当前状态的全部校验问题（含 `IME-REJECTED`）；未就绪时为空表。 */
  issues: ValidationIssue[];
  /** 按当前快照与已键入前缀取候选；未就绪或空前缀返回空表。 */
  candidates: (prefix: string) => Candidate[];
}

function enqueue(queue: ImeCommand[], command: ImeCommand): void {
  queue.push(command);
  if (queue.length > IME_PENDING_LIMIT) {
    queue.splice(0, queue.length - IME_PENDING_LIMIT);
  }
}

function deliver(update: ime.ImeUpdate, onCommit: (draft: NoteDraft) => void): void {
  // 目前 `ImeEffect` 只有 `Commit`；将来若加其它效果，这里会因访问 `noteDraft`
  // 编译失败，逼着补上分派，而不是静默漏掉新效果。
  for (const effect of update.effects) {
    onCommit(effect.noteDraft);
  }
}

function runQueued(
  base: ImeSessionSnapshot,
  commands: readonly ImeCommand[],
  onCommit: (draft: NoteDraft) => void,
): { snapshot: ImeSessionSnapshot; issues: ValidationIssue[] } {
  let snapshot = base;
  let issues = ime.validate(snapshot.state);
  for (const command of commands) {
    try {
      const update = ime.apply(snapshot, command);
      deliver(update, onCommit);
      snapshot = update.snapshot;
      issues = update.issues;
    } catch {
      // 重放发生在 effect 里，不能让异常冒泡到渲染；某条命令被核心拒绝时
      // 不改状态，继续重放后面的命令（与逐条实时派发的净效果一致的部分保留）。
    }
  }
  return { snapshot, issues };
}

/**
 * 输入法会话钩子（设计 2.2.2 E）—— 前端唯一持有会话快照的地方。
 *
 * ## 只持有与转发，不放规则
 *
 * 槽位推进、清理、成字、候选排序、校验全在 Rust（`ime` 命名空间）。
 * 这个钩子只做四件事：把 `ime.apply` 的 `Commit` 交给宿主 `onCommit`；
 * 把 `issues` 与候选查询暴露给组件；在 WASM 未就绪时缓存命令（上限 16 条）
 * 并在就绪后按序重放；组件卸载时丢弃队列。**不**解析文本、**不**判断完整性、
 * **不**写工作台历史（`NoteColumn` 的 id 与撤销栈由宿主决定）。
 *
 * ## 未就绪重放
 *
 * `ime.new` / `ime.apply` 在未就绪时抛 `ImeEngineNotReadyError`（设计 2.2.2 D）。
 * 这里不把它冒泡到渲染：`dispatch` 在快照尚未建立时把命令排入队列，
 * `useWasmInit` 状态变为就绪后由 effect 建会话并逐条重放，快照随之对齐。
 * 重放中核心的「拒绝」（如不可解析文本）不走异常，而是快照 `phase: Rejected`
 * 加 `issues` 里的 `IME-REJECTED`；由于不产生 `Commit`，调用方不会清掉输入串，
 * 用户能看见原因并继续编辑。契约错误（抛 `ImeCallError`）在重放里跳过该条、
 * 继续后续命令；实时 `dispatch` 则原样抛出，契约漂移应在调用方与测试里暴露。
 *
 * ## 生命周期
 *
 * `init` 只在会话创建时读一次（之后编辑替换走 `EditFrom` 命令）；
 * `onCommit` 每次渲染更新到 ref，重放与实时派发永远调最新回调；
 * StrictMode 的 effect 重复执行由 `snapshotRef` 守卫，不会建两次会话、不会重复提交。
 */
export function useImeSession({
  init,
  onCommit,
}: UseImeSessionOptions): UseImeSessionResult {
  const { state: wasmState } = useWasmInit();
  const [snapshot, setSnapshot] = useState<ImeSessionSnapshot | null>(null);
  const [issues, setIssues] = useState<ValidationIssue[]>([]);

  const snapshotRef = useRef<ImeSessionSnapshot | null>(null);
  const queueRef = useRef<ImeCommand[]>([]);
  const initRef = useRef(init);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const bootSession = useCallback((): ImeSessionSnapshot => {
    const base = ime.new(initRef.current);
    const pending = queueRef.current.splice(0);
    const next = runQueued(base, pending, onCommitRef.current);
    snapshotRef.current = next.snapshot;
    setSnapshot(next.snapshot);
    setIssues(next.issues);
    return next.snapshot;
  }, []);

  useEffect(() => {
    if (!ime.isImeReady()) return;
    if (snapshotRef.current !== null) return;
    bootSession();
  }, [wasmState, bootSession]);

  useEffect(
    () => () => {
      queueRef.current = [];
    },
    [],
  );

  const dispatch = useCallback((command: ImeCommand): void => {
    const current = snapshotRef.current;
    if (current === null) {
      enqueue(queueRef.current, command);
      return;
    }
    const update = ime.apply(current, command);
    deliver(update, onCommitRef.current);
    snapshotRef.current = update.snapshot;
    setSnapshot(update.snapshot);
    setIssues(update.issues);
  }, []);

  const candidates = useCallback((prefix: string): Candidate[] => {
    const current = snapshotRef.current;
    return current === null ? [] : ime.candidates(current, prefix);
  }, []);

  return { snapshot, dispatch, issues, candidates };
}
