//! 减字符号档案五维框架 —— 形 · 音 · 义 · 用 · 码。
//!
//! 吸收「汉字全息资源系统」介绍（公众号「每天了解一个新知识」，
//! 2026-11-17；台账登记，深度功能需登录，未登录核实）的组织方式：
//! 一个字不是一张图，而是一份多维档案。映射到减字：
//!
//! | 维 | 汉字 | 减字 | 太音现有实现 |
//! |----|------|------|--------------|
//! | 形 | 字形/部件 | 减字字形与部件拼合 | `jianzi_dictionary` state |
//! | 音 | 读音 | 读法/拼音键 | `explain` summary、`pinyin` |
//! | 义 | 字义 | 指法义（怎么弹） | `explain` parts |
//! | 用 | 用例 | 谱例（在哪首谱出现） | 待补，见规格 |
//! | 码 | 编码 | 减字码 | `jianzi_code`、字典 `code` |
//!
//! 本模块只做可失败的校验：五维完整度、出处演变链、
//! 学术引用核源、免费查证入口登记。缺维不许冒充完整档案，
//! 无出处不许进演变链，引用无定位不许当学术依据。

/// 一份减字符号档案的五维内容。空字符串/空表视为缺维。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SymbolProfile {
    /// 形：字形文本或部件拼合说明。
    pub form: String,
    /// 音：读法（如「大九勾四」）或拼音键。
    pub sound: String,
    /// 义：指法义一句话（怎么弹）。
    pub meaning: String,
    /// 用：谱例条目（谱名 + 位置），至少一条才算有。
    pub usage_examples: Vec<String>,
    /// 码：减字码（如 `sg4`）。
    pub code: String,
}

/// 五维名称，顺序固定，供完整度汇报与缺维清单共用。
pub const DIMENSIONS: [&str; 5] = ["形", "音", "义", "用", "码"];

impl SymbolProfile {
    fn present(&self) -> [bool; 5] {
        [
            !self.form.trim().is_empty(),
            !self.sound.trim().is_empty(),
            !self.meaning.trim().is_empty(),
            self.usage_examples.iter().any(|e| !e.trim().is_empty()),
            !self.code.trim().is_empty(),
        ]
    }

    /// 已具备维数（0..=5）。分母恒为 5，汇报时必须带分母。
    pub fn completeness(&self) -> usize {
        self.present().iter().filter(|p| **p).count()
    }

    /// 缺失维度名清单，顺序同 `DIMENSIONS`。
    pub fn missing_dimensions(&self) -> Vec<&'static str> {
        self.present()
            .iter()
            .zip(DIMENSIONS.iter())
            .filter(|(p, _)| !**p)
            .map(|(_, name)| *name)
            .collect()
    }

    /// 校验档案可否对外称「完整档案」。
    ///
    /// 码维另有硬要求：减字码只许 ASCII 字母数字与 `.`，
    /// 与 `jianzi_code` 的可键入口径一致；含空格或中文的码
    /// 不是码，是读法串维。
    pub fn validate_complete(&self) -> Result<(), String> {
        let missing = self.missing_dimensions();
        if !missing.is_empty() {
            return Err(format!(
                "档案不完整：{}/5，缺{}",
                self.completeness(),
                missing.join("、")
            ));
        }
        if !self
            .code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.')
        {
            return Err(format!("减字码含不可键入字符：{}", self.code));
        }
        Ok(())
    }
}

/// 字形演变链的一步：某时代/某谱本中的写法及其出处。
#[derive(Debug, Clone, PartialEq)]
pub struct ProvenanceStep {
    /// 时代或谱本标签（如「明·神奇秘谱」）。
    pub era_label: String,
    /// 该步字形文本/说明。
    pub form: String,
    /// 出处（书名/谱本/馆藏），无出处不许进链。
    pub source: String,
    /// 可选年代序数（年份），给了就必须沿链严格递增。
    pub year: Option<i32>,
}

/// 校验出处演变链：非空、每步有出处、无重复步、年代序不倒退。
///
/// 只校验结构与可核对性，不判定学术结论对错——
/// 演变方向是否成立靠引用核源，不靠代码。
pub fn validate_provenance_chain(steps: &[ProvenanceStep]) -> Result<(), String> {
    if steps.is_empty() {
        return Err("演变链为空：无出处展示不许冒充源流".to_string());
    }
    let mut last_year: Option<i32> = None;
    for (i, step) in steps.iter().enumerate() {
        if step.era_label.trim().is_empty() || step.form.trim().is_empty() {
            return Err(format!("演变链第{}步缺时代标签或字形", i + 1));
        }
        if step.source.trim().is_empty() {
            return Err(format!(
                "演变链第{}步（{}）无出处，不许进链",
                i + 1,
                step.era_label
            ));
        }
        if steps[..i]
            .iter()
            .any(|p| p.era_label == step.era_label && p.form == step.form)
        {
            return Err(format!("演变链重复步：{} {}", step.era_label, step.form));
        }
        if let Some(year) = step.year {
            if let Some(prev) = last_year {
                if year <= prev {
                    return Err(format!(
                        "演变链年代倒退：{} 不晚于前一步 {}",
                        year, prev
                    ));
                }
            }
            last_year = Some(year);
        }
    }
    Ok(())
}

/// 一条学术引用：论断 + 来源 + 定位，三者缺一不算核源。
#[derive(Debug, Clone, PartialEq)]
pub struct Citation {
    pub claim: String,
    pub source_title: String,
    /// 页码/卷次/条目号/稳定链接等可复查定位。
    pub locator: String,
}

