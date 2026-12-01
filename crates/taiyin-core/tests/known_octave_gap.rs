//! 已知缺陷 L-037：八度只是**软罚分**（`OCTAVE_PENALTY = 8`），不是硬约束。
//!
//! 「打谱是在古琴之上**再现**古人的音乐」（吴文光语，田青《古琴的人文精神》引用），
//! 译成代码就是一条不变量：**落点的音高必须等于目标音高**。
//! 现有实现只保证「音级」相等（`same_degree` 只比 `number`），八度差一个只扣 8 分——
//! 而散音满分比按音高 45 分，8 分压不住，于是高音区的默认落点会掉一个八度。
//!
//! 这两条用例现在 **`#[ignore]`**：修好之前 `--run-ignored` 会红，那就是复现证据；
//! 修好后删掉 `#[ignore]` 行，它们就变成闸门（进 `cargo nextest run`，CI 自动跑）。
//!
//! 复现：`cargo nextest run -p taiyin-core --run-ignored all -E 'test(octave)'`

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

/// 简谱目标对应的唱名。正调下「三弦所在组」记为无记号，
/// 于是 `octave = 1` → `""`、`2` → `"·"`、`0` → `","`。
fn target_label(number: u8, octave: i8) -> String {
    let mark = if octave >= 2 {
        "·".repeat((octave - 1) as usize)
    } else if octave <= 0 {
        ",".repeat((1 - octave) as usize)
    } else {
        String::new()
    };
    format!("{number}{mark}")
}

/// 候选的首名必须落在目标八度——只要目标八度在琴上可达。
///
/// 5·· 在正调上有 16 个可达落点（泛音/按音），但当前首名是「散六弦」，
/// 比目标低一个八度：score 142 = 散音 150 − 八度罚 8，压过了对八度的泛音 127。
#[test]
#[ignore = "已知缺陷 L-037（docs/error-ledger.md）：八度只罚分不硬筛"]
fn top_candidate_must_sit_in_the_target_octave() {
    for (number, octave) in [(5u8, 2i8), (1, 2), (2, 2), (3, 2), (6, 2)] {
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
    }
}

/// 编排不许改变音高。它可以让手少动几次，但不能把音换成别的八度。
///
/// 现有实现会：为了断开 7 个连续散音，把目标 `3` 换成「五弦泛音」，实际响 `3·`——
/// 谱子放出来那个音高了一个八度。原有测试只数技法（`longest_open_run` / `non_open`），
/// 不查音高，所以这条一直没被发现。
#[test]
#[ignore = "已知缺陷 L-037（docs/error-ledger.md）：断散音连缀会借错八度的落点"]
fn arrangement_must_not_change_pitch() {
    let melody: Vec<JianpuNote> = [(5u8, 0i8), (6, 0), (1, 1), (2, 1), (3, 1), (5, 1), (6, 1)]
        .into_iter()
        .map(|(number, octave)| JianpuNote::new(number, octave))
        .collect();

    let arranged = arrange_sequence(&melody, Tuning::ZhengDiao);
    let mut wrong = Vec::new();
    for (i, selection) in arranged.selections.iter().enumerate() {
        let Some(index) = selection else { continue };
        let note = &arranged.candidates_per_note[i][*index].note;
        let want = target_label(melody[i].number, melody[i].octave);
        let got = actual_label(note);
        if got != want {
            wrong.push(format!(
                "第 {} 音：目标 {want}，实际 {got}（{:?} 弦{}）",
                i + 1,
                note.note_type,
                note.string_number.get()
            ));
        }
    }
    assert!(
        wrong.is_empty(),
        "编排改变了音高：{wrong:?}。断散音连缀不许借别的八度"
    );
}
