#!/usr/bin/env node
/**
 * 真机（真实浏览器）冒烟：跑一遍用户真正会走的路径，断言「能用」而不只是「不报错」。
 *
 * ## 为什么需要它（这次的真实教训）
 *
 * 2026-11-18，项目里 1390 条单测全绿、tsc/eslint 干净、`next build` 通过，
 * 但用户打开页面后的原话是「效果还是很差」「感觉根本不能用」。实拍后发现：
 *
 * - 只点了「四弦」一个部件，预览框就画出一个**不存在的减字**「散四」；
 * - 右侧「本页导航」用半透明底 + sticky，滚动时把下面面板的文字**叠压**住；
 * - 演奏控制台在 360px 窄栏里强行两列，滑杆被挤出面板右边界，只看得见一小截；
 * - 全站正文压在 12px（56% 的文本元素都是这个字号），桌面上又小又平；
 * - 移动端首屏 664px 全是介绍文字，减字键盘在 1088px 处——想打谱要先滚 1.6 屏；
 * - 390px 视口里 20 个可点元素高度不足 32px，手指点不准。
 *
 * 这些**没有一个**能被 jsdom 单测发现：jsdom 没有真实布局、没有像素、没有触控。
 * 所以这道闸门必须用真浏览器 + 真视口 + 真断言。
 *
 * ## 用法
 *
 *   just dev                     # 先起开发服务器（端口 3000）
 *   node scripts/smoke-browser.mjs
 *
 * 也可以直接对着**构建好的静态产物**跑（CI 就是这么跑的，更接近线上）：
 *
 *   pnpm --filter web build
 *   mkdir -p /tmp/serve-smoke && ln -s "$PWD/apps/web/dist" /tmp/serve-smoke/taiyin-guqin
 *   (cd /tmp/serve-smoke && npx serve . -l 4175 &)
 *   SMOKE_URL=http://localhost:4175/taiyin-guqin node scripts/smoke-browser.mjs
 *
 * 退出码 1 = 有断言失败。
 *
 * ## 为什么 2026-12-04 才接进 CI
 *
 * 原先的理由是「要起 dev server 与浏览器二进制，会拉长反馈时间」。代价是它成了
 * **唯一一道全靠人记性的闸门**：台账里那条「手机端键盘在 1128px，红了一个多月
 * 没人知道」就是它。本地可选执行的检查不是门禁。
 *
 * 进门之前先回答了一个问题：它能对**静态产物**跑通吗？能——上面那条 serve 的
 * 用法实测全过、rc=0（当时 43 条；2026-12-24 是 51 条——条数由脚本自己打印，别抄进文档）。
 * 同时踩到一个假红陷阱：同一份产物改用
 * `python3 -m http.server` 起，6 条子页面断言全红，报的是
 * `Directory listing for /taiyin-guqin/jianzipu/`——python 不会把 `/jianzipu`
 * 映射到 `jianzipu.html`，于是列出了 `dist/jianzipu/` 这个只放 RSC 载荷的目录。
 * **换静态服务器就会把全绿变成七条红**，所以 CI 里必须与另两道视觉闸门用同一个
 * `serve`，不能图省事。
 */

import { chromium, devices } from "playwright";

/**
 * 目标地址。默认 3000，可用 `SMOKE_URL` 覆盖。
 *
 * ⚠ 本机同时有别的前端项目时，3000 可能被它们占着——2026-11-18 就撞到过：
 * `next dev` 发现端口被占会自动改用 3001，而 3000 上跑的是**另一个项目**，
 * 于是冒烟测的是别人的页面，报错却指向这里。稳妥做法：
 *
 *   PORT=3100 pnpm dev
 *   SMOKE_URL=http://localhost:3100/taiyin-guqin node scripts/smoke-browser.mjs
 */
const BASE = process.env.SMOKE_URL ?? "http://localhost:3000/taiyin-guqin";

const failures = [];
/*
 * 断言条数由脚本自己数。文档里写死「43 条」已经错过一次：页签互斥那段（+8 条）
 * 落地后没人回头改注释，于是「43」在四处文档里躺成一句假话。**能跑出来的数字
 * 不要抄进文档**——抄的那一次就是它开始漂移的那一天。
 */
