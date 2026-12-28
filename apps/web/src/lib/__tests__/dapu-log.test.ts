import { describe, it, expect } from "vitest";
import {
  dapuLogToMarkdown,
  parseDapuLog,
  validateDapuLogEntry,
  type DapuLogEntry,
} from "@/lib/dapu-log";

function entry(partial: Partial<DapuLogEntry>): DapuLogEntry {
  return {
    id: "1",
    date: "2026-12-28",
    title: "仙翁操",
    changed: "第三句气口放长",
    why: "参照管平湖处理",
    result: "",
    next: "",
    ...partial,
  };
}

describe("dapu-log", () => {
  it("校验：曲名/改了什么/为什么必填且指名", () => {
    expect(validateDapuLogEntry(entry({}))).toBeNull();
    expect(validateDapuLogEntry(entry({ title: " " }))).toContain("曲名为空");
    expect(validateDapuLogEntry(entry({ changed: "" }))).toContain("改了什么");
    expect(validateDapuLogEntry(entry({ why: "" }))).toContain("为什么");
  });

  it("恢复：损坏或形状不对回空表，合法条目保留", () => {
    expect(parseDapuLog(null)).toEqual([]);
    expect(parseDapuLog("not json")).toEqual([]);
    expect(parseDapuLog("{}")).toEqual([]);
    const raw = JSON.stringify([entry({}), { nope: true }, null]);
    expect(parseDapuLog(raw)).toHaveLength(1);
  });

  it("导出：日期倒序，空字段明说未记，无记录明说暂无", () => {
    expect(dapuLogToMarkdown([])).toContain("暂无记录");
    const md = dapuLogToMarkdown([
      entry({ id: "a", date: "2026-12-27", title: "沧海一声笑" }),
      entry({ id: "b", date: "2026-12-28", result: "顺了", next: "气口先标再打" }),
    ]);
    expect(md.indexOf("2026-12-28")).toBeLessThan(md.indexOf("2026-12-27"));
    expect(md).toContain("- 结果：顺了");
    expect(md).toContain("- 下次规范：气口先标再打");
    expect(md).toContain("- 结果：未记");
  });
});
