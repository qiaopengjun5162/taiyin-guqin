/**
 * 曲谱导出 —— 从 `page.tsx` 拆出来的一个关注点。
 *
 * 六条导出通道（PNG / SVG / WAV / MIDI / 文本 / 结构化 JSON）各有各的失败方式，
 * 但都共享同一组上下文（曲谱、标题、拍号、速度、定弦、基准音）。
 * 散在页面里时，任何一条要加参数都得在 2000 行里找齐全部六处。
 *
 * ## 几个刻意的取舍
 *
 * - **文本导出失败就不出文件**：排版已在核心（`score_text.rs`），引擎没起来时
 *   降级出来的减字行是 `散乚七` 而不是 `散挑七`——一份内容错的文本比没有文件更糟。
 * - **PDF 走浏览器原生打印**：jsPDF 这类库没法嵌入 MB 级中文字库，
 *   而浏览器打印到 PDF 会自动子集化嵌入字形，减字才能正确显示且矢量无损。
 * - **WAV/MIDI 空谱直接返回**：不弹错误。空谱时这两个按钮本来就是禁用的，
 *   走到这里只可能是程序路径，不该打扰用户。
 */

import { useCallback, useState, type RefObject } from "react";
import { encodeJianziBatchSync } from "./taiyin-wasm";
import { renderScoreToBuffer, downloadWav } from "./audio-export";
import { scoreToMidi, downloadMidi } from "./midi-export";
import {
  formatScoreAsStructured,
  formatScoreAsText,
  downloadTextFile,
} from "./score-export";
import { useExportImage } from "./use-export-image";
import type { NoteColumn, ScoreMeta } from "./types";
import type { TuningId } from "./tuning";

interface Options {
  score: NoteColumn[];
  scoreTitle: string;
  /** 谱面题跋；只进文本导出（图片与音频里没有地方放一段解题）。 */
  scoreMeta?: ScoreMeta;
  bpm: number;
  beatsPerBar: number;
  concertPitch: number;
  tuning: TuningId;
  /** 定弦显示名（名字 + 别名/宫音），导出文本与页脚共用同一份写法。 */
  tuningLabel: string;
  /** 导出音频时是否带节拍器（与播放联动设置同一个开关）。 */
  linkMetronome: boolean;
  /** 导出音频是否含预备拍。 */
  exportWithCountIn: boolean;
  /** 截图容器（PNG/SVG 用）。 */
  containerRef: RefObject<HTMLDivElement | null>;
  /** 失败提示出口，由页面提供（页面有自己的提示条与自动消失计时）。 */
  onError: (message: string) => void;
}

