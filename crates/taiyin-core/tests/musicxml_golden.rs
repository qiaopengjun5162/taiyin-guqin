//! 金标准 MusicXML：import → place → arrange 的确定性端到端。
//!
//! 夹具是手写最小 MusicXML（体积极小、可进 git），锁的是「解析/对齐/归位」的确定性，
//! 不是「指法最优」。最优靠人工试弹校对。
//!
//! `g*` 是构造的最小样本，`real_*` 是真实琴曲（来源与边界见同名 `.SOURCE.md`）。
//! 真实样本要买的是最小样本买不到的东西：**长度**（22 音连续附点/休止）、
//! **调号**（fifths=0 的移调量真的走了一遍）、**定弦越界**（清商调 E♭ 落不进七声）。

use taiyin_core::jianpu::{JianpuNote, Tuning, arrange_sequence};
use taiyin_core::musicxml::import_json;
use taiyin_core::notation::{Reject, place};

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

#[test]
fn g1_f_major_imports_places_and_arranges() {
    let value = import("g1_f_major.musicxml");
    assert_eq!(value["ok"], true);
    assert_eq!(value["fifths"], -1);
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches.len(), 8);

    let placement = place(&pitches, -1);
    assert!(placement.is_complete(), "F 大调自然音应全部可落地");
    let notes: Vec<JianpuNote> = placement.notes.iter().flatten().cloned().collect();
    assert_eq!(notes.len(), pitches.len());

    let arrangement = arrange_sequence(&notes, Tuning::ZhengDiao);
    assert_eq!(arrangement.selections.len(), notes.len());
    assert_eq!(arrangement.candidates_per_note.len(), notes.len());
}

#[test]
fn g2_rest_and_dotted_keep_alignment() {
    let value = import("g2_rest_dotted.musicxml");
    assert_eq!(value["ok"], true);
    let events = value["events"].as_array().expect("events");
    assert_eq!(events.len(), 4, "休止也占一个事件位置");
    assert_eq!(events[1]["kind"], "Rest");
    assert_eq!(events[2]["durationUnits"], 12, "附点四分 = 12 个 1/8 拍");
    let pitches_to_source: Vec<usize> =
        serde_json::from_value(value["pitchesToSource"].clone()).expect("pitchesToSource");
    assert_eq!(
        pitches_to_source,
        vec![0, 2, 3],
        "休止不进 pitches，但对齐下标要跳过它"
    );

    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    let placement = place(&pitches, -1);
    assert_eq!(
        placement.notes.len(),
        pitches.len(),
        "归位结果与 pitches 等长"
    );
    assert!(placement.is_complete());
}

#[test]
fn g3_chromatic_is_reported_not_snapped() {
    let value = import("g3_chromatic.musicxml");
    assert_eq!(value["ok"], true);
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches.len(), 4);

    let placement = place(&pitches, 0);
    assert!(!placement.is_complete(), "半音必须进 issues，不得静默吸附");
    assert!(
        placement
            .issues
            .iter()
            .any(|issue| matches!(issue.reason, taiyin_core::notation::Reject::Chromatic))
    );
    assert_eq!(
        placement.notes.iter().filter(|n| n.is_none()).count(),
        placement.issues.len()
    );
}

// ────────────────────────────── 真实琴曲 ──────────────────────────────

/// 归位结果压成可比较的序列：`None` 留成 `None`，别让留白在断言里隐身。
fn degrees(placement: &taiyin_core::notation::Placement) -> Vec<Option<(u8, i8)>> {
    placement
        .notes
        .iter()
        .map(|n| n.map(|note| (note.number, note.octave)))
        .collect()
}

/// 走完三环，返回（可弹音数, 编排留白数）。留白条数必须与空位对得上。
fn run_all(placement: &taiyin_core::notation::Placement) -> (usize, usize) {
    let notes: Vec<JianpuNote> = placement.notes.iter().flatten().cloned().collect();
    let arrangement = arrange_sequence(&notes, Tuning::ZhengDiao);
    assert_eq!(arrangement.selections.len(), notes.len());
    assert_eq!(arrangement.candidates_per_note.len(), notes.len());
    let blanks = arrangement
        .selections
        .iter()
        .filter(|s| s.is_none())
        .count();
    assert_eq!(
        arrangement.unplaced.len(),
        blanks,
        "编排留白与归因条数没对上"
    );
    (notes.len(), blanks)
}

