import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { FeedbackLauncher } from "@/components/feedback-launcher";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { toJpeg } from "html-to-image";
import { submitFeedback, ApiError } from "@/lib/api";

/*
 * 两张替身：
 * - `html-to-image` 要真去栅格化 DOM，jsdom 做不到（没有布局引擎），只能替身；
 * - `submitFeedback` 是网络出口，真发出去会让测试依赖后端。
 * 都只替身这两个，其余 api 成员保留真实实现（弹窗自己只用这一个）。
 */
vi.mock("html-to-image", () => ({ toJpeg: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, submitFeedback: vi.fn() };
});

// ─────────────────────────────────────────────────────────────
// 反馈弹窗必须挂在 document.body 上，不能留在触发它的元素里。
//
// 背景（真机上出过的错）：顶栏是 `sticky` + `backdrop-blur`。backdrop-filter
// 会让元素成为 `position: fixed` 后代的包含块，于是弹窗的 `inset-0` 量的是
// 那条 54px 高的导航条——整块面板被推到屏幕上方 300 多像素、z-index 也被关在
// 顶栏的层叠上下文里，关闭按钮永远点不到。
//
// jsdom 不算布局，测不出「偏移了多少」，但测得出「DOM 上挂在哪」——那正是这个
// bug 的根因。页面在 1440px 宽的桌面浏览器里看起来「差不多能点」，所以只靠
// 肉眼点一遍很容易漏掉。
// ─────────────────────────────────────────────────────────────

afterEach(cleanup);

