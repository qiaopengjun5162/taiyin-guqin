//! 减字字形字体注册契约——默认一款内置、其余按需注册加载、
//! 免预处理门槛（规格 `docs/sdd/font-registry/spec.md`）。
//!
//! 吸收 Verovio 6.5 的注册形状：字体免自定义元数据抽取、
//! 注册后直接使用，分发包只内置少数默认字体，其余按需
//! 注册。太音口径更严一档：只内置一款默认减字字形字体，
//! 首屏只下这一款；毛笔质感等候选字体全部按需加载。
//!
//! 本模块是纯校验：不做 FontFace 注册、不发网络请求、
//! 不新增 WASM 导出。前端接线时消费这里的判定，
//! 保证「注册表不合法」在进浏览器之前就被拒绝，
//! 而「字体没加载好」永远回退默认字体、不挡编辑器。

/// 内置默认字体的首屏体积预算（2 MiB）。
pub const MAX_BUNDLED_FONT_BYTES: u64 = 2 * 1024 * 1024;

/// 字体文件格式。未知格式在注册时拒绝，不静默当默认字体。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FontFormat {
    /// woff2，首选。
    Woff2,
    /// woff。
    Woff,
    /// ttf。
    Ttf,
    /// otf。
    Otf,
}

impl FontFormat {
    /// 从扩展名解析；未知扩展名返回 `None`。
    pub fn from_extension(ext: &str) -> Option<Self> {
        match ext.to_ascii_lowercase().as_str() {
            "woff2" => Some(Self::Woff2),
            "woff" => Some(Self::Woff),
            "ttf" => Some(Self::Ttf),
            "otf" => Some(Self::Otf),
            _ => None,
        }
    }
}

/// 字体来源。内置只许默认字体一款。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FontSource {
    /// 随分发包内置，进首屏下载。
    Bundled,
    /// 远程 URL，按需加载。
    Remote(String),
    /// 用户本地提供，按需加载。
    UserProvided,
}

/// 一款字体的注册声明。元数据（覆盖/度量）允许缺省，
/// 缺省走运行时探测与回退，不是注册错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontDescriptor {
    /// 注册 id，唯一非空。
    pub id: String,
    /// CSS family 名，非空。
    pub family: String,
    /// 文件格式。
    pub format: FontFormat,
    /// 来源。
    pub source: FontSource,
    /// 是否声明需要预处理（自定义元数据抽取/离线转换）
    /// 才能使用。为 true 的注册一律拒绝——免预处理门槛。
    pub requires_preprocessing: bool,
    /// 文件体积（字节），内置字体必填且受预算约束。
    pub size_bytes: Option<u64>,
}

/// 按需字体的加载状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadState {
    /// 已注册未加载，不进首屏下载清单。
    Registered,
    /// 加载中。
    Loading,
    /// 就绪可用。
    Ready,
    /// 加载失败，可重试；期间回退默认字体。
    Failed,
}

impl LoadState {
    /// 状态跃迁是否合法：注册→加载中→就绪/失败，
    /// 失败可重试回加载中；其余跃迁拒绝。
    pub fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (Self::Registered, Self::Loading)
                | (Self::Loading, Self::Ready)
                | (Self::Loading, Self::Failed)
                | (Self::Failed, Self::Loading)
        )
    }
}

/// 解析一款被引用字体的结果。未加载与失败都不是错误：
/// 调用方先以默认字体渲染，不挡编辑器。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FontResolution {
    /// 可直接使用（默认字体，或已就绪的按需字体）。
    Ready(String),
    /// 已注册未就绪，需要触发加载；先用默认字体渲染。
    NeedsLoad(String),
    /// 未注册或加载失败，回退默认字体；回退事实必须
    /// 报给调用方，不静默换字。
    FallbackToDefault {
        /// 被引用但不可用的字体 id。
        requested: String,
        /// 实际使用的默认字体 id。
        fallback: String,
    },
}

/// 字体注册表：恰一款内置默认字体，其余按需。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontRegistry {
    /// 默认字体 id，必须是那款唯一的内置字体。
    pub default_id: String,
    /// 全部已注册字体（含默认）。
    pub fonts: Vec<FontDescriptor>,
}

