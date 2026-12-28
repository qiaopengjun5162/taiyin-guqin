import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { GuidedTour, TOUR_REPLAY_EVENT } from "@/components/guided-tour";

describe("GuidedTour 六步引导", () => {
  beforeEach(() => localStorage.clear());
  it("首次出现，可跳过且不再出现", () => {
    const { unmount } = render(<GuidedTour />);
    expect(screen.getByText("选弦")).toBeTruthy();
    fireEvent.click(screen.getByText("跳过"));
    expect(screen.queryByText("选弦")).toBeNull();
    unmount();
    render(<GuidedTour />);
    expect(screen.queryByText("选弦")).toBeNull();
  });
  it("首步不劫持滚动，跳过回顶部，可重播", () => {
    const scrollIntoView = vi.fn();
    const target = document.createElement("div");
    target.id = "keyboard-area";
    target.scrollIntoView = scrollIntoView;
    document.body.appendChild(target);
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as typeof window.scrollTo;
    render(<GuidedTour />);
    expect(screen.getByText("选弦")).toBeTruthy();
    expect(scrollIntoView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("下一步"));
    expect(scrollIntoView).toHaveBeenCalled();
    fireEvent.click(screen.getByText("跳过"));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(screen.queryByText("定徽")).toBeNull();
    fireEvent(window, new Event(TOUR_REPLAY_EVENT));
    expect(screen.getByText("选弦")).toBeTruthy();
    target.remove();
  });
  it("六步走完", () => {
    render(<GuidedTour />);
    for (const t of ["定徽", "选指法", "成字", "试听", "导出"]) {
      fireEvent.click(screen.getByText("下一步"));
      expect(screen.getByText(t)).toBeTruthy();
    }
    fireEvent.click(screen.getByText("完成，开始"));
    expect(screen.queryByText("导出")).toBeNull();
  });
});
