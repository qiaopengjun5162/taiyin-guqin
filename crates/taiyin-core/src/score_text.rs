//! 曲谱 → 纯文本对照谱（简谱 / 减字 / 歌词 / 减字码 四行）。
//!
//! # 为什么在核心
//!
//! 这段排版原本在 `apps/web/src/lib/score-export.ts`（130 行）。它不碰浏览器 API，
//! 只做字符串拼接，但**排版规则是有意义的口径**：四行必须在小节线处同时断开，
//! 不然「简谱 / 减字 / 歌词」上下就对不齐；减字后面挂的结构记号（少息、再作）
//! 不在四宫格里、也不在减字码体系内，漏挂一次，「导出再读回」就把记号吞了。
//!
//! 这类规则各端抄一份，漂移的方式是「看起来都对、粘回去对不上」——比报错难查。
//! 现在网页、App、小程序共用这一份；前端只剩触发下载。
//!
//! # 与迁移前 TS 实现的关系
//!
//! 逐字符等价。`golden_matches_typescript_implementation` 里两份文本是
//! **迁移前的 TS 实现**在 2026-12-01 跑出来的，不是 Rust 自己生成的。
//!
//! 两处容易「看着一样、字节不一样」的地方：
//!
//! 1. **`padEnd(4)` 数的是 UTF-16 码元**，不是字符。减字基本在 BMP 私用区，
//!    两者相同；但一旦有人往歌词里放一个 emoji（代理对，JS 算 2），按字符数补位
//!    就会少补一格、上下错开。这里按 UTF-16 长度补，与 JS 一致。
//! 2. **拍数用 f64 累加**，与小节线判定是 `acc + beats > beats_per_bar` 的
//!    严格大于。改成 `>=` 会让「正好填满一小节」的谱多出一条小节线。

use serde::Deserialize;

use crate::jianzi_text::{JianziState, duration_to_beats, jianzi_to_text};

/// 每个格子的显示宽度（码元数）。四行共用，保证上下对齐。
const CELL_WIDTH: usize = 4;

/// 时值 → 减字码的码尾数字。
///
/// 与 `jianzi_code::DURATION_TOKENS`、前端 `DURATION_CODE` 是同一张表；
/// `verify-duration-code-contract.mjs` 守着三处不许漂。
fn duration_code(duration: &str) -> Option<&'static str> {
    match duration {
        "全" => Some("1"),
        "二分" => Some("2"),
        "四分" => Some("4"),
        "八分" => Some("8"),
        "十六分" => Some("16"),
        _ => None,
    }
}

/// 时值名是否在可导出表里。结构化导出与文本导出共用这张表，不各抄一份。
pub(crate) fn duration_is_exportable(duration: &str) -> bool {
    duration_code(duration).is_some()
}

/// 补空格到 `CELL_WIDTH` 个 UTF-16 码元（已够宽就原样返回，与 `padEnd` 一致）。
fn pad_cell(s: &str) -> String {
    let width = s.encode_utf16().count();
    if width >= CELL_WIDTH {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len() + CELL_WIDTH - width);
    out.push_str(s);
    out.push_str(&" ".repeat(CELL_WIDTH - width));
    out
}

/// 简谱数字 + 八度记号 → 文本里的写法（`1··` / `1,` 这种）。
fn jianpu_cell(number: Option<&str>, octave: &str) -> String {
    // 空串也算「没有」：TS 那边的判断是 `if (!number)`，"" 是 falsy。
    let Some(n) = number.filter(|s| !s.is_empty()) else {
        return "-".to_string();
    };
    match octave {
        "··" => format!("{n}··"),
        "·" => format!("{n}·"),
        ",," => format!("{n},,"),
        "," => format!("{n},"),
        _ => n.to_string(),
    }
}

/// 减字码格：`ad9g4` 或带时值的 `ad9g4:8.`；休止符用 `r` 占位。
///
/// 休止符没有减字码，但那一拍必须占位——不写出来，粘回时整拍凭空消失。
fn code_cell(
    code: Option<&str>,
    is_rest: bool,
    duration: &str,
    dotted: bool,
    annotate: bool,
) -> Option<String> {
    let code = code.filter(|s| !s.is_empty());
    if !annotate {
        return Some(code.unwrap_or("-").to_string());
    }
    // 休止符没有码，但要占位；既没有码又不是休止符就写 "-"。
    // 只有「时值名不认识」才返回 None——那才是调用方要报错的情形。
    let Some(head) = (if is_rest { Some("r") } else { code }) else {
        return Some("-".to_string());
    };
    let tail = duration_code(duration)?;
    Some(format!("{head}:{tail}{}", if dotted { "." } else { "" }))
}

