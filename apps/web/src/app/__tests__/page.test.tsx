import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  beforeAll,
} from "vitest";
import { loadRealWasm } from "../../lib/__tests__/load-wasm";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";

// 主页面会用到后端（保存/加载/翻译/识别）。这里整体替身，测试只关心
// 「页面能不能正常挂载、初始状态对不对、交互有没有接上线」。
vi.mock("@/lib/api", () => ({
  listScores: vi.fn().mockResolvedValue([]),
  createScore: vi.fn(),
  getScore: vi.fn(),
  updateScore: vi.fn(),
  deleteScore: vi.fn(),
  selectCandidates: vi.fn(),
  recognizeJianzi: vi.fn(),
  recognizeJianziSheet: vi.fn(),
  scoreStorageMode: () => "server",
  ApiError: class ApiError extends Error {},
}));

// 音频合成涉及 AudioContext，jsdom 没有实现；替身掉，避免挂载即崩。
vi.mock("@/lib/audio-export", () => ({
  renderScoreToBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
  downloadWav: vi.fn(),
}));

// WASM 胶水由 CI 在测试前构建；本地裸跑时不存在。这条冒烟测的是 React 接线，
// 不是 WASM 逻辑，所以整体替身掉（真 WASM 由 verify-wasm.mjs 与集成测试守）。
/*
 * 用 `importOriginal` 保留真实模块：`loadRealWasm` 要调 `initWasmSync`，
 * 整个替身掉会让它变成 undefined（音高推算一迁进 Rust，这条链就断了）。
 * 只覆盖本文件真正需要替身的那几个导出。
 */
vi.mock("@/lib/taiyin-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/taiyin-wasm")>();
  return {
    ...actual,
    getWasmLoadState: () => "ready",
    getWasmLoadError: () => null,
    initWasm: vi.fn().mockResolvedValue(undefined),
    useWasmInit: () => ({ state: "ready", error: null }),
    translateJianpuToJianzi: vi.fn(),
    translateJianpuSequenceToJianzi: vi.fn(),
    splitPhrases: vi.fn().mockResolvedValue([]),
  };
});

import Home from "@/app/page";

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 音高推算已迁进 Rust，薄壳在引擎未就绪时返回 null——必须装载真实产物。 */
beforeAll(loadRealWasm);

