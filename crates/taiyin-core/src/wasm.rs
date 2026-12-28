//! WASM 桥接模块 —— 前端通过 wasm-pack 导入。
//!
//! 策略：JSON 字符串输入/输出桥接。避免将 Rust 复杂枚举直接映射到 JS 类型，
//! 而是接受/返回 JSON 字符串，使用 serde_json 做转换。

use wasm_bindgen::prelude::*;

fn json_error(e: &impl std::fmt::Display) -> String {
    serde_json::json!({"error": e.to_string()}).to_string()
}

/// 将简谱音符翻译为候选减字。
///
/// 输入 JSON: `{"number": 5, "octave": 0, "tuning": "ruibin"?}`
#[derive(serde::Deserialize)]
struct TranslateRequest {
    number: u8,
    octave: i8,
    #[serde(default)]
    tuning: Option<crate::jianpu::Tuning>,
}

#[derive(serde::Deserialize)]
struct SequenceRequest {
    notes: Vec<crate::jianpu::JianpuNote>,
    #[serde(default)]
    tuning: Option<crate::jianpu::Tuning>,
}

/// 输出 JSON: `{"candidates": [{"score": 150, "note": {...}}]}`
#[wasm_bindgen]
pub fn translate_jianpu_to_jianzi(input_json: &str) -> String {
    let req: TranslateRequest = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&e),
    };
    let note = crate::jianpu::JianpuNote::new(req.number, req.octave);
    let tuning = req.tuning.unwrap_or(crate::jianpu::Tuning::ZhengDiao);
    let candidates = crate::jianpu::translate_jianpu(note, tuning);
    serde_json::json!({ "candidates": candidates }).to_string()
}

/// 将一串简谱音符批量翻译为候选减字。
///
/// 输入 JSON: `{"notes": [{"number": 5, "octave": 0}], "tuning": "ruibin"?}`
/// 输出 JSON: `{"candidates_per_note": [[...], [...]]}`
#[wasm_bindgen]
pub fn translate_jianpu_sequence_to_jianzi(input_json: &str) -> String {
    let req: SequenceRequest = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&e),
    };
    let tuning = req.tuning.unwrap_or(crate::jianpu::Tuning::ZhengDiao);
    let result = crate::jianpu::translate_jianpu_sequence(&req.notes, tuning);
    serde_json::json!({ "candidates_per_note": result }).to_string()
}

/// 把一首「外来谱」的绝对音高搬进 1=F 简谱网格（转谱的第一段）。
///
/// 输入 JSON: `{"pitches": [60, 62, 64], "fifths": 0}`
/// 输出 JSON: `{"offset": 5, "keyOffset": 5, "octaveOffset": 0,
///             "notes": [{"number": 1, "octave": 0}, null],
///             "issues": [{"index": 1, "midi": 61, "reason": "chromatic"}]}`
///
/// `notes` 与 `pitches` **等长**：表示不了的音是 `null`，不是被剔掉——
/// 时值与歌词都靠下标对齐，压缩一个音会让后面全部错位一格。
#[wasm_bindgen]
pub fn notation_place_pitches(input_json: &str) -> String {
    match crate::notation::place_json(input_json) {
        Ok(out) => out,
        Err(e) => json_error(&e),
    }
}

/// 把 MusicXML 文本解析成绝对音高序列 + 时值 + 对齐下标 + issues。
///
/// 输入 JSON: `{"source": "<score-partwise>…</score-partwise>"}`
/// 成功：`{ok:true, fifths, timeSignature, divisions, events, pitches, pitchesToSource, warnings}`
/// 语义拒绝：`{ok:false, fatal:{code,reason,message,location}}`
#[wasm_bindgen]
pub fn notation_import_musicxml(input_json: &str) -> String {
    crate::musicxml::import_request_json(input_json)
}

/// 整段简谱的**全局指法编排**（Viterbi 动态规划）。
///
/// 输入 JSON: `{"notes": [{"number": 5, "octave": 0}], "tuning": "ruibin"?}`
/// 输出 JSON:
/// `{"candidates_per_note": [[...]], "selections": [0, 0, null], "total_cost": 1234,
///   "stats": {...}, "greedy_stats": {...}, "identical_to_greedy": false,
///   "phrases": [{"index":0,"start":0,"end":11,"note_count":12,"stats":{...}}],
///   "unplaced": [{"index":2,"number":1,"octave":-1,"reason":"target_octave_unreachable"}]}`
///
/// `unplaced` 是 `selections` 里每个 `None` 的解释，与它们一一对应。
/// ⚠️ `unplaced[].index` 是**传进来的 `notes` 下标**，不是原曲下标：调用方通常
/// 已经把归位失败的音滤掉了。要指回原谱得自己映射回去，这里不猜——
/// 猜错一步，归因就指向另一个音，而那条归因看起来完全可信。
///
/// 与 `translate_jianpu_sequence_to_jianzi` 的区别：那一版逐音贪心，只跟前一个音
/// 比远近；这一版把整句当一条路径求全局最优，牺牲个别音的单音舒适度，
/// 换取整句少换把、少跨弦。两个字段（候选 / 选中）出自同一次计算，
/// 前端照单全收，不需要按索引去猜另一份数据。
///
/// `stats` / `greedy_stats` 是同一段简谱两条路径的活动量（换弦、同指挪位、
/// 技法切换），界面据此把「编排到底省了什么」说成琴人能懂的话；
/// `identical_to_greedy` 让界面在没有改善时不必硬夸。
///
/// `phrases` 是按气口切出来的乐句（前一个音留了两拍及以上即为一处气口），
/// 逐句带上 `start` / `end`（**输入数组**的下标，含两端）、音数与活动量。
/// 长曲一句一句练，界面据此标出「第几句」以及哪一句最赶。
#[wasm_bindgen]
pub fn arrange_jianpu_sequence_to_jianzi(input_json: &str) -> String {
    let req: SequenceRequest = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&e),
    };
    let tuning = req.tuning.unwrap_or(crate::jianpu::Tuning::ZhengDiao);
    let arrangement = crate::jianpu::arrange_sequence(&req.notes, tuning);
    serde_json::json!({
        "candidates_per_note": arrangement.candidates_per_note,
        "selections": arrangement.selections,
        "total_cost": arrangement.total_cost,
        "stats": arrangement.stats,
        "greedy_stats": arrangement.greedy_stats,
        "identical_to_greedy": arrangement.identical_to_greedy,
        "phrases": arrangement.phrases,
        "unplaced": arrangement.unplaced,
    })
    .to_string()
}

