/**
 * W4 四条准入的汇合结论（2026-12-26 复核，依据 `product-positioning/tasks.md` §7）：
 * (a) `musicxml.rs` 适配器单测 + `notation_import_musicxml` 导出；
 * (b) `musicxml_golden` 真实曲金标准端到端；
 * (c) 声部 / 连音 / 反复 / `<backup>` 显式拒绝用例；
 * (d) `IssuesPanel` 逐条归因 UI。
 *
 * 四条全绿 → 页签标「（可用）」；任一退回必须把这里改成 `false`，
 * 页签自动标「（开发中）」并显示简谱兜底提示。不得手改成「可用」而四条未过。
 */
export const MUSICXML_AVAILABLE = true;

export const MUSICXML_TAB_BASE = "五线谱（MusicXML）";

export const MUSICXML_DEV_HINT =
  "五线谱文件导入开发中，可先用简谱体验同一套归位/编排";

export function musicXmlTabLabel(
  available: boolean = MUSICXML_AVAILABLE,
): string {
  return `${MUSICXML_TAB_BASE}（${available ? "可用" : "开发中"}）`;
}
