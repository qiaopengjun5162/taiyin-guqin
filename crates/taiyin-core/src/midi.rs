//! 减字谱 / 简谱 → 标准 MIDI 文件（SMF format 0）。
//!
//! # 为什么在核心而不是前端
//!
//! 这段代码原本在 `apps/web/src/lib/midi-export.ts`（221 行）。它不碰浏览器 API，
//! 只是一段字节组装：时值 → tick、谱字 → 音高号、事件排序、VLQ 编码。
//! 放在前端意味着 App 和小程序（不打包 WASM 也照样要导 MIDI）各自再抄一遍，
//! 而「抄一遍」在这种二进制格式里代价很高——漏一次字节序、少一个 VLQ 前缀，
//! 生成的文件在浏览器里不报错，只是别的软件打不开。
//!
//! 迁移后前端只剩「触发下载」这一层（`downloadMidi`），字节由这里出。
//!
//! # 诚实边界（与迁移前的注释一致，不藏）
//!
//! - 音高与播放同源：**谱字优先**（音色 + 弦序 + 徽位 → 定弦下的实际音高），
//!   只有简谱、没有谱字的音才按简谱推算（1 = F2，正调三弦）。
//! - 音高按十二平均律取整：古琴徽位是纯律，与平均律最多差十几音分，
//!   记进 MIDI 只能就近取整。
//! - MIDI 的音高号固定按 A4=440 编号，本机「基准音」设置（例如 415Hz）只影响
//!   播放与 WAV，**不会**改变本文件；需要偏低整床时在编曲软件里整体移调即可。
//! - 减字里的绰注、吟猱、撞、进复等手法 MIDI 表达不了，只保留触发点。
//!
//! # 与迁移前 TS 实现的关系
//!
//! 逐字节等价。黄金样例（`golden_bytes_match_typescript_implementation`）里那份
//! 字节是**迁移前的 TS 实现**在 2026-11-30 跑出来的，不是 Rust 自己生成的——
//! 拿自己产出去钉自己，钉不出任何东西。

use serde::{Deserialize, Serialize};

use crate::jianpu_parse::duration_to_beats;
use crate::pitch::PitchTuning;
use crate::playback::{PlayableNote, column_midi};

/// 每四分音符的时间片数（ticks per quarter note）。480 可整除三连音与十六分。
pub const TICKS_PER_QUARTER: u16 = 480;

/// GM 音色号（0 起算）：106 = Koto（十三弦筝），是 GM 里最接近弹拨长弦的音色。
pub const GM_KOTO: u8 = 106;

/// 按音技法给的力度：散音最响（空弦全琴共鸣），泛音最轻（轻触即起）。
fn velocity_for(tone_type: Option<&str>) -> u8 {
    match tone_type {
        Some("散") => 96,
        Some("按") => 88,
        Some("泛") => 76,
        _ => 88,
    }
}

/// 导出选项。字段缺省即用默认值（与迁移前的 TS 实现逐一对应）。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MidiOptions {
    /// 轨道名（曲名）。写入 UTF-8 文本事件。
    pub title: String,
    /// 每分钟四分音符数，写入 tempo 事件。
    pub bpm: f64,
    /// 每小节拍数，写入拍号事件（分母固定为 4）。
    pub beats_per_bar: f64,
    /// GM 音色号（0 起算）。
    pub program: f64,
    /// 发音占时值的比例（0–1），留一点点缝更接近拨弦。
    pub gate: f64,
    /// 通道（0–15）。
    pub channel: f64,
    /// 仅用于写入文件注释：告知 MIDI 不随本机基准音变化。
    pub concert_pitch: f64,
    /// 定弦，决定谱字对应的实际音高。
    pub tuning: String,
}

impl Default for MidiOptions {
    fn default() -> Self {
        Self {
            title: "taiyin-score".to_string(),
            bpm: 60.0,
            beats_per_bar: 4.0,
            program: f64::from(GM_KOTO),
            gate: 0.9,
            channel: 0.0,
            concert_pitch: 440.0,
            tuning: "zhengdiao".to_string(),
        }
    }
}

/// 一条待写入的事件。排序键是 `(tick, rank)`：同一 tick 内先文本、再关音、后开音。
#[derive(Debug)]
struct RawEvent {
    tick: i64,
    /// 同一 tick 内的先后：0 = 文本，1 = 关音，2 = 开音（先关后开，避免粘连）。
    rank: u8,
    bytes: Vec<u8>,
}

