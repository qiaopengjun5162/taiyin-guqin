//! 谱图识别分流与可编辑中间文本契约（规格
//! `docs/sdd/recognition-routing/spec.md`）。
//!
//! 吸收 SumisoraOMR 的形状：Auto 模式按文件类型分流
//! 识别引擎，产出可编辑中间文本。太音口径：电子谱与
//! 拍照谱失败模式不同，先分清来源再选路径；改错改
//! 中间文本、只重渲染，不重跑识别引入新错。
//!
//! 本模块是纯校验：不做 OCR、不加载模型、不新增 WASM
//! 导出。减字识别 Spike No-Go 不重启。

/// 谱图来源类别。未声明不构造此类型之外的入库路径，
/// 所以没有 Unknown 变体可填。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    /// 电子谱：PDF/矢量导出，字形规整。
    Electronic,
    /// 扫描谱：平板扫描图，几何规整但有噪点。
    Scanned,
    /// 拍照谱：相机拍摄，透视与光照不均。
    Photographed,
    /// 手写谱：手写减字照片，笔迹差异大。
    Handwritten,
}

/// 输入文件类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Pdf,
    Png,
    Jpeg,
    /// 其它类型一律拒绝，不猜。
    Other,
}

/// 一条识别路径的声明。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecognitionRoute {
    /// 路径 id，非空。
    pub id: String,
    /// 接受的来源类别集合，非空。
    pub accepts: Vec<SourceKind>,
    /// 当前是否可用。不可用时不得静默换路。
    pub available: bool,
}

/// 一次识别任务声明。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoutingRequest {
    /// 来源类别，必须声明。
    pub source: SourceKind,
    /// 文件类型，须与类别一致。
    pub file: FileKind,
    /// 选定路径 id。
    pub route_id: String,
    /// 是否跳过分流直接识别。恒拒绝。
    pub skip_routing: bool,
    /// 是否跳过中间文本直接落谱面。恒拒绝。
    pub skip_intermediate: bool,
}

/// 中间文本与渲染的版本状态。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntermediateState {
    /// 中间文本当前版本，从 1 起。
    pub text_version: u64,
    /// 渲染产物绑定的中间文本版本。
    pub rendered_from_version: u64,
    /// 修订后是否要求重跑识别。改错应只重渲染。
    pub rerun_recognition_on_edit: bool,
    /// 重跑识别时是否保留旧中间文本版本可查。
    pub keeps_old_text_version: bool,
}

/// 换路记录。路径不可用时换路必须显式记录。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RouteSwitch {
    pub from_route_id: String,
    pub to_route_id: String,
    /// 是否显式记录并告知。静默换路拒绝。
    pub explicitly_recorded: bool,
}

fn kind_file_consistent(source: SourceKind, file: FileKind) -> bool {
    match source {
        SourceKind::Electronic => matches!(file, FileKind::Pdf | FileKind::Png),
        SourceKind::Scanned | SourceKind::Photographed | SourceKind::Handwritten => {
            matches!(file, FileKind::Png | FileKind::Jpeg)
        }
    }
}

/// 校验分流声明。返回逐条拒绝原因，空即通过。
pub fn validate_routing(
    req: &RoutingRequest,
    routes: &[RecognitionRoute],
) -> Vec<String> {
    let mut errors = Vec::new();
    if req.skip_routing {
        errors.push("跳过分流直接识别恒拒绝".to_string());
    }
    if req.skip_intermediate {
        errors.push("跳过中间文本直接落谱面恒拒绝".to_string());
    }
    if req.file == FileKind::Other {
        errors.push("不支持的文件类型，拒绝不猜".to_string());
    }
    if !kind_file_consistent(req.source, req.file) {
        errors.push(format!(
            "来源类别 {:?} 与文件类型 {:?} 矛盾",
            req.source, req.file
        ));
    }
    match routes.iter().find(|r| r.id == req.route_id) {
        None => errors.push(format!("识别路径 {} 未注册", req.route_id)),
        Some(route) => {
            if route.accepts.is_empty() {
                errors.push(format!("识别路径 {} 未声明接受类别", route.id));
            } else if !route.accepts.contains(&req.source) {
                errors.push(format!(
                    "识别路径 {} 不接受 {:?} 类别，不得硬跑",
                    route.id, req.source
                ));
            }
            if !route.available {
                errors.push(format!(
                    "识别路径 {} 不可用，停下报错不得静默换路",
                    route.id
                ));
            }
        }
    }
    errors
}

/// 校验中间文本修订与渲染版本。空即通过。
pub fn validate_intermediate(state: &IntermediateState) -> Vec<String> {
    let mut errors = Vec::new();
    if state.text_version == 0 {
        errors.push("中间文本版本从 1 起".to_string());
    }
    if state.rendered_from_version > state.text_version {
        errors.push("渲染版本超前中间文本版本，状态矛盾".to_string());
    }
    if state.rerun_recognition_on_edit && !state.keeps_old_text_version {
        errors.push("改错重跑识别不保留旧中间文本版本，拒绝".to_string());
    }
    errors
}

