"use client";

import { useT, useLocale } from "@/lib/i18n/use-t";

/**
 * 「这一页还只有中文」的说明。
 *
 * 只给英文界面看。字典、科普、乐论三页是长文，翻译要等内容审校，
 * 现在直接让英文用户掉进一屏汉字、又不解释这是怎么回事，比明说更糟：
 * 他会以为整个产品没做英文。一句说明 + 一个能用的反馈入口，就是诚实的最低成本。
 */
export function ChineseOnlyNotice() {
  const locale = useLocale();
  const t = useT();
  if (locale !== "en") return null;
  return (
    <div className="no-print mx-auto w-full max-w-4xl px-4 pt-4 sm:px-6">
      <p
        lang="en"
        className="rounded-lg border border-amber-700/25 bg-amber-900/10 px-3 py-2 text-[13px] leading-relaxed text-amber-100/80"
      >
        {t("chrome.chineseOnly")}
      </p>
    </div>
  );
}
