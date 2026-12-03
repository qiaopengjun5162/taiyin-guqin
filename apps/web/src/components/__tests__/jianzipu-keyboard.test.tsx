/**
 * @vitest-environment jsdom
 *
 * 减字键盘交互测试。
 *
 * 这块之前覆盖率只有 24%，因为它是"纯交互壳"：逻辑分散在 useState + 点击回调里，
 * 单测只能靠模拟真实点击路径。这里按用户实际成谱的顺序走：
 * 选音色 → 选指法/徽位/弦序 → 确认 → 校验吐出的 NoteColumn。
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  beforeAll,
} from "vitest";
import { render, fireEvent, screen, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JianzipuKeyboard } from "../jianzipu-keyboard";
import { __resetCustomJianziForTests } from "@/lib/custom-jianzi";
import type { NoteColumn } from "@/lib/types";

/**
 * 连打文法已迁进 Rust（WASM），组件测试必须装载**真实产物**，
 * 否则连打路径测到的只是「引擎未就绪」的降级分支。这里把 fetch 指向仓库里的
 * `wasm/taiyin_core_bg.wasm`，与生产走同一条加载路径。
 */
beforeAll(async () => {
  const bytes = readFileSync(
    resolve(__dirname, "../../../wasm/taiyin_core_bg.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("taiyin_core_bg.wasm")) {
        return new Response(bytes, {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
  const { initWasmSync } = await import("@/lib/taiyin-wasm");
  await initWasmSync();
});

/** 按分区标题定位按键组（同名文案如"散"在音色/节奏里各有一个，不能全局找）。 */
function section(container: HTMLElement, label: string): HTMLElement {
  const p = Array.from(container.querySelectorAll("p")).find(
    (el) => el.textContent === label,
  );
  if (!p?.parentElement) throw new Error(`未找到分区「${label}」`);
  return p.parentElement;
}

/**
 * 在分区里找一个按键。
 *
 * 两级匹配，顺序重要：
 * 1. **先找文字完全相同的**——这是绝大多数分区的唯一形态（音色「散」、弦序「五」）。
 * 2. 找不到再退回 `startsWith`：右手一组的按钮现在显示「字形 + 读音」两行
 *    （勹 / 勾），`textContent` 拼起来是「勹勾」。行为没变，按钮的取值仍是字形，
 *    多出来的只是给人看的读音（2026-11-18 加的，因为「勹」这种偏旁没人认得出）。
 *
 * 不能只用 startsWith：八度分区的「高」（含读音「··」）会先被更长的「··」抢走，
 * 造成「点高音却选中了别的」这种假失败。
 */
function option(
  container: HTMLElement,
  label: string,
  name: string,
): HTMLElement {
  const buttons = Array.from(
    section(container, label).querySelectorAll("button"),
  );
  const exact = buttons.find((b) => (b.textContent ?? "") === name);
  const prefixed = buttons.find((b) => (b.textContent ?? "").startsWith(name));
  const btn = exact ?? prefixed;
  if (!btn) throw new Error(`分区「${label}」内没有按钮「${name}」`);
  return btn;
}

/** 点选分区内的一个按键。 */
function pick(container: HTMLElement, label: string, name: string) {
  fireEvent.click(option(container, label, name));
}

const confirmBtn = () =>
  screen.getByRole("button", { name: /^(确认|更新)$/ }) as HTMLButtonElement;

describe("JianzipuKeyboard", () => {
  it("初始为散音，只要求右手指法与弦序", () => {
    const { container } = render(<JianzipuKeyboard />);

    expect(container.textContent).toContain("还需要：点下面的");
    expect(container.textContent).toContain("右手指法");
    expect(confirmBtn().disabled).toBe(true);

    // 散音（空弦）不存在左手/徽分，这三组不该出现
    expect(() => section(container, "左手")).toThrow();
    expect(() => section(container, "徽位")).toThrow();
    expect(() => section(container, "分")).toThrow();

    // 部件面板默认收起：首屏只留音色 + 输入框，不把人埋进四十多个按键
    const panel = screen
      .getByText(/按部件点选/)
      .closest("details") as HTMLDetailsElement;
    expect(panel.open).toBe(false);
  });

  it("选齐右手与弦序后可以确认，并吐出完整 NoteColumn", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "右手", "勹");
    pick(container, "弦序", "五");

    expect(container.textContent).not.toContain("还需要：");
    const confirm = confirmBtn();
    expect(confirm.disabled).toBe(false);

    fireEvent.click(confirm);

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi).toEqual({
      toneType: "散",
      rhythmMode: null,
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "五",
    });
    expect(note.duration).toBe("四分");
    expect(note.jianpuNumber).toBeNull();
    expect(note.jianpuOctave).toBe("");
    expect(note.jianpuDot).toBe(false);
    expect(typeof note.id).toBe("string");
    expect(note.id.length).toBeGreaterThan(0);
  });

  it("确认后清空左右手与徽分，但保留音色语境", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    fireEvent.click(confirmBtn());

    expect(container.textContent).toContain("还需要：点下面的");
    expect(container.textContent).toContain("右手指法");
    expect(confirmBtn().disabled).toBe(true);
    // 音色仍是散，选中态保留
    expect(option(container, "音色", "散").className).toContain("bg-amber-700");
  });

  it("走手音只在按音出现，选了绰会随谱字吐出 slide", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    // 散音没有左手可滑，不给这一栏
    expect(() => section(container, "走手音")).toThrow();

    pick(container, "音色", "按");
    // 泛音是虚按徽位取泛音，一滑就脱离节点，也不给
    pick(container, "音色", "泛");
    expect(() => section(container, "走手音")).toThrow();

    pick(container, "音色", "按");
    pick(container, "左手", "大");
    pick(container, "徽位", "九");
    pick(container, "分", "六分");
    pick(container, "走手音", "绰");
    pick(container, "右手", "勹");
    pick(container, "弦序", "四");

    fireEvent.click(confirmBtn());
    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.slide).toBe("绰");
    expect(note.jianzi.hui).toBe("九");
    expect(note.jianzi.fen).toBe("六分");
  });

  it("从按音改判成泛音时，走手音会被清掉（不能留下弹不出的标记）", () => {
    const { container } = render(<JianzipuKeyboard />);

    pick(container, "音色", "按");
    pick(container, "走手音", "注");
    expect(option(container, "走手音", "注").className).toContain(
      "bg-amber-700",
    );

    pick(container, "音色", "泛");
    pick(container, "音色", "按");
    // 回到按音时不该还留着「注」
    expect(option(container, "走手音", "注").className).not.toContain(
      "bg-amber-700",
    );
  });

  // 急 与绰/注 共用字体里的同一个槽位，但读法不同：界面分「走手音」「弹法」两组，
  // 数据上是同一个 slide 字段，所以选「急」会把「绰」顶掉。
  it("「弹法」只有急一个键，选了会写入 slide 并顶掉走手音", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    expect(() => section(container, "弹法")).toThrow();

    pick(container, "音色", "按");
    const urgentGroup = section(container, "弹法");
    expect(urgentGroup.querySelectorAll("button")).toHaveLength(1);

    pick(container, "走手音", "绰");
    pick(container, "弹法", "急");
    // 同一个槽位，互斥：绰 被顶掉
    expect(option(container, "走手音", "绰").className).not.toContain(
      "bg-amber-700",
    );
    expect(option(container, "弹法", "急").className).toContain("bg-amber-700");

    pick(container, "左手", "大");
    pick(container, "徽位", "九");
    pick(container, "右手", "勹");
    pick(container, "弦序", "四");
    fireEvent.click(confirmBtn());

    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.slide).toBe("急");
  });

  it("再次点击已选按键等于取消选择", () => {
    const { container } = render(<JianzipuKeyboard />);

    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    expect(confirmBtn().disabled).toBe(false);

    pick(container, "右手", "勹");
    expect(confirmBtn().disabled).toBe(true);
    expect(container.textContent).toContain("还需要：点下面的");
    expect(container.textContent).toContain("右手指法");
  });

  it("切到按音后补齐左手/徽位/分四项要求", () => {
    const { container } = render(<JianzipuKeyboard />);

    pick(container, "音色", "按");

    expect(section(container, "左手")).toBeTruthy();
    expect(section(container, "徽位")).toBeTruthy();
    expect(section(container, "分")).toBeTruthy();
    expect(container.textContent).toContain("还需要：点下面的");
  });

  it("从按音切回散音会清掉左手指法与徽分", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "音色", "按");
    pick(container, "左手", "大");
    pick(container, "徽位", "九");
    pick(container, "分", "三分");
    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    expect(confirmBtn().disabled).toBe(false);

    // 切回散音：右手指法和弦序还在，所以仍可确认，但左手三项必须清空
    pick(container, "音色", "散");
    fireEvent.click(confirmBtn());

    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.toneType).toBe("散");
    expect(note.jianzi.leftFinger).toBeNull();
    expect(note.jianzi.hui).toBeNull();
    expect(note.jianzi.fen).toBeNull();
    expect(note.jianzi.rightAction).toBe("勹");
  });

  it("按音可以录入完整四要素", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "音色", "按");
    pick(container, "左手", "大");
    pick(container, "徽位", "九");
    pick(container, "分", "三分");
    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    fireEvent.click(confirmBtn());

    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi).toEqual({
      toneType: "按",
      rhythmMode: null,
      leftFinger: "大",
      hui: "九",
      fen: "三分",
      slide: null,
      rightAction: "勹",
      stringNumber: "五",
    });
  });

  it("乐理与指法同屏：简谱、八度、附点、时值都能设", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "简谱", "3");
    pick(container, "八度", "高");
    fireEvent.click(screen.getByRole("button", { name: "— 关闭" }));
    pick(container, "时值", "八分");

    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    fireEvent.click(confirmBtn());

    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianpuNumber).toBe("3");
    expect(note.jianpuOctave).toBe("·");
    expect(note.jianpuDot).toBe(true);
    expect(note.duration).toBe("八分");
  });

  it("八度再点一次回到中音", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "八度", "高");
    pick(container, "八度", "高");

    pick(container, "右手", "勹");
    pick(container, "弦序", "五");
    fireEvent.click(confirmBtn());

    expect((onAppend.mock.calls[0][0] as NoteColumn).jianpuOctave).toBe("");
  });

  it("编辑模式：按钮为「更新」、保留原 id、重置回到原值", () => {
    const onAppend = vi.fn();
    const original: NoteColumn = {
      id: "fixed-id",
      jianpuNumber: "5",
      jianpuOctave: ",",
      jianpuDot: true,
      duration: "八分",
      jianzi: {
        toneType: "散",
        rhythmMode: "板",
        leftFinger: null,
        hui: null,
        fen: null,
        slide: null,
        rightAction: "勹",
        stringNumber: "五",
      },
    };
    const { container } = render(
      <JianzipuKeyboard onAppend={onAppend} defaultNote={original} />,
    );

    const update = screen.getByRole("button", {
      name: "更新",
    }) as HTMLButtonElement;
    expect(update.disabled).toBe(false);

    // 改一处再重置，应恢复原值
    pick(container, "弦序", "一");
    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    fireEvent.click(update);

    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.id).toBe("fixed-id");
    expect(note.jianzi.stringNumber).toBe("五");
    expect(note.jianzi.rhythmMode).toBe("板");
    expect(note.jianpuNumber).toBe("5");
    expect(note.jianpuOctave).toBe(",");
    expect(note.jianpuDot).toBe(true);
    expect(note.duration).toBe("八分");
  });

  it("编辑模式把原字预填进输入框（改的时候看得见改的是什么）", () => {
    const original: NoteColumn = {
      id: "x",
      jianpuNumber: null,
      jianpuOctave: "",
      jianpuDot: false,
      duration: "四分",
      jianzi: {
        toneType: "散",
        rhythmMode: null,
        leftFinger: null,
        hui: null,
        fen: null,
        slide: null,
        rightAction: "勹",
        stringNumber: "五",
      },
    };
    const { container } = render(<JianzipuKeyboard defaultNote={original} />);

    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("散勾五");
  });

  // 汉字是「这个框还认的另一种写法」，不是另一个模式：同一个框、同一个回车。
  it("汉字写法进同一个框：不自动成字，回车才入谱", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    const input = container.querySelector("input") as HTMLInputElement;

    // 手写句子里到处都是「大」这种不完整的字，不能打满即成字
    fireEvent.change(input, { target: { value: "散勾五" } });
    expect(onAppend).not.toHaveBeenCalled();
    expect(input.value).toBe("散勾五");

    fireEvent.keyDown(input, { key: "Enter" });

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.toneType).toBe("散");
    expect(note.jianzi.rightAction).toBe("勾");
    expect(note.jianzi.stringNumber).toBe("五");
    expect(input.value).toBe("");
  });

  // 打字打谱最怕「回车没反应」：读不懂要说话，别静默丢弃。
  it("汉字写不全时不当场入谱，回车说清楚该写成什么样", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    const input = container.querySelector("input") as HTMLInputElement;

    // 缺弦序：parseJianziText 拿不到完整状态，不会返回半残对象
    fireEvent.change(input, { target: { value: "大九勾" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onAppend).not.toHaveBeenCalled();
    expect(container.textContent).toContain("这个谱字还没写全");
    // 输入保留：让人在原串上补，而不是重敲一遍
    expect(input.value).toBe("大九勾");
  });

  it("缩写没打满就回车，指出下一个该打哪个槽位", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "音色", "按");
    const input = container.querySelector("input") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "djg" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onAppend).not.toHaveBeenCalled();
    expect(container.textContent).toContain("还差：");
    expect(container.textContent).toContain("弦序");
  });

  it("输入为空时「入谱」禁用", () => {
    render(<JianzipuKeyboard />);

    const submit = screen.getByRole("button", {
      name: "入谱",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  // ── 缩写直打（它已经不是一个模式，就是这个框的默认行为）──

  it("散音打 g4 自动成「勾四」并清空输入", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "g4" } });

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.toneType).toBe("散");
    expect(note.jianzi.rightAction).toBe("勹");
    expect(note.jianzi.stringNumber).toBe("四");
    expect(input.value).toBe("");
  });

  it("按音打 djg4 成「大九勾四」，未打满前不成字", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    pick(container, "音色", "按");

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "djg" } });
    expect(onAppend).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "djg4" } });
    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = onAppend.mock.calls[0][0] as NoteColumn;
    expect(note.jianzi.toneType).toBe("按");
    expect(note.jianzi.leftFinger).toBe("大");
    expect(note.jianzi.hui).toBe("九");
    expect(note.jianzi.rightAction).toBe("勹");
    expect(note.jianzi.stringNumber).toBe("四");
  });

  it("Esc 清空当前未完成的输入", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "dj" } });
    expect(input.value).toBe("dj");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(onAppend).not.toHaveBeenCalled();
  });
});

