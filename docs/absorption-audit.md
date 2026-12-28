# docs 吸收审计清单

> 审计日期：2026-12-28 · 基线：`main@9e8cae1`（PR #62 合并后）
> 范围：`docs/` 下 90 份 Markdown，共 22,296 行（根目录 20、adr 4、architecture 1、sdd 4、superpowers 4、articles 57）。
> 方法：逐份读标题与结构，对照 `crates/taiyin-core/src/`、`apps/` 与 CI 闸门的实际存在性判定；关键结论（联袂、指法覆盖、定弦、小程序、形式化验证）在代码里逐项核过。
> 本文件是活文档：候选被吸收或新文档落盘时，同步更新对应行，不要另起一份审计。

## 状态口径

| 状态 | 含义 |
| --- | --- |
| ✅ 已吸收 | 文档的主张已落成代码 / 闸门 / 决策，文档转为依据存档 |
| 🟡 部分吸收 | 主干已落地，仍有明确未做项（在备注里点名） |
| 📖 活文档 | 持续更新的操作/承诺/台账类，不以「吸收完」为目标 |
| 🗄 存档 | 素材、草稿、过程记录，价值在追溯，不驱动待办 |
| ⏳ 未吸收 | 主张尚未落地，是候选池 |

## 未吸收候选总表（本次审计结论）

| # | 候选 | 出处 | 状态（2026-12-28） |
| --- | --- | --- | --- |
| 1 | 联袂导入自动识别 | competitive-analysis L123「导入自动识别待做」 | ✅ **本次落地**：`lianmei::detect_lianmei_candidates` + WASM 导出 `detect_lianmei_candidates`，10 条新单测。按 ADR-0004 只给候选（种类/下标/同度或八度/置信度/人话理由），确认后走既有 `link_lianmei` 成组。前端确认 UI 已接（见后续吸收） |
| 2 | 灵弦 37 指法逐项比对 | competitive-analysis L1302「未做逐项比对」 | ⏳ 未做。缺灵弦 37 指法的确切清单（一级信源未取），不能凭印象编表。太音侧覆盖数已统计（见下节），拿到清单即可逐项对 |
| 3 | 教程视频 | competitive-analysis L420「还没有任何教程视频」 | ⏳ 未做。内容生产项，非代码项；demo-script.md 已有 8 分钟演示脚本可作底稿 |
| 4 | 小程序拍照识别上真机 | entry-point-strategy / competitive-analysis 小程序章 | 🟡 `apps/miniprogram-wasm-probe/` 探针在仓（含 `REAL-DEVICE-CHECKLIST.md`），WASM-in-Worker 路径已探；**真机拍照识别未验**，需真机 + 微信开发者工具，非本机可闭环 |
| 5 | 移动端交互打磨 | borrowings 首屏实测（移动端键盘 1088→420px）等 | 🟡 2026-12-28 代码级系统走查已做（390×844/360×740、12 路由）：触控目标 <44px 的顶栏/页脚链接、summary、文本输入、range、返回链接与输入字号 <16px（iOS 聚焦缩放）、viewport 无 safe-area 已修，`verify-mobile-touch.mjs` 闸门防回归（351 个目标全 ≥44px）；**真机手感、刘海实际遮挡、软键盘弹出版面仍未验**，需真机 |
| 6 | 指法覆盖范围统计 | competitive-analysis L1302 | ✅ **本次统计**（见下节）；与灵弦的逐项比对仍待其清单 |

### 后续吸收（2026-12-28 追加）

- **旋律法 / 徽分前端展示 ✅ 已接**：`melody.rs`（PR #65）与 `huifen.rs`（PR #63）此前只有核心，
  现补 WASM 导出 `analyze_melody` / `analyze_huifen`（huifen 新增 JSON 入口，定弦走 pitch 层 id）、
  `taiyin-wasm.ts` 薄壳与类型、`@/lib/client` 门面、工作台「旋律法与徽分检查」面板
  （音区/腔音/警告 + 选中音或全谱特殊徽分结论，只警告不改谱、caveat 随展示）。
  接线时发现 melody 核心只认阿拉伯数字弦序、前端真实载荷是汉字，已修并加双端测试。
  导出契约更新至 82（顺带补登记此前漏掉的 `detect_lianmei_candidates`）。

- **谱面批注前端录入 ✅ 已接**：`annotation.rs`（PR #71）此前只有核心与 WASM 导出
  `format_annotations`，现补 `taiyin-wasm.ts` 薄壳与类型、`@/lib/client` 门面、
  工作台「谱面批注」面板（选中谱字/手填序号、四类批注、按曲名 localStorage、
  核心 Markdown 导出；校验走核心指名报错，前端不抄规则）。
  遗留：批注随谱上服务端 / 多份打谱并存待规格。
