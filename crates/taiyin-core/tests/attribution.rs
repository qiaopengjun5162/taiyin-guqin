//! 三环归因端到端：适配器环 → 归位环 → 编排环，一条链上各归各的账。
//!
//! 金标准（`musicxml_golden.rs`）锁的是「读出来的数对不对」，这份锁的是
//! 「失败说得清不清」。两件事在实现里分属三处，任一处静默，界面上就只剩一个空格：
//!
//! - **适配器环**：整份拒绝。`ok=false` 时连 `pitches` 都不该有——半份谱不是谱。
//! - **归位环**：单个音写不进简谱网格（半音 / 超出八度点），留白并报原因。
//! - **编排环**：谱面写得出、琴上够不着。这一环在 2026-12 之前是**静默留白**，
//!   整条链只有归位环在报账，用户分不清「这个音不存在」和「这个音弹不了」。
//!
//! 夹具 `g4_three_rings.musicxml` 是构造样本（不是曲子），一次踩到归位与编排两环，
//! 中间夹一个休止，好把 `sourceIndex`（数音）与事件下标（数谱面）的区别钉在断言里。

use taiyin_core::jianpu::{JianpuNote, Tuning, arrange_sequence};
use taiyin_core::musicxml::{E_MUSICXML_UNSUPPORTED, import_json};
use taiyin_core::notation::{Placement, Reject};

fn fixture(name: &str) -> String {
    let path = format!(
        "{}/tests/fixtures/musicxml/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("读取 {path} 失败：{e}"))
}

fn import(name: &str) -> serde_json::Value {
    let raw = import_json(&fixture(name));
    serde_json::from_str(&raw).unwrap_or_else(|e| panic!("{name} 输出非 JSON：{e}"))
}

/// 归位读数压成 `(数字, 八度)`，`None` 原样留着——留白必须在断言里看得见。
fn degrees(placement: &Placement) -> Vec<Option<(u8, i8)>> {
    placement
        .notes
        .iter()
        .map(|n| n.map(|note| (note.number, note.octave)))
        .collect()
}

/// 只留归位成功的音，返回（可弹音, 它在 pitches 里的下标）。
///
/// 编排环只看得到这批音，所以 `unplaced[].index` 数的是这里的位次，
/// 不是原曲下标。要指回谱面，还得再走一跳（见 `unplaced_points_back_to_the_score`）。
fn playable(placement: &Placement) -> Vec<(JianpuNote, usize)> {
    placement
        .notes
        .iter()
        .enumerate()
        .filter_map(|(i, n)| n.map(|note| (note, i)))
        .collect()
}

// ──────────────────────────── 适配器环 ────────────────────────────

/// 连音线首期整份拒绝：报的是「哪一处、为什么、给人看的一句话」，且什么都不产出。
#[test]
fn adapter_ring_rejects_the_whole_file_and_produces_nothing() {
    let value = import("g5_tie_reject.musicxml");
    assert_eq!(value["ok"], false);
    let fatal = &value["fatal"];
    // reason 给机器对齐环节，message 给人读——两者混用会让文案随实现漂移。
    assert_eq!(fatal["reason"], "tie");
    assert_eq!(fatal["code"], E_MUSICXML_UNSUPPORTED);
    assert_eq!(fatal["location"], "measure 1");
    let message = fatal["message"].as_str().expect("message");
    assert!(!message.is_empty(), "拒绝必须给一句人话，不能只有码");
    assert!(
        message.chars().any(|c| c as u32 >= 0x4e00),
        "message 要面向用户，实际：{message}"
    );
    // 半份谱不是谱：拒绝时不产出音高，免得界面把「读了一半」显示成「读完了」。
    assert!(
        value
            .get("pitches")
            .is_none_or(|p| p.as_array().is_none_or(|a| a.is_empty())),
        "整份拒绝后不许留音高数据，实际 {}",
        value["pitches"]
    );
}

// ──────────────────────────── 归位环 ────────────────────────────

/// F♯4 不在 1=F 的七声里：留白，且不许换成邻音。
///
/// 「吸附成最近的音」是这条链上最省事的错法——谱面照样填满、放出来照样有声，
/// 只是听起来不是那支曲子，而没人知道自己被改了谱。
#[test]
fn place_ring_blanks_the_chromatic_without_snapping_a_neighbour() {
    let value = import("g4_three_rings.musicxml");
    assert_eq!(value["ok"], true);
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches, vec![60, 66, 62, 65, 72, 29]);

    let placement = taiyin_core::notation::place(&pitches, -1);
    assert_eq!(
        degrees(&placement),
        vec![
            Some((5, 1)),
            None,
            Some((6, 1)),
            Some((1, 2)),
            Some((5, 2)),
            Some((1, -1)),
        ],
        "F♯ 那一格必须是空的，其余读数不许跟着挪"
    );
    assert_eq!(placement.notes.len(), pitches.len(), "留白不缩短乐句");
    let issues: Vec<(usize, i32, Reject)> = placement
        .issues
        .iter()
        .map(|i| (i.index, i.midi, i.reason))
        .collect();
    assert_eq!(
        issues,
        vec![(1, 66, Reject::Chromatic)],
        "只报那一个半音，且报的是 pitches 下标与原音高"
    );
    assert_eq!(
        placement.notes.iter().filter(|n| n.is_none()).count(),
        placement.issues.len(),
        "报几条就得空几格"
    );
}

