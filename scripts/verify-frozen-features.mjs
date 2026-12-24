#!/usr/bin/env node
/**
 * 扩展层冻结闸门（spec FR-8 / design §3.4）。
 *
 * 用法：
 *   node scripts/verify-frozen-features.mjs
 *   node scripts/verify-frozen-features.mjs --self-test
 *
 * 冻结的含义是「允许修 bug、不允许新增」：
 *   1. 页面数、生产路由数、顶栏首层入口数不增；
 *   2. 冻结清单里的路径必须真实存在（防清单腐烂）；
 *   3. 冻结目录内只允许改既有文件，不允许新增非测试源文件；
 *   4. features/extension 不得引入非法依赖（真实存在时才检查）。
 *
 * 退出码 1 = 有违规。
 */
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_FILE = resolve(ROOT, "scripts/frozen-features.json");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function countPages(root) {
  return walk(join(root, "apps/web/src/app"))
    .filter((p) => p.endsWith("/page.tsx")).length;
}

function countRoutes(root) {
  const file = join(root, "crates/taiyin-server/src/routes.rs");
  if (!existsSync(file)) return 0;
  const src = readFileSync(file, "utf8");
  const testAt = src.indexOf("#[cfg(test)]");
  const prod = testAt >= 0 ? src.slice(0, testAt) : src;
  return (prod.match(/\.route\(/g) ?? []).length;
}

function countSiteNavTopEntries(root) {
  const file = join(root, "apps/web/src/components/site-nav.tsx");
  if (!existsSync(file)) return 0;
  const src = readFileSync(file, "utf8");
  const blockStart = src.indexOf("const NAV_GROUPS");
  const blockEnd = src.indexOf("const DIRECT_LINK");
  const block = blockStart >= 0 && blockEnd > blockStart ? src.slice(blockStart, blockEnd) : src;
  const groups = (block.match(/label:\s*"nav\.(?!item)/g) ?? []).length;
  const direct = /const DIRECT_LINK\s*=/.test(src) ? 1 : 0;
  return groups + direct;
}

/** 纯函数求值：传入根目录与配置，返回违规字符串列表。 */
export function findViolations(root, config) {
  const v = [];
  const pages = countPages(root);
  const routes = countRoutes(root);
  const navTop = countSiteNavTopEntries(root);

  if (pages > config.baseline.pages) {
    v.push(`page 数量新增：${pages} > 基线 ${config.baseline.pages}（冻结期不新增页面）`);
  }
  if (routes > config.baseline.routes) {
    v.push(`生产路由新增：${routes} > 基线 ${config.baseline.routes}（冻结期不新增路由）`);
  }
  if (navTop > config.baseline.siteNavTopEntries) {
    v.push(`顶栏首层入口新增：${navTop} > 基线 ${config.baseline.siteNavTopEntries}`);
  }

  for (const feature of config.features) {
    for (const p of feature.paths ?? []) {
      if (!existsSync(join(root, p))) {
        v.push(`冻结清单路径不存在（清单腐烂）：${p}（${feature.name}）`);
      }
    }
  }

  for (const dir of config.frozenDirs ?? []) {
    const abs = join(root, dir.path);
    if (!existsSync(abs)) continue;
    const current = walk(abs)
      .filter((p) => !p.includes("/__tests__/") && !p.endsWith(".test.ts") && !p.endsWith(".test.tsx"))
      .map((p) => relative(abs, p).replaceAll("\\", "/"))
      .sort();
    const expected = new Set(dir.files ?? []);
    for (const f of current) {
      if (!expected.has(f)) v.push(`冻结目录新增源文件：${dir.path}/${f}`);
    }
  }

  const extDir = join(root, "apps/web/src/features/extension");
  if (existsSync(extDir)) {
    const forbidden = [/from\s+["']@\/lib\/taiyin-wasm["']/, /from\s+["']@\/lib\/api["']/, /from\s+["']@\/features\//, /from\s+["']@\/app\//];
    for (const file of walk(extDir).filter((p) => /\.(ts|tsx)$/.test(p))) {
      const src = readFileSync(file, "utf8");
      for (const re of forbidden) {
        if (re.test(src)) {
          v.push(`扩展层非法依赖：${relative(root, file)} 命中 ${re}`);
        }
      }
    }
  }
  return v;
}

function selfTest() {
  let bad = 0;
  const assert = (name, cond) => {
    if (cond) console.log(`ok   self-test: ${name}`);
    else {
      bad++;
      console.error(`FAIL self-test: ${name}`);
    }
  };
  const base = {
    baseline: { pages: 1, routes: 1, siteNavTopEntries: 2 },
    features: [{ name: "demo", paths: ["apps/web/src/app/demo/page.tsx"] }],
    frozenDirs: [{ path: "apps/web/src/features/extension", files: ["README.md"] }],
  };
  const makeRoot = () => {
    const root = mkdtempSync(join(tmpdir(), "frozen-selftest-"));
    mkdirSync(join(root, "apps/web/src/app/demo"), { recursive: true });
    writeFileSync(join(root, "apps/web/src/app/demo/page.tsx"), "export default function P(){return null}");
    mkdirSync(join(root, "crates/taiyin-server/src"), { recursive: true });
    writeFileSync(join(root, "crates/taiyin-server/src/routes.rs"), "pub fn app(){ Router::new().route(\"/a\", get(h)) } #[cfg(test)] mod t { fn a(){ Router::new().route(\"/b\", get(h)); } }");
    mkdirSync(join(root, "apps/web/src/components"), { recursive: true });
    writeFileSync(join(root, "apps/web/src/components/site-nav.tsx"), "const NAV_GROUPS=[{label:\"nav.a\"}]; const DIRECT_LINK={href:\"/\"}");
    mkdirSync(join(root, "apps/web/src/features/extension"), { recursive: true });
    writeFileSync(join(root, "apps/web/src/features/extension/README.md"), "x");
    return root;
  };
  const run = (mutate) => {
    const root = makeRoot();
    mutate(root);
    const out = findViolations(root, base);
    rmSync(root, { recursive: true, force: true });
    return out;
  };
  assert("基线合法样本不误报", run(() => {}).length === 0);
  assert(
    "新增页面被拦",
    run((r) => {
      mkdirSync(join(r, "apps/web/src/app/extra"), { recursive: true });
      writeFileSync(join(r, "apps/web/src/app/extra/page.tsx"), "x");
    }).some((m) => m.includes("page 数量新增")),
  );
  assert(
    "新增生产路由被拦（测试路由不计数）",
    run((r) =>
      writeFileSync(join(r, "crates/taiyin-server/src/routes.rs"), "pub fn app(){Router::new().route(\"/a\", get(h)).route(\"/c\", get(h))} #[cfg(test)] mod t{}"),
    ).some((m) => m.includes("生产路由新增")),
  );
  assert(
    "顶栏首层入口新增被拦",
    run((r) =>
      writeFileSync(join(r, "apps/web/src/components/site-nav.tsx"), "const NAV_GROUPS=[{label:\"nav.a\"},{label:\"nav.b\"}]; const DIRECT_LINK={href:\"/\"}"),
    ).some((m) => m.includes("顶栏首层入口新增")),
  );
  assert(
    "冻结路径缺失被拦",
    run((r) => rmSync(join(r, "apps/web/src/app/demo/page.tsx"))).some((m) => m.includes("路径不存在")),
  );
  assert(
    "冻结目录新增源文件被拦",
    run((r) => writeFileSync(join(r, "apps/web/src/features/extension/new.ts"), "x")).some((m) => m.includes("新增源文件")),
  );
  assert(
    "扩展层非法依赖被拦",
    run((r) => writeFileSync(join(r, "apps/web/src/features/extension/x.ts"), "import {a} from \"@/lib/api\";")).some((m) =>
      m.includes("非法依赖"),
    ),
  );
  console.log(`\n--self-test: ${bad === 0 ? "PASS" : `FAIL (${bad})`}`);
  process.exit(bad === 0 ? 0 : 1);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const config = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
  const violations = findViolations(ROOT, config);
  if (violations.length) {
    console.error("冻结闸门 FAIL：");
    for (const m of violations) console.error(` - ${m}`);
    process.exit(1);
  }
  console.log(
    `冻结闸门 PASS：pages=${countPages(ROOT)}/${config.baseline.pages} routes=${countRoutes(ROOT)}/${config.baseline.routes} navTop=${countSiteNavTopEntries(ROOT)}/${config.baseline.siteNavTopEntries}`,
  );
}