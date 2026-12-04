/**
 * 文本同一性闸门：看着一样的字，字节身份必须一样。
 *
 * 用法：
 *   node scripts/verify-text-identity.mjs              # 对账（发现同形字即红）
 *   node scripts/verify-text-identity.mjs --self-test   # 先用合成样例证明闸门自己会红
 *
 * # 为什么需要这道闸门（2026-12-03）
 *
 * 减字字典的 `id` 是**由字形文本派生**的（`jianzi_dictionary.rs`：「大九勾四」「散勾三」），
 * 全表搜索、`jianzi_code` 编解码、前端按键取字，全都拿这串字当等值判据。
 * 而下面这些字符**肉眼完全一样**，码点却不同：
 *
 *   - 康熙部首 U+2F00–U+2FDF（⽊）vs 普通汉字 U+6728（木）
 *   - CJK 兼容汉字 U+F900–U+FAFF（直）vs 统一汉字
 *   - 全角字母数字 U+FF10–FF19 / FF21–FF3A / FF41–FF5A（Ａ ａ ０）vs ASCII
 *   - 零宽字符 U+200B / U+200C / U+200D / U+FEFF，肉眼不可见
 *
 * 只要有一处从输入法或网页粘贴进来，就会变成「同一个字查不到、编不出码、显示空白」，
 * 而且是**静默**的：不报错，只是没结果。这类错不会在 review 里被发现，
 * 因为 diff 里两个字符长得一模一样。
 *
 * # 豁免：处理这些字符的代码，自己必然含有这些字符
 *
 * `normalizeRapidInput` 就是那张「全角→半角」折叠表：它必须写出 `[Ａ-Ｚａ-ｚ０-９]`
 * 才能把全角输入折成半角。把它一起判红，等于禁止我们修正这个隐患。
 * 所以允许行级豁免：该行末尾写一句 `// text-identity-allow`。
 *
 * 但豁免本身也要被守：写了标记、那一行却没有命中 → 判红（`stale-exemption`）。
 * 否则「先加个 allow 让它绿」会变成默认操作，闸门就变成了注释。
 *
 * 出处：vLLM 赵梓淇《把 Rust 带进 vLLM》细节 1——Kimi K2 输出了与协议 close_think
 * 「长得一样」的 ordinary token，导致内部思考漏进正式回答。根因是纯字符串解析分不清
 * 3 个 special token 和 11 个字面量相同的 ordinary token。讲者给的解法是
 * 「判等必须带上来源信息」；我们能做的最便宜那一步，是不让同形异码进仓库。
 * 见 `docs/architecture/borrowings.md` 的「四之四」。
 *
 * # 为什么全角只拦字母数字
 *
 * 中文标点（，！？：；（））本身就落在 U+FF01–FF5E 里，全拦会误报几千处。
 * 这些标点是**正当用法**，不是同形替代；而全角字母数字（Ａ ａ ０）在中文文本里没有
 * 存在的理由——它们唯一的作用就是冒充 ASCII。
 */
import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");

/** 扫哪些目录。只扫「会被判等」的代码与数据，不扫文档正文。 */
const ROOTS = [
  "crates/taiyin-core/src",
  "crates/taiyin-server/src",
  "crates/taiyin-server/data",
  "apps/web/src",
];

const EXTS = new Set([".rs", ".ts", ".tsx", ".json"]);

/** 遍历时跳过的目录（构建产物 / 依赖 / 缓存）。 */
const SKIP_DIRS = new Set([
  "node_modules",
  "target",
  "dist",
  ".next",
  "pkg",
  "coverage",
  ".workbuddy",
]);

const RULES = [
  {
    id: "kangxi-radical",
    // 康熙部首：与统一汉字同形，但不是同一个字。
    test: (cp) => cp >= 0x2f00 && cp <= 0x2fdf,
    why: "康熙部首，与普通汉字同形；换成对应的统一汉字",
  },
  {
    id: "cjk-compat",
    // CJK 兼容汉字：为老编码遗留，与统一汉字同形。
    test: (cp) => cp >= 0xf900 && cp <= 0xfaff,
    why: "CJK 兼容汉字，与统一汉字同形；换成对应的统一汉字",
  },
  {
    id: "fullwidth-alnum",
    // 全角字母数字：唯一用途就是冒充 ASCII。不含全角标点（那是正当中文标点）。
    test: (cp) =>
      (cp >= 0xff10 && cp <= 0xff19) ||
      (cp >= 0xff21 && cp <= 0xff3a) ||
      (cp >= 0xff41 && cp <= 0xff5a),
    why: "全角字母/数字，与 ASCII 同形；改成半角",
  },
  {
    id: "zero-width",
    // 零宽字符：肉眼不可见，但会让等值判据悄悄失配。
    test: (cp) =>
      cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0xfeff,
    why: "零宽字符（不可见），会让字符串判等静默失配；删掉",
  },
];

