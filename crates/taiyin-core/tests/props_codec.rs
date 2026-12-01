//! 属性测试（二）：编码与解析的往返不变量。
//!
//! `src/props.rs` 守的是**音高**（全域可算、单调、往返、谐波自洽）。
//! 这一份守另外两块——**减字编码**与**简谱解析**：两者都是「换一端就重新写一遍」
//! 的高风险区，也都是**字符串 ↔ 结构**的双向转换，往返不变量正好能证。
//!
//! # 为什么这块该有属性测试
//!
//! `docs/error-ledger.md` 的「还没被闸门守住的部分」写着：属性测试只覆盖音高，
//! 减字序列化与简谱解析都没属性测试。这两处各出过一次事故：
//!
//! - 2026-12-01：曲谱指纹漏了 `structureMark`，**加个记号被当成没改过**，
//!   关页面不提示、载入别的谱直接覆盖（L-034 那类「字段清单靠手抄」）。
//! - 时值表被三个端各抄一份，附点算错的表现是「听起来像跑调、看起来像排版错」。
//!
//! 手写用例只能覆盖「我想到的组合」。编码/解析的失败面是**组合**：
//! 3 音色 × 5 左手 × 13 徽 × 10 分 × 21 走手音 × 26 指法 × 7 弦 ≈ 三百多万种，
//! 手写用例永远只有个位数。这里随机抽 256 组去撞，撞到就是真错。
//!
//! # 为什么放在 `tests/` 而不是 `src/props.rs`
//!
//! 两个理由：
//!
//! 1. 这些性质**全部走公开 API**（`encode` / `decode` / `parse_jianpu` / `units_of`），
//!    不需要 `pub(crate)` 特权，放集成测试里语义更准确：它验的是**对外契约**。
//! 2. `crates/taiyin-core/src/**` 的任何改动（包括只动注释）都会改变
//!    `apps/miniprogram-wasm-probe/scripts/wasm-provenance.json` 的源码指纹，
//!    按项目铁律要重跑 `just rebuild-probe-wasm` 并提交三份 WASM 产物。
//!    **纯测试代码不该产生这个成本**——它不进产物，也不该进指纹。
//!
//! # 断言的四组性质
//!
//! 1. **码是规范形**：任何完整减字都编得出码，且「解码 → 再编码」得到同一串码
//! 2. **规范化是显式且有限的**：散音忽略左手/徽位、泛音丢掉走手音，除此之外一字不差
//! 3. **不完整就不给码**：缺必需部件时必须 `Err`，不能给一个别人照着打不出来的码
//! 4. **解析器的输出永远合法**：任意胡乱输入都不 panic，产出的每一项时值自洽
//! 5. **分隔符不参与语义、延音线只加拍不增项**

use proptest::prelude::*;

use taiyin_core::jianpu_parse::{ParsedItem, item_units, parse_jianpu, units_of};
use taiyin_core::jianzi_code::{decode, encode};
use taiyin_core::jianzi_dictionary::{JianziDictState, is_complete};

// ──────────────────────────────────────────────
// 一、减字码：把「减字」压成串、再读回来
// ──────────────────────────────────────────────

/// 域里的全部取值。**这里是输入生成器，不是断言表**——码表改了，
/// 这里不用跟着改；改了之后往返对不上，测试会自己红。
const TONES: [&str; 3] = ["散", "泛", "按"];
const LEFT_FINGERS: [&str; 5] = ["大", "食", "中", "名", "跪"];
const HUIS: [&str; 13] = [
    "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
];
const FENS: [&str; 10] = [
    "一分", "二分", "三分", "四分", "五分", "六分", "七分", "八分", "九分", "半",
];
const SLIDES: [&str; 21] = [
    "绰", "注", "急", "吟", "猱", "绰吟", "绰猱", "注吟", "注猱", "细吟", "细猱", "游吟", "游猱",
    "荡吟", "荡猱", "飞吟", "飞猱", "圆吟", "圆猱", "定吟", "定猱",
];
const ACTIONS: [&str; 26] = [
    "勾", "挑", "抹", "打", "摘", "托", "剔", "劈", "抹挑", "勾剔", "抹勾", "打摘", "轮", "锁",
    "涓", "历", "拂", "半扶", "长锁", "短锁", "背锁", "圆锁", "半涓", "反涓", "叠涓", "连涓",
];
const STRINGS: [&str; 7] = ["一", "二", "三", "四", "五", "六", "七"];

