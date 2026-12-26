#!/usr/bin/env node
/**
 * 分层依赖闸门（spec FR-7 / design §3.3 / T-M4-02）。
 *
 * 读 `scripts/layers.json` 的归属表与白名单，扫描 `apps/web/src`、
 * `crates/taiyin-core/src` 与 `crates/taiyin-server/src`，套用 R-1 ~ R-9：
 *
 *   R-1  web.input/workbench/extension/ui 不得直接 import 绑定层（taiyin-wasm / api）
 *   R-2  web.ui 与 web.domain-shim 不得 import features/** 与 app/**
 *   R-3  web.input 不得 import web.workbench 与 web.extension
 *   R-4  web.extension 不得被 web.input/web.workbench 依赖
 *   R-5  web.domain-shim 不得含状态 React 代码或网络调用
 *   R-6  core.ime 不得依赖 wasm_bindgen、环境变量或 IO
 *   R-7  core.domain 不得依赖 core.ime
 *   R-8  generated/** 不得手改；TS 不得出现显式 any
 *   R-9  冻结路径不得新增（与 verify-frozen-features.mjs 同一份冻结清单）
 *
 * 输出每条违规为 `文件:行号 — 规则编号 — 描述`；退出码 0 = 通过，1 = 有违规，
 * 2 = 环境问题（缺少配置）。
 *
 * 白名单条目必须写清 file / rule / expires（到期阶段）/ why；`allowlistLimit`
 * 只降不升，当前清零（0），任何新增条目都会让闸门红。
 *
 *   node scripts/verify-layers.mjs
 *   node scripts/verify-layers.mjs --self-test
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LAYERS_FILE = "scripts/layers.json";
const FROZEN_FILE = "scripts/frozen-features.json";
const SCAN_ROOTS = [
  "apps/web/src",
  "crates/taiyin-core/src",
  "crates/taiyin-server/src",
];

const REQUIRED_LAYERS = [
  "core.ime",
  "core.domain",
  "core.wasm",
  "web.route",
  "web.input",
  "web.workbench",
  "web.extension",
  "web.ui",
  "web.facade",
  "web.domain-shim",
  "web.generated",
  "web.i18n",
  "server",
  "scripts",
];

const BINDING_TARGETS = new Set([
  "apps/web/src/lib/taiyin-wasm.ts",
  "apps/web/src/lib/api.ts",
]);

function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i += 1;
        if (glob[i + 1] === "/") i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${out}$`);
}

function compileLayers(config) {
  return (config.layers ?? []).map((layer) => ({
    ...layer,
    regexps: (layer.globs ?? []).map(globToRegExp),
  }));
}

function layerOf(compiled, path) {
  for (const layer of compiled) {
    if (layer.regexps.some((re) => re.test(path))) return layer.id;
  }
  return null;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

/** 保留字符长度与换行：注释/字符串可被遮住，行号不漂。 */
function maskSrc(src, { stripLineComments = true, stripBlockComments = true, maskStrings = false } = {}) {
  const out = src.split("");
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (stripLineComments && c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") {
        out[i] = " ";
        i += 1;
      }
      continue;
    }
    if (stripBlockComments && c === "/" && n === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i += 1;
      }
      if (i < src.length) {
        out[i] = " ";
        if (src[i + 1] === "/") out[i + 1] = " ";
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      if (maskStrings) out[i] = " ";
      i += 1;
      while (i < src.length) {
        if (src[i] === "\\") {
          if (maskStrings) {
            out[i] = " ";
            if (src[i + 1] && src[i + 1] !== "\n") out[i + 1] = " ";
          }
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          if (maskStrings) out[i] = " ";
          i += 1;
          break;
        }
        if (maskStrings && src[i] !== "\n") out[i] = " ";
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return out.join("");
}

function isTs(path) {
  return /\.(ts|tsx)$/.test(path);
}

function isRust(path) {
  return path.endsWith(".rs");
}

function maskRust(src) {
  return maskSrc(src, { stripLineComments: true, stripBlockComments: true, maskStrings: true });
}

/** 去掉文件末尾的 `#[cfg(test)]` 测试段（只用于规则扫描，不改变真实文件）。 */
function maskRustTests(src) {
  const at = src.indexOf("#[cfg(test)]");
  if (at < 0) return src;
  return src.slice(0, at) + src.slice(at).replace(/[^\n]/g, " ");
}

function extractTsImports(path, src) {
  const code = maskSrc(src, { stripLineComments: true, stripBlockComments: true, maskStrings: false });
  const imports = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[A-Za-z0-9_$*{},\s]+?)\s+from\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  const seen = new Set();
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      const spec = m[1];
      const line = lineOf(code, m.index ?? 0);
      const key = `${line}:${spec}`;
      if (seen.has(key)) continue;
      seen.add(key);
      imports.push({ file: path, line, spec });
    }
  }
  return imports;
}