/** 行级豁免标记。写在行末，只对同一行生效。 */
export const ALLOW_MARK = "text-identity-allow";

/**
 * 把命中分成「真违规」与「被豁免」两类，并找出**多余的空豁免**。
 *
 * 空豁免要单独报出来：没有它这条路径会变成「不确定就加 allow」，
 * 闸门退化成注释。纯函数，便于 --self-test 验证这套规则本身。
 */
export function splitExemptions(hits, lines) {
  const allow = new Set();
  lines.forEach((l, i) => {
    if (l.includes(ALLOW_MARK)) allow.add(i + 1);
  });

  const kept = [];
  const exempted = [];
  for (const h of hits) (allow.has(h.line) ? exempted : kept).push(h);

  const hitLines = new Set(hits.map((h) => h.line));
  const stale = [...allow].filter((ln) => !hitLines.has(ln));
  return { kept, exempted, stale };
}

/** 单字符属于哪条规则（不属于任何规则返回 null）。 */
export function classifyChar(ch) {
  const cp = ch.codePointAt(0);
  for (const rule of RULES) {
    if (rule.test(cp)) return rule;
  }
  return null;
}

/**
 * 扫描一段文本，返回违规列表。纯函数，便于 --self-test 喂合成数据。
 *
 * 返回的每一项：{ line, col, code, char, rule }
 */
