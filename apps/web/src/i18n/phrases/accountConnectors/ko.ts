import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsKo: PhraseCatalog = {
  "From your claude.ai account ({machine})": "claude.ai 계정에서 ({machine})",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "{machine}의 Claude Code는 로그인한 claude.ai 계정에서 이 항목들을 가져옵니다. claude.ai > 설정 > 커넥터에서 추가하거나 제거하세요. {machine}의 Claude Code 스레드만 사용하며, 다른 기기는 다른 계정에 로그인되어 있을 수 있습니다.",
  "Not responding": "응답 없음",
  "Checking {machine}…": "{machine} 확인 중…",
  "Claude Code on {machine} did not answer.": "{machine}의 Claude Code가 응답하지 않았습니다.",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "{machine}의 Claude Code가 claude.ai에 로그인되어 있지 않습니다.",
  "Update Persi on {machine} to see its claude.ai connectors.":
    "claude.ai 커넥터를 보려면 {machine}의 Persi를 업데이트하세요.",
  "This claude.ai account has no connectors.": "이 claude.ai 계정에는 커넥터가 없습니다.",
  "As reported by Claude Code on {machine}, {time}": "{machine}의 Claude Code 보고 기준, {time}",
  "Sign in once": "한 번 로그인",
  "Run it in a terminal on {machine}": "{machine}의 터미널에서 실행하세요",
  "Sign in from Claude Code on {machine}: /mcp": "{machine}의 Claude Code에서 로그인: /mcp",
  "Copy command: {name}": "명령 복사: {name}",
  "Your sign-in cannot read the tools on {machine}.":
    "이 로그인으로는 {machine}의 도구를 읽을 수 없습니다.",
  "Connectors: {count}. Need sign-in: {waiting}.": "커넥터: {count}. 로그인 필요: {waiting}.",
  "Check connectors": "커넥터 확인",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "확인하면 {machine}의 Claude Code에 요청하며, Claude Code가 각 서버에 연결합니다.",
  "Claude Code on {machine} also has this from your claude.ai account.":
    "{machine}의 Claude Code는 claude.ai 계정을 통해서도 이 서버를 사용할 수 있습니다.",
  "In Gemini CLI on {machine}, type": "{machine}의 Gemini CLI에서 다음을 입력하세요",
  "Copilot asks you to sign in the first time a thread uses it.":
    "스레드에서 이 서버를 처음 사용할 때 Copilot이 로그인을 요청합니다.",
};