/// 按时值切句 —— 谱面画「第 N 句」、按句循环慢练都要用同一组句界。
///
/// 输入 JSON: `{"units": [8, 8, 16, 8]}`，单位是 1/8 拍（四分 = 8、二分 = 16），
/// `null` 表示这个音没给时值（按「没有气口」处理）。
/// 输出 JSON: `{"phrases": [{"start": 0, "end": 2}, {"start": 3, "end": 3}]}`，
/// 下标取自入参、两端都含。
///
/// 为什么单独导出一个函数，而不是让前端自己按 `时值 >= 两拍` 切：阈值在
/// [`crate::jianpu::phrase_ranges`] 里，前端抄一份就会各自漂——谱面上分了 5 句、
/// 编排按 4 句算，用户点「第 3 句」练到的却是别的地方，而且没有任何地方会报错。
/// 这里只做切分，不跑编排：画一条分隔线不该先算一遍最优指法。
#[wasm_bindgen]
pub fn split_phrases_to_json(input_json: &str) -> String {
    #[derive(serde::Deserialize)]
    struct PhraseRequest {
        units: Vec<Option<u32>>,
    }
    let req: PhraseRequest = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&e),
    };
    let phrases: Vec<serde_json::Value> = crate::jianpu::phrase_ranges(&req.units)
        .into_iter()
        .map(|(start, end)| serde_json::json!({ "start": start, "end": end }))
        .collect();
    serde_json::json!({ "phrases": phrases }).to_string()
}

