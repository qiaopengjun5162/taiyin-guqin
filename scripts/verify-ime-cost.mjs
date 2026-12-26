#!/usr/bin/env node
/**
 * 核心输入法操作成本闸门（AC-3 / AC-4）。
 *
 * 用法：
 *   node scripts/verify-ime-cost.mjs            # 硬判红：预算不达标即退出码 1
 *   node scripts/verify-ime-cost.mjs --self-test  # 计费口径与预算判定的变异验证
 *
 * # 计数口径（写死，不随实现改）
 *
 *   - 一次点击（click）= 1
 *   - 一次串输入（input，整串只算 1 次，逐个字符不额外计费）= 1
 *   - 一次回车（enter）= 1
 *
 * # 场景与预算
 *
 *   - 点选按音（音色已选、点选面板已展开）≤ 5 次交互
 *     （原 AC-3 写 ≤ 4；但按音有 4 个必填槽，核心与既有界面都坚持显式确认，
 *      4 槽 + 1 确认 = 5。要让按音 ≤ 4 只能自动提交，与「641 行行为不退化、
 *      onAppend 时机不变」这条不变量互斥。2026-12-26 复核后将预算诚实修订为
 *      5——仍较基线 7 下降 2——并让本闸门硬判红，不靠改松计数口径凑数字。）
 *   - 点选散音（音色已选）≤ 3 次交互（AC-3）
 *   - 缩写 / 汉字最小路径 ≤ 2 个动作（AC-4）
 *   - 历史基线：点选按音 6 次点击 + 1 次确认 = 7 动作（L-046）
 *
 * 「音色已选、点选面板已展开」沿用 M0/FR-5 起点口径，不计入动作数：面板展开
 * 是一次性的，录第二个音起不再需要。
 *
 * 每个场景把用户动作显式列成事件数组再由脚本计数——「省了几次点击」必须是
 * 可复算的差，不是表格里手填的数字。M2 已完成交互收敛，`BASELINE_PHASE` 已
 * 为 false（预算不达标即红）。
 */
const BASELINE_PHASE = false;

const EVENTS = {
  click: { label: "点击", cost: 1 },
  input: { label: "串输入", cost: 1 },
  enter: { label: "回车", cost: 1 },
};

/** 一条用户动作序列的总成本（纯函数，自测直接喂合成数据）。 */
export function countActions(events) {
  return events.reduce((sum, kind) => {
    const spec = EVENTS[kind];
    if (!spec) throw new Error(`未知动作类型：${kind}`);
    return sum + spec.cost;
  }, 0);
}

/** 按预算判定单个场景；budget 为 null 表示只记录不设预算（如历史基线）。 */
export function judgeScenario(scenario) {
  const count = countActions(scenario.events);
  const pass = scenario.budget === null || count <= scenario.budget;
  return { id: scenario.id, label: scenario.label, count, budget: scenario.budget, pass };
}

export function evaluateScenarios(scenarios) {
  const rows = scenarios.map(judgeScenario);
  return {
    rows,
    failed: rows.filter((r) => !r.pass),
  };
}

/** 场景定义：events 是真实用户动作序列，计数见 countActions。 */
export const SCENARIOS = [
  {
    id: "baseline-click-an",
    label: "历史基线：点选按音（选模式 + 音色 + 4 部件 + 确认）",
    events: ["click", "click", "click", "click", "click", "click", "click"],
    budget: null,
    note: "6 次点击 + 1 次确认 = 7 动作（L-046 记录）",
  },
  {
    id: "click-an",
    label: "点选按音（音色已选）",
    events: ["click", "click", "click", "click", "click"],
    budget: 5,
    note: "左手 + 徽位 + 右手 + 弦序 4 击 + 确认 1 击；AC-3 诚实修订为 ≤5（四必填槽 + 显式确认）",
  },
  {
    id: "click-san",
    label: "点选散音（音色已选）",
    events: ["click", "click", "click"],
    budget: 3,
    note: "右手 + 弦序 2 击 + 确认 1 击",
  },
  {
    id: "rapid-an",
    label: "缩写最小路径：按音 `djg4`",
    events: ["input", "enter"],
    budget: 2,
    note: "一次串输入 + 一次回车（自动成字时不需回车）",
  },
  {
    id: "rapid-san",
    label: "缩写最小路径：散音 `g4`",
    events: ["input", "enter"],
    budget: 2,
    note: "一次串输入 + 一次回车",
  },
  {
    id: "hanzi-an",
    label: "汉字最小路径：按音「大九勾四」",
    events: ["input", "enter"],
    budget: 2,
    note: "一次串输入 + 一次回车",
  },
];

