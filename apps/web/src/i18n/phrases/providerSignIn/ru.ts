import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInRu: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}": "Другие входы GitHub на {environmentLabel}",
  "These are not Copilot CLI's own sign-in.": "Это не собственный вход Copilot CLI.",
  "Installed on {environmentLabel}. Not signed in yet.":
    "Установлено на {environmentLabel}. Вход ещё не выполнен.",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "Установлено на {environmentLabel}. Вход ещё не подтверждён.",
  "Not installed on {environmentLabel} yet.": "На {environmentLabel} ещё не установлено.",
  "Could not read the sign-in state on {environmentLabel}.":
    "Не удалось прочитать состояние входа на {environmentLabel}.",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "Ждём, пока {environmentLabel} сообщит об этом провайдере. Состояние входа пока неизвестно.",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "Если пропустить, провайдер останется на {environmentLabel} без входа. Он не сможет запускать треды там, пока вы не войдёте в «Настройки > Провайдеры».",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "Установлено на {environmentLabel}. Google отклонил этот аккаунт для Gemini CLI.",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Вход в Google выполнен, но Gemini CLI больше не поддерживает личные аккаунты Google (бесплатные, Google AI Pro или Ultra). Войдите с ключом API Gemini, через Vertex AI или с лицензией Gemini Code Assist Standard или Enterprise.",
  "Use an API key": "Использовать API-ключ",
  "The check did not finish. Try again in a moment.":
    "Проверка не завершилась. Повторите попытку чуть позже.",
  "Check status": "Проверить статус",
  "Could not check the sign-in. Try again.": "Не удалось проверить вход. Повторите попытку.",
  "Checked: signed in.": "Проверено: вход выполнен.",
  "Checked: sign-in failed.": "Проверено: войти не удалось.",
  "Checked: sign-in could not be verified.": "Проверено: вход не удалось подтвердить.",
  "Checked: not signed in yet.": "Проверено: вход ещё не выполнен.",
  "Check {account} sign-in": "Проверить вход в {account}",
  "Check sign-in": "Проверить вход",
  "Checking your {account} sign-in on {environmentLabel}…":
    "Проверяем ваш вход в {account} на {environmentLabel}…",
  "Checking the sign-in on {environmentLabel}…": "Проверяем вход на {environmentLabel}…",
};
