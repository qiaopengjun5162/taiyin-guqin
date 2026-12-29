# SDD：Vercel 生产部署闸门

## 1. 背景与证据（2026-12-29）

- Vercel 邮件：main `c2e6407`（Merge PR #85）两个 Production 部署
  （taiyin-guqin、taiyin-guqin-alws）均失败。
- PR #85 检查明细：coverage / MSRV 绿；web、rust 红；两个 Vercel
  Preview 状态均为 failure（不是绿）。即合并时已有四道红灯。
- 自 PR #62（2026-12-28）起 Vercel 状态持续 failure，PR #61 是最后
  一次 success。失败描述两类交替：「Deployment rate limited」与
  「Deployment has failed」。
- 两个 Vercel 项目 rootDirectory 均为 `apps/web`（PR #85 的
  vercel[bot] 评论可证），构建命令为 `pnpm build`，使用仓库里
  **已提交的预编译 WASM**（`apps/web/wasm`）。
- 提交态 WASM 已过期：`taiyin_core.d.ts` 只有 79 个导出，缺
  `analyze_melody` / `analyze_huifen` / `format_annotations` /
  `format_aligned_rows` 等新导出；而 `apps/web/src/lib/taiyin-wasm.ts`
  以强类型调用它们。`next build` 的类型检查必然失败。
- CI 的 web job 会先用 wasm-pack 重建 WASM 再构建，所以 CI 里
  类型是对的；但 web job 更早死在 `verify-wasm-fresh`（指纹过期），
  rust job 同期红。两道红灯都不是 required check，PR 照常合并。
- 续测（2026-12-29 同日）：taiyin-guqin-alws 的 Root Directory
  已改仓库根并保存，Redeploy 最新 main（PR #86，`5224730`）
  构建在仓库根执行 install 与 build-static，但失败：
  `Error: wasm32-unknown-unknown target not found in sysroot`，
  Hint 为 `rustup target add wasm32-unknown-unknown`。
  原因：`scripts/build-static.sh` 只在 cargo 缺失时装 Rust
  工具链，从不装 wasm32 target；Vercel 构建机有 cargo、
  没 target，wasm-pack 编译第一步就挂。线上仍停 PR #61 旧版。
- 再续测（2026-12-29，REQ-6 合并后 Redeploy）：wasm32 target
  与 wasm-pack 编译已通过，死在 `next build` 类型检查两处
  TS2345：`lianmei-candidate-panel.test.tsx(145,20)` 与
  `lianmei.test.ts(314,20)`，均为
  `vi.spyOn(wasm, "detect_lianmei_candidates")`，其中 wasm 被
  强转为 `Record<string, unknown>`。spyOn 要求目标属性是函数
  类型，unknown 值不满足；tsconfig include 覆盖 `**/*.ts(x)`，
  生产构建连测试文件一起查。本地 tsc 复刻同约束：旧写法
  TS2345、新写法（写明导出签名）通过。

## 2. 根因分类

1. **闸门非必需被绕过（主因）**：web / rust / Vercel 状态红了也能
   合并，分支保护没有把它们设为 required，或管理员可绕过。
2. **构建产物过期（直接原因）**：Vercel 用提交态旧 WASM，
   前端代码已按新导出编写，生产构建必挂。
3. **重复项目配置漂移（放大器）**：同一仓库两个 Vercel 项目
   重复部署，Hobby 部署配额双倍消耗，频繁 rate limited；
   且两处配置要双份维护。
4. 不是外部服务故障：限流是配额被重复部署吃掉的结果，
   构建失败是产物过期，两者都有仓库内证据。

## 3. 四层区别（给人看的版本）

- pre-commit：提交前在自己电脑上跑的检查，只管本地。
- CI：PR 阶段在 GitHub 上跑的检查；**只有设为 required 的
  检查红了才拦得住合并**，其余只是提示。
- 合并：把代码进 main。红灯不必需时，合并照样发生。
- Vercel 生产部署：合并后 Vercel 拿 main 重新构建上线；
  构建环境与 CI 不同（此前用旧 WASM），CI 绿不等于它绿，
  它红了线上就停在旧版本。

## 4. 需求