export function scanText(text) {
  const out = [];
  let line = 1;
  let col = 1;
  for (const ch of text) {
    if (ch === "\n") {
      line++;
      col = 1;
      continue;
    }
    const rule = classifyChar(ch);
    if (rule) {
      out.push({
        line,
        col,
        code: `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
        char: ch,
        rule: rule.id,
        why: rule.why,
      });
    }
    col++;
  }
  return out;
}

/**
 * 语料级检查：同一个 NFKC 折叠形式，在语料里出现了两个不同码点。
 *
 * 只看汉字区间——①/1 这类跨类别折叠是正当写法，不该报。
 * 前四级规则已经覆盖了「部首/兼容/全角/零宽」，这条是给未来留的：
 * 万一日志里混进 CJK 扩展区的同形字，也能在这里被抓住。
 */
const IDEOGRAPH = (cp) =>
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f00 && cp <= 0x2fdf);

export function lookalikePairs(chars) {
  const present = new Set(chars);
  const pairs = [];
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    if (!IDEOGRAPH(cp)) continue;
    const folded = ch.normalize("NFKC");
    if (folded === ch) continue;
    const asArr = [...folded];
    if (asArr.length !== 1) continue;
    if (present.has(folded)) pairs.push([ch, folded]);
  }
  return pairs;
}

function selfTest() {
  let bad = 0;
  const assert = (name, cond, extra = "") => {
    if (cond) console.log(`ok   self-test: ${name}`);
    else {
      bad++;
      console.error(`FAIL self-test: ${name}${extra ? ` — ${extra}` : ""}`);
    }
  };

  // 1. 康熙部首（⽊ U+2F4A）必须被抓；普通汉字（木 U+6728）不能误报
  assert("康熙部首被抓", scanText("⽊").length === 1);
  assert("同形的普通汉字不误报", scanText("木").length === 0);

  // 2. CJK 兼容汉字（U+F900）被抓
  assert("CJK 兼容汉字被抓", scanText("\uf900").length === 1);

  // 3. 全角字母被抓
  assert("全角字母被抓", scanText("Ａ").length === 1);
  assert("全角数字被抓", scanText("０").length === 1);

  // 4. **中文标点不能误报**——这是这条闸门最容易被写错的地方
  assert("中文逗号不误报", scanText("，").length === 0);
  assert("中文问号不误报", scanText("？").length === 0);
  assert("中文括号不误报", scanText("（）").length === 0);

  // 5. 零宽字符被抓，且行号列号指得准
  const zw = scanText("散\u200b勾三");
  assert("零宽字符被抓", zw.length === 1 && zw[0].rule === "zero-width");
  assert("零宽字符定位准确", zw[0].line === 1 && zw[0].col === 2);

  // 6. 多行文本的行号要对
  const multi = scanText("第一行\n第二行⽊");
  assert("多行行号正确", multi.length === 1 && multi[0].line === 2);

  // 7. 干净文本零命中
  assert(
    "干净文本零命中",
    scanText('let hui = "大九勾四"; // 注释也扫').length === 0,
  );

  // 8. 语料级同形对：部首与汉字同时出现要成对报出
  const pairs = lookalikePairs(["⽊", "木", "散"]);
  assert("同形对被识别", pairs.length === 1);
  assert("非汉字不参与同形对", lookalikePairs(["①", "1"]).length === 0);

  // 9. 豁免只在写了标记的那一行生效
  const marked = ["x = 'Ａ'; // text-identity-allow", "y = 'Ｂ';"];
  const r = splitExemptions(scanText(marked.join("\n")), marked);
  assert(
    "带标记的行被豁免",
    r.exempted.length === 1 && r.kept.length === 1 && r.stale.length === 0,
  );
  assert("豁免不溢出到其他行", r.kept[0].line === 2);

  // 10. 写了标记却没有命中的，必须报出来（防止「不确定就加 allow」）
  const idle = ["x = 'abc'; // text-identity-allow"];
  const r2 = splitExemptions(scanText(idle.join("\n")), idle);
  assert("空豁免被识别", r2.stale.length === 1 && r2.stale[0] === 1);

  // 11. 没有标记时不得凭空豁免
  const plain = ["x = 'Ａ';"];
  assert(
    "无标记不豁免",
    splitExemptions(scanText(plain[0]), plain).kept.length === 1,
  );

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log("\n✓ self-test 18 项全过");
}

function walk(dir, files) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, files);
    } else if (EXTS.has(e.name.slice(e.name.lastIndexOf(".")))) {
      files.push(full);
    }
  }
}

function main() {
  const files = [];
  for (const root of ROOTS) walk(join(repoRoot, root), files);

  const allChars = new Set();
  let violations = 0;
  let nonNfc = 0;
  let exemptedTotal = 0;

  for (const file of files.sort()) {
    const rel = relative(repoRoot, file);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }

    for (const ch of text) {
      if (ch.codePointAt(0) > 0x7f) allChars.add(ch);
    }

    const lines = text.split("\n");
    const { kept, exempted, stale } = splitExemptions(scanText(text), lines);
    exemptedTotal += exempted.length;

    for (const v of kept) {
      violations++;
      console.error(`${rel}:${v.line}:${v.col}  ${v.rule}  ${v.code}`);
      console.error(`    ${v.why}`);
    }

    for (const ln of stale) {
      violations++;
      console.error(`${rel}:${ln}  stale-exemption`);
      console.error(
        "    这一行写了 text-identity-allow，却没有命中任何规则；豁免已失效，请删掉",
      );
    }

    if (text.normalize("NFC") !== text) {
      nonNfc++;
      console.error(`${rel}  non-nfc  文件不是 NFC 形式`);
    }
  }

  const pairs = lookalikePairs(allChars);
  for (const [a, b] of pairs) {
    violations++;
    const ha = a.codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
    const hb = b.codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
    console.error(
      `语料里同时出现同形异码：U+${ha} 与 U+${hb}（NFKC 折叠相同）`,
    );
  }

  if (violations || nonNfc) {
    console.error(
      `\n✗ 文本同一性检查未通过：${violations} 处同形/零宽字符，${nonNfc} 个非 NFC 文件（扫描 ${files.length} 个文件）`,
    );
    console.error(
      "  这些字符肉眼与正常字符一致，diff 里看不出来，但会让字典 id、编码串、按键等值判据静默失配。",
    );
    process.exit(1);
  }

  console.log(
    `ok   文本同一性检查通过（${files.length} 个文件；无同形字/零宽字符/非 NFC；` +
      `${exemptedTotal} 处行级豁免已逐条核对）`,
  );
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

main();