- **联袂候选前端确认 ✅ 已接**：`lianmei.rs` 候选识别（PR #64）此前只有核心与
  WASM 导出 `detect_lianmei_candidates`，现补 `lib/lianmei.ts` 薄壳
  `detectLianmeiCandidates` / `confirmLianmeiCandidate`（频率按当前定弦经核心
  音高层算、确认走既有 `link_lianmei` 且成员数取候选的）、`@/lib/client` 门面、
  工作台「联袂候选」面板（种类/音位/同度或八度/置信度/理由逐条展示，确认后
  才分组进撤销栈，拒绝只藏候选不改谱且可恢复；引擎未就绪或旧产物缺导出时
  明说算不了）。导入的谱落到工作台即自动扫描，不再是导入路径未调用。
- **打谱日志 ✅ 最小可用**：声韵文档登记项落地——工作台「打谱日志」面板
  （四要素：改了什么/为什么必填、结果/下次规范可后补）+ `lib/dapu-log.ts`
  纯逻辑（校验指名、损坏存储回空表、Markdown 日期倒序导出、空字段明说未记），
  跨曲目 localStorage。遗留：随谱上服务端 / 与学生共享待规格。
- **五线谱入口规格 ✅ 追认 + 缺口登记**：PR #79 竞品档案称「无五线谱入口」，
  核查为误记——MusicXML 入口已可用（`musicxml.rs` 28 单测、W4 四条准入、
  31 份夹具，见 notation-import）。新规格 `docs/sdd/staff-notation-entry/spec.md`
  把既有入口钉成 REQ-001～007/009 与 AC 追溯矩阵，真缺口（减字 → 五线
  对照/回写，22.4）登记为草稿 REQ-008 待确认形态；competitive-analysis
  23.2–23.4 已同步纠正。遗留：`.mxl` 压缩导入未支持（核心只收 XML 文本）、
  多声部整份拒绝，均为规格内待确认项。

### 本次遗留（诚实清单）

- **WASM 产物需本地重建**：本次改了 `taiyin-core` 源码，`apps/web/wasm` 等提交产物与新源码指纹不一致，CI 的 WASM 新鲜度闸门会红，直到本地跑 `just build-wasm` 并提交产物（GitHub 集成推不了二进制 `.wasm`，这是已知遗留，见 error-ledger 同类条目）。新增导出还需 `node scripts/verify-wasm-exports.mjs --update` 更新 `wasm-exports.json` 契约。
- **clippy 预存红**：`aligned_rows.rs:414/472` 两处 clippy 错误在 main 上已存在（PR #62 引入，本机 clippy 1.101 检出），非本次引入，未顺手改以免混 PR。

## 指法覆盖统计（太音侧，2026-12-28 实测）

| 维度 | 覆盖 | 出处 |
| --- | --- | --- |
| 左手指法组 | 5 组（大/名·夕/中/食·亻/跪） | `jianzi_dictionary::LEFT_GROUPS` |
| 右手指法组 | 21 组（单指 8：勾挑抹托打剔摘劈·擘；复合 13：抹挑/勾剔/抹勾/打摘/半扶/长锁/短锁/背锁/圆锁/半涓/反涓/叠涓/连涓） | `jianzi_dictionary::ACTION_GROUPS` |
| 右手指法可解析名（含偏旁省写） | 34 个 | `jianzi_text::RIGHT_ACTION_NAMES` |
| 装饰记号（绰注吟猱系） | 21 个 | `jianzi_text::SLIDE_MARKS` |
| 谱面结构记号 | 5 个（少息/大息/再作/从头再作/入拍） | `jianzi_text::STRUCTURE_MARKS` |
| 联袂指法 | 4 种（同声/应合/放合/分开），手动成组 + 本次导入候选识别 | `lianmei.rs` |
| 减字字典条目（字全表） | 59 条（原 50 + 9 成块复合） | `jianzi_dictionary::build_catalog` |
| 定弦（音高层） | 6 种（正调/蕤宾/慢角/清商/太簇/凄凉）；编排层 3 种 | `pitch::PitchTuning` / `jianpu::Tuning` |
| 音色 | 散/按/泛 三类全覆盖，音高 ±2 八度反推 | `pitch.rs` |

与竞品的已知差距（competitive-analysis 自述，未复核对方现状）：灵弦定弦 11 种 vs 太音音高层 6 种；灵弦「37 种指法」的计数口径未知（是否含复合/装饰/联袂），**在拿到其清单前不做数字对比**，避免口径错位得出假结论。

