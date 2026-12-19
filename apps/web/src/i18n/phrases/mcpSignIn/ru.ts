import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInRu: PhraseCatalog = {
  "Preparing link…": "Готовим ссылку…",
  "Approval link ready": "Ссылка для подтверждения готова",
  "Back to server list": "Вернуться к списку серверов",
  "The sign-in stopped on {machine}. Start again.": "Вход на {machine} прервался. Начните заново.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} перестал отвечать. Проверьте вход ещё раз, когда он снова будет доступен.",
  "Address the browser showed after approving":
    "Адрес, который браузер показал после подтверждения",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "После подтверждения страница вернётся на {machine}. Если она не откроется, скопируйте её адрес из адресной строки и вставьте сюда.",
  "Checked at {time}": "Проверено в {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "Для проверки входа нужно разрешение менять настройки на {machine}.",
  "Checking sign-in…": "Проверка входа…",
  "Checking the sign-in on {machine}…": "Проверка входа на {machine}…",
  "Could not check": "Не удалось проверить",
  "Could not open the link. Copy it into your browser.":
    "Не удалось открыть ссылку. Скопируйте её в браузер.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "Каждый ИИ-инструмент входит на сервер с веб-адресом сам. Проверка опрашивает Claude Code и Codex на {machine}; каждый вход остаётся в своём инструменте.",
  "No sign-in needed": "Вход не нужен",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "В терминале на {machine} запустите copilot, затем введите /mcp auth {name}. Оставьте терминал открытым, пока браузер не подтвердит вход.",
  "Sign-in did not finish": "Вход не завершён",
  "Try again": "Попробовать снова",
  "Not checked. Sign in from the tool: {command}":
    "Не проверено. Войдите из самого инструмента: {command}",
  "Open link": "Открыть ссылку",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "Откройте эту страницу и подтвердите. Вход сохранится только в {tool} на {machine}.",
  "Starting {tool}'s sign-in on {machine}…": "Запуск входа {tool} на {machine}…",
  "The server does not ask this tool to sign in.": "Сервер не требует входа от этого инструмента.",
  "The tool could not be asked. See the reason.":
    "Не удалось опросить инструмент. Смотрите причину.",
  "The tool did not report a sign-in for this server.":
    "Инструмент не сообщил о входе на этот сервер.",
  "The tool has no sign-in for this server yet.": "У инструмента пока нет входа на этот сервер.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "У инструмента есть вход на этот сервер. Если сервер его не примет, войдите снова.",
  "The tool sends a key from its config instead of signing in.":
    "Инструмент отправляет ключ из своей конфигурации вместо входа.",
  "This address may imitate another site. Check {host} before you sign in.":
    "Этот адрес может подражать другому сайту. Проверьте {host}, прежде чем входить.",
  "Update Persi on {machine} to check sign-in from here.":
    "Обновите Persi на {machine}, чтобы проверять вход отсюда.",
  "Uses a key": "Использует ключ",
  "{tool} on {machine} is signed in to {name}.": "{tool} на {machine} вошёл в {name}.",
  "{tool} sign-in to {name}": "Вход {tool} в {name}",
};
