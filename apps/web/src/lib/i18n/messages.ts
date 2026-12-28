/**
 * 界面词条表。
 *
 * ## 规矩：中文是唯一真相，英文必须逐键对齐
 *
 * `zh` 是源表；`en` 声明为 `Record<MessageKey, string>`——少一个键、多一个键
 * 都是**编译错误**，不是运行时回退成中文。这样「漏译」在 `tsc` 阶段就暴露，
 * 不会等到英文用户点开某个弹窗才发现半截中文。
 *
 * ## 什么该进来，什么不该
 *
 * 进来的：界面外壳与操作（导航、按钮、提示、报错、对话框）。
 * 不进来的：减字谱本身的字（散/泛/按/勾/挑…）、曲名、指法术语——
 * 它们是**谱面内容**不是界面文案，翻译它们等于篡改减字谱。
 * 需要解释术语时，写一句英文说明（如 `jianzi.term.*`），不要替换术语本身。
 *
 * ## 插值
 *
 * `{name}` 形式的占位符由 `translate()` 替换；调用方负责传全。
 * 不做复数/性别规则：这两门语言的界面文案用不上，引入 ICU 只会增加
 * 「某个键少传参数、运行时原样输出 `{count}`」这类只有用户能发现的错。
 */

import type { Locale } from "./locale";

