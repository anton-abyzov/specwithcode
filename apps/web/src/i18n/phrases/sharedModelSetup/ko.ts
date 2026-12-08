import type { PhraseCatalog } from "../../phrases";

/** The shared model setup card on Settings > Models > Tracks (1711). */
export const sharedModelSetupKo: PhraseCatalog = {
  Advisor: "어드바이저",
  "Advisor brief budget": "어드바이저 요약 예산",
  "Advisor consults per run": "실행당 어드바이저 상담 횟수",
  "Advisor context limit": "어드바이저 컨텍스트 한도",
  "Advisor model": "어드바이저 모델",
  "Already the same": "이미 같음",
  "An edit here reaches every paired machine within a minute; one that is offline catches up when it is back.":
    "여기서 변경하면 1분 안에 페어링된 모든 기기에 반영됩니다. 오프라인 기기는 돌아오면 따라잡습니다.",
  Behind: "뒤처짐",
  "Claude's own advisor": "Claude 자체 어드바이저",
  Complex: "복잡",
  Daily: "일상",
  Dismiss: "닫기",
  "Each machine's current setup is kept on this device, so it can be put back.":
    "각 기기의 현재 설정은 이 기기에 보관되어 되돌릴 수 있습니다.",
  "Fallback order": "대체 순서",
  "Fallback order and exclusions": "대체 순서와 제외",
  "In sync": "동기화됨",
  "It may not take settings from this window; allow it on {machine} in Settings > Machines.":
    "이 창의 설정을 받지 않습니다. {machine}의 설정 > 기기에서 허용하세요.",
  Joining: "참여 중",
  "Keep for this machine only": "이 기기에만 유지",
  "Last changed on {machine}, {time}": "마지막 변경: {machine}, {time}",
  Machines: "기기",
  "Machines that were offline take it when they are back.":
    "오프라인이던 기기는 돌아오면 받습니다.",
  "Model setup saved": "모델 설정을 저장했습니다",
  "Never continue on": "이어서 사용하지 않음",
  Offline: "오프라인",
  "Offline, catches up when back": "오프라인, 돌아오면 따라잡음",
  "One model setup on all your machines": "모든 기기에서 하나의 모델 설정",
  "Own setup for {sections}": "{sections}은(는) 자체 설정",
  "Put back my edit": "내 변경 되돌리기",
  Review: "리뷰",
  "Review finished work automatically": "완료된 작업 자동 리뷰",
  "Review tier": "리뷰 티어",
  "Share one model setup": "하나의 모델 설정 공유",
  "Share {machine}'s setup with every machine": "{machine}의 설정을 모든 기기와 공유",
  Shared: "공유됨",
  "Shared model setup": "공유 모델 설정",
  "Shared setup": "공유 설정",
  "Sources order": "소스 순서",
  "Start from": "시작 기준",
  "Takes the shared setup from a paired machine when it is back online.":
    "다시 온라인이 되면 페어링된 기기에서 공유 설정을 받습니다.",
  "This machine": "이 기기",
  "This machine only": "이 기기만",
  "This window cannot change settings on {machine}. It takes the shared setup from a paired machine that may; allow it on {machine} in Settings > Machines > Who can run work here.":
    "이 창은 {machine}의 설정을 바꿀 수 없습니다. {machine}은(는) 바꿀 수 있는 페어링된 기기에서 공유 설정을 받습니다. {machine}의 설정 > 기기 > 여기서 작업을 실행할 수 있는 사람에서 허용하세요.",
  "Tracks and Sources order": "트랙과 소스 순서",
  "Tracks, the Sources order, Review, the advisor and fallback are then the same on every paired machine, and an edit on any of them reaches the rest. Each machine can still keep a section as its own. Pick the setup to start from:":
    "트랙, 소스 순서, 리뷰, 어드바이저, 대체가 페어링된 모든 기기에서 같아지고, 어느 기기에서 변경해도 나머지에 반영됩니다. 각 기기는 섹션을 자체 설정으로 유지할 수 있습니다. 시작할 설정을 고르세요:",
  "Use its old setup there only": "그 기기에서만 이전 설정 사용",
  "Use one model setup on all your machines": "모든 기기에서 하나의 모델 설정 사용",
  "Use the shared setup": "공유 설정 사용",
  "Your edit from {time} was replaced by a newer one from {machine}.":
    "{time}의 내 변경이 {machine}의 더 새로운 변경으로 바뀌었습니다.",
  "Your edit is the shared setup again": "내 변경이 다시 공유 설정이 되었습니다",
  "Your other machines share one model setup. {machine} takes it within a minute of reaching one of them.":
    "다른 기기들이 하나의 모델 설정을 공유합니다. {machine}은(는) 그중 하나에 연결되면 1분 안에 받습니다.",
  adds: "추가:",
  "billed per token here": "여기서는 토큰당 과금",
  "changes effort or Ultracode of": "노력 수준 또는 Ultracode 변경:",
  "its billing is unknown here": "여기서는 과금 방식을 알 수 없음",
  "its source here does not list this model": "여기의 소스는 이 모델을 제공하지 않음",
  "its source is not set up here": "여기에 소스가 설정되지 않음",
  "not installed here": "여기에 설치되지 않음",
  removes: "제거:",
  reorders: "순서 변경:",
  "runs without Ultracode here": "여기서는 Ultracode 없이 실행",
  "signed out here": "여기서 로그아웃됨",
  "{list}: {row} is skipped on this machine, {reason}. It stays in the shared setup.":
    "{list}: {row}은(는) 이 기기에서 건너뜁니다({reason}). 공유 설정에는 남아 있습니다.",
  "{machine} uses its old setup again, for itself only":
    "{machine}이(가) 이전 설정을 다시 사용합니다(해당 기기만)",
  "{machine}'s model setup is shared": "{machine}의 모델 설정이 공유됩니다",
  On: "켬",
  Off: "끔",
  none: "없음",
};