/// 生成一个「字段齐全」的减字状态。
///
/// 刻意把左手/徽位/分/走手音也塞进散音：真实数据里散音的这几个字段可能是
/// `null`，也可能因为用户先按音后改散音而留着旧值。**编码必须只看该看的字段**，
/// 这就是下面 `canonical` 要钉住的东西。
fn state_strategy() -> impl Strategy<Value = JianziDictState> {
    (
        prop::sample::select(TONES.to_vec()),
        prop::sample::select(LEFT_FINGERS.to_vec()),
        prop::sample::select(HUIS.to_vec()),
        prop::option::of(prop::sample::select(FENS.to_vec())),
        prop::option::of(prop::sample::select(SLIDES.to_vec())),
        prop::sample::select(ACTIONS.to_vec()),
        prop::sample::select(STRINGS.to_vec()),
    )
        .prop_map(
            |(tone, left, hui, fen, slide, action, string)| JianziDictState {
                tone_type: tone.to_string(),
                left_finger: Some(left.to_string()),
                hui: Some(hui.to_string()),
                fen: fen.map(str::to_string),
                slide: slide.map(str::to_string),
                right_action: Some(action.to_string()),
                string_number: Some(string.to_string()),
            },
        )
}

/// 编码**应当**保留的那部分状态——也就是往返之后该得到的形状。
///
/// 两处规范化是有规格依据的，不是测试在迁就实现：
/// - **散音**：左手与徽位对它没有意义（空弦不按），分位更不会有；
/// - **泛音**：虚按取音，手指不移动，走手音（绰/注/吟/猱）写不出来。
///   `jianzi_code::encode` 的注释原话是「泛音虚按取音，滑不动」。
///
/// 除这两条之外，**一个字段都不许丢**。这条断言的价值在于：以后谁再给
/// 减字加字段（就像当初加 `structureMark`），往返一定对不上，测试立刻红。
fn canonical(state: &JianziDictState) -> JianziDictState {
    let mut out = state.clone();
    if out.tone_type == "散" {
        out.left_finger = None;
        out.hui = None;
        out.fen = None;
        out.slide = None;
    }
    if out.tone_type == "泛" {
        out.slide = None;
    }
    out
}

