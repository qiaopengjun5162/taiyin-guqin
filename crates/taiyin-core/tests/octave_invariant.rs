//! 八度是硬约束：落点音高必须等于目标音高。
//!
//! 「打谱是在古琴之上**再现**古人的音乐」（吴文光语，田青《古琴的人文精神》引用），
//! 译成代码就是一条不变量：**落点的音高必须等于目标音高**。音高 = 音级 + 八度。
//!
//! 2026-12-01 之前这条只守了一半：`same_degree` 只比音级，八度差用
//! `OCTAVE_PENALTY = 8` 做软排序。更糟的是两边的八度编号**根本不在同一个坐标系**
//! （前端输入不带点 = 0，`Tuning::open_strings()` 把不带点的 `1` 记作 1），
//! 于是「八度差」永远算出 ≥1，那 8 分从头到尾都在乱罚。
//!
//! 现在 `translate_jianpu` 走 `lock_octave`：目标八度可达时只留正对的候选，
//! 编排再多一道 `octave_shift == 0`。这两条用例是那两道闸门——
//! 删掉任一条实现，它们必须变红。

use taiyin_core::jianpu::{JianpuNote, Tuning, arrange_sequence, translate_jianpu};
use taiyin_core::pitch::{PitchContext, PitchQuery, PitchTuning, ToneType, query_to_jianpu};
use taiyin_core::{GuqinNote, NoteType};

fn ctx() -> PitchContext {
    PitchContext {
        tuning: PitchTuning::ZhengDiao,
        concert_pitch: 440.0,
    }
}

fn as_query(note: &GuqinNote) -> PitchQuery {
    let tone = match note.note_type {
        NoteType::SanYin => ToneType::散,
        NoteType::FanYin => ToneType::泛,
        NoteType::AnYin => ToneType::按,
    };
    PitchQuery {
        string_number: note.string_number.get(),
        tone_type: tone,
        hui: note.hui.as_ref().map(|h| h.hui.get()),
        fen_fraction: note
            .hui
            .as_ref()
            .and_then(|h| h.fen)
            .map(|f| f64::from(f) / 10.0),
    }
}

/// 落点实际的简谱唱名（含八度记号），由音高换算而来，不看减字写法。
fn actual_label(note: &GuqinNote) -> String {
    query_to_jianpu(&as_query(note), ctx())
        .map_or_else(|| "无".to_string(), |n| format!("{}{}", n.number, n.octave))
}

/// 目标音高的简谱记号。`octave` 与前端输入同一套：0 = 不带点、1 = 一个点、-1 = 一个逗号。
fn target_label(number: u8, octave: i8) -> String {
    let mark = if octave > 0 {
        "·".repeat(octave as usize)
    } else if octave < 0 {
        ",".repeat((-octave) as usize)
    } else {
        String::new()
    };
    format!("{number}{mark}")
}

/// 目标八度可达时，候选的**首名**必须就在这个八度里。
///
/// 改之前：目标 5· 有 12 个落点就在目标八度（最高 127 分），首名却是
/// 「散六弦」的 5（低一个八度，142 分）——散音比泛音高 20、比按音高 45，
/// 8 分的八度罚分压不住。
#[test]
fn top_candidate_must_sit_in_the_target_octave() {
    for (number, octave) in [(5u8, 1i8), (1, 1), (2, 1), (3, 1), (6, 1), (5, 2), (1, 2)] {
        let want = target_label(number, octave);
        let candidates = translate_jianpu(JianpuNote::new(number, octave), Tuning::ZhengDiao);
        let reachable = candidates.iter().any(|c| actual_label(&c.note) == want);
        assert!(
            reachable,
            "{want} 在正调上应当有落点，否则这条用例的前提不成立"
        );

        let got = actual_label(&candidates[0].note);
        assert_eq!(
            got,
            want,
            "目标 {want} 的首名是 {got}（{:?} 弦{}）——目标八度可达，首名却不在其中",
            candidates[0].note.note_type,
            candidates[0].note.string_number.get()
        );
        // 只查首名不够：把 filter 换成「排个序但不过滤」，首名照样对，
        // 列表里却还混着别的八度，用户点第二个就落错音。所以整张表都要干净。
        let stray: Vec<String> = candidates
            .iter()
            .filter(|c| c.octave_shift != 0)
            .map(|c| format!("{}{:+}", actual_label(&c.note), c.octave_shift))
            .collect();
        assert!(
            stray.is_empty(),
            "目标 {want} 的八度可达，候选里却还有 {} 个差八度的落点：{stray:?}",
            stray.len()
        );
    }
}