## 逐份清单

### 根目录（20 份）

| 文档 | 行数 | 状态 | 备注 |
| --- | --- | --- | --- |
| overview.md | 371 | 📖 活文档 | 总纲，与 positioning 互为表里 |
| positioning.md | 88 | ✅ 已吸收 | 「打谱工作台」定位已成产品决策（2026-12-27 定版） |
| pitch.md | 474 | 📖 活文档 | 对外话术，随口径更新 |
| competitive-analysis.md | 1892 | 🟡 部分吸收 | 二十二章；未吸收项见总表 #1–#6、五线谱对照/版本对比/协作/教材（明确不追或待定） |
| culture-sourcing.md | 987 | ✅ 已吸收 | 采信准则已成写作与口径纪律（含禁令条款被 ADR-0004 引用） |
| architecture/borrowings.md | 674 | 🟡 部分吸收 | 落地顺序 0–4 已完成；#5「识别改为部件+布局」未做；状态拆分剩余 `useScoreDocument`/`useScoreTransport`/`useCommunity`（后者明确暂缓） |
| rust-migration-phase0.md | 1152 | 🟡 部分吸收 | 迁移主干完成；`qin-fingering.ts` 等个别 TS 纯逻辑候选仍在前端（borrowings L147） |
| notation-import.md | 209 | 🟡 部分吸收 | 转谱三路（五线/简谱/图片）已落地；联袂不进中间层（L184），导入识别本次补核心层 |
| entry-point-strategy.md | 281 | 🟡 部分吸收 | Web 入口已落地；小程序探针在仓未上真机（总表 #4）；PWA/APP/AI/Web3 为远期形态 |
| formal-verification-roadmap.md | 48 | 🟡 部分吸收 | `verification/lean/` 已有 Rhythm/Jianzi/Pitch/Fingering/Board/Midi/Wav 七文件；路线图后续项按其推进 |
| commitments.md | 48 | 📖 活文档 | 公开承诺↔闸门↔反例，持续对账 |
| error-ledger.md | 2314 | 📖 活文档 | 踩坑台账，动手前必读 |
| ime-http-contract.md | 35 | ⏳ 未吸收 | 标题自述「本期只定契约，不落地路由」；HTTP 出口未落地 |
| demo-script.md | 150 | 🗄 存档 | 8 分钟演示脚本；教程视频（总表 #3）的现成底稿 |
| teacher-trial-kit.md | 166 | 📖 活文档 | 老师试用包，随功能更新 |
| team-healthcheck.md | 258 | 📖 活文档 | 团队体检清单 |
| super-agent-landing-plan.md | 156 | 🟡 部分吸收 | Agent 落地方案；与本机实际 Agent 环境的对齐情况需另行复核 |
| super-agent-p0-step1-cron-analysis.md | 108 | 🗄 存档 | P0 第一步分析，阶段性产物 |
| udywang-comparison.md | 54 | 🗄 存档 | 对标存档，结论已并入 competitive-analysis |
| 免费部署.md | 108 | ✅ 已吸收 | 静态前端免费托管已上线（drafts/04 同题） |
| deploy-backend-runbook.md | 542 | 📖 活文档 | 社区后端上线手册，后端未正式上线前为待命文档 |

### adr（4 份）

| 文档 | 状态 | 备注 |
| --- | --- | --- |
| 0001-wasm-json-bridge | ✅ 已吸收 | JSON 字符串桥接为现行架构（CLAUDE.md 机核） |
| 0002-ts-rs-frontend-type-generation | ✅ 已吸收 | 前端类型由 Rust wire 类型生成 |
| 0003-cargo-audit-vulnerability-policy | ✅ 已吸收 | 依赖审计策略已入 CI |
| 0004-automation-leaves-the-judgement-to-the-player | ✅ 已吸收 | 本次联袂识别「只给候选」即按此 ADR 设计 |

### sdd（4 份）

| 文档 | 状态 | 备注 |
| --- | --- | --- |
| sdd/README.md | ✅ 已吸收 | SDD 工作流已落地（PR #61） |
| sdd/templates/spec.md / design.md / tasks.md | ✅ 已吸收 | 模板随工作流一并落地，后续新需求按此走 |
| sdd/staff-notation-entry/spec.md | 🟡 部分吸收 | 入口追认完成；REQ-008 对照/回写草稿待确认形态后补 design/tasks |

### superpowers（4 份）