proptest! {
    /// 性质 1：完整减字一定编得出码，且码只含小写字母与数字。
    ///
    /// 「编不出码」在这里是真错误：它是 `is_complete` 与码表**互相不一致**的信号
    /// （某个指法在完整性判定里算数，码表里却找不到字母）。
    #[test]
    fn every_complete_state_encodes(state in state_strategy()) {
        let Ok(code) = encode(&state) else {
            prop_assert!(false, "完整减字却编不出码：{state:?}");
            return Ok(());
        };
        prop_assert!(
            code.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()),
            "码里出现非法字符：{code}"
        );
        prop_assert!(code.len() <= 16, "码超过长度上限：{code}");
        prop_assert!(code.starts_with(['s', 'f', 'a']), "码没带音色前缀：{code}");
    }

    /// 性质 2：解码结果 = 规范化后的原状态（一处不许多、一处不许少）。
    #[test]
    fn decode_returns_the_canonical_state(state in state_strategy()) {
        let code = encode(&state).expect("完整减字应编得出码");
        let back = match decode(&code) {
            Ok(s) => s,
            Err(e) => {
                prop_assert!(false, "自己编的码读不回来：{code} / {e}");
                return Ok(());
            }
        };
        prop_assert_eq!(&back, &canonical(&state), "码 {} 往返后状态不一致", code);
        prop_assert!(is_complete(&back), "解出来的状态不完整：{back:?}");
    }

    /// 性质 3：码是**规范形**——「编码 → 解码 → 再编码」回到同一串。
    ///
    /// 这条比「状态相等」更接近用户路径：文本谱导出的是码，别人粘回来的是码。
    /// 如果解码器产出的是另一种写法（比如把 `tu` 写成 `t`），状态看着没错、
    /// 码却来回漂，文本谱就变成「每个人手里一份不一样」。
    #[test]
    fn code_survives_a_round_trip(state in state_strategy()) {
        let first = encode(&state).expect("完整减字应编得出码");
        let back = decode(&first).expect("自己编的码应读得回来");
        let second = encode(&back).expect("解出来的状态应能再编码");
        prop_assert_eq!(first, second);
    }

    /// 性质 4：码的读法对大小写与空白不敏感。
    ///
    /// 用户抄码会抄成 `Ad9G4`、也会在中间加空格（老谱排版习惯）。
    /// 这两种写法不该被当成「码写错了」。
    #[test]
    fn code_reading_ignores_case_and_spaces(state in state_strategy()) {
        let code = encode(&state).expect("完整减字应编得出码");
        let base = decode(&code).expect("自己编的码应读得回来");
        let upper = decode(&code.to_uppercase()).expect("大写码应读得回来");
        let spaced: String = code.chars().flat_map(|c| [c, ' ']).collect();
        let padded = decode(&format!("  {spaced} ")).expect("带空白的码应读得回来");
        prop_assert_eq!(&base, &upper);
        prop_assert_eq!(&base, &padded);
    }

    /// 性质 5：任意乱写的串，要么报错，要么给出**完整且能再编码**的状态。
    ///
    /// 半成品状态是最坏的输出：界面会画出半个减字，导出的文本谱那一格是空的，
    /// 而调用方以为解码成功了。
    #[test]
    fn any_string_decodes_to_a_complete_state_or_an_error(raw in junk_strategy()) {
        if let Ok(state) = decode(&raw) {
            prop_assert!(is_complete(&state), "解出半成品：{raw:?} → {state:?}");
            prop_assert!(encode(&state).is_ok(), "解出的状态再编码失败：{raw:?} → {state:?}");
        }
    }

    /// 性质 6：缺任何一项必需部件都必须拒绝编码。
    ///
    /// 编码器的承诺是「宁可不给码，也不给一个别人照着打不出来的码」。
    /// 这条把承诺变成可执行断言——少哪一项都编得出来，就等于承诺作废。
    #[test]
    fn incomplete_states_are_refused(mut state in state_strategy(), which in 0usize..4) {
        // 必需部件按音色不同：散音只要右手 + 弦序
        let mut slots: Vec<&mut Option<String>> = Vec::new();
        if state.tone_type == "散" {
            slots.push(&mut state.right_action);
            slots.push(&mut state.string_number);
        } else {
            slots.push(&mut state.left_finger);
            slots.push(&mut state.hui);
            slots.push(&mut state.right_action);
            slots.push(&mut state.string_number);
        }
        let index = which % slots.len();
        *slots[index] = None;

        prop_assert!(
            encode(&state).is_err(),
            "缺了第 {} 项必需部件，仍然编出了码：{state:?}",
            index + 1
        );
    }
}

// ──────────────────────────────────────────────
// 二、简谱解析：把用户粘进来的一行字变成音符
// ──────────────────────────────────────────────

/// 合法的单位数（1 单位 = 1/8 拍）。与 `jianpu_parse::beat_name` 的覆盖范围一致。
const CANON_UNITS: [u32; 9] = [2, 3, 4, 6, 8, 12, 16, 24, 32];

/// 乱写的字符池：既要有像码的，也要有完全不像的（中文、空白、emoji）。
const JUNK_CHARS: [char; 22] = [
    '0', '1', '5', '9', 'a', 'g', 't', 'u', '·', ',', '_', '.', '-', '|', ' ', '\t', '\n', '大',
    '九', '勾', '音', '🎵',
];

