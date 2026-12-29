//! 可选模型按需加载契约校验：首次使用才下载、不进 precache、
//! 本地处理不上云、失败只关功能不挡编辑器。
//!
//! 规格：`docs/sdd/lazy-model-loading/spec.md`。
//! 核心纪律：没用可选功能的用户不付下载成本；宣称本地处理
//! 就不许上传用户输入；资产清单是唯一声明源，预算机核。
//! 本模块不含任何模型，减字识别 Spike No-Go 结论不变。

use std::collections::HashSet;

/// 资产种类（REQ-2）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AssetKind {
    /// 模型权重。
    Model,
    /// WebAssembly 模块。
    Wasm,
    /// 其他运行时资产（如词表）。
    Runtime,
}

/// 下载触发时机（REQ-1）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadTrigger {
    /// 用户首次显式使用该功能时才下载（唯一合法值）。
    FirstUse,
    /// 应用启动预取（禁止）。
    AppStart,
    /// service worker precache（禁止）。
    Precache,
    /// 首屏包内嵌（禁止）。
    InitialBundle,
}

/// 处理位置（REQ-4）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProcessingSite {
    /// 浏览器本地处理（唯一合法值）。
    LocalBrowser,
    /// 云端处理（禁止）。
    Cloud,
}

/// 下载/校验失败时的影响面（REQ-5）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureMode {
    /// 只禁用该可选功能并报告（唯一合法值）。
    DisableFeatureOnly,
    /// 阻塞编辑器（禁止）。
    BlockEditor,
}

/// 清单中的一个可选资产。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LazyAsset {
    pub id: String,
    pub kind: AssetKind,
    pub bytes: u64,
    /// 同源路径（以 `/` 开头）或 https 地址。
    pub url: String,
    /// 64 位十六进制完整性哈希。
    pub integrity_sha256: String,
    pub version: String,
    pub trigger: LoadTrigger,
}

/// 一个可选导入功能的资产清单（唯一声明源）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LazyFeatureManifest {
    pub feature_id: String,
    pub assets: Vec<LazyAsset>,
    /// 总预算字节数，必须大于零（REQ-3）。
    pub budget_bytes: u64,
    /// 下载前是否向用户明示总大小（REQ-3）。
    pub size_disclosed_before_download: bool,
    pub processing: ProcessingSite,
    /// 是否上传用户输入（如音频）；必须为 false（REQ-4）。
    pub uploads_user_input: bool,
    pub failure_mode: FailureMode,
    /// 未下载时编辑器是否完整可用；必须为 true（REQ-1）。
    pub editor_usable_without_download: bool,
    /// 缓存键模板，必须含 `{version}`（REQ-6）。
    pub cache_key_template: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LazyLoadError {
    /// 清单结构或资产字段不合法。
    InvalidManifest(String),
    /// 违反按需加载纪律（precache/预取/首屏）。
    NotLazy(String),
    /// 违反本地不上云纪律。
    NotLocal(String),
}

impl std::fmt::Display for LazyLoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidManifest(msg) => write!(f, "按需加载清单非法: {msg}"),
            Self::NotLazy(msg) => write!(f, "违反按需加载纪律: {msg}"),
            Self::NotLocal(msg) => write!(f, "违反本地不上云纪律: {msg}"),
        }
    }
}

