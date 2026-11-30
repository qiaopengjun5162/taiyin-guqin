# 太音 (Taiyin) · AGENTS.md

> **本文件不是独立文档，只是转发。** 唯一真相是 [`CLAUDE.md`](./CLAUDE.md)。

## 为什么这里只有一行

多个 AI 工具约定俗成只读自己那个名字的文件（Claude 读 `CLAUDE.md`，Codex / Cursor
等其他 Agent 读 `AGENTS.md`）。常见做法是两边各放一份完整内容——**那一定会漂移**：
改了 A 忘了 B，于是两个工具拿到不同的项目规矩，Agent 的行事方式开始分裂，
而且没有任何信号告诉你「它现在读到的是旧的」。

另一种做法是用 `cmp CLAUDE.md AGENTS.md` 在 CI 里强制两份字节相同（这是
tyrchen 的 `rust-lib-template` 的做法，见其 Makefile 的 `check-agent-sync`）。
它确实能防漂移，但代价是**每次改文档都要同步复制一遍**，而且 diff 里永远有
两份相同的改动。

本项目选第三种：**一份真相 + 一行转发**。运维成本低，且不可能漂移。

## 其他 Agent 该怎么做

读 `CLAUDE.md`。它包含：

- 项目是什么、用什么技术栈、目录怎么分
- 常用 `just` 命令
- **可核验策略**：WASM 桥接、减字渲染、撤销重做、简谱转减字……
  每条都写明「验证方法」，可以直接照做
- 提交前该跑哪些闸门、覆盖率按什么口径算、哪些本机 BUG 要绕开

另外两份配套文档：

| 文档 | 什么时候看 |
|---|---|
| [`VERIFICATION.md`](./VERIFICATION.md) | 提交前：验证机制清单、快速确认协议、**过程**反模式 |
| [`docs/error-ledger.md`](./docs/error-ledger.md) | 动手前：**领域**踩坑台账（会复发的坑 + 已落地的防复发手段） |