fn junk_strategy() -> impl Strategy<Value = String> {
    prop_oneof![
        any::<String>(),
        prop::collection::vec(prop::sample::select(JUNK_CHARS.to_vec()), 0..16)
            .prop_map(|chars| chars.into_iter().collect::<String>()),
    ]
}

/// 合法音符片段：数字 + 八度记号 + 减时线 + 附点。
fn note_token_strategy() -> impl Strategy<Value = String> {
    (1u8..=7, -2i8..=2, 0usize..=2, any::<bool>()).prop_map(|(number, octave, under, dot)| {
        let mut token = number.to_string();
        for _ in 0..octave.abs() {
            token.push(if octave > 0 { '·' } else { ',' });
        }
        token.extend(std::iter::repeat_n('_', under));
        if dot {
            token.push('.');
        }
        token
    })
}

/// 合法休止片段：`0` + 减时线 + 附点。
fn rest_token_strategy() -> impl Strategy<Value = String> {
    (0usize..=2, any::<bool>()).prop_map(|(under, dot)| {
        let mut token = String::from("0");
        token.extend(std::iter::repeat_n('_', under));
        if dot {
            token.push('.');
        }
        token
    })
}

fn token_strategy() -> impl Strategy<Value = String> {
    prop_oneof![note_token_strategy(), rest_token_strategy()]
}

/// 一项必须满足的全部约束——解析器无论吃了什么，吐出来的都得是这个形状。
fn assert_valid_item(item: &ParsedItem, context: &str) {
    let (units, duration, dotted) = match item {
        ParsedItem::Note {
            number,
            octave,
            units,
            duration,
            dotted,
            raw,
        } => {
            assert!((1..=7).contains(number), "{context}：音级 {number} 越界");
            assert!(octave.abs() <= 2, "{context}：八度 {octave} 越界");
            assert!(!raw.is_empty(), "{context}：raw 为空");
            (units, duration, dotted)
        }
        ParsedItem::Rest {
            units,
            duration,
            dotted,
            raw,
        } => {
            assert!(!raw.is_empty(), "{context}：休止符 raw 为空");
            (units, duration, dotted)
        }
    };
    assert!(
        CANON_UNITS.contains(units),
        "{context}：时值 {units} 不在任何传统时值名里"
    );
    assert_eq!(
        units_of(duration, *dotted),
        Some(*units),
        "{context}：时值名「{duration}」(附点={dotted}) 反算不回 {units} 单位——\
         两条换算路径已经漂了"
    );
}