/// 变长数量（VLQ）：MIDI 的 delta-time 编码。
fn vlq(value: u32) -> Vec<u8> {
    let mut out = vec![(value & 0x7f) as u8];
    let mut v = value >> 7;
    while v > 0 {
        out.insert(0, ((v & 0x7f) as u8) | 0x80);
        v >>= 7;
    }
    out
}

fn meta(kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = vec![0xff, kind];
    out.extend(vlq(payload.len() as u32));
    out.extend_from_slice(payload);
    out
}

fn meta_text(kind: u8, text: &str) -> Vec<u8> {
    meta(kind, text.as_bytes())
}

fn u32be(n: u32) -> [u8; 4] {
    [(n >> 24) as u8, (n >> 16) as u8, (n >> 8) as u8, n as u8]
}

fn u16be(n: u16) -> [u8; 2] {
    [(n >> 8) as u8, n as u8]
}

/// 文件注释走纯 ASCII，避免个别老软件把 UTF-8 文本事件读成乱码。
fn ascii_only(s: &str) -> String {
    s.chars()
        .filter(|c| ('\u{20}'..='\u{7e}').contains(c))
        .collect()
}

/// 把乐谱编码为 SMF format 0 字节流。
///
/// 时值按 `jianpu_parse::duration_to_beats` 换算成 ticks（**与播放、谱面排版
/// 同一个函数**）；休止 / 无简谱的音只推进时间、不发音符，因此谱面节奏与播放
/// 完全对齐。带歌词的音会在开音前写一个 lyric 文本事件。
///
/// 未知时值名返回错误而不是按一拍兜底：一个错拍的 MIDI 拿去合奏，
/// 听感是「合不上」而不是「这里有个错」，比直接报错难查得多。
pub fn encode_smf(notes: &[PlayableNote], opts: &MidiOptions) -> Result<Vec<u8>, String> {
    let tuning = PitchTuning::parse(&opts.tuning).ok_or_else(|| {
        format!(
            "未知定弦：{}（可用：zhengdiao / ruibin / manjiao）",
            opts.tuning
        )
    })?;

    let channel = (opts.channel.round().clamp(0.0, 15.0)) as u8;
    let gate_ratio = opts.gate.clamp(0.01, 1.0);

    let mut events: Vec<RawEvent> = Vec::new();
    let mut beats_cursor = 0.0_f64;
    let mut tick_cursor: i64 = 0;

    for (index, note) in notes.iter().enumerate() {
        let beats = duration_to_beats(&note.duration, note.jianpu_dot).ok_or_else(|| {
            format!(
                "第 {} 个音：未知时值名「{}」（可用：全 二分 四分 八分 十六分）",
                index + 1,
                note.duration
            )
        })?;
        beats_cursor += beats;
        let end_tick = (beats_cursor * f64::from(TICKS_PER_QUARTER)).round() as i64;
        let span = end_tick - tick_cursor;

        // `span > 0` 与音高可算都必须成立才发音；休止（无简谱无谱字）只推进时间。
        if let Some(midi) = column_midi(note, tuning).filter(|_| span > 0) {
            let velocity = velocity_for(note.jianzi.tone_type.as_deref());
            // 至少 1 tick 的发音，避免极短音符被 gate 抹成 0
            let held = ((span as f64) * gate_ratio).round() as i64;
            let held = held.clamp(1, span);

            if let Some(lyric) = note.lyric.as_deref().filter(|s| !s.is_empty()) {
                events.push(RawEvent {
                    tick: tick_cursor,
                    rank: 0,
                    bytes: meta_text(0x05, lyric),
                });
            }
            events.push(RawEvent {
                tick: tick_cursor,
                rank: 2,
                bytes: vec![0x90 | channel, midi as u8, velocity],
            });
            events.push(RawEvent {
                tick: tick_cursor + held,
                rank: 1,
                bytes: vec![0x80 | channel, midi as u8, 0x40],
            });
        }

        tick_cursor = end_tick;
    }

    // 同 tick 先按 rank，再按写入顺序（Rust 的 sort_by_key 是稳定排序）
    events.sort_by_key(|e| (e.tick, e.rank));

    let mut body: Vec<u8> = Vec::new();
    // 轨道名
    body.extend(vlq(0));
    body.extend(meta_text(0x03, &opts.title));
    // 文件注释：把「推定音高 / 不随基准音变」写进文件本身，而不是只写在网页上
    body.extend(vlq(0));
    body.extend(meta_text(
        0x01,
        &ascii_only(&format!(
            "Taiyin Guqin jianzipu. Pitches come from the fingering (string/hui) under the \
             score tuning (equal temperament, A4=440); jianpu fallback is 1=C4. \
             Local concert pitch {}Hz affects playback only, not this file. \
             Ornaments (chuo/zhu/yin-nao) are not represented.",
            opts.concert_pitch
        )),
    ));
    // tempo
    let us_per_quarter = (60_000_000.0 / opts.bpm.max(1.0)).round().max(1.0) as u32;
    body.extend(vlq(0));
    body.extend(meta(
        0x51,
        &[
            ((us_per_quarter >> 16) & 0xff) as u8,
            ((us_per_quarter >> 8) & 0xff) as u8,
            (us_per_quarter & 0xff) as u8,
        ],
    ));
    // 拍号：分母固定 4 → dd = 2（2^2）
    let beats = opts.beats_per_bar.round().clamp(1.0, 32.0) as u8;
    body.extend(vlq(0));
    body.extend(meta(0x58, &[beats, 2, 24, 8]));
    // 音色（必须展开成两个字节：漏了展开会被当成一个「数组元素」写进 Uint8Array，
    // 静默变成 0，整条轨从此错位两格——迁移前的 TS 实现就是被这个坑住的）
    body.extend(vlq(0));
    body.push(0xc0 | channel);
    body.push(opts.program.round().clamp(0.0, 127.0) as u8);

    let mut last: i64 = 0;
    for ev in &events {
        let delta = ev.tick - last;
        if delta < 0 {
            continue;
        }
        body.extend(vlq(delta as u32));
        body.extend_from_slice(&ev.bytes);
        last = ev.tick;
    }
    // 曲终
    body.extend(vlq(0));
    body.extend(meta(0x2f, &[]));

    let mut out: Vec<u8> = Vec::with_capacity(body.len() + 22);
    out.extend_from_slice(b"MThd");
    out.extend(u32be(6));
    out.extend(u16be(0)); // format 0：单轨，最通用
    out.extend(u16be(1)); // 1 条轨道
    out.extend(u16be(TICKS_PER_QUARTER));
    out.extend_from_slice(b"MTrk");
    out.extend(u32be(body.len() as u32));
    out.extend(body);
    Ok(out)
}

