import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsRu: PhraseCatalog = {
  "From your claude.ai account ({machine})": "Из вашей учётной записи claude.ai ({machine})",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "Claude Code на {machine} получает их из учётной записи claude.ai, в которую он вошёл. Добавляйте и удаляйте их в claude.ai > Настройки > Коннекторы. Ими пользуются только треды Claude Code на {machine}; другая машина может быть подключена к другой учётной записи.",
  "Not responding": "Не отвечает",
  "Checking {machine}…": "Проверка {machine}…",
  "Claude Code on {machine} did not answer.": "Claude Code на {machine} не ответил.",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "Claude Code на {machine} не вошёл в claude.ai.",
  "Update Persi on {machine} to see its claude.ai connectors.":
    "Обновите Persi на {machine}, чтобы увидеть коннекторы claude.ai.",
  "This claude.ai account has no connectors.": "В этой учётной записи claude.ai нет коннекторов.",
  "As reported by Claude Code on {machine}, {time}": "По данным Claude Code на {machine}, {time}",
  "Sign in once": "Войдите один раз",
  "Run it in a terminal on {machine}": "Выполните в терминале на {machine}",
  "Sign in from Claude Code on {machine}: /mcp": "Войдите из Claude Code на {machine}: /mcp",
  "Copy command: {name}": "Скопировать команду: {name}",
  "Your sign-in cannot read the tools on {machine}.":
    "Ваш вход не позволяет читать инструменты на {machine}.",
  "Connectors: {count}. Need sign-in: {waiting}.": "Коннекторы: {count}. Требуют входа: {waiting}.",
  "Check connectors": "Проверить коннекторы",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "При проверке Claude Code на {machine} обращается к каждому своему серверу.",
  "Claude Code on {machine} also has this from your claude.ai account.":
    "На {machine} этот сервер также доступен Claude Code через вашу учётную запись claude.ai.",
  "In Gemini CLI on {machine}, type": "В Gemini CLI на {machine} введите",
  "Copilot asks you to sign in the first time a thread uses it.":
    "Copilot попросит вас войти, когда тред впервые обратится к этому серверу.",
};
