/**
 * 打印稿的谱头与后记 —— 只在纸上出现（屏幕上这份信息在编辑器里）。
 *
 * ## 为什么要有这一对
 *
 * 明代琴谱的六段式是：标题 → 别名 → 所用调 → 琴操解题 → 曲谱 → 后记。
 * 前几轮把六段都做进了数据与文本导出，但**真正印出来的那张纸**一直只有
 * 一片减字与一行页脚——谱头谱尾的字全丢了。打印/导出 PDF 恰恰是这件工具
 * 最实的出口：谱是要印出来放在琴桌上照着弹的。
 *
 * ## 取舍
 *
 * - 只在纸上：屏幕上这些字已经躺在「题跋」与标题框里，再排一遍等于同一句话
 *   说两次；而 `#score-area` 又是 PNG / SVG 的截图根，长进去会把「谱面」
 *   变成「一张带说明的图」。
 * - 措辞与文本导出一致（别名 / 定弦 / 解题 / 后记），纸上只省掉冒号——
 *   那是排版，不是内容。同一句话在两条出口里读起来应该是同一句话。
 * - 打印稿的标题不带书名号：页眉处它是**这张纸的名字**，不是引用。
 *   页脚那份给截图用的才写《》。
 */
export function ScorePrintHead({
  title,
  alias,
  tuning,
  annotation,
}: {
  title?: string;
  alias?: string;
  tuning?: string;
  annotation?: string;
}) {
  const titleText = title?.trim();
  const aliasText = alias?.trim();
  const tuningText = tuning?.trim();
  const annotationText = annotation?.trim();
  if (!titleText && !aliasText && !tuningText && !annotationText) return null;
  return (
    <header
      data-print-score-head
      className="hidden w-full flex-col items-center gap-1.5 pb-5 print:flex"
      style={{ fontFamily: "var(--font-serif), 'Noto Serif SC', serif" }}
    >
      {titleText && (
        <h1 className="text-center text-[22px] font-normal tracking-[0.14em] text-stone-900">
          {titleText}
        </h1>
      )}
      {aliasText && (
        <p className="text-center text-[11px] tracking-[0.1em] text-stone-600">
          别名：{aliasText}
        </p>
      )}
      {tuningText && (
        <p className="text-center text-[11px] tracking-[0.1em] text-stone-600">
          定弦：{tuningText}
        </p>
      )}
      {annotationText && (
        <p className="mt-2 w-full max-w-2xl text-justify text-[12px] leading-[1.9] text-stone-700">
          <span className="mr-1.5 tracking-[0.1em] text-stone-500">解题</span>
          {annotationText}
        </p>
      )}
    </header>
  );
}

/**
 * 谱尾的后记。与谱头分开成两个组件：后记要落在谱之后，
 * 而谱与后记之间隔着整整一叠音符，不能塞进同一个容器。
 */
export function ScorePrintPostscript({ postscript }: { postscript?: string }) {
  const text = postscript?.trim();
  if (!text) return null;
  return (
    <footer
      data-print-score-postscript
      className="mt-6 hidden w-full print:block"
      style={{ fontFamily: "var(--font-serif), 'Noto Serif SC', serif" }}
    >
      <p className="mx-auto w-full max-w-2xl border-t border-stone-400/40 pt-3 text-justify text-[12px] leading-[1.9] text-stone-700">
        <span className="mr-1.5 tracking-[0.1em] text-stone-500">后记</span>
        {text}
      </p>
    </footer>
  );
}