/// JSON 桥接：`{"notes":[...], "options":{...}}` → SMF 字节。
pub fn encode_json(input_json: &str) -> Result<Vec<u8>, String> {
    #[derive(Deserialize)]
    struct Request {
        notes: Vec<PlayableNote>,
        #[serde(default)]
        options: MidiOptions,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("MIDI 导出请求解析失败：{e}"))?;
    encode_smf(&req.notes, &req.options)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::playback::JianziStateWire;

    fn note(id: &str, number: Option<&str>, duration: &str) -> PlayableNote {
        PlayableNote {
            jianpu_number: number.map(|s| s.to_string()),
            jianpu_octave: String::new(),
            duration: duration.to_string(),
            jianpu_dot: false,
            jianzi: JianziStateWire::default(),
            lianmei: None,
            id: Some(id.to_string()),
            lyric: None,
        }
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn from_hex(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    /// 迁移前的 TS 实现（`apps/web/src/lib/midi-export.ts`）在 2026-11-30 产出的字节。
    ///
    /// 输入见 `golden_input()`：6 个音覆盖简谱兜底 / 歌词 / 谱字优先 / 休止 /
    /// 八度记号 / 泛音力度，选项覆盖中文曲名（UTF-8）、bpm 72、3/4 拍、基准音 415。
    ///
    /// **不要用 Rust 重新生成这份 hex 来「修绿灯」**：它的全部价值就在于它是
    /// 另一份实现的产物。真有不一致，先判断是哪边错了。
    const GOLDEN_HEX: &str = concat!(
        "4d546864000000060000000101e04d54726b0000016b00ff0316e5a4aae58fa4e98197e99fb320c2b720e6b58be8af95",
        "00ff01820254616979696e20477571696e206a69616e7a6970752e205069746368657320636f6d652066726f6d2074686520",
        "66696e676572696e672028737472696e672f6875692920756e646572207468652073636f72652074756e696e672028657175",
        "616c2074656d706572616d656e742c2041343d343430293b206a69616e70752066616c6c6261636b20697320313d43342e20",
        "4c6f63616c20636f6e6365727420706974636820343135487a206166666563747320706c61796261636b206f6e6c792c206e",
        "6f7420746869732066696c652e204f726e616d656e747320286368756f2f7a68752f79696e2d6e616f2920617265206e6f74",
        "20726570726573656e7465642e00ff51030cb73500ff58040302180800c06a00902958833080294030ff0503e585b30090",
        "2b4c8244802b4024902d608330802d4084109039586c8039400c903258833080324000ff2f00"
    );

    fn golden_input() -> (Vec<PlayableNote>, MidiOptions) {
        let fan = JianziStateWire {
            tone_type: Some("泛".to_string()),
            ..JianziStateWire::default()
        };
        let san_tiao_wu = JianziStateWire {
            tone_type: Some("散".to_string()),
            string_number: Some(5),
            ..JianziStateWire::default()
        };
        let an = JianziStateWire {
            tone_type: Some("按".to_string()),
            ..JianziStateWire::default()
        };

        let second = PlayableNote {
            jianpu_dot: true,
            lyric: Some("关".to_string()),
            jianzi: fan,
            ..note("n2", Some("2"), "八分")
        };
        let third = PlayableNote {
            jianzi: san_tiao_wu,
            ..note("n3", Some("5"), "四分")
        };
        let fifth = PlayableNote {
            jianpu_octave: "·".to_string(),
            jianzi: an,
            ..note("n5", Some("3"), "十六分")
        };

        let notes = vec![
            note("n1", Some("1"), "四分"),
            second,
            third,
            note("n4", None, "四分"),
            fifth,
            note("n6", Some("6"), "四分"),
        ];

        let options = MidiOptions {
            title: "太古遗音 · 测试".to_string(),
            bpm: 72.0,
            beats_per_bar: 3.0,
            concert_pitch: 415.0,
            ..MidiOptions::default()
        };
        (notes, options)
    }

    #[test]
    fn golden_bytes_match_typescript_implementation() {
        let (notes, options) = golden_input();
        let bytes = encode_smf(&notes, &options).unwrap();
        assert_eq!(
            hex(&bytes),
            GOLDEN_HEX,
            "与迁移前 TS 实现的产物不再逐字节相同——先判断是哪边错了，别改这份常量"
        );
    }

    #[test]
    fn empty_score_is_still_a_valid_file() {
        let bytes = encode_smf(&[], &MidiOptions::default()).unwrap();
        let text = hex(&bytes);
        assert!(text.starts_with("4d546864000000060000000101e0"));
        assert!(text.contains("4d54726b"));
        assert!(text.ends_with("00ff2f00"), "必须以 End of Track 收尾");
        // MTrk 的长度字段要等于实际轨道字节数
        let header_len = 22;
        let body_len = bytes.len() - header_len;
        let declared = u32::from_be_bytes([bytes[18], bytes[19], bytes[20], bytes[21]]) as usize;
        assert_eq!(declared, body_len, "长度字段与实际字节必须一致");
    }

    #[test]
    fn bpm_becomes_tempo_meta_event() {
        let options = MidiOptions {
            bpm: 72.0,
            ..MidiOptions::default()
        };
        let bytes = encode_smf(&[], &options).unwrap();
        // 60_000_000 / 72 = 833_333 = 0x0c b7 35
        let text = hex(&bytes);
        assert!(text.contains("ff51030cb735"), "{text}");
    }

    #[test]
    fn unknown_duration_is_an_error_not_a_guess() {
        let (mut notes, options) = golden_input();
        notes[0].duration = "三十二分".to_string();
        let err = encode_smf(&notes, &options).unwrap_err();
        assert!(err.contains("第 1 个音"), "{err}");
        assert!(err.contains("三十二分"), "{err}");
    }

    #[test]
    fn unknown_tuning_is_an_error() {
        let options = MidiOptions {
            tuning: "youling".to_string(),
            ..MidiOptions::default()
        };
        let err = encode_smf(&[], &options).unwrap_err();
        assert!(err.contains("未知定弦"), "{err}");
    }

    /// 极小的 gate 仍要落到「至少 1 tick 的发音」。
    ///
    /// 这里的断言必须写成**整串字节**：写成 `contains("8040")` 或加 `||`
    /// 等于恒真——空谱里也有 `data = 0x40` 的关音。而这条测试的全部意义
    /// 就是区分「held = 1」与「held = 0」，只差一个 delta 字节。
    ///
    /// 附带一条迁移期发现：`gate.clamp(0.01, 1.0)` 与 `held.clamp(1, span)`
    /// 在当前输入域下**互为冗余**——任一处单独存在都能保证 held ≥ 1，
    /// 所以「gate 下限」在输出上不可观测。两处都保留是为了与迁移前的实现逐行
    /// 对应（零行为变化），别误以为删掉一个也是安全的：将来时值表扩到更短的
    /// 音（< 50 tick）时，就只剩 `held.clamp(1, ..)` 这一道了。
    #[test]
    fn tiny_gate_still_holds_one_tick() {
        let options = MidiOptions {
            gate: 0.001,
            ..MidiOptions::default()
        };
        let bytes = encode_smf(&[note("a", Some("1"), "十六分")], &options).unwrap();
        let text = hex(&bytes);
        // 十六分 = 120 tick；gate 夹到 0.01 → round(1.2) = 1 → 关音在开音后 1 tick。
        // 简谱 1 = F2 = MIDI 41 = 0x29。
        assert!(
            text.contains("90295801802940"),
            "开音后必须紧跟 1 tick 的关音：{text}"
        );
    }

    #[test]
    fn lyric_comes_before_note_on_and_both_sit_on_the_same_tick() {
        let mut n = note("a", Some("1"), "四分");
        n.lyric = Some("关".to_string());
        let bytes = encode_smf(&[n], &MidiOptions::default()).unwrap();
        let text = hex(&bytes);
        // 歌词事件（ff 05 03 e5 85 b3）必须排在开音（90 29 58）之前
        let lyric_at = text.find("ff0503e585b3").expect("歌词事件丢了");
        let on_at = text.find("902958").expect("开音事件丢了");
        assert!(lyric_at < on_at, "同 tick 上歌词必须先于开音：{text}");
    }

    #[test]
    fn json_bridge_roundtrips_the_golden_case() {
        let (notes, options) = golden_input();
        let input = serde_json::json!({ "notes": notes, "options": options }).to_string();
        let bytes = encode_json(&input).unwrap();
        assert_eq!(hex(&bytes), GOLDEN_HEX);
        assert_eq!(from_hex(GOLDEN_HEX), bytes);
    }

    /// 独立 VLQ 解码（标准读法），不复用被测的 `vlq`——
    /// 拿编码器自己的逆运算钉自己，钉不出档位错误。
    fn vlq_decode(bytes: &[u8]) -> u32 {
        bytes
            .iter()
            .fold(0u32, |acc, b| (acc << 7) | u32::from(b & 0x7f))
    }

    /// 独立 SMF 轨道解析：按 delta VLQ + 事件逐个走，
    /// 走不完或走过头都返回 Err。事件记为 (绝对 tick, 状态/类型, 数据)。
    fn parse_track(body: &[u8]) -> Result<Vec<(i64, u8, Vec<u8>)>, String> {
        let mut events = Vec::new();
        let mut pos = 0usize;
        let mut tick: i64 = 0;
        while pos < body.len() {
            // delta-time VLQ
            let mut delta: u32 = 0;
            loop {
                let b = *body.get(pos).ok_or("delta VLQ 截断")?;
                pos += 1;
                delta = (delta << 7) | u32::from(b & 0x7f);
                if b & 0x80 == 0 {
                    break;
                }
                if pos > body.len() {
                    return Err("delta VLQ 不终止".into());
                }
            }
            tick += i64::from(delta);
            let status = *body.get(pos).ok_or("事件截断")?;
            pos += 1;
            if status == 0xff {
                let kind = *body.get(pos).ok_or("meta 类型截断")?;
                pos += 1;
                let mut len: u32 = 0;
                loop {
                    let b = *body.get(pos).ok_or("meta 长度截断")?;
                    pos += 1;
                    len = (len << 7) | u32::from(b & 0x7f);
                    if b & 0x80 == 0 {
                        break;
                    }
                }
                let end = pos + len as usize;
                let payload = body.get(pos..end).ok_or("meta 载荷越界")?.to_vec();
                pos = end;
                events.push((tick, kind, payload));
            } else if status & 0xf0 == 0xc0 {
                let data = *body.get(pos).ok_or("program 数据截断")?;
                pos += 1;
                if data >= 0x80 {
                    return Err("program 数据字节带高位".into());
                }
                events.push((tick, status, vec![data]));
            } else if status & 0xf0 == 0x90 || status & 0xf0 == 0x80 {
                let d1 = *body.get(pos).ok_or("音符数据截断")?;
                let d2 = *body.get(pos + 1).ok_or("音符数据截断")?;
                pos += 2;
                if d1 >= 0x80 || d2 >= 0x80 {
                    return Err("音符数据字节带高位".into());
                }
                events.push((tick, status, vec![d1, d2]));
            } else {
                return Err(format!("未知状态字节 {status:#04x}"));
            }
        }
        if pos != body.len() {
            return Err("轨道解析未恰好走完".into());
        }
        Ok(events)
    }

    proptest::proptest! {
        // 性质：任意 u32 的 VLQ 编码可被标准读法解回原值，
        // 且是最小编码（长度档位与数值大小严格对应，
        // 除末字节外都带续读位）——与 Lean `Midi.lean` 的
        // vlq_roundtrip / vlq_length_* / vlq_dropLast_ge_128 同一规格。
        #[test]
        fn vlq_roundtrips_for_any_u32(value in proptest::prelude::any::<u32>()) {
            let bytes = vlq(value);
            proptest::prop_assert_eq!(vlq_decode(&bytes), value);
            let expected_len = match value {
                0..=127 => 1,
                128..=16383 => 2,
                16384..=2_097_151 => 3,
                2_097_152..=268_435_455 => 4,
                _ => 5,
            };
            proptest::prop_assert_eq!(bytes.len(), expected_len);
            for b in &bytes[..bytes.len() - 1] {
                proptest::prop_assert!(b & 0x80 != 0, "非末字节必须带续读位");
            }
            proptest::prop_assert!(bytes[bytes.len() - 1] & 0x80 == 0, "末字节不得带续读位");
        }

        // 性质：任意合法乐谱与极端选项，产物都是结构自洽的 SMF——
        // 头字段、MTrk 声明长度、独立解析恰好走完、以 EOT 收尾；
        // 开音 tick 与谱面累计时值逐一对齐（休止只推进时间）；
        // 关音落在 (开音, 开音+时值] 内（gate 夹紧，不粘连不抹除）；
        // 力度只取散/按/泛三档，通道/音色/tempo 按夹紧规则落位。
        #[test]
        fn smf_structure_always_consistent(
            specs in proptest::collection::vec(
                (0usize..8, 0usize..5, proptest::prelude::any::<bool>(),
                 0usize..4, proptest::prelude::any::<bool>()),
                0..40,
            ),
            bpm in 1.0f64..1000.0,
            gate in -1.0f64..2.0,
            channel in -5.0f64..20.0,
            program in -10.0f64..200.0,
            beats_per_bar in 0.0f64..40.0,
        ) {
            const DURATIONS: [&str; 5] = ["全", "二分", "四分", "八分", "十六分"];
            const TONES: [Option<&str>; 4] = [None, Some("散"), Some("按"), Some("泛")];
            let mut notes = Vec::new();
            // 期望的开音 (tick, 时值 span, 力度)，按谱面累计独立算
            let mut expected_ons: Vec<(i64, i64, u8)> = Vec::new();
            let mut cursor: i64 = 0;
            for (i, (number_idx, dur_idx, dotted, tone_idx, lyric)) in specs.iter().enumerate() {
                // 附点全音符按约定被拒，生成域里避开（见 jianpu_parse 测试）
                let dotted = *dotted && *dur_idx != 0;
                let number = if *number_idx == 0 {
                    None
                } else {
                    Some(number_idx.to_string())
                };
                let mut n = note(&format!("n{i}"), number.as_deref(), DURATIONS[*dur_idx]);
                n.jianpu_dot = dotted;
                n.jianzi.tone_type = TONES[*tone_idx].map(|s| s.to_string());
                if *lyric {
                    n.lyric = Some("关".to_string());
                }
                let beats = duration_to_beats(DURATIONS[*dur_idx], dotted).unwrap();
                let span = (beats * f64::from(TICKS_PER_QUARTER)).round() as i64;
                if number.is_some() {
                    expected_ons.push((cursor, span, velocity_for(TONES[*tone_idx])));
                }
                cursor += span;
                notes.push(n);
            }
            let options = MidiOptions {
                bpm,
                gate,
                channel,
                program,
                beats_per_bar,
                ..MidiOptions::default()
            };
            let bytes = encode_smf(&notes, &options).unwrap();

            // 头：MThd / 长度 6 / format 0 / 1 轨 / 480 tpq
            proptest::prop_assert_eq!(&bytes[0..4], b"MThd");
            proptest::prop_assert_eq!(u32::from_be_bytes(bytes[4..8].try_into().unwrap()), 6);
            proptest::prop_assert_eq!(u16::from_be_bytes(bytes[8..10].try_into().unwrap()), 0);
            proptest::prop_assert_eq!(u16::from_be_bytes(bytes[10..12].try_into().unwrap()), 1);
            proptest::prop_assert_eq!(
                u16::from_be_bytes(bytes[12..14].try_into().unwrap()),
                TICKS_PER_QUARTER
            );
            proptest::prop_assert_eq!(&bytes[14..18], b"MTrk");
            let declared = u32::from_be_bytes(bytes[18..22].try_into().unwrap()) as usize;
            proptest::prop_assert_eq!(declared, bytes.len() - 22);

            let events = parse_track(&bytes[22..]).map_err(proptest::test_runner::TestCaseError::fail)?;
            // 以 End of Track 收尾，且只出现一次
            proptest::prop_assert_eq!(events.last().map(|e| e.1), Some(0x2f));
            proptest::prop_assert_eq!(events.iter().filter(|e| e.1 == 0x2f).count(), 1);

            let want_channel = channel.round().clamp(0.0, 15.0) as u8;
            // tempo meta 与 bpm 换算一致
            let tempo = events.iter().find(|e| e.1 == 0x51).expect("tempo 事件丢了");
            let want_us = (60_000_000.0 / bpm.max(1.0)).round().max(1.0) as u32;
            let got_us = (u32::from(tempo.2[0]) << 16)
                | (u32::from(tempo.2[1]) << 8)
                | u32::from(tempo.2[2]);
            proptest::prop_assert_eq!(got_us, want_us & 0xff_ffff);
            // 拍号分子夹紧
            let sig = events.iter().find(|e| e.1 == 0x58).expect("拍号事件丢了");
            proptest::prop_assert_eq!(sig.2[0], beats_per_bar.round().clamp(1.0, 32.0) as u8);
            // 音色事件：通道与音色号夹紧
            let prog = events
                .iter()
                .find(|e| e.1 & 0xf0 == 0xc0)
                .expect("音色事件丢了");
            proptest::prop_assert_eq!(prog.1, 0xc0 | want_channel);
            proptest::prop_assert_eq!(prog.2[0], program.round().clamp(0.0, 127.0) as u8);

            let ons: Vec<&(i64, u8, Vec<u8>)> =
                events.iter().filter(|e| e.1 & 0xf0 == 0x90).collect();
            let offs: Vec<&(i64, u8, Vec<u8>)> =
                events.iter().filter(|e| e.1 & 0xf0 == 0x80).collect();
            proptest::prop_assert_eq!(ons.len(), expected_ons.len());
            proptest::prop_assert_eq!(offs.len(), expected_ons.len());
            for ((on, off), (want_tick, span, want_vel)) in
                ons.iter().zip(offs.iter()).zip(expected_ons.iter())
            {
                proptest::prop_assert_eq!(on.0, *want_tick, "开音 tick 与谱面累计不对齐");
                proptest::prop_assert_eq!(on.1, 0x90 | want_channel);
                proptest::prop_assert_eq!(off.1, 0x80 | want_channel);
                proptest::prop_assert_eq!(on.2[0], off.2[0], "开/关音高号必须配对");
                proptest::prop_assert_eq!(on.2[1], *want_vel, "力度档位不对");
                proptest::prop_assert!(
                    off.0 > on.0 && off.0 <= on.0 + span,
                    "关音 {} 不在 (开音 {}, +span {}] 内",
                    off.0, on.0, span
                );
            }
        }
    }
}