export const zh = {
  /* ── 导航 ── */
  "nav.aria": "功能导航",
  "nav.brand": "太音",
  "nav.brandSuffix": "古琴打谱",
  "nav.brandHome": "太音 · 古琴打谱 首页",
  "nav.compose": "打谱",
  "nav.more": "更多",
  "nav.practice": "练琴",
  "nav.learn": "查与学",
  "nav.settings": "设置",
  "nav.feedback": "反馈",
  "frozen.badge": "实验",
  "frozen.note": "此功能处于冻结维护期：只修问题，不新增能力。",
  "nav.item.workspace": "打谱工作台",
  "nav.item.workspace.hint": "键盘拼减字、听音、导出",
  "nav.item.translate": "简谱转减字",
  "nav.item.translate.hint": "敲一行数字生成候选指法",
  "nav.item.recognize": "图片识别",
  "nav.item.recognize.hint": "拍老谱，逐格校正后导入",
  "nav.item.qinBoard": "琴面音位",
  "nav.item.qinBoard.hint": "七弦十三徽点哪听哪",
  "nav.item.tuner": "调音定弦",
  "nav.item.tuner.hint": "对着麦克风调七根弦",
  "nav.item.practiceAudio": "跟录音练",
  "nav.item.practiceAudio.hint": "导入老师的录音分段跟弹",
  "nav.item.recorder": "录音回听",
  "nav.item.recorder.hint": "录下自己弹的，回放对照",
  "nav.item.practiceLog": "练琴日志",
  "nav.item.practiceLog.hint": "哪天练了什么、哪句最卡",
  "nav.item.dictionary": "减字字典",
  "nav.item.dictionary.hint": "字形、释义、谱中出处",
  "nav.item.primer": "减字谱科普",
  "nav.item.primer.hint": "为什么它长成这样",
  "nav.item.yuelun": "乐论",
  "nav.item.yuelun.hint": "《荀子·乐论》读书页",

  /* ── 语言切换 ── */
  /*
   * 语言切换。值一律是语言的**自称**（English / 中文）——德语界面把德语叫
   * "Deutsch"，不是 "German"。不认识的字的用户至少认得出自己那门语言。
   * 两张表里的这两项因此完全相同，这不是漏翻。
   */
  "lang.english": "English",
  "lang.chinese": "中文",
  "lang.aria": "切换界面语言为 {lang}",

  /* ── 页面框架 ── */
  "chrome.skip": "跳到主内容",
  "chrome.backToTop": "回到顶部",
  "chrome.footer.tagline": "先选音色，再依次拼出完整减字",
  "chrome.footer.fontCredit": "减字谱字形：忘机减字谱楷体（OFL 1.1）",
  "chrome.chineseOnly":
    "此页目前只有中文。工作台、保存、导出与反馈窗口已支持英文，参考资料页仍在翻译中。",

  /* ── 工具栏 ── */
  "toolbar.undo": "撤销",
  "toolbar.undoTitle": "撤销 (Ctrl+Z / Cmd+Z)",
  "toolbar.undoDisabled": "先敲一个音或改动曲谱，才有可撤销的操作",
  "toolbar.redo": "重做",
  "toolbar.redoTitle": "重做 (Ctrl+Shift+Z / Cmd+Shift+Z)",
  "toolbar.redoDisabled": "撤销一次之后，才能重做",
  "toolbar.title": "曲谱名称",
  "toolbar.titlePlaceholder": "曲谱名称",
  "toolbar.dirty": "● 未保存",
  "toolbar.dirtyAria": "有未保存的修改",
  "toolbar.dirtyTitle": "曲谱只存在这个页面里，刷新或关闭页面会丢失",
  "toolbar.save": "保存",
  "toolbar.publish": "发布到社区",
  "toolbar.saving": "保存中…",
  "toolbar.saved": "已保存",
  "toolbar.saveFailed": "保存失败",
  "toolbar.saveTitleServer": "保存即发布到社区共享池（公开）",
  "toolbar.saveTitleBrowser": "保存到本机浏览器，换设备或清缓存会丢失",
  "toolbar.saveTitleEmpty": "先敲一个音，或点「先听一首」载入示例曲，才能保存",
  "toolbar.load": "加载",
  "toolbar.loadAria": "加载曲谱",
  "toolbar.share": "复制链接",
  "toolbar.shareAria": "复制分享链接",
  "toolbar.shareTitle": "复制这首谱的直达链接：琴友打开即可看到同一首谱",
  "toolbar.examples": "示例",
  "toolbar.examplesAria": "加载示例",
  "toolbar.export": "导出曲谱",
  "toolbar.exportPng": "位图，适合发给别人看",
  "toolbar.exportSvg": "无损缩放，适合排版",
  "toolbar.exportPdf": "走浏览器打印，「另存为 PDF」",
  "toolbar.exportText": "导出文本",
  "toolbar.exportTextHint": "简谱 + 减字两行对照",
  "toolbar.exportStructured": "结构化 JSON",
  "toolbar.exportStructuredHint": "每音指法 + 音高节奏 + 小节分段",
  "toolbar.exportMidi": "可导入 MuseScore / DAW",
  "toolbar.exportWav": "导出音频",
  "toolbar.exportWavHint": "WAV，直接能听",
  "toolbar.enginePending": "核心引擎还在加载，几秒后再试",
  "toolbar.storage.published": "已发布（公开）",
  "toolbar.storage.publishedTail": " · 任何人都看得到，再保存会直接改社区那一份",
  "toolbar.storage.server": "存即公开",
  "toolbar.storage.serverTail": " · 保存即发布到社区共享池，之后任何人都看得到",
  "toolbar.storage.browser": "存本机",
  "toolbar.storage.browserTail": " · 换设备或清缓存会丢失，可用「导出」里的文本备份",

  /* ── 设置页 ── */
  "settings.title": "设置 · 社区后端与账号",
  "settings.description":
    "填社区后端地址，登录或注册。不填也能用：打谱、播放、导出与本机保存全部离线可用。",

  /* ── 反馈 ── */
  "feedback.button": "反馈",
  "feedback.title": "反馈问题 / 提意见",
  "feedback.intro":
    "使用中哪里不对、哪里别扭，直接写在这里。提交时会自动带上当前页面与出错信息，方便我们复现。",
  "feedback.kind": "类型",
  "feedback.kind.bug": "像是个 bug",
  "feedback.kind.idea": "希望有个功能",
  "feedback.kind.content": "内容有误",
  "feedback.kind.other": "其它",
  "feedback.message": "具体说说",
  "feedback.messagePlaceholder":
    "你点了什么、看到什么、期望是什么。越具体越好复现（例如：在 390px 宽的手机上点「导出」没反应）。",
  "feedback.contact": "联系方式（可选）",
  "feedback.contactHint": "留个邮箱或微信，修好之后能告诉你；不留也能提交。",
  "feedback.screenshot": "附一张截图",
  "feedback.screenshotHint": "勾选后提交瞬间会自动截当前页面，可先预览再决定。",
  "feedback.screenshotCapture": "截取当前页面",
  "feedback.screenshotRetake": "重新截取",
  "feedback.screenshotRemove": "移除截图",
  "feedback.screenshotFailed": "截图没能生成（页面太大或浏览器限制），文字反馈仍可提交。",
  "feedback.screenshotPrivacy": "截图会拍摄整个可见页面，包含你谱面上的内容。",
  "feedback.diagnostics":
    "自动附带：当前页面、语言、窗口尺寸、浏览器标识、版本号、最近的错误记录。",
  "feedback.submit": "提交",
  "feedback.submitting": "提交中…",
  "feedback.cancel": "取消",
  "feedback.close": "关闭",
  "feedback.required": "先写两句再提交（至少 {min} 个字）。",
  "feedback.tooLong": "最多 {max} 个字，已经超出 {over} 个。",
  "feedback.ok": "收到了。我们会按你附的现场信息去复现。",
  "feedback.fail": "这次没提交成功：{reason}",
  "feedback.fallbackTitle": "后端连不上，反馈没发出去",
  "feedback.fallbackBody": "报告已经生成在下面。可以复制后发给我们，或直接重试——内容不会丢。",
  "feedback.copy": "复制报告",
  "feedback.copied": "已复制",
  "feedback.retry": "重试",
  "feedback.mailto": "用邮件发送",
  "feedback.offlineHint": "当前是纯前端版本（没有配置后端），反馈暂时只能复制后手动发送。",

  /* ── 核心输入法：统一输入框（T-M2-03） ── */
  "ime.input.aria": "减字输入",
  "ime.input.placeholder": "例：g4 · d9g4 · 大九勾四",
  "ime.input.submit": "入谱",
  "ime.input.escClear": "Esc 清空",
  "ime.input.loading": "正在装载引擎…",
  "ime.input.engineFailed": "引擎加载失败，请刷新页面；也可以展开下面的部件面板点选。",
  "ime.input.needSections": "还需要：点下面的{sections}",
  "ime.input.hintReady": "部件已齐：回车入谱，也可以继续修改。",
  "ime.issue.completeSan": "散音还缺部件，请补齐右手与弦序。",
  "ime.issue.completeFanAn": "这个谱字还缺部件，请补齐后再入谱。",
  "ime.issue.toneUnknown": "音色不在 散 / 泛 / 按 之内，请重新选择音色。",
  "ime.issue.sanNoLeft": "散音是空弦，不能带左手、徽位、分位或装饰记号。",
  "ime.issue.slideOnlyAn": "装饰记号只在按音上成立，散音或泛音请去掉装饰。",
  "ime.issue.fenFollowsHui": "分位要跟在徽位后面，请先选徽位。",
  "ime.issue.rightActionUnknown": "右手指法不在已知指法集合里，请从「右手」分区重选。",
  "ime.issue.stringRange": "弦序要在 一～七 之间，请从「弦序」分区重选。",
  "ime.issue.hui13Fen": "十三徽接分位将走 SVG 备选字形渲染（仅为提示，不阻断入谱）。",
  "ime.issue.inputUnparsed":
    "这个谱字还没写全或没看懂：例：大九勾四，或缩写 djg4。补全后再回车，也可以展开部件面板点选。",
  "ime.issue.candidatesOpen": "这个拼音对应多个部件，请在候选栏里挑一个。",
  "ime.issue.emptyInput": "输入为空，先写一个谱字或点选部件。",

  /* ── 核心输入法：候选栏（T-M2-05） ── */
  "ime.candidate.aria": "输入候选",
  "ime.candidate.option": "{label} · {slot}",
  "ime.candidate.hint": "↑↓ 选择 · 回车确认 · Esc 关闭",
} as const;