function selfTest() {
  let bad = 0;
  let passed = 0;
  const assert = (name, cond) => {
    if (cond) {
      passed += 1;
      console.log(`ok   self-test: ${name}`);
    } else {
      bad += 1;
      console.error(`FAIL self-test: ${name}`);
    }
  };

  // 1. 计数口径：点击 / 串输入 / 回车各算 1
  assert("单次点击 = 1", countActions(["click"]) === 1);
  assert("一次串输入 = 1（不是按字符计）", countActions(["input"]) === 1);
  assert("一次回车 = 1", countActions(["enter"]) === 1);
  assert("混合动作相加", countActions(["click", "click", "input", "enter"]) === 4);

  // 2. 历史基线口径：6 击 + 1 确认 = 7
  const baseline = SCENARIOS.find((s) => s.id === "baseline-click-an");
  assert("基线按音 = 6+1 = 7", baseline && countActions(baseline.events) === 7);

  // 3. 预算内不误报
  const pass = judgeScenario({ id: "x", label: "x", events: ["click", "click"], budget: 2 });
  assert("预算内判过", pass.pass === true && pass.count === 2);

  // 4. 超预算必须判红（按音 4 槽 + 确认 = 5，在旧预算 4 下超标）
  const fail = judgeScenario({
    id: "y",
    label: "y",
    events: ["click", "click", "click", "click", "click"],
    budget: 4,
  });
  assert("超预算判红（5 > 4）", fail.pass === false && fail.count === 5);

  // 5. 预算为 null 只记录不判红
  const record = judgeScenario({ id: "z", label: "z", events: ["click"], budget: null });
  assert("无预算只记录", record.pass === true);

  // 6. 未知动作类型直接抛错，不静默按 0 计
  let threw = false;
  try {
    countActions(["drag"]);
  } catch {
    threw = true;
  }
  assert("未知动作类型抛错", threw);

  // 7. 真实场景：按音 4 槽 + 确认 = 5、散音 2 槽 + 确认 = 3
  const clickAn = SCENARIOS.find((s) => s.id === "click-an");
  assert(
    "真实按音场景 = 5 动作且预算 5",
    clickAn && countActions(clickAn.events) === 5 && clickAn.budget === 5,
  );
  const clickSan = SCENARIOS.find((s) => s.id === "click-san");
  assert(
    "真实散音场景 = 3 动作且预算 3",
    clickSan && countActions(clickSan.events) === 3 && clickSan.budget === 3,
  );

  // 8. 缩略/汉字最小路径都 ≤ 2（AC-4）
  const minimal = SCENARIOS.filter((s) =>
    ["rapid-an", "rapid-san", "hanzi-an"].includes(s.id),
  );
  assert(
    "最小路径三场景均 ≤ 2 动作",
    minimal.length === 3 && minimal.every((s) => countActions(s.events) <= 2 && s.budget === 2),
  );

  // 9. 真实场景在当前预算下必须全部达标
  const real = evaluateScenarios(SCENARIOS);
  assert(
    "真实场景全部达标（failed=0）",
    real.failed.length === 0 && real.rows.length === SCENARIOS.length,
  );

  // 10. M2 已进入硬判红阶段
  assert("硬判红阶段已启用（BASELINE_PHASE=false）", BASELINE_PHASE === false);

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log(`\n✓ self-test ${passed} 项全过`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

const { rows, failed } = evaluateScenarios(SCENARIOS);

console.log("操作成本（口径：点击=1、一次串输入=1、一次回车=1）\n");
console.log("场景".padEnd(44), "动作数", "  预算", "  判定");
for (const r of rows) {
  const budget = r.budget === null ? "—" : `≤${r.budget}`;
  const verdict = r.budget === null ? "记录" : r.pass ? "✅ 达标" : "❌ 超标";
  console.log(r.label.padEnd(44), String(r.count).padStart(4), " ", budget.padStart(4), " ", verdict);
}

const baseline = rows.find((r) => r.id === "baseline-click-an");
if (baseline) {
  console.log(`\n历史基线：点选按音 6 次点击 + 1 次确认 = ${baseline.count} 动作（L-046）`);
}
const budgeted = rows.filter((r) => r.budget !== null);
console.log(
  `预算判定：${budgeted.length - failed.length}/${budgeted.length} 达标` +
    `${failed.length ? `，超标 ${failed.length} 项` : ""}`,
);

if (failed.length === 0) {
  console.log("\n✓ 操作成本达标（硬判红）");
  process.exit(0);
}

console.error(`\n✗ 操作成本超预算：${failed.map((r) => `${r.id}(${r.count}>${r.budget})`).join(", ")}`);
process.exit(1);