//! 字体子集分层加载契约——毛笔标题与减字字形拆首屏必需/按需
//! 两层，共享 CJK 子集恒懒加载（规格
//! `docs/sdd/font-subset-loading/spec.md`）。
//!
//! 借 Maple Font PR #923 的分层形状：`shared` CJK 区域子集标
//! lazy、非关键变体不进首屏、去掉人工最短等待就绪即解锁。
//! 与 `font_registry` 分工：那边管整款字体（一款内置、其余
//! 按需注册），这里管同一款字体内部的子集分层。
//!
//! 本模块是纯校验：不做子集化、不生成 `@font-face`、不发
//! 网络请求、不新增 WASM 导出。前端接线时消费这里的判定，
//! 保证「整包字体挡第一眼」「首屏缺字」在清单阶段就被拒绝，
//! 而按需子集没加载好永远不挡首屏交互。

/// 首屏字体层体积预算硬上限（512 KiB）。预算只能比它小，
/// 不能靠调大预算把整包字体塞回首屏。
pub const MAX_FIRST_SCREEN_FONT_BYTES: u64 = 512 * 1024;

/// Unicode 码点上限。
pub const MAX_CODEPOINT: u32 = 0x10_FFFF;

/// 子集层级：首屏必需，或按需懒加载。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubsetTier {
    /// 首屏必需，进首屏下载清单，首屏就绪看它。
    FirstScreen,
    /// 按需加载，不进首屏清单，不挡首屏交互。
    OnDemand,
}

/// 子集角色。共享 CJK 恒为按需层。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubsetRole {
    /// 毛笔感标题字体。
    BrushTitle,
    /// 减字谱字形。
    JianziGlyph,
    /// 共享 CJK 区域子集。
    SharedCjk,
    /// 正文等其他文字。
    BodyText,
}

/// 一个字体子集的清单声明。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontSubset {
    /// 子集 id，唯一非空。
    pub id: String,
    /// 所属字体 id，非空（与 `font_registry` 的字体 id 对应）。
    pub font_id: String,
    /// 角色。
    pub role: SubsetRole,
    /// 层级。
    pub tier: SubsetTier,
    /// 覆盖的码点区间（闭区间），非空、合法。
    pub unicode_ranges: Vec<(u32, u32)>,
    /// 子集体积（字节），为正。
    pub size_bytes: u64,
    /// 是否为未切子集的整包字体。整包不得标首屏必需。
    pub is_whole_font: bool,
}

impl FontSubset {
    /// 该子集是否覆盖某码点。
    pub fn covers(&self, codepoint: u32) -> bool {
        self.unicode_ranges
            .iter()
            .any(|&(start, end)| start <= codepoint && codepoint <= end)
    }
}

/// 子集清单：全部子集 + 首屏文字码点 + 首屏预算。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubsetManifest {
    /// 全部子集声明。
    pub subsets: Vec<FontSubset>,
    /// 首屏文字实际用到的码点，必须被首屏层覆盖。
    pub first_screen_codepoints: Vec<u32>,
    /// 首屏层体积预算（字节），不超过硬上限。
    pub first_screen_budget_bytes: u64,
}