export function useScoreExport({
  score,
  scoreTitle,
  scoreMeta,
  bpm,
  beatsPerBar,
  concertPitch,
  tuning,
  tuningLabel,
  linkMetronome,
  exportWithCountIn,
  containerRef,
  onError,
}: Options) {
  const [isExportingAudio, setIsExportingAudio] = useState(false);

  const { exportPng, exportSvg, isExporting } = useExportImage({
    containerRef,
    title: scoreTitle,
  });

  /**
   * 导出文本谱。
   *
   * 码与排版都在核心（S2 之后同步调用）。引擎没起来时**整体失败**而不是
   * 降级成「不带码的三行」：降级那条路里减字行会走 `jianziToText` 的降级拼接
   * （`散乚七` 而不是 `散挑七`），导出的是一份内容错的文本，用户还当它是对的存下来。
   * 工具栏的导出项在引擎加载期间本来就禁用，这条路几乎走不到。
   */
  const exportText = useCallback(() => {
    try {
      const codes = encodeJianziBatchSync(score.map((note) => note.jianzi));
      const text = formatScoreAsText(score, {
        title: scoreTitle,
        beatsPerBar,
        tuning: tuningLabel,
        codes,
        // 时值跟着码走：导出的文本能被「减字码入谱」原样读回，节奏不丢。
        annotateRhythm: true,
        // 题跋跟着谱走：谱头写别名/解题，谱尾写后记。
        alias: scoreMeta?.alias,
        annotation: scoreMeta?.annotation,
        postscript: scoreMeta?.postscript,
      });
      downloadTextFile(text, `${scoreTitle || "taiyin-score"}.txt`);
    } catch {
      // 只有两种可能：引擎未就绪、某个音的时值名不认识。
      // 两者都不该让整页崩掉，用户只要知道「没导成」。
      onError("文本导出失败");
    }
  }, [score, scoreTitle, scoreMeta, beatsPerBar, tuningLabel, onError]);

  /** 导出结构化中间层（JSON）：每音指法 + 音高节奏 + 小节/分段，有损项显式声明。 */
  const exportStructured = useCallback(() => {
    try {
      const json = formatScoreAsStructured(score, {
        title: scoreTitle,
        beatsPerBar,
        tuning: tuningLabel,
        alias: scoreMeta?.alias,
        annotation: scoreMeta?.annotation,
        postscript: scoreMeta?.postscript,
      });
      downloadTextFile(
        json,
        `${scoreTitle || "taiyin-score"}.score.json`,
        "application/json;charset=utf-8",
      );
    } catch {
      onError("结构化导出失败");
    }
  }, [score, scoreTitle, scoreMeta, beatsPerBar, tuningLabel, onError]);

  /** 导出旋律为 WAV 音频（离线渲染，与播放音色一致）。 */
  const exportWav = useCallback(async () => {
    if (score.length === 0) return;
    setIsExportingAudio(true);
    try {
      const buffer = await renderScoreToBuffer(score, bpm, {
        beatsPerBar,
        withMetronome: linkMetronome,
        leadInBars: exportWithCountIn ? 2 : 0,
        concertPitch,
        tuning,
      });
      downloadWav(buffer, `${scoreTitle || "taiyin-score"}.wav`);
    } catch {
      onError("音频导出失败");
    } finally {
      setIsExportingAudio(false);
    }
  }, [
    score,
    bpm,
    beatsPerBar,
    linkMetronome,
    exportWithCountIn,
    concertPitch,
    tuning,
    scoreTitle,
    onError,
  ]);

  /** 导出标准 MIDI 谱（可导入打谱软件 / DAW；音高按当前定弦推定）。 */
  const exportMidi = useCallback(() => {
    if (score.length === 0) return;
    try {
      const bytes = scoreToMidi(score, {
        title: scoreTitle || "taiyin-score",
        bpm,
        beatsPerBar,
        concertPitch,
        tuning,
      });
      downloadMidi(bytes, `${scoreTitle || "taiyin-score"}.mid`);
    } catch {
      // 字节由核心产出，失败原因是「引擎未就绪」或某个音的时值名不认识。
      // 不抛到上层：导出失败不该让整页崩掉，用户要的是「知道没导成」。
      onError("MIDI 导出失败");
    }
  }, [score, scoreTitle, bpm, beatsPerBar, concertPitch, tuning, onError]);

  /**
   * 导出 PDF —— 走浏览器原生打印通道。
   *
   * 页面尺寸 / 边距 / 隐藏交互都在 `globals.css` 的 `@media print` 里，
   * 所以这里只需要唤起打印对话框。
   *
   * 打印的**文件名与 PDF 属性里的标题取自 `document.title`**，不是谱面里的 h1。
   * 不换的话，一张《流水》存下来叫「太音 · 古琴（七弦琴）打谱工具」——
   * 发到琴友群里，谁也不知道哪份是哪首。打印期间换成曲名，结束还原。
   */
  const exportPdf = useCallback(() => {
    if (typeof window === "undefined") return;
    const previous = document.title;
    if (scoreTitle) document.title = `${scoreTitle} · 太音`;
    try {
      window.print();
    } finally {
      document.title = previous;
    }
  }, [scoreTitle]);

  return {
    exportPng,
    exportSvg,
    exportText,
    exportStructured,
    exportWav,
    exportMidi,
    exportPdf,
    isExporting,
    isExportingAudio,
  };
}