let checks = 0;
const check = (name, ok, detail = "") => {
  checks += 1;
  if (ok) {
    console.log(`✓ ${name}`);
  } else {
    console.log(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
    failures.push(name);
  }
};

/** 开页并预置「引导已看过」，理由见下。 */
async function openPage(browser, opts) {
  const page = await browser.newPage(opts);
  await page.addInitScript(() => {
    try { localStorage.setItem("taiyin-tour-done", "1"); } catch {}
  });
  return page;
}

/** 桌面：渲染 + 可见性 + 布局溢出。 */
async function desktop(browser) {
  console.log("\n=== 桌面 1440×1000 ===");
  const page = await openPage(browser, {
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1500);

  check("页面无 JS 运行时错误", errors.length === 0, errors.join("; "));
  check("标题正确", (await page.title()).includes("太音"));

  // 字号：正文不该压在 12px。统计可见文本的字号分布。
  const sizes = await page.evaluate(() => {
    const out = {};
    for (const el of document.querySelectorAll("*")) {
      if (
        !Array.from(el.childNodes).some(
          (n) => n.nodeType === 3 && n.textContent.trim(),
        )
      )
        continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      if (el.closest(".sr-only")) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      out[fs] = (out[fs] || 0) + 1;
    }
    return out;
  });
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  const at12 = (sizes["12"] || 0) / total;
  check(
    `正文没有整体压在 12px（12px 占比 ${(at12 * 100).toFixed(0)}%）`,
    at12 < 0.2,
    "超过 20% 的可见文本是 12px，桌面阅读会偏小偏平",
  );

  // 横向溢出
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  check("无横向溢出", overflow <= 1, `溢出 ${overflow}px`);

  // 申请：点了「弦序 + 右手」之后，预览框必须画出**完整真实的**减字
  await page.evaluate(() =>
    document.querySelector("#keyboard-area")?.scrollIntoView(),
  );
  await page.waitForTimeout(300);

  /*
   * 部件面板默认收起（2026-12-03）：要点选部件，先把它展开。
   *
   * 收起时 <details> 内的控件是 display:none，Playwright 的 click 要求可见，
   * 不展开就会一直等到超时。只按标题定位这一个 details——「全部展开」会把
   * 后面的版面量尺也改掉，那就不是用户看到的几何了。
   */
  await page.evaluate(() => {
    for (const d of document.querySelectorAll("#keyboard-area details")) {
      if (
        (d.querySelector("summary")?.textContent || "").includes("按部件点选")
      ) {
        d.open = true;
      }
    }
  });
  await page.waitForTimeout(200);

  // 只点一个部件：预览不该画出假字
  const fourBtn = page.getByRole("button", { name: "弦序 · 四", exact: true });
  if (await fourBtn.count()) {
    await fourBtn.click();
    await page.waitForTimeout(250);
    const partial = await page.evaluate(
      () => document.querySelector(".w-28")?.innerText ?? "",
    );
    check(
      "只点一个部件时不画出不存在的减字",
      // 预览现在用「1/2 步」报进度，而不是早期的「未完成」文案。断言的是
      // 同一件事：没凑齐就不得声称成字。旧文案一并留着，改了措辞也不会误红。
      /\d+\/\d+/.test(partial) ||
        partial.includes("步") ||
        partial.includes("未完成") ||
        partial.includes("还缺") ||
        partial.includes("选择部件"),
      `实际显示：${JSON.stringify(partial)}`,
    );

    // 补齐右手：应画出「散勾四」
    await page.getByRole("button", { name: "右手 · 勾", exact: true }).click();
    await page.waitForTimeout(300);
    const complete = await page.evaluate(
      () => document.querySelector(".w-28")?.innerText ?? "",
    );
    check(
      "补齐部件后画出完整减字",
      complete.includes("散勾四"),
      `实际：${JSON.stringify(complete)}`,
    );

    // 确认后应进入谱面
    const confirm = page.getByRole("button", { name: /^(确认|更新)$/ }).first();
    check("部件齐了之后「确认」可用", !(await confirm.isDisabled()));
    await confirm.click();
    await page.waitForTimeout(600);
    const notes = await page.evaluate(
      () => document.querySelectorAll("[data-note-column]").length,
    );
    check("确认后谱面出现音符", notes >= 1, `音符数 ${notes}`);
  } else {
    check("键盘按钮可定位（aria-label 带分区）", false, "找不到「弦序 · 四」");
  }

  // 演奏控制台内的控件不得溢出面板
  const ctrlOverflow = await page.evaluate(() => {
    const panel = document.querySelector("#sec-console");
    if (!panel) return null;
    const pr = panel.getBoundingClientRect();
    let n = 0;
    for (const el of panel.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > pr.right + 2 || r.left < pr.left - 2)) n++;
    }
    return n;
  });
  check(
    "演奏控制台无控件溢出",
    ctrlOverflow === 0,
    `${ctrlOverflow} 个元素越界`,
  );

  /*
   * 2026-11-28 拆页：右栏五个折叠面板已各自独立成页。
   * 主页只保留打谱工作台 + 功能导航；这里验证「工具不再堆在一页」。
   */
  const splitNav = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="功能导航"]');
    const links = Array.from(nav?.querySelectorAll("a") ?? []).map((a) =>
      (a.textContent || "").trim(),
    );
    const toggles = Array.from(document.querySelectorAll("button")).filter(
      (b) => /^(收起|＋ )/.test((b.textContent || "").trim()),
    ).length;
    return { links, toggles };
  });
  check(
    "工具已拆成独立页：功能导航齐全、主页无折叠面板",
    splitNav.links.length >= 8 && splitNav.toggles === 0,
    `导航 ${splitNav.links.length} 项 / 折叠按钮 ${splitNav.toggles}`,
  );

  /*
   * 减字码入谱：把导出的码行整段粘回来要真能成谱，坏码要如实报错。
   *
   * 这是「导出 → 再导入」闭环的另一半。2026-11-18 实测：
   * 好码 3 条 → 3 个音（含泛音走 SVG 降级分支）；坏码 → 明确说「2 条码读不通」
   * 且不污染已有谱面。
   */
  const codeTab = page.getByRole("button", { name: "减字码入谱" }).first();
  if (await codeTab.count()) {
    await codeTab.click();
    await page.waitForTimeout(500);
    const ta = page.locator("#keyboard-area textarea").first();
    await ta.fill("ad9g4 sg3 fd9g4");
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "解析并加入曲谱" }).click();
    await page.waitForTimeout(1500);
    const imported = await page.evaluate(
      () => document.querySelectorAll("[data-note-column]").length,
    );
    check(
      `减字码入谱能成谱（3 条码 → ${imported} 音）`,
      imported >= 3,
      `实际 ${imported} 个音`,
    );

    // 坏码：要报错且不改变谱面
    await ta.fill("xx9 zz");
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "解析并加入曲谱" }).click();
    await page.waitForTimeout(1200);
    const bad = await page.evaluate(() => ({
      notes: document.querySelectorAll("[data-note-column]").length,
      msg:
        (document.body.innerText.match(/[^\n]*读不通[^\n]*/g) || [])[0] ?? "",
    }));
    check(
      "坏码如实报错且不污染谱面",
      bad.notes === imported && bad.msg.includes("读不通"),
      `音符 ${bad.notes}（原 ${imported}），提示 ${JSON.stringify(bad.msg)}`,
    );

    // 回到简谱 tab，别影响后续
    const jpTab = page.getByRole("button", { name: "简谱转减字" }).first();
    if (await jpTab.count()) await jpTab.click();
    await page.waitForTimeout(300);
  }

  /*
   * 录入只有一个框（2026-12-03 重做）。
   *
   * 此前首屏摆着「点选 / 拼音 / 连打」三个模式：默认是最慢的点选（一个按音六次点击），
   * 最快的那条藏在一个页签里。用户面对的第一道题不是「怎么打谱」，而是「我该用哪个」。
   * 现在只剩一个输入框，`d7g4` 与「大九勾四」进同一个框。
   *
   * 这条检查守两件事：①三种模式按钮不再出现；②同一个框里写汉字仍有实时预览、
   * 回车能入谱并清空。
   */
  const modeTabs = await page.evaluate(() => {
    const wanted = ["点选", "拼音", "连打"];
    return wanted.filter((name) =>
      Array.from(document.querySelectorAll("#keyboard-area button")).some(
        (b) => (b.textContent || "").trim() === name,
      ),
    );
  });
  check(
    "录入区不再出现 点选 / 拼音 / 连打 三个模式按钮",
    modeTabs.length === 0,
    `仍然存在：${modeTabs.join("、")}`,
  );

  const boxInput = page.locator("#keyboard-area input").first();
  if ((await boxInput.count()) > 0) {
    await boxInput.fill("大九勾四");
    await page.waitForTimeout(600);
    const preview = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".w-28"))
        .map((b) => b.innerText.replace(/\n/g, "/"))
        .join(" | "),
    );
    check(
      "同一个框里写汉字也有实时预览",
      preview.includes("大九勾四"),
      `预览框：${JSON.stringify(preview)}`,
    );

    await boxInput.press("Enter");
    await page.waitForTimeout(700);
    const leftInBox = await boxInput.inputValue();
    check(
      "回车入谱后输入框清空（方便接着打下一个）",
      leftInBox === "",
      `框里还剩：${JSON.stringify(leftInBox)}`,
    );
  } else {
    check("录入框可定位", false, "#keyboard-area 里找不到 input");
  }

  /*
   * 谱面减字的字号要够读：列宽 72px，减字曾是 24px（比例 1:3，白扔空间），
   * 3 倍屏放大后部件糊成一团。现在 34px，且不得撑破列宽。
   */
  const noteSizing = await page.evaluate(() => {
    const out = [];
    for (const c of document.querySelectorAll("[data-note-column]")) {
      const el = c.querySelector('[style*="font-size"]');
      if (!el) continue;
      const cs = getComputedStyle(el);
      out.push({
        fs: parseFloat(cs.fontSize),
        w: el.getBoundingClientRect().width,
        cw: c.getBoundingClientRect().width,
      });
    }
    return out;
  });
  if (noteSizing.length > 0) {
    const minFs = Math.min(...noteSizing.map((n) => n.fs));
    check(`谱面减字字号 ≥ 32px（实际 ${minFs}px）`, minFs >= 32);
    const overflowed = noteSizing.filter((n) => n.w > n.cw + 1);
    check(
      "减字不撑破列宽",
      overflowed.length === 0,
      `${overflowed.length} 个越界`,
    );
  }

  /*
   * 存 → 取闭环（2026-11-18 实拍发现的两处真缺陷）。
   *
   * 本机没起后端时：
   * - 保存原先报「保存失败」且 localStorage 里什么都没有；
   * - 「加载」原先直接抛错、对话框根本不打开，用户连本机谱都看不到。
   *
   * 这两条是这个工具最基础的「存得住、找得回」，必须在真实浏览器里守住。
   */
  /*
   * ⚠ 这一步原先把按钮名写死成「发布到社区」，而那是**被判定成有后端**时
   * 才有的 aria-label。判定规则在 `api.ts::isBrowserOnlyMode()`：
   * `host !== "localhost" && host !== "127.0.0.1"` 就是纯前端模式。
   *
   * 于是本地跑（localhost）永远是 server 模式、线上 Pages 永远是 browser 模式
   * ——两边按钮名不同（「发布到社区」/「保存」）。写死一个名字的后果是：
   * **这套烟测从来没在线上跑通过**，线上真正的存储路径（纯前端存本机）
   * 一直没被验证。2026-11-23 对着线上跑，第一刀就卡在这里。
   *
   * 现在按状态徽章判模式，两种模式都验「存得住」，并把模式写进断言名。
   */
  const storageMode = await page.evaluate(() => {
    const text = document.body.innerText;
    if (text.includes("存本机")) return "browser";
    if (text.includes("存即公开") || text.includes("已发布（公开）"))
      return "server";
    return "unknown";
  });
  await page
    .getByRole("button", {
      name: storageMode === "server" ? "发布到社区" : "保存",
      exact: true,
    })
    .first()
    .click({ timeout: 15000 });
  /*
   * 「已保存」是**瞬态**：`setSaveStatus("saved")` 之后 2 秒自动回落到 idle。
   * 早先这里直接 `waitForTimeout(2500)` 再读，读到的必然是回落后的原始按钮名
   * ——断言于是永远差一步。改成边等边采样，抓到瞬态才算数。
   */
  const readSaveLabel = () =>
    page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll("button")).find((b) =>
        /^(保存|发布到社区|已保存|保存失败|保存中…)$/.test(
          (b.textContent ?? "").trim(),
        ),
      );
      return btn ? (btn.textContent ?? "").trim() : "";
    });
  let saveLabel = "";
  for (let i = 0; i < 25; i++) {
    saveLabel = await readSaveLabel();
    if (saveLabel === "已保存" || saveLabel === "保存失败") break;
    await page.waitForTimeout(100);
  }
  const afterSave = await page.evaluate(() => ({
    stored: Object.keys(localStorage).some((k) => k.includes("scores")),
    hint: Array.from(document.querySelectorAll("div"))
      .map((e) => e.innerText?.trim())
      .find((t) => t && /存到本机|保存失败/.test(t) && t.length < 90),
  }));
  check(
    `保存落到本机、按钮瞬时回「已保存」（模式：${storageMode}）`,
    storageMode !== "unknown" && afterSave.stored && saveLabel === "已保存",
    `localStorage 有数据=${afterSave.stored}，捕捉到的按钮=${JSON.stringify(saveLabel)}`,
  );
  if (storageMode === "server") {
    check(
      "判成有后端但连不上时，如实说「存到本机」而不是假装发布成功",
      String(afterSave.hint).includes("存到本机"),
      `提示=${JSON.stringify(afterSave.hint)}`,
    );
  }

  await page.getByLabel("加载曲谱").first().click();
  await page.waitForTimeout(2200);
  const dialog = await page.evaluate(() => {
    const d = Array.from(document.querySelectorAll("div")).find(
      (x) => x.className.includes("fixed") && x.className.includes("inset"),
    );
    if (!d) return null;
    // 取整段文本，不限前 300 字符：列表项可能排在说明文字之后
    return {
      text: d.innerText,
      lists: d.querySelectorAll("button, [data-score-id]").length,
    };
  });
  check(
    "后端连不上时「加载」仍能打开并显示本机谱",
    dialog !== null && /本机|沧海|已保存/.test(dialog.text),
    dialog === null
      ? "对话框没打开"
      : `对话框未含本机谱，内容：${JSON.stringify(dialog.text.slice(0, 80))}`,
  );

  await page.close();
}

