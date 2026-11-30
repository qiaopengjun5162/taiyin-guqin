/**
 * @vitest-environment node
 *
 * 音频导出薄壳在**引擎未就绪**时的行为。
 *
 * 刻意不调 `loadRealWasm()`——要的就是「没装引擎」那一刻。
 *
 * 两条出口分开验，因为它们的失败方式不一样：
 * - `renderScoreToBuffer` 若照常跑下去，会渲染出一条**时长正确、完全静音**
 *   的轨（排期是空表），用户下载完打开才发现没声，最难查。
 * - `audioBufferToWav` 若返回空字节，会下载出一个 44 字节的空 WAV。
 * 两处都改成抛错，由 `useScoreExport` 统一提示「音频导出失败」。
 */
import { describe, it, expect } from "vitest";
import { renderScoreToBuffer, audioBufferToWav } from "../audio-export";
import { isWasmReady } from "../taiyin-wasm";

describe("音频导出：引擎未就绪", () => {
  it("前置条件：这个文件里引擎确实没装", () => {
    expect(isWasmReady()).toBe(false);
  });

  it("renderScoreToBuffer 抛错，不渲染静音轨", async () => {
    await expect(renderScoreToBuffer([], 60)).rejects.toThrow(/核心引擎/);
  });

  it("audioBufferToWav 抛错，不吐空字节", () => {
    const buffer = {
      numberOfChannels: 1,
      sampleRate: 44100,
      length: 1,
      getChannelData: () => new Float32Array(1),
    } as unknown as AudioBuffer;

    expect(() => audioBufferToWav(buffer)).toThrow(/核心/);
  });
});
