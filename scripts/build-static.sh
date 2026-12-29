#!/usr/bin/env bash
#
# 纯静态前端一键构建 —— GitHub Pages / Vercel / Netlify 等免费托管共用。
#
# 步骤：装 Rust 工具链（若缺失）→ 装 wasm32 target → 装 wasm-pack（若缺失）
# → 编译 taiyin-core WASM → 拷进 apps/web → next build 静态导出到 apps/web/dist。
#
# 各平台接线方式：
#   仓库根部署（根 vercel.json / netlify.toml）：
#     buildCommand    = bash scripts/build-static.sh   （需完整仓库：crates/ 在，能现编 WASM）
#     outputDirectory = apps/web/dist
#   单项目导入 apps/web（apps/web/vercel.json）：⚠️ Vercel 对 apps/web 子项目是稀疏检出，
#     仓库根的 scripts/、crates/ 都不在构建环境，无法现编 WASM。因此该配置改用「已提交的
#     预编译 WASM + 纯前端导出」：
#     buildCommand    = pnpm build                      （只跑 next build，WASM 用仓库里现成的）
#     outputDirectory = dist
#     （WASM 产物已 git add -f 提交到 apps/web/wasm 与 apps/web/public/wasm，见 .gitignore 白名单）
#   三处共用：
#     installCommand  = pnpm install --frozen-lockfile --ignore-scripts
#     BASE_PATH       = ""  （根路径部署；GitHub Pages 子路径走 pages.yml，显式传 /taiyin-guqin）
#
# 脚本对「已装工具链」的幂等：cargo/wasm-pack 存在时跳过安装步骤。
# 但 wasm32 target 必须无条件确保：2026-12-29 Vercel 实测构建机有 cargo、
# 却没有 wasm32-unknown-unknown target，wasm-pack 直接报
# "wasm32-unknown-unknown target not found in sysroot" 挂掉。
# 只在 cargo 缺失时装工具链是不够的——target 是独立的一步。
set -euo pipefail

# 无论 Vercel / Netlify / 本地从哪个子目录调用，都先回到仓库根，
# 这样后面的相对路径（crates/taiyin-core、apps/web/wasm）始终成立。
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

echo "== 准备 Rust 工具链 =="
if ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal
  export PATH="$HOME/.cargo/bin:$PATH"
fi

echo "== 准备 wasm32 target =="
# cargo 存在不等于 rustup 存在（系统包管理器装的 cargo 就没有 rustup），
# 而 target 只能靠 rustup 装。缺 rustup 时补装 rustup 工具链，
# 并把 ~/.cargo/bin 放到 PATH 前面，后续 cargo/rustc 用 rustup 管的那套，
# 保证 target 装进的 sysroot 与实际编译用的 sysroot 是同一个。
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal
  export PATH="$HOME/.cargo/bin:$PATH"
fi
rustup target add wasm32-unknown-unknown

echo "== 准备 wasm-pack =="
if ! command -v wasm-pack >/dev/null 2>&1; then
  curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh
  export PATH="$HOME/.cargo/bin:$HOME/.wasm-pack/bin:$PATH"
fi
# wasm-bindgen CLI 由 wasm-pack 按 crate 依赖版本自行下载匹配版，无需单独装。

echo "== 编译 WASM (taiyin-core) =="
( cd crates/taiyin-core && wasm-pack build --target web )

echo "== 拷 WASM 进前端 =="
rm -rf apps/web/wasm apps/web/public/wasm
cp -r crates/taiyin-core/pkg apps/web/wasm
cp -r crates/taiyin-core/pkg apps/web/public/wasm

echo "== 构建静态站 =="
( cd apps/web && pnpm --filter web build )

echo "== 完成：产物在 apps/web/dist =="