/// 校验子集清单，返回全部问题（空表示合法）。
/// 问题逐条点名，不在第一个问题处停下。
pub fn validate_manifest(manifest: &SubsetManifest) -> Vec<String> {
    let mut problems = Vec::new();
    if manifest.subsets.is_empty() {
        problems.push("子集清单为空".to_string());
        return problems;
    }

    let mut seen_ids: Vec<&str> = Vec::new();
    for subset in &manifest.subsets {
        if subset.id.trim().is_empty() {
            problems.push("子集 id 为空".to_string());
        } else if seen_ids.contains(&subset.id.as_str()) {
            problems.push(format!("子集 id 重复：{}", subset.id));
        } else {
            seen_ids.push(subset.id.as_str());
        }
        if subset.font_id.trim().is_empty() {
            problems.push(format!("子集 {} 所属字体 id 为空", subset.id));
        }
        if subset.size_bytes == 0 {
            problems.push(format!("子集 {} 体积为零", subset.id));
        }
        if subset.unicode_ranges.is_empty() {
            problems.push(format!("子集 {} 码点区间为空", subset.id));
        }
        for &(start, end) in &subset.unicode_ranges {
            if start > end || end > MAX_CODEPOINT {
                problems.push(format!(
                    "子集 {} 区间非法：U+{start:04X}..=U+{end:04X}",
                    subset.id
                ));
            }
        }
        if subset.role == SubsetRole::SharedCjk && subset.tier == SubsetTier::FirstScreen {
            problems.push(format!(
                "共享 CJK 子集 {} 标了首屏必需，共享 CJK 恒为按需层",
                subset.id
            ));
        }
        if subset.is_whole_font && subset.tier == SubsetTier::FirstScreen {
            problems.push(format!(
                "子集 {} 是整包字体却标首屏必需，首屏层只能是切过的子集",
                subset.id
            ));
        }
    }

    // 同一款字体内区间不得重叠：同一字形下两遍是浪费，
    // 也说明首屏层没有从共享层里真正切出来。
    for (i, a) in manifest.subsets.iter().enumerate() {
        for b in &manifest.subsets[i + 1..] {
            if a.font_id != b.font_id {
                continue;
            }
            let overlaps = a.unicode_ranges.iter().any(|&(as_, ae)| {
                b.unicode_ranges
                    .iter()
                    .any(|&(bs, be)| as_ <= be && bs <= ae)
            });
            if overlaps {
                problems.push(format!(
                    "字体 {} 的子集 {} 与 {} 区间重叠",
                    a.font_id, a.id, b.id
                ));
            }
        }
    }

    // 标题与减字都必须有首屏层：第一眼的毛笔标题和核心
    // 减字字形不能等按需加载。
    for (role, name) in [
        (SubsetRole::BrushTitle, "毛笔标题"),
        (SubsetRole::JianziGlyph, "减字字形"),
    ] {
        let has_first = manifest
            .subsets
            .iter()
            .any(|s| s.role == role && s.tier == SubsetTier::FirstScreen);
        if !has_first {
            problems.push(format!("{name}没有首屏必需子集"));
        }
    }

    // 首屏码点必须被首屏层覆盖，只被按需层覆盖不算。
    for &codepoint in &manifest.first_screen_codepoints {
        let covered = manifest
            .subsets
            .iter()
            .any(|s| s.tier == SubsetTier::FirstScreen && s.covers(codepoint));
        if !covered {
            problems.push(format!(
                "首屏码点 U+{codepoint:04X} 未被首屏层覆盖"
            ));
        }
    }

    // 首屏预算：预算本身不超硬上限，首屏层总体积不超预算。
    if manifest.first_screen_budget_bytes == 0
        || manifest.first_screen_budget_bytes > MAX_FIRST_SCREEN_FONT_BYTES
    {
        problems.push(format!(
            "首屏预算 {} 不合法（须为正且不超过 {}）",
            manifest.first_screen_budget_bytes, MAX_FIRST_SCREEN_FONT_BYTES
        ));
    }
    let first_screen_bytes: u64 = manifest
        .subsets
        .iter()
        .filter(|s| s.tier == SubsetTier::FirstScreen)
        .map(|s| s.size_bytes)
        .sum();
    if first_screen_bytes > manifest.first_screen_budget_bytes {
        problems.push(format!(
            "首屏层总体积 {first_screen_bytes} 超过预算 {}",
            manifest.first_screen_budget_bytes
        ));
    }

    problems
}

/// 首屏下载清单：只含首屏必需子集 id，按需子集不混入。
pub fn first_screen_subset_ids(manifest: &SubsetManifest) -> Vec<String> {
    manifest
        .subsets
        .iter()
        .filter(|s| s.tier == SubsetTier::FirstScreen)
        .map(|s| s.id.clone())
        .collect()
}

