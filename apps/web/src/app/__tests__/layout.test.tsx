/**
 * 根布局：三段内联脚本 + 全局装饰层。
 *
 * 这一层没有交互，但它决定了三件「做错了没人报错」的事：
 *
 * 1. 减字谱字体的 URL 必须带部署根——漏了就会 404，浏览器静默回退系统字体，
 *    减字谱整片退化成「散挑二」这种汉字，看起来能用其实核心渲染失效；
 * 2. 首帧语言内联脚本必须在水合前跑（静态 HTML 永远写着 zh-CN）；
 * 3. 入场动画的初态属性只由内联脚本写：脚本没跑就**不能**有初态，
 *    否则 JS 被禁的访客看到的是一片空白。
 *
 * 所以断言落在产出的 HTML 上，而不是「组件渲染没报错」。
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/*
 * `next/font/google` 不是普通模块，而是编译期转换：Next 在构建时把
 * `Geist({...})` 换成生成的类名 + 自托管的字体文件，脱离构建后它导出的
 * 不是函数（`TypeError: Geist is not a function`）。这也是这一层一直没被
 * 单测盖到的原因。
 *
 * 这里只替身到「返回一个带 variable 的类名」，断言的是**四个变量的类名
 * 真的落在 <html> 上**——那是布局的责任，字体本身由构建负责。
 */
vi.mock("next/font/google", () => {
  const font = (name: string) => () => ({
    variable: `fvs-${name}`,
    className: `fc-${name}`,
  });
  return {
    Geist: font("geist-sans"),
    Geist_Mono: font("geist-mono"),
    Noto_Serif_SC: font("serif"),
    Ma_Shan_Zheng: font("calligraphy"),
  };
});

import RootLayout, { metadata, viewport } from "../layout";

const html = renderToStaticMarkup(
  <RootLayout>
    <p>页面内容</p>
  </RootLayout>,
);

describe("metadata / viewport", () => {
  it("标题、应用名与 iOS 主屏信息齐全", () => {
    expect(metadata.title).toBe("太音 · 古琴（七弦琴）打谱工具");
    expect(metadata.applicationName).toBe("太音");
    expect(metadata.appleWebApp).toMatchObject({
      capable: true,
      title: "太音",
    });
    // iOS 15.4 以前只认这个带前缀的老名字，缺了从主屏打开会带 Safari 地址栏
    expect(metadata.other).toMatchObject({
      "apple-mobile-web-app-capable": "yes",
    });
  });

  it("深浅色与 PWA 图标都指向同一套颜色/路径", () => {
    expect(viewport.themeColor).toBe("#0b0908");
    expect(viewport.colorScheme).toBe("dark");
    // safe-area 的前提：不声明 cover，env(safe-area-inset-*) 恒为 0
    expect(viewport.viewportFit).toBe("cover");

    const icons = metadata.icons as {
      icon: { url: string; sizes?: string }[];
      apple?: string;
    };
    expect(icons.icon.map((i) => i.sizes)).toEqual(["192x192", "512x512"]);
    // 两份图标与 apple-touch-icon 必须同一个部署根，否则子路径部署全 404
    const roots = new Set(
      [...icons.icon.map((i) => i.url), icons.apple ?? ""].map((u) =>
        u.slice(0, u.indexOf("/icons/")),
      ),
    );
    expect(roots.size).toBe(1);
  });
});

describe("首帧内联脚本", () => {
  it("四个字体变量都落在 <html> 上（否则字体会静默回退）", () => {
    const cls = /<html[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(cls).toContain("fvs-geist-sans");
    expect(cls).toContain("fvs-geist-mono");
    expect(cls).toContain("fvs-serif");
    expect(cls).toContain("fvs-calligraphy");
    // 高度与抗锯齿也在这一层：漏了会变成 body 撑不满 + 系统默认口径
    expect(cls).toContain("h-full");
    expect(cls).toContain("antialiased");
  });

  it("字体 @font-face 带部署根，且族名照抄原作者", () => {
    expect(html).toContain("@font-face");
    expect(html).toContain("/fonts/WangJiJianZiPuKaiTi.ttf");
    // 改名分发等于抹掉 OFL 要求保留的署名
    expect(html).toContain('font-family:"WangJiJianZiPuKaiTi"');
  });

  it("减字字体预加载 + font-display:block，不露回退底图闪烁", () => {
    // swap 期间回退字体会把连字前的部件汉字（散挑二）画出来再跳变；
    // block 阻塞期内不画字，preload 让字体与 HTML 并行下载缩短阻塞期。
    expect(html).toContain("font-display:block");
    expect(html).not.toContain("font-display:swap");
    const preload = /<link[^>]*rel="preload"[^>]*>/.exec(html)?.[0] ?? "";
    expect(preload).toContain('href="/fonts/WangJiJianZiPuKaiTi.ttf"');
    expect(preload).toContain('as="font"');
    expect(preload).toContain('type="font/ttf"');
    // 字体请求恒为 CORS 模式，preload 不带 crossorigin 会重复下载一份
    expect(preload).toContain('crossorigin="anonymous"');
    // preload 必须在 @font-face 之前，浏览器扫到 head 就开始下
    expect(html.indexOf('rel="preload"')).toBeLessThan(
      html.indexOf("@font-face"),
    );
  });

  it("语言脚本先改 lang / data-locale，再交给 React", () => {
    expect(html).toContain("taiyin.locale");
    expect(html).toContain("dataset.locale");
    // 静态 HTML 的初值就是中文
    expect(html).toMatch(/<html[^>]*lang="zh-CN"/);
  });

  it("动效开关尊重「减少动态效果」，且只写属性不动文本", () => {
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(html).toContain('dataset.motion="ready"');
  });

  it("三类脚本都内联在 head 里（先于样式表与水合）", () => {
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain("<style>");
    expect(head.match(/<script>/g)?.length).toBe(2);
  });
});

describe("页面骨架", () => {
  it("墨迹滤镜只在文档里存在一份，且不可见", () => {
    expect(html).toContain('id="inkbleed"');
    expect(html).toContain("<feTurbulence");
    expect(html).toContain("<feDisplacementMap");
    expect(html).toMatch(/<svg[^>]*class="hidden"[^>]*aria-hidden/);
  });

  it("四个启动件都不渲染内容，children 原样落进 body", () => {
    expect(html).toContain("<p>页面内容</p>");
    expect(html).toMatch(/<body class="[^"]*flex flex-col">/);
    // 启动件只挂副作用：body 的第一个子节点就是墨涟漪层，没有多余包裹
    const bodyInner = html.slice(html.indexOf("<body"));
    expect(bodyInner.indexOf("<svg")).toBeLessThan(bodyInner.indexOf("页面内容"));
  });
});
