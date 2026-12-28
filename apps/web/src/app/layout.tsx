import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Serif_SC, Ma_Shan_Zheng } from "next/font/google";
import { PwaRegister } from "@/components/pwa-register";
import { WasmBootstrap } from "@/components/wasm-bootstrap";
import { RuntimeBoot } from "@/components/runtime-boot";
import { InkTapLayer } from "@/components/ink-tap-layer";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const notoSerifSC = Noto_Serif_SC({
  weight: ["200", "300", "400", "700", "900"],
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const maShanZheng = Ma_Shan_Zheng({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-calligraphy",
  display: "swap",
});

/**
 * 站点部署根（构建期内联）。下面多处要用，提前声明避免顺序陷阱。
 * - GitHub Pages：`/taiyin-guqin`
 * - Vercel / 根部署：`""`
 */
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: "太音 · 古琴（七弦琴）打谱工具",
  description:
    "古琴又称七弦琴、琴。把看不懂的老谱变成能弹的曲子——键盘打谱、简谱转减字、打谱出声，打开网页就能用，不用装软件。",
  applicationName: "太音",
  // iOS「添加到主屏」读的是 apple-mobile-web-app-* 这组标签，
  // 不加的话从主屏打开会带上 Safari 地址栏，不像 App。
  appleWebApp: {
    capable: true,
    title: "太音",
    statusBarStyle: "default",
  },
  // Next 16 只输出标准化的 `mobile-web-app-capable`；iOS 15.4 以前不认 manifest 的
  // display:standalone，只认这个带 apple- 前缀的老名字。补一份，老机器从主屏打开
  // 才不会带 Safari 地址栏。
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
  icons: {
    icon: [
      {
        url: `${BASE_PATH}/icons/icon-192.png`,
        sizes: "192x192",
        type: "image/png",
      },
      {
        url: `${BASE_PATH}/icons/icon-512.png`,
        sizes: "512x512",
        type: "image/png",
      },
    ],
    apple: `${BASE_PATH}/icons/apple-touch-icon.png`,
  },
};

export const viewport: Viewport = {
  // 与 manifest 的 theme_color、图标底色一致：状态栏和图标不会两个颜色
  themeColor: "#0b0908",
  // 全站是深墨底。声明 light 会让浏览器把表单控件、滚动条、默认焦点框
  // 按浅色主题绘制，在深底上发白/发灰，也与 themeColor 矛盾。
  colorScheme: "dark",
  // 刘海/Home 指示条：cover 让页面铺满，刘海与指示条的避让由
  // globals.css 的 env(safe-area-inset-*) 负责（桌面 inset 恒 0）。
  viewportFit: "cover",
};

/**
 * 减字谱字体按部署路径注入。
 *
 * 字体在 `public/fonts/` 下，路径必须是 `/fonts/...`（根部署）或
 * `/taiyin-guqin/fonts/...`（GitHub Pages 子路径）。写死在 globals.css 里
 * 只能对一半：Vercel 上会请求到不存在的子路径，被 SPA rewrites 兜成
 * 200 的 HTML，浏览器解析失败后静默回退系统字体——减字谱整片退化成
 * 「散挑二」这类汉字，看起来"能用"但其实核心渲染失效。
 *
 * `NEXT_PUBLIC_BASE_PATH` 由 next.config.ts 的 `env` 在构建期内联，
 * 与 basePath / assetPrefix 同源，三处不会走偏。
 */
/**
 * 字体族名用**原名**而不是自取别名。
 *
 * 这个字体是第三方开源作品（忘机减字谱楷体，OFL 1.1），本站只是使用者。
 * 曾经把它改名成「TaiYinJianZiPuKaiTi」并抹掉版权字段分发，等于把别人的
 * 署名换成自己的——既违反 OFL，也让「字是谁做的」在开发者工具里消失。
 * 现在原样分发官方文件，族名照抄，署名在页脚与 public/fonts/README.md。
 */
const JIANZI_FONT_URL = `${BASE_PATH}/fonts/WangJiJianZiPuKaiTi.ttf`;
/*
 * `font-display: block` + 下面的 preload，而不是 `swap`：
 * 这支字体不是正文字体，减字字形靠它的 GSUB 连字拼出来。`swap` 期间
 * 回退字体会把连字前的部件汉字（「散挑二」这类）原样画出来——用户先
 * 看到一排散开的汉字、字体到了再跳变成减字，等于首屏把核心渲染的
 * 底图露出来闪一下。`block` 在阻塞期内不画字（浏览器超时后仍会
 * 回退+交换，不会无限空白），preload 又让 1.2MB 的字体与 HTML 并行
 * 下载，阻塞期通常短到无感。
 */
const JIANZI_FONT_CSS = `@font-face{font-family:"WangJiJianZiPuKaiTi";src:url("${JIANZI_FONT_URL}") format("truetype");font-weight:normal;font-style:normal;font-display:block}`;

/**
 * 首帧语言标记。
 *
 * 静态导出的 HTML 永远写着 `lang="zh-CN"`；用户上次选了英文时，读屏与
 * 浏览器翻译会按错误语言处理这几十毫秒。这段内联脚本在样式表之前改掉它，
 * 代价不到 200 字节。没选过语言就保持中文（不按浏览器语言自动切，
 * 理由见 `lib/i18n/locale.ts`）。
 *
 * 只改 `lang` 与 `data-locale`，不碰文字：文案切换由 React 水合后完成，
 * 在这里改 DOM 文本会与 React 的虚拟 DOM 打架。
 *
 * 正因为这段脚本先于 React 改了两个属性，`<html>` 必须带
 * `suppressHydrationWarning`：不然每个选过英文的用户，**每次刷新**都会在控制台
 * 留下一条水合不一致的报错。那条报错不致命，却会跟着反馈里的诊断一起交上来，
 * 让人误以为真有 bug——而它恰恰是「我们自己的报错把真报错藏了」。
 */
const LOCALE_BOOT_SCRIPT = `(function(){try{var l=localStorage.getItem("taiyin.locale");if(l!=="en"&&l!=="zh")return;var d=document.documentElement;d.lang=(l==="en")?"en":"zh-CN";d.dataset.locale=l;}catch(e){}})();`;

/**
 * 首帧「可以做动画」标记。
 *
 * 入场动画的初态是 `opacity: 0`。这条初态**必须先于首帧生效**，否则
 * 用户会先看到内容、再看到它「重新落一次」——那种双闪比没有动画更脏。
 * 但把初态直接写在 CSS 里又会把「JavaScript 没跑」变成白屏。
 *
 * 解法是两段式：CSS 的初态挂在 `html[data-motion="ready"]` 选择器上，
 * 这个属性只由本脚本在样式表应用前写入。于是——
 *
 * - 脚本跑到（正常情况）：首帧就是初态，动画干净；
 * - 脚本没跑到（JS 被禁 / CSP 拦 / 解析报错）：属性不存在，
 *   CSS 里那条选择器整体不匹配，内容**直接是最终状态**；
 * - 用户开了「减少动态效果」：不写这个属性，页面就是静止的。
 *
 * 注意与 React 水合的关系：本脚本改了 `<html>` 上的属性而服务端没有，
 * 所以 `<html>` 必须带 `suppressHydrationWarning`（已有）。
 */
const MOTION_BOOT_SCRIPT = `(function(){try{if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;document.documentElement.dataset.motion="ready";}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      // 见 LOCALE_BOOT_SCRIPT 注释：lang/data-locale 会被内联脚本先改掉
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${notoSerifSC.variable} ${maShanZheng.variable} h-full antialiased`}
    >
      <head>
        {/*
         * 减字谱楷体预加载：不预加载的话浏览器要等样式表解析、谱面文字
         * 排版时才发现要下这支 1.2MB 字体，`font-display: block` 的
         * 阻塞期就被拉长。`crossOrigin` 必须写——字体请求恒为 CORS
         * 模式，preload 不带它会被当成另一份资源重复下载。
         */}
        <link
          rel="preload"
          href={JIANZI_FONT_URL}
          as="font"
          type="font/ttf"
          crossOrigin="anonymous"
        />
        {/* 减字谱楷体：路径随部署根变化，见 JIANZI_FONT_CSS 注释 */}
        <style dangerouslySetInnerHTML={{ __html: JIANZI_FONT_CSS }} />
        {/* 首帧语言：见 LOCALE_BOOT_SCRIPT 注释 */}
        <script dangerouslySetInnerHTML={{ __html: LOCALE_BOOT_SCRIPT }} />
        {/* 首帧动效开关：见 MOTION_BOOT_SCRIPT 注释 */}
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh flex flex-col">
        {/* 全局墨涟漪：点哪儿哪儿洇开一圈，不碰任何组件自己的 DOM（见 components/ink-tap-layer.tsx） */}
        <InkTapLayer />
        {/* 只负责注册 Service Worker，不渲染任何内容（见 components/pwa-register.tsx） */}
        <PwaRegister />
        {/* S2 启动预加载 WASM：不渲染内容，让同步 getter 在客户端就绪（见 components/wasm-bootstrap.tsx） */}
        <WasmBootstrap />
        {/* 诊断钩子 + `<html lang>` 兜底（见 components/runtime-boot.tsx） */}
        <RuntimeBoot />
        {/* 墨迹晕染 SVG 滤镜（全局不可见，供 ink-bleed 类引用） */}
        <svg xmlns="http://www.w3.org/2000/svg" className="hidden" aria-hidden>
          <filter id="inkbleed">
            <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="3" result="noise" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="1.5"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </svg>
        {children}
      </body>
    </html>
  );
}
