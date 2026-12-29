# CI 红灯诊断与 rust 修复规格（2026-12-29）

## 意图

清既存 web / rust 红灯，为后续设 required checks 做准备；不放宽闸门、不删测试。

## 诊断（main@dc25af7，PR #104 检查）

- coverage / MSRV / Vercel 绿；web / rust / 七个校验器红。
- rust 红根因（本地复现）：`cargo fmt --check` 先红（lib.rs 模块序、
  local_music_studio / pitch_structure / symbol_profile 未格式化）；
  fmt 修后 `cargo clippy -D warnings` 还有 10 处（private_interfaces：
  `aligned_document(_ext)` 为 pub 但入参 `TextNote` 为 pub(crate)；
  collapsible_if / map_unwrap_or / map_or 简化 / contains 等）。
  gen_types 同源、audit 豁免同源、MSRV 同源均绿，core 测试 769 过。
- web 与七个校验器红根因：提交态 `.wasm` 指纹过期。
  `verify-wasm-fresh` 实测：记录 d7bd7a572d61（44 源文件），
  当前源码 57 个文件——#84 起多轮核心改动未重建提交产物。
  生产/预览现编 WASM 不受影响，但闸门按设计判红，不改清单蒙混。

## 本 PR 范围（REQ）

- REQ-001：`cargo fmt --all` 格式化上述文件，fmt --check 绿。
- REQ-002：clippy 10 处按建议修：`aligned_document_ext` 收为
  pub(crate)（仅 crate 内 format_json 调用）；只被测试用的
  `aligned_document` 标 `#[cfg(test)]`；其余等价改写。行为不变。
- REQ-003：不碰 workflow、不改 wasm 清单、不删测试。

## 验收（AC）

- AC-001：本地 fmt --check、clippy 全目标 -D warnings 绿。
- AC-002：core nextest 全过（769）。
- AC-003：CI rust job 转绿；web/校验器仍红且根因同上（如实标注）。
- AC-004：web/校验器清红条件留档：本地 `just build-wasm` 重建并
  提交三份 `.wasm` 产物与清单（GitHub 集成 snapshot 只推 UTF-8
  文本、推不了二进制，故本 PR 做不了）；清红后才设 required checks。

## 不做

- 不改分支保护；不放宽 verify-wasm-fresh；不手改 wasm-manifest 指纹。
