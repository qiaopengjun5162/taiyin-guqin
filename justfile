# ──────────────────────────────────────────────
# 太音 (Taiyin) · 构建与工作流命令
# ──────────────────────────────────────────────

# ── 环境 ──────────────────────────────────────
export RUST_BACKTRACE := "1"

# ── 工具别名 ──────────────────────────────────
cargo := "cargo"
pnpm := "pnpm"

# ── Rust ──────────────────────────────────────

# 快速检查所有 crate
check *args="":
    {{cargo}} check --all {{args}}

# 运行所有 Rust 测试（使用 nextest，如模板习惯）
test *args="":
    {{cargo}} nextest run --all-features {{args}}

# 持续测试（开发用）
test-watch *args="":
    {{cargo}} watch -x "nextest run --all-features {{args}}"

# Clippy lint（失败即报错）
clippy *args="":
    {{cargo}} clippy --all-targets --all-features --tests --benches -- -D warnings {{args}}

# 依赖安全审计（cargo audit）。
# 不可修的已知 advisory 在 .cargo/audit.toml 中豁免并附说明；
# 凡有修复版本的漏洞应通过 `cargo update -p <crate>` 升级，而非豁免。
# CI 中由 .github/workflows/build.yml 的 rustsec/audit-check 步骤强制跑。
audit:
    {{cargo}} audit

# 格式化 Rust 代码
fmt:
    {{cargo}} fmt --all

# 格式化检查
fmt-check:
    {{cargo}} fmt --all -- --check

# ── Rust WASM ────────────────────────────────────

# 构建 taiyin-core WASM 包并部署到前端
build-wasm:
    cd crates/taiyin-core && wasm-pack build --target web
    rm -rf apps/web/wasm apps/web/public/wasm
    cp -r crates/taiyin-core/pkg apps/web/wasm
    cp -r crates/taiyin-core/pkg apps/web/public/wasm
    node scripts/verify-wasm-fresh.mjs --write

# WASM 产物新鲜度：提交的 .wasm 必须与 Rust 源码同步。
# 产物是进 git 的，改了核心却忘了重建，本地跑真实 WASM 的测试会测旧逻辑而全绿。
verify-wasm-fresh:
    node scripts/verify-wasm-fresh.mjs

# 前端可读性审查：对比度、字号、控件尺寸。
# 需要 dev server（`just dev`）。刻意不接 CI：要跑真浏览器，成本高。
# ⚠️ 默认 base 是本地 dev 的 `/`；模拟生产子路径要显式传 --base。
audit-readability:
    node scripts/audit-readability.mjs

# 派生数据一致性：一份真相、多处副本必须逐字节相同。
# 典型场景是 template_index.json（server include_str! + web fetch 各一份）：
# 手工改其中一份、或改了生成路径漏掉一处，都会让两端跑不同的数据而各自测试全绿。
verify-derived-data:
    node scripts/verify-derived-data.mjs

# 重建 web + 小程序探针的 WASM（一条命令闭环）。
# 只跑 build-wasm 会让探针停在旧二进制 —— 2026-11-08 就是这么漂移了四天，
# 2026-12-24 又漂了一次（且建完没重跑闸门，红在 CI 才发现）。
# 所以建完就地跑 verify-artifacts：产物对不上时这条命令本身就该失败。
rebuild-probe-wasm: build-wasm
    node apps/miniprogram-wasm-probe/scripts/build-worker.mjs
    just verify-artifacts

# 所有依赖 WASM 产物的闸门。改过 Rust 核心并重建产物后跑这一条，别凭记忆列清单。
verify-artifacts:
    node scripts/verify-wasm-fresh.mjs
    node scripts/verify-wasm-exports.mjs
    node scripts/verify-wasm-budget.mjs
    node apps/miniprogram-wasm-probe/scripts/verify-all.mjs

# 探针全部校验（七项：六项逻辑 + 真机前静态预检，含产物同源）
verify-probe:
    node apps/miniprogram-wasm-probe/scripts/verify-all.mjs

