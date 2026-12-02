/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { SvgJianziBlock, RIGHT_ACTION_MAP } from "../svg-jianzi-block";
import type { JianziState } from "@/lib/types";
import { createEmptyState } from "@/lib/jianzi";
import { DEFAULT_KEYBOARD } from "@/lib/types";
import { SVG_PATHS } from "@/lib/svg-paths";

function make(overrides: Partial<JianziState> = {}): JianziState {
  return { ...createEmptyState(), ...overrides };
}

describe("SvgJianziBlock", () => {
  it("renders null for empty state", () => {
    const { container } = render(<SvgJianziBlock state={make()} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders top hat for 散音", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2);
  });

  it("renders top_fan for 泛音", () => {
    const s = make({ toneType: "泛", leftFinger: "大", hui: "十", rightAction: "勹", stringNumber: "三" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
  });

  it("renders left finger glyph for 大", () => {
    const s = make({ toneType: "按", leftFinger: "大", hui: "九", rightAction: "勹", stringNumber: "四" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
  });

  it("renders text fallback for 亻 (食)", () => {
    const s = make({ toneType: "按", leftFinger: "亻", hui: "九", rightAction: "勹", stringNumber: "四" });
    const { container } = render(<SvgJianziBlock state={s} />);
    const spans = container.querySelectorAll("span");
    expect(spans.length).toBeGreaterThanOrEqual(1);
    expect(spans[0].textContent).toBe("食");
  });

  it("renders fen_ban when fen is 半", () => {
    const s = make({ toneType: "按", leftFinger: "大", hui: "七", fen: "半", rightAction: "勹", stringNumber: "二" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
  });

  it("renders fen_3 for 三分", () => {
    const s = make({ toneType: "按", leftFinger: "大", hui: "七", fen: "三分", rightAction: "勹", stringNumber: "二" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
  });

  it("renders rh_mo for 木 (抹)", () => {
    const s = make({ toneType: "散", rightAction: "木", stringNumber: "一" });
    const { container } = render(<SvgJianziBlock state={s} />);
    expect(container.firstChild).not.toBeNull();
  });

  it("弦序只有「抹」这一处非等比缩放，别的分支不许跟着扁", () => {
    /*
     * 字体把弦序**压成横条**排：「大九六抹四」600px 实测，「四」的墨迹是
     * x 20.2%~80%（59.8% 宽）、y 73%~99.8%（26.8% 高），而字形本身接近方形（0.95）。
     * 等比缩放塞进扁槽只剩 20% 宽——看起来像木底下的一粒芝麻。
     * 所以只给 isFlatAction 的弦序开 stretch，同一套槽位在别处必须还是 meet，
     * 否则打/摘、十三徽带分位的所有字形都会被拉扁。
     */
    const flat = render(
      <SvgJianziBlock
        state={make({
          toneType: "按", leftFinger: "大", hui: "九",
          slide: "绰", rightAction: "木", stringNumber: "四",
        })}
      />,
    );
    const stretched = [...flat.container.querySelectorAll("svg")].filter(
      (s) => s.getAttribute("preserveAspectRatio") === "none",
    );
    expect(stretched.length, "抹的弦序应非等比").toBe(1);

    const other = render(
      <SvgJianziBlock
        state={make({
          toneType: "按", leftFinger: "大", hui: "十三",
          fen: "六分", rightAction: "勹", stringNumber: "四",
        })}
      />,
    );
    const otherStretched = [...other.container.querySelectorAll("svg")].filter(
      (s) => s.getAttribute("preserveAspectRatio") === "none",
    );
    expect(otherStretched.length, "十三徽带分位不该改缩放方式").toBe(0);
  });

  it("抹 + 绰/急：记号落在大与木之间，木缩到 2/3；注保持左偏旁", () => {
    /*
     * 字体对「大九六绰抹四」给的是 1.5em：大/徽位上移、记号塞在它们下面、
     * 木整体右移半格。谱列固定 1em 装不下，折中按 1em 的「勾+内折」版式排上半部，
     * 木缩到 2/3 并下移——宁可木小一号，也不能让绰压在「大」的右下角。
     * 注是竖排三点水，左沿位置读起来像偏旁，实测比挪位清楚，保持原样。
     */
    const read = (slide: "绰" | "急" | "注", action: string) => {
      const { container } = render(
        <SvgJianziBlock
          fontSize="40px"
          state={make({
            toneType: "按", leftFinger: "大", hui: "九",
            slide, rightAction: action, stringNumber: "四",
          })}
        />,
      );
      const get = (name: string) =>
        (container.querySelector(`[data-part="${name}"]`) as HTMLElement).style;
      return { lh: get("lh"), slide: get("slide-inline"), action: get("action") };
    };

    const chuo = read("绰", "木");
    expect(parseFloat(chuo.lh.top)).toBeCloseTo(1.68, 2); // y=-10.8%：字体 1em 连字里「大」的顶点
    expect(chuo.slide.left).toBe("41.7%");
    expect(parseFloat(chuo.slide.top)).toBeCloseTo(15.36, 2); // y=23.4%，距 em 顶 38.4%
    expect(chuo.action.left).toBe("32.3%");
    expect(chuo.action.width).toBe("51.5%");
    // 记号下沿与木的上沿相接不相压（误差 ≤1px）
    expect(parseFloat(chuo.action.top)).toBeGreaterThanOrEqual(
      parseFloat(chuo.slide.top) + parseFloat(chuo.slide.height) - 1,
    );

    const ji = read("急", "木");
    expect(ji.slide.left).toBe("32.3%"); // 急是横折，比绰宽 5%
    expect(ji.action.width).toBe("51.5%");

    const zhu = read("注", "木");
    expect(zhu.slide.left).toBe("0%");
    expect(zhu.action.width).toBe("76.8%"); // 注走原版，木不缩

    const gou = read("绰", "勹");
    expect(gou.slide.left).toBe("30%"); // 勾走字体 1em 版式，不套抹的排法
    expect(gou.action.width).toBe("65.2%");
  });

  it("抹 + 吟猱尾饰：弦序让位，不许粘住右下角记号", () => {
    /*
     * 尾饰槽从 x 76% 起；抹的弦序是 60% 横条（x 20~80%），两者交叠 4%。
     * 放大看「四」的右端直接接上「吟/猱」的起笔，读成一个错字。
     * 字体带尾饰时弦序挪到右侧、只有 35.7% 宽——收窄反而更贴字体。
     */
    const read = (slide: string) => {
      const { container } = render(
        <SvgJianziBlock
          fontSize="40px"
          state={make({
            toneType: "按", leftFinger: "大", hui: "九",
            slide: slide as JianziState["slide"], rightAction: "木", stringNumber: "四",
          })}
        />,
      );
      const get = (name: string) => {
        const el = container.querySelector(`[data-part="${name}"]`) as HTMLElement | null;
        return el?.style;
      };
      return { str: get("str")!, tail: get("slide-tail"), action: get("action")! };
    };

    for (const mark of ["吟", "猱", "细吟", "飞猱"]) {
      const r = read(mark);
      expect(r.tail, `${mark} 尾饰缺失`).toBeTruthy();
      const strRight = parseFloat(r.str.left) + parseFloat(r.str.width);
      const tailLeft = parseFloat(r.tail!.left);
      expect(strRight, `${mark}：弦序右沿不能压进尾饰`).toBeLessThanOrEqual(tailLeft);
      expect(parseFloat(r.str.width), `${mark}：弦序要收窄到 52%`).toBe(52);
      expect(r.action.width, `${mark}：木不跟着缩`).toBe("76.8%");
    }

    // 内折记号（绰）与注不走让位：前者在字中间，后者在左沿。
    const chuo = read("绰");
    expect(parseFloat(chuo.str.width)).toBe(60);
    expect(chuo.tail).toBeUndefined();
    const zhu = read("注");
    expect(parseFloat(zhu.str.width)).toBe(60);
  });

  it("分位是竖条，槽不许做成横扁框，也不许盖在徽位上", () => {
    /*
     * 2026-12-02 实测：分位字（三分/六分/八分/半）在字体里是**竖长条**，
     * fen_3 的 bbox 是 270×363（比例 0.74）。旧槽给的是 25×19 的横扁框（1.32），
     * `preserveAspectRatio="meet"` 只按短边缩，竖条被压成扁饼、宽只剩 13%，
     * 而且那个框整个盖在徽位区上——两字叠在一起，远看就是一坨墨。
     */
    const s = make({
      toneType: "按", leftFinger: "大", hui: "十三",
      fen: "三分", rightAction: "勹", stringNumber: "三",
    });
    const { container } = render(<SvgJianziBlock state={s} fontSize="40px" />);
    const hui = container.querySelector('[data-part="hui"]') as HTMLElement;
    const fen = container.querySelector('[data-part="fen"]') as HTMLElement;
    expect(hui, "徽位容器缺失").toBeTruthy();
    expect(fen, "分位容器缺失").toBeTruthy();

    const fenW = parseFloat(fen.style.width);                 // 百分比
    const fenH = (parseFloat(fen.style.height) / 40) * 100;   // 40px = 1em，换回百分比
    expect(fenH, "分位槽必须是竖条（高 > 宽）").toBeGreaterThan(fenW);
    expect(fenH / fenW, "槽宽高比要贴着 fen_3 的字形比例").toBeCloseTo(363 / 270, 1);

    const huiRight = parseFloat(hui.style.left) + parseFloat(hui.style.width);
    expect(
      parseFloat(fen.style.left),
      "分位左沿不能压在徽位里（允许 1% 的相接）",
    ).toBeGreaterThanOrEqual(huiRight - 1);
  });

  it("带分位时徽位让位收窄——字体里「九徽六分」本来就是瘦版合体", () => {
    /*
     * 字体对「徽位 + 分位」给的是**一个合体字形**（sm_9.6，268×379）：
     * 九被重画成 26.8% 宽的瘦版，六分压扁垫在下面，一起塞进 em 方块。
     * SVG 手里只有独立的九（36.8% 宽），按满格画就比字体大 34%——
     * 这正是「大和九一样大、不像一个字」的来源。带分位时必须收窄到 27%。
     */
    const withFen = render(
      <SvgJianziBlock
        state={make({ toneType: "按", leftFinger: "大", hui: "九", fen: "六分", rightAction: "勹", stringNumber: "四" })}
        fontSize="40px"
      />,
    );
    const without = render(
      <SvgJianziBlock
        state={make({ toneType: "按", leftFinger: "大", hui: "九", rightAction: "勹", stringNumber: "四" })}
        fontSize="40px"
      />,
    );
    const wFen = parseFloat((withFen.container.querySelector('[data-part="hui"]') as HTMLElement).style.width);
    const wPlain = parseFloat((without.container.querySelector('[data-part="hui"]') as HTMLElement).style.width);
    expect(wFen).toBeCloseTo(27, 0);
    expect(wPlain).toBeCloseTo(36.2, 0);
    expect(wFen).toBeLessThan(wPlain);
  });

  it("没有字形的微分（一分）用文字兜底时，也不能压在徽位上", () => {
    /*
     * 一分/二分/四分/五分/七分/九分没有对应的 SVG 字形，走文字兜底。
     * 旧值 left:58% 正好落在徽位框（50.9%~87.1%）中间，兜底的字直接盖在徽位上——
     * 和分位字形那条是同一个错位，只是更隐蔽（只有这几个微分才看得到）。
     */
    const s = make({
      toneType: "按", leftFinger: "大", hui: "七",
      fen: "一分", rightAction: "勹", stringNumber: "四",
    });
    const { container } = render(<SvgJianziBlock state={s} fontSize="40px" />);
    const hui = container.querySelector('[data-part="hui"]') as HTMLElement;
    const fen = container.querySelector('[data-part="fen"]') as HTMLElement;
    expect(fen, "兜底没有渲染出来").toBeTruthy();
    expect(fen.tagName).toBe("SPAN");
    expect(fen.textContent).toBe("一");
    const huiRight = parseFloat(hui.style.left) + parseFloat(hui.style.width);
    expect(parseFloat(fen.style.left)).toBeGreaterThanOrEqual(huiRight - 1);
  });

  it("compact mode removes top hat (no toneType)", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<SvgJianziBlock state={s} compact />);
    expect(container.firstChild).not.toBeNull();
  });

  it("applies fontSize prop to container dimensions", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<SvgJianziBlock state={s} fontSize="48px" />);
    const div = container.firstChild as HTMLElement;
    expect(div.style.width).toBe("48px");
    // 1.3em：正文 1em + 泛音顶带/上下留白。2026-12-02 从 1.4em 收到 1.3em，
    // 目的是让泛音列和散音列同高（旧值比字体块高 8px，一行里能看出参差）。
    expect(parseFloat(div.style.height)).toBeCloseTo(62.4, 1);
  });

  it("泛音与非泛音方块总高一致，不因多一条「泛」带而变高", () => {
    const fan = render(<SvgJianziBlock state={make({ toneType: "泛", leftFinger: "大", hui: "七", rightAction: "勹", stringNumber: "六" })} fontSize="40px" />);
    const plain = render(<SvgJianziBlock state={make({ toneType: "按", leftFinger: "大", hui: "七", rightAction: "勹", stringNumber: "六" })} fontSize="40px" />);
    const hFan = parseFloat((fan.container.firstChild as HTMLElement).style.height);
    const hPlain = parseFloat((plain.container.firstChild as HTMLElement).style.height);
    expect(hFan).toBeCloseTo(hPlain, 5);
    expect(hFan).toBeCloseTo(52, 5);
  });

  it("renders all 7 string numbers", () => {
    for (const str of ["一", "二", "三", "四", "五", "六", "七"]) {
      const s = make({ toneType: "散", rightAction: "勹", stringNumber: str });
      const { container } = render(<SvgJianziBlock state={s} />);
      expect(container.firstChild, `str ${str}`).not.toBeNull();
    }
  });

  it("renders all 8 right actions", () => {
    for (const action of ["勹", "木", "乚", "乇", "丁", "尸", "倽", "剔"]) {
      const s = make({ toneType: "散", rightAction: action, stringNumber: "一" });
      const { container } = render(<SvgJianziBlock state={s} />);
      expect(container.firstChild, `action ${action}`).not.toBeNull();
    }
  });

  it("renders all 4 compound right actions (抹挑/勾剔/抹勾/打摘)", () => {
    for (const action of ["抹挑", "勾剔", "抹勾", "打摘"]) {
      const s = make({ toneType: "散", rightAction: action, stringNumber: "一" });
      const { container } = render(<SvgJianziBlock state={s} />);
      expect(container.firstChild, `action ${action}`).not.toBeNull();
    }
  });

  /*
   * 契约测试：键盘每个可选指法都必须有 SVG 映射且字形真实存在。
   *
   * 这是真实踩过的坑——复合指法早期只登记在解析器里，
   * 字体 GSUB 分支（80% 场景）能渲染所以看不出问题，
   * 但 SVG 降级分支（泛音 / 打摘）会静默渲染空白。
   */
  it("every keyboard right action has an existing SVG glyph", () => {
    for (const action of DEFAULT_KEYBOARD.rightActions) {
      const key = RIGHT_ACTION_MAP[action];
      expect(key, `键盘指法「${action}」缺少 SVG 映射`).toBeTruthy();
      expect(
        SVG_PATHS[key as string],
        `键盘指法「${action}」映射的 SVG 字形 ${key} 不存在`,
      ).toBeTruthy();
    }
  });
});