| 文档 | 状态 | 备注 |
| --- | --- | --- |
| plans/2026-06-28-undo-redo + specs/2026-06-28-undo-redo-design | ✅ 已吸收 | 撤销/重做 + 快捷键已实现，计划转为过程存档 |
| plans/2026-07-03-jianpu-to-jianzi + specs/2026-07-03-jianpu-to-jianzi-design | ✅ 已吸收 | 简谱转减字已远超初版（整段推理+Viterbi 编排），计划转为过程存档 |

### articles（57 份）

素材库的性质是「已发生工作的记录」，吸收状态以「记录的工作是否落地」判定；绝大多数为 ✅/🗄，不驱动待办。草稿与内部稿单列。

| 文档 | 状态 | 备注 |
| --- | --- | --- |
| articles/README.md | 📖 活文档 | 素材库索引与规矩 |
| articles/_template-material.md | ✅ 已吸收 | 素材模板在用 |
| articles/timeline.md | 📖 活文档 | 自动生成的时间线 |
| articles/drafts/01-五个月-130次提交… | 🗄 存档 | 已有新口径版群发（material/2026-11-10），本稿为旧版 |
| articles/drafts/03-太音到底是什么… | 🗄 存档 | 定位结论已吸收进 positioning.md，稿件本身待发/存档 |
| articles/drafts/04-太音上线了… | 🗄 存档 | 上线事实已发生，稿件待发/存档 |
| articles/internal/02-识别准确率0到100实操全记录 | 🗄 存档 | 内部全记录，结论已进 error-ledger/competitive 口径 |
| material/2026-10-29-接上视觉模型与首份基线 | 🗄 存档 | 识别基线已建立，后被模板匹配路线取代 |
| material/2026-10-29-覆盖率体检与假闸门 | ✅ 已吸收 | 假闸门已修，覆盖率口径入 VERIFICATION |
| material/2026-10-30-GSUB反查自动真值42条… | ✅ 已吸收 | 「通用视觉模型读不了减字谱」定论已成口径 |
| material/2026-10-30-别名顺序吃掉覆盖率分母 | ✅ 已吸收 | 已修复 |
| material/2026-10-30-前端覆盖率从71%补到92% | ✅ 已吸收 | 覆盖率已补并设闸 |
| material/2026-10-30-整页切分三起三落 | ✅ 已吸收 | 851/851 格双端一致已落地 |
| material/2026-10-30-模板匹配把识别从0%救到100% | ✅ 已吸收 | 模板匹配识别已接后端端点 |
| material/2026-11-07-命名记从AI传习到打谱工具 | ✅ 已吸收 | 命名与定位已定版 |
| material/2026-11-07-竞品情报四连与口径四改 | ✅ 已吸收 | 口径已并入 competitive-analysis |
| material/2026-11-08-CI连红四轮…试听按钮 | ✅ 已吸收 | 已修复，教训入 error-ledger |
| material/2026-11-08-发布前终审抓到两处超口径与重推 | 🗄 存档 | 发布流程记录 |
| material/2026-11-08-发布前自检闸门…一条命令 | ✅ 已吸收 | 自检闸门已落地 |
| material/2026-11-08-真谱验证不是跑一遍而是先算天花板 | ✅ 已吸收 | 验证方法论已成纪律 |
| material/2026-11-08-首访走查先听一首只给看不给听 | ✅ 已吸收 | 首访路径已修（borrowings 首屏重写） |
| material/2026-11-09-已群发三篇与草稿箱错位 | 🗄 存档 | 发布对账记录 |
| material/2026-11-09-推送产物体检-7篇草稿内容落后 | 🗄 存档 | 推送链路体检记录 |
| material/2026-11-09-真谱适用性判定-识别结构性失效 | 🟡 部分吸收 | 判定已成口径；根因解法「部件+布局识别」未做（borrowings 落地顺序 #5） |
| material/2026-11-09-群发前口径复核… | 🗄 存档 | 口径复核记录 |
| material/2026-11-09-草稿箱盘清与物料层闸门 | ✅ 已吸收 | 物料层闸门已扩至全部待发稿 |
| material/2026-11-10-五个月新口径版已群发 | 🗄 存档 | 发布记录 |
| material/2026-11-10-外部参考-喻绍泽古琴演奏简论 | 🗄 存档 | 外部参考存档 |
| material/2026-11-28-属性测试挖出三个错规格 | ✅ 已吸收 | 属性测试已成常规手段（props.rs 等） |
| material/2026-12-20-核心输入法M1落成 | ✅ 已吸收 | 输入法 L2 已落成 |
| material/2026-12-20-核心输入法基线 | ✅ 已吸收 | 可复跑基线已建立 |
| material/2026-12-21-转谱产品化 | ✅ 已吸收 | 后续收尾见 12-26 同题 |
| material/2026-12-24-真实金标准与编排归因 | ✅ 已吸收 | 金标准与归因已落地 |
| material/2026-12-25-候选栏CandidateBar | ✅ 已吸收 | T-M2-05 已落成 |
| material/2026-12-25-受控减字输入框NoteInput | ✅ 已吸收 | T-M2-03 已落成 |
| material/2026-12-25-归因汇总合计对账 | ✅ 已吸收 | 任务 9.1 已落地 |
| material/2026-12-25-核心输入法门面薄壳 | ✅ 已吸收 | T-M2-01 已落成 |
| material/2026-12-25-点选面板SlotPanel | ✅ 已吸收 | T-M2-04 已落成 |
| material/2026-12-25-简谱抗糊排版参数 | ✅ 已吸收 | 排版参数已落地 |
| material/2026-12-25-结构化中间层与往返闸门 | ✅ 已吸收 | 中间层导出+往返闸门已落地 |
| material/2026-12-25-输入法会话钩子 | ✅ 已吸收 | T-M2-02 已落成 |
| material/2026-12-26-MSRV单一来源与闸门 | ✅ 已吸收 | MSRV 单一来源已设闸 |
| material/2026-12-26-分层收口与工作台拆分 | ✅ 已吸收 | T-M4 系列已落地，分层闸门机核 |
| material/2026-12-26-成本与手机验收 | 🟡 部分吸收 | 手机验收做过一轮；代码级系统走查 2026-12-28 已做，真机手感未验（总表 #5） |
| material/2026-12-26-清理旧键盘与统一路径 | ✅ 已吸收 | T-M2-07 已落地 |
| material/2026-12-26-渲染单一来源JianziBlock | ✅ 已吸收 | T-M3 系列已落地，render_plan 单一来源 |
| material/2026-12-26-组件测试迁移与新增 | ✅ 已吸收 | T-M2-08 已落地 |
| material/2026-12-26-转谱产品化收尾 | ✅ 已吸收 | 页签「可用」单一来源已落地 |
| material/2026-12-26-输入法键盘容器ImeKeyboard | ✅ 已吸收 | T-M2-06 已落成 |
| material/2026-12-27-MusicXML压缩记谱不静默忽略 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-MusicXML拍号导航与八度移位不静默忽略 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-MusicXML时值不静默回落四分 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-MusicXML移调谱号八度移位不静默忽略 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-MusicXML音名八度越界不静默截断 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-MusicXML音高调号不静默回落 | ✅ 已吸收 | 已落地并有测试 |
| material/2026-12-27-简谱时值记号与双谱分层 | ✅ 已吸收 | 减时线修正+双谱分层已落地 |
| material/2026-12-27-结构化读回拒绝未声明字段 | ✅ 已吸收 | serde 边界已落地 |