/// 分段标记：这一音是某一段的**头一个音**。
///
/// 分段为什么长在音符上、而不是一份「第几个音起一段」的独立表：
/// 下标做锚点的写法，只要用户在段前插一个音、删一个音，所有段头就整体错位，
/// 而且错得没有声音（谱还是打出来的，只是段分到了别处）。把标记挂在音符对象上，
/// 插入 / 删除 / 撤销 / 草稿 / 存档都不需要额外同步——它跟着那个音走。
#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct SectionMark {
    /// 小标题（如「引子」「入慢」）。不给就是「有段无题」，只写段号。
    pub(crate) title: Option<String>,
}

/// 输入里的一个音（只要排版用得上的字段）。
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct TextNote {
    pub(crate) jianpu_number: Option<String>,
    pub(crate) jianpu_octave: String,
    pub(crate) duration: String,
    pub(crate) jianpu_dot: bool,
    pub(crate) lyric: Option<String>,
    pub(crate) jianzi: JianziState,
    /// 此音起一段；`None` = 接着上一段写下去。
    pub(crate) section: Option<SectionMark>,
}

impl Default for TextNote {
    fn default() -> Self {
        Self {
            jianpu_number: None,
            jianpu_octave: String::new(),
            duration: "四分".to_string(),
            jianpu_dot: false,
            lyric: None,
            jianzi: JianziState::default(),
            section: None,
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct TextExportOptions {
    pub(crate) title: Option<String>,
    /// 每小节拍数。`None` 时按 4 拍（与 JS 的默认参数一致）。
    pub(crate) beats_per_bar: Option<f64>,
    /// 定弦显示名（如「蕤宾调 · 紧五弦 · 1=B♭」）。不给就不写这一行。
    pub(crate) tuning: Option<String>,
    /// 别名（一名多叫的写法，如「《流水》又名《七十二滚拂》」）。
    ///
    /// 三者（别名 / 解题 / 后记）来自明代琴谱的六段式：标题 → 别名 → 所用调 →
    /// 琴操解题 → 曲谱 → 后记。它们都是**谱面的题跋**，不是「备注」：
    /// 传统里别人的名字、编谱者对这首曲子的交代，就长在谱的头尾上。
    /// 空串与缺省都当「没给」，全部不给时输出与原文本逐字节相同。
    pub(crate) alias: Option<String>,
    /// 琴操解题（这首曲子是什么、根据什么、为何这样分段）。写在定弦之后。
    pub(crate) annotation: Option<String>,
    /// 后记（打谱者的体会 / 版本交代）。写在谱末「共 N 音」之后。
    pub(crate) postscript: Option<String>,
    /// 每音的减字码，与 notes 等长；编不出码的位置是 `null`。
    pub(crate) codes: Option<Vec<Option<String>>>,
    /// 给码标上时值（`ad9g4:8.`），让导出的文本能被「减字码入谱」原样读回。
    pub(crate) annotate_rhythm: bool,
}

#[derive(Deserialize)]
struct FormatRequest {
    notes: Vec<TextNote>,
    #[serde(default)]
    options: TextExportOptions,
}

/// 顶层入口：JSON 进、纯文本出。
///
/// 出错（时值名不在表里）返回 `Err`，而不是把 `undefined` 之类的字样写进文件。
pub fn format_json(input_json: &str) -> Result<String, String> {
    let (notes, options) = parse_request(input_json)?;
    format_score(&notes, &options)
}

/// 解析导出入参（文本导出与结构化导出共用同一份 wire）。
pub(crate) fn parse_request(
    input_json: &str,
) -> Result<(Vec<TextNote>, TextExportOptions), String> {
    let req: FormatRequest =
        serde_json::from_str(input_json).map_err(|e| format!("导出参数解析失败：{e}"))?;
    Ok((req.notes, req.options))
}

/// 印刷段头要写的字。输入 `{"titles":[null,"入慢"]}`，
/// 输出 `{"headings":["一","二、入慢"]}`。
///
/// 屏幕上的段头只写段名（`入慢`），纸上的谱要带段号（`一、入慢`）——
/// 段号是顺序算出来的，**同一张编号表只能有一个主人**。前端自己想印段号时
/// 来问核心，而不是在 TS 里再抄一份「一二三」：抄了之后纸上写「三」、
/// 导出文本写「四」的那天，没人会发现。
///
/// `titles` 与段头一一对应，`null` 表示「有段无题」（只印段号）。
pub fn headings_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct HeadingTitles {
        #[serde(default)]
        titles: Vec<Option<String>>,
    }

    let req: HeadingTitles =
        serde_json::from_str(input_json).map_err(|e| format!("段头参数解析失败：{e}"))?;
    let headings: Vec<String> = req
        .titles
        .iter()
        .enumerate()
        .map(|(index, title)| {
            let mark = SectionMark {
                title: title.clone(),
            };
            section_heading(&mark, index + 1)
        })
        .collect();
    serde_json::to_string(&serde_json::json!({ "headings": headings }))
        .map_err(|e| format!("段头序列化失败：{e}"))
}

/// 一段的四行（简谱 / 减字 / 歌词 / 码）。
///
/// 分段的做法就是「攒一段、落一段」：段首把上一段落下来再写段头，
/// 于是四行永远在同一条竖线上一起断——不分段时整首只有一个块，
/// 输出与老格式逐字节相同。
#[derive(Default)]
struct Block {
    jianpu: Vec<String>,
    jianzi: Vec<String>,
    lyric: Vec<String>,
    code: Vec<String>,
}

impl Block {
    /// 四行同时追加同一个小节线，保证上下不错位。
    fn push_bar(&mut self) {
        for row in [
            &mut self.jianpu,
            &mut self.jianzi,
            &mut self.lyric,
            &mut self.code,
        ] {
            row.push("|".to_string());
        }
    }

    fn is_empty(&self) -> bool {
        self.jianpu.is_empty() && self.jianzi.is_empty()
    }

    /// 落成文本块，末尾补一个空行。
    ///
    /// `even_if_empty`：整首没有音时也要落出那两行空白，否则空谱导出的文本
    /// 与迁移前不一致（老实现无条件 push 四行）。段首调用时传 false——
    /// 第一个音就起段的话，上一段一个字都没有，落下去会凭空多出两行空白。
    fn flush(
        &mut self,
        lines: &mut Vec<String>,
        has_lyric: bool,
        has_codes: bool,
        even_if_empty: bool,
    ) {
        if self.is_empty() && !even_if_empty {
            return;
        }
        let trimmed = |v: &Vec<String>| v.join(" ").trim_end().to_string();
        lines.push(trimmed(&self.jianpu));
        lines.push(trimmed(&self.jianzi));
        if has_lyric {
            lines.push(trimmed(&self.lyric));
        }
        if has_codes {
            lines.push(trimmed(&self.code));
        }
        lines.push(String::new());
        *self = Block::default();
    }
}

/// 段号用汉字：琴谱上写「一、二、三」，不写阿拉伯数字。
///
/// 只做到九十九。琴曲分段极少过二十，再往上宁可写阿拉伯数字，
/// 也不写一个自己都不敢保证对的大数汉字。
fn chinese_ordinal(n: usize) -> String {
    const DIGITS: [&str; 10] = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    match n {
        0 => "〇".to_string(),
        1..=9 => DIGITS[n].to_string(),
        10 => "十".to_string(),
        11..=19 => format!("十{}", DIGITS[n - 10]),
        20..=99 => {
            let (tens, ones) = (n / 10, n % 10);
            if ones == 0 {
                format!("{}十", DIGITS[tens])
            } else {
                format!("{}十{}", DIGITS[tens], DIGITS[ones])
            }
        }
        _ => n.to_string(),
    }
}

/// 段头一行：`一、引子`，没有小标题时只有段号。
pub(crate) fn section_heading(section: &SectionMark, ordinal: usize) -> String {
    let number = chinese_ordinal(ordinal);
    match section
        .title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        Some(title) => format!("{number}、{title}"),
        None => number,
    }
}

/// 排版主体。四行同时在小节线处断开，这是「上下对得齐」的唯一保证。
fn format_score(notes: &[TextNote], opts: &TextExportOptions) -> Result<String, String> {
    let beats_per_bar = opts.beats_per_bar.unwrap_or(4.0);
    let mut lines: Vec<String> = Vec::new();

    // 空串按「没给」处理：TS 那边是 `if (title || tuning)`，"" 是 falsy。
    let nonempty = |v: &Option<String>| {
        v.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let title = nonempty(&opts.title);
    let alias = nonempty(&opts.alias);
    let tuning = nonempty(&opts.tuning);
    let annotation = nonempty(&opts.annotation);
    let postscript = nonempty(&opts.postscript);
    // 顺序照传统：标题 → 别名 → 所用调 → 解题。四处都空时整块不出现。
    if title.is_some() || alias.is_some() || tuning.is_some() || annotation.is_some() {
        if let Some(title) = title {
            lines.push(format!("# {title}"));
        }
        if let Some(alias) = alias {
            lines.push(format!("别名：{alias}"));
        }
        if let Some(tuning) = tuning {
            lines.push(format!("定弦：{tuning}"));
        }
        if let Some(annotation) = annotation {
            lines.push(format!("解题：{annotation}"));
        }
        lines.push(String::new());
    }

    let has_lyric = notes
        .iter()
        .any(|n| !n.lyric.as_deref().unwrap_or("").trim().is_empty());
    let has_codes = opts.codes.as_ref().is_some_and(|c| !c.is_empty());

    let mut block = Block::default();

    let mut acc = 0.0_f64;
    let mut section_ordinal = 0usize;
    for (index, note) in notes.iter().enumerate() {
        // 段首：先把上一段落下来，再写段头。段内从零计拍，小节线不跨段——
        // 纸上「分段」本来就是另起一行的意思，跨段的小节线会把它又缝回去。
        if let Some(section) = &note.section {
            block.flush(&mut lines, has_lyric, has_codes, false);
            section_ordinal += 1;
            lines.push(section_heading(section, section_ordinal));
            acc = 0.0;
        }

        let beats = duration_to_beats(&note.duration, note.jianpu_dot);
        if acc > 0.0 && acc + beats > beats_per_bar {
            block.push_bar();
            acc = 0.0;
        }

        block.jianpu.push(pad_cell(&jianpu_cell(
            note.jianpu_number.as_deref(),
            &note.jianpu_octave,
        )));

        // 结构记号是谱面层标记、不在减字四宫格内；挂在减字串后面，
        // 免得「导出再读回」把少息/再作这类记号无声吞掉。
        let mut jianzi_text = jianzi_to_text(&note.jianzi);
        if let Some(mark) = &note.jianzi.structure_mark {
            jianzi_text.push_str(&format!("〔{mark}〕"));
        }
        block.jianzi.push(pad_cell(&jianzi_text));

        block
            .lyric
            .push(pad_cell(note.lyric.as_deref().unwrap_or("").trim()));

        let code = opts
            .codes
            .as_ref()
            .and_then(|c| c.get(index))
            .and_then(|c| c.as_deref());
        let cell = code_cell(
            code,
            note.jianpu_number.as_deref() == Some("0"),
            &note.duration,
            note.jianpu_dot,
            opts.annotate_rhythm,
        )
        .ok_or_else(|| {
            format!(
                "第 {} 个音：时值名『{}』不在可导出时值的表里（全 / 二分 / 四分 / 八分 / 十六分）",
                index + 1,
                note.duration
            )
        })?;
        block.code.push(pad_cell(&cell));

        acc += beats;
        if acc >= beats_per_bar {
            // 与谱面一致：最后一音之后不加小节线；段末也不加——
            // 下一音另起一块，线会孤零零挂在段尾。
            let next_starts_section = notes.get(index + 1).is_some_and(|n| n.section.is_some());
            if index + 1 < notes.len() && !next_starts_section {
                block.push_bar();
            }
            acc = 0.0;
        }
    }

    block.flush(&mut lines, has_lyric, has_codes, true);
    lines.push(format!("共 {} 音", notes.len()));
    if let Some(postscript) = postscript {
        lines.push(String::new());
        lines.push(format!("后记：{postscript}"));
    }

    Ok(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st(pairs: &[(&str, &str)]) -> JianziState {
        let mut s = JianziState::default();
        for (k, v) in pairs {
            match *k {
                "toneType" => s.tone_type = Some(v.to_string()),
                "leftFinger" => s.left_finger = Some(v.to_string()),
                "hui" => s.hui = Some(v.to_string()),
                "fen" => s.fen = Some(v.to_string()),
                "slide" => s.slide = Some(v.to_string()),
                "rightAction" => s.right_action = Some(v.to_string()),
                "stringNumber" => s.string_number = Some(v.to_string()),
                "structureMark" => s.structure_mark = Some(v.to_string()),
                _ => panic!("未知字段 {k}"),
            }
        }
        s
    }

    fn note(
        number: Option<&str>,
        octave: &str,
        duration: &str,
        dotted: bool,
        lyric: Option<&str>,
        jianzi: JianziState,
    ) -> TextNote {
        TextNote {
            jianpu_number: number.map(|s| s.to_string()),
            jianpu_octave: octave.to_string(),
            duration: duration.to_string(),
            jianpu_dot: dotted,
            lyric: lyric.map(|s| s.to_string()),
            jianzi,
            section: None,
        }
    }

    /// 散挑一的减字：让减字那一行不是空白，断言才看得清块的边界。
    fn disc() -> JianziState {
        st(&[
            ("toneType", "散"),
            ("rightAction", "乚"),
            ("stringNumber", "一"),
        ])
    }

    /// 一个起段的音：段标记挂在音符上，不靠下标。
    fn sectioned(number: &str, title: Option<&str>) -> TextNote {
        let mut n = note(Some(number), "", "四分", false, None, disc());
        n.section = Some(SectionMark {
            title: title.map(str::to_string),
        });
        n
    }

    #[test]
    fn section_breaks_the_block_and_numbers_it() {
        let notes = vec![
            note(Some("1"), "", "四分", false, None, disc()),
            sectioned("2", Some("引子")),
            note(Some("3"), "", "四分", false, None, disc()),
        ];
        let text = format_score(&notes, &TextExportOptions::default()).unwrap();
        // 上一段先落下来（简谱 + 减字 + 空行），段头自成一行，接下一段
        assert!(
            text.starts_with("1\n散挑一\n\n一、引子\n2    3\n"),
            "分段处排版不对：{text:?}"
        );
        assert!(text.ends_with("\n\n共 3 音"), "{text:?}");
    }

    #[test]
    fn untitled_section_still_gets_its_number() {
        // 「有段无题」是传统里很常见的情形：只写段号，不编小标题
        let notes = vec![
            sectioned("1", None),
            note(Some("2"), "", "四分", false, None, disc()),
            sectioned("3", Some("入慢")),
        ];
        let text = format_score(&notes, &TextExportOptions::default()).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "一", "第一段无题时只写段号：{text:?}");
        let pos = lines
            .iter()
            .position(|l| *l == "二、入慢")
            .expect("第二段段头缺失");
        assert_eq!(lines[pos - 1], "", "段头前应空一行");
        assert_eq!(lines[pos + 1], "3", "段头后紧接着段首那一音");
    }

    #[test]
    fn section_title_is_trimmed() {
        let notes = vec![sectioned("1", Some("  引子  "))];
        let text = format_score(&notes, &TextExportOptions::default()).unwrap();
        assert_eq!(text.lines().next(), Some("一、引子"));
    }

    #[test]
    fn bar_line_is_not_drawn_across_a_section_break() {
        // 全音符正好填满一小节；下一音另起一段，那一整节末尾不该再添一根竖线
        let head = note(Some("1"), "", "全", false, None, JianziState::default());
        let tail = note(Some("5"), "", "四分", false, None, JianziState::default());

        let plain = format_score(&[head.clone(), tail.clone()], &TextExportOptions::default())
            .expect("不分段时应正常输出");
        assert!(
            plain.contains('|'),
            "不分段时这一节末尾本该有竖线：{plain:?}"
        );

        let mut second = tail;
        second.section = Some(SectionMark::default());
        let broken =
            format_score(&[head, second], &TextExportOptions::default()).expect("分段时应正常输出");
        assert!(!broken.contains('|'), "段末不该有竖线：{broken:?}");
    }

    #[test]
    fn chinese_ordinal_covers_two_digits() {
        assert_eq!(chinese_ordinal(1), "一");
        assert_eq!(chinese_ordinal(9), "九");
        assert_eq!(chinese_ordinal(10), "十");
        assert_eq!(chinese_ordinal(11), "十一");
        assert_eq!(chinese_ordinal(20), "二十");
        assert_eq!(chinese_ordinal(21), "二十一");
        assert_eq!(chinese_ordinal(100), "100");
    }

    #[test]
    fn json_bridge_carries_section_titles() {
        // 走真实 wire：`section.title` 的字段名拼错，段落会静默消失
        let input = serde_json::json!({
            "notes": [
                {"jianpuNumber": "5", "jianpuOctave": "", "duration": "四分",
                 "jianpuDot": false, "jianzi": {}, "section": {"title": "引子"}},
                {"jianpuNumber": "6", "jianpuOctave": "", "duration": "四分",
                 "jianpuDot": false, "jianzi": {}}
            ],
            "options": {"title": "小曲"}
        })
        .to_string();
        let text = format_json(&input).unwrap();
        assert!(text.contains("一、引子"), "{text}");
    }

    #[test]
    fn print_headings_come_from_the_same_numbering_table() {
        // 纸上（`headings_json`）与文本（`format_json`）是两条出口，编号只能有一张表。
        // 同一份段标记分别喂给两边，逐条对齐——哪边改了编号规则都会红。
        let input = serde_json::json!({
            "notes": [
                {"jianpuNumber": "1", "duration": "四分", "jianzi": {},
                 "section": {"title": "引子"}},
                {"jianpuNumber": "2", "duration": "四分", "jianzi": {}},
                {"jianpuNumber": "3", "duration": "四分", "jianzi": {},
                 "section": {"title": "入慢"}},
                {"jianpuNumber": "4", "duration": "四分", "jianzi": {}, "section": {}}
            ]
        });
        let text = format_json(&input.to_string()).unwrap();
        let printed: serde_json::Value =
            serde_json::from_str(&headings_json(r#"{"titles":["引子","入慢",null]}"#).unwrap())
                .unwrap();
        let headings: Vec<&str> = printed["headings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(headings, vec!["一、引子", "二、入慢", "三"]);
        for heading in &headings {
            assert!(
                text.lines().any(|line| line == *heading),
                "「{heading}」不在文本导出里：{text:?}"
            );
        }
    }

    #[test]
    fn print_headings_tolerate_blank_titles() {
        // 空白标题与「没写」等价：段号照写，别在纸上留下一个孤零零的「、」
        let out = headings_json(r#"{"titles":["  ", ""]}"#).unwrap();
        let printed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(printed["headings"][0], "一");
        assert_eq!(printed["headings"][1], "二");
    }

    #[test]
    fn print_headings_of_no_sections_is_an_empty_list() {
        let out = headings_json("{}").unwrap();
        let printed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(printed["headings"].as_array().unwrap().len(), 0);
    }

    /// 迁移前的 TS 实现（`apps/web/src/lib/score-export.ts`）在 2026-12-01 产出的文本。
    ///
    /// 7 个音覆盖：散音 / 按音带走手音 / 休止符 / 泛音带结构记号 / 音高后缀 `,` /
    /// 只有谱字没有简谱 / 带分数与附点。选项覆盖中文曲名、定弦名、4 拍一小节、
    /// 全量减字码（含 `null` 空位）、标时值。
    ///
    /// **不要用 Rust 重新生成这两份文本来「修绿灯」**：它们的全部价值就在于
    /// 来自另一份实现。真有不一致，先判断是哪边错了。
    const GOLDEN_RICH: &str = "# 测试曲\n定弦：正调 · 1=F\n\n5    | 1·   0    | -    6,   -    | 2\n散挑一  | 大九挑四      | 泛 中十勾二〔少息〕 名十绰抹三 散挑七  | 食七六勾五吟\n花    | 非         | 花    雾         | 散\nst1:1 | -    r:4  | ad9k4:8 ad9g4:16 -    | st7:2.\n\n共 7 音";
    const GOLDEN_PLAIN: &str = "5    | 1·   | 0    -    6,   -    | 2\n散挑一  | 大九挑四 |      泛 中十勾二〔少息〕 名十绰抹三 散挑七  | 食七六勾五吟\n花    | 非    |      花    雾         | 散\n\n共 7 音";

    fn rich_notes() -> Vec<TextNote> {
        vec![
            note(
                Some("5"),
                "",
                "全",
                false,
                Some("花"),
                st(&[
                    ("toneType", "散"),
                    ("rightAction", "乚"),
                    ("stringNumber", "一"),
                ]),
            ),
            note(
                Some("1"),
                "·",
                "二分",
                true,
                Some("非"),
                st(&[
                    ("toneType", "按"),
                    ("leftFinger", "大"),
                    ("hui", "九"),
                    ("rightAction", "乚"),
                    ("stringNumber", "四"),
                ]),
            ),
            note(
                Some("0"),
                "",
                "四分",
                false,
                Some(""),
                JianziState::default(),
            ),
            note(
                None,
                "",
                "八分",
                false,
                Some("花"),
                st(&[
                    ("toneType", "泛"),
                    ("leftFinger", "中"),
                    ("hui", "十"),
                    ("rightAction", "勹"),
                    ("stringNumber", "二"),
                    ("structureMark", "少息"),
                ]),
            ),
            note(
                Some("6"),
                ",",
                "十六分",
                false,
                Some("雾"),
                st(&[
                    ("toneType", "按"),
                    ("leftFinger", "名"),
                    ("hui", "十"),
                    ("rightAction", "木"),
                    ("stringNumber", "三"),
                    ("slide", "绰"),
                ]),
            ),
            note(
                None,
                "",
                "四分",
                false,
                Some(""),
                st(&[
                    ("toneType", "散"),
                    ("rightAction", "乚"),
                    ("stringNumber", "七"),
                ]),
            ),
            note(
                Some("2"),
                "",
                "二分",
                true,
                Some("散"),
                st(&[
                    ("toneType", "按"),
                    ("leftFinger", "食"),
                    ("hui", "七"),
                    ("fen", "六"),
                    ("rightAction", "勾"),
                    ("stringNumber", "五"),
                    ("slide", "吟"),
                ]),
            ),
        ]
    }

    fn codes() -> Vec<Option<String>> {
        vec![
            Some("st1".into()),
            None,
            None,
            Some("ad9k4".into()),
            Some("ad9g4".into()),
            None,
            Some("st7".into()),
        ]
    }

    #[test]
    fn golden_matches_typescript_implementation() {
        // 题跋三项留空：黄金样例就是「新字段全不给时逐字节不变」的证明。
        let rich = TextExportOptions {
            title: Some("测试曲".into()),
            beats_per_bar: Some(4.0),
            tuning: Some("正调 · 1=F".into()),
            codes: Some(codes()),
            annotate_rhythm: true,
            ..Default::default()
        };
        assert_eq!(format_score(&rich_notes(), &rich).unwrap(), GOLDEN_RICH);

        let plain = TextExportOptions {
            beats_per_bar: Some(3.0),
            ..Default::default()
        };
        assert_eq!(format_score(&rich_notes(), &plain).unwrap(), GOLDEN_PLAIN);
    }

    /// 六段式的题跋：标题 → 别名 → 定弦 → 解题；后记落在「共 N 音」之后。
    #[test]
    fn masthead_and_colophon_follow_the_traditional_order() {
        let notes = vec![note(
            Some("1"),
            "",
            "四分",
            false,
            None,
            JianziState::default(),
        )];
        let opts = TextExportOptions {
            title: Some("流水".into()),
            alias: Some("七十二滚拂".into()),
            tuning: Some("正调 · 1=F".into()),
            annotation: Some("伯牙所作，取滚拂连绵之势。".into()),
            postscript: Some("一九五六年据《天闻阁琴谱》打谱。".into()),
            ..Default::default()
        };
        let text = format_score(&notes, &opts).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "# 流水");
        assert_eq!(lines[1], "别名：七十二滚拂");
        assert_eq!(lines[2], "定弦：正调 · 1=F");
        assert_eq!(lines[3], "解题：伯牙所作，取滚拂连绵之势。");
        assert_eq!(lines[4], "");
        // 后记在谱末，不在谱头
        assert!(
            text.ends_with("共 1 音\n\n后记：一九五六年据《天闻阁琴谱》打谱。"),
            "{text}"
        );
    }

    /// 空串与只有空白都算「没给」——否则用户在界面上点进点出就会多出空行。
    #[test]
    fn blank_masthead_fields_are_not_emitted() {
        let notes = vec![note(
            Some("1"),
            "",
            "四分",
            false,
            None,
            JianziState::default(),
        )];
        let with_blanks = TextExportOptions {
            title: Some("小曲".into()),
            alias: Some("   ".into()),
            annotation: Some(String::new()),
            postscript: Some("\n ".into()),
            ..Default::default()
        };
        let only_title = TextExportOptions {
            title: Some("小曲".into()),
            ..Default::default()
        };
        assert_eq!(
            format_score(&notes, &with_blanks).unwrap(),
            format_score(&notes, &only_title).unwrap()
        );
    }

    #[test]
    fn json_bridge_round_trip() {
        // 走一遍真实 wire：camelCase 字段名拼错会在这一步暴露
        let input = serde_json::json!({
            "notes": [
                {"jianpuNumber": "5", "jianpuOctave": "", "duration": "四分", "jianpuDot": false,
                 "lyric": null, "jianzi": {"toneType": "散", "rightAction": "乚", "stringNumber": "一"}},
                {"jianpuNumber": "0", "jianpuOctave": "", "duration": "四分", "jianpuDot": false,
                 "lyric": null, "jianzi": {}}
            ],
            "options": {"title": "小曲", "codes": ["st1", null], "annotateRhythm": true}
        })
        .to_string();
        let text = format_json(&input).unwrap();
        assert!(text.starts_with("# 小曲\n\n"), "{text}");
        assert!(text.contains("散挑一"), "{text}");
        assert!(text.contains("st1:4"), "{text}");
        assert!(text.ends_with("共 2 音"), "{text}");
    }

    #[test]
    fn bar_line_only_when_note_overflows() {
        // 每音 1 拍、4 拍一小节：前四音填满一小节，第 5 音前才断
        let notes: Vec<TextNote> = (0..5)
            .map(|_| note(Some("1"), "", "四分", false, None, JianziState::default()))
            .collect();
        let text = format_score(&notes, &TextExportOptions::default()).unwrap();
        let first = text.lines().next().unwrap();
        assert_eq!(first.matches('|').count(), 1, "{first}");
    }

    #[test]
    fn last_note_never_gets_trailing_bar_line() {
        let notes = vec![
            note(Some("1"), "", "四分", false, None, JianziState::default()),
            note(Some("2"), "", "四分", false, None, JianziState::default()),
            note(Some("3"), "", "四分", false, None, JianziState::default()),
            note(Some("5"), "", "四分", false, None, JianziState::default()),
        ];
        let text = format_score(&notes, &TextExportOptions::default()).unwrap();
        let first = text.lines().next().unwrap();
        assert_eq!(first.matches('|').count(), 0, "{first}");
    }

    #[test]
    fn rest_still_takes_a_code_slot() {
        // 休止符没有减字码，但那一拍必须占位，否则粘回时整拍消失
        let notes = vec![note(
            Some("0"),
            "",
            "八分",
            false,
            None,
            JianziState::default(),
        )];
        let opts = TextExportOptions {
            codes: Some(vec![None]),
            annotate_rhythm: true,
            ..Default::default()
        };
        let text = format_score(&notes, &opts).unwrap();
        assert!(text.contains("r:8"), "{text}");
    }

    #[test]
    fn unknown_duration_is_an_error_not_undefined() {
        let notes = vec![note(
            Some("1"),
            "",
            "三十二分",
            false,
            None,
            JianziState::default(),
        )];
        let opts = TextExportOptions {
            codes: Some(vec![Some("st1".into())]),
            annotate_rhythm: true,
            ..Default::default()
        };
        let err = format_score(&notes, &opts).unwrap_err();
        assert!(err.contains("第 1 个音"), "{err}");
        assert!(err.contains("三十二分"), "{err}");
    }

    #[test]
    fn pads_by_utf16_code_units_not_chars() {
        // 一个 emoji 在 JS 里占 2 个码元，padEnd(4) 只补 2 个空格
        assert_eq!(pad_cell("𠀀"), "𠀀  ");
        // 汉字占 1 个码元
        assert_eq!(pad_cell("花"), "花   ");
        // 已够宽就不截断
        assert_eq!(pad_cell("散挑一"), "散挑一 ");
        assert_eq!(pad_cell("大九挑四"), "大九挑四");
    }

    #[test]
    fn lyrics_only_emit_a_line_when_present() {
        let no_lyric = vec![note(
            Some("1"),
            "",
            "四分",
            false,
            None,
            JianziState::default(),
        )];
        let text = format_score(&no_lyric, &TextExportOptions::default()).unwrap();
        assert_eq!(text.lines().count(), 4, "{text}"); // 简谱 / 减字 / 空行 / 共 N 音

        let with_lyric = vec![note(
            Some("1"),
            "",
            "四分",
            false,
            Some("花"),
            JianziState::default(),
        )];
        let text = format_score(&with_lyric, &TextExportOptions::default()).unwrap();
        assert_eq!(text.lines().count(), 5, "{text}");
    }
}
