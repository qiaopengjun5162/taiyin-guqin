//! 谱面批注 —— 打谱体悟挂在谱字上，随导出带出。
//!
//! 落地 `docs/sheng-yun-philosophy.md` 登记的未实现项「谱面批注」：
//! 任意谱字可挂文字批注（处理理由 / 师承出处 / 备选打法）。
//! 声的部分归工具验证，韵的取舍归琴人——批注就是琴人把取舍写下来的地方。
//!
//! 纪律：
//! - 批注只记录，不改谱、不评分、不替琴人做主；
//! - 空文本、越界谱字序号一律报错指名，不静默丢弃；
//! - 导出 Markdown 时按谱字序号排序，同一谱字的多条批注保持录入顺序。

use serde::{Deserialize, Serialize};

/// 批注类别：处理理由 / 师承出处 / 备选打法 / 自由备注。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AnnotationKind {
    /// 为什么这样处理（停顿、徽分不改、气口……）。
    Reason,
    /// 师承或参照出处（哪位琴家、哪份谱本）。
    Lineage,
    /// 备选打法（另一种节奏 / 指法处理，并存不裁决）。
    Alternative,
    /// 自由备注。
    Note,
}

impl AnnotationKind {
    pub fn label(self) -> &'static str {
        match self {
            AnnotationKind::Reason => "处理理由",
            AnnotationKind::Lineage => "师承出处",
            AnnotationKind::Alternative => "备选打法",
            AnnotationKind::Note => "备注",
        }
    }
}

/// 一条谱面批注，挂在某个谱字（noteIndex）上。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreAnnotation {
    /// 谱字序号（0 起），与谱面 notes 下标一致。
    pub note_index: usize,
    pub kind: AnnotationKind,
    /// 批注正文，非空。
    pub text: String,
    /// 批注人（打谱人 / 老师），可省；多份打谱并存时靠它区分。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
}

/// 校验一批批注：正文非空、序号不越界。返回指名错误，不静默丢弃。
pub fn validate_annotations(
    annotations: &[ScoreAnnotation],
    note_count: usize,
) -> Result<(), String> {
    for (i, a) in annotations.iter().enumerate() {
        if a.text.trim().is_empty() {
            return Err(format!("第 {} 条批注正文为空", i + 1));
        }
        if a.note_index >= note_count {
            return Err(format!(
                "第 {} 条批注挂在第 {} 个谱字上，但谱面只有 {} 个谱字",
                i + 1,
                a.note_index + 1,
                note_count
            ));
        }
    }
    Ok(())
}

/// 按谱字序号分组（序号升序，组内保持录入顺序），供谱面渲染与导出共用。
pub fn group_by_note(annotations: &[ScoreAnnotation]) -> Vec<(usize, Vec<ScoreAnnotation>)> {
    let mut groups: Vec<(usize, Vec<ScoreAnnotation>)> = Vec::new();
    for a in annotations {
        match groups.iter_mut().find(|(idx, _)| *idx == a.note_index) {
            Some((_, list)) => list.push(a.clone()),
            None => groups.push((a.note_index, vec![a.clone()])),
        }
    }
    groups.sort_by_key(|(idx, _)| *idx);
    groups
}

/// 导出为 Markdown 批注段，随谱面导出带出。无批注时明说暂无，不编造。
pub fn annotations_to_markdown(annotations: &[ScoreAnnotation], title: &str) -> String {
    let mut out = format!("## 谱面批注 · {title}\n\n");
    if annotations.is_empty() {
        out.push_str("暂无批注。\n");
        return out;
    }
    for (idx, list) in group_by_note(annotations) {
        out.push_str(&format!("### 第 {} 个谱字\n\n", idx + 1));
        for a in list {
            match &a.author {
                Some(author) if !author.trim().is_empty() => {
                    out.push_str(&format!(
                        "- 【{}】{}（{}）\n",
                        a.kind.label(),
                        a.text.trim(),
                        author.trim()
                    ));
                }
                _ => out.push_str(&format!("- 【{}】{}\n", a.kind.label(), a.text.trim())),
            }
        }
        out.push('\n');
    }
    out
}

/// wasm 入口：`{noteCount, title?, annotations:[...]}` →
/// `{count, groups:[{noteIndex, annotations}], markdown}`；校验失败返回错误。
pub fn format_annotations_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        note_count: usize,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        annotations: Vec<ScoreAnnotation>,
    }
    let req: Req = serde_json::from_str(input_json).map_err(|e| e.to_string())?;
    validate_annotations(&req.annotations, req.note_count)?;
    let groups: Vec<serde_json::Value> = group_by_note(&req.annotations)
        .into_iter()
        .map(|(note_index, list)| {
            serde_json::json!({ "noteIndex": note_index, "annotations": list })
        })
        .collect();
    Ok(serde_json::json!({
        "count": req.annotations.len(),
        "groups": groups,
        "markdown": annotations_to_markdown(&req.annotations, req.title.as_deref().unwrap_or("未题")),
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ann(idx: usize, kind: AnnotationKind, text: &str) -> ScoreAnnotation {
        ScoreAnnotation {
            note_index: idx,
            kind,
            text: text.to_string(),
            author: None,
        }
    }

    #[test]
    fn validate_rejects_empty_text_and_out_of_range() {
        assert!(
            validate_annotations(&[ann(0, AnnotationKind::Reason, "  ")], 4)
                .unwrap_err()
                .contains("正文为空")
        );
        assert!(
            validate_annotations(&[ann(4, AnnotationKind::Note, "x")], 4)
                .unwrap_err()
                .contains("只有 4 个谱字")
        );
        assert!(validate_annotations(&[ann(3, AnnotationKind::Note, "x")], 4).is_ok());
        assert!(validate_annotations(&[], 0).is_ok());
    }

    #[test]
    fn group_sorts_by_note_keeps_input_order() {
        let list = vec![
            ann(2, AnnotationKind::Reason, "停顿"),
            ann(0, AnnotationKind::Lineage, "管平湖处理"),
            ann(2, AnnotationKind::Alternative, "也可不断"),
        ];
        let groups = group_by_note(&list);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].0, 0);
        assert_eq!(groups[1].0, 2);
        assert_eq!(groups[1].1[0].text, "停顿");
        assert_eq!(groups[1].1[1].text, "也可不断");
    }

    #[test]
    fn markdown_export_with_author_and_empty() {
        let mut a = ann(0, AnnotationKind::Reason, "此处留白");
        a.author = Some("小乔".into());
        let md = annotations_to_markdown(&[a], "仙翁操");
        assert!(md.contains("## 谱面批注 · 仙翁操"));
        assert!(md.contains("【处理理由】此处留白（小乔）"));
        assert!(annotations_to_markdown(&[], "仙翁操").contains("暂无批注"));
    }

    #[test]
    fn json_entry_roundtrip_and_error() {
        let input = serde_json::json!({
            "noteCount": 3,
            "title": "沧海一声笑",
            "annotations": [
                {"noteIndex": 1, "kind": "alternative", "text": "备选：吟深一点"}
            ]
        })
        .to_string();
        let out = format_annotations_json(&input).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["count"], 1);
        assert_eq!(v["groups"][0]["noteIndex"], 1);
        assert!(v["markdown"].as_str().unwrap().contains("【备选打法】"));
        let bad = serde_json::json!({
            "noteCount": 1,
            "annotations": [{"noteIndex": 5, "kind": "note", "text": "x"}]
        })
        .to_string();
        assert!(format_annotations_json(&bad).is_err());
    }
}