/**
 * 序列编排 → 「说人话」：验证**线上产物**里的 wasm 真的导出了 describe_arrangement。
 *
 * 为什么要真浏览器：这两句文案 2026-11-23 从 TS 搬进了 Rust（`describe.rs`），
 * 单测读的是仓库里的 `.wasm` 文件，验不到「静态导出产物 + basePath + 部署」这条
 * 链路；而这条链路上任何一环不对，页面都会静默少一句话（代码里是空串降级）——
 * 正好是「测试全绿但实际不可用」的典型形态。
 *
 * 顺带查静态产物里有没有 `taiyin_core.d.ts`：`wasm/` 与 `public/wasm/` 是两份拷贝，
 * 只更新一份就会出现「声明说导出、运行时没有」。
 */
async function seqArrange(browser) {
  console.log("\n=== 序列编排 · 说人话 ===");
  const page = await openPage(browser, {
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 翻译器 2026-11 从主页搬到了独立页面（commit b0b646a「一件功能一个页面」），
  // 还去主页找「简谱转减字」只会永远 timeout。
  await page.goto(`${BASE}/translate`, {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  await page.waitForTimeout(1500);

  // 产物层：用页面内 fetch，才走得通浏览器自己的代理设置
  const dts = await page.evaluate(async (url) => {
    const r = await fetch(url);
    return { ok: r.ok, status: r.status, text: r.ok ? await r.text() : "" };
  }, `${BASE}/wasm/taiyin_core.d.ts`);
  check(
    "静态产物里有 wasm 声明，且声明了 describe_arrangement / describe_phrases",
    dts.ok &&
      dts.text.includes("describe_arrangement") &&
      dts.text.includes("describe_phrases"),
    `HTTP ${dts.status}，${dts.text.length} 字节`,
  );

  try {
    await page
      .getByRole("button", { name: "序列", exact: true })
      .first()
      .click({ timeout: 8000 });
    await page.waitForTimeout(300);

    const ta = page.locator("textarea").first();
    await ta.fill("5 6 1 2 3 5 6 1 2 3");
    await page
      .getByRole("button", { name: "翻译", exact: true })
      .first()
      .click({ timeout: 8000 });
    // 翻译走 WASM，首次要等产物加载
    await page.waitForTimeout(1500);

    const arrangeBtn = page.getByRole("button", { name: "智能编排" }).first();
    check("翻译成功后出现「智能编排」按钮", (await arrangeBtn.count()) > 0);
    await arrangeBtn.click({ timeout: 8000 });
    await page.waitForTimeout(1200);

    const summary = await page.evaluate(() => {
      const el = document.querySelector("[data-arrange-summary]");
      return el ? (el.textContent ?? "").trim() : "";
    });
    check(
      "编排后给出「说人话」结论（文案由核心 Rust 提供）",
      /^(已编排：|已重排：|这条已经是最顺)/.test(summary),
      `实际：${JSON.stringify(summary)}`,
    );
  } catch (e) {
    check("序列编排交互可走通", false, String(e).split("\n")[0]);
  }

  check(
    "序列编排全过程无 JS 运行时错误",
    errors.length === 0,
    errors.join("; "),
  );
  await page.close();
}

/**
 * 撤销/重做与节拍器状态提示。
 *
 * 两处都是「按钮在、点了没反馈」的经典形态：
 * - 撤销/重做必须真的改回谱面（不是只亮一下按钮）；
 * - 节拍器开着时按钮文字要变——它是静音排练时才用的功能，
 *   光靠一点底色差异，用户没法确认它到底响没响。
 */
async function editingControls(browser) {
  console.log("\n=== 撤销 / 重做 / 节拍器 ===");
  const page = await openPage(browser, {
    viewport: { width: 1440, height: 1000 },
  });
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1800);

  await page.getByRole("button", { name: "先听一首" }).click();
  await page.waitForTimeout(2800);
  const count = () =>
    page.evaluate(() => document.querySelectorAll("[data-note-column]").length);
  const n0 = await count();

  // 删音按钮自防误删起只在编辑态出现：先点一个谱字进编辑，再删
  await page.locator("[data-note-column]").first().click();
  await page.waitForTimeout(400);
  await page.getByLabel("删除此音").first().click();
  await page.waitForTimeout(500);
  const n1 = await count();
  check("删除一个音后谱面少一个", n1 === n0 - 1, `${n0} → ${n1}`);

  await page.getByLabel("撤销").first().click();
  await page.waitForTimeout(500);
  check("撤销真的恢复谱面", (await count()) === n0);

  await page.getByLabel("重做").first().click();
  await page.waitForTimeout(500);
  check("重做真的再次生效", (await count()) === n1);

  // 节拍器：开着时文字必须变
  const stop = page.getByLabel("停止播放").first();
  if (await stop.count()) {
    await stop.click();
    await page.waitForTimeout(400);
  }
  const metro = page.getByLabel("启动节拍器").first();
  if (await metro.count()) {
    await metro.click();
    await page.waitForTimeout(900);
    const label = await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll("button")).find((x) =>
        /节拍/.test(x.textContent || ""),
      );
      return b?.textContent?.trim();
    });
    check(
      "节拍器开启后按钮文字有明确状态",
      typeof label === "string" && label !== "节拍",
      `实际文字：${JSON.stringify(label)}`,
    );
  }

  await page.close();
}

