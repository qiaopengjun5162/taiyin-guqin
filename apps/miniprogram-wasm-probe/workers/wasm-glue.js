let wasm;

const cachedTextDecoder = (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }) : { decode: () => { throw Error('TextDecoder not available') } } );

if (typeof TextDecoder !== 'undefined') { cachedTextDecoder.decode(); };

let cachedUint8ArrayMemory0 = null;

function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let WASM_VECTOR_LEN = 0;

const cachedTextEncoder = (typeof TextEncoder !== 'undefined' ? new TextEncoder('utf-8') : { encode: () => { throw Error('TextEncoder not available') } } );

const encodeString = (typeof cachedTextEncoder.encodeInto === 'function'
    ? function (arg, view) {
    return cachedTextEncoder.encodeInto(arg, view);
}
    : function (arg, view) {
    const buf = cachedTextEncoder.encode(arg);
    view.set(buf);
    return {
        read: arg.length,
        written: buf.length
    };
});

function passStringToWasm0(arg, malloc, realloc) {

    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }

    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = encodeString(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}
/**
 * 输入 JSON: `{"input":"5 6 1 2 | 3 5 6 -"}`
 * 输出 JSON: `{"items":[{"kind":"note","number":5,"octave":0,"units":8,
 *   "duration":"四分","dotted":false,"raw":"5"},...],"units":[8,8,8,8]}`
 *
 * `units` 是「1/8 拍」为单位的时值（四分 = 8），与指法编排、切句同一口径。
 * @param {string} input_json
 * @returns {string}
 */