/// 首屏是否就绪：只看首屏必需子集是否全部加载完。
/// 按需子集未加载、加载中或失败都不挡首屏交互；
/// 没有首屏层时不就绪（清单本身不合法，见校验）。
pub fn first_screen_ready(manifest: &SubsetManifest, loaded_ids: &[String]) -> bool {
    let first = first_screen_subset_ids(manifest);
    !first.is_empty() && first.iter().all(|id| loaded_ids.contains(id))
}

/// 码点解析三结局，不混。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodepointResolution {
    /// 所在子集已加载，可直接渲染。
    Ready(String),
    /// 在按需子集里但未加载：触发加载，先以回退字体
    /// 渲染，不阻塞交互。
    NeedsLoad(String),
    /// 无人覆盖：缺字，走缺字登记与图片兜底。
    Missing,
}

/// 解析一个码点当前该怎么渲染。
pub fn resolve_codepoint(
    manifest: &SubsetManifest,
    loaded_ids: &[String],
    codepoint: u32,
) -> CodepointResolution {
    let mut needs_load: Option<String> = None;
    for subset in &manifest.subsets {
        if !subset.covers(codepoint) {
            continue;
        }
        if loaded_ids.contains(&subset.id) {
            return CodepointResolution::Ready(subset.id.clone());
        }
        if needs_load.is_none() {
            needs_load = Some(subset.id.clone());
        }
    }
    match needs_load {
        Some(id) => CodepointResolution::NeedsLoad(id),
        None => CodepointResolution::Missing,
    }
}