/// 目标八度整个不可达时（正调上低于一弦散音 C2 的音），允许放宽，
/// 但每个候选都必须**带出**差了几个八度——不许静默替换。
#[test]
fn unreachable_octave_is_flagged_not_hidden() {
    let candidates = translate_jianpu(JianpuNote::new(1, -1), Tuning::ZhengDiao);
    assert!(
        !candidates.is_empty(),
        "1, 在正调上不可达，但应当给出可弹的邻八度落点"
    );
    assert!(
        candidates.iter().all(|c| c.octave_shift != 0),
        "1, 目标八度不可达，候选不该有人自称「正对」"
    );
    let nearest = candidates[0].octave_shift.unsigned_abs();
    assert!(
        candidates
            .iter()
            .all(|c| c.octave_shift.unsigned_abs() >= nearest),
        "放宽时也该先给最近的八度"
    );
}

/// 编排不许改变音高。它可以让手少动几次，但不能把音换成别的八度。
///
/// 改之前：为断开 7 个连续散音，编排把第 5 音（目标 3）换成「五弦泛音」，
/// 实际响 3·——谱子放出来那个音高了一个八度。原有测试只数技法
/// （`longest_open_run` / `non_open`），不查音高，所以一直没被发现。
#[test]
fn arrangement_must_not_change_pitch() {
    let melodies: [&[(u8, i8)]; 3] = [
        &[(5, 0), (6, 0), (1, 1), (2, 1), (3, 1), (5, 1), (6, 1)],
        &[(5, 0), (6, 0), (3, 0), (6, 0), (5, 0), (6, 0), (3, 0)],
        &[
            (1, 1),
            (2, 1),
            (3, 1),
            (5, 1),
            (6, 1),
            (5, 1),
            (3, 1),
            (2, 1),
            (1, 1),
        ],
    ];

    for melody in melodies {
        let notes: Vec<JianpuNote> = melody
            .iter()
            .map(|&(number, octave)| JianpuNote::new(number, octave))
            .collect();
        let arranged = arrange_sequence(&notes, Tuning::ZhengDiao);

        for (i, selection) in arranged.selections.iter().enumerate() {
            let Some(index) = selection else { continue };
            let note = &arranged.candidates_per_note[i][*index].note;
            let want = target_label(notes[i].number, notes[i].octave);
            let got = actual_label(note);
            assert_eq!(
                got,
                want,
                "第 {} 音：目标 {want}，编排给了 {got}（{:?} 弦{}）。\
                 断散音连缀、少换把都可以，改音高不行",
                i + 1,
                note.note_type,
                note.string_number.get()
            );
        }
    }
}

/// 目标八度不可达时，编排宁可**留白**，也不许借邻八度的落点。
///
/// 这是「宁可留白不编」（`docs/adr/0004` 推论 2）在八度这一维上的具体化：
/// 候选表可以放宽（好让界面告诉人「这个音你弹不出来，最近的在别处」），
/// 但落谱是另一回事——落下去的音会被人照着弹。
#[test]
fn arrangement_leaves_blank_instead_of_borrowing_another_octave() {
    // 正调最低是一弦散音 C2（5,），1,（F1）在琴上不存在。
    let notes = [JianpuNote::new(1, -1), JianpuNote::new(5, 0)];
    let arranged = arrange_sequence(&notes, Tuning::ZhengDiao);
    assert!(
        arranged.selections[0].is_none(),
        "1, 在正调上不可达，编排该留白；实际落了 {:?}",
        arranged.selections[0].map(|i| &arranged.candidates_per_note[0][i].note)
    );
    // 相邻那个够得着的音照常给出落点，不该被前一个音的留白连累。
    assert!(
        arranged.selections[1].is_some(),
        "5 在正调上可达，不该跟着留白"
    );
}