/**
 * 轻用场景闭环：最快的录字方式是缩写直打，而它「打满即入谱、输入框立刻清空」。
 * 若「我的减字」拿不到刚打完的那个字，「敲一个字 → 存成 PNG 贴笔记」这条路就是断的，
 * 对外文案也会变成虚假宣传。
 */
describe("JianzipuKeyboard · 存图闭环", () => {
  // __reset... 会通知 useSyncExternalStore 的订阅者，组件还挂载时要用 act 包住，
  // 否则 React 报「update was not wrapped in act」的噪声（不影响断言，但会污染输出）。
  beforeEach(() => {
    act(() => {
      window.localStorage.clear();
      __resetCustomJianziForTests();
    });
  });

  afterEach(() => {
    act(() => {
      window.localStorage.clear();
      __resetCustomJianziForTests();
    });
  });

  it("「我的减字」在部件面板里，刚打完的字能存成图 / 矢", () => {
    const { container } = render(<JianzipuKeyboard />);

    // 它原本占着录入区一整块版面；现在跟着「正在拼的那个字」进了面板，
    // 首屏看不见，要存时一展开就在手边。
    expect(screen.getByText(/我的减字/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "存为常用" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "g4" } });

    // 打满即入谱、输入框清空，但那个字必须留在「我的减字」里，
    // 否则「存为常用」永远点不动
    expect(
      (screen.getByRole("button", { name: "存为常用" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "存为常用" }));

    expect(screen.getByRole("button", { name: /存为图片/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /存为矢量图/ })).toBeTruthy();
  });

  it("上手引导只有一句示例，不摆术语表", () => {
    render(<JianzipuKeyboard />);

    /*
     * 这条闸门守的是「空闲态只许说一句话」。2026-12-03 把这句话换掉之后，
     * 断言跟着换，并且**加严**：旧文案里的五个术语（书写顺序 / 自动成字 /
     * s·f·a / 分位 / 裸数字）现在必须一个都不在空闲态出现，只能在折起的速查里。
     */
    expect(
      screen.getByText(/汉字或缩写都行：大九勾四，也可以打 djg4/),
    ).toBeTruthy();
    expect(screen.queryByText(/按书写顺序打/)).toBeNull();
    expect(screen.queryByText(/分位要带 f/)).toBeNull();
    expect(screen.queryByText(/裸数字是徽位/)).toBeNull();
    // 两个例子就在占位符里：缩写与汉字各一个，不会歧义「到底用哪个」
    expect(
      screen.getByPlaceholderText("例：g4 · d9g4 · 大九勾四"),
    ).toBeTruthy();
    // 完整规则仍可查，但不挤在首屏
    expect(screen.getByText(/写法速查/)).toBeTruthy();
    expect(screen.queryByText(/连打速查表/)).toBeNull();
  });
});