/// 校验解锁策略：不设人工最短加载时长，就绪后不继续
/// 锁定交互。任一声明即拒绝——就绪就是就绪。
pub fn validate_unlock_policy(
    min_loading_ms: u64,
    lock_after_ready: bool,
) -> Vec<String> {
    let mut problems = Vec::new();
    if min_loading_ms > 0 {
        problems.push(format!(
            "声明了人工最短加载时长 {min_loading_ms}ms，就绪不许人工等待"
        ));
    }
    if lock_after_ready {
        problems.push("声明了就绪后继续锁定交互，就绪即解锁".to_string());
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn subset(
        id: &str,
        font_id: &str,
        role: SubsetRole,
        tier: SubsetTier,
        ranges: Vec<(u32, u32)>,
        size_bytes: u64,
    ) -> FontSubset {
        FontSubset {
            id: id.to_string(),
            font_id: font_id.to_string(),
            role,
            tier,
            unicode_ranges: ranges,
            size_bytes,
            is_whole_font: false,
        }
    }

    fn manifest() -> SubsetManifest {
        SubsetManifest {
            subsets: vec![
                // 毛笔标题首屏层：只切「太音」两字。
                subset(
                    "brush-title-core",
                    "brush",
                    SubsetRole::BrushTitle,
                    SubsetTier::FirstScreen,
                    vec![(0x592A, 0x592A), (0x97F3, 0x97F3)],
                    40_000,
                ),
                // 减字字形首屏层：核心字形区。
                subset(
                    "jianzi-core",
                    "jianzi",
                    SubsetRole::JianziGlyph,
                    SubsetTier::FirstScreen,
                    vec![(0xE000, 0xE0FF)],
                    120_000,
                ),
                // 共享 CJK 按需层。
                subset(
                    "shared-cjk",
                    "cjk-shared",
                    SubsetRole::SharedCjk,
                    SubsetTier::OnDemand,
                    vec![(0x4E00, 0x9FFF)],
                    900_000,
                ),
                // 减字扩展字形按需层。
                subset(
                    "jianzi-ext",
                    "jianzi",
                    SubsetRole::JianziGlyph,
                    SubsetTier::OnDemand,
                    vec![(0xE100, 0xE1FF)],
                    200_000,
                ),
            ],
            first_screen_codepoints: vec![0x592A, 0x97F3, 0xE000],
            first_screen_budget_bytes: MAX_FIRST_SCREEN_FONT_BYTES,
        }
    }

    #[test]
    fn valid_manifest_and_first_screen_list() {
        let m = manifest();
        assert!(validate_manifest(&m).is_empty());
        assert_eq!(
            first_screen_subset_ids(&m),
            vec!["brush-title-core".to_string(), "jianzi-core".to_string()]
        );
    }

    #[test]
    fn shared_cjk_must_be_lazy() {
        let mut m = manifest();
        m.subsets[2].tier = SubsetTier::FirstScreen;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("共享 CJK 恒为按需层"))
        );
    }

    #[test]
    fn whole_font_not_first_screen() {
        let mut m = manifest();
        m.subsets[0].is_whole_font = true;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("整包字体"))
        );
    }

    #[test]
    fn title_and_jianzi_need_first_screen_layer() {
        let mut m = manifest();
        m.subsets[1].tier = SubsetTier::OnDemand;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("减字字形没有首屏必需子集"))
        );
        let mut m = manifest();
        m.subsets[0].tier = SubsetTier::OnDemand;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("毛笔标题没有首屏必需子集"))
        );
    }

    #[test]
    fn first_screen_codepoint_only_in_lazy_layer_rejected() {
        let mut m = manifest();
        // 「水」只在共享 CJK 按需层里，首屏用到它就是缺字。
        m.first_screen_codepoints.push(0x6C34);
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("U+6C34") && p.contains("未被首屏层覆盖"))
        );
    }

    #[test]
    fn first_screen_budget_enforced() {
        let mut m = manifest();
        m.subsets[1].size_bytes = MAX_FIRST_SCREEN_FONT_BYTES;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("超过预算"))
        );
        let mut m = manifest();
        m.first_screen_budget_bytes = MAX_FIRST_SCREEN_FONT_BYTES + 1;
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("预算") && p.contains("不合法"))
        );
    }

    #[test]
    fn overlap_and_invalid_ranges_rejected() {
        let mut m = manifest();
        m.subsets[3].unicode_ranges = vec![(0xE080, 0xE1FF)];
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("区间重叠"))
        );
        let mut m = manifest();
        m.subsets[3].unicode_ranges = vec![(0xE1FF, 0xE100)];
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("区间非法"))
        );
        let mut m = manifest();
        m.subsets[3].id = "jianzi-core".to_string();
        assert!(
            validate_manifest(&m)
                .iter()
                .any(|p| p.contains("id 重复"))
        );
    }

    #[test]
    fn ready_ignores_on_demand_layer() {
        let m = manifest();
        let loaded = vec![
            "brush-title-core".to_string(),
            "jianzi-core".to_string(),
        ];
        assert!(first_screen_ready(&m, &loaded));
        assert!(!first_screen_ready(&m, &loaded[..1]));
        assert!(!first_screen_ready(&m, &[]));
    }

    #[test]
    fn no_artificial_wait_or_lock() {
        assert!(validate_unlock_policy(0, false).is_empty());
        assert!(
            validate_unlock_policy(800, false)
                .iter()
                .any(|p| p.contains("人工最短加载时长"))
        );
        assert!(
            validate_unlock_policy(0, true)
                .iter()
                .any(|p| p.contains("就绪即解锁"))
        );
    }

    #[test]
    fn resolve_codepoint_three_outcomes() {
        let m = manifest();
        let loaded = vec!["jianzi-core".to_string()];
        assert_eq!(
            resolve_codepoint(&m, &loaded, 0xE000),
            CodepointResolution::Ready("jianzi-core".to_string())
        );
        assert_eq!(
            resolve_codepoint(&m, &loaded, 0x6C34),
            CodepointResolution::NeedsLoad("shared-cjk".to_string())
        );
        assert_eq!(
            resolve_codepoint(&m, &loaded, 0x10_FFFF),
            CodepointResolution::Missing
        );
    }
}
