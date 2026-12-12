import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackKo: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.": "Client ID는 점으로 이어진 두 개의 숫자입니다.",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "메시지는 정확한 내용이 담긴 카드에서 보내기를 누른 뒤에만 내 이름으로 게시됩니다 (chat.postMessage).",
  "Address Slack sent you to": "Slack이 보내 준 주소",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "에이전트가 내가 참여한 비공개 채널을 #이름으로 찾습니다 (conversations.list).",
  "Agents find a public channel by its #name (conversations.list).":
    "에이전트가 공개 채널을 #이름으로 찾습니다 (conversations.list).",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "에이전트가 내가 참여한 비공개 채널과 그 스레드를 읽습니다 (conversations.history).",
  "Agents read public channels and their threads (conversations.history).":
    "에이전트가 공개 채널과 그 스레드를 읽습니다 (conversations.history).",
  "Agents search the messages you can see (search.messages).":
    "에이전트가 내가 볼 수 있는 메시지를 검색합니다 (search.messages).",
  "Connect Slack": "Slack 연결",
  "Could not change project access": "프로젝트 액세스를 변경할 수 없습니다",
  "Could not disconnect Slack": "Slack 연결을 해제할 수 없습니다",
  "Could not finish Slack sign-in": "Slack 로그인을 완료할 수 없습니다",
  "Could not remove Slack": "Slack을 제거할 수 없습니다",
  "Could not save the Client ID": "Client ID를 저장할 수 없습니다",
  "Could not start Slack sign-in": "Slack 로그인을 시작할 수 없습니다",
  "Create your Slack app": "내 Slack 앱 만들기",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "연결 해제하면 로그인은 지워지고 Client ID와 각 프로젝트의 액세스는 유지됩니다.",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "Slack 앱이 허용하는 각 권한과 Persi가 이를 요청하는 이유입니다.",
  "Find private channels": "비공개 채널 찾기",
  "Find public channels": "공개 채널 찾기",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "{a}에서 마치세요. Slack이 다시 보내면 이 페이지가 업데이트됩니다.",
  Granted: "허용됨",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "새 앱에서 Basic Information을 열고 Client ID를 복사하세요. 비밀 정보가 아니며 client secret은 필요하지 않습니다.",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "내가 볼 수 있는 Slack 채널을 에이전트가 검색하고 읽게 합니다. 정확한 메시지가 담긴 카드에서 보내기를 누른 뒤에만 내 이름으로 게시합니다.",
  "Messages show who wrote them by name (users.info).":
    "메시지에 작성자 이름을 표시합니다 (users.info).",
  "No access": "액세스 없음",
  "No projects yet. Add one to let its agents use Slack.":
    "아직 프로젝트가 없습니다. 프로젝트를 추가하면 해당 에이전트가 Slack을 사용할 수 있습니다.",
  "Not granted": "허용 안 됨",
  "Paste the Client ID": "Client ID 붙여 넣기",
  Personal: "개인",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "개인 프로젝트는 처음부터 검색하고 읽을 수 있습니다. 다른 프로젝트는 액세스 없이 시작하니 에이전트에게 필요한 것만 켜세요.",
  "Projects on this machine": "이 컴퓨터의 프로젝트",
  "Read private channels": "비공개 채널 읽기",
  "Read public channels": "공개 채널 읽기",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "제거하면 이 컴퓨터의 로그인, Client ID, 모든 프로젝트의 Slack 액세스가 삭제됩니다.",
  "Search and read": "검색 및 읽기",
  "Search messages": "메시지 검색",
  "Search, read and send with approval": "검색, 읽기, 승인 후 보내기",
  "Send as you, after you approve": "승인 후 내 이름으로 보내기",
  "Send with approval": "승인 후 보내기",
  "Send with approval only": "승인 후 보내기만",
  "Set up Slack": "Slack 설정",
  "Show names": "이름 표시",
  "Signed in as {name}": "{name}(으)로 로그인됨",
  "Signing in": "로그인 중",
  Slack: "Slack",
  "Slack app Client ID": "Slack 앱 Client ID",
  "Slack asks you to allow the permissions, then sends you back here.":
    "Slack에서 권한을 허용하면 여기로 돌아옵니다.",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "Slack이 모든 권한을 허용하지 않았습니다. 앱의 User Token Scopes를 확인한 뒤 다시 로그인하세요.",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "Slack이 더 이상 이 로그인을 받지 않습니다. 다시 로그인하세요. 각 프로젝트의 액세스는 유지됩니다.",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "앱 이름, 돌아올 주소, 아래 7개 권한이 채워진 채로 Slack이 열립니다. 워크스페이스를 고른 뒤 앱을 만드세요.",
  "Slack permissions": "Slack 권한",
  "Slack project access": "Slack 프로젝트 액세스",
  "Slack returns to {redirectUrl}.": "Slack은 {redirectUrl}(으)로 돌아옵니다.",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Slack은 {redirectUrl}(으)로 돌아옵니다. Persi가 다른 컴퓨터에서 실행 중이면 그 페이지가 열리지 않습니다. 브라우저의 주소를 복사해 여기에 붙여 넣으세요.",
  "Slack search and read for {title}": "{title}의 Slack 검색 및 읽기",
  "Slack send with approval for {title}": "{title}의 Slack 승인 후 보내기",
  "Slack sign-in tab": "Slack 로그인 탭",
  "Slack workspace": "Slack 워크스페이스",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "이 앱이 연결된 Persi 서비스(버전 {serverVersion})가 Slack 지원보다 오래되었습니다. 사용하려면 해당 서비스를 업데이트하세요.",
  "What Persi may do in Slack": "Persi가 Slack에서 할 수 있는 일",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "내 Slack 앱으로 로그인하므로 Persi와 공유되는 것은 없습니다. 로그인은 이 컴퓨터에 남습니다.",
};
