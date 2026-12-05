import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddKo: PhraseCatalog = {
  "The machine did not confirm the change.": "컴퓨터가 변경 사항을 확인해 주지 않았습니다.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "글자로 시작하는 이름을 사용하세요. 글자, 숫자, -, _만 쓸 수 있습니다.",
  "Tick at least one tool.": "도구를 하나 이상 선택하세요.",
  "Fill in {key} first.": "먼저 {key} 항목을 입력하세요.",
  "The machine did not show the change.": "컴퓨터에 변경 사항이 나타나지 않았습니다.",
  "Add a server": "서버 추가",
  "Add {server}": "{server} 추가",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "서버의 설치 안내 페이지에서 제공하는 내용을 붙여넣으세요. 웹 주소, 명령 또는 설정 블록입니다.",
  "Web address, command or settings block": "웹 주소, 명령 또는 설정 블록",
  "Popular servers": "인기 서버",
  "What will be added": "추가될 내용",
  Kind: "종류",
  Address: "주소",
  "In each tool, if the server asks for it.": "서버가 요청하면 각 도구에서.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "이것은 프로그램입니다. 선택한 각 컴퓨터에서 내 계정 권한으로 실행됩니다.",
  "Which AI tools get it": "추가할 AI 도구",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode는 {tool}에 웹 주소를 추가할 수 없습니다",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "도구마다 자체 목록이 있습니다. 스레드를 실행하는 도구가 선택되어 있으면 그 스레드에서 이 서버가 보입니다. Grok Build 스레드는 Claude Code의 목록을 읽습니다.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Cursor나 Gemini CLI 같은 다른 AI 도구는 {machine}에 설치하면 여기에 표시됩니다.",
  Where: "위치",
  "Also add on": "함께 추가할 컴퓨터",
  "This overlaps with something built in": "기본 제공 기능과 겹칩니다",
  "Open {page}: {tool}": "{page} 열기: {tool}",
  "Add anyway": "그래도 추가",
  "Checking {machine}…": "{machine} 확인 중…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "저장하기 전에는 아무것도 기록되지 않습니다. 백업이 남으므로 되돌릴 수 있습니다.",
  "Cannot be added on {machine}": "{machine}에 추가할 수 없습니다",
  "Not added": "추가되지 않음",
  "Where it was added": "추가된 위치",
  "One step left: sign in once in each tool": "한 단계 남음: 각 도구에서 한 번씩 로그인하세요",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server}에서 로그인을 요청하면 각 도구에서 한 번씩 로그인하세요. SpecWithCode는 로그인 여부를 볼 수 없으므로 추측하지 않습니다.",
  "In a terminal on {machine}, run": "{machine}의 터미널에서 실행",
  "Tools pick the change up when they next start.":
    "도구는 다음에 시작할 때 변경 사항을 반영합니다.",
  "This sign-in cannot change files on {machine}":
    "이 로그인으로는 {machine}의 파일을 변경할 수 없습니다",
  "Update SpecWithCode on {machine} to add servers from here.":
    "여기에서 서버를 추가하려면 {machine}의 SpecWithCode를 업데이트하세요.",
  "None of the ticked AI tools is installed on {machine}.":
    "선택한 AI 도구 중 {machine}에 설치된 것이 없습니다.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "{machine}의 도구에 이름이 {name}인 서버가 이미 있습니다. {machine} 컴퓨터는 건너뜁니다. 포함하려면 이 서버의 이름을 바꾸거나 그 서버를 제거하세요.",
  "Agents here already browse and click in your signed-in Chrome.":
    "여기 에이전트는 이미 로그인된 Chrome에서 탐색하고 클릭합니다.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "이 서버는 성능 트레이스, 네트워크 로그 같은 Chrome 개발자 도구를 추가합니다.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "여기 에이전트는 이미 앱 내 브라우저에서 페이지를 열고, 클릭하고, 스크린샷을 찍습니다.",
  "This server adds a separate browser that it starts itself.":
    "이 서버는 직접 시작하는 별도의 브라우저를 추가합니다.",
  "Agents here already see the screen, click and type in Mac apps.":
    "여기 에이전트는 이미 화면을 보고 Mac 앱에서 클릭하고 입력합니다.",
  "This server adds its own way of controlling the screen.":
    "이 서버는 화면을 제어하는 자체 방식을 추가합니다.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "여기 에이전트는 이미 iOS Simulator와 Android Emulator를 엽니다.",
  "This server adds its own simulator commands.": "이 서버는 자체 시뮬레이터 명령을 추가합니다.",
  "On {machine} only.": "{machine}에만.",
  "Save on {machines}": "{machines}에 저장",
  "This is not a web address, a command or a settings block.":
    "웹 주소, 명령, 설정 블록 중 어느 것도 아닙니다.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "SSE 서버입니다. SpecWithCode는 streamable HTTP를 사용하는 웹 주소를 추가합니다. 공급업체에 해당 주소를 문의하세요.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "{command} 프로그램 경로는 상대 경로여서 도구마다 같은 파일을 가리키지 않을 수 있습니다. 전체 경로를 사용하세요.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode는 {cli}의 {flag} 옵션을 다른 도구로 옮길 수 없습니다. 제거하거나 “세부 정보 직접 입력”을 사용하세요.",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "이 명령에 쓰인 {feature} 기능은 설정 파일에 담을 수 없습니다. 서버를 시작하는 기본 명령을 붙여넣으세요.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode는 “{cli} mcp add …” 줄을 읽습니다. 이 줄은 “{cli} mcp {verb}”입니다.",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "“{key}” 설정은 이 블록이 작성된 도구에서만 작동하므로 SpecWithCode가 다른 도구에 추가할 수 없습니다. 제거하거나 “세부 정보 직접 입력”을 사용하세요.",
  "This block has {count} servers. Paste one at a time.":
    "이 블록에는 서버가 {count}개 있습니다. 한 번에 하나씩 붙여넣으세요.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "이미지와 동영상. 브라우저 로그인, Higgsfield 크레딧을 사용합니다.",
  "In the browser, after you add it. No key to paste.":
    "추가한 후 브라우저에서. 붙여넣을 키가 없습니다.",
  "Generations use your Higgsfield credits at the standard rates.":
    "생성 시 Higgsfield 크레딧이 표준 요금으로 사용됩니다.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "이슈, 풀 리퀘스트, 코드 검색. 개인 액세스 토큰이 필요합니다.",
  "With a GitHub personal access token, pasted below.":
    "아래에 붙여넣은 GitHub 개인 액세스 토큰으로.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "GitHub의 Claude Code 및 Codex용 공식 가이드는 개인 액세스 토큰을 사용합니다.",
  "GitHub personal access token": "GitHub 개인 액세스 토큰",
  "Issues and projects. Browser sign-in.": "이슈와 프로젝트. 브라우저 로그인.",
  "Pages and databases. Browser sign-in.": "페이지와 데이터베이스. 브라우저 로그인.",
  "Only members of a workspace can connect; guests are refused.":
    "워크스페이스 멤버만 연결할 수 있으며 게스트는 거부됩니다.",
  "Errors and traces. Browser sign-in.": "오류와 트레이스. 브라우저 로그인.",
  "Current library docs. No sign-in.": "최신 라이브러리 문서. 로그인 없음.",
  "None needed. An API key from Context7 raises the limits.":
    "필요 없음. Context7의 API 키가 있으면 한도가 올라갑니다.",
  "Designs and components. Browser sign-in.": "디자인과 컴포넌트. 브라우저 로그인.",
  "How many calls you get depends on your Figma plan and seat.":
    "호출 가능 횟수는 Figma 요금제와 시트에 따라 다릅니다.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma는 Claude Code, Cursor처럼 자체 목록에 있는 AI 도구만 허용합니다.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine}에서는 기록하기 전에 변경 사항을 보여 줄 수 없는 버전이 실행 중입니다. 업데이트하면 이 페이지에 추가 상자가 표시됩니다.",
  "Pick one below, or paste what the server's setup page gives you.":
    "아래에서 하나를 고르거나 서버의 설치 안내 페이지에서 제공하는 내용을 붙여넣으세요.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server}에서 로그인할 브라우저 창을 엽니다. SpecWithCode는 로그인 여부를 볼 수 없으므로 추측하지 않습니다.",
  "{machine} did not answer": "{machine}에서 응답이 없습니다",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "로그인",
  "a server": "서버",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "경로 {path}는 상대 경로라서 도구마다 다른 폴더에서 찾게 됩니다. 전체 경로를 사용하세요.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "인수 {argument}는 셸 변수를 사용하는데, 설정 파일에는 담을 수 없습니다. 실제 값으로 바꾸세요.",
  "This block turns the server off. Remove “{key}” to add it.":
    "이 블록은 서버를 끕니다. 추가하려면 “{key}”를 제거하세요.",
  "This command has a quote that is never closed. Paste the whole command.":
    "이 명령에는 닫히지 않은 따옴표가 있습니다. 명령 전체를 붙여 넣으세요.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "이 명령은 안에서 다른 명령을 실행하는데, 설정 파일에는 그것을 담을 수 없습니다. 서버를 시작하는 단순한 명령을 붙여 넣으세요.",
};
