//! 渲染决策：字体 / SVG 降级与原因。
//!
//! 与渲染串（`jianzi_text::jianzi_to_text`）分离：计划只决定「用哪种表面」。
//! 本期保留两类降级不变（有真渲染实测依据），只把判据放进核心。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_text::JianziState;

/// 渲染表面。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "RenderSurface.ts")]
pub enum RenderSurface {
    Font,
    Svg,
}

/// 降级原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "RenderReason.ts")]
pub enum RenderReason {
    Default,
    Hui13WithFen,
    MoWithSlide,
}

/// 渲染计划。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "RenderPlan.ts")]
pub struct RenderPlan {
    pub surface: RenderSurface,
    pub reason: RenderReason,
}

/// 决定渲染方案。对同一状态结果恒定。
pub fn render_plan(state: &JianziState) -> RenderPlan {
    let hui = state.hui.as_deref();
    let right_action = state.right_action.as_deref().unwrap_or("");
    if hui == Some("十三") && state.fen.is_some() {
        return RenderPlan {
            surface: RenderSurface::Svg,
            reason: RenderReason::Hui13WithFen,
        };
    }
    if state.slide.is_some() && matches!(right_action, "抹" | "木") {
        return RenderPlan {
            surface: RenderSurface::Svg,
            reason: RenderReason::MoWithSlide,
        };
    }
    RenderPlan {
        surface: RenderSurface::Font,
        reason: RenderReason::Default,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> JianziState {
        JianziState {
            tone_type: Some("按".into()),
            left_finger: Some("大".into()),
            hui: Some("九".into()),
            right_action: Some("勹".into()),
            string_number: Some("四".into()),
            ..Default::default()
        }
    }

    #[test]
    fn truth_table_matches_two_conditions() {
        let base = render_plan(&state());
        assert_eq!(
            (base.surface, base.reason),
            (RenderSurface::Font, RenderReason::Default)
        );

        let mut hui13 = state();
        hui13.hui = Some("十三".into());
        hui13.fen = Some("六分".into());
        let p = render_plan(&hui13);
        assert_eq!(
            (p.surface, p.reason),
            (RenderSurface::Svg, RenderReason::Hui13WithFen)
        );

        // 十三徽无分位仍走字体
        let mut hui13_no_fen = hui13.clone();
        hui13_no_fen.fen = None;
        assert_eq!(render_plan(&hui13_no_fen).surface, RenderSurface::Font);

        for ra in ["抹", "木"] {
            let mut mo = state();
            mo.slide = Some("绰".into());
            mo.right_action = Some(ra.into());
            let p = render_plan(&mo);
            assert_eq!(
                (p.surface, p.reason),
                (RenderSurface::Svg, RenderReason::MoWithSlide),
                "{ra}"
            );
        }

        // 走手音 + 其他右手仍走字体
        let mut other = state();
        other.slide = Some("绰".into());
        assert_eq!(render_plan(&other).surface, RenderSurface::Font);
    }

    #[test]
    fn plan_is_stable() {
        let s = state();
        assert_eq!(render_plan(&s), render_plan(&s));
    }
}
