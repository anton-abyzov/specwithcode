import type { PhraseCatalog } from "../../phrases";

/** Japanese: plan usage and reset lines on the Settings > Models provider cards (1804 AC-07). */
export const modelUsageCardsJa: PhraseCatalog = {
  "{percent}% left": "残り {percent}%",
  "{scope}: {percent}% left": "{scope}: 残り {percent}%",
  "resets {time}": "{time}にリセット",
  "Used up": "使い切り",
  "{scope}: used up": "{scope}: 使い切り",
  "included models still run": "プラン内のモデルは引き続き利用可能",
  "Balance {amounts}": "残高 {amounts}",
  "Balance not reported": "残高は未報告",
  "too low to run": "実行には不足",
  "Not reported by {name}": "{name} は使用量を提供しません",
  "with this sign-in": "このサインイン方法では",
  "Open usage page": "使用量ページを開く",
  "Could not read usage": "使用量を読み取れませんでした",
  "No usage reading yet": "使用量はまだ取得していません",
  "{name} does not report its sign-in": "{name} はサインイン状態を提供しません",
  "Per token": "トークン課金",
  "no plan limit to show": "表示できるプラン上限なし",
  "{name} gives no way to read its plan usage":
    "{name} はプランの使用量を読み取る手段を提供していません",
  "Each request is billed. Persi never picks this source by itself.":
    "リクエストごとに課金されます。Persi がこのソースを自動で選ぶことはありません。",
};
