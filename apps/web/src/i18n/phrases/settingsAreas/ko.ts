import type { PhraseCatalog } from "../../phrases";

/** Settings' five areas and the pages that took General's rows (1685). */
export const settingsAreasKo: PhraseCatalog = {
  "{area} pages": "{area} 페이지",
  "Open Keybindings": "단축키 열기",
  Voice: "음성",
  Photos: "사진",
  Diffs: "변경 사항",
  "Thread behavior": "스레드 동작",
  "Power and background work": "전원 및 백그라운드 작업",
  Tools: "도구",
  Composer: "입력창",
  "Photo approval": "사진 승인",
  "Whether photos you send Persi need your approval will be set here.":
    "Persi에게 보내는 사진에 승인이 필요한지 여기에서 설정하게 됩니다.",
  "Live voice with OpenAI": "OpenAI 실시간 음성",
  "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.":
    "기본값은 내장 음성 기능입니다. 별도 음성 요금이 없으며 API 키도 필요하지 않습니다. Persi의 답변은 사용자의 에이전트 계정에서 처리합니다.",
  "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.":
    "GPT-Live를 켜면 음성이 OpenAI로 전송됩니다. OpenAI는 ChatGPT 또는 코딩 에이전트 구독과 별도로 사용자의 API 계정에 요금을 청구합니다.",
  "Dictation keyboard shortcut": "받아쓰기 단축키",
  "Set with the other shortcuts on the Keybindings page.":
    "다른 단축키와 함께 Keybindings 페이지에서 설정합니다.",
  "On for {on} of {total} machines": "기기 {total}대 중 {on}대에서 켜짐",
  "On for {on} of {total} copies": "사본 {total}개 중 {on}개에서 켜짐",
  "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "기기마다 다릅니다: {onNames}에서 켜짐, {offNames}에서 꺼짐. 전환하면 모든 기기에서 켜집니다.",
  "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy.":
    "이 프로젝트의 사본마다 다릅니다: {onNames}에서 켜짐, {offNames}에서 꺼짐. 전환하면 모든 사본에서 켜집니다.",
  Differs: "서로 다름",
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.":
    "이 페이지가 바꾸는 기기나 사본의 값이 서로 다릅니다. 전환하면 모두 같은 값으로 설정됩니다.",
  Tracks: "트랙",
  "Sign in needed": "로그인 필요",
  "Sign-in not checked yet": "로그인 아직 확인 안 됨",
  "Not ready": "준비되지 않음",
  "Not on this machine": "이 기기에 없음",
  "{percent}% used": "{percent}% 사용",
  "Open full usage": "전체 사용량 열기",
  "{name} is now number {position}": "{name}이(가) 이제 {position}번입니다",
  "Move to top": "맨 위로 이동",
  "Move {name}": "{name} 이동",
  "Reorder {name}, position {position}. Option and an arrow key moves it.":
    "{name} 순서 변경, {position}번. Option과 화살표 키로 이동합니다.",
  "Show the {count} other sources for {name}": "{name}의 다른 소스 {count}개 보기",
  "Only the first source is kept for a model; the others follow the Sources order below.":
    "모델마다 첫 번째 소스만 저장됩니다. 나머지는 아래 소스 순서를 따릅니다.",
  "Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.":
    "기본 순서입니다. 드래그하거나 ⌥↑, ⌥↓로 바꿀 수 있습니다.",
  "This source never runs first by itself here: it is billed per use, its billing is unknown, or this track does not run on it.":
    "이 소스는 여기서 자동으로 먼저 실행되지 않습니다. 사용량 과금이거나, 과금 방식을 알 수 없거나, 이 트랙에서 사용하지 않는 소스입니다.",
  AI: "AI",
  Instructions: "지침",
  Defaults: "기본값",
  "Manage providers": "제공자 관리",
  "Built-in choice": "기본 선택",
  "{model} on {source}": "{source}의 {model}",
  "{title} is the same on every machine": "이제 모든 기기에서 {title}이(가) 같습니다",
  "Your machines use different models here.": "기기마다 여기서 다른 모델을 씁니다.",
  "(other settings)": "(다른 설정)",
  "Use this on all machines": "모든 기기에서 사용",
  "Not connected, so not updated: {machines}.": "연결되지 않아 업데이트되지 않음: {machines}.",
  "Shows {machine} alone, so a change stays there.":
    "{machine}만 보여 주므로 변경이 그 기기에만 남습니다.",
  "{count} more off or not installed.": "{count}개가 더 꺼져 있거나 설치되지 않았습니다.",
  "Settings, with AI on its own": "설정, AI는 따로",
  "{percy}, {machines}, {projects} and {app} list their pages beside them, AI holds {models}, {providers}, {instructions}, integrations, skills and mods, and each page says This project, This machine or This device.":
    "{percy}, {machines}, {projects}, {app}은 옆에 페이지를 나열하고, AI에는 {models}, {providers}, {instructions}, 연동, 스킬, 모드가 있으며, 각 페이지에는 이 프로젝트, 이 기기 또는 이 장치가 표시됩니다.",
  "{title} is the same on every connected machine":
    "이제 연결된 모든 기기에서 {title}이(가) 같습니다",
  "Not available on {machines}": "{machines}에서는 사용할 수 없음",
};