/** 移动端：触控目标 + 键盘是否在首屏附近。 */
async function mobile(browser) {
  console.log("\n=== 移动端 iPhone 13（390×664）===");
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  await ctx.addInitScript(() => {
    try { localStorage.setItem("taiyin-tour-done", "1"); } catch {}
  });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1800);

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  check("无横向溢出", overflow <= 1, `溢出 ${overflow}px`);

  // 触控目标：手指点得准的下界取 40px（44 是建议值，留一点容差）
  const small = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll(
      "button, [role=button], select",
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 40 || r.width < 40)
        bad.push(
          `${el.textContent?.trim().slice(0, 12)}(${Math.round(r.width)}×${Math.round(r.height)})`,
        );
    }
    return bad;
  });
  check(
    "可点元素高度 ≥ 40px",
    small.length === 0,
    `${small.length} 个偏小：${small.slice(0, 5).join("、")}`,
  );

  // 键盘可达：2026-12-28 全屏 hero 后键盘不在首屏，判据改成
  // 「hero 单主按钮一键把键盘滚进视口」——主操作一次点击可达。
  const cta = page.getByRole("button", { name: "开始打谱" });
  const ctaTop = await cta.evaluate((el) => el.getBoundingClientRect().top);
  await cta.click();
  await page.waitForTimeout(900);
  const keyboardInView = await page.evaluate(() => {
    const el = document.querySelector("#keyboard-area");
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top < window.innerHeight && r.bottom > 0;
  });
  check(
    `hero 主按钮一键直达减字键盘（ctaTop=${Math.round(ctaTop)}px）`,
    ctaTop < 664 && keyboardInView,
    "首屏没有可达的主操作，或点完键盘没进视口",
  );

  // 移动端也要能真的打出一个字
  await page.evaluate(() =>
    document.querySelector("#keyboard-area")?.scrollIntoView(),
  );
  await page.waitForTimeout(300);
  /*
   * 部件面板默认收起（2026-12-03），手机上同理：点选前先展开。
   * 只按标题定位这一个 details，与桌面分支同一判据。
   */
  await page.evaluate(() => {
    for (const d of document.querySelectorAll("#keyboard-area details")) {
      if (
        (d.querySelector("summary")?.textContent || "").includes("按部件点选")
      ) {
        d.open = true;
      }
    }
  });
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: "弦序 · 四", exact: true }).click();
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: "右手 · 勾", exact: true }).click();
  await page.waitForTimeout(300);
  const preview = await page.evaluate(
    () => document.querySelector(".w-28")?.innerText ?? "",
  );
  check(
    "移动端能打完一个字",
    preview.includes("散勾四"),
    `实际：${JSON.stringify(preview)}`,
  );

  await ctx.close();
}