pub fn validate_citation(c: &Citation) -> Result<(), String> {
    if c.claim.trim().is_empty() {
        return Err("引用缺论断".to_string());
    }
    if c.source_title.trim().is_empty() {
        return Err("引用缺来源".to_string());
    }
    if c.locator.trim().is_empty() {
        return Err(format!(
            "引用《{}》缺定位（页码/卷次/条目），不可复查不算核源",
            c.source_title
        ));
    }
    Ok(())
}

/// 查证入口的访问门槛，登记时必须如实标注，不许把需登录写成免费直达。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AccessTier {
    /// 免费且免登录。
    FreeNoLogin,
    /// 免费但深度功能需登录。
    FreeLoginRequired,
    /// 付费或机构授权。
    PaidOrInstitutional,
}

/// 一个外部查证入口登记项。
#[derive(Debug, Clone, PartialEq)]
pub struct VerificationEntry {
    pub name: String,
    pub url: String,
    pub access: AccessTier,
    /// 最近核实日期（YYYY-MM-DD），未核实不许登记为可用入口。
    pub verified_on: String,
}

pub fn validate_verification_entry(e: &VerificationEntry) -> Result<(), String> {
    if e.name.trim().is_empty() {
        return Err("查证入口缺名称".to_string());
    }
    if !e.url.starts_with("https://") {
        return Err(format!("查证入口 {} 不是 https 链接", e.name));
    }
    let date_ok = e.verified_on.len() == 10
        && e.verified_on.as_bytes().get(4) == Some(&b'-')
        && e.verified_on.as_bytes().get(7) == Some(&b'-');
    if !date_ok {
        return Err(format!(
            "查证入口 {} 缺核实日期（YYYY-MM-DD），未核实不登记",
            e.name
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_profile() -> SymbolProfile {
        SymbolProfile {
            form: "大九勾四".to_string(),
            sound: "da jiu gou si".to_string(),
            meaning: "大指按四弦九徽，右手中指勾弦".to_string(),
            usage_examples: vec!["《流水》首段".to_string()],
            code: "ad9g4".to_string(),
        }
    }

    #[test]
    fn complete_profile_passes_with_denominator() {
        let p = full_profile();
        assert_eq!(p.completeness(), 5);
        assert!(p.missing_dimensions().is_empty());
        assert!(p.validate_complete().is_ok());
    }

    #[test]
    fn missing_usage_dimension_is_named() {
        let mut p = full_profile();
        p.usage_examples.clear();
        assert_eq!(p.completeness(), 4);
        assert_eq!(p.missing_dimensions(), vec!["用"]);
        let err = p.validate_complete().unwrap_err();
        assert!(err.contains("4/5") && err.contains("用"));
    }

    #[test]
    fn blank_strings_count_as_missing() {
        let mut p = full_profile();
        p.meaning = "  ".to_string();
        assert_eq!(p.missing_dimensions(), vec!["义"]);
    }

    #[test]
    fn code_with_chinese_is_rejected() {
        let mut p = full_profile();
        p.code = "散勾四".to_string();
        assert!(p.validate_complete().is_err());
    }

    fn step(era: &str, form: &str, source: &str, year: Option<i32>) -> ProvenanceStep {
        ProvenanceStep {
            era_label: era.to_string(),
            form: form.to_string(),
            source: source.to_string(),
            year,
        }
    }

    #[test]
    fn provenance_chain_with_sources_passes() {
        let chain = vec![
            step("明·神奇秘谱", "勹四", "《神奇秘谱》影印本", Some(1425)),
            step("清·五知斋琴谱", "勾四", "《五知斋琴谱》", Some(1722)),
        ];
        assert!(validate_provenance_chain(&chain).is_ok());
    }

    #[test]
    fn provenance_step_without_source_is_rejected() {
        let chain = vec![step("明·神奇秘谱", "勹四", "", Some(1425))];
        assert!(validate_provenance_chain(&chain).is_err());
        assert!(validate_provenance_chain(&[]).is_err());
    }

    #[test]
    fn provenance_year_regression_and_duplicates_rejected() {
        let backwards = vec![
            step("清", "勾四", "《五知斋琴谱》", Some(1722)),
            step("明", "勹四", "《神奇秘谱》", Some(1425)),
        ];
        assert!(validate_provenance_chain(&backwards).is_err());
        let dup = vec![
            step("明", "勹四", "《神奇秘谱》", None),
            step("明", "勹四", "《神奇秘谱》", None),
        ];
        assert!(validate_provenance_chain(&dup).is_err());
    }

    #[test]
    fn citation_without_locator_is_not_verified() {
        let ok = Citation {
            claim: "勾为中指向内".to_string(),
            source_title: "琴学指法表".to_string(),
            locator: "卷上·右手指法".to_string(),
        };
        assert!(validate_citation(&ok).is_ok());
        let mut bad = ok.clone();
        bad.locator.clear();
        assert!(validate_citation(&bad).is_err());
    }

    #[test]
    fn verification_entry_requires_https_and_date() {
        let ok = VerificationEntry {
            name: "漢語多功能字庫".to_string(),
            url: "https://humanum.arts.cuhk.edu.hk/Lexis/lexi-mf/guide.php".to_string(),
            access: AccessTier::FreeNoLogin,
            verified_on: "2026-12-29".to_string(),
        };
        assert!(validate_verification_entry(&ok).is_ok());
        let mut no_date = ok.clone();
        no_date.verified_on.clear();
        assert!(validate_verification_entry(&no_date).is_err());
        let mut http = ok;
        http.url = "http://example.com".to_string();
        assert!(validate_verification_entry(&http).is_err());
    }
}