function parse_jianpu(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.parse_jianpu(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 只要时值单位（切句 / 编排用）：`{"input":"5 - 0_"}` → `{"units":[16,4]}`
 * @param {string} input_json
 * @returns {string}
 */
function get_jianpu_units(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.get_jianpu_units(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字 → 实际音高与简谱唱名 —— 物理模型只在 Rust 一份。
 *
 * 输入 JSON: `{"stringNumber":4,"toneType":"按","hui":9,"fenFraction":null,
 *   "tuning":"zhengdiao","concertPitch":440}`
 * 输出 JSON: `{"frequency":196.0,"jianpu":{"number":5,"octave":""}}`
 *
 * 推不出时两个字段都是 `null`——**不猜**。一个错的音高比没有音高更糟：
 * 没人会去核对，只会照着一个错音练。
 * @param {string} input_json
 * @returns {string}
 */
function jianzi_pitch(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.jianzi_pitch(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 琴面音位全览 —— 一次算完整块琴面。
 *
 * 输入 JSON: `{"kind":"按","tuning":"zhengdiao","concertPitch":440}`
 * 输出 JSON: `{"dots":[{"key":"按-0-1","kind":"按","stringIndex":0,
 *   "stringNumber":"一","hui":1,"ratio":0.125,"midi":48.0,"cents":0,
 *   "freq":130.81,"noteName":"C3"},...]}`
 *
 * 为什么整块一次算完而不是逐点调用：一块琴面是 189 个点
 * （散 7 + 按 91 + 泛 91）。逐点跨 WASM 要 189 次 JSON 往返，
 * 一次传完只需 1 次——而这张图是页面级渲染，不是热循环。
 * @param {string} input_json
 * @returns {string}
 */
function board_dots(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.board_dots(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 整页电子谱面识别 —— 切分 + 逐格模板匹配。
 *
 * 输入 JSON: `{"index":{...template_index.json...},"width":W,"height":H,"luma":[...]}`
 * 输出 JSON: `{"cells":[{"row":0,"col":0,"rect":{"y0":..,"y1":..,"x0":..,"x1":..},
 *   "m":{"name":"hui_7","text":"七","distance":12.3,"margin":5.1}}]}`
 *
 * 索引从外面传而不是编进 WASM：模板索引 1.4MB，塞进 WASM 会让首屏包
 * 从 450K 涨到 1.9MB。算法只有一份（本模块），索引各取所需。
 *
 * `luma` 是明文数组而不是 base64：调用方本来就有一份 `Uint8Array`，
 * 再编码一次只是多一次拷贝。大图（1000×800）走 JSON 约 800KB 文本，
 * 可接受——识别是用户主动点的一次性操作，不是热循环。
 * @param {string} input_json
 * @returns {string}
 */
function recognize_sheet(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.recognize_sheet(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 单字识别 —— 一整张图（已转灰度）→ 最近邻模板。
 *
 * 输入 JSON: `{"index":{...},"width":W,"height":H,"luma":[...]}`
 * 输出 JSON: `{"match":{"name":"..","text":"..","distance":..,"margin":..}}`
 * 或 `{"match":null}`。
 *
 * 与 `recognize_sheet` 共用同一套 `normalize_gray` + `match_pixels`——
 * 迁移前浏览器端的 `recognizeLuma` 是这套算法的第三份副本。
 * 跟弹评分 —— 把「谱上要求弹的」与「实际听到的」对上，判哪里准、哪里错。
 *
 * 输入 JSON: `{"expected":[...],"detected":[...],"options":{...}}`
 * 输出 JSON: `JudgeResult`（含逐音 verdict、matched/missed/extra、
 * pitchOkRatio、offset、passed、summary）
 *
 * 评分标准（50 音分容差、0.8 通过线、漏 2 个）在核心的 `JudgeOptions` 里，
 * 那些数是**产品对「弹得怎么样」的定义**，不是实现细节。
 * @param {string} input_json
 * @returns {string}
 */
function judge_take(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.judge_take(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 采样流切音 —— 音量台阶 + 静音断续（不看音高跳变）。
 *
 * 输入 JSON: `{"samples":[{"t":..,"freq":..,"clarity":..,"rms":..}],"segment":{...}}`
 * 输出 JSON: `{"notes":[{"start":..,"freq":..,"duration":..}]}`
 *
 * 不按音高切，是因为同弦相邻两徽只差一百音分，按音高切会把一个音判成两个。
 * @param {string} input_json
 * @returns {string}
 */
function segment_notes(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.segment_notes(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 旋律播放排程 —— 音符序列 → 「什么时候、响多久、什么频率」。
 *
 * 输入 JSON: `{"notes":[...],"beatMs":600,"concertPitch":440,"tuning":"zhengdiao"}`
 * 输出 JSON: `{"schedule":[{"start":0,"duration":0.6,"freq":130.8,"toneType":"散","slide":null}]}`
 *
 * 只管事件生成，不管 Web Audio：`AudioContext` / `setTimeout` / 振荡器接线
 * 留在前端，那些是浏览器设施，不是领域知识。
 *
 * 两条容易错、且错了听不出来的规则都在核心里：
 * ① 减字优先、简谱兜底（否则「散挑三」弹出 C4 而琴上三弦是 F2）
 * ② 同声（带合）两音同时响（否则听感变成「弹一下、再弹一下」）
 * @param {string} input_json
 * @returns {string}
 */
function build_schedule(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.build_schedule(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 简谱数字 + 八度 → MIDI 号（1=F，八度 0 的「1」= F2 = 41）。
 *
 * 输入 JSON: `{"number":"5","octave":""}` → 输出 `{"midi":48}`
 * @param {string} input_json
 * @returns {string}
 */
function jianpu_to_midi(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.jianpu_to_midi(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 基频检测（自相关法）—— 古琴调音与跟弹。
 *
 * 输入 JSON: `{"samples":[...],"sampleRate":44100,"minFreq":55,"maxFreq":1200}`
 * 输出 JSON: `{"freq":65.41,"clarity":0.98,"rms":0.21}`（判不出时 `freq` 为 null）
 *
 * 每 80ms 读一帧、2048 采样，单次约 1.8ms——不是热到必须留在 JS 的路径。
 * @param {string} input_json
 * @returns {string}
 */
function detect_pitch(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.detect_pitch(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * @param {string} input_json
 * @returns {string}
 */
function recognize_single(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.recognize_single(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 整页切分（不匹配模板）—— 供只想要字格位置的场景使用。
 *
 * 输入 JSON: `{"width":W,"height":H,"luma":[...]}`
 * 输出 JSON: `{"rows":[[{"y0":..,"y1":..,"x0":..,"x1":..}]]}`
 * @param {string} input_json
 * @returns {string}
 */
function segment_sheet(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.segment_sheet(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字释义 —— 把谱字读成人话，文案只在 Rust 一份。
 *
 * 输入 JSON: `{"state":{"toneType":"按","leftFinger":"大","hui":"九",
 *   "rightAction":"勹","stringNumber":"四"},"tuning":"zhengdiao","concertPitch":440}`
 * 输出 JSON: `{"complete":true,"summary":"按音 · 左手大指按于四弦九徽，右手中指勾",
 *   "parts":[{"label":"音色","text":"…"}],"pitchHint":"简谱 5 · 正调推定","missing":[]}`
 *
 * 文案放核心里，是为了让网页、小程序、App 读出**同一句话**——
 * 两处说法不一，用户只会怀疑自己记错了。
 * @param {string} input_json
 * @returns {string}
 */
function explain_jianzi(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.explain_jianzi(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 拖动时的连续位置取音（不吸附到整徽）。
 *
 * 输入 JSON: `{"stringIndex":3,"ratio":0.42,"kind":"按","tuning":"zhengdiao"}`
 * 输出 JSON: `{"dot":{...}}`；算不出时 `{"dot":null}`。
 * @param {string} input_json
 * @returns {string}
 */
function board_dot_at(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.board_dot_at(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 按拍号切分小节 —— 返回**边界**，不返回音符。
 *
 * 输入 JSON: `{"units":[8,8,8,8,8,8,8,8],"beatsPerBar":4}`
 * 输出 JSON: `{"bars":[{"startIndex":0,"count":4},{"startIndex":4,"count":4}]}`
 *
 * `units` 是「1/8 拍」为单位的时值（四分 = 8），与指法编排、切句同一口径。
 * 传边界而不是音符，是因为核心不该知道前端的 `NoteColumn` 有哪些字段
 * （简谱、歌词、编辑态那些与切分无关）。
 * @param {string} input_json
 * @returns {string}
 */
function group_into_bars(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.group_into_bars(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 拍号标签 → 每小节拍数。`"6/8"` 返回 6（不是 3，与节拍器语义一致）。
 * @param {string} label
 * @returns {number}
 */
function beats_per_bar_from_label(label) {
    const ptr0 = passStringToWasm0(label, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.beats_per_bar_from_label(ptr0, len0);
    return ret;
}

/**
 * 左手指法查表 —— 减字偏旁 → `{name, note}`。
 *
 * 迁移前前端 `jianzi-explain.ts` 里另有一张 `LEFT_FINGERS` 表，
 * 注释写着「改这里的名称时别忘了核心那边」。两张表必然漂：
 * 一边改了另一边不知道，同一个「跪」在两处解释不同。
 * @param {string} finger
 * @returns {string}
 */
function left_finger_info(finger) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(finger, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.left_finger_info(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 右手指法查表 —— `{name, finger, direction, note}`。
 *
 * `direction` 是「内 / 外」：内 = 朝自己身体一侧，外 = 离身一侧。
 * 前端再把它口语化成「向身 / 离身」——那属于文案，留在前端。
 * @param {string} action
 * @returns {string}
 */
function right_action_info(action) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(action, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.right_action_info(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 谱字检索键 —— 迁移前 `score-concordance.ts` 与 `glyph-inventory.ts`
 * 各有一份 `signature()`，现在只有这一处定义。
 *
 * 输入 JSON: `{"state":{...},"ignoreString":false}`
 * 输出 JSON: `{"key":"按|大指|九|六分|-|勾|四"}`；拼字未完时 `{"key":null}`。
 * @param {string} input_json
 * @returns {string}
 */
function jianzi_signature(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.jianzi_signature(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 谱例溯源 —— 这个字在哪些曲子里出现过。
 *
 * 输入 JSON: `{"target":{...},"scores":[{"notes":[...],"phrases":[{"start":0,"end":3}]}],"limit":24}`
 * 输出 JSON: `{"hits":[{"score_index":0,"note_index":3,"phrase_index":1,"kind":"exact"}]}`
 *
 * 回的是**下标**而不是音符：核心不知道前端的 `NoteColumn` 里还有简谱、
 * 歌词、编辑态那些字段。
 * @param {string} input_json
 * @returns {string}
 */
function find_concordance(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.find_concordance(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 拼音 → 减字部件查询（输入法候选）。
 *
 * 输入 JSON: `{"prefix":"da"}` → 输出 `{"candidates":["大","丁"]}`
 *
 * **前缀匹配**：`d` 会连带命中 `da` / `dang` 等更长键。
 * 迁移时一度把它当精确匹配写，测试立刻抓到了——见 `error-ledger` L-026。
 * @param {string} input_json
 * @returns {string}
 */
function lookup_pinyin(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.lookup_pinyin(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 候选音位的短标签 —— 两行小字 + 读屏全称。
 *
 * 输入 JSON: `{"state":{"toneType":"散","rightAction":"勹","stringNumber":"一"}}`
 * 输出 JSON: `{"primary":"一弦 · 散","secondary":"中指勾","full":"散音，一弦，右手中指勾"}`
 *
 * 与 `explain_jianzi` 同一批指法表：短标签与完整读法不可能说法不一。
 * @param {string} input_json
 * @returns {string}
 */
function short_caption(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.short_caption(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 徽位 + 分位的位置描述（供前端同步渲染路径复用同一套文案）。
 *
 * 输入：`{"hui":"七","fen":"六分"}`；输出：`"七徽六分 · 七徽与八徽之间，过七徽 6 成"`
 * @param {string} input_json
 * @returns {string}
 */
function describe_hui_position(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.describe_hui_position(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 编排结果的一句话文案（「已编排：少 3 次换弦、少 2 次音色切换」）。
 *
 * 输入：`{"stats":…,"greedy_stats":…,"identical_to_greedy":…,"phrases":[…]}`；
 * 输出：裸文本（前端不再自己拼措辞——网页 / 小程序 / App 必须说同一句话）。
 * @param {string} input_json
 * @returns {string}
 */
function describe_arrangement(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.describe_arrangement(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 校验减字状态。入参 `{"state":…}`。
 * @param {string} input_json
 * @returns {string}
 */
function ime_validate(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ime_validate(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 渲染决策。入参 `{"state":…}`。
 * @param {string} input_json
 * @returns {string}
 */
function ime_render_plan(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ime_render_plan(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 输入法配置（槽位链 / 允许值 / 标签）。无入参。
 * @returns {string}
 */
function ime_config() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.ime_config();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_export_0.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}
/**
 * 减字谱 / 简谱 → 标准 MIDI 文件（SMF format 0）字节。
 *
 * 输入 JSON: `{"notes":[{"jianpuNumber":"5","duration":"四分","jianzi":{...},
 * "lyric":null}],"options":{"title":"","bpm":60,"beatsPerBar":4,"tuning":"zhengdiao"}}`
 * 输出：`Uint8Array`（`Vec<u8>` 由 wasm-bindgen 直接映射）。
 *
 * 出错时**抛异常**而不是返回空字节：空字节也写得成 `.mid`，
 * 用户只会看到「打不开」，看不出是时值名错了还是定弦名错了。
 * @param {string} input_json
 * @returns {Uint8Array}
 */
function encode_midi(input_json) {
    const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.encode_midi(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

let cachedFloat32ArrayMemory0 = null;

function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}
/**
 * 浮点采样 → 16-bit PCM WAV 字节。
 *
 * 这是本文件里唯一**不走 JSON** 的导出：WAV 的输入就是几百 KB 到几十 MB 的
 * 采样数组，套一层 JSON 会让数字逐个变成十进制字符串，体积翻几倍、还得
 * 在 JS 里先拼一个大字符串——把该省的都省掉了。`&[f32]` 由 wasm-bindgen
 * 映射成 `Float32Array`，只搬一次内存。
 *
 * 参数：
 * - `samples`：**声道优先**排布（第 c 声道占 `[c*frames, (c+1)*frames)`），
 *   即 `AudioBuffer` 各声道数据首尾相接。
 * - `channels`：声道数（≥ 1）。
 * - `sample_rate`：采样率（Hz）。
 *
 * 帧数不传，由 `samples.len() / channels` 推出——少一个参数就少一种
 * 「头里的帧数和实际数据对不上」的错法。
 *
 * 出错时**抛异常**而不是返回空字节：空字节也写得成 `.wav`，
 * 用户只会看到「打不开」。
 * @param {Float32Array} samples
 * @param {number} channels
 * @param {number} sample_rate
 * @returns {Uint8Array}
 */
function encode_wav(samples, channels, sample_rate) {
    const ptr0 = passArrayF32ToWasm0(samples, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.encode_wav(ptr0, len0, channels, sample_rate);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

/**
 * 曲谱 → 纯文本对照谱（简谱 / 减字 / 歌词 / 减字码）。
 *
 * 输入 JSON：`{"notes":[{"jianpuNumber":"5","jianpuOctave":"","duration":"四分",
 * "jianpuDot":false,"lyric":null,"jianzi":{...}}],
 * "options":{"title":"","tuning":"","beatsPerBar":4,"codes":["st1",null],
 * "annotateRhythm":true,"alias":"","annotation":"","postscript":""}}`
 * 输出：**纯文本**（不是 JSON 包一层字符串）——它就是文件内容本身，
 * 套一层引号只会让调用方多一次 parse。
 *
 * 出错时抛异常：时值名不在表里时宁可报错，也不要往文件里写 `undefined`。
 * @param {string} input_json
 * @returns {string}
 */
function format_score_text(input_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.format_score_text(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 印刷段头要写的字。
 *
 * 输入：`{"titles":[null,"入慢"]}`
 * 输出：`{"headings":["一","二、入慢"]}`
 *
 * 屏幕上的段头只写段名；纸上的谱要带段号。段号由核心顺次算（同一张编号表），
 * 前端不另抄一份「一二三」——否则纸上写「三」、导出文本写「四」时没人会发现。
 * @param {string} input_json
 * @returns {string}
 */
function score_section_headings(input_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.score_section_headings(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 曲谱 → 结构化中间层（JSON）：每音同时带减字指法与音高节奏，外加小节 / 分段结构。
 *
 * 输入与 `format_score_text` 同形（notes + options）；输出是 pretty JSON 文档
 * （schemaVersion=1，含 meta / lossy / sections / bars / notes）。
 * 有损项写进 `lossy` 数组并带理由（`id`、`lianmei`），不无声吞掉。
 *
 * 既有文本 / MIDI / 图片等出口不受影响——这是并行出口。
 * @param {string} input_json
 * @returns {string}
 */
function format_score_structured(input_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.format_score_structured(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 结构化中间层读回：JSON 进、`{meta, notes}` 出（notes 与前端 `NoteColumn` 同形）。
 *
 * 供「导出 → 读回」往返校验与后续导入方使用。版本不符、`index` 跳号、
 * 时值名不在表里都报错，不静默丢音。
 * @param {string} input_json
 * @returns {string}
 */
function parse_structured_json(input_json) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.parse_structured_json(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * 输出 JSON: `{"candidates": [{"score": 150, "note": {...}}]}`
 * @param {string} input_json
 * @returns {string}
 */
function translate_jianpu_to_jianzi(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.translate_jianpu_to_jianzi(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 分句的一句话文案；只有一句时返回空串（短曲不硬标「第 1 句」）。
 *
 * 输入：`{"phrases":[…]}`；输出：裸文本或空串。
 * @param {string} input_json
 * @returns {string}
 */
function describe_phrases(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.describe_phrases(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 5 个谱面结构记号及其释义。
 * @returns {string}
 */
function structure_marks() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.structure_marks();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * 减字状态 → 字体可渲染的减字文本（「大九勾四」）。
 *
 * 输入 JSON: `{"state":{"toneType":"按","leftFinger":"大","hui":"九",
 *   "rightAction":"勹","stringNumber":"四"}}`
 * 输出 JSON: `"大九勾四"`
 *
 * 序列化顺序就是字体连字规则：分数在前、内折记号在后、吟猱挂字尾。
 * 网页 / 小程序 / App 必须拼出同一个字，否则用户会以为「这个字坏了」。
 * @param {string} input_json
 * @returns {string}
 */
function jianzi_to_text(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.jianzi_to_text(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 谱字 → 单音。只有简单形式能压回单音，复杂形式返回 `{"error":...}`。
 *
 * 输入 JSON: `{"puzi": <Puzi JSON>}`；输出：`{"note": <GuqinNote>}` 或 `{"error": "..."}`。
 * @param {string} input_json
 * @returns {string}
 */
function puzi_to_note(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.puzi_to_note(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 曲谱里四种谱字形式各有多少。旧谱全部落 simple；出现其它三种才说明真用了新模型。
 *
 * 输入 JSON: `GuqinScore`；输出：`{"total","simple","cuochuo","annotation","standalone"}`。
 * @param {string} input_json
 * @returns {string}
 */
function score_puzi_summary(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.score_puzi_summary(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字文本 → 状态。解析不出完整减字时返回 `null`。
 *
 * 输入 JSON: `{"text":"大九勾四"}`；输出：状态对象或 `null`。
 * @param {string} input_json
 * @returns {string}
 */
function parse_jianzi_text(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.parse_jianzi_text(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 新建输入会话。入参 `{"toneType"?,"rhythmMode"?,"editing"?,"noteId"?}`。
 * @param {string} input_json
 * @returns {string}
 */
function ime_new(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ime_new(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 应用一条输入命令。入参 `{"snapshot":…,"command":…}`。
 * @param {string} input_json
 * @returns {string}
 */
function ime_apply(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ime_apply(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 查询候选。入参 `{"snapshot":…,"prefix":"…"}`。
 * @param {string} input_json
 * @returns {string}
 */
function ime_candidates(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.ime_candidates(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 本周范围（周一起算）。输入 `{"date":"2026-12-03"}`，
 * 输出 `{"from":"2026-11-30","to":"2026-12-06"}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_week_range(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_week_range(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 本月范围。输入 `{"date":"2026-12-03"}`，
 * 输出 `{"from":"2026-12-01","to":"2026-12-31"}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_month_range(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_month_range(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 区间汇总：总时长、练习天数、条目数、按曲目聚合（降序）。
 * 输入 `{"entries":[…],"from":"2026-11-30","to":"2026-12-06"}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_summarize(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_summarize(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 合练档位（取更慢的那句）。输入 `{"bestA":1,"bestB":0.7,"fallback":0.6}`
 * → `{"tempo":0.7}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_join_tempo(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_join_tempo(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 已到原速的句数。输入 `{"keys":[…],"progress":{…}}` → `{"count":2}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_cleared_count(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_cleared_count(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 下一句还没到原速的谱面下标。输入同上 → `{"index":1}` / `{"index":null}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_next_uncleared_index(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_next_uncleared_index(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 卡点句（练过、未到原速，最慢的在前）。输入 `{"keys":[…],"progress":{…},"limit":3}`
 * → `{"points":[{"index":1,"best":0.6},…]}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_sticking_points(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_sticking_points(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 连续练习天数。输入 `{"entries":[…],"today":"2026-12-03"}` → `{"days":3}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_streak_days(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_streak_days(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 逐日条带（缺记录的日子也占位）。
 * 输入 `{"entries":[…],"today":"2026-12-03","days":14}` → `{"cells":[…]}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_recent_days(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_recent_days(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 上次练习距今天数：`{"days":0}` = 今天练过，`{"days":null}` = 还没练过。
 * @param {string} input_json
 * @returns {string}
 */
function practice_last_gap_days(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_last_gap_days(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 档梯 `{"ladder":[0.5,0.6,0.7,0.8,0.9,1.0]}`。前端的按钮表与它对照，不另抄一份。
 * @returns {string}
 */
function practice_tempo_ladder() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.practice_tempo_ladder();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * 是否已到原速。输入 `{"tempo":0.99}` → `{"cleared":false}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_is_cleared(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_is_cleared(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 下一档。输入 `{"tempo":0.75}` → `{"tempo":0.8}`；顶档以上 → `{"tempo":null}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_next_tempo(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_next_tempo(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 吸附到最近档位。输入 `{"tempo":0.74}` → `{"tempo":0.7}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_nearest_tempo(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_nearest_tempo(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 一份谱的进度键。输入 `{"scoreId":null,"title":"花非花","noteCount":12}`
 * → `{"key":"local|花非花|12"}`。
 * @param {string} input_json
 * @returns {string}
 */
function practice_score_progress_key(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_score_progress_key(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 记一条成绩（只升不降）。输入 `{"prevBest":0.8,"tempo":0.9}`
 * → `{"changed":true,"best":0.9}`；没升档时 `changed:false` 且 `best` 是原值。
 * @param {string} input_json
 * @returns {string}
 */
function practice_record_tempo(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.practice_record_tempo(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 将一串简谱音符批量翻译为候选减字。
 *
 * 输入 JSON: `{"notes": [{"number": 5, "octave": 0}], "tuning": "ruibin"?}`
 * 输出 JSON: `{"candidates_per_note": [[...], [...]]}`
 * @param {string} input_json
 * @returns {string}
 */
function translate_jianpu_sequence_to_jianzi(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.translate_jianpu_sequence_to_jianzi(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 把一首「外来谱」的绝对音高搬进 1=F 简谱网格（转谱的第一段）。
 *
 * 输入 JSON: `{"pitches": [60, 62, 64], "fifths": 0}`
 * 输出 JSON: `{"offset": 5, "keyOffset": 5, "octaveOffset": 0,
 *             "notes": [{"number": 1, "octave": 0}, null],
 *             "issues": [{"index": 1, "midi": 61, "reason": "chromatic"}]}`
 *
 * `notes` 与 `pitches` **等长**：表示不了的音是 `null`，不是被剔掉——
 * 时值与歌词都靠下标对齐，压缩一个音会让后面全部错位一格。
 * @param {string} input_json
 * @returns {string}
 */
function notation_place_pitches(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.notation_place_pitches(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 各音色的连打槽位顺序，供客户端渲染输入提示。
 *
 * 输出 JSON: `{"散":["rightAction","stringNumber","structureMark"],"泛":[...],"按":[...]}`
 * @returns {string}
 */
function get_rapid_slots() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.get_rapid_slots();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * 联袂成组归一化 —— 清掉删除/插入后不成立的联袂关系。
 *
 * 输入 JSON: `{"notes":[{"id":"a","lianmei":{"kind":"同声","headId":"a"}}]}`
 * 输出 JSON: `{"notes":[...],"changed":false}`
 *
 * `changed == false` 时调用方应沿用原数组引用：渲染路径每帧都会跑它，
 * 每次返回新数组会让 React 认为谱面一直在变。
 * @param {string} input_json
 * @returns {string}
 */
function normalize_lianmei(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.normalize_lianmei(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 解析所有成立的联袂组。输入 `{"notes":[...]}` → `{"groups":[...]}`。
 * @param {string} input_json
 * @returns {string}
 */
function lianmei_groups(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.lianmei_groups(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 判定两个频率的关系（同度 / 八度 / 不合）。
 *
 * 输入 JSON: `{"freqA":440.0,"freqB":880.0}` → `{"relation":"八度"}`
 * @param {string} input_json
 * @returns {string}
 */
function lianmei_relation(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.lianmei_relation(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 四种联袂指法的元数据（提示语、成员数、是否允许八度）。
 * @returns {string}
 */
function get_lianmei_options() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.get_lianmei_options();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * 成组：把组首起的若干后续音连成一组。
 *
 * 输入 JSON: `{"notes":[...],"headIndex":0,"kind":"同声","memberCount":1}`
 * 输出 JSON: `{"notes":[...],"changed":true}`
 *
 * 越界时不硬凑（`changed=false`），调用方据此沿用原数组引用。
 * @param {string} input_json
 * @returns {string}
 */
function link_lianmei(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.link_lianmei(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 解组：解除该下标所在的一整组联袂。
 *
 * 输入 JSON: `{"notes":[...],"index":0}` → `{"notes":[...],"changed":true}`
 * @param {string} input_json
 * @returns {string}
 */
function clear_lianmei(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.clear_lianmei(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 简谱字符串解析 —— 纯字符串转结构，逻辑只在 Rust 一份。
 *
 * 时值名 + 附点 → 拍数。**前端 `durationToBeats` 的唯一实现。**
 *
 * 输入 JSON: `{"duration":"八分","dotted":true}`
 * 输出 JSON: `{"beats":0.75}`；时值名不认识时 `{"beats":null,"error":"..."}`
 *
 * 为什么做成单个小函数而不是塞进 `parse_jianpu`：渲染路径每画一个音都要
 * 问一次「这个音占几拍」（画小节线、算慢练时长、导出的对照谱），
 * 走整段简谱解析会慢一个数量级。这个函数只做一次查表。
 * @param {string} input_json
 * @returns {string}
 */
function duration_to_beats(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.duration_to_beats(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 把 MusicXML 文本解析成绝对音高序列 + 时值 + 对齐下标 + issues。
 *
 * 输入 JSON: `{"source": "<score-partwise>…</score-partwise>"}`
 * 成功：`{ok:true, fifths, timeSignature, divisions, events, pitches, pitchesToSource, warnings}`
 * 语义拒绝：`{ok:false, fatal:{code,reason,message,location}}`
 * @param {string} input_json
 * @returns {string}
 */
function notation_import_musicxml(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.notation_import_musicxml(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 整段简谱的**全局指法编排**（Viterbi 动态规划）。
 *
 * 输入 JSON: `{"notes": [{"number": 5, "octave": 0}], "tuning": "ruibin"?}`
 * 输出 JSON:
 * `{"candidates_per_note": [[...]], "selections": [0, 0, null], "total_cost": 1234,
 *   "stats": {...}, "greedy_stats": {...}, "identical_to_greedy": false,
 *   "phrases": [{"index":0,"start":0,"end":11,"note_count":12,"stats":{...}}],
 *   "unplaced": [{"index":2,"number":1,"octave":-1,"reason":"target_octave_unreachable"}]}`
 *
 * `unplaced` 是 `selections` 里每个 `None` 的解释，与它们一一对应。
 * ⚠️ `unplaced[].index` 是**传进来的 `notes` 下标**，不是原曲下标：调用方通常
 * 已经把归位失败的音滤掉了。要指回原谱得自己映射回去，这里不猜——
 * 猜错一步，归因就指向另一个音，而那条归因看起来完全可信。
 *
 * 与 `translate_jianpu_sequence_to_jianzi` 的区别：那一版逐音贪心，只跟前一个音
 * 比远近；这一版把整句当一条路径求全局最优，牺牲个别音的单音舒适度，
 * 换取整句少换把、少跨弦。两个字段（候选 / 选中）出自同一次计算，
 * 前端照单全收，不需要按索引去猜另一份数据。
 *
 * `stats` / `greedy_stats` 是同一段简谱两条路径的活动量（换弦、同指挪位、
 * 技法切换），界面据此把「编排到底省了什么」说成琴人能懂的话；
 * `identical_to_greedy` 让界面在没有改善时不必硬夸。
 *
 * `phrases` 是按气口切出来的乐句（前一个音留了两拍及以上即为一处气口），
 * 逐句带上 `start` / `end`（**输入数组**的下标，含两端）、音数与活动量。
 * 长曲一句一句练，界面据此标出「第几句」以及哪一句最赶。
 * @param {string} input_json
 * @returns {string}
 */
function arrange_jianpu_sequence_to_jianzi(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.arrange_jianpu_sequence_to_jianzi(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 按时值切句 —— 谱面画「第 N 句」、按句循环慢练都要用同一组句界。
 *
 * 输入 JSON: `{"units": [8, 8, 16, 8]}`，单位是 1/8 拍（四分 = 8、二分 = 16），
 * `null` 表示这个音没给时值（按「没有气口」处理）。
 * 输出 JSON: `{"phrases": [{"start": 0, "end": 2}, {"start": 3, "end": 3}]}`，
 * 下标取自入参、两端都含。
 *
 * 为什么单独导出一个函数，而不是让前端自己按 `时值 >= 两拍` 切：阈值在
 * [`crate::jianpu::phrase_ranges`] 里，前端抄一份就会各自漂——谱面上分了 5 句、
 * 编排按 4 句算，用户点「第 3 句」练到的却是别的地方，而且没有任何地方会报错。
 * 这里只做切分，不跑编排：画一条分隔线不该先算一遍最优指法。
 * @param {string} input_json
 * @returns {string}
 */
function split_phrases_to_json(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.split_phrases_to_json(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字字典（字全表）—— 返回经筛选 / 搜索后的减字目录。
 *
 * 输入 JSON: `{"tone":"","left":"","action":"","string":"","query":""}`（各字段均可省略）。
 * 输出 JSON: `{"total":50,"entries":[{id,state,note?,common,searchText},...]}`。
 *
 * 字典数据与筛选 / 搜索逻辑全部在 Rust（`jianzi_dictionary` 模块），
 * 前端仅负责把结果渲染成卡片与试听。
 * @param {string} input_json
 * @returns {string}
 */
function get_jianzi_dictionary(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.get_jianzi_dictionary(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字字频统计 —— 给一首曲谱的减字，统计每个字出现次数、占比与写法变体。
 *
 * 输入 JSON: `{"notes":[{toneType,leftFinger,hui,fen,slide,rightAction,stringNumber},...]}`
 * 输出 JSON: `{"total":N,"rows":[{id,label,count,ratio,toneType,...,leftVariants,actionVariants},...]}`
 *
 * 按归一化字形聚合：名/夕、食/亻、省写（乚/勹/木/丁…）都会合并为同一减字，
 * 对应 LiberWord「系统自动合并所有标注」「每个字有多少变体」。
 * @param {string} input_json
 * @returns {string}
 */
function analyze_jianzi_frequency(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.analyze_jianzi_frequency(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 减字写法变体对照表 —— 返回 `[{canonical, variants, note}, ...]` JSON。
 * @returns {string}
 */
function get_jianzi_variant_groups() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.get_jianzi_variant_groups();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * 批量编码 —— 把一串减字压成码（如 `ad9g4`），供导出文本谱与按码检索。
 *
 * 输入 JSON: `{"notes": [{"toneType":"散","rightAction":"勾","stringNumber":"三", ...}]}`
 * 输出 JSON: `{"codes": ["sg3", null, ...]}`（不完整的字给 null，不让整批失败）
 * @param {string} input_json
 * @returns {string}
 */
function encode_jianzi_batch(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.encode_jianzi_batch(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 批量解码 —— 把整段粘回来的文本（码 + 简谱 + 减字 + 小节线混排）收回成减字。
 *
 * 输入 JSON: `{"text": "ad9g4 sg3 | st5"}`
 * 输出 JSON: `{"total":3,"ok":2,"failed":1,"entries":[{"code","state","error"}]}`
 *
 * 这是「导出 → 再导入」闭环的另一半：码能整段粘回来变成曲谱，
 * 才真的是一份可搬运的存档。切词与解码都在 Rust，前端只管渲染与建列。
 * @param {string} input_json
 * @returns {string}
 */
function decode_jianzi_batch(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.decode_jianzi_batch(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

/**
 * 连打解析 —— 键盘逐键输入的核心文法，逻辑只在 Rust 这一份。
 *
 * 输入 JSON: `{"input":"djg4","tone":"按","force":false}`
 * 输出 JSON: `{"state":{...},"consumed":4,"complete":true,"tokens":[...],"nextSlot":null}`
 *
 * 网页、小程序、App 都调同一个函数：码表与回溯逻辑不再各写一份。
 * @param {string} input_json
 * @returns {string}
 */
function parse_rapid_input(input_json) {
    let deferred2_0;
    let deferred2_1;
    try {
        const ptr0 = passStringToWasm0(input_json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.parse_rapid_input(ptr0, len0);
        deferred2_0 = ret[0];
        deferred2_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
    }
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);

            } catch (e) {
                if (module.headers.get('Content-Type') != 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else {
                    throw e;
                }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);

    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };

        } else {
            return instance;
        }
    }
}

function __wbg_get_imports() {
    const imports = {};
    imports.wbg = {};
    imports.wbg.__wbindgen_error_new = function(arg0, arg1) {
        const ret = new Error(getStringFromWasm0(arg0, arg1));
        return ret;
    };
    imports.wbg.__wbindgen_init_externref_table = function() {
        const table = wasm.__wbindgen_export_0;
        const offset = table.grow(4);
        table.set(0, undefined);
        table.set(offset + 0, undefined);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
        ;
    };

    return imports;
}

function __wbg_init_memory(imports, memory) {

}

function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    __wbg_init.__wbindgen_wasm_module = module;
    cachedFloat32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;


    wasm.__wbindgen_start();
    return wasm;
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (typeof module !== 'undefined') {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();

    __wbg_init_memory(imports);

    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }

    const instance = new WebAssembly.Instance(module, imports);

    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (typeof module_or_path !== 'undefined') {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (typeof module_or_path === 'undefined') {
        module_or_path = null /* 小程序不走 fetch 加载 */;
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    __wbg_init_memory(imports);

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}


// ── 由 scripts/build-worker.mjs 生成，勿手改 ──
module.exports = {
  parse_jianpu,
  get_jianpu_units,
  jianzi_pitch,
  board_dots,
  recognize_sheet,
  judge_take,
  segment_notes,
  build_schedule,
  jianpu_to_midi,
  detect_pitch,
  recognize_single,
  segment_sheet,
  explain_jianzi,
  board_dot_at,
  group_into_bars,
  beats_per_bar_from_label,
  left_finger_info,
  right_action_info,
  jianzi_signature,
  find_concordance,
  lookup_pinyin,
  short_caption,
  describe_hui_position,
  describe_arrangement,
  ime_validate,
  ime_render_plan,
  ime_config,
  encode_midi,
  encode_wav,
  format_score_text,
  score_section_headings,
  format_score_structured,
  parse_structured_json,
  translate_jianpu_to_jianzi,
  describe_phrases,
  structure_marks,
  jianzi_to_text,
  puzi_to_note,
  score_puzi_summary,
  parse_jianzi_text,
  ime_new,
  ime_apply,
  ime_candidates,
  practice_week_range,
  practice_month_range,
  practice_summarize,
  practice_join_tempo,
  practice_cleared_count,
  practice_next_uncleared_index,
  practice_sticking_points,
  practice_streak_days,
  practice_recent_days,
  practice_last_gap_days,
  practice_tempo_ladder,
  practice_is_cleared,
  practice_next_tempo,
  practice_nearest_tempo,
  practice_score_progress_key,
  practice_record_tempo,
  translate_jianpu_sequence_to_jianzi,
  notation_place_pitches,
  get_rapid_slots,
  normalize_lianmei,
  lianmei_groups,
  lianmei_relation,
  get_lianmei_options,
  link_lianmei,
  clear_lianmei,
  duration_to_beats,
  notation_import_musicxml,
  arrange_jianpu_sequence_to_jianzi,
  split_phrases_to_json,
  get_jianzi_dictionary,
  analyze_jianzi_frequency,
  get_jianzi_variant_groups,
  encode_jianzi_batch,
  decode_jianzi_batch,
  parse_rapid_input,
  initSync,
  init: __wbg_init,
  // 以下三个是 wasm-bindgen 的内部钩子，给 WXWebAssembly 加载路径用：
  // get_imports 拿 import 对象 → instantiate 之后 finalize_init 收尾。
  __wbg_get_imports,
  __wbg_init_memory,
  __wbg_finalize_init,
};