describe("反馈弹窗的挂载位置", () => {
  it("从顶栏打开时，弹窗是 body 的直接子节点而不是留在 header 里", () => {
    const { container } = render(
      <header className="sticky backdrop-blur">
        <FeedbackLauncher />
      </header>,
    );

    fireEvent.click(screen.getByRole("button", { name: "反馈" }));

    const dialog = screen.getByRole("dialog");
    expect(document.body.contains(dialog)).toBe(true);
    // 关键断言：不在 header 的子树里
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(dialog.closest("header")).toBeNull();
  });

  it("弹窗里的字段可交互（不是只挂在错误位置上的空壳）", () => {
    render(<FeedbackDialog onClose={() => {}} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────
// 以下验「点下去之后会发生什么」。这是这一翼真正的正文：
// 客户端校验、现场信息拼装、成功回执、发不出去时的兜底（复制/重试/邮件）。
// 上面两条只盖到「它挂在哪儿」。
// ─────────────────────────────────────────────────────────────

describe("反馈提交流程", () => {
  const submit = vi.mocked(submitFeedback);
  const toJpegMock = vi.mocked(toJpeg);

  beforeEach(() => {
    submit.mockReset();
    toJpegMock.mockReset();
    toJpegMock.mockResolvedValue("data:image/jpeg;base64,AAA");
    // capturePage 等两帧再截图；同步执行才能用 await 接住，不必调假定时器
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  function write(text: string) {
    fireEvent.change(screen.getByLabelText("具体说说"), {
      target: { value: text },
    });
  }

  it("太短不提交：先拦下，不惊动后端", () => {
    render(<FeedbackDialog onClose={() => {}} />);
    write("抢");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(screen.getByRole("alert").textContent).toContain("先写两句");
    expect(submit).not.toHaveBeenCalled();
  });

  it("超长也不提交，并说清楚超了几个字", () => {
    render(<FeedbackDialog onClose={() => {}} />);
    // maxLength 挡不住粘贴外的程序赋值，所以客户端还得自己判一次
    write("啊".repeat(2005));
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(screen.getByRole("alert").textContent).toContain("已经超出 5 个");
    expect(submit).not.toHaveBeenCalled();
  });

  it("成功：带上现场信息提交，成功后换成回执", async () => {
    submit.mockResolvedValue({ id: "f1", created_at: "2026-12-03T00:00:00Z" });
    render(<FeedbackDialog onClose={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "内容有误" }));
    write("  第七段：平沙落雁的吟猱写错了  ");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByText(/收到了/)).toBeTruthy());

    const payload = submit.mock.calls[0][0];
    expect(payload.kind).toBe("content");
    // 正文去首尾空白：否则后端的「不少于 4 字」会被空白撑过去
    expect(payload.message).toBe("第七段：平沙落雁的吟猱写错了");
    expect(payload.contact).toBeUndefined();
    // 现场信息：用户没填，但页面、语言、窗口尺寸这些必须自动带上
    expect(payload.route).toBeTypeOf("string");
    expect(payload.locale).toBeTypeOf("string");
    expect(payload.viewport).toContain("x");
    expect(payload.context.wasmReady).toBeTypeOf("boolean");
    expect(Array.isArray(payload.context.consoleErrors)).toBe(true);
    // 没勾截图就不带
    expect(payload.screenshot).toBeUndefined();
  });

  it("没配后端（status 0）：兜底面板 + 指向前端版本的文案 + 可复制的完整报告", async () => {
    submit.mockRejectedValue(new ApiError("没有后端", 0));
    render(<FeedbackDialog onClose={() => {}} />);

    write("第七段还是抢");
    fireEvent.change(screen.getByLabelText("联系方式（可选）"), {
      target: { value: "qin@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByText("后端连不上，反馈没发出去")).toBeTruthy());
    // 与「网络抖了」区分：这是这个版本根本发不出去
    expect(screen.getByRole("alert").textContent).toContain("纯前端版本");

    const report = document.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    expect(report?.value).toContain("[Taiyin feedback] bug");
    expect(report?.value).toContain("--- diagnostics ---");
    expect(report?.value).toContain("route:");
    // 联系方式填了就要带上，否则修好了也找不到人
    expect(report?.value).toContain("contact: qin@example.com");
  });

  it("复制成功显示「已复制」；剪贴板被拒时退化为自动选中", async () => {
    submit.mockRejectedValue(new Error("超时"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<FeedbackDialog onClose={() => {}} />);
    write("导出的谱少了一行");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "复制报告" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "复制报告" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "已复制" })).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("导出的谱少了一行"));

    // 非安全上下文 / 无权限：不能让用户两手空空
    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "已复制" }));
    const report = document.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    await waitFor(() => expect(report!.selectionEnd).toBe(report!.value.length));
  });

  it("非 0 状态（断网/500）也进兜底，但文案保留真实原因", async () => {
    submit.mockRejectedValue(new Error("请求超时（15s）"));
    render(<FeedbackDialog onClose={() => {}} />);
    write("播放到第 4 句就停了");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("请求超时（15s）"));
  });

  it("重试：再发一次，不必重填", async () => {
    submit.mockRejectedValueOnce(new Error("超时")).mockResolvedValueOnce({
      id: "f2",
      created_at: "2026-12-03T00:00:00Z",
    });
    render(<FeedbackDialog onClose={() => {}} />);
    write("移动端条带不显示");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "重试" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect(screen.getByText(/收到了/)).toBeTruthy());
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("截图：勾选后预览，页面太大先降档再拍，失败就只发文字", async () => {
    render(<FeedbackDialog onClose={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox"));

    // 预览图是装饰性的（alt=""），所以取元素而不是 role=img
    await waitFor(() => expect(document.querySelector("img")).toBeTruthy());
    expect(toJpegMock).toHaveBeenCalledTimes(1);
    expect(toJpegMock.mock.calls[0][1]).toMatchObject({ pixelRatio: 0.6 });
    expect(document.querySelector("img")?.getAttribute("src")).toContain("data:image/jpeg");

    // 超过 1.9MB 先按 0.35 倍重拍，而不是直接拒绝
    toJpegMock.mockClear();
    toJpegMock
      .mockResolvedValueOnce("x".repeat(1_900_001))
      .mockResolvedValueOnce("data:image/jpeg;base64,SMALL");
    fireEvent.click(screen.getByRole("button", { name: "重新截取" }));
    await waitFor(() => expect(toJpegMock).toHaveBeenCalledTimes(2));
    expect(toJpegMock.mock.calls[1][1]).toMatchObject({ pixelRatio: 0.35 });

    // 移除后预览消失，否则用户以为还带着那张图
    fireEvent.click(screen.getByRole("button", { name: "移除截图" }));
    expect(document.querySelector("img")).toBeNull();
  });

  it("截图进行中显示省略号，不让用户干等一个没有反馈的面板", async () => {
    let done: (v: string) => void = () => {};
    toJpegMock.mockReturnValue(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    render(<FeedbackDialog onClose={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox"));

    await waitFor(() => expect(screen.getByText("…")).toBeTruthy());
    done("data:image/jpeg;base64,LATE");
    await waitFor(() => expect(document.querySelector("img")).toBeTruthy());
  });

  it("截图失败给出提示，但文字反馈仍可提交", async () => {
    toJpegMock.mockRejectedValue(new Error("canvas too big"));
    submit.mockResolvedValue({ id: "f3", created_at: "2026-12-03T00:00:00Z" });
    render(<FeedbackDialog onClose={() => {}} />);

    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.getByText(/截图没能生成/)).toBeTruthy());

    write("长页面截图失败，但问题要报");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    await waitFor(() => expect(screen.getByText(/收到了/)).toBeTruthy());
    expect(submit.mock.calls[0][0].screenshot).toBeUndefined();
  });

  it("提交中：按钮变成「提交中…」且禁点，不会一次发两遍", async () => {
    let done: (v: { id: string; created_at: string }) => void = () => {};
    submit.mockReturnValue(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    render(<FeedbackDialog onClose={() => {}} />);
    write("连点会重复提交吗");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    const pending = await screen.findByRole("button", { name: "提交中…" });
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(pending);
    expect(submit).toHaveBeenCalledTimes(1);

    done({ id: "f4", created_at: "2026-12-03T00:00:00Z" });
    await waitFor(() => expect(screen.getByText(/收到了/)).toBeTruthy());
  });

  it("抛的不是 Error（如字符串）也能说清楚原因", async () => {
    submit.mockRejectedValue("网关 502");
    render(<FeedbackDialog onClose={() => {}} />);
    write("播放器没声音");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("网关 502"));
  });

  it("配了反馈邮箱才出「用邮件发送」，正文预填整份报告", async () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_EMAIL", "hi@example.com");
    submit.mockRejectedValue(new Error("超时"));
    render(<FeedbackDialog onClose={() => {}} />);
    write("手机上没涟漪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    const mail = await screen.findByRole("link", { name: "用邮件发送" });
    const href = mail.getAttribute("href") ?? "";
    expect(href.startsWith("mailto:hi@example.com?subject=")).toBe(true);
    expect(decodeURIComponent(href)).toContain("手机上没涟漪");
  });

  it("类型按钮互斥：换一个就只亮一个", () => {
    render(<FeedbackDialog onClose={() => {}} />);
    const bug = screen.getByRole("button", { name: "像是个 bug" });
    const idea = screen.getByRole("button", { name: "希望有个功能" });
    expect(bug.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(idea);
    expect(idea.getAttribute("aria-pressed")).toBe("true");
    expect(bug.getAttribute("aria-pressed")).toBe("false");
  });

  it("现场信息可展开：用户有权知道交上去的是什么", () => {
    render(<FeedbackDialog onClose={() => {}} />);
    expect(screen.getByText(/自动附带/)).toBeTruthy();
    const pre = document.querySelector("pre");
    expect(pre?.textContent).toContain("route:");
    expect(pre?.textContent).toContain("locale:");
    expect(pre?.textContent).toContain("viewport:");
  });

  it("Esc 与点击背景都能关（焦点落在子元素里时 Esc 也得管用）", () => {
    const onClose = vi.fn();
    render(<FeedbackDialog onClose={onClose} />);

    fireEvent.keyDown(screen.getByLabelText("具体说说"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    const overlay = screen.getByRole("dialog").parentElement!;
    fireEvent.pointerDown(overlay);
    expect(onClose).toHaveBeenCalledTimes(2);

    // 点面板内部不该关（否则填一半点到空白就没了）
    fireEvent.pointerDown(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