/**
 * 子页面（/jianzipu、/zidian、/yuelun）。
 *
 * 它们是用户能直接从导航与搜索引擎进来的入口，但一直没有被任何自动化覆盖：
 * 单测测的是组件，`next build` 只验证「能预渲染」。实际打开会不会空白、
 * 会不会横向溢出、字典还能不能筛——全靠人点。
 *
 * 2026-11-18 实拍发现：字典卡的减字只有 30px，多部件字形（散勾三）比例失调、
 * 看起来像散架的三块。已提到 38px。
 */
async function subPages(browser) {
  console.log("\n=== 子页面 ===");
  const pages = [
    // H1 实际文案：/jianzipu →「古琴 · 指法谱 · 科普」，/zidian →「古琴 · 减字谱 · 字典」
    ["/jianzipu", "减字科普", "科普"],
    ["/zidian", "减字字典", "字典"],
    ["/yuelun", "乐论", "乐论"],
  ];

  for (const [path, name, mustContain] of pages) {
    const page = await openPage(browser, {
      viewport: { width: 1440, height: 1000 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}${path}`, {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    await page.waitForTimeout(1500);

    const m = await page.evaluate(() => ({
      textLen: document.body.innerText.length,
      h1: document.querySelector("h1")?.innerText ?? "",
      overflowX:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    }));

    check(
      `${name} 有实际内容（${m.textLen} 字）`,
      m.textLen > 300 && m.h1.includes(mustContain),
      `h1=${JSON.stringify(m.h1)} 正文=${m.textLen}`,
    );
    check(`${name} 无横向溢出`, m.overflowX <= 1, `溢出 ${m.overflowX}px`);
    check(`${name} 无 JS 错误`, errors.length === 0, errors.join("; "));

    /*
     * 「七弦琴」这个词必须能被找到。
     *
     * 2026-11-18 补：全站此前一次都没出现过它，而它正是很多人搜索时用的词。
     * 科普页现在有一节讲清源流（本来只叫「琴」，因胡琴/钢琴/月琴借用此字才加限定），
     * 这里守住它不被后续改稿删掉。
     */
    if (path === "/jianzipu") {
      const hasName = await page.evaluate(() =>
        /七弦琴/.test(document.body.innerText),
      );
      check("科普页讲清「七弦琴」名称源流", hasName);

      /*
       * 「弦数不是从来就固定的」这一点必须保留。
       *
       * 2026-11-18 补：很容易让人以为古琴自古七弦十三徽，但曾侯乙墓出的是
       * 十弦琴与五弦琴。这不只是知识点——它解释了本站为什么以七弦为基准
       * （减字谱成熟于七弦定型之后），删掉这段，那个前提就没交代了。
       */
      const hasEvolution = await page.evaluate(
        () =>
          /早期琴的形式和琴弦的多少，是没有一定的/.test(
            document.body.innerText,
          ) && /曾侯乙墓/.test(document.body.innerText),
      );
      check("科普页交代早期弦数不固定（曾侯乙十弦琴）", hasEvolution);

      /*
       * 「结构与发音原则古今无大变」——本工具成立的前提。
       *
       * 如果这条不成立，把千年前的老谱数字化就没有意义了：
       * 谱上写的「大九勾四」，今天照着弹得是那个音，才谈得上「变成能弹的曲子」。
       * 这段被删掉时，读者会失去理解整件事为什么可行的唯一线索。
       */
      const hasPrinciple = await page.evaluate(() =>
        /今琴的结构和发音原则，与古代没有很大的区别/.test(
          document.body.innerText,
        ),
      );
      check("科普页交代结构与发音原则古今一致", hasPrinciple);
    }

    // 字典页额外验一次筛选真的会变
    if (path === "/zidian") {
      const before = await page.evaluate(
        () => document.querySelectorAll('[data-testid="dict-grid"] > *').length,
      );
      const fy = page
        .getByRole("button", { name: "泛音", exact: true })
        .first();
      if (await fy.count()) {
        await fy.click();
        await page.waitForTimeout(1000);
        const after = await page.evaluate(
          () =>
            document.querySelectorAll('[data-testid="dict-grid"] > *').length,
        );
        check(
          `字典筛选「泛音」真的收窄结果（${before} → ${after}）`,
          after > 0 && after < before,
        );
      }
    }

    await page.close();
  }
}

/*
 * /translate 的三个录入页签必须两两互斥，且 MusicXML 入口真的进得去。
 *
 * 为什么放在浏览器而不是单测：2026-12-24 那版把「五线谱（MusicXML）」按钮的
 * `onClick` / `aria-selected` 复制粘贴成了 `"code"`，于是点它切到文本码面板——
 * 高亮跟着 `code` 走，页面看起来自洽，谁都不会怀疑。功能上线即隐形。
 * 另外键盘 Enter 触发 `click` 是浏览器的激活行为，jsdom 不合成它，
 * 所以「Tab 聚焦 + Enter 切页签」这一条只有在这里测才算数。
 */
async function translateTabs(browser) {
  console.log("\n=== 录入页签 · 三选互斥 ===");
  const page = await openPage(browser, { viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/translate`, {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  await page.waitForTimeout(1200);

  /* 三个面板各自的唯一锚点：一律用组件根上的 `data-testid`。
   *
   * 这里原先拿 `textarea` 当「简谱面板」的锚点，而「减字文本码」面板自己也有一个
   * 输入用的 `textarea`（`jianzi-code-import.tsx:118`）——于是切到第三个页签时
   * `jianpu=1`，闸门报「面板没互斥」，可真相是**锚点不唯一**。
   * 用 DOM 里唯一的东西做锚点，否则红的是量尺，不是页面。 */
  const visible = () =>
    page.evaluate(() => ({
      selected: Array.from(
        document.querySelectorAll('[role="tab"][aria-selected="true"]'),
      ).map((b) => (b.textContent ?? "").trim()),
      jianpu: document.querySelectorAll('[data-testid="jianpu-panel"]').length,
      musicxml: document.querySelectorAll('[data-testid="musicxml-panel"]').length,
      code: document.querySelectorAll('[data-testid="code-panel"]').length,
    }));

  const musicXmlLabel = "五线谱（MusicXML）（可用）";
  const names = ["简谱数字", musicXmlLabel, "减字文本码"];
  const wantKey = { "简谱数字": "jianpu", [musicXmlLabel]: "musicxml", "减字文本码": "code" };

  for (const name of names) {
    const tab = page.getByRole("tab", { name, exact: true }).first();
    let got;
    try {
      await tab.click({ timeout: 8000 });
      await page.waitForTimeout(500);
      got = await visible();
    } catch (e) {
      check(`页签「${name}」可点击`, false, String(e).split("\n")[0]);
      continue;
    }
    const key = wantKey[name];
    const others = Object.values(wantKey).filter((k) => k !== key);
    check(
      `点「${name}」→ 仅该页签选中`,
      got.selected.length === 1 && got.selected[0] === name,
      `选中：${JSON.stringify(got.selected)}`,
    );
    check(
      `点「${name}」→ 对应面板可见、另两个面板不在页面上`,
      got[key] > 0 && others.every((k) => got[k] === 0),
      `jianpu=${got.jianpu} musicxml=${got.musicxml} code=${got.code}`,
    );
  }

  // 键盘：聚焦到 MusicXML 页签后按 Enter，应当真的切过去（jsdom 测不到这件事）
  await page
    .getByRole("tab", { name: musicXmlLabel, exact: true })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const afterKey = await visible();
  check(
    "聚焦页签按 Enter 能切到 MusicXML 面板（键盘激活行为）",
    afterKey.musicxml > 0 && afterKey.jianpu === 0 && afterKey.code === 0,
    `jianpu=${afterKey.jianpu} musicxml=${afterKey.musicxml} code=${afterKey.code}`,
  );

  check("页签切换全程无 JS 运行时错误", errors.length === 0, errors.join("; "));
  await page.close();
}

/*
 * 本机代理：线上的 GitHub Pages 直连会直接拿不到响应（本项目实测 curl 恒 000），
 * 所以对着线上跑要带 SMOKE_PROXY=http://127.0.0.1:7890。
 * 同时 bypass 掉 localhost——本机冒烟不该被代理绕一圈。
 */
const PROXY = process.env.SMOKE_PROXY ?? "";
const browser = await chromium.launch(
  PROXY ? { proxy: { server: PROXY, bypass: "localhost,127.0.0.1" } } : {},
);
try {
  await desktop(browser);
  await seqArrange(browser);
  await translateTabs(browser);
  await editingControls(browser);
  await subPages(browser);
  await mobile(browser);
} finally {
  await browser.close();
}

console.log(
  failures.length === 0
    ? `\n全部通过（${checks} 条断言）：页面在实际浏览器里可渲染、可交互、可用。`
    : `\n${checks} 条断言中 ${failures.length} 项未通过：\n  - ${failures.join("\n  - ")}`,
);
process.exit(failures.length === 0 ? 0 : 1);
