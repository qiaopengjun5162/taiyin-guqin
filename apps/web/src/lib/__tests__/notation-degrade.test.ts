import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * 薄壳的**防御分支**：核心回的东西不合契约时，宁可整份不显示。
 *
 * 与 `notation.test.ts` 分两个文件：那边装真 WASM 测真结果，
 * 这里把引擎换成一个「会照着剧本胡说」的假货，专门测降级。
 * 两件事放在一个文件里做不到——真引擎只会说真话。
 */

// 返回类型必须写成 `string`：不写的话 `() => "{}"` 会被推成字面量类型 `"{}"`，
// 下面每一句 `engine.reply = () => <别的字符串>` 都会变成类型错误。
const engine = vi.hoisted((): { reply: () => string; throws: boolean } => ({
    reply: () => "{}",
    throws: false,
}))

vi.mock("@/lib/taiyin-wasm", () => ({
    getWasmSync: () => ({
        notation_place_pitches: () => {
            if (engine.throws) throw new Error("引擎还没起来")
            return engine.reply()
        },
    }),
}))

import { placePitches } from "@/lib/notation"

const GOOD = {
    offset: 5,
    keyOffset: 5,
    octaveOffset: 0,
    notes: [{ number: 1, octave: 0 }],
    issues: [],
}

beforeEach(() => {
    engine.reply = () => JSON.stringify(GOOD)
    engine.throws = false
})

describe("placePitches 的降级：契约被破坏时整份不显示", () => {
    it("引擎抛错（WASM 未就绪）时返回 null", () => {
        engine.throws = true
        expect(placePitches([60], 0)).toBeNull()
    })

    it("核心回的不是 JSON 时返回 null", () => {
        engine.reply = () => "<html>404</html>"
        expect(placePitches([60], 0)).toBeNull()
    })

    it("核心回 error 时返回 null", () => {
        engine.reply = () => JSON.stringify({ error: "请求体解析失败" })
        expect(placePitches([60], 0)).toBeNull()
    })

    it("字段缺失或类型不对时返回 null", () => {
        // 少了 offset：没有移调量的谱等于没标调
        engine.reply = () => JSON.stringify({ ...GOOD, offset: undefined })
        expect(placePitches([60], 0)).toBeNull()
        // notes 不是数组
        engine.reply = () => JSON.stringify({ ...GOOD, notes: "1 2 3" })
        expect(placePitches([60], 0)).toBeNull()
        // issues 不是数组
        engine.reply = () => JSON.stringify({ ...GOOD, issues: null })
        expect(placePitches([60], 0)).toBeNull()
    })

    it("notes 与输入不等长时返回 null——挪了位的谱比没有谱更坏", () => {
        // 核心若把表示不了的音剔掉，就会给出 2 个音对应 3 个输入
        engine.reply = () => JSON.stringify({ ...GOOD, notes: [{ number: 1, octave: 0 }] })
        expect(placePitches([60, 61, 62], 0)).toBeNull()
    })

    it("契约完好时原样返回，不吞字段", () => {
        const placed = placePitches([60], 0)
        expect(placed).toEqual(GOOD)
    })
})