/// 《仙翁操》1=F：真实曲目的自然音应当全程零留白。
#[test]
fn real_xianweng_f_is_clean_end_to_end() {
    let value = import("real_xianweng_f.musicxml");
    assert_eq!(value["ok"], true);
    assert_eq!(value["fifths"], -1);
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches, vec![48, 45, 41, 43, 45, 48, 48, 48]);

    let placement = place(&pitches, -1);
    assert!(placement.is_complete(), "五声自然音不该有归位问题");
    assert_eq!(
        degrees(&placement),
        vec![
            (5, 0),
            (3, 0),
            (1, 0),
            (2, 0),
            (3, 0),
            (5, 0),
            (5, 0),
            (5, 0)
        ]
        .into_iter()
        .map(Some)
        .collect::<Vec<_>>(),
        "骨架须与 example-scores.ts 的 xianwengcao 逐项一致"
    );
    assert_eq!(run_all(&placement), (8, 0));
}

/// 同一首移作 1=C：度数是相对宫音的量，换调号不该改变任何东西。
///
/// 这条是 `transposition_for_key` 唯一的「非零位移」端到端证据。
/// 只测 fifths=-1 时位移恒为 0，移调逻辑写错也测不出来。
#[test]
fn real_xianweng_c_transposes_to_the_same_degrees() {
    let f = import("real_xianweng_f.musicxml");
    let c = import("real_xianweng_c.musicxml");
    assert_eq!(c["fifths"], 0, "非 F 调号覆盖");

    let pitches_f: Vec<i32> = serde_json::from_value(f["pitches"].clone()).expect("pitches");
    let pitches_c: Vec<i32> = serde_json::from_value(c["pitches"].clone()).expect("pitches");
    assert_ne!(
        pitches_f, pitches_c,
        "两份谱面音高必须不同，否则这条等于没测"
    );

    let placement_f = place(&pitches_f, -1);
    let placement_c = place(&pitches_c, 0);
    assert_eq!(placement_c.key_offset, 5);
    assert_eq!(placement_c.octave_offset, 0);
    assert_eq!(
        degrees(&placement_c),
        degrees(&placement_f),
        "移调记谱不应改变简谱读数"
    );
}

/// 《花非花》：真实长度上的休止对齐。
#[test]
fn real_huafeihua_keeps_rest_alignment_at_full_length() {
    let value = import("real_huafeihua.musicxml");
    assert_eq!(value["ok"], true);
    let events = value["events"].as_array().expect("events");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(events.len(), 23);
    assert_eq!(pitches.len(), 22, "休止不进 pitches");
    assert_eq!(
        events.iter().filter(|e| e["kind"] == "Rest").count(),
        1,
        "第 4 小节那个休止要在"
    );
    let pitches_to_source: Vec<usize> =
        serde_json::from_value(value["pitchesToSource"].clone()).expect("pitchesToSource");
    assert_eq!(pitches_to_source.len(), pitches.len());
    assert!(
        pitches_to_source.windows(2).all(|w| w[0] < w[1]),
        "对齐下标必须严格升序"
    );
    // 休止在第 4 小节中间（事件下标 10）：它两侧的字，下标必须差 2 而非 1。
    let rest_at = events
        .iter()
        .position(|e| e["kind"] == "Rest")
        .expect("夹具里得有那个休止");
    let before = pitches_to_source
        .iter()
        .position(|&s| s > rest_at)
        .expect("休止后还有音");
    assert_eq!(
        (pitches_to_source[before - 1], pitches_to_source[before]),
        (rest_at - 1, rest_at + 1),
        "pitchesToSource 要真的跨过休止符，而不是 0..n 直排"
    );

    let placement = place(&pitches, -1);
    assert!(placement.is_complete());
    assert_eq!(placement.notes.len(), pitches.len());
    assert_eq!(run_all(&placement), (22, 0));
}