/// 校验注册表。返回全部问题，空 vec 表示合法。
pub fn validate_registry(registry: &FontRegistry) -> Vec<String> {
    let mut problems = Vec::new();

    let bundled: Vec<&FontDescriptor> = registry
        .fonts
        .iter()
        .filter(|f| f.source == FontSource::Bundled)
        .collect();
    if bundled.len() != 1 {
        problems.push(format!(
            "内置字体必须恰一款（默认字体），实际 {} 款",
            bundled.len()
        ));
    }
    match registry.fonts.iter().find(|f| f.id == registry.default_id) {
        None => problems.push(format!("默认字体 {} 未注册", registry.default_id)),
        Some(default) if default.source != FontSource::Bundled => {
            problems.push(format!("默认字体 {} 不是内置字体", registry.default_id));
        }
        Some(_) => {}
    }

    let mut seen = std::collections::HashSet::new();
    for font in &registry.fonts {
        if font.id.trim().is_empty() {
            problems.push("字体 id 不得为空".to_string());
        }
        if !seen.insert(font.id.as_str()) {
            problems.push(format!("字体 id 重复: {}", font.id));
        }
        if font.family.trim().is_empty() {
            problems.push(format!("字体 {} 的 family 不得为空", font.id));
        }
        if font.requires_preprocessing {
            problems.push(format!(
                "字体 {} 声明需要预处理才能注册，违反免预处理门槛，改走运行时探测",
                font.id
            ));
        }
        match &font.source {
            FontSource::Bundled => match font.size_bytes {
                None => problems.push(format!("内置字体 {} 必须声明体积", font.id)),
                Some(size) if size > MAX_BUNDLED_FONT_BYTES => problems.push(format!(
                    "内置字体 {} 体积 {size} 超首屏预算 {MAX_BUNDLED_FONT_BYTES}，改走按需加载",
                    font.id
                )),
                Some(_) => {}
            },
            FontSource::Remote(url) if url.trim().is_empty() => {
                problems.push(format!("远程字体 {} 必须给非空 URL", font.id));
            }
            FontSource::Remote(_) | FontSource::UserProvided => {}
        }
        if font.id != registry.default_id && font.source == FontSource::Bundled {
            problems.push(format!("非默认字体 {} 不得标内置，只能按需加载", font.id));
        }
    }
    problems
}

/// 解析被引用字体：默认与就绪者直接用，已注册未就绪
/// 触发加载，未注册或失败回退默认并报告回退事实。
pub fn resolve_font(
    registry: &FontRegistry,
    states: &std::collections::HashMap<String, LoadState>,
    requested_id: &str,
) -> FontResolution {
    if requested_id == registry.default_id {
        return FontResolution::Ready(registry.default_id.clone());
    }
    let registered = registry.fonts.iter().any(|f| f.id == requested_id);
    if !registered {
        return FontResolution::FallbackToDefault {
            requested: requested_id.to_string(),
            fallback: registry.default_id.clone(),
        };
    }
    match states.get(requested_id) {
        Some(LoadState::Ready) => FontResolution::Ready(requested_id.to_string()),
        Some(LoadState::Failed) => FontResolution::FallbackToDefault {
            requested: requested_id.to_string(),
            fallback: registry.default_id.clone(),
        },
        // 未记录状态视为已注册未加载，与 Registered/Loading 同路。
        _ => FontResolution::NeedsLoad(requested_id.to_string()),
    }
}

