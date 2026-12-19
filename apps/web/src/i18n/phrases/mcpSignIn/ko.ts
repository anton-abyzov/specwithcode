import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInKo: PhraseCatalog = {
  "Preparing link…": "링크 준비 중…",
  "Approval link ready": "승인 링크가 준비되었습니다",
  "Back to server list": "서버 목록으로 돌아가기",
  "The sign-in stopped on {machine}. Start again.":
    "{machine}에서 로그인이 중단되었습니다. 다시 시작하세요.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine}이(가) 응답하지 않습니다. 다시 연결되면 로그인을 다시 확인하세요.",
  "Address the browser showed after approving": "승인 후 브라우저에 표시된 주소",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "승인하면 페이지가 {machine}(으)로 돌아갑니다. 페이지가 열리지 않으면 주소 표시줄의 주소를 복사해 여기에 붙여 넣으세요.",
  "Checked at {time}": "{time}에 확인함",
  "Checking sign-in needs permission to change settings on {machine}.":
    "로그인을 확인하려면 {machine}의 설정을 변경할 권한이 필요합니다.",
  "Checking sign-in…": "로그인 확인 중…",
  "Checking the sign-in on {machine}…": "{machine}의 로그인 확인 중…",
  "Could not check": "확인할 수 없음",
  "Could not open the link. Copy it into your browser.":
    "링크를 열 수 없습니다. 브라우저에 복사해 넣으세요.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "각 AI 도구는 웹 주소 서버에 따로 로그인합니다. 확인은 {machine}의 Claude Code와 Codex에 묻습니다. 각 로그인은 해당 도구에 남습니다.",
  "No sign-in needed": "로그인 필요 없음",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "{machine}의 터미널에서 copilot을 실행한 다음 /mcp auth {name}을 입력하세요. 브라우저에 로그인 완료가 표시될 때까지 터미널을 열어 두세요.",
  "Sign-in did not finish": "로그인이 완료되지 않았습니다",
  "Try again": "다시 시도",
  "Not checked. Sign in from the tool: {command}": "확인 안 함. 도구에서 로그인하세요: {command}",
  "Open link": "링크 열기",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "이 페이지를 열고 승인하세요. 로그인은 {machine}의 {tool}에만 저장됩니다.",
  "Starting {tool}'s sign-in on {machine}…": "{machine}에서 {tool} 로그인을 시작하는 중…",
  "The server does not ask this tool to sign in.": "서버가 이 도구에 로그인을 요구하지 않습니다.",
  "The tool could not be asked. See the reason.": "도구에 물어볼 수 없습니다. 이유를 확인하세요.",
  "The tool did not report a sign-in for this server.":
    "도구가 이 서버의 로그인을 알려 주지 않았습니다.",
  "The tool has no sign-in for this server yet.": "도구가 아직 이 서버에 로그인하지 않았습니다.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "도구가 이 서버의 로그인을 가지고 있습니다. 서버가 거부하면 다시 로그인하세요.",
  "The tool sends a key from its config instead of signing in.":
    "도구가 로그인 대신 설정의 키를 보냅니다.",
  "This address may imitate another site. Check {host} before you sign in.":
    "이 주소는 다른 사이트를 흉내 낼 수 있습니다. 로그인하기 전에 {host}을(를) 확인하세요.",
  "Update Persi on {machine} to check sign-in from here.":
    "여기서 로그인을 확인하려면 {machine}의 Persi를 업데이트하세요.",
  "Uses a key": "키 사용",
  "{tool} on {machine} is signed in to {name}.":
    "{machine}의 {tool}이(가) {name}에 로그인했습니다.",
  "{tool} sign-in to {name}": "{tool}의 {name} 로그인",
};