proptest! {
    /// 性质 7：单个合法片段解析成且仅成一个项，字段原样回显。
    #[test]
    fn one_valid_token_yields_exactly_one_item(token in token_strategy()) {
        let items = parse_jianpu(&token);
        prop_assert_eq!(items.len(), 1, "片段 {:?} 解析出 {} 项", token, items.len());
        let item = &items[0];
        assert_valid_item(item, &token);
        let raw = match item {
            ParsedItem::Note { raw, .. } | ParsedItem::Rest { raw, .. } => raw,
        };
        prop_assert_eq!(raw, &token, "raw 应原样保留片段本身（界面靠它回显）");
    }

    /// 性质 8：分隔符不参与语义。
    ///
    /// 空格、制表、竖线、换行在老谱排版里混着用；多敲几个也不该改变音符。
    /// 如果哪天有人把 `|` 当成了别的东西（比如小节线语义），这条会红。
    #[test]
    fn separators_do_not_change_the_result(
        tokens in prop::collection::vec(token_strategy(), 1..6),
        style in 0usize..5,
    ) {
        let separators = [" ", "|", "\t", "\n", "  |  "];
        let sep = separators[style % separators.len()];
        let spaced = tokens.join(" ");
        let exotic = tokens.join(sep);
        let base = parse_jianpu(&spaced);
        let other = parse_jianpu(&format!(" {exotic} "));
        prop_assert_eq!(base.len(), tokens.len());
        prop_assert_eq!(&base, &other);
    }

    /// 性质 9：延音线只给末项加拍，不新增项。
    ///
    /// 一拍一拍地延长是简谱唯一的「加长」写法。写坏的样子很隐蔽：
    /// 把 `5 -` 拆成两个音，谱面上看不出差异（都是四分音符加一条横线），
    /// 播放却会多弹一次；导出再粘回时整拍消失。
    #[test]
    fn ties_extend_the_last_item_without_adding_any(
        tokens in prop::collection::vec(token_strategy(), 1..6),
        dashes in 0usize..4,
    ) {
        let plain = tokens.join(" ");
        let tied = if dashes == 0 {
            plain.clone()
        } else {
            format!("{plain} {}", "- ".repeat(dashes).trim_end())
        };
        let base = parse_jianpu(&plain);
        let extended = parse_jianpu(&tied);

        prop_assert_eq!(
            extended.len(),
            base.len(),
            "延音线改变了项数：{:?} → {} 项（原 {} 项）",
            tied,
            extended.len(),
            base.len()
        );
        // 除末项之外一律不动
        for (before, after) in base.iter().zip(extended.iter()).take(base.len() - 1) {
            prop_assert_eq!(before, after);
        }
        let before = item_units(base.last().expect("非空"));
        let after = item_units(extended.last().expect("非空"));
        prop_assert!(after >= before, "延音线让末项变短了：{before} → {after}");
        prop_assert_eq!(
            (after - before) % 8,
            0,
            "一条延音线应加一拍（8 单位），实际 {} → {}",
            before,
            after
        );
    }

    /// 性质 10：胡乱输入既不 panic，也只产出合法项。
    ///
    /// 用户会整段粘贴带标题、页码、标点的文本。既有行为是「认不出的片段跳过」，
    /// 那跳过的部分**不能污染**认出来的部分。
    #[test]
    fn junk_input_never_panics_and_only_yields_valid_items(raw in junk_strategy()) {
        let items = parse_jianpu(&raw);
        for item in &items {
            assert_valid_item(item, &format!("输入 {raw:?}"));
        }
    }

    /// 性质 11：解析是**确定**的——同一份输入两次解析必须完全一致。
    ///
    /// 看起来是废话，但 `parse_jianpu` 里有 `raw` 就地追加（延音线），
    /// 只要哪天把状态挂进了静态缓存或复用缓冲，就会出现「第二遍不一样」。
    #[test]
    fn parsing_is_deterministic(raw in junk_strategy()) {
        prop_assert_eq!(parse_jianpu(&raw), parse_jianpu(&raw));
    }
}

/// 泛音带走的走手音**必须**被丢掉——把这条规格显式钉住，而不是靠 `canonical` 隐含。
///
/// 反过来也成立：按音的走手音一个都不许丢。两条合起来是「舍弃是有限的、有理由的」，
/// 而不是「编码器随手扔字段」。
#[test]
fn slides_are_dropped_only_for_harmonics() {
    let state = JianziDictState {
        tone_type: "泛".into(),
        left_finger: Some("大".into()),
        hui: Some("九".into()),
        fen: None,
        slide: Some("绰吟".into()),
        right_action: Some("勾".into()),
        string_number: Some("四".into()),
    };
    let back = decode(&encode(&state).expect("泛音减字应编得出码")).expect("码应读得回来");
    assert_eq!(back.slide, None, "泛音虚按取音，不该带着走手音");

    let pressed = JianziDictState {
        tone_type: "按".into(),
        slide: Some("绰吟".into()),
        ..state
    };
    let back = decode(&encode(&pressed).expect("按音减字应编得出码")).expect("码应读得回来");
    assert_eq!(
        back.slide.as_deref(),
        Some("绰吟"),
        "按音的走手音被编码器丢了——这是信息损失，不是规范化"
    );
}
