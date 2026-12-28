/**
 * 打谱日志 —— 一次打谱的取舍记录，供自己与学生复盘。
 *
 * 落地 `docs/sheng-yun-philosophy.md` 登记项「打谱日志」：谱面批注记
 * 「这个谱字为什么这样处理」，日志记「这一轮打谱改了什么、为什么、
 * 结果如何、下次按什么规范」。四要素缺一不可全空：至少「改了什么」
 * 与「为什么」要写——只记结果不记理由，复盘时无从判断对错。
 *
 * 本文件只做纯形状转换与排版（领域薄壳）；存储在面板层 localStorage，
 * 随谱上服务端 / 与学生共享是后续规格。
 */

export interface DapuLogEntry {
  id: string;
  /** 记录日期 YYYY-MM-DD，录入时定，不随编辑漂移。 */
  date: string;
  /** 曲名（哪首谱的打谱）。 */
  title: string;
  /** 改了什么。 */
  changed: string;
  /** 为什么这样改（参照、师承、听感目标）。 */
  why: string;
  /** 结果（弹下来如何、老师反馈）。 */
  result: string;
  /** 下次规范（沉淀成可复用的规矩）。 */
  next: string;
}

/** 校验一条日志：曲名、改了什么、为什么必填；返回指名错误或 null。 */
export function validateDapuLogEntry(
  entry: Pick<DapuLogEntry, "title" | "changed" | "why">,
): string | null {
  if (entry.title.trim() === "") return "曲名为空：先写这是哪首谱的打谱";
  if (entry.changed.trim() === "") return "「改了什么」为空";
  if (entry.why.trim() === "")
    return "「为什么」为空：只记结果不记理由，复盘无从判断";
  return null;
}

/** 从 localStorage 原文恢复日志；损坏数据回空表，不抛错拖垮面板。 */
export function parseDapuLog(raw: string | null): DapuLogEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is DapuLogEntry =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as DapuLogEntry).id === "string" &&
        typeof (e as DapuLogEntry).changed === "string",
    );
  } catch {
    return [];
  }
}

/** 导出 Markdown：按日期倒序（新在前），空字段明说未记，不编造。 */
export function dapuLogToMarkdown(entries: DapuLogEntry[]): string {
  let out = "# 打谱日志\n\n";
  if (entries.length === 0) {
    out += "暂无记录。\n";
    return out;
  }
  const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date));
  for (const e of sorted) {
    out += `## ${e.date} · ${e.title.trim()}\n\n`;
    out += `- 改了什么：${e.changed.trim()}\n`;
    out += `- 为什么：${e.why.trim()}\n`;
    out += `- 结果：${e.result.trim() || "未记"}\n`;
    out += `- 下次规范：${e.next.trim() || "未记"}\n\n`;
  }
  return out;
}
