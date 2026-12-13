import type { PhraseCatalog } from "../../phrases";

/** Korean: the compact Allowed list and the Hetzner setup line in Settings > Machines (1710). */
export const allowedDevicesKo: PhraseCatalog = {
  "1 device": "기기 1대",
  "{count} devices": "기기 {count}대",
  "1 Mac": "Mac 1대",
  "{count} Macs": "Mac {count}대",
  "1 phone": "휴대폰 1대",
  "{count} phones": "휴대폰 {count}대",
  "1 tablet": "태블릿 1대",
  "{count} tablets": "태블릿 {count}대",
  "1 Linux": "Linux 1대",
  "{count} Linux": "Linux {count}대",
  "1 Windows": "Windows 1대",
  "{count} Windows": "Windows {count}대",
  "1 other": "기타 1대",
  "{count} other": "기타 {count}대",
  "1 iPhone": "iPhone 1대",
  "{count} iPhones": "iPhone {count}대",
  "1 iPad": "iPad 1대",
  "{count} iPads": "iPad {count}대",
  "1 needs a check": "1대 확인 필요",
  "{count} need a check": "{count}대 확인 필요",
  "Remove {device}": "{device} 제거",
  "No Hetzner token on this machine yet.": "이 머신에 아직 Hetzner 토큰이 없습니다.",
  "On {device}, find the code for {machine}": "{device}에서 {machine}용 코드를 찾으세요",
  "Use the code for {machine} on the device you want to allow":
    "허용할 기기에 표시된 {machine}용 코드를 입력하세요",
  "Each machine needs its own approval. Review other requests in Settings > Machines.":
    "머신마다 별도의 승인이 필요합니다. 다른 요청은 설정 > 머신에서 확인하세요.",
  "Later hides this request for {machine} across devices.":
    "“나중에”를 선택하면 모든 기기에서 {machine}에 대한 이 요청이 숨겨집니다.",
  "Hidden here only. Could not save Later on {machine}.":
    "여기에서만 숨겼습니다. {machine}에 “나중에” 선택을 저장하지 못했습니다.",
};