describe("Home（主页面冒烟）", () => {
  it("mounts and renders the brand, subtitle and core controls", () => {
    render(<Home />);

    expect(screen.getByText("太音")).toBeTruthy();
    expect(screen.getByText("太音 · 古琴打谱")).toBeTruthy();
    expect(screen.getByText("把看不懂的老谱，变成能弹的曲子")).toBeTruthy();
    // 核心控件是「能用」的最小证据：没有播放/节拍器/BPM，页面就只是张图。
    expect(screen.getByLabelText("播放")).toBeTruthy();
    expect(screen.getByLabelText("启动节拍器")).toBeTruthy();
    expect(screen.getByLabelText("播放速度（BPM）")).toBeTruthy();
  });

  it("你的纸一开始是空的，旁边摆着一张只读样品；载入后样品收起", async () => {
    const { container } = render(<Home />);

    /*
     * 2026-12-03 改口径：「空谱」指的是**你的纸**（`#score-area`）里没有音符，
     * 而不是页面上一个谱字都看不到。首屏现在摆着一张只读样品（只读 = 不传回调 +
     * `inert`），它长在 `#score-area` 外面，所以导出、撤销、存草稿、删除
     * 全都不会碰到它。
     */
    const paper = container.querySelector("#score-area")!;
    expect(paper.querySelectorAll("[data-note-column]")).toHaveLength(0);
    // 样品确实在页面上（否则上面那条就成了空断言）
    expect(
      container.querySelectorAll("[data-note-column]").length,
    ).toBeGreaterThan(0);

    // 示例的唯一入口是工具栏下拉（2026-12-03 删掉了卡片上那行示例按钮）。
    fireEvent.change(screen.getByLabelText("加载示例"), {
      target: { value: "canghaixiaoxiao" },
    });
    await waitFor(() => {
      expect(
        paper.querySelectorAll("[data-note-column]").length,
      ).toBeGreaterThan(0);
    });
  });

  it("reveals the export options only when the score has notes, and they toggle", async () => {
    render(<Home />);

    // 空谱时导出选项隐藏（避免导出空文件）
    expect(screen.queryByLabelText("导出音频时包含 2 小节预备拍")).toBeNull();

    fireEvent.change(screen.getByLabelText("加载示例"), {
      target: { value: "canghaixiaoxiao" },
    });
    const prepend = await waitFor(() => {
      const el = screen.getByLabelText(
        "导出音频时包含 2 小节预备拍",
      ) as HTMLInputElement;
      expect(el).not.toBeNull();
      return el;
    });
    expect(prepend.checked).toBe(true);
    fireEvent.click(prepend);
    expect(prepend.checked).toBe(false);
  });

  it("keeps the play button in the idle state on mount", () => {
    render(<Home />);

    expect(screen.getByLabelText("播放")).toBeTruthy();
    expect(screen.queryByLabelText("停止播放")).toBeNull();
  });

  it("空谱的引导：全屏 hero 单主按钮 + 一张只读样品，载入后收起", async () => {
    /*
     * 2026-11-29：引导从「谱面上方一张独立卡 + 谱面里又一组示例按钮」
     * 合并进**纸面本身**——同一功能两份入口，正是首屏很吵的来源。
     *
     * 2026-12-03：纸面从「一句话 + 拆字标本」换成一张**只读样品谱**。
     * 拆字讲解没删，收进下面那个折叠——首屏该摆成品，解释留给人自己点。
     */
    const { container } = render(<Home />);

    // 页面主标题与一句话定位（只在 H1 里出现一次）
    expect(
      screen.getByRole("heading", { level: 1, name: "太音 · 古琴打谱" }),
    ).toBeTruthy();
    expect(screen.getByText("把看不懂的老谱，变成能弹的曲子")).toBeTruthy();

    // 样品在纸**外**：#score-area 是导出的根，别人的曲子不能混进去
    const paper = container.querySelector("#score-area");
    expect(paper).not.toBeNull();
    expect(paper!.querySelectorAll("[data-note-column]")).toHaveLength(0);
    expect(container.textContent).toContain("示例 ·《沧海一声笑（片段）》");
    expect(screen.queryByRole("region", { name: "开始使用" })).toBeNull();

    expect(screen.getByRole("button", { name: "先听一首" })).toBeTruthy();
    // 「开始打谱」只在全屏 hero 里出现一次（单主按钮），纸面上不再重复
    const startButtons = screen.getAllByRole("button", { name: "开始打谱" });
    expect(startButtons).toHaveLength(1);
    expect(startButtons[0].closest(".ty-hero")).not.toBeNull();
    // 深入说明折起来，不占首屏
    expect(screen.getByText("第一次用？看这几行")).toBeTruthy();
    // 录入引导指向可见的录入框；部件点选默认折叠，必须把「展开」说出来，
    // 不能写「下面键盘点几下」让用户去找一个收起来的控件
    expect(container.textContent).toContain("在框里打缩写");
    expect(container.textContent).toContain("展开录入框下方的「按部件点选」");
    expect(container.textContent).not.toContain("下面键盘点几下");
    // 「打谱」两义必须当场说破（ADR-0004 / pitch 2.1）：琴人问「你替谁做判断」，
    // 软件用户问「能不能出 PDF」。两句都在，别只在文档里说。
    expect(screen.getByText(/琴人说的打谱，是对着古谱考订版本/)).toBeTruthy();
    expect(screen.getByText("不替你做判断")).toBeTruthy();
    expect(screen.getByText(/也不是记谱排版软件/)).toBeTruthy();

    // 「先听一首」载入示例并自动出声；载入后引导收起，纸面变成谱
    fireEvent.click(screen.getByRole("button", { name: "先听一首" }));
    await waitFor(() => {
      expect(container.textContent).not.toContain(
        "示例 ·《沧海一声笑（片段）》",
      );
      expect(
        paper!.querySelectorAll("[data-note-column]").length,
      ).toBeGreaterThan(0);
    });
  });

  it("「先听一首」真的起播，不是只把谱摆出来", async () => {
    // 走查抓到的断点：按钮叫「先听一首」，点完却只有谱面、播放键还停在「播放」。
    // 这里给个假音频设备，断言点一次就进入播放态并真的排程了声音。
    const start = vi.fn();
    class FakeAudioContext {
      sampleRate = 44100;
      currentTime = 0;
      state: AudioContextState = "running";
      destination = {};
      createBuffer(_ch: number, len: number) {
        return {
          getChannelData: () => new Float32Array(len),
        } as unknown as AudioBuffer;
      }
      createBufferSource() {
        return {
          buffer: null,
          connect: vi.fn(),
          start,
          stop: vi.fn(),
        } as unknown as AudioBufferSourceNode;
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);

    const { container } = render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "先听一首" }));
    await waitFor(() => expect(screen.getByLabelText("停止播放")).toBeTruthy());
    expect(start).toHaveBeenCalled();
    // 谱面区内要有就地反馈：正在播放指示 + 停止按钮（控制台在下面一屏，
    // 只靠它等于点了没反馈）。状态条在导出根之外，截图不带它。
    const status = container.querySelector("[data-playing-status]");
    expect(status).not.toBeNull();
    expect(status!.textContent).toContain("正在播放");
    expect(container.querySelector("#score-area")!.contains(status)).toBe(
      false,
    );
    fireEvent.click(screen.getByLabelText("停止播放（谱面区）"));
    await waitFor(() =>
      expect(container.querySelector("[data-playing-status]")).toBeNull(),
    );
    expect(screen.getByLabelText("播放")).toBeTruthy();
  });

  it("单字引导卡已移除，敲单字的能力仍在键盘区", () => {
    const { container } = render(<Home />);
    expect(screen.queryByText("只想记一个字？不必打整首谱")).toBeNull();
    expect(container.querySelector("#keyboard-area")).not.toBeNull();
    // 顶部换成功能导航，跨页去「简谱转减字」等单功能页
    expect(screen.getByRole("navigation", { name: "功能导航" })).toBeTruthy();
  });

  it("轻用引导卡在整谱导出靶子之外", () => {
    const { container } = render(<Home />);
    const scoreArea = container.querySelector("#score-area");
    expect(scoreArea).not.toBeNull();
    expect(
      scoreArea?.querySelector('section[aria-label="只想记一个字"]'),
    ).toBeNull();
  });
});