## 跟弹动态谱（2026-12-28）

竞品跟弹动态谱（琴面上方当前弦/徽位/指法，下方简谱与减字谱高亮跟节拍）
售价 ¥899，太音免费做。台账核查：既有跟弹是判定（`play_along.rs` 听准不准），
播放高亮只到谱面列、琴面只跟选中谱字、四行对齐无高亮——动态谱缺口未实现，
不重复。落地：核心 `follow_score.rs` 派生 cue 表（弦/徽/指法/简谱提示、
速度倍率校验、同声同时亮、休止/缺部件明说）+ WASM 导出 `build_follow_score`；
前端薄壳与工作台面板（琴面 + 当前提示行 + 简谱减字同步条 + 速度滑杆），
琴面高亮播放优先于选中，四行对齐播放列同步高亮。遗留：提交态 .wasm
指纹过期需本地 `just build-wasm` 后新导出才在生产生效（面板缺导出时诚实降级）。

## 汇总计数

- ✅ 已吸收：约 62 份（含 articles 中已落地工作的记录）
- 🟡 部分吸收：9 份（competitive-analysis、borrowings、rust-migration-phase0、notation-import、entry-point-strategy、formal-verification-roadmap、super-agent-landing-plan 及 2 份 material）
- 📖 活文档：9 份
- 🗄 存档：约 15 份
- ⏳ 未吸收：1 份整份（ime-http-contract，刻意只定契约）；其余未吸收项均为大文档内的单条候选，见总表

> 计数为约数：articles 素材的「已吸收/存档」边界是记录性质判定，不值得为精确计数逐篇复核正文；根目录与 adr/sdd/superpowers 的判定逐份核过。