function resolveImport(spec, importer, files) {
  let base;
  if (spec.startsWith("@/")) {
    base = `apps/web/src/${spec.slice(2)}`;
  } else if (spec.startsWith(".")) {
    base = posix.normalize(posix.join(posix.dirname(importer), spec));
  } else {
    return null;
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];
  return candidates.find((c) => c in files) ?? base;
}

function isUnder(path, dir) {
  return path === dir || path.startsWith(`${dir}/`);
}

function countPages(files) {
  return Object.keys(files).filter(
    (p) => isUnder(p, "apps/web/src/app") && p.endsWith("/page.tsx"),
  ).length;
}

function countRoutes(files) {
  const src = files["crates/taiyin-server/src/routes.rs"];
  if (!src) return 0;
  const at = src.indexOf("#[cfg(test)]");
  const prod = at >= 0 ? src.slice(0, at) : src;
  return (prod.match(/\.route\s*\(/g) ?? []).length;
}

function countSiteNavTopEntries(files) {
  const src = files["apps/web/src/components/site-nav.tsx"];
  if (!src) return 0;
  const start = src.indexOf("const NAV_GROUPS");
  const end = src.indexOf("const DIRECT_LINK");
  const block = start >= 0 && end > start ? src.slice(start, end) : src;
  const groups = (block.match(/label:\s*"nav\.(?!item)/g) ?? []).length;
  const direct = /const DIRECT_LINK\s*=/.test(src) ? 1 : 0;
  return groups + direct;
}

function isTestPath(path) {
  return path.includes("/__tests__/") || /\.test\.(ts|tsx)$/.test(path) || /(^|\/)tests\.rs$/.test(path);
}

/**
 * 纯函数求值：传入文件表与配置，返回违规与白名单统计。
 * 自测与真实运行走同一条路径，防止「自测绿、实跑红」。
 */
export function check({ files, layersConfig, frozenConfig }) {
  const compiled = compileLayers(layersConfig);
  const violations = [];
  const add = (file, line, rule, desc) => {
    violations.push({ file, line, rule, desc });
  };

  // 配置本身的完整性（R-0）。
  const layerIds = new Set((layersConfig.layers ?? []).map((l) => l.id));
  for (const id of REQUIRED_LAYERS) {
    if (!layerIds.has(id)) add(LAYERS_FILE, 1, "R-0", `缺少必需归属层：${id}`);
  }
  const allowlist = layersConfig.allowlist ?? [];
  const limit = layersConfig.allowlistLimit;
  if (typeof limit !== "number") {
    add(LAYERS_FILE, 1, "R-0", "缺少 allowlistLimit（白名单硬上限）");
  } else if (allowlist.length > limit) {
    add(LAYERS_FILE, 1, "R-0", `白名单数量只降不升：${allowlist.length} > 上限 ${limit}`);
  }
  for (const entry of allowlist) {
    for (const key of ["file", "rule", "expires", "why"]) {
      if (!entry[key]) add(LAYERS_FILE, 1, "R-0", `白名单条目缺少 ${key}`);
    }
  }

  // 归属覆盖 + 收集 import。
  const allImports = [];
  for (const path of Object.keys(files).sort()) {
    const layer = layerOf(compiled, path);
    if (!layer) {
      add(path, 1, "R-0", "文件未归属任何层");
      continue;
    }
    if (!isTs(path)) continue;
    const src = files[path];
    for (const imp of extractTsImports(path, src)) {
      const targetPath = resolveImport(imp.spec, path, files);
      const targetLayer = targetPath ? layerOf(compiled, targetPath) : null;
      allImports.push({ ...imp, layer, targetPath, targetLayer });
    }
  }

  // R-1：UI/入口层不得直连绑定层（按解析后的真实路径，防相对路径绕过）。
  for (const imp of allImports) {
    if (!["web.input", "web.workbench", "web.extension", "web.ui"].includes(imp.layer)) continue;
    const hitsBinding =
      imp.spec === "@/lib/taiyin-wasm" ||
      imp.spec === "@/lib/api" ||
      (imp.targetPath && BINDING_TARGETS.has(imp.targetPath));
    if (hitsBinding) {
      add(imp.file, imp.line, "R-1", `${imp.layer} 不得直接 import 绑定层（${imp.spec}），应经 @/lib/client`);
    }
  }

  // R-2：UI 与领域薄壳不得 import features/** 与 app/**。
  for (const imp of allImports) {
    if (!["web.ui", "web.domain-shim"].includes(imp.layer)) continue;
    const target = imp.targetPath ?? "";
    if (
      isUnder(target, "apps/web/src/features") ||
      isUnder(target, "apps/web/src/app") ||
      ["web.input", "web.workbench", "web.extension", "web.route"].includes(imp.targetLayer)
    ) {
      add(imp.file, imp.line, "R-2", `${imp.layer} 不得 import features/app（${imp.spec}）`);
    }
  }

  // R-3：输入层不得反向依赖工作台与扩展层。
  for (const imp of allImports) {
    if (imp.layer !== "web.input") continue;
    if (imp.targetLayer === "web.workbench" || imp.targetLayer === "web.extension") {
      add(imp.file, imp.line, "R-3", `web.input 不得 import ${imp.targetLayer}（${imp.spec}）`);
    }
  }

  // R-4：扩展层不得被输入/工作台依赖（可被 web.route 装配）。
  for (const imp of allImports) {
    if (!["web.input", "web.workbench"].includes(imp.layer)) continue;
    if (imp.targetLayer === "web.extension") {
      add(imp.file, imp.line, "R-4", `${imp.layer} 不得依赖 web.extension（${imp.spec}）`);
    }
  }

  // R-5：领域薄壳不得含状态 React 代码或网络调用。
  const forbiddenShim = [
    [/\buseState\b/, "useState"],
    [/\buseEffect\b/, "useEffect"],
    [/\buseLayoutEffect\b/, "useLayoutEffect"],
    [/\bfetch\s*\(/, "fetch("],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\baxios\b/, "axios"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\bEventSource\b/, "EventSource"],
    [/\bnavigator\.sendBeacon\b/, "navigator.sendBeacon"],
  ];
  for (const [path, src] of Object.entries(files)) {
    if (layerOf(compiled, path) !== "web.domain-shim") continue;
    const masked = maskSrc(src, { stripLineComments: true, stripBlockComments: true, maskStrings: true });
    masked.split("\n").forEach((lineText, idx) => {
      for (const [re, label] of forbiddenShim) {
        if (re.test(lineText)) {
          add(path, idx + 1, "R-5", `领域薄壳不得含状态/网络调用：${label}`);
          break;
        }
      }
    });
  }

  // R-6：core.ime 纯逻辑（跳过测试文件/测试模块）。
  for (const [path, src] of Object.entries(files)) {
    if (layerOf(compiled, path) !== "core.ime" || !isRust(path) || isTestPath(path)) continue;
    const code = maskRust(maskRustTests(src));
    const forbidden = /\bwasm_bindgen\b|\bweb_sys\b|\bjs_sys\b|\bstd::env\b|\benv::var\b|\bstd::fs\b|\bstd::net\b|\bstd::process\b|\bstd::io\b|\bFile::\b|\bOpenOptions\b|\bprintln!\b|\beprintln!\b/;
    code.split("\n").forEach((lineText, idx) => {
      const m = lineText.match(forbidden);
      if (m) add(path, idx + 1, "R-6", `core.ime 不得依赖 ${m[0]}（纯逻辑，不读环境/不做 IO）`);
    });
  }

  // R-7：core.domain 不得反向依赖 core.ime。
  for (const [path, src] of Object.entries(files)) {
    if (layerOf(compiled, path) !== "core.domain" || !isRust(path)) continue;
    const code = maskRust(maskRustTests(src));
    const forbidden = /\b(?:crate|super|self|taiyin_core)::ime\b/;
    code.split("\n").forEach((lineText, idx) => {
      const m = lineText.match(forbidden);
      if (m) add(path, idx + 1, "R-7", `core.domain 不得依赖 ${m[0]}（依赖方向只能是 L2 → L3）`);
    });
  }

  // R-8：TS 不得显式 any；generated 必须带 ts-rs 头（防手改）。
  const anyPatterns = [
    /\b(?:as|satisfies)\s+any\b/,
    /:\s*any\b/,
    /<\s*any\s*>/,
    /\[\s*any\s*\]/,
    /,\s*any\s*>/,
    /\|\s*any\b/,
    /\bany\s*\|/,
    /&\s*any\b/,
  ];
  for (const [path, src] of Object.entries(files)) {
    const layer = layerOf(compiled, path);
    if (layer === "web.generated") {
      const first = src.split("\n", 1)[0] ?? "";
      if (!first.startsWith("// This file was generated by [ts-rs]")) {
        add(path, 1, "R-8", "generated/** 只能由 ts-rs 生成，不得手改（缺少生成头）");
      }
    }
    if (!isTs(path) || path.includes("/__tests__/") || /\.test\.(ts|tsx)$/.test(path)) continue;
    const masked = maskSrc(src, { stripLineComments: true, stripBlockComments: true, maskStrings: true });
    masked.split("\n").forEach((lineText, idx) => {
      if (anyPatterns.some((re) => re.test(lineText))) {
        add(path, idx + 1, "R-8", "不得在 TS 里出现显式 any");
      }
    });
  }

  // R-9：冻结路径不得新增（同一份 frozen-features.json，与 verify-frozen 双向兜底）。
  if (frozenConfig) {
    const pages = countPages(files);
    const routes = countRoutes(files);
    const navTop = countSiteNavTopEntries(files);
    if (pages > frozenConfig.baseline.pages) {
      add("apps/web/src/app", 1, "R-9", `page 数量新增：${pages} > 基线 ${frozenConfig.baseline.pages}`);
    }
    if (routes > frozenConfig.baseline.routes) {
      add("crates/taiyin-server/src/routes.rs", 1, "R-9", `生产路由新增：${routes} > 基线 ${frozenConfig.baseline.routes}`);
    }
    if (navTop > frozenConfig.baseline.siteNavTopEntries) {
      add("apps/web/src/components/site-nav.tsx", 1, "R-9", `顶栏首层入口新增：${navTop} > 基线 ${frozenConfig.baseline.siteNavTopEntries}`);
    }
    for (const feature of frozenConfig.features ?? []) {
      for (const p of feature.paths ?? []) {
        if (!(p in files)) add(p, 1, "R-9", `冻结清单路径不存在（清单腐烂）：${feature.name}`);
      }
    }
    for (const dir of frozenConfig.frozenDirs ?? []) {
      const expected = new Set(dir.files ?? []);
      for (const path of Object.keys(files)) {
        if (!isUnder(path, dir.path) || isTestPath(path)) continue;
        const rel = path.slice(dir.path.length + 1);
        if (!expected.has(rel)) add(path, 1, "R-9", `冻结目录新增源文件：${dir.path}/${rel}`);
      }
    }
    for (const imp of allImports) {
      if (imp.layer !== "web.extension") continue;
      const target = imp.targetPath ?? "";
      if (
        isUnder(target, "apps/web/src/features") ||
        isUnder(target, "apps/web/src/app") ||
        imp.spec.startsWith("@/features/") ||
        imp.spec.startsWith("@/app/")
      ) {
        add(imp.file, imp.line, "R-9", `扩展层非法依赖（${imp.spec}）：只能装配 components/facade/common`);
      }
    }
  }

  // 白名单过滤：命中 file + rule 的条目不报；未命中的条目提示清理。
  const allowed = new Set(allowlist.map((e) => `${e.file}::${e.rule}`));
  const matchedAllow = new Set();
  const remaining = [];
  for (const v of violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule))) {
    const key = `${v.file}::${v.rule}`;
    if (allowed.has(key)) {
      matchedAllow.add(key);
      continue;
    }
    remaining.push(v);
  }
  for (const entry of allowlist) {
    if (!matchedAllow.has(`${entry.file}::${entry.rule}`)) {
      remaining.push({
        file: entry.file,
        line: 1,
        rule: entry.rule,
        desc: `白名单条目未命中任何违规，应删除（到期阶段 ${entry.expires}）`,
      });
    }
  }

  return {
    violations: remaining,
    scanned: Object.keys(files).length,
    allowlistCount: allowlist.length,
    allowlistLimit: typeof limit === "number" ? limit : allowlist.length,
  };
}

export function formatViolation(v) {
  return `${v.file}:${v.line} — ${v.rule} — ${v.desc}`;
}

function collectFiles(root) {
  const files = {};
  const walk = (rel) => {
    const abs = resolve(root, rel);
    if (!existsSync(abs)) return;
    const st = statSync(abs);
    if (st.isDirectory()) {
      for (const name of readdirSync(abs)) walk(`${rel}/${name}`);
    } else if (isTs(rel) || isRust(rel)) {
      files[rel.split("\\").join("/")] = readFileSync(abs, "utf8");
    }
  };
  for (const rel of SCAN_ROOTS) walk(rel);
  return files;
}

function loadJson(root, rel) {
  return JSON.parse(readFileSync(resolve(root, rel), "utf8"));
}

function report(result) {
  if (result.violations.length === 0) {
    console.log(
      `✓ 分层闸门通过：扫描 ${result.scanned} 个文件，违规 0 条；剩余白名单 ${result.allowlistCount}/${result.allowlistLimit}`,
    );
    return 0;
  }
  console.error(`✗ 分层闸门 FAIL：违规 ${result.violations.length} 条；剩余白名单 ${result.allowlistCount}/${result.allowlistLimit}`);
  for (const v of result.violations) console.error(formatViolation(v));
  return 1;
}

function baseSyntheticFiles() {
  return {
    "apps/web/src/app/page.tsx":
      'import { ScoreWorkbench } from "@/features/workbench/score-workbench";\nexport default function Page() { return <ScoreWorkbench />; }\n',
    "apps/web/src/features/workbench/score-workbench.tsx":
      'import { useImeSession } from "@/features/input/use-ime-session";\nimport { ime } from "@/lib/client";\nexport function ScoreWorkbench() { useImeSession(); return ime; }\n',
    "apps/web/src/features/input/use-ime-session.ts":
      'import { ime } from "@/lib/client";\nexport function useImeSession() { return ime; }\n',
    "apps/web/src/features/extension/README.md": "# frozen\n",
    "apps/web/src/components/jianzi-block.tsx":
      'import { ime } from "@/lib/client";\nexport function JianziBlock() { return ime; }\n',
    "apps/web/src/lib/client/index.ts":
      'export { initWasmSync } from "@/lib/taiyin-wasm";\nexport * as api from "@/lib/api";\n',
    "apps/web/src/lib/ime.ts": 'import { getWasmSync } from "./taiyin-wasm";\nexport const ime = getWasmSync;\n',
    "apps/web/src/lib/taiyin-wasm.ts": "export function initWasmSync() {}\nexport function getWasmSync() { return 1; }\n",
    "apps/web/src/lib/api.ts": 'export function request() { return fetch("/api"); }\n',
    "apps/web/src/lib/domain.ts": "export function add(a: number, b: number) { return a + b; }\n",
    "apps/web/src/lib/use-demo.ts":
      'import { useState } from "react";\nexport function useDemo() { const [x] = useState(0); return x; }\n',
    "apps/web/src/lib/generated/Thing.ts":
      "// This file was generated by [ts-rs](https://github.com/Aleph-Alpha/ts-rs). Do not edit this file manually.\nexport type Thing = string;\n",
    "apps/web/src/lib/i18n/messages.ts": "export const messages = {};\n",
    "crates/taiyin-core/src/lib.rs": "pub mod ime;\npub fn domain() {}\n",
    "crates/taiyin-core/src/ime/mod.rs": "pub mod render;\n",
    "crates/taiyin-core/src/ime/render.rs": "pub fn plan() {}\n",
    "crates/taiyin-core/src/wasm.rs": "use crate::ime::render;\npub fn exported() {}\n",
    "crates/taiyin-server/src/routes.rs":
      'pub fn app() { Router::new().route("/a", get(h)) }\n',
    "scripts/demo.mjs": "// tool\n",
    "tools/demo.py": "# tool\n",
  };
}

function baseSyntheticFrozen() {
  return {
    baseline: { pages: 1, routes: 1, siteNavTopEntries: 0 },
    features: [{ name: "demo", paths: ["apps/web/src/components/jianzi-block.tsx"] }],
    frozenDirs: [{ path: "apps/web/src/features/extension", files: ["README.md"] }],
  };
}

function selfTest() {
  const layersConfig = loadJson(ROOT, LAYERS_FILE);
  const baseFiles = baseSyntheticFiles();
  const baseFrozen = baseSyntheticFrozen();
  const baseLayers = { ...layersConfig, allowlist: [], allowlistLimit: 0 };

  const cases = [
    {
      name: "合法样本不误报",
      expectRule: null,
      files: baseFiles,
      layers: baseLayers,
    },
    {
      name: "R-1 组件直连绑定层",
      expectRule: "R-1",
      files: { ...baseFiles, "apps/web/src/components/bad.tsx": 'import { initWasmSync } from "@/lib/taiyin-wasm";\n' },
      layers: baseLayers,
    },
    {
      name: "R-2 组件反向引用 features",
      expectRule: "R-2",
      files: {
        ...baseFiles,
        "apps/web/src/components/bad.tsx": 'import { ScoreWorkbench } from "@/features/workbench/score-workbench";\n',
      },
      layers: baseLayers,
    },
    {
      name: "R-3 输入层依赖工作台",
      expectRule: "R-3",
      files: {
        ...baseFiles,
        "apps/web/src/features/input/bad.ts": 'import { ScoreWorkbench } from "@/features/workbench/score-workbench";\n',
      },
      layers: baseLayers,
    },
    {
      name: "R-4 工作台依赖扩展层",
      expectRule: "R-4",
      files: {
        ...baseFiles,
        "apps/web/src/features/workbench/bad.ts": 'import { x } from "@/features/extension/readme";\n',
      },
      layers: baseLayers,
    },
    {
      name: "R-5 领域薄壳出现 useState",
      expectRule: "R-5",
      files: {
        ...baseFiles,
        "apps/web/src/lib/bad-shim.ts": 'import { useState } from "react";\nexport function q() { return useState(1); }\n',
      },
      layers: baseLayers,
    },
    {
      name: "R-5 领域薄壳出现网络调用",
      expectRule: "R-5",
      files: { ...baseFiles, "apps/web/src/lib/domain.ts": 'export function load() { return fetch("/x"); }\n' },
      layers: baseLayers,
    },
    {
      name: "R-6 core.ime 依赖 wasm_bindgen",
      expectRule: "R-6",
      files: {
        ...baseFiles,
        "crates/taiyin-core/src/ime/bad.rs": "use wasm_bindgen::prelude::*;\npub fn x() {}\n",
      },
      layers: baseLayers,
    },
    {
      name: "R-6 core.ime 读取环境变量",
      expectRule: "R-6",
      files: {
        ...baseFiles,
        "crates/taiyin-core/src/ime/bad.rs": 'pub fn x() { let _ = std::env::var("HOME"); }\n',
      },
      layers: baseLayers,
    },
    {
      name: "R-7 core.domain 反向依赖 core.ime",
      expectRule: "R-7",
      files: {
        ...baseFiles,
        "crates/taiyin-core/src/lib.rs": "pub mod ime;\nuse crate::ime::render;\npub fn domain() {}\n",
      },
      layers: baseLayers,
    },
    {
      name: "R-8 TS 出现显式 any",
      expectRule: "R-8",
      files: { ...baseFiles, "apps/web/src/lib/domain.ts": "export const value: any = 1;\n" },
      layers: baseLayers,
    },
    {
      name: "R-8 generated 手改（缺生成头）",
      expectRule: "R-8",
      files: {
        ...baseFiles,
        "apps/web/src/lib/generated/Thing.ts": "export type Thing = string;\n",
      },
      layers: baseLayers,
    },
    {
      name: "R-9 新增页面",
      expectRule: "R-9",
      files: {
        ...baseFiles,
        "apps/web/src/app/extra/page.tsx": "export default function Extra() { return null; }\n",
      },
      layers: baseLayers,
    },
    {
      name: "R-9 冻结目录新增源文件",
      expectRule: "R-9",
      files: {
        ...baseFiles,
        "apps/web/src/features/extension/extra.ts": "export const extra = 1;\n",
      },
      layers: baseLayers,
    },
    {
      name: "R-9 扩展层非法依赖 app",
      expectRule: "R-9",
      files: {
        ...baseFiles,
        "apps/web/src/features/extension/page.ts": 'import Page from "@/app/page";\nexport const p = Page;\n',
      },
      layers: baseLayers,
    },
    {
      name: "白名单上限只降不升（新增条目被拦）",
      expectRule: "R-0",
      files: baseFiles,
      layers: {
        ...baseLayers,
        allowlist: [{ file: "apps/web/src/components/bad.tsx", rule: "R-1", expires: "M4", why: "demo" }],
      },
    },
  ];

  let bad = 0;
  for (const c of cases) {
    const result = check({ files: c.files, layersConfig: c.layers, frozenConfig: baseFrozen });
    let ok;
    if (c.expectRule === null) {
      ok = result.violations.length === 0;
    } else {
      const hit = result.violations.find((v) => v.rule === c.expectRule);
      ok = Boolean(hit && /^.+:\d+ — R-\d+ — .+$/.test(formatViolation(hit)));
    }
    console.log(`${ok ? "ok  " : "FAIL"} self-test: ${c.name}${ok ? "" : `（期望 ${c.expectRule ?? "无违规"}）`}`);
    if (!ok) {
      bad += 1;
      for (const v of result.violations) console.log(`      ${formatViolation(v)}`);
    }
  }
  console.log(`\n--self-test: PASS ${cases.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  if (!existsSync(resolve(ROOT, LAYERS_FILE))) {
    console.error(`缺少归属配置：${LAYERS_FILE}`);
    return 2;
  }
  if (!existsSync(resolve(ROOT, FROZEN_FILE))) {
    console.error(`缺少冻结配置：${FROZEN_FILE}`);
    return 2;
  }
  if (process.argv.includes("--self-test")) return selfTest();
  const layersConfig = loadJson(ROOT, LAYERS_FILE);
  const frozenConfig = loadJson(ROOT, FROZEN_FILE);
  return report(check({ files: collectFiles(ROOT), layersConfig, frozenConfig }));
}

process.exit(main());