/// 《阳关三叠》蕤宾调（紧五弦）：♯3 落进清角，写得出。
///
/// 防的是「外调一律留白」这种一刀切 —— 见 SOURCE.md。
#[test]
fn real_yangguan_ruibin_sharp3_lands_on_qingjiao() {
    let value = import("real_yangguan.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert!(pitches.contains(&46), "紧五弦那个 B♭ 要在谱面上");

    let placement = place(&pitches, -1);
    assert!(
        placement.is_complete(),
        "B♭ 离宫 5 个半音，是清角，不是半音越界"
    );
    assert!(
        degrees(&placement)
            .iter()
            .filter(|n| **n == Some((4, 0)))
            .count()
            >= 1,
        "♯3 必须落成第 4 级，不能吸附成 3 或 5"
    );
    assert_eq!(run_all(&placement), (10, 0), "第 4 级在正调弦徽表里够得着");
}

/// 《捣衣》清商调（紧二五七弦）：E♭ 落不进七声，必须留白并说明原因。
///
/// 这是 REQ-ATTR-2「不静默吸附」在真实曲目上的证据。
#[test]
fn real_daoyi_qingshang_eb_is_a_reported_blank() {
    let value = import("real_daoyi.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches.len(), 13);

    let placement = place(&pitches, -1);
    let chromatic: Vec<(usize, i32)> = placement
        .issues
        .iter()
        .map(|issue| (issue.index, issue.midi))
        .collect();
    assert_eq!(
        chromatic,
        vec![(0, 51), (4, 39)],
        "两处 E♭（紧二弦/紧七弦）都要报出，且报的是原曲下标"
    );
    assert!(
        placement
            .issues
            .iter()
            .all(|issue| matches!(issue.reason, Reject::Chromatic)),
        "只能报半音，不许混进超八度"
    );
    assert_eq!(
        placement.notes.iter().filter(|n| n.is_none()).count(),
        placement.issues.len(),
        "报几条就得空几格，不能一边留白一边填了个邻音"
    );
    assert_eq!(placement.notes.len(), pitches.len());

    // 编排环只看可弹音：2 处留白后剩 11 音，且编排环自己不再新增留白。
    assert_eq!(run_all(&placement), (11, 0));
}

/// 留白由坐标系决定，不是数据坏了：同一批音高换成本调（1=E♭）再归位一次。
///
/// 界面上「该退给谁改」这句话依赖这个事实 —— 换调能消掉的那部分，
/// 是记谱框架的选择，不该说成「这份谱有问题」。
#[test]
fn real_daoyi_blank_count_moves_with_the_key_frame() {
    let value = import("real_daoyi.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");

    let in_f = place(&pitches, -1);
    let in_eb = place(&pitches, -3);
    assert_eq!(in_f.issues.len(), 2);
    assert_eq!(
        in_eb.issues.len(),
        1,
        "换成清商本调后 E♭ 变成宫音阶内音，留白少一条"
    );
    assert_eq!(
        in_eb.issues[0].index, 9,
        "但会挪出一个新的：A2 不在 E♭ 七声里"
    );
    assert_ne!(
        in_f.issues[0].index, in_eb.issues[0].index,
        "两条断言不能指向同一个下标，否则等于只测了一条"
    );
}

/// 《广陵散》慢商调：一弦散音 C2 是最低可用音，边界上必须可转。
#[test]
fn real_guangling_lowest_open_string_is_reachable() {
    let value = import("real_guangling.musicxml");
    let pitches: Vec<i32> = serde_json::from_value(value["pitches"].clone()).expect("pitches");
    assert_eq!(pitches.iter().min(), Some(&36), "慢二弦 = 一弦同音 C2");

    let placement = place(&pitches, -1);
    assert!(
        placement.is_complete(),
        "36 正好是 PLACEMENT_WINDOW 下界，越界判据不能把它算成超范围"
    );
    assert_eq!(
        degrees(&placement)
            .iter()
            .filter(|n| **n == Some((5, -1)))
            .count(),
        3,
        "三个 C2 都应是低音点的 5"
    );
    assert_eq!(run_all(&placement), (8, 0));
}