// ──────────────────────────── 编排环 ────────────────────────────

/// 1,（F1）写得出但正调够不着：编排环必须留下带原因的账，而不是静默空着。
#[test]
fn arrange_ring_reports_why_it_left_the_slot_empty() {
    let value = import("g4_three_rings.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    let placement = taiyin_core::notation::place(&pitches, -1);
    let notes = playable(&placement);
    let jianpu: Vec<JianpuNote> = notes.iter().map(|(n, _)| *n).collect();

    let arranged = arrange_sequence(&jianpu, Tuning::ZhengDiao);
    let blanks: Vec<usize> = arranged
        .selections
        .iter()
        .enumerate()
        .filter(|(_, s)| s.is_none())
        .map(|(i, _)| i)
        .collect();
    assert_eq!(blanks, vec![4], "F1 之外那四个音在正调上都落得下");
    let unplaced: Vec<(usize, u8, i8, taiyin_core::jianpu::ArrangeReject)> = arranged
        .unplaced
        .iter()
        .map(|i| (i.index, i.number, i.octave, i.reason))
        .collect();
    assert_eq!(
        unplaced,
        vec![(
            4,
            1,
            -1,
            taiyin_core::jianpu::ArrangeReject::TargetOctaveUnreachable
        )],
        "留白要带「哪个音、为什么」，否则界面只能说『这里空着』"
    );
    assert_eq!(
        arranged.unplaced.len(),
        blanks.len(),
        "unplaced 与 selections 的 None 必须一一对应"
    );
    // 留白不连累邻音：前一个音照常落得下。
    assert!(
        arranged.selections[3].is_some(),
        "C5 该有落点，不能被后一个音的空位拖走"
    );
}

/// 原因取自有限枚举，且序列化名与前端 `AttributionReason` 对齐。
///
/// 前端用 `Record<AttributionReason, …>` 穷尽映射，改名会在 TS 侧编译失败；
/// 但「Rust 侧新增一个枚举值而 TS 忘了补」只有这里拦得住。
#[test]
fn arrange_reason_is_a_closed_enum_on_the_wire() {
    assert_eq!(
        serde_json::to_string(&taiyin_core::jianpu::ArrangeReject::NoCandidate).unwrap(),
        "\"no_candidate\""
    );
    assert_eq!(
        serde_json::to_string(&taiyin_core::jianpu::ArrangeReject::TargetOctaveUnreachable)
            .unwrap(),
        "\"target_octave_unreachable\""
    );
}

// ──────────────────────── 三环合起来的一笔账 ────────────────────────

/// 编排环报的下标要经「playable → pitches → events」两跳才指得回谱面。
///
/// 夹具中间那个休止是这条断言的全部理由：按 `sourceIndex` 直接定位，
/// 休止之前的音没错，休止之后的音全体前移一位——F1 会跳到 C5 身上。
#[test]
fn unplaced_points_back_to_the_score_position() {
    let value = import("g4_three_rings.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    let pitches_to_source: Vec<usize> =
        serde_json::from_value(value["pitchesToSource"].clone()).expect("pitchesToSource");
    let events = value["events"].as_array().expect("events");
    assert_eq!(events.len(), 7, "7 个事件（含 1 个休止）");
    assert_eq!(pitches.len(), 6, "休止不进 pitches");

    let placement = taiyin_core::notation::place(&pitches, -1);
    let notes = playable(&placement);
    let arranged = arrange_sequence(
        &notes.iter().map(|(n, _)| *n).collect::<Vec<_>>(),
        Tuning::ZhengDiao,
    );
    let issue = &arranged.unplaced[0];
    let pitch_index = notes[issue.index].1;
    let event_index = pitches_to_source[pitch_index];
    assert_eq!(
        (issue.index, pitch_index, event_index),
        (4, 5, 6),
        "三跳：可弹位次 → 音下标 → 谱面事件下标"
    );
    assert_eq!(
        events[event_index]["kind"], "Note",
        "定位到的是那个音本身，不是它前面的休止"
    );
    assert_eq!(events[event_index]["midi"], 29, "定位到的是 F1");
    assert_ne!(
        pitch_index, event_index,
        "有休止时两套下标必须不同，否则这条等于没测"
    );
}

/// 一条链上两环各留一处白，合起来恰好等于「没出来的音」——多一条少一条都不行。
#[test]
fn both_rings_together_account_for_every_missing_note() {
    let value = import("g4_three_rings.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    let placement = taiyin_core::notation::place(&pitches, -1);
    let notes = playable(&placement);
    let arranged = arrange_sequence(
        &notes.iter().map(|(n, _)| *n).collect::<Vec<_>>(),
        Tuning::ZhengDiao,
    );

    let place_blanks = placement.notes.iter().filter(|n| n.is_none()).count();
    let arrange_blanks = arranged.selections.iter().filter(|s| s.is_none()).count();
    let landed = arranged.selections.iter().filter(|s| s.is_some()).count();
    assert_eq!(place_blanks, 1);
    assert_eq!(arrange_blanks, 1);
    assert_eq!(
        place_blanks + arrange_blanks,
        pitches.len() - landed,
        "6 个音里落谱 4 个、留白 2 处，账要平"
    );
    assert_eq!(
        placement.notes.len(),
        pitches.len(),
        "无论怎么留白，谱面位置不缩水"
    );
}
