import type { PhraseCatalog } from "../../phrases";

/** Settings' five areas and the pages that took General's rows (1685). */
export const settingsAreasRu: PhraseCatalog = {
  "{area} pages": "Страницы раздела {area}",
  "Open Keybindings": "Открыть сочетания клавиш",
  Voice: "Голос",
  Photos: "Фото",
  Diffs: "Диффы",
  "Thread behavior": "Поведение тредов",
  "Power and background work": "Питание и фоновая работа",
  Tools: "Инструменты",
  Composer: "Поле ввода",
  "Photo approval": "Одобрение фото",
  "Whether photos you send Persi need your approval will be set here.":
    "Здесь будет настройка: нужно ли ваше одобрение для фото, которые вы отправляете Persi.",
  "Live voice with OpenAI": "Голосовое общение с OpenAI",
  "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.":
    "По умолчанию используется встроенная речь. Отдельной платы за голос нет, ключ API не нужен. За ответы Persi отвечает ваш аккаунт агента.",
  "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.":
    "Если включить GPT-Live, аудио будет передаваться в OpenAI. OpenAI выставляет счёт за использование API отдельно от подписки на ChatGPT или агента для программирования.",
  "Dictation keyboard shortcut": "Сочетание клавиш для диктовки",
  "Set with the other shortcuts on the Keybindings page.":
    "Задаётся вместе с другими сочетаниями на странице Keybindings.",
  "On for {on} of {total} machines": "Вкл. на {on} из {total} машин",
  "On for {on} of {total} copies": "Вкл. в {on} из {total} копий",
  "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "Машины расходятся: включено на {onNames}, выключено на {offNames}. Переключение включит на всех машинах.",
  "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy.":
    "Копии проекта расходятся: включено на {onNames}, выключено на {offNames}. Переключение включит во всех копиях.",
  Differs: "Различается",
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.":
    "У машин или копий, которые меняет эта страница, разные значения. Переключение задаст всем одно значение.",
  Tracks: "Треки",
  "Sign in needed": "Нужно войти",
  "Sign-in not checked yet": "Вход ещё не проверен",
  "At its limit": "Лимит исчерпан",
  "Not ready": "Не готово",
  "Not on this machine": "Нет на этой машине",
  "{percent}% used": "Использовано {percent}%",
  "on {source}": "на {source}",
  "Open full usage": "Открыть всё использование",
  "Six areas": "Шесть разделов",
  "{percy}, {machines}, {models}, {agents}, {projects} and {app} each list their pages beside them, and each page says This project, This machine or This device.":
    "У разделов {percy}, {machines}, {models}, {agents}, {projects} и {app} страницы перечислены рядом, и на каждой странице указано: Этот проект, Эта машина или Это устройство.",
  "{name} is now number {position}": "{name} теперь номер {position}",
  "Move to top": "Переместить в начало",
  "Move {name}": "Переместить {name}",
  "Reorder {name}, position {position}. Option and an arrow key moves it.":
    "Изменить порядок {name}, позиция {position}. Option и стрелка перемещают его.",
  "Show the {count} other sources for {name}": "Показать другие источники для {name} ({count})",
  "Only the first source is kept for a model; the others follow the Sources order below.":
    "Для модели сохраняется только первый источник; остальные идут в порядке раздела «Источники» ниже.",
  "Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.":
    "Порядок по умолчанию. Перетащите или используйте ⌥↑ и ⌥↓, чтобы изменить его.",
  "A source billed per use or with unknown billing never runs first by itself. Move it in Sources below to name it.":
    "Источник с оплатой за использование или с неизвестной оплатой никогда не запускается первым сам. Чтобы выбрать его, переместите его в разделе «Источники» ниже.",
};