/// 导出前校验：渲染必须与中间文本同版。
pub fn validate_export(state: &IntermediateState) -> Vec<String> {
    let mut errors = validate_intermediate(state);
    if state.rendered_from_version < state.text_version {
        errors.push(format!(
            "渲染落后中间文本版本（渲染 v{} < 文本 v{}），先重渲染再导出",
            state.rendered_from_version, state.text_version
        ));
    }
    errors
}

/// 校验换路记录。空即通过。
pub fn validate_switch(switch: &RouteSwitch) -> Vec<String> {
    let mut errors = Vec::new();
    if switch.from_route_id == switch.to_route_id {
        errors.push("换路前后路径相同，不是换路".to_string());
    }
    if !switch.explicitly_recorded {
        errors.push("静默换路拒绝：换模型产出不得冒充原路径结果".to_string());
    }
    errors
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routes() -> Vec<RecognitionRoute> {
        vec![
            RecognitionRoute {
                id: "electronic".into(),
                accepts: vec![SourceKind::Electronic],
                available: true,
            },
            RecognitionRoute {
                id: "photo".into(),
                accepts: vec![
                    SourceKind::Scanned,
                    SourceKind::Photographed,
                    SourceKind::Handwritten,
                ],
                available: true,
            },
        ]
    }

    fn req(source: SourceKind, file: FileKind, route: &str) -> RoutingRequest {
        RoutingRequest {
            source,
            file,
            route_id: route.into(),
            skip_routing: false,
            skip_intermediate: false,
        }
    }

    #[test]
    fn electronic_pdf_routes_ok() {
        assert!(validate_routing(
            &req(SourceKind::Electronic, FileKind::Pdf, "electronic"),
            &routes()
        )
        .is_empty());
    }

    #[test]
    fn photo_jpeg_routes_ok() {
        assert!(validate_routing(
            &req(SourceKind::Photographed, FileKind::Jpeg, "photo"),
            &routes()
        )
        .is_empty());
    }

    #[test]
    fn photo_fed_to_electronic_route_rejected() {
        let e = validate_routing(
            &req(SourceKind::Photographed, FileKind::Jpeg, "electronic"),
            &routes(),
        );
        assert!(e.iter().any(|m| m.contains("不接受")));
    }

    #[test]
    fn kind_file_mismatch_rejected() {
        let e = validate_routing(
            &req(SourceKind::Photographed, FileKind::Pdf, "photo"),
            &routes(),
        );
        assert!(e.iter().any(|m| m.contains("矛盾")));
    }

    #[test]
    fn skip_routing_or_intermediate_rejected() {
        let mut r = req(SourceKind::Electronic, FileKind::Pdf, "electronic");
        r.skip_routing = true;
        assert!(!validate_routing(&r, &routes()).is_empty());
        let mut r = req(SourceKind::Electronic, FileKind::Pdf, "electronic");
        r.skip_intermediate = true;
        assert!(!validate_routing(&r, &routes()).is_empty());
    }

    #[test]
    fn unavailable_route_rejected_not_silent_switch() {
        let mut rs = routes();
        rs[0].available = false;
        let e = validate_routing(
            &req(SourceKind::Electronic, FileKind::Pdf, "electronic"),
            &rs,
        );
        assert!(e.iter().any(|m| m.contains("不可用")));
    }

    #[test]
    fn edit_rerenders_without_rerun_ok() {
        let s = IntermediateState {
            text_version: 2,
            rendered_from_version: 2,
            rerun_recognition_on_edit: false,
            keeps_old_text_version: false,
        };
        assert!(validate_export(&s).is_empty());
    }

    #[test]
    fn stale_render_export_rejected() {
        let s = IntermediateState {
            text_version: 3,
            rendered_from_version: 2,
            rerun_recognition_on_edit: false,
            keeps_old_text_version: true,
        };
        assert!(validate_export(&s)
            .iter()
            .any(|m| m.contains("先重渲染")));
    }

    #[test]
    fn rerun_without_keeping_old_text_rejected() {
        let s = IntermediateState {
            text_version: 2,
            rendered_from_version: 2,
            rerun_recognition_on_edit: true,
            keeps_old_text_version: false,
        };
        assert!(!validate_intermediate(&s).is_empty());
    }

    #[test]
    fn silent_switch_rejected_recorded_ok() {
        let silent = RouteSwitch {
            from_route_id: "electronic".into(),
            to_route_id: "photo".into(),
            explicitly_recorded: false,
        };
        assert!(!validate_switch(&silent).is_empty());
        let recorded = RouteSwitch {
            explicitly_recorded: true,
            ..silent
        };
        assert!(validate_switch(&recorded).is_empty());
    }
}
