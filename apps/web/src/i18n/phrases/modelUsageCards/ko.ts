import type { PhraseCatalog } from "../../phrases";

/** Korean: plan usage and reset lines on the Settings > Models provider cards (1804 AC-07). */
export const modelUsageCardsKo: PhraseCatalog = {
  "{percent}% left": "{percent}% 남음",
  "{scope}: {percent}% left": "{scope}: {percent}% 남음",
  "resets {time}": "{time} 재설정",
  "Used up": "모두 사용함",
  "{scope}: used up": "{scope}: 모두 사용함",
  "included models still run": "포함된 모델은 계속 사용 가능",
  "Balance {amounts}": "잔액 {amounts}",
  "Balance not reported": "잔액 보고 없음",
  "too low to run": "실행하기에 부족",
  "Not reported by {name}": "{name}에서 사용량을 제공하지 않음",
  "with this sign-in": "이 로그인 방식에서는",
  "Open usage page": "사용량 페이지 열기",
  "Could not read usage": "사용량을 읽지 못함",
  "No usage reading yet": "아직 사용량 정보 없음",
  "{name} does not report its sign-in": "{name}에서 로그인 상태를 제공하지 않음",
  "Per token": "토큰당 과금",
  "no plan limit to show": "표시할 요금제 한도 없음",
  "{name} gives no way to read its plan usage":
    "{name}은(는) 요금제 사용량을 읽을 방법을 제공하지 않습니다",
  "Each request is billed. Persi never picks this source by itself.":
    "요청마다 요금이 청구됩니다. Persi는 이 소스를 스스로 선택하지 않습니다.",
};
