/**
 * 纯前端模式下的曲谱存储（localStorage）。
 *
 * 背景：GitHub Pages 只托管静态前端，没有 Rust 后端。若不兜底，
 * 「保存 / 加载曲谱」在线上必然失败，用户连最基本的「拼—听—存—取」都走不通。
 *
 * 取舍：这里不追求多端同步，只保证同一台设备同一浏览器里曲谱不丢。
 * 数据结构与后端 /api/v1/scores 返回的 Score 完全一致，将来接上后端可直接迁移。
 */

import type { NoteColumn, ScoreMeta } from "./types"
import { DEFAULT_TUNING, isTuningId, type TuningId } from "./tuning"

const STORAGE_KEY = "taiyin.scores.v1"

export interface StoredScore {
    id: string
    title: string
    notes: NoteColumn[]
    /**
     * 这首谱用的定弦。
     *
     * 必须跟谱走，不能只当全局偏好：同一条「五弦九徽」在正调与蕤宾调上差半个音，
     * 谱子不记定弦，隔天打开时定弦已经被换成别的，再往里加音就会按错误定弦反推，
     * 错得很隐蔽——简谱看着像对的，弹出来是另一个音。
     */
    tuning: TuningId
    /**
     * 谱面题跋（别名 / 解题 / 后记）。
     *
     * 本机存档与服务器返回的 `Score` **共用**这一个字段名：题跋是谱的内容，
     * 不是发布时才有的附加信息（与署名不同）。缺省 = 没写。
     */
    meta?: ScoreMeta
    created_at: string
    updated_at: string
    /**
     * 收藏数（热度）。纯前端模式下本地存储不追踪收藏，这一项恒为 0 / 缺省；
     * 加在这里只是为了与 `ScoreListItem` 共用排序逻辑时不报类型错。
     */
    favorites_count?: number
}

function storage(): Storage | null {
    if (typeof window === "undefined") return null
    try {
        // 隐私模式 / 禁用存储时 setItem 会抛错，先探测再使用
        const probe = "__taiyin_probe__"
        window.localStorage.setItem(probe, "1")
        window.localStorage.removeItem(probe)
        return window.localStorage
    } catch {
        return null
    }
}

function readAll(): StoredScore[] {
    const store = storage()
    if (!store) return []
    try {
        const raw = store.getItem(STORAGE_KEY)
        if (!raw) return []
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        // 旧存档没有 tuning 字段（早期版本按全局偏好推算音高）：
        // 一律补成当时的唯一可能值——正调，而不是丢掉整条记录。
        return (parsed as StoredScore[]).map((s) => ({
            ...s,
            tuning: isTuningId(s.tuning) ? s.tuning : DEFAULT_TUNING,
        }))
    } catch {
        return []
    }
}

function writeAll(list: StoredScore[]): void {
    const store = storage()
    if (!store) {
        throw new Error("浏览器不允许本地存储（可能处于隐私模式），曲谱无法保存")
    }
    store.setItem(STORAGE_KEY, JSON.stringify(list))
    invalidateSnapshot()
}

/* ── 订阅：组件用 useSyncExternalStore 读，曲谱增删改后自动重渲染 ── */

const EMPTY: StoredScore[] = []
const listeners = new Set<() => void>()
let snapshot: StoredScore[] | null = null

function invalidateSnapshot(): void {
    snapshot = null
    for (const listener of listeners) listener()
}

export function subscribeScores(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** 客户端快照（引用稳定，未变更时不会触发额外渲染）。 */
export function getScoresSnapshot(): StoredScore[] {
    if (typeof window === "undefined") return EMPTY
    snapshot ??= localListScores()
    return snapshot
}

/** 服务端/水合快照：永远空，避免 hydration 不一致。 */
export function getServerScoresSnapshot(): StoredScore[] {
    return EMPTY
}

/**
 * 本机曲谱的 id，**一律带 `local-` 前缀**。
 *
 * 前缀不是装饰，是这个文件对外唯一的类型标记：`page.tsx` 用它区分「服务器上的谱」
 * 与「只在这台机器上的谱」——带前缀的 id 不能发给后端（必 404），界面也不能说
 * 「已发布」、更不能给出 `?score=local-…` 这种打不开的分享链接（三处判断都读前缀）。
 *
 * 原先这里在 `crypto.randomUUID` 可用时返回**裸 UUID**，前缀只出现在兜底分支：
 * 于是那条约定在真实浏览器里从来没成立过，降级存本机之后工具栏仍然写着
 * 「已发布（公开）」（2026-12-04 复查）。生成端守住前缀，判断端才不靠猜。
 */
function newId(): string {
    const cryptoObj = globalThis.crypto as Crypto | undefined
    const tail =
        cryptoObj && typeof cryptoObj.randomUUID === "function"
            ? cryptoObj.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    return `local-${tail}`
}

/**
 * 题跋里是否有真内容。
 *
 * 三项全是空白 = 没写。不存空壳对象：否则「打开了编辑框又关掉」会留下
 * `{alias:"",annotation:"",postscript:""}`，与「从没写过」变成两种状态，
 * 导出时还要再判一次空。
 */
export function hasScoreMeta(meta: ScoreMeta | undefined): boolean {
    if (!meta) return false
    return Boolean(
        meta.alias?.trim() || meta.annotation?.trim() || meta.postscript?.trim(),
    )
}

export function localCreateScore(
    title: string,
    notes: NoteColumn[],
    tuning: TuningId = DEFAULT_TUNING,
    meta?: ScoreMeta,
): StoredScore {
    const now = new Date().toISOString()
    const score: StoredScore = {
        id: newId(),
        title: title.trim() || "未命名曲谱",
        notes,
        tuning: isTuningId(tuning) ? tuning : DEFAULT_TUNING,
        ...(hasScoreMeta(meta) ? { meta } : {}),
        created_at: now,
        updated_at: now,
    }
    const list = readAll()
    list.unshift(score)
    writeAll(list)
    return score
}

export function localListScores(): StoredScore[] {
    return readAll().sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

export function localGetScore(id: string): StoredScore {
    const found = readAll().find((s) => s.id === id)
    if (!found) throw new Error("曲谱不存在或已被删除")
    return found
}

export function localUpdateScore(
    id: string,
    data: { title?: string; notes?: NoteColumn[]; tuning?: TuningId; meta?: ScoreMeta },
): StoredScore {
    const list = readAll()
    const idx = list.findIndex((s) => s.id === id)
    if (idx < 0) throw new Error("曲谱不存在或已被删除")
    const prev = list[idx]
    const next: StoredScore = {
        ...prev,
        title: data.title !== undefined ? data.title.trim() || prev.title : prev.title,
        notes: data.notes ?? prev.notes,
        tuning: data.tuning !== undefined && isTuningId(data.tuning) ? data.tuning : prev.tuning,
        // 题跋整体替换（与服务器同一口径）：删空就是真的不要了。
        ...(data.meta !== undefined
            ? hasScoreMeta(data.meta)
                ? { meta: data.meta }
                : { meta: undefined }
            : {}),
        updated_at: new Date().toISOString(),
    }
    list[idx] = next
    writeAll(list)
    return next
}

export function localDeleteScore(id: string): void {
    const list = readAll().filter((s) => s.id !== id)
    writeAll(list)
}

/** 测试用：清空并让订阅者快照一起失效。 */
export function __resetLocalScoresForTests(): void {
    writeAll([])
}