# 生成真机验证副本：真 AppID 只写进 /tmp，不进 git
probe-copy appid:
    node apps/miniprogram-wasm-probe/scripts/prepare-realdevice-copy.mjs --appid {{appid}}

# 从 Rust wire 类型重新生成前端 TS 类型（见 crates/taiyin-core/src/bin/gen_types.rs）。
# 生成结果落在 apps/web/src/lib/generated/，由前端直接 import，杜绝手工对齐。
gen-types:
    {{cargo}} run -p taiyin-core --bin gen_types

# 检查生成的前端类型是否与 Rust 契约同步（CI / 提交前用；若 Rust 改了却忘了重新生成则失败）。
# 做法：重新生成，再比对 git 工作树中的 generated 目录是否发生变化。
check-types-fresh:
    {{cargo}} run -p taiyin-core --bin gen_types
    git diff --exit-code -- apps/web/src/lib/generated

# ── 前端 ──────────────────────────────────────

# 启动前端开发服务器
dev:
    {{pnpm}} --filter web dev

# 演示用开发服务器（固定 3100，避免别的项目占着 3000）。
# 演示脚本 docs/demo-script.md 里的地址就按这个端口写。
demo:
    cd apps/web && PORT=3100 {{pnpm}} dev

# 演示前自检：只验「晚上要现场走的那条线」——出声 → 简谱转减字 → 智能编排
# → 入谱 → 导出 PNG（约 40 秒）。前置：另开终端跑 `just demo`。
verify-demo:
    DEMO_URL=${DEMO_URL:-http://127.0.0.1:3100/taiyin-guqin} node scripts/verify-demo.mjs

# 打开投屏介绍稿（单文件、零依赖、离线可用）：
# ← → / 空格 翻页 · F 全屏 · S 演讲者备注 · 浏览器「打印」可存成 6 页 PDF。
intro:
    open docs/preview/project-intro.html

# 构建前端
build-web:
    {{pnpm}} --filter web build

# 前端类型检查
ts-check:
    cd apps/web && npx tsc --noEmit

# 真实 WASM 产物契约验证（不经过 mock，需先 build-wasm）
verify-wasm:
    node scripts/verify-wasm.mjs

# WASM 导出面契约：声明（crates/taiyin-core/wasm-exports.json）必须与真实产物一致。
# 前置：just build-wasm。新增/删除导出后跑 `node scripts/verify-wasm-exports.mjs --update`。
verify-wasm-exports:
    node scripts/verify-wasm-exports.mjs

# WASM 体积预算：产物可以变大，但不能悄悄变大一个数量级。
# 基线在 scripts/wasm-budget.json；确实该变大就 `--update`，让新基线出现在 diff 里。
verify-wasm-budget:
    node scripts/verify-wasm-budget.mjs --self-test
    node scripts/verify-wasm-budget.mjs

# 核心输入法验收总闸门：三路径一致/误输 + 操作成本 + 390×844 手机可用性（AC-5）。
# 手机度量需先 `pnpm --filter web build` 与 `pnpm exec playwright install chromium`；
# 默认自起静态服务读 apps/web/dist，也可用 `--url` / IME_MOBILE_URL 指向已启动地址。
verify-ime:
    node scripts/verify-ime.mjs --self-test
    node scripts/verify-ime.mjs
    node scripts/verify-ime-cost.mjs --self-test
    node scripts/verify-ime-cost.mjs
    node scripts/verify-ime-mobile.mjs --self-test
    node scripts/verify-ime-mobile.mjs

# 核心输入法操作成本计费（点击/串输入/回车各计 1；M0 记录基线，M2 已硬判红）。
# 按音四必填槽 + 显式确认 = 5，预算 5（原 AC-3 写 ≤4 与不变量互斥，已修订，见脚本注释）。
verify-ime-cost:
    node scripts/verify-ime-cost.mjs --self-test
    node scripts/verify-ime-cost.mjs

# 核心输入法手机可用性（AC-5：390×844 无横向溢出 / 可点区 ≥44 / 无自动聚焦 / 滚动 ≤1）。
# 真浏览器走完整录入路径；默认自起静态服务读 apps/web/dist（需先 pnpm --filter web build）。
verify-ime-mobile:
    node scripts/verify-ime-mobile.mjs --self-test
    node scripts/verify-ime-mobile.mjs

# 全站移动端触控走查（12 路由 390×844：目标 ≥44px / 输入字号 ≥16px / 无横溢）。
# 需先 pnpm --filter web build；模拟视口级，真机手感未验。
verify-mobile-touch:
    node scripts/verify-mobile-touch.mjs --self-test
    node scripts/verify-mobile-touch.mjs

# SVG 降级路径结构自检（碎屑 / 断笔 / 空笔画 / bbox 对账 / 量纲；纯 Node、不碰浏览器）。
verify-svg-structure:
    node scripts/verify-svg-structure.mjs --self-test
    node scripts/verify-svg-structure.mjs

# 跨平台字形度量闸门（真浏览器 + 真字体；需先 pnpm exec playwright install chromium）。
# 默认硬判红：字体没加载 / 度量失败 / 判红溢宽 / ≥2em 替身字形任一即退出码 1（--strict 为同义显式）。
# 判据单一来源：核心 render_plan（WASM）；脚本不保留 needsSvg 副本，缺导出即退出码 2。
# 量完写 JSON 再与 macOS 基线 scripts/fixtures/ime-render-macos.json 逐条比对：
# 判定一致率必须 100%、判红溢宽 0，不一致即退出码 1（CI Linux 跑同一条守跨平台一致）。
# 重新采集 macOS 基线：node scripts/verify-ime-render.mjs --json scripts/fixtures/ime-render-macos.json
verify-ime-render:
    node scripts/verify-ime-render.mjs --self-test
    node scripts/verify-ime-render.mjs --json /tmp/ime-render-local.json
    node scripts/verify-ime-render.mjs --compare scripts/fixtures/ime-render-macos.json /tmp/ime-render-local.json

# 扩展层冻结闸门：页面/生产路由/首层导航入口不得增长，扩展目录不得越界。
verify-frozen:
    node scripts/verify-frozen-features.mjs --self-test
    node scripts/verify-frozen-features.mjs

# 分层架构闸门：目录归属（scripts/layers.json）+ R-1~R-9 依赖规则，白名单只降不升（硬上限 0）。
verify-layers:
    node scripts/verify-layers.mjs --self-test
    node scripts/verify-layers.mjs

# MusicXML 端到端闸门：真实 WASM 跑 31 份夹具 import→place→arrange（fail-closed）。
verify-musicxml:
    node scripts/verify-musicxml.mjs

# 结构化中间层往返闸门（任务 9.2）：真实 WASM 导出→读回，音数/指法/音高节奏一致，
# 有损项（id / lianmei）显式且确实丢失；--self-test 18 条变异证明断言不会假绿。
verify-roundtrip:
    node scripts/verify-roundtrip.mjs --self-test
    node scripts/verify-roundtrip.mjs

# 文本同一性：同形异码（康熙部首 / 兼容汉字 / 全角字母数字 / 零宽）不得进仓库。
# 减字字典的 id 是由字形文本派生的，一串看着一样的字查不到就是静默失效。
# 处理这些字符的代码（全角→半角折叠表）用行末 `text-identity-allow` 豁免，空豁免会判红。
verify-text-identity:
    node scripts/verify-text-identity.mjs

# 真浏览器冒烟：实际渲染 + 实际视口 + 实际交互，断言「能用」而不只是「不报错」。
# 2026-12-04 起 CI 的 web job 也会跑（对着静态产物，serve 起 4175）。
# 本地前置：另开终端跑 `just dev`，或把 SMOKE_URL 指到已部署地址 / 自己 serve 的 dist。
#
# 为什么需要：2026-11-18 那天 1390 条单测全绿、tsc/eslint 干净、next build 通过，
# 但用户打开页面说「感觉根本不能用」——jsdom 看不到真实布局、像素与触控。
# 这一条覆盖假字、sticky 叠压、栅格溢出、字号过小、触控目标过小、键盘被推太远。
# 注意：静态产物必须用 `serve` 起，换 python -m http.server 会把无扩展名路由
# 变成目录列表（/jianzipu 不映射到 jianzipu.html），于是 6 条子页面断言假红。
smoke-browser:
    node scripts/smoke-browser.mjs

# 15 个薄客户端端点的**真服务**冒烟（不是 oneshot）：405 / 400 / 413 / 限流，
# 并把每个响应与 apps/web/wasm 的输出逐字节比对（证明「同一份逻辑」不是口号）。
#
# 前置：另开终端把服务跑起来——
#   cargo build -p taiyin-server && PORT=3001 ./target/debug/taiyin-server
# 用 SMOKE_BASE 指到别的地址：SMOKE_BASE=http://127.0.0.1:3101 just smoke-domain
#
# 为什么必须有这一条：oneshot 不经过 main() 里的全局限流、请求体上限、CORS，
# 路由层全绿只证明 handler 对，证明不了部署起来能用。首次跑就抓到
# rapid-parse 坏请求体回 200（其余端点 400）。
smoke-domain:
    node scripts/smoke-domain-http.mjs --base ${SMOKE_BASE:-http://127.0.0.1:3001}

# 视觉回归预算：首屏可交互元素 / 文字块 / 页面高度不能在无人察觉时涨回去。
#
# 2026-11-28 实测：1432 条前端用例全绿，但首屏有 49 个可交互元素（参考站 17 个），
# 手机上导航挤成 4 行、吃掉 190px——**没有一条测试在量"屏幕挤不挤"**。
# 这条闸门量它。需要 dev server：先 `just dev`，或在 CI 里先把静态产物起来。
# 超预算时的两种处理写在脚本输出里。
verify-layout:
    node scripts/verify-layout-budget.mjs --self-test && node scripts/verify-layout-budget.mjs

# 版面几何闸门：元素跑到屏幕外 / 被父容器裁掉 / 互相压住 / 文字被截断。
#
# 与上面那条**互补**：`verify-layout` 量「一屏塞了多少东西」（密度），
# 这条量「东西放对位置没有」（几何）。2026-11-29 实测：密度与对比度两个
# 闸门全绿时，字典页的释义在手机上被 `truncate` 硬切掉 34px 且**没有省略号**
# ——用户看到半句话，两个闸门都没红。
#
# 不做像素 diff：字体渲染跨平台有差异、入场动画有时序，噪声大过收益。
# --self-test 注入 4 类缺陷证明检测器有效。
verify-geometry:
    node scripts/verify-layout-geometry.mjs --self-test && node scripts/verify-layout-geometry.mjs

# 视觉闸门同步：两个闸门内联的「可见性判断」必须逐字相同。
# `page.evaluate` 只能序列化函数体，所以这段逻辑文本上必须有两份；
# 但不能允许它们漂移（2026-11-29 正因漂移导致密度指标虚高一倍）。
verify-visual-sync:
    node scripts/verify-visual-gates-sync.mjs --self-test && node scripts/verify-visual-gates-sync.mjs

# 对外数字闸门：文档/文案里引用的「可实测数字」必须与实现一致。
#
# 2026-11-29 实测：营销稿与 PPT 都写「敲一个简谱 1，琴上有 134 个位置」，
# 而实现早已改成 34（候选生成加了音高筛选，134 里 100 个位置弹不出这个音）。
# 这个错误活了很久，因为**没有任何机制核对文档里的数字**。
# 数字类宣传语最容易被引用、也最容易被当成把柄，所以单独一道闸门。
# --self-test 把数字改回旧值 / 改成错值，闸门必须红。
verify-public-numbers:
    node scripts/verify-public-numbers.mjs --self-test && node scripts/verify-public-numbers.mjs

# Vercel 生产构建闸门：两份 vercel.json 必须现编 WASM（不许用提交态旧产物），
# 前端强类型 WASM 调用必须在导出契约内。2026-12-29 生产连环失败的防复发，
# 见 docs/sdd/vercel-production-gate/spec.md。CI 接线待本地补（集成无 workflow 写权限）。
verify-vercel-production:
    node scripts/verify-vercel-production.mjs --self-test
    node scripts/verify-vercel-production.mjs

# Agent 文档一致性：CLAUDE.md 是唯一真相，AGENTS.md 只许是一行转发。
#
# 多个 AI 工具各读各的文件名。两边各放一份完整内容必然漂移；本项目改成
# 「一份真相 + 转发」，这条闸门保证 AGENTS.md 不会偷偷长成第二份文档
# （≤60 行 + 不重复章节标题 + 无死链）。--self-test 跑 5 条变异。
verify-agent-docs:
    node scripts/verify-agent-docs.mjs --self-test && node scripts/verify-agent-docs.mjs

# 闸门覆盖登记：CI 每道闸门都必须登记「靠什么证明会红」，账实双向对账。
# 吸收自数验 assay 的 gate-negative --coverage；本脚本 6 条变异自证不假绿。
# 一行一个脚本，不用 `&&`（与 CI 保持一致，bash -e 对 AND 列表的 A 失败不生效）。
verify-gate-coverage:
    node scripts/verify-gate-coverage.mjs --self-test
    node scripts/verify-gate-coverage.mjs
    node scripts/verify-publish.mjs --self-test

# 定弦名单四份同源校验（纯 Node，不需要构建产物）；--self-test 跑 9 条变异
verify-tuning:
    node scripts/verify-tuning-contract.mjs --self-test && node scripts/verify-tuning-contract.mjs

# 时值码四处同源 + 节奏线条三处同源校验（纯 Node，只读）；--self-test 跑变异自证
verify-duration:
    node scripts/verify-duration-code-contract.mjs --self-test && node scripts/verify-duration-code-contract.mjs
    node scripts/verify-rhythm-contract.mjs --self-test && node scripts/verify-rhythm-contract.mjs
    node scripts/verify-fen-hui-contract.mjs --self-test && node scripts/verify-fen-hui-contract.mjs
    node scripts/verify-pinyin-contract.mjs --self-test && node scripts/verify-pinyin-contract.mjs

# 领域常量契约（徽位音高 + 减字记号，20 项）；--self-test 跑 20 条变异
verify-domain:
    node scripts/verify-domain-contracts.mjs --self-test && node scripts/verify-domain-contracts.mjs

# 本机 Rust 覆盖率：**不能**用来判 CI 的 75% 闸门（macOS aarch64 分母更大，同代码显示 ~56%）。
# 只在要找「哪些行没跑到」时用；零命中文件在任何平台都成立，是真实缺口。
coverage-local:
    node scripts/coverage-local.mjs

# 所有静态契约闸门（与 CI 的 build.yml 保持一致；本地跑得到就等于提前发现）
verify-contracts: verify-gate-coverage verify-layers verify-tuning verify-duration verify-domain verify-wasm-fresh verify-wasm-exports verify-wasm-budget verify-roundtrip verify-derived-data verify-audit-exemptions verify-msrv verify-agent-docs verify-public-numbers verify-text-identity verify-vercel-production

# 需要 dev server 的闸门（不进 verify-contracts，因为它要一个活着的页面）
verify-visual: verify-visual-sync verify-layout verify-geometry

# 依赖审计豁免表同源：.cargo/audit.toml ↔ build.yml 的 ignore: 必须完全相等
verify-audit-exemptions:
    node scripts/verify-audit-exemptions.mjs

# MSRV 唯一来源：根 Cargo.toml [workspace.package] ↔ crate 继承 ↔ CI msrv job
verify-msrv:
    node scripts/verify-msrv.mjs --self-test
    node scripts/verify-msrv.mjs

# S2 可行性实测：真实 Chromium 里跑静态导出产物的同步 WASM 初始化（需先 pnpm build）
probe-wasm-sync:
    node scripts/probe-wasm-sync-browser.mjs

# 前端测试
test-web:
    {{pnpm}} --filter web test

# 前端 lint
lint-web:
    cd apps/web && npx eslint src/ --ext .ts,.tsx

# ── Docker ────────────────────────────────────

# 构建 Docker 镜像
docker-build:
    docker compose build

# 启动所有服务
docker-up:
    docker compose up -d

# 停止并清理
docker-down:
    docker compose down -v

# ── SVG 字形提取 ──────────────────────────────

# 从 WangJiJianZiPuKaiTi 提取所有 SVG path（基准版本）
extract-svg-paths:
    python3 scripts/extract-svg-paths.py

# 从齊伋體提取古体字形 SVG path
extract-ancient-paths:
    python3 scripts/extract-ancient-paths.py

# 将古体字形合并到 svg-paths.ts 中（替换 22 个标准 CJK 字符）
merge-ancient-paths:
    python3 scripts/merge-ancient-paths.py

# ── 部署 ─────────────────────────────────────

# 构建生产产物：WASM + 前端静态导出
prod-build: build-wasm build-web

# 本地完整启动：数据库 + 后端 + 前端开发服务器
run-local: docker-up
    @echo "PostgreSQL/Redis 已启动，请另开终端运行 just dev"

# 全量检查和测试（CI 用，需要数据库；见 .github/workflows/build.yml 的 postgres 服务）
# audit 与 build.yml 的 rustsec/audit-check 保持一致：本地全量检查也跑依赖安全审计。
# verify-ime-render 于 2026-12-26 先由 CI Linux 实跑 100% 通过后接入；本地需
# `pnpm exec playwright install chromium`（或复用系统 Chromium），且先 `just build-wasm`。
ci: fmt-check clippy test test-web ts-check lint-web check-types-fresh audit verify-ime-render

# 单元测试（不含需要 DATABASE_URL 的集成测试，本地无需起库）
test-lib *args="":
	{{cargo}} nextest run --all-features --lib {{args}}

# 提交前本地快速检查（不依赖数据库，秒级）
# 由 .githooks/pre-commit 调用；需要数据库的后端集成测试交给 CI。
# check-types-fresh 保证 Rust 契约改动后前端生成类型同步更新，防止契约漂移。
#
# ts-check + lint-web 与 build.yml 的 web job 对齐（实测 1.8s + 7.4s）。
# 2026-12-03 L-045：这两道只在 CI 跑时，本机 precommit 全绿、push 后 TS2322 才红——
# 闸门不在开发循环里，就只能做事后告示。注意 check-types-fresh 名字像类型检查，
# 它查的是 generated/ 是否与 Rust 契约同步，不是源码类型对不对。
precommit: fmt-check clippy test-lib test-web ts-check lint-web check-types-fresh

# ── 覆盖率 ────────────────────────────────────

# 生成覆盖率报告（lcov 格式，便于 CI/编辑器展示）。
# 前置：rustup component add llvm-tools-preview && cargo install cargo-llvm-cov
# 仅跑 --lib（不依赖数据库）；软目标：taiyin-core 行覆盖 ≥ 90%（2026-08-02 实测基线 96.8%）。
# 设计上不硬性 fail 构建，避免误伤正常改动；达标情况以报告为准。
coverage:
    {{cargo}} llvm-cov nextest --lib --lcov --output-path lcov.info

# ── 杂项 ──────────────────────────────────────

# 设置 git hooks（首次克隆仓库后运行一次）
# 唯一机制：git native hook + just。项目不再使用 python 的 pre-commit 框架。
setup-hooks:
    git config core.hooksPath .githooks
    @echo "✓ git hooks 已安装（.githooks/）；提交前会自动运行 just precommit"

# 显示本帮助
default:
    @just --list