/// 减字字典（字全表）—— 返回经筛选 / 搜索后的减字目录。
///
/// 输入 JSON: `{"tone":"","left":"","action":"","string":"","query":""}`（各字段均可省略）。
/// 输出 JSON: `{"total":50,"entries":[{id,state,note?,common,searchText},...]}`。
///
/// 字典数据与筛选 / 搜索逻辑全部在 Rust（`jianzi_dictionary` 模块），
/// 前端仅负责把结果渲染成卡片与试听。
#[wasm_bindgen]
pub fn get_jianzi_dictionary(input_json: &str) -> String {
    match crate::jianzi_dictionary::get_jianzi_dictionary_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 减字字频统计 —— 给一首曲谱的减字，统计每个字出现次数、占比与写法变体。
///
/// 输入 JSON: `{"notes":[{toneType,leftFinger,hui,fen,slide,rightAction,stringNumber},...]}`
/// 输出 JSON: `{"total":N,"rows":[{id,label,count,ratio,toneType,...,leftVariants,actionVariants},...]}`
///
/// 按归一化字形聚合：名/夕、食/亻、省写（乚/勹/木/丁…）都会合并为同一减字，
/// 对应 LiberWord「系统自动合并所有标注」「每个字有多少变体」。
#[wasm_bindgen]
pub fn analyze_jianzi_frequency(input_json: &str) -> String {
    match crate::jianzi_stats::get_jianzi_frequency_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 减字写法变体对照表 —— 返回 `[{canonical, variants, note}, ...]` JSON。
#[wasm_bindgen]
pub fn get_jianzi_variant_groups() -> String {
    crate::jianzi_stats::get_jianzi_variant_groups_json()
}

/// 批量编码 —— 把一串减字压成码（如 `ad9g4`），供导出文本谱与按码检索。
///
/// 输入 JSON: `{"notes": [{"toneType":"散","rightAction":"勾","stringNumber":"三", ...}]}`
/// 输出 JSON: `{"codes": ["sg3", null, ...]}`（不完整的字给 null，不让整批失败）
#[wasm_bindgen]
pub fn encode_jianzi_batch(input_json: &str) -> String {
    match crate::jianzi_code::encode_batch_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 批量解码 —— 把整段粘回来的文本（码 + 简谱 + 减字 + 小节线混排）收回成减字。
///
/// 输入 JSON: `{"text": "ad9g4 sg3 | st5"}`
/// 输出 JSON: `{"total":3,"ok":2,"failed":1,"entries":[{"code","state","error"}]}`
///
/// 这是「导出 → 再导入」闭环的另一半：码能整段粘回来变成曲谱，
/// 才真的是一份可搬运的存档。切词与解码都在 Rust，前端只管渲染与建列。
#[wasm_bindgen]
pub fn decode_jianzi_batch(input_json: &str) -> String {
    match crate::jianzi_code::decode_batch_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 连打解析 —— 键盘逐键输入的核心文法，逻辑只在 Rust 这一份。
///
/// 输入 JSON: `{"input":"djg4","tone":"按","force":false}`
/// 输出 JSON: `{"state":{...},"consumed":4,"complete":true,"tokens":[...],"nextSlot":null}`
///
/// 网页、小程序、App 都调同一个函数：码表与回溯逻辑不再各写一份。
#[wasm_bindgen]
pub fn parse_rapid_input(input_json: &str) -> String {
    crate::jianzi_rapid::parse_rapid_input_json(input_json)
}

/// 各音色的连打槽位顺序，供客户端渲染输入提示。
///
/// 输出 JSON: `{"散":["rightAction","stringNumber","structureMark"],"泛":[...],"按":[...]}`
#[wasm_bindgen]
pub fn get_rapid_slots() -> String {
    crate::jianzi_rapid::slots_json().to_string()
}

/// 联袂成组归一化 —— 清掉删除/插入后不成立的联袂关系。
///
/// 输入 JSON: `{"notes":[{"id":"a","lianmei":{"kind":"同声","headId":"a"}}]}`
/// 输出 JSON: `{"notes":[...],"changed":false}`
///
/// `changed == false` 时调用方应沿用原数组引用：渲染路径每帧都会跑它，
/// 每次返回新数组会让 React 认为谱面一直在变。
#[wasm_bindgen]
pub fn normalize_lianmei(input_json: &str) -> String {
    match crate::lianmei::normalize_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 解析所有成立的联袂组。输入 `{"notes":[...]}` → `{"groups":[...]}`。
#[wasm_bindgen]
pub fn lianmei_groups(input_json: &str) -> String {
    match crate::lianmei::groups_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 判定两个频率的关系（同度 / 八度 / 不合）。
///
/// 输入 JSON: `{"freqA":440.0,"freqB":880.0}` → `{"relation":"八度"}`
#[wasm_bindgen]
pub fn lianmei_relation(input_json: &str) -> String {
    match crate::lianmei::relation_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 四种联袂指法的元数据（提示语、成员数、是否允许八度）。
#[wasm_bindgen]
pub fn get_lianmei_options() -> String {
    crate::lianmei::options_json()
}

/// 成组：把组首起的若干后续音连成一组。
///
/// 输入 JSON: `{"notes":[...],"headIndex":0,"kind":"同声","memberCount":1}`
/// 输出 JSON: `{"notes":[...],"changed":true}`
///
/// 越界时不硬凑（`changed=false`），调用方据此沿用原数组引用。
#[wasm_bindgen]
pub fn link_lianmei(input_json: &str) -> String {
    match crate::lianmei::link_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 解组：解除该下标所在的一整组联袂。
///
/// 输入 JSON: `{"notes":[...],"index":0}` → `{"notes":[...],"changed":true}`
#[wasm_bindgen]
pub fn clear_lianmei(input_json: &str) -> String {
    match crate::lianmei::clear_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 联袂导入自动识别 —— 只给候选，不自动成组（ADR-0004）。
///
/// 输入 JSON: `{"notes":[{"id":"a","toneType":"按","stringNumber":4,"freq":196.0}]}`
/// 输出 JSON: `{"candidates":[{kind,headIndex,memberIndexes,relation,confidence,reason}]}`
///
/// 频率由调用方按定弦算好传入；候选确认后走 `link_lianmei` 成组。
#[wasm_bindgen]
pub fn detect_lianmei_candidates(input_json: &str) -> String {
    match crate::lianmei::detect_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 旋律法检查 —— 音区比例 / 腔音密度 / 指法可弹性，只警告不改谱。
///
/// 输入 JSON: `{"notes":[{"duration":"四分","jianpuDot":false,
///   "jianzi":{"toneType":"按","leftFinger":"大","hui":"九","slide":"吟",
///   "rightAction":"挑","stringNumber":"三"}}]}`
/// （弦序汉字与阿拉伯数字都认，与前端 `JianziState` 同形。）
/// 输出 JSON: `{"noteCount":…,"registers":[{register,count,percent,
///   targetPercent}],"cavityCount":…,"pressedCount":…,"cavityPercent":…,
///   "warnings":[{kind,noteIndex,message}],"caveat":"…"}`
/// `caveat` 随数据一起走：比例是教学经验值，展示时必须带上。
#[wasm_bindgen]
pub fn analyze_melody(input_json: &str) -> String {
    match crate::melody::analyze_melody_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 徽分按音分析 —— 特殊徽分不自动校正，只报告偏差与可能解释。
///
/// 输入 JSON: `{"stringNumber":2,"hui":8,"fenFraction":0.3,
///   "tuning":"zhengdiao","material":"steel"}`（tuning 为 pitch 层 id，
///   material 为 steel/silk/unknown，均可缺省。）
/// 输出 JSON: camelCase 报告，`suggestedCorrection` 恒为 `null`。
#[wasm_bindgen]
pub fn analyze_huifen(input_json: &str) -> String {
    match crate::huifen::analyze_huifen_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 谱面批注 —— 打谱体悟挂谱字、随导出带出，只记录不改谱。
///
/// 输入 JSON: `{"noteCount":…, "title":"…", "annotations":
///   [{"noteIndex":0,"kind":"reason|lineage|alternative|note",
///     "text":"…","author":"…"}]}`
/// 输出 JSON: `{"count":…, "groups":[{noteIndex, annotations}],
///   "markdown":"…"}`；空正文/越界序号返回指名错误。
#[wasm_bindgen]
pub fn format_annotations(input_json: &str) -> String {
    match crate::annotation::format_annotations_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 简谱字符串解析 —— 纯字符串转结构，逻辑只在 Rust 一份。
///
/// 时值名 + 附点 → 拍数。**前端 `durationToBeats` 的唯一实现。**
///
/// 输入 JSON: `{"duration":"八分","dotted":true}`
/// 输出 JSON: `{"beats":0.75}`；时值名不认识时 `{"beats":null,"error":"..."}`
///
/// 为什么做成单个小函数而不是塞进 `parse_jianpu`：渲染路径每画一个音都要
/// 问一次「这个音占几拍」（画小节线、算慢练时长、导出的对照谱），
/// 走整段简谱解析会慢一个数量级。这个函数只做一次查表。
#[wasm_bindgen]
pub fn duration_to_beats(input_json: &str) -> String {
    #[derive(serde::Deserialize)]
    struct Request {
        duration: String,
        #[serde(default)]
        dotted: bool,
    }
    let req: Request = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&e),
    };
    match crate::jianpu_parse::duration_to_beats(&req.duration, req.dotted) {
        Some(beats) => serde_json::json!({ "beats": beats }).to_string(),
        None => serde_json::json!({
            "beats": serde_json::Value::Null,
            "error": format!("未知时值名：{}（可用：全 二分 四分 八分 十六分）", req.duration),
        })
        .to_string(),
    }
}

/// 输入 JSON: `{"input":"5 6 1 2 | 3 5 6 -"}`
/// 输出 JSON: `{"items":[{"kind":"note","number":5,"octave":0,"units":8,
///   "duration":"四分","dotted":false,"raw":"5"},...],"units":[8,8,8,8]}`
///
/// `units` 是「1/8 拍」为单位的时值（四分 = 8），与指法编排、切句同一口径。
#[wasm_bindgen]
pub fn parse_jianpu(input_json: &str) -> String {
    match crate::jianpu_parse::parse_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 只要时值单位（切句 / 编排用）：`{"input":"5 - 0_"}` → `{"units":[16,4]}`
#[wasm_bindgen]
pub fn get_jianpu_units(input_json: &str) -> String {
    match crate::jianpu_parse::units_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 减字 → 实际音高与简谱唱名 —— 物理模型只在 Rust 一份。
///
/// 输入 JSON: `{"stringNumber":4,"toneType":"按","hui":9,"fenFraction":null,
///   "tuning":"zhengdiao","concertPitch":440}`
/// 输出 JSON: `{"frequency":196.0,"jianpu":{"number":5,"octave":""}}`
///
/// 推不出时两个字段都是 `null`——**不猜**。一个错的音高比没有音高更糟：
/// 没人会去核对，只会照着一个错音练。
#[wasm_bindgen]
pub fn jianzi_pitch(input_json: &str) -> String {
    match crate::pitch::frequency_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 琴面音位全览 —— 一次算完整块琴面。
///
/// 输入 JSON: `{"kind":"按","tuning":"zhengdiao","concertPitch":440}`
/// 输出 JSON: `{"dots":[{"key":"按-0-1","kind":"按","stringIndex":0,
///   "stringNumber":"一","hui":1,"ratio":0.125,"midi":48.0,"cents":0,
///   "freq":130.81,"noteName":"C3"},...]}`
///
/// 为什么整块一次算完而不是逐点调用：一块琴面是 189 个点
/// （散 7 + 按 91 + 泛 91）。逐点跨 WASM 要 189 次 JSON 往返，
/// 一次传完只需 1 次——而这张图是页面级渲染，不是热循环。
#[wasm_bindgen]
pub fn board_dots(input_json: &str) -> String {
    match crate::board::board_dots_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 拖动时的连续位置取音（不吸附到整徽）。
///
/// 输入 JSON: `{"stringIndex":3,"ratio":0.42,"kind":"按","tuning":"zhengdiao"}`
/// 输出 JSON: `{"dot":{...}}`；算不出时 `{"dot":null}`。
#[wasm_bindgen]
pub fn board_dot_at(input_json: &str) -> String {
    match crate::board::board_dot_at_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 按拍号切分小节 —— 返回**边界**，不返回音符。
///
/// 输入 JSON: `{"units":[8,8,8,8,8,8,8,8],"beatsPerBar":4}`
/// 输出 JSON: `{"bars":[{"startIndex":0,"count":4},{"startIndex":4,"count":4}]}`
///
/// `units` 是「1/8 拍」为单位的时值（四分 = 8），与指法编排、切句同一口径。
/// 传边界而不是音符，是因为核心不该知道前端的 `NoteColumn` 有哪些字段
/// （简谱、歌词、编辑态那些与切分无关）。
#[wasm_bindgen]
pub fn group_into_bars(input_json: &str) -> String {
    match crate::bars::group_into_bars_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 拍号标签 → 每小节拍数。`"6/8"` 返回 6（不是 3，与节拍器语义一致）。
#[wasm_bindgen]
pub fn beats_per_bar_from_label(label: &str) -> f64 {
    crate::bars::beats_per_bar_from_label(label)
}

/// 左手指法查表 —— 减字偏旁 → `{name, note}`。
///
/// 迁移前前端 `jianzi-explain.ts` 里另有一张 `LEFT_FINGERS` 表，
/// 注释写着「改这里的名称时别忘了核心那边」。两张表必然漂：
/// 一边改了另一边不知道，同一个「跪」在两处解释不同。
#[wasm_bindgen]
pub fn left_finger_info(finger: &str) -> String {
    match crate::explain::left_finger(finger) {
        Some((name, note)) => serde_json::json!({ "name": name, "note": note }).to_string(),
        None => serde_json::json!({ "name": null }).to_string(),
    }
}

/// 右手指法查表 —— `{name, finger, direction, note}`。
///
/// `direction` 是「内 / 外」：内 = 朝自己身体一侧，外 = 离身一侧。
/// 前端再把它口语化成「向身 / 离身」——那属于文案，留在前端。
#[wasm_bindgen]
pub fn right_action_info(action: &str) -> String {
    match crate::explain::right_action(action) {
        Some(a) => serde_json::to_string(&a).unwrap_or_else(|e| json_error(&e.to_string())),
        None => "null".to_string(),
    }
}

/// 谱字检索键 —— 迁移前 `score-concordance.ts` 与 `glyph-inventory.ts`
/// 各有一份 `signature()`，现在只有这一处定义。
///
/// 输入 JSON: `{"state":{...},"ignoreString":false}`
/// 输出 JSON: `{"key":"按|大指|九|六分|-|勾|四"}`；拼字未完时 `{"key":null}`。
#[wasm_bindgen]
pub fn jianzi_signature(input_json: &str) -> String {
    match crate::concordance::jianzi_signature_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 谱例溯源 —— 这个字在哪些曲子里出现过。
///
/// 输入 JSON: `{"target":{...},"scores":[{"notes":[...],"phrases":[{"start":0,"end":3}]}],"limit":24}`
/// 输出 JSON: `{"hits":[{"score_index":0,"note_index":3,"phrase_index":1,"kind":"exact"}]}`
///
/// 回的是**下标**而不是音符：核心不知道前端的 `NoteColumn` 里还有简谱、
/// 歌词、编辑态那些字段。
#[wasm_bindgen]
pub fn find_concordance(input_json: &str) -> String {
    match crate::concordance::find_concordance_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 拼音 → 减字部件查询（输入法候选）。
///
/// 输入 JSON: `{"prefix":"da"}` → 输出 `{"candidates":["大","丁"]}`
///
/// **前缀匹配**：`d` 会连带命中 `da` / `dang` 等更长键。
/// 迁移时一度把它当精确匹配写，测试立刻抓到了——见 `error-ledger` L-026。
#[wasm_bindgen]
pub fn lookup_pinyin(input_json: &str) -> String {
    match crate::pinyin::lookup_pinyin_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 整页电子谱面识别 —— 切分 + 逐格模板匹配。
///
/// 输入 JSON: `{"index":{...template_index.json...},"width":W,"height":H,"luma":[...]}`
/// 输出 JSON: `{"cells":[{"row":0,"col":0,"rect":{"y0":..,"y1":..,"x0":..,"x1":..},
///   "m":{"name":"hui_7","text":"七","distance":12.3,"margin":5.1}}]}`
///
/// 索引从外面传而不是编进 WASM：模板索引 1.4MB，塞进 WASM 会让首屏包
/// 从 450K 涨到 1.9MB。算法只有一份（本模块），索引各取所需。
///
/// `luma` 是明文数组而不是 base64：调用方本来就有一份 `Uint8Array`，
/// 再编码一次只是多一次拷贝。大图（1000×800）走 JSON 约 800KB 文本，
/// 可接受——识别是用户主动点的一次性操作，不是热循环。
#[wasm_bindgen]
pub fn recognize_sheet(input_json: &str) -> String {
    #[derive(serde::Deserialize)]
    struct Request {
        index: String,
        width: usize,
        height: usize,
        luma: Vec<u8>,
    }
    let req: Request = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&format!("请求体解析失败：{e}")),
    };
    let index = match crate::sheet::parse_index(&req.index) {
        Ok(i) => i,
        Err(e) => return json_error(&e),
    };
    let cells = crate::sheet::recognize_sheet_cells(&index, req.width, req.height, &req.luma);
    serde_json::json!({ "cells": cells }).to_string()
}

/// 单字识别 —— 一整张图（已转灰度）→ 最近邻模板。
///
/// 输入 JSON: `{"index":{...},"width":W,"height":H,"luma":[...]}`
/// 输出 JSON: `{"match":{"name":"..","text":"..","distance":..,"margin":..}}`
/// 或 `{"match":null}`。
///
/// 与 `recognize_sheet` 共用同一套 `normalize_gray` + `match_pixels`——
/// 迁移前浏览器端的 `recognizeLuma` 是这套算法的第三份副本。
/// 跟弹评分 —— 把「谱上要求弹的」与「实际听到的」对上，判哪里准、哪里错。
///
/// 输入 JSON: `{"expected":[...],"detected":[...],"options":{...}}`
/// 输出 JSON: `JudgeResult`（含逐音 verdict、matched/missed/extra、
/// pitchOkRatio、offset、passed、summary）
///
/// 评分标准（50 音分容差、0.8 通过线、漏 2 个）在核心的 `JudgeOptions` 里，
/// 那些数是**产品对「弹得怎么样」的定义**，不是实现细节。
#[wasm_bindgen]
pub fn judge_take(input_json: &str) -> String {
    match crate::play_along::judge_take_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 采样流切音 —— 音量台阶 + 静音断续（不看音高跳变）。
///
/// 输入 JSON: `{"samples":[{"t":..,"freq":..,"clarity":..,"rms":..}],"segment":{...}}`
/// 输出 JSON: `{"notes":[{"start":..,"freq":..,"duration":..}]}`
///
/// 不按音高切，是因为同弦相邻两徽只差一百音分，按音高切会把一个音判成两个。
#[wasm_bindgen]
pub fn segment_notes(input_json: &str) -> String {
    match crate::play_along::segment_notes_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 旋律播放排程 —— 音符序列 → 「什么时候、响多久、什么频率」。
///
/// 输入 JSON: `{"notes":[...],"beatMs":600,"concertPitch":440,"tuning":"zhengdiao"}`
/// 输出 JSON: `{"schedule":[{"start":0,"duration":0.6,"freq":130.8,"toneType":"散","slide":null}]}`
///
/// 只管事件生成，不管 Web Audio：`AudioContext` / `setTimeout` / 振荡器接线
/// 留在前端，那些是浏览器设施，不是领域知识。
///
/// 两条容易错、且错了听不出来的规则都在核心里：
/// ① 减字优先、简谱兜底（否则「散挑三」弹出 C4 而琴上三弦是 F2）
/// ② 同声（带合）两音同时响（否则听感变成「弹一下、再弹一下」）
#[wasm_bindgen]
pub fn build_schedule(input_json: &str) -> String {
    match crate::playback::build_schedule_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 简谱数字 + 八度 → MIDI 号（1=F，八度 0 的「1」= F2 = 41）。
///
/// 输入 JSON: `{"number":"5","octave":""}` → 输出 `{"midi":48}`
#[wasm_bindgen]
pub fn jianpu_to_midi(input_json: &str) -> String {
    match crate::playback::jianpu_to_midi_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 基频检测（自相关法）—— 古琴调音与跟弹。
///
/// 输入 JSON: `{"samples":[...],"sampleRate":44100,"minFreq":55,"maxFreq":1200}`
/// 输出 JSON: `{"freq":65.41,"clarity":0.98,"rms":0.21}`（判不出时 `freq` 为 null）
///
/// 每 80ms 读一帧、2048 采样，单次约 1.8ms——不是热到必须留在 JS 的路径。
#[wasm_bindgen]
pub fn detect_pitch(input_json: &str) -> String {
    match crate::pitch_detect::detect_pitch_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

#[wasm_bindgen]
pub fn recognize_single(input_json: &str) -> String {
    #[derive(serde::Deserialize)]
    struct Request {
        index: String,
        width: usize,
        height: usize,
        luma: Vec<u8>,
    }
    let req: Request = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&format!("请求体解析失败：{e}")),
    };
    let index = match crate::sheet::parse_index(&req.index) {
        Ok(i) => i,
        Err(e) => return json_error(&e),
    };
    let size = if index.size == 0 {
        crate::sheet::SIZE
    } else {
        index.size
    };
    let query = crate::sheet::normalize_gray(req.width, req.height, &req.luma, size);
    let m = crate::sheet::match_pixels(&index, &query);
    serde_json::json!({ "match": m }).to_string()
}

/// 整页切分（不匹配模板）—— 供只想要字格位置的场景使用。
///
/// 输入 JSON: `{"width":W,"height":H,"luma":[...]}`
/// 输出 JSON: `{"rows":[[{"y0":..,"y1":..,"x0":..,"x1":..}]]}`
#[wasm_bindgen]
pub fn segment_sheet(input_json: &str) -> String {
    #[derive(serde::Deserialize)]
    struct Request {
        width: usize,
        height: usize,
        luma: Vec<u8>,
    }
    let req: Request = match serde_json::from_str(input_json) {
        Ok(r) => r,
        Err(e) => return json_error(&format!("请求体解析失败：{e}")),
    };
    let rows = crate::sheet::segment_sheet(req.width, req.height, &req.luma);
    serde_json::json!({ "rows": rows }).to_string()
}

/// 减字释义 —— 把谱字读成人话，文案只在 Rust 一份。
///
/// 输入 JSON: `{"state":{"toneType":"按","leftFinger":"大","hui":"九",
///   "rightAction":"勹","stringNumber":"四"},"tuning":"zhengdiao","concertPitch":440}`
/// 输出 JSON: `{"complete":true,"summary":"按音 · 左手大指按于四弦九徽，右手中指勾",
///   "parts":[{"label":"音色","text":"…"}],"pitchHint":"简谱 5 · 正调推定","missing":[]}`
///
/// 文案放核心里，是为了让网页、小程序、App 读出**同一句话**——
/// 两处说法不一，用户只会怀疑自己记错了。
#[wasm_bindgen]
pub fn explain_jianzi(input_json: &str) -> String {
    match crate::explain::explain_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 候选音位的短标签 —— 两行小字 + 读屏全称。
///
/// 输入 JSON: `{"state":{"toneType":"散","rightAction":"勹","stringNumber":"一"}}`
/// 输出 JSON: `{"primary":"一弦 · 散","secondary":"中指勾","full":"散音，一弦，右手中指勾"}`
///
/// 与 `explain_jianzi` 同一批指法表：短标签与完整读法不可能说法不一。
#[wasm_bindgen]
pub fn short_caption(input_json: &str) -> String {
    match crate::explain::short_caption_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 徽位 + 分位的位置描述（供前端同步渲染路径复用同一套文案）。
///
/// 输入：`{"hui":"七","fen":"六分"}`；输出：`"七徽六分 · 七徽与八徽之间，过七徽 6 成"`
#[wasm_bindgen]
pub fn describe_hui_position(input_json: &str) -> String {
    match crate::explain::describe_hui_position_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 编排结果的一句话文案（「已编排：少 3 次换弦、少 2 次音色切换」）。
///
/// 输入：`{"stats":…,"greedy_stats":…,"identical_to_greedy":…,"phrases":[…]}`；
/// 输出：裸文本（前端不再自己拼措辞——网页 / 小程序 / App 必须说同一句话）。
#[wasm_bindgen]
pub fn describe_arrangement(input_json: &str) -> String {
    match crate::describe::describe_arrangement_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 分句的一句话文案；只有一句时返回空串（短曲不硬标「第 1 句」）。
///
/// 输入：`{"phrases":[…]}`；输出：裸文本或空串。
#[wasm_bindgen]
pub fn describe_phrases(input_json: &str) -> String {
    match crate::describe::describe_phrases_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 5 个谱面结构记号及其释义。
#[wasm_bindgen]
pub fn structure_marks() -> String {
    crate::explain::structure_marks_json().unwrap_or_else(|e| json_error(&e))
}

/// 减字状态 → 字体可渲染的减字文本（「大九勾四」）。
///
/// 输入 JSON: `{"state":{"toneType":"按","leftFinger":"大","hui":"九",
///   "rightAction":"勹","stringNumber":"四"}}`
/// 输出 JSON: `"大九勾四"`
///
/// 序列化顺序就是字体连字规则：分数在前、内折记号在后、吟猱挂字尾。
/// 网页 / 小程序 / App 必须拼出同一个字，否则用户会以为「这个字坏了」。
#[wasm_bindgen]
pub fn jianzi_to_text(input_json: &str) -> String {
    match crate::jianzi_text::to_text_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 谱字 → 单音。只有简单形式能压回单音，复杂形式返回 `{"error":...}`。
///
/// 输入 JSON: `{"puzi": <Puzi JSON>}`；输出：`{"note": <GuqinNote>}` 或 `{"error": "..."}`。
#[wasm_bindgen]
pub fn puzi_to_note(input_json: &str) -> String {
    crate::puzi::to_note_json(input_json)
}

/// 曲谱里四种谱字形式各有多少。旧谱全部落 simple；出现其它三种才说明真用了新模型。
///
/// 输入 JSON: `GuqinScore`；输出：`{"total","simple","cuochuo","annotation","standalone"}`。
#[wasm_bindgen]
pub fn score_puzi_summary(input_json: &str) -> String {
    crate::puzi::score_summary_json(input_json)
}

/// 减字文本 → 状态。解析不出完整减字时返回 `null`。
///
/// 输入 JSON: `{"text":"大九勾四"}`；输出：状态对象或 `null`。
#[wasm_bindgen]
pub fn parse_jianzi_text(input_json: &str) -> String {
    match crate::jianzi_text::from_text_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

// ──────────────────────────────────────────────
// L2 输入法核心层（6 个 JSON 导出）
// ──────────────────────────────────────────────

/// 新建输入会话。入参 `{"toneType"?,"rhythmMode"?,"editing"?,"noteId"?}`。
#[wasm_bindgen]
pub fn ime_new(input_json: &str) -> String {
    crate::ime::wire::ime_new_json(input_json)
}

/// 应用一条输入命令。入参 `{"snapshot":…,"command":…}`。
#[wasm_bindgen]
pub fn ime_apply(input_json: &str) -> String {
    crate::ime::wire::ime_apply_json(input_json)
}

/// 查询候选。入参 `{"snapshot":…,"prefix":"…"}`。
#[wasm_bindgen]
pub fn ime_candidates(input_json: &str) -> String {
    crate::ime::wire::ime_candidates_json(input_json)
}

/// 校验减字状态。入参 `{"state":…}`。
#[wasm_bindgen]
pub fn ime_validate(input_json: &str) -> String {
    crate::ime::wire::ime_validate_json(input_json)
}

/// 渲染决策。入参 `{"state":…}`。
#[wasm_bindgen]
pub fn ime_render_plan(input_json: &str) -> String {
    crate::ime::wire::ime_render_plan_json(input_json)
}

/// 输入法配置（槽位链 / 允许值 / 标签）。无入参。
#[wasm_bindgen]
pub fn ime_config() -> String {
    crate::ime::wire::ime_config_json()
}

/// 减字谱 / 简谱 → 标准 MIDI 文件（SMF format 0）字节。
///
/// 输入 JSON: `{"notes":[{"jianpuNumber":"5","duration":"四分","jianzi":{...},
/// "lyric":null}],"options":{"title":"","bpm":60,"beatsPerBar":4,"tuning":"zhengdiao"}}`
/// 输出：`Uint8Array`（`Vec<u8>` 由 wasm-bindgen 直接映射）。
///
/// 出错时**抛异常**而不是返回空字节：空字节也写得成 `.mid`，
/// 用户只会看到「打不开」，看不出是时值名错了还是定弦名错了。
#[wasm_bindgen]
pub fn encode_midi(input_json: &str) -> Result<Vec<u8>, JsError> {
    crate::midi::encode_json(input_json).map_err(|e| JsError::new(&e))
}

/// 浮点采样 → 16-bit PCM WAV 字节。
///
/// 这是本文件里唯一**不走 JSON** 的导出：WAV 的输入就是几百 KB 到几十 MB 的
/// 采样数组，套一层 JSON 会让数字逐个变成十进制字符串，体积翻几倍、还得
/// 在 JS 里先拼一个大字符串——把该省的都省掉了。`&[f32]` 由 wasm-bindgen
/// 映射成 `Float32Array`，只搬一次内存。
///
/// 参数：
/// - `samples`：**声道优先**排布（第 c 声道占 `[c*frames, (c+1)*frames)`），
///   即 `AudioBuffer` 各声道数据首尾相接。
/// - `channels`：声道数（≥ 1）。
/// - `sample_rate`：采样率（Hz）。
///
/// 帧数不传，由 `samples.len() / channels` 推出——少一个参数就少一种
/// 「头里的帧数和实际数据对不上」的错法。
///
/// 出错时**抛异常**而不是返回空字节：空字节也写得成 `.wav`，
/// 用户只会看到「打不开」。
#[wasm_bindgen]
pub fn encode_wav(samples: &[f32], channels: u32, sample_rate: u32) -> Result<Vec<u8>, JsError> {
    crate::wav::encode_pcm16_wav(samples, channels, sample_rate).map_err(|e| JsError::new(&e))
}

/// 曲谱 → 纯文本对照谱（简谱 / 减字 / 歌词 / 减字码）。
///
/// 输入 JSON：`{"notes":[{"jianpuNumber":"5","jianpuOctave":"","duration":"四分",
/// "jianpuDot":false,"lyric":null,"jianzi":{...}}],
/// "options":{"title":"","tuning":"","beatsPerBar":4,"codes":["st1",null],
/// "annotateRhythm":true,"alias":"","annotation":"","postscript":""}}`
/// 输出：**纯文本**（不是 JSON 包一层字符串）——它就是文件内容本身，
/// 套一层引号只会让调用方多一次 parse。
///
/// 出错时抛异常：时值名不在表里时宁可报错，也不要往文件里写 `undefined`。
#[wasm_bindgen]
pub fn format_score_text(input_json: &str) -> Result<String, JsError> {
    crate::score_text::format_json(input_json).map_err(|e| JsError::new(&e))
}

/// 印刷段头要写的字。
///
/// 输入：`{"titles":[null,"入慢"]}`
/// 输出：`{"headings":["一","二、入慢"]}`
///
/// 屏幕上的段头只写段名；纸上的谱要带段号。段号由核心顺次算（同一张编号表），
/// 前端不另抄一份「一二三」——否则纸上写「三」、导出文本写「四」时没人会发现。
#[wasm_bindgen]
pub fn score_section_headings(input_json: &str) -> Result<String, JsError> {
    crate::score_text::headings_json(input_json).map_err(|e| JsError::new(&e))
}

/// 曲谱 → 结构化中间层（JSON）：每音同时带减字指法与音高节奏，外加小节 / 分段结构。
///
/// 输入与 `format_score_text` 同形（notes + options）；输出是 pretty JSON 文档
/// （schemaVersion=1，含 meta / lossy / sections / bars / notes）。
/// 有损项写进 `lossy` 数组并带理由（`id`、`lianmei`），不无声吞掉。
///
/// 既有文本 / MIDI / 图片等出口不受影响——这是并行出口。
#[wasm_bindgen]
pub fn format_score_structured(input_json: &str) -> Result<String, JsError> {
    crate::structured_export::format_json(input_json).map_err(|e| JsError::new(&e))
}

/// 结构化中间层读回：JSON 进、`{meta, notes}` 出（notes 与前端 `NoteColumn` 同形）。
///
/// 供「导出 → 读回」往返校验与后续导入方使用。版本不符、`index` 跳号、
/// 时值名不在表里都报错，不静默丢音。
#[wasm_bindgen]
pub fn parse_structured_json(input_json: &str) -> Result<String, JsError> {
    crate::structured_export::parse_json(input_json).map_err(|e| JsError::new(&e))
}

/// 四行对齐视图：五线音名 / 简谱 / 减字 / TAB（弦·徽）同列派生。
///
/// 输入 `{"notes":[...],"tuningId":"zhengdiao","beatsPerBar":4}`（notes 与
/// 文本导出同形）；输出每音一列（四行格子 + 部件清单 + 五环回溯 +
/// 可读性代理分）与四行数组。推不出音高时格子为 `null` 并在回溯里指出
/// 断在哪一环，不静默猜；未知定弦直接报错，不回落正调。
#[wasm_bindgen]
pub fn format_aligned_rows(input_json: &str) -> Result<String, JsError> {
    crate::aligned_rows::format_json(input_json).map_err(|e| JsError::new(&e))
}

/// 跟弹动态谱提示表：每音的弦/徽/指法/简谱提示与起止秒数。
///
/// 输入 `{"notes":[...],"bpm":120,"speed":0.5,"beatsPerBar":4,"elapsedSec":1.2}`
/// （notes 与文本导出同形，另带 id/lianmei 供同声归组）；输出 cues +
/// activeIndices。速度越界指名报错，不静默钳制；休止/缺部件明说，不猜位置。
#[wasm_bindgen]
pub fn build_follow_score(input_json: &str) -> Result<String, JsError> {
    crate::follow_score::build_follow_score_json(input_json).map_err(|e| JsError::new(&e))
}

// ──────────────────────────────────────────────
// 练琴统计的日历口径（2026-12-03 从 practice-log.ts 迁入）
// ──────────────────────────────────────────────
//
// 五个小小的独立导出，而不是一个大而全的 `practice_overview`：
// 前端页面本来就分周/月两个 tab，还要单独要「连续天数」与「逐日条带」，
// 包成一包会让调用方每次多拿它不用的东西，也会把「要不要算逐日条带」
// 这种展示决策挪进核心。
//
// 日期一律传 `YYYY-MM-DD`（**本地**日期键），不传时间戳：核心拿不到
// 浏览器时区，收时间戳就得在核心里再实现一遍时区规则，而那永远做不全。

/// 本周范围（周一起算）。输入 `{"date":"2026-12-03"}`，
/// 输出 `{"from":"2026-11-30","to":"2026-12-06"}`。
#[wasm_bindgen]
pub fn practice_week_range(input_json: &str) -> String {
    match crate::practice_log::week_range_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 本月范围。输入 `{"date":"2026-12-03"}`，
/// 输出 `{"from":"2026-12-01","to":"2026-12-31"}`。
#[wasm_bindgen]
pub fn practice_month_range(input_json: &str) -> String {
    match crate::practice_log::month_range_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 区间汇总：总时长、练习天数、条目数、按曲目聚合（降序）。
/// 输入 `{"entries":[…],"from":"2026-11-30","to":"2026-12-06"}`。
#[wasm_bindgen]
pub fn practice_summarize(input_json: &str) -> String {
    match crate::practice_log::summarize_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 连续练习天数。输入 `{"entries":[…],"today":"2026-12-03"}` → `{"days":3}`。
#[wasm_bindgen]
pub fn practice_streak_days(input_json: &str) -> String {
    match crate::practice_log::streak_days_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 逐日条带（缺记录的日子也占位）。
/// 输入 `{"entries":[…],"today":"2026-12-03","days":14}` → `{"cells":[…]}`。
#[wasm_bindgen]
pub fn practice_recent_days(input_json: &str) -> String {
    match crate::practice_log::recent_days_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 上次练习距今天数：`{"days":0}` = 今天练过，`{"days":null}` = 还没练过。
#[wasm_bindgen]
pub fn practice_last_gap_days(input_json: &str) -> String {
    match crate::practice_log::last_practice_gap_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

// ──────────────────────────────────────────────
// 逐句慢练的档位口径（2026-12-03 从 practice-progress.ts 迁入）
// ──────────────────────────────────────────────
//
// 同样是「小函数、各自导出」：慢练面板要档梯、要「再快一档」、要卡点列表，
// 三条路径用的判定完全不同。包成一个 `practice_plan` 会让调用方每次多拿
// 它不用的东西，也会把「卡点取前几个」这种展示决策挪进核心。
//
// 前端只剩两件事：`localStorage` 的读写（浏览器事实），以及把档梯铺成按钮。

/// 档梯 `{"ladder":[0.5,0.6,0.7,0.8,0.9,1.0]}`。前端的按钮表与它对照，不另抄一份。
#[wasm_bindgen]
pub fn practice_tempo_ladder() -> String {
    match crate::practice_progress::tempo_ladder_json() {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 是否已到原速。输入 `{"tempo":0.99}` → `{"cleared":false}`。
#[wasm_bindgen]
pub fn practice_is_cleared(input_json: &str) -> String {
    match crate::practice_progress::is_cleared_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 下一档。输入 `{"tempo":0.75}` → `{"tempo":0.8}`；顶档以上 → `{"tempo":null}`。
#[wasm_bindgen]
pub fn practice_next_tempo(input_json: &str) -> String {
    match crate::practice_progress::next_tempo_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 吸附到最近档位。输入 `{"tempo":0.74}` → `{"tempo":0.7}`。
#[wasm_bindgen]
pub fn practice_nearest_tempo(input_json: &str) -> String {
    match crate::practice_progress::nearest_tempo_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 一份谱的进度键。输入 `{"scoreId":null,"title":"花非花","noteCount":12}`
/// → `{"key":"local|花非花|12"}`。
#[wasm_bindgen]
pub fn practice_score_progress_key(input_json: &str) -> String {
    match crate::practice_progress::score_progress_key_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 记一条成绩（只升不降）。输入 `{"prevBest":0.8,"tempo":0.9}`
/// → `{"changed":true,"best":0.9}`；没升档时 `changed:false` 且 `best` 是原值。
#[wasm_bindgen]
pub fn practice_record_tempo(input_json: &str) -> String {
    match crate::practice_progress::record_tempo_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 合练档位（取更慢的那句）。输入 `{"bestA":1,"bestB":0.7,"fallback":0.6}`
/// → `{"tempo":0.7}`。
#[wasm_bindgen]
pub fn practice_join_tempo(input_json: &str) -> String {
    match crate::practice_progress::join_tempo_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 已到原速的句数。输入 `{"keys":[…],"progress":{…}}` → `{"count":2}`。
#[wasm_bindgen]
pub fn practice_cleared_count(input_json: &str) -> String {
    match crate::practice_progress::cleared_count_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 下一句还没到原速的谱面下标。输入同上 → `{"index":1}` / `{"index":null}`。
#[wasm_bindgen]
pub fn practice_next_uncleared_index(input_json: &str) -> String {
    match crate::practice_progress::next_uncleared_index_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}

/// 卡点句（练过、未到原速，最慢的在前）。输入 `{"keys":[…],"progress":{…},"limit":3}`
/// → `{"points":[{"index":1,"best":0.6},…]}`。
#[wasm_bindgen]
pub fn practice_sticking_points(input_json: &str) -> String {
    match crate::practice_progress::sticking_points_json(input_json) {
        Ok(s) => s,
        Err(e) => json_error(&e),
    }
}