export type MessageKey = keyof typeof zh;

export const en: Record<MessageKey, string> = {
  "nav.aria": "Main navigation",
  "nav.brand": "Taiyin",
  "nav.brandSuffix": "Guqin tablature",
  "nav.brandHome": "Taiyin · guqin tablature, home",
  "nav.compose": "Compose",
  "nav.more": "More",
  "nav.practice": "Practice",
  "nav.learn": "Reference",
  "nav.settings": "Settings",
  "nav.feedback": "Feedback",
  "frozen.badge": "Experimental",
  "frozen.note": "Frozen maintenance: bug fixes only, no new features.",
  "nav.item.workspace": "Workspace",
  "nav.item.workspace.hint": "Build jianzi, listen, export",
  "nav.item.translate": "Jianpu → jianzi",
  "nav.item.translate.hint": "Type a line of numbers, get fingering",
  "nav.item.recognize": "Photo recognition",
  "nav.item.recognize.hint": "Shoot an old score, fix cells, import",
  "nav.item.qinBoard": "Qin fretboard",
  "nav.item.qinBoard.hint": "Seven strings, thirteen studs, tap to hear",
  "nav.item.tuner": "Tuner",
  "nav.item.tuner.hint": "Tune seven strings by microphone",
  "nav.item.practiceAudio": "Play along",
  "nav.item.practiceAudio.hint": "Import a teacher's recording, loop a phrase",
  "nav.item.recorder": "Record & review",
  "nav.item.recorder.hint": "Record yourself and compare",
  "nav.item.practiceLog": "Practice log",
  "nav.item.practiceLog.hint": "What you practiced, which phrase stuck",
  "nav.item.dictionary": "Jianzi dictionary",
  "nav.item.dictionary.hint": "Glyph, meaning, where it appears",
  "nav.item.primer": "What is jianzi",
  "nav.item.primer.hint": "Why the notation looks like this",
  "nav.item.yuelun": "On Music",
  "nav.item.yuelun.hint": "Reading page for Xunzi · On Music",

  "lang.english": "English",
  "lang.chinese": "中文",
  "lang.aria": "Switch interface language to {lang}",

  "chrome.skip": "Skip to main content",
  "chrome.backToTop": "Back to top",
  "chrome.footer.tagline": "Pick a timbre, then assemble each jianzi in order",
  "chrome.footer.fontCredit": "Jianzi glyphs: Wangji Jianzipu Kaishu (OFL 1.1)",
  "chrome.chineseOnly":
    "This page is in Chinese for now. The workspace, saving, exporting and the feedback window are available in English; reference pages are still being translated.",

  "toolbar.undo": "Undo",
  "toolbar.undoTitle": "Undo (Ctrl+Z / Cmd+Z)",
  "toolbar.undoDisabled": "Play a note or change the score first — nothing to undo yet",
  "toolbar.redo": "Redo",
  "toolbar.redoTitle": "Redo (Ctrl+Shift+Z / Cmd+Shift+Z)",
  "toolbar.redoDisabled": "Undo something first, then you can redo",
  "toolbar.title": "Score title",
  "toolbar.titlePlaceholder": "Score title",
  "toolbar.dirty": "● Unsaved",
  "toolbar.dirtyAria": "There are unsaved changes",
  "toolbar.dirtyTitle": "The score lives only on this page — refreshing or closing loses it",
  "toolbar.save": "Save",
  "toolbar.publish": "Publish",
  "toolbar.saving": "Saving…",
  "toolbar.saved": "Saved",
  "toolbar.saveFailed": "Save failed",
  "toolbar.saveTitleServer": "Saving publishes to the public community pool",
  "toolbar.saveTitleBrowser":
    "Saved in this browser only — lost if you switch devices or clear data",
  "toolbar.saveTitleEmpty": "Play a note, or load an example, before saving",
  "toolbar.load": "Load",
  "toolbar.loadAria": "Load a score",
  "toolbar.share": "Copy link",
  "toolbar.shareAria": "Copy share link",
  "toolbar.shareTitle": "Copy a direct link — anyone opening it sees this same score",
  "toolbar.examples": "Examples",
  "toolbar.examplesAria": "Load an example",
  "toolbar.export": "Export score",
  "toolbar.exportPng": "Bitmap, easy to send around",
  "toolbar.exportSvg": "Scales losslessly, good for layout",
  "toolbar.exportPdf": "Opens print — choose “Save as PDF”",
  "toolbar.exportText": "Text",
  "toolbar.exportTextHint": "Jianpu and jianzi, two aligned lines",
  "toolbar.exportStructured": "Structured JSON",
  "toolbar.exportStructuredHint": "Fingering, pitch, bars and sections per note",
  "toolbar.exportMidi": "Opens in MuseScore / a DAW",
  "toolbar.exportWav": "Audio",
  "toolbar.exportWavHint": "WAV, playable as-is",
  "toolbar.enginePending": "The core engine is still loading — try again in a few seconds",
  "toolbar.storage.published": "Published (public)",
  "toolbar.storage.publishedTail": " · anyone can see it; saving again edits the community copy",
  "toolbar.storage.server": "Saving publishes",
  "toolbar.storage.serverTail": " · saving puts it in the public pool, visible to everyone",
  "toolbar.storage.browser": "Stored locally",
  "toolbar.storage.browserTail":
    " · lost if you switch devices or clear data — back it up with “Export → Text”",

  "settings.title": "Settings · community backend and account",
  "settings.description":
    "Point at a community backend, sign in or register. Not required: composing, playback, export and local saving all work offline.",

  "feedback.button": "Feedback",
  "feedback.title": "Report a problem / suggest something",
  "feedback.intro":
    "Tell us what went wrong or felt awkward. We attach the current page and error details automatically so we can reproduce it.",
  "feedback.kind": "Type",
  "feedback.kind.bug": "Looks like a bug",
  "feedback.kind.idea": "Feature request",
  "feedback.kind.content": "Wrong content",
  "feedback.kind.other": "Something else",
  "feedback.message": "Details",
  "feedback.messagePlaceholder":
    "What you clicked, what you saw, what you expected. Specifics help (e.g. “on a 390px phone, tapping Export does nothing”).",
  "feedback.contact": "Contact (optional)",
  "feedback.contactHint": "An email or handle so we can tell you when it's fixed. Optional.",
  "feedback.screenshot": "Attach a screenshot",
  "feedback.screenshotHint":
    "We capture the current page at submit time — you can preview it first.",
  "feedback.screenshotCapture": "Capture current page",
  "feedback.screenshotRetake": "Capture again",
  "feedback.screenshotRemove": "Remove screenshot",
  "feedback.screenshotFailed":
    "Screenshot failed (page too large or blocked). Text feedback still submits.",
  "feedback.screenshotPrivacy":
    "The screenshot covers everything currently visible, including your score.",
  "feedback.diagnostics":
    "Attached automatically: current page, language, window size, browser identity, version, recent errors.",
  "feedback.submit": "Submit",
  "feedback.submitting": "Submitting…",
  "feedback.cancel": "Cancel",
  "feedback.close": "Close",
  "feedback.required": "Write at least {min} characters first.",
  "feedback.tooLong": "{max} characters max — {over} over.",
  "feedback.ok": "Got it. We'll use the details you attached to reproduce it.",
  "feedback.fail": "Couldn't submit: {reason}",
  "feedback.fallbackTitle": "Backend unreachable — feedback was not sent",
  "feedback.fallbackBody":
    "Your report is prepared below. Copy it and send it to us, or retry — nothing is lost.",
  "feedback.copy": "Copy report",
  "feedback.copied": "Copied",
  "feedback.retry": "Retry",
  "feedback.mailto": "Send by email",
  "feedback.offlineHint":
    "This is the static build with no backend configured, so feedback can only be copied and sent manually for now.",

  /* ── Core IME: unified note input (T-M2-03) ── */
  "ime.input.aria": "Jianzi input",
  "ime.input.placeholder": "e.g. g4 · djg4 (letters = finger/position, digit = string)",
  "ime.input.submit": "Add",
  "ime.input.escClear": "Esc clear",
  "ime.input.loading": "Loading input engine…",
  "ime.input.engineFailed":
    "Input engine failed to load. Refresh the page, or use the section panel below.",
  "ime.input.needSections": "Still needed: tap {sections} below",
  "ime.input.hintReady": "All required parts filled: press Enter to add, or keep editing.",
  "ime.issue.completeSan": "Open-string note still needs parts; fill right hand and string.",
  "ime.issue.completeFanAn": "This note is missing required parts; fill them before adding.",
  "ime.issue.toneUnknown": "Tone must be one of the three supported types; pick it again.",
  "ime.issue.sanNoLeft": "An open-string note cannot carry left-hand, hui, fen, or slide marks.",
  "ime.issue.slideOnlyAn": "Slide marks only apply to stopped notes; remove it for open or harmonic tones.",
  "ime.issue.fenFollowsHui": "A fen subdivision must follow a hui position; pick hui first.",
  "ime.issue.rightActionUnknown": "Unknown right-hand action; pick one from the right-hand section.",
  "ime.issue.stringRange": "String number must be 1 to 7; pick one from the string section.",
  "ime.issue.hui13Fen": "Hui 13 with a fen subdivision renders via SVG fallback (warning only).",
  "ime.issue.inputUnparsed":
    "Could not read this as a complete jianzi. Finish the pattern or try a code like djg4, or use the section panel.",
  "ime.issue.candidatesOpen": "Several parts match this spelling; pick one from the candidate bar.",
  "ime.issue.emptyInput": "Input is empty; type a note or pick parts first.",

  /* ── Core IME: candidate bar (T-M2-05) ── */
  "ime.candidate.aria": "Input candidates",
  "ime.candidate.option": "{label} · {slot}",
  "ime.candidate.hint": "↑↓ select · Enter confirm · Esc close",
};

/**
 * 取词条并替换 `{name}` 占位符。
 *
 * 缺键时返回键名本身（`feedback.title`），而不是空串或中文——
 * 空串会让界面上出现一块莫名其妙的空白，键名至少能一眼看出是漏配。
 */
export function translate(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const table = locale === "en" ? en : zh;
  const raw = table[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}