- REQ-1：Vercel 构建必须从 Rust 源码现编 WASM，不得使用
  提交态预编译产物。实现方式只能是把项目 Root Directory
  改为仓库根（`./`），走根 vercel.json 的
  `scripts/build-static.sh`。Vercel 官方文档明确：Root
  Directory 子目录构建不能访问目录外文件、不能用 `..`
  上移（2026-12-29 本 PR 首版试 `cd ../..` 实测快速失败
  已证伪）。apps/web/vercel.json 保留作子目录模式的
  历史配置，不得再作为生产项目根。
- REQ-2：新增静态闸门 `scripts/verify-vercel-production.mjs`，
  机核 REQ-1 与「前端强类型调用的 WASM 导出 ⊆ 导出契约」，
  带 --self-test 变异自证能红。
- REQ-3：闸门挂进 justfile `verify-contracts`（本地可跑）；
  CI 接线需改 .github/workflows/build.yml，集成无 workflow
  写权限时由本地手动补一行（见第 6 节清单）。
- REQ-4：分支保护把 web / rust / coverage / MSRV /
  Vercel 两个状态设为 required（设置页操作，见清单）。
- REQ-5：Vercel 只保留一个生产项目（保留对外公布的
  taiyin-guqin-alws），另一个断开 Git 或删除，止住配额双吃。
- REQ-6：`scripts/build-static.sh` 必须无条件确保 wasm32
  target：缺 rustup 时先补装 rustup 工具链（cargo 存在不等于
  rustup 存在，且 target 要装进实际编译用的 sysroot），然后
  `rustup target add wasm32-unknown-unknown`，再跑 wasm-pack。
  wasm-bindgen CLI 由 wasm-pack 自行下载匹配版，不单独装。
  闸门脚本机核构建脚本含该命令（判据 D），变异自证能红。
- REQ-7：测试里 spy WASM 导出时，强转必须写明被 spy 导出的
  函数签名（如 `{ detect_lianmei_candidates: (input: string)
  => string }`），不得用 `Record<string, unknown>` 强转后
  spyOn。禁止为过构建关生产类型检查或用 any 糊弄。
  闸门脚本机核测试文件无此形态（判据 E），变异自证能红。

## 5. 验收

- AC-1：`node scripts/verify-vercel-production.mjs --self-test`
  变异全红、实跑全绿。
- AC-2：根 vercel.json 的 buildCommand 含 build-static.sh，
  且生产项目 Root Directory 为仓库根（设置页核对）。
- AC-3：下一次 main 部署 Vercel 状态 success，线上版本
  追上 main（需 REQ-4/5 设置配合与配额恢复）。
- AC-4：故意让任一 required 检查变红时 PR 无法合并
  （设置页验收）。
- AC-5：REQ-6 合并后 Redeploy 最新 main，构建越过 wasm-pack
  编译步（不再报 target not found），最终状态 success、
  线上追上 main。
- AC-6：REQ-7 合并后 Redeploy，构建越过 next build 类型
  检查（不再报 lianmei 两处 TS2345），最终状态 success、
  线上追上 main。

## 6. 需要人在设置页做的事（不跑命令）

1. GitHub 仓库 Settings → Branches → main 保护规则：
   Require status checks，勾选 web、rust (ubuntu-latest)、
   coverage、MSRV (rust-version 1.88)、Vercel – taiyin-guqin-alws；
   关闭管理员绕过（Do not allow bypassing）。
   风险：当前 web/rust 既存红灯未清前，所有 PR 都会被拦——
   这正是闸门的意义；先合本修复并清红灯，再开。
2. Vercel 项目 taiyin-guqin-alws（保留的那个）：
   Settings → Build and Deployment → Root Directory
   改为 `./`（仓库根）并保存，然后 Redeploy 最新 main。
   这一步是生产恢复的关键：根目录构建走根 vercel.json
   现编 WASM。风险：首次构建要装 Rust 工具链，耗时数分钟；
   构建失败不影响当前线上旧版。
3. Vercel 项目 taiyin-guqin（非 alws）：Settings → Git →
   Disconnect，或直接删除项目。风险：
   taiyin-guqin.vercel.app 域名失效，若已对外公布需先确认。
4. 本地补 CI 接线一行（或让 Hermes 做）：build.yml 的 web job
   加 `node scripts/verify-vercel-production.mjs --self-test`
   与实跑行，并登记 verify-gate-coverage。

## 7. 非目标

- 不在本规格内重建并提交 .wasm 二进制（集成推不了二进制；
  且 REQ-1 后生产不再依赖提交态产物）。
- 不改 GitHub Pages 链路（pages.yml 已现编 WASM）。