describe("吟猱族分组（字体挂字尾的 18 个记号）", () => {
  it("按音下才有「吟猱」组，18 个键，选一个会写入 slide", () => {
    const onAppend = vi.fn();
    const { container } = render(<JianzipuKeyboard onAppend={onAppend} />);

    expect(() => section(container, "吟猱")).toThrow();
    pick(container, "音色", "按");
    const group = section(container, "吟猱");
    expect(group.querySelectorAll("button")).toHaveLength(18);

    pick(container, "吟猱", "细吟");
    expect(option(container, "吟猱", "细吟").className).toContain(
      "bg-amber-700",
    );
    pick(container, "左手", "大");
    pick(container, "徽位", "九");
    pick(container, "右手", "勹");
    pick(container, "弦序", "四");
    fireEvent.click(confirmBtn());

    expect((onAppend.mock.calls[0][0] as NoteColumn).jianzi.slide).toBe("细吟");
  });

  it("三组互斥：吟猱顶掉走手音，弹法又顶掉吟猱", () => {
    const { container } = render(<JianzipuKeyboard />);
    pick(container, "音色", "按");

    pick(container, "走手音", "绰");
    pick(container, "吟猱", "定猱");
    expect(option(container, "走手音", "绰").className).not.toContain(
      "bg-amber-700",
    );
    expect(option(container, "吟猱", "定猱").className).toContain(
      "bg-amber-700",
    );

    pick(container, "弹法", "急");
    expect(option(container, "吟猱", "定猱").className).not.toContain(
      "bg-amber-700",
    );
    expect(option(container, "弹法", "急").className).toContain("bg-amber-700");
  });
});