/// 校验回退链：必须以默认字体结尾、不得成环、
/// 不得引用未注册字体。返回全部问题，空 vec 表示合法。
pub fn validate_fallback_chain(registry: &FontRegistry, chain: &[String]) -> Vec<String> {
    let mut problems = Vec::new();
    if chain.last().map(String::as_str) != Some(registry.default_id.as_str()) {
        problems.push("回退链必须以默认字体结尾".to_string());
    }
    let mut seen = std::collections::HashSet::new();
    for id in chain {
        if !seen.insert(id.as_str()) {
            problems.push(format!("回退链成环: {id} 重复出现"));
        }
        if !registry.fonts.iter().any(|f| &f.id == id) {
            problems.push(format!("回退链引用未注册字体: {id}"));
        }
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_font() -> FontDescriptor {
        FontDescriptor {
            id: "taiyin-default".to_string(),
            family: "Taiyin Jianzi".to_string(),
            format: FontFormat::Woff2,
            source: FontSource::Bundled,
            requires_preprocessing: false,
            size_bytes: Some(512 * 1024),
        }
    }

    fn brush_font() -> FontDescriptor {
        FontDescriptor {
            id: "brush".to_string(),
            family: "Brush Jianzi".to_string(),
            format: FontFormat::Woff2,
            source: FontSource::Remote("https://example.invalid/brush.woff2".to_string()),
            requires_preprocessing: false,
            size_bytes: None,
        }
    }

    fn registry() -> FontRegistry {
        FontRegistry {
            default_id: "taiyin-default".to_string(),
            fonts: vec![default_font(), brush_font()],
        }
    }

    #[test]
    fn valid_registry_passes() {
        assert!(validate_registry(&registry()).is_empty());
    }

    #[test]
    fn two_bundled_fonts_rejected() {
        let mut reg = registry();
        reg.fonts[1].source = FontSource::Bundled;
        reg.fonts[1].size_bytes = Some(1024);
        let problems = validate_registry(&reg);
        assert!(problems.iter().any(|p| p.contains("恰一款")));
        assert!(problems.iter().any(|p| p.contains("不得标内置")));
    }

    #[test]
    fn bundled_over_budget_rejected() {
        let mut reg = registry();
        reg.fonts[0].size_bytes = Some(MAX_BUNDLED_FONT_BYTES + 1);
        assert!(validate_registry(&reg)
            .iter()
            .any(|p| p.contains("超首屏预算")));
    }

    #[test]
    fn preprocessing_requirement_rejected() {
        let mut reg = registry();
        reg.fonts[1].requires_preprocessing = true;
        assert!(validate_registry(&reg)
            .iter()
            .any(|p| p.contains("免预处理门槛")));
    }

    #[test]
    fn unknown_format_rejected() {
        assert_eq!(FontFormat::from_extension("woff2"), Some(FontFormat::Woff2));
        assert_eq!(FontFormat::from_extension("eot"), None);
        assert_eq!(FontFormat::from_extension(""), None);
    }

    #[test]
    fn duplicate_id_and_empty_url_rejected() {
        let mut reg = registry();
        reg.fonts[1].id = "taiyin-default".to_string();
        reg.fonts[1].source = FontSource::Remote("  ".to_string());
        let problems = validate_registry(&reg);
        assert!(problems.iter().any(|p| p.contains("重复")));
        assert!(problems.iter().any(|p| p.contains("非空 URL")));
    }

    #[test]
    fn load_state_machine() {
        assert!(LoadState::Registered.can_transition_to(LoadState::Loading));
        assert!(LoadState::Loading.can_transition_to(LoadState::Ready));
        assert!(LoadState::Loading.can_transition_to(LoadState::Failed));
        assert!(LoadState::Failed.can_transition_to(LoadState::Loading));
        assert!(!LoadState::Registered.can_transition_to(LoadState::Ready));
        assert!(!LoadState::Failed.can_transition_to(LoadState::Ready));
        assert!(!LoadState::Ready.can_transition_to(LoadState::Loading));
    }

    #[test]
    fn resolve_paths() {
        let reg = registry();
        let mut states = std::collections::HashMap::new();
        assert_eq!(
            resolve_font(&reg, &states, "taiyin-default"),
            FontResolution::Ready("taiyin-default".to_string())
        );
        assert_eq!(
            resolve_font(&reg, &states, "brush"),
            FontResolution::NeedsLoad("brush".to_string())
        );
        states.insert("brush".to_string(), LoadState::Ready);
        assert_eq!(
            resolve_font(&reg, &states, "brush"),
            FontResolution::Ready("brush".to_string())
        );
        states.insert("brush".to_string(), LoadState::Failed);
        assert!(matches!(
            resolve_font(&reg, &states, "brush"),
            FontResolution::FallbackToDefault { .. }
        ));
        assert!(matches!(
            resolve_font(&reg, &states, "nope"),
            FontResolution::FallbackToDefault { .. }
        ));
    }

    #[test]
    fn fallback_chain_rules() {
        let reg = registry();
        let good = vec!["brush".to_string(), "taiyin-default".to_string()];
        assert!(validate_fallback_chain(&reg, &good).is_empty());
        let cycle = vec![
            "brush".to_string(),
            "brush".to_string(),
            "taiyin-default".to_string(),
        ];
        assert!(validate_fallback_chain(&reg, &cycle)
            .iter()
            .any(|p| p.contains("成环")));
        let no_default = vec!["brush".to_string()];
        assert!(validate_fallback_chain(&reg, &no_default)
            .iter()
            .any(|p| p.contains("以默认字体结尾")));
    }
}