impl std::error::Error for LazyLoadError {}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// 校验可选功能资产清单（REQ-1 至 REQ-6）。
pub fn validate_manifest(manifest: &LazyFeatureManifest) -> Result<(), LazyLoadError> {
    if manifest.feature_id.trim().is_empty() {
        return Err(LazyLoadError::InvalidManifest("feature_id 为空".into()));
    }
    if manifest.assets.is_empty() {
        return Err(LazyLoadError::InvalidManifest("资产清单为空".into()));
    }
    if !manifest.editor_usable_without_download {
        return Err(LazyLoadError::NotLazy(
            "未下载时编辑器必须完整可用，可选功能不许绑架首屏".into(),
        ));
    }
    if manifest.failure_mode != FailureMode::DisableFeatureOnly {
        return Err(LazyLoadError::InvalidManifest(
            "下载失败只能禁用该可选功能，不得阻塞编辑器".into(),
        ));
    }
    if manifest.processing != ProcessingSite::LocalBrowser || manifest.uploads_user_input {
        return Err(LazyLoadError::NotLocal(
            "处理必须在浏览器本地完成，用户输入禁止上传".into(),
        ));
    }
    if manifest.budget_bytes == 0 {
        return Err(LazyLoadError::InvalidManifest("总预算必须大于零".into()));
    }
    if !manifest.size_disclosed_before_download {
        return Err(LazyLoadError::InvalidManifest(
            "下载前必须向用户明示总大小".into(),
        ));
    }
    if !manifest.cache_key_template.contains("{version}") {
        return Err(LazyLoadError::InvalidManifest(
            "缓存键必须含 {version}，版本变更旧缓存须失效".into(),
        ));
    }

    let mut ids = HashSet::new();
    let mut has_model = false;
    let mut has_wasm = false;
    let mut total: u64 = 0;
    for asset in &manifest.assets {
        if asset.trigger != LoadTrigger::FirstUse {
            return Err(LazyLoadError::NotLazy(format!(
                "资产 {} 触发时机不是首次使用，禁止预取/precache/首屏内嵌",
                asset.id
            )));
        }
        if asset.id.trim().is_empty() || !ids.insert(asset.id.as_str()) {
            return Err(LazyLoadError::InvalidManifest(format!(
                "资产 id 为空或重复: {}",
                asset.id
            )));
        }
        if asset.bytes == 0 {
            return Err(LazyLoadError::InvalidManifest(format!(
                "资产 {} 字节数为零，大小不可核",
                asset.id
            )));
        }
        if !(asset.url.starts_with('/') || asset.url.starts_with("https://")) {
            return Err(LazyLoadError::InvalidManifest(format!(
                "资产 {} 地址只许同源路径或 https: {}",
                asset.id, asset.url
            )));
        }
        if !is_valid_sha256_hex(&asset.integrity_sha256) {
            return Err(LazyLoadError::InvalidManifest(format!(
                "资产 {} 完整性哈希须为 64 位小写十六进制",
                asset.id
            )));
        }
        if asset.version.trim().is_empty() {
            return Err(LazyLoadError::InvalidManifest(format!(
                "资产 {} 缺版本号",
                asset.id
            )));
        }
        has_model |= asset.kind == AssetKind::Model;
        has_wasm |= asset.kind == AssetKind::Wasm;
        total = total.saturating_add(asset.bytes);
    }
    if !has_model || !has_wasm {
        return Err(LazyLoadError::InvalidManifest(
            "清单至少含一个模型资产与一个 WASM 资产".into(),
        ));
    }
    if total > manifest.budget_bytes {
        return Err(LazyLoadError::InvalidManifest(format!(
            "资产总字节 {total} 超过预算 {}，先改预算并说明不许静默膨胀",
            manifest.budget_bytes
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(id: &str, kind: AssetKind, bytes: u64) -> LazyAsset {
        LazyAsset {
            id: id.into(),
            kind,
            bytes,
            url: format!("/models/{id}.bin"),
            integrity_sha256: "a".repeat(64),
            version: "1.0.0".into(),
            trigger: LoadTrigger::FirstUse,
        }
    }

    fn valid() -> LazyFeatureManifest {
        LazyFeatureManifest {
            feature_id: "audio-import".into(),
            assets: vec![
                asset("model", AssetKind::Model, 1_000_000),
                asset("engine", AssetKind::Wasm, 500_000),
            ],
            budget_bytes: 2_000_000,
            size_disclosed_before_download: true,
            processing: ProcessingSite::LocalBrowser,
            uploads_user_input: false,
            failure_mode: FailureMode::DisableFeatureOnly,
            editor_usable_without_download: true,
            cache_key_template: "audio-import-{version}".into(),
        }
    }

    #[test]
    fn valid_manifest_passes() {
        assert!(validate_manifest(&valid()).is_ok());
    }

    #[test]
    fn precache_and_prefetch_rejected() {
        for trigger in [
            LoadTrigger::Precache,
            LoadTrigger::AppStart,
            LoadTrigger::InitialBundle,
        ] {
            let mut m = valid();
            m.assets[0].trigger = trigger;
            assert!(matches!(
                validate_manifest(&m),
                Err(LazyLoadError::NotLazy(_))
            ));
        }
        let mut m = valid();
        m.editor_usable_without_download = false;
        assert!(matches!(
            validate_manifest(&m),
            Err(LazyLoadError::NotLazy(_))
        ));
    }

    #[test]
    fn missing_model_or_wasm_rejected() {
        let mut m = valid();
        m.assets.retain(|a| a.kind == AssetKind::Model);
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets.retain(|a| a.kind == AssetKind::Wasm);
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets.clear();
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn duplicate_id_zero_bytes_bad_url_hash_version_rejected() {
        let mut m = valid();
        m.assets[1].id = "model".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets[0].bytes = 0;
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets[0].url = "http://example.com/model.bin".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets[0].integrity_sha256 = "XYZ".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.assets[0].version = " ".into();
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn budget_and_disclosure_enforced() {
        let mut m = valid();
        m.budget_bytes = 1_000_000;
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.budget_bytes = 0;
        assert!(validate_manifest(&m).is_err());
        let mut m = valid();
        m.size_disclosed_before_download = false;
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn upload_or_cloud_rejected() {
        let mut m = valid();
        m.uploads_user_input = true;
        assert!(matches!(
            validate_manifest(&m),
            Err(LazyLoadError::NotLocal(_))
        ));
        let mut m = valid();
        m.processing = ProcessingSite::Cloud;
        assert!(matches!(
            validate_manifest(&m),
            Err(LazyLoadError::NotLocal(_))
        ));
    }

    #[test]
    fn blocking_failure_rejected() {
        let mut m = valid();
        m.failure_mode = FailureMode::BlockEditor;
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn unversioned_cache_key_rejected() {
        let mut m = valid();
        m.cache_key_template = "audio-import".into();
        assert!(validate_manifest(&m).is_err());
    }
}
