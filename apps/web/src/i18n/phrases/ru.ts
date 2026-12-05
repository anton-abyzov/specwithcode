import type { PhraseCatalog } from "../phrases";
import { syncRu } from "./sync/ru";
import { handoffRu } from "./handoff/ru";
import { iphoneRu } from "./iphone/ru";
import { machineLabelsRu } from "./machineLabels/ru";
import { actionMachineRu } from "./actionMachine/ru";
import { coordinatorMessagesRu } from "./coordinatorMessages/ru";
import { providerSignInRu } from "./providerSignIn/ru";
import { limitHopsRu } from "./limitHops/ru";
import { installedPagesRu } from "./installedPages/ru";
import { guidedTourRu } from "./guidedTour/ru";
import { helperChatsRu } from "./helperChats/ru";
import { skillInstallScopeRu } from "./skillInstallScope/ru";
import { accountConnectorsRu } from "./accountConnectors/ru";
import { mcpSignInRu } from "./mcpSignIn/ru";
import { deviceStepsRu } from "./deviceSteps/ru";
import { previewUnreachableRu } from "./previewUnreachable/ru";
import { guidedAddRu } from "./guidedAdd/ru";
import { starNoticeRu } from "./starNotice/ru";
import { featureLoadRu } from "./featureLoad/ru";

/** Russian Settings titles and labels. "тред" for thread, as in the message catalog. */
export const ru: PhraseCatalog = {
  ...syncRu,
  ...skillInstallScopeRu,
  ...accountConnectorsRu,
  ...mcpSignInRu,
  ...deviceStepsRu,
  ...previewUnreachableRu,
  ...guidedAddRu,
  ...starNoticeRu,
  ...featureLoadRu,
  ...handoffRu,
  ...iphoneRu,
  ...machineLabelsRu,
  ...actionMachineRu,
  ...coordinatorMessagesRu,
  ...providerSignInRu,
  ...limitHopsRu,
  ...installedPagesRu,
  ...guidedTourRu,
  ...helperChatsRu,
  About: "О приложении",
  "Accent color": "Акцентный цвет",
  Account: "Аккаунт",
  "Account name": "Имя аккаунта",
  "Accounts & integrations": "Аккаунты и интеграции",
  Actions: "Действия",
  "Add a device with a code": "Добавить устройство по коду",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "Добавьте этот проект на другой машине. На каждой машине работает свой координатор.",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "Сделайте этот проект и тот же проект на другой машине одним проектом. Каждая машина сохраняет свой координатор.",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "Нужно обновление: на этой машине версия, вышедшая до того, как у каждой машины появился свой координатор.",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "Выберите {project} на другой машине. Он войдёт в этот проект и сохранит свой координатор.",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "Выберите {project} на другой машине. После связывания это один проект; каждая машина сохраняет свой координатор.",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} присоединился к проекту; повторите, чтобы завершить его добавление на {kept}.",
  "Runs its own coordinator for this project.": "Запускает свой координатор для этого проекта.",
  "Update SpecWithCode on {machine} to link projects.":
    "Обновите SpecWithCode на {machine}, чтобы связывать проекты.",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "Используйте эту машину из браузера на телефоне или другом компьютере, в том числе когда SpecWithCode Connect выключен или недоступен. Приложению SpecWithCode с той же учётной записью Connect код не нужен.",
  "Add a device": "Добавить устройство",
  "Add a machine": "Добавить машину",
  "Add project starts in": "Папка для новых проектов",
  Advanced: "Дополнительно",
  "Advanced connections": "Расширенные подключения",
  "Adversarial review": "Состязательное ревью",
  "Agent browser access": "Доступ агентов к браузеру",
  "Agent computer access": "Доступ агентов к компьютеру",
  "Agent device access": "Доступ агентов к устройствам",
  "Agent installation": "Установка агентов",
  "Agent instructions": "Инструкции для агентов",
  Agents: "Агенты",
  "Agents are paused": "Агенты приостановлены",
  "Alert when a thread needs you": "Уведомлять, когда тред ждёт вас",
  "Also back up syncs to the repository's remote":
    "Также сохранять синхронизации в удалённый репозиторий",
  "Also served by": "Также обслуживается",
  "Also treat these as secrets": "Также считать секретами",
  App: "Приложение",
  "App folder": "Папка приложения",
  "App folder size": "Размер папки приложения",
  Appearance: "Внешний вид",
  Archive: "Архив",
  "Archive confirmation": "Подтверждение архивации",
  "Archive inactive chats": "Архивировать неактивные чаты",
  "Archived threads": "Архивные треды",
  Arguments: "Аргументы",
  "Artifacts and logs": "Артефакты и логи",
  Assistant: "Ассистент",
  "Authorized clients": "Авторизованные клиенты",
  "Auto model routing": "Автовыбор модели",
  "Auto-resolve verified merged threads": "Автоматически закрывать проверенные смерженные треды",
  "Auto-resume limited threads": "Автовозобновление тредов на лимите",
  "Auto-show floating preview": "Автопоказ плавающего превью",
  "Automatic worktree cleanup": "Автоочистка worktree",
  "Background activity": "Фоновая активность",
  Behavior: "Поведение",
  "Binary path": "Путь к исполняемому файлу",
  "Bitbucket credentials": "Учётные данные Bitbucket",
  "Branch naming instructions": "Правила именования веток",
  "Branch prefix": "Префикс ветки",
  Browser: "Браузер",
  "Browser profile for agents": "Профиль браузера для агентов",
  "Browser profiles": "Профили браузера",
  "Browser recording frame rate": "Частота кадров записи браузера",
  "CODEX_HOME path": "Путь CODEX_HOME",
  "Capture animations": "Анимация снимка",
  "Capture flash": "Вспышка при снимке",
  "Capture shortcut": "Сочетание клавиш для снимка",
  "Capture sound": "Звук снимка",
  "Chat history": "История чатов",
  "Chat width": "Ширина чата",
  "ChatGPT account": "Аккаунт ChatGPT",
  "Check for updates automatically": "Проверять обновления автоматически",
  Checkouts: "Рабочие копии",
  Chrome: "Chrome",
  "Chrome for agents": "Chrome для агентов",
  "Claude in Chrome (optional)": "Claude в Chrome (необязательно)",
  "Claude workflow mode": "Режим процессов Claude",
  "Claude workflows": "Процессы Claude",
  "Code & machines": "Код и машины",
  "Code font": "Шрифт кода",
  "Codex runtime": "Среда выполнения Codex",
  "Collapse composer on scroll": "Сворачивать поле ввода при прокрутке",
  "Color scheme": "Цветовая схема",
  "Colors & themes": "Цвета и темы",
  "Compact archived chats": "Сжимать архивные чаты",
  "Composer context": "Контекст поля ввода",
  Confirmations: "Подтверждения",
  "Connect private machines automatically": "Подключать частные машины автоматически",
  "Context window indicator": "Индикатор контекстного окна",
  "Continue threads after restarts": "Продолжать треды после перезапуска",
  Contrast: "Контраст",
  "Could not check SpecWithCode Connect": "Не удалось проверить SpecWithCode Connect",
  "Could not load your phones": "Не удалось загрузить ваши телефоны",
  "Cursor account": "Аккаунт Cursor",
  "Cursor account usage": "Использование аккаунта Cursor",
  "Custom worktree folder": "Своя папка для worktree",
  Danger: "Опасная зона",
  "Data & privacy": "Данные и приватность",
  "Default browser appearance": "Оформление браузера по умолчанию",
  "Default browser profile": "Профиль браузера по умолчанию",
  "Default browser viewport": "Размер окна браузера по умолчанию",
  "Default browser zoom": "Масштаб браузера по умолчанию",
  "Default diff file state": "Состояние файлов в диффе по умолчанию",
  "Default merge method": "Способ слияния по умолчанию",
  "Default model": "Модель по умолчанию",
  "Delete confirmation": "Подтверждение удаления",
  "Delete inactive worktrees": "Удалять неактивные worktree",
  "Delete merged worktrees": "Удалять смерженные worktree",
  "Delete old browser artifacts": "Удалять старые артефакты браузера",
  "Delete old rotated logs": "Удалять старые ротированные логи",
  "Delete old scratch folders": "Удалять старые черновые папки",
  "Delete unchanged worktrees": "Удалять неизменённые worktree",
  "Delete worktrees with deleted threads": "Удалять worktree удалённых тредов",
  "Design systems": "Дизайн-системы",
  "Detailed history": "Подробная история",
  "Device hosts": "Хосты устройств",
  "Device hub": "Хаб устройств",
  Devices: "Устройства",
  Diagnostics: "Диагностика",
  "Diagnostics report": "Отчёт диагностики",
  "Diff colors": "Цвета диффа",
  "Diff layout": "Вид диффа",
  "Different actions across environments": "Разные действия в разных окружениях",
  "Display name": "Отображаемое имя",
  "Download in the background": "Загружать в фоне",
  Driver: "Драйвер",
  "Environment identification": "Идентификация окружения",
  "Environment-wide setting. Select an environment to change it.":
    "Настройка для всего окружения. Выберите окружение, чтобы изменить её.",
  Environments: "Окружения",
  Error: "Ошибка",
  "Everyday work": "Повседневная работа",
  "Follow change request templates": "Следовать шаблонам запросов на изменение",
  "Follow-up behavior": "Поведение при уточнениях",
  "Font smoothing": "Сглаживание шрифтов",
  General: "Общие",
  "Git fetch interval": "Интервал git fetch",
  "GitHub accounts and token": "Аккаунты и токен GitHub",
  "GitHub sharing": "Публикация на GitHub",
  "Glass opacity": "Прозрачность стекла",
  "Google account": "Аккаунт Google",
  "Hardest work": "Самые сложные задачи",
  "Health check interval": "Интервал проверки состояния",
  "Help improve SpecWithCode": "Помочь улучшить SpecWithCode",
  "Hide whitespace changes": "Скрывать изменения пробелов",
  "Hold webhooks while offline": "Задерживать вебхуки в офлайне",
  "Host & collection": "Хост и сбор данных",
  "In-app notifications": "Уведомления в приложении",
  "Include app text": "Включать текст приложения",
  "Install automatically": "Устанавливать автоматически",
  "Instrumented application I/O": "Отслеживаемый ввод-вывод приложения",
  Integrations: "Интеграции",
  Interface: "Интерфейс",
  "Interface font": "Шрифт интерфейса",
  "Keep active chats per project": "Активных чатов на проект",
  "Keep awake while sessions work": "Не засыпать, пока работают сессии",
  "Keep this project's threads ready to move": "Держать треды проекта готовыми к переносу",
  "Keep threads ready to move": "Держать треды готовыми к переносу",
  Keybindings: "Сочетания клавиш",
  Language: "Язык",
  "Latest Failures": "Последние сбои",
  "Learned model preferences": "Изученные предпочтения моделей",
  "Limited permissions": "Ограниченные права",
  "Linked routine": "Связанная рутина",
  "Live Processes": "Активные процессы",
  "Live process tree": "Дерево активных процессов",
  "Load balancing": "Балансировка нагрузки",
  "MCP connections": "Подключения MCP",
  Machines: "Машины",
  Messaging: "Сообщения",
  "Minimum tier": "Минимальный уровень",
  Model: "Модель",
  "Model tier per task": "Уровень модели для задачи",
  "Model tiers": "Уровни моделей",
  Models: "Модели",
  Mods: "Моды",
  "Most Common Failures": "Самые частые сбои",
  Motion: "Анимация",
  "Moving work": "Перенос работы",
  "Moving work between machines": "Перенос работы между машинами",
  "Name and icon": "Имя и значок",
  "Native sessions": "Нативные сессии",
  "Network access": "Доступ к сети",
  "New keybinding": "Новое сочетание клавиш",
  "New threads": "Новые треды",
  "No hubs configured.": "Хабы не настроены.",
  "No matching routines": "Нет подходящих рутин",
  "No routines": "Нет рутин",
  "No routines for active projects": "Нет рутин для активных проектов",
  "No routines match these filters": "Нет рутин под эти фильтры",
  "Open links in": "Открывать ссылки в",
  "Open source licenses": "Лицензии открытого ПО",
  Organization: "Организация",
  "Other machines": "Другие машины",
  "Other thread alerts": "Другие уведомления тредов",
  Overrides: "Переопределения",
  "Paid API models": "Платные модели API",
  "Pair a phone": "Подключить телефон",
  "Pair a phone with a private QR code": "Подключить телефон по приватному QR-коду",
  "Panel animations": "Анимация панелей",
  "Pause running work after": "Приостанавливать работу через",
  Permissions: "Разрешения",
  "Personal assistant": "Личный ассистент",
  Phone: "Телефон",
  "Plan mode (legacy)": "Режим плана (устаревший)",
  "Proactive panels": "Проактивные панели",
  "Product improvement and diagnostics": "Улучшение продукта и диагностика",
  Project: "Проект",
  "Project defaults and overrides": "Настройки проекта по умолчанию и переопределения",
  "Project grouping": "Группировка проектов",
  "Project order": "Порядок проектов",
  "Project overview": "Обзор проекта",
  "Projects & threads": "Проекты и треды",
  "Prompt font": "Шрифт промпта",
  "Provider update checks": "Проверка обновлений провайдеров",
  Providers: "Провайдеры",
  "Providers Auto may use": "Провайдеры для автовыбора",
  "Publish agent activity": "Публиковать активность агентов",
  "Purge deleted chats": "Очищать удалённые чаты",
  "Quality preference": "Приоритет качества",
  "Quit shortcut": "Сочетание для выхода",
  "Reconnect the selected environment to change this setting.":
    "Переподключите выбранное окружение, чтобы изменить эту настройку.",
  "Refresh upstreams at startup": "Обновлять upstream при запуске",
  "Regular and frontier models": "Обычные и передовые модели",
  "Remove agent credits when merging": "Убирать упоминания агентов при слиянии",
  "Resource History": "История ресурсов",
  "Resource monitor": "Монитор ресурсов",
  "Resource timeline": "Хронология ресурсов",
  "Response streaming": "Потоковый вывод ответов",
  "Response style": "Стиль ответов",
  "Restart automatically when idle": "Перезапускать автоматически в простое",
  "Restart when idle waits up to": "Перезапуск в простое ждёт до",
  "Retry once on the usual model": "Повторить один раз на обычной модели",
  "Review depth": "Глубина ревью",
  "Reviewer order": "Порядок ревьюеров",
  "Rich text composer": "Форматированный ввод",
  "Routine unavailable": "Рутина недоступна",
  Routines: "Рутины",
  Runtime: "Среда выполнения",
  Search: "Поиск",
  "Search settings": "Поиск по настройкам",
  "Secret files": "Секретные файлы",
  "Send shortcut": "Сочетание для отправки",
  "Server environment": "Окружение сервера",
  "Server listener": "Слушатель сервера",
  "Set on the Project page": "Задаётся на странице проекта",
  Settings: "Настройки",
  "Settings breadcrumb": "Навигация по настройкам",
  Setup: "Настройка",
  "Setup unavailable": "Настройка недоступна",
  "Shadow home path": "Путь теневой домашней папки",
  "Show What you can do": "Показывать «Что можно сделать»",
  "Show key presses in recordings": "Показывать нажатия клавиш в записях",
  "Show mouse presses in recordings": "Показывать клики мыши в записях",
  "Show skills in slash menu": "Показывать навыки в меню /",
  "Sidebar (inbox)": "Боковая панель (входящие)",
  "Sidebar (legacy)": "Боковая панель (устаревшая)",
  "Simulator limit": "Лимит симулятора",
  "Simulator support": "Поддержка симулятора",
  Skills: "Навыки",
  "Slowest Spans": "Самые медленные спаны",
  SnapShots: "Снимки",
  "Snooze limited threads": "Откладывать треды на лимите",
  "Source Control": "Контроль версий",
  "Source control": "Контроль версий",
  "Source control writer model": "Модель для текстов контроля версий",
  "Source control writing style": "Стиль текстов контроля версий",
  "Span Logs": "Логи спанов",
  "SpecWithCode Browser extension": "Расширение браузера SpecWithCode",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "Аккаунт SpecWithCode Connect",
  "SpecWithCode service": "Служба SpecWithCode",
  "Start from origin": "Начинать от origin",
  Storage: "Хранилище",
  Submodules: "Подмодули",
  "Suggested prompts": "Предлагаемые промпты",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "Правила команды",
  Telegram: "Telegram",
  "Telegram channel": "Канал Telegram",
  "Terminal font": "Шрифт терминала",
  "Text generation": "Генерация текста",
  "Text generation model": "Модель генерации текста",
  Themes: "Темы",
  "Third-party notices": "Уведомления о стороннем ПО",
  "This connection does not have permission to change environment settings.":
    "У этого подключения нет прав на изменение настроек окружения.",
  "This machine": "Эта машина",
  "Thread notifications": "Уведомления тредов",
  "Time format": "Формат времени",
  "What threads show": "Что показывают треды",
  "Top Span Names": "Частые имена спанов",
  "Trace Diagnostics": "Диагностика трассировки",
  "Try first": "Пробовать сначала",
  "Turn summary": "Сводка хода",
  Typography: "Типографика",
  "Unavailable selection": "Недоступный выбор",
  "Unpin confirmation": "Подтверждение открепления",
  "Update required": "Требуется обновление",
  "Update track": "Канал обновлений",
  "Usage data": "Данные об использовании",
  "Usage reporting": "Отчёты об использовании",
  "Usage reporting only": "Только отчёты об использовании",
  "Use Jev for decisions": "Использовать Jev для решений",
  "Use machines with unknown usage": "Использовать машины с неизвестным расходом",
  "Use quota before it resets": "Тратить квоту до сброса",
  "Use worktrees": "Использовать worktree",
  Variables: "Переменные",
  Version: "Версия",
  "Voice calls with the coordinator": "Голосовые звонки с координатором",
  "WSL backend": "Бэкенд WSL",
  "WSL only": "Только WSL",
  "Warn when the app folder is large": "Предупреждать, когда папка приложения большая",
  "When a thread finishes": "Когда тред завершается",
  "Who can run work here": "Кто может запускать здесь работу",
  "Word wrap": "Перенос строк",
  "Working section (beta)": "Раздел «В работе» (бета)",
  Workspace: "Рабочее пространство",
  "Worktree branch naming": "Именование веток worktree",
  "Worktree cleanup": "Очистка worktree",
  "Worktree storage": "Хранилище worktree",
  Worktrees: "Worktree",
  "Your data": "Ваши данные",
  "specweave-studio.json is invalid": "Файл specweave-studio.json некорректен",
  "Clear settings search": "Очистить поиск по настройкам",
  "No settings found": "Ничего не найдено",
  "Settings search results": "Результаты поиска по настройкам",
  "Settings sections": "Разделы настроек",
  "Settings section": "Раздел настроек",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "Короткий список на странице «Обзор», где отмечено то, что вы уже настроили. Исчезает, когда всё готово.",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "Короткая заметка в конце каждого хода: что сделано, что дальше, открытые вопросы. Помогает следующей машине продолжить.",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "В этой рабочей копии есть specweave-studio.json, но он не разбирается, поэтому все действия и значки из него игнорируются. Проверьте синтаксис JSON и значения значков.",
  "API keys, base URLs, and other per-instance CLI settings.":
    "API-ключи, базовые URL и другие настройки CLI для этого экземпляра.",
  "Add provider": "Добавить провайдера",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "Добавьте удалённые машины с установленными симуляторами или эмуляторами: выбранные окружения подключатся по SSH и сами настроят инструменты для устройств.",
  "Adjust the contrast of colors and borders across the interface.":
    "Настройте контраст цветов и границ во всём интерфейсе.",
  "Allow workers": "Разрешить исполнителей",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "Также показывать навыки в меню команд /. Навыки всегда появляются, когда вы вводите $.",
  "Animate captured windows into your draft.": "Анимировать перенос захваченных окон в черновик.",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "Добавляется к промпту для названия. Модель возвращает полное имя ветки, без префиксов и суффиксов.",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "Архивировать завершённые чаты после 30 дней без активности. Запущенные, остановленные, закреплённые, запланированные чаты и сохранённые черновики защищены. История остаётся доступной. Очистка worktree настраивается отдельно и сохраняет незакоммиченную или неотправленную работу.",
  "Ask before deleting a thread and its chat history.":
    "Спрашивать перед удалением треда и истории его чата.",
  "Ask before unpinning a thread from the pinned section.":
    "Спрашивать перед откреплением треда из раздела закреплённых.",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "Автовыбор берёт только провайдеров, которые включены здесь, авторизованы и не превысили порог использования. Исполнитель никогда не переходит к провайдеру, который вы выключили.",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "Автоматически возобновлять прерванные треды после обновления, сбоя или перезапуска машины в выбранных окружениях.",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "«Сбалансированно» использует уровни ниже. «Экономия» переносит рутинную работу с текстом (переводы, расшифровки, сводки, исследования) на экономичные модели. «Всегда лучшая модель» оставляет каждую задачу на её обычной модели.",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "Хабы CLIProxyAPI показывают квоты аккаунтов Codex и пропускают аккаунты Claude. Добавление хаба не подключает его модели к чатам SpecWithCode.",
  "Check installed provider CLIs for newer available versions.":
    "Проверять, есть ли новые версии установленных CLI провайдеров.",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "Выберите уведомления о завершении, сбоях и зависаниях. Для запросов ввода есть отдельный переключатель ниже. «Отключить» выключает все системные уведомления.",
  "Choose colors for additions and deletions, including change counts.":
    "Выберите цвета для добавлений и удалений, включая счётчики изменений.",
  "Choose how Dev and Nightly environments are identified.":
    "Выберите, как обозначаются окружения Dev и Nightly.",
  "Choose how new worktree branches are named from your first message.":
    "Выберите, как новые ветки worktree называются по вашему первому сообщению.",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "Выберите одно окружение, чтобы изменить его список. Действие, добавленное здесь, появится во всех выбранных окружениях.",
  "Choose the sound played when capture starts.":
    "Выберите звук, который играет при начале захвата.",
  "Choose when Enter sends a prompt or inserts a new line":
    "Выберите, когда Enter отправляет промпт, а когда вставляет новую строку",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "Выберите, где создаются новые изолированные рабочие копии. Папка проекта не меняется. Существующие worktree остаются на месте.",
  "Code blocks, diffs, file previews, and the terminal.":
    "Блоки кода, диффы, превью файлов и терминал.",
  "Combine matching repositories across environments.":
    "Объединять одинаковые репозитории в разных окружениях.",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "Команды, которые выполняются в рабочей копии проекта или его worktree, с необязательными сочетаниями клавиш.",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "Краткие агенты начинают с результата в нескольких простых предложениях и отправляют координаторам итог и путь или ссылку, которые его подтверждают, а не пересказ своих шагов. Подробные агенты объясняют свои шаги. Ошибки, падающие тесты и предупреждения безопасности в обоих случаях выводятся полностью.",
  "Couldn't load the WSL backend state.": "Не удалось загрузить состояние бэкенда WSL.",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "Создаёт worktree от последней подходящей ветки в origin, а не от вашей локальной ветки.",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "Создаёт worktree этого проекта от последней подходящей ветки в origin, а не от локальной ветки.",
  "Current version of the application.": "Текущая версия приложения.",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "Удалять папки в черновой папке, в которых ничего не менялось столько дней. Папки, которые использует тред, проект, сессия агента, терминал или запущенный процесс, всегда сохраняются. Удалённые папки никуда не копируются. Выключено, пока вы не включите.",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "Удалять неактивные ротированные логи через столько дней. Текущие логи сохраняются.",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "Удалять сохранённые снимки браузера через столько дней. Старые ссылки на снимки перестанут открываться.",
  "Device that runs this provider.": "Устройство, на котором работает этот провайдер.",
  "Device unavailable": "Устройство недоступно",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "«Выключено» запрещает нативные процессы и Ultracode. «По запросу» запускает их, когда вы попросите. «Автоматически» включает Ultracode для тредов, где он не задан. Собственный переключатель Ultracode у модели и уровень рассуждений задаются в выборе модели.",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "Удалять сырой журнал событий чатов, которые архивированы и не менялись столько дней. Их сообщения, шаги, заголовки и ссылки на пул-реквесты остаются доступными. По умолчанию 2 дня.",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "У каждого аккаунта свой экземпляр Codex и свой вход. Выберите другой аккаунт на странице входа.",
  "Enable a provider to choose its regular and frontier models.":
    "Включите провайдера, чтобы выбрать его обычные и передовые модели.",
  Environment: "Окружение",
  "Environment variables": "Переменные окружения",
  "Every routine here belongs to an archived project.":
    "Все рутины здесь относятся к архивному проекту.",
  "Everything outside code blocks and the terminal.": "Всё, кроме блоков кода и терминала.",
  "Fetch and verify a new release as soon as it is found.":
    "Загружать и проверять новый релиз сразу, как только он найден.",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "Сворачивать треды, которые работают или наблюдают, в раздел «В работе». Они возвращаются наверх входящих, когда нужны вам.",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "Например, specweave-studio или studio/ дают studio/add-search. Оставьте пустым, чтобы не было префикса.",
  Headers: "Заголовки",
  "Higher values make menus, dialogs, and the composer more solid.":
    "Чем больше значение, тем плотнее меню, диалоги и поле ввода.",
  "Highlight mouse presses and held buttons in new recordings.":
    "Подсвечивать клики и зажатые кнопки мыши в новых записях.",
  "Hold mode also quits on two quick presses.":
    "В режиме удержания выход также срабатывает на два быстрых нажатия.",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "Не давать уснуть в простое, пока сессия работает, чтобы ходы на этой машине продолжались. Если закрыть крышку, машина всё равно уснёт.",
  "Include text and controls when the app makes them available.":
    "Включать текст и элементы управления, когда приложение их предоставляет.",
  "Install and manage Antigravity.": "Установка и управление Antigravity.",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "Оставлять управление веткой и worktree под полем ввода после начала треда.",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "Хранить сырой журнал событий каждого чата (подробности для воспроизведения) столько дней. Более старая активность сворачивается в сам чат: сообщения, шаги, заголовки и ссылки на пул-реквесты остаются доступными. Чаты, связанные с другой машиной или ещё работающие, никогда не сворачиваются. По умолчанию 7 дней.",
  "Link SpecWithCode Connect on the other machine":
    "Подключите SpecWithCode Connect на другой машине",
  "Make a join line there": "Создайте там строку для подключения",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "Отмечать папку приложения, когда она превышает этот размер или когда её часть вырастает на 10 ГБ и больше между проверками. Размер проверяется каждые шесть часов. Уведомление появляется, только когда заканчивается место на самом диске.",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "Максимальная частота записи. 30 кадров/с экономят процессор и место; 60 кадров/с плавнее.",
  "Measured a few minutes after the app starts, then every six hours.":
    "Измеряется через несколько минут после запуска приложения, затем каждые шесть часов.",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "Модель для текстов контроля версий и имён веток или закладок. «Выключено» использует модель генерации текста окружения.",
  "Monospace font": "Моноширинный шрифт",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "Сколько симуляторов и эмуляторов может работать одновременно на каждом хосте устройств. Запуск следующего не удастся, пока один не будет выключен. Физические устройства не считаются.",
  "No coding agent is installed and enabled there.":
    "Там не установлен и не включён ни один агент для кода.",
  "No routines match this machine and project selection.":
    "Нет рутин для выбранной машины и проекта.",
  "No task routes below this tier, whatever its class allows.":
    "Ни одна задача не опускается ниже этого уровня, что бы ни разрешал её класс.",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "Уведомления о зависимостях, ресурсах и дополнительных инструментах, которые использует SpecWithCode.",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "Уведомлять, когда треду нужен ваш ответ или одобрение. Сначала подключите уведомления выше. «Отключить» на этом устройстве важнее этого переключателя.",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "Выключено по умолчанию. Сервер отправляет события использования продукта, только если в его окружении STUDIO_TELEMETRY_ENABLED равно true.",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "На этой машине перезапускать загруженное обновление приложения после пяти минут без активности клавиатуры и мыши, когда не ждут ни работа, ни вопросы. Никогда не останавливает идущую работу. Выключите, чтобы устанавливать при выходе или по кнопке «Перезапустить». У каждой машины своя настройка.",
  "One literal argument per row, in launch order.": "Один аргумент в строке, в порядке запуска.",
  "One moment.": "Одну секунду.",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "По одному на строку, как в .gitignore: settings.local.json или config/keys/. Копия предлагает их, только если вы включаете секреты. Запись с ~/, например ~/.config/acme/token.json, показывается, чтобы вы скопировали её сами; файлы входа и запуска никогда не показываются.",
  "Only the box you write prompts in. Mono works well here.":
    "Только поле, где вы пишете промпты. Здесь хорошо подходит моноширинный шрифт.",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "Сначала открывать связанные пул-реквесты. Иначе открывать «Изменения» при правках минимум 3 файлов или 50 строк.",
  "Optional marker shown in the picker.": "Необязательная метка в списке выбора.",
  "Order of projects in the sidebar project picker and command palette.":
    "Порядок проектов в выборе проекта на боковой панели и в палитре команд.",
  "Page zoom applied to new browser tabs.": "Масштаб страницы для новых вкладок браузера.",
  "Paste the join line here": "Вставьте сюда строку для подключения",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "Безвозвратно удалять сообщения, шаги и вложения чатов, удалённых столько дней назад, чтобы база данных оставалась небольшой. По умолчанию 7 дней; отменить нельзя.",
  "Preparing managed setup.": "Подготовка управляемой настройки.",
  "Preparing sign-in.": "Подготовка входа.",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "Профили разделяют cookie и входы. Данные инкогнито удаляются при закрытии приложения. Агенты открывают каждую вкладку без входа, если вы не выбрали для них профиль.",
  "Prompt sent to the agent": "Промпт для агента",
  "Provider setup is read-only.": "Настройка провайдера доступна только для чтения.",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "Отправляет каждую синхронизацию в origin в refs/specwithcode/handoff, включая незакоммиченные и неотслеживаемые файлы. Для переноса это не нужно. Ваши ветки никогда не отправляются.",
  Query: "Запрос",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "Показывает лимиты плана и историю Cursor, читая вход в Cursor на этой машине. У Cursor нет публичного API использования, поэтому это выключено, пока вы не включите.",
  "Turn on Cursor account usage?": "Включить использование аккаунта Cursor?",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "У Cursor нет публичного API использования. Приложение читает ваш вход в Cursor и вызывает закрытые эндпоинты Cursor. По словам Cursor, это нарушает его условия и может привести к блокировке аккаунта.",
  "Reconnect this device to set up its provider, or select another device.":
    "Переподключите это устройство, чтобы настроить его провайдера, или выберите другое устройство.",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "Обновлять в фоне статус, версии и модели провайдеров. 0 выключает.",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "Убирать распознанные строки об участии агентов из сообщений merge и squash на GitHub, оставляя соавторов-людей. Включая автослияние. Не касается очередей слияния, слияния стеков и существующих коммитов.",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "Удалять неиспользуемые worktree при удалении активных или архивных тредов. Worktree с локальными изменениями сохраняются.",
  Rename: "Переименовать",
  "Require a second click on the inline archive action before a thread is archived.":
    "Требовать второго нажатия на встроенную кнопку архивации, прежде чем тред будет архивирован.",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "Закрывать только когда все нужные пул-реквесты смержены, а последний ход записал подтверждение доставки: push, слияние, деплой и проверку. Одно слияние или неизвестное подтверждение оставляют тред активным.",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "Сворачивать поле ввода существующего треда в одну строку при прокрутке переписки. Чтобы развернуть, наведите фокус на поле или начните печатать.",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Вернуть Build/Plan, /plan, /default и Shift+Tab. «Выключено» использует режим сборки.",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "Вернуть деревья тредов по проектам вместо плоской боковой панели по умолчанию.",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "Вернуть вкладки «Проекты» и «Недавние» с закреплением и откладыванием вместо проектов и чатов.",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "Продолжать разговоры, принадлежащие агентам, как треды SpecWithCode.",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "Возобновлять остановки по лимиту в объявленное время сброса. Каждый тред может отменить своё запланированное продолжение.",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "Запускать выбранный дистрибутив WSL вместе с Windows. Проекты остаются в своей текущей файловой системе.",
  "Selected by SpecWithCode.": "Выбирается SpecWithCode.",
  "Set how fast panels open and close.": "Задайте скорость открытия и закрытия панелей.",
  "Set how wide messages and the composer can grow on large screens.":
    "Задайте, насколько широкими могут быть сообщения и поле ввода на больших экранах.",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "Задайте, скрывает ли панель диффа по умолчанию изменения только в пробелах.",
  "Shared Codex config, sessions, and state.": "Общие конфигурация, сессии и состояние Codex.",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "Показывать Percy, вашего личного ассистента, на боковой панели и в палитре команд. «Выключено» скрывает его, не удаляя чаты.",
  "Show a gentle cue on the captured window.": "Показывать мягкую подсказку на захваченном окне.",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "Показывать всплывающее уведомление, когда другой тред завершается, падает или ждёт ввода либо одобрения, пока приложение в фокусе.",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "Показывать диффы друг под другом или рядом. Переключатель на панели диффа тоже меняет это.",
  "Show formatted Markdown as you type.": "Показывать форматированный Markdown по мере ввода.",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "Показывать нажатые клавиши и сочетания в новых записях. Поля паролей исключаются.",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "Показывать плавающее превью, когда агент открывает браузер или устройство, если агент не указал иначе.",
  "Shown for this project group in the sidebar and thread lists.":
    "Показывается для этой группы проектов на боковой панели и в списках тредов.",
  "Shown in the provider list and model picker.":
    "Показывается в списке провайдеров и в выборе модели.",
  "Shown in the provider list, the model picker and Limits.":
    "Показывается в списке провайдеров, в выборе модели и в лимитах.",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "Показывает использование контекстного окна круговым индикатором в поле ввода, с отметкой места, где разговор сжимается.",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "Откладывать остановки по лимиту до объявленного времени сброса. Вместе с автовозобновлением треды продолжатся, когда проснутся.",
  "Source Control Providers": "Провайдеры контроля версий",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "Начинать с развёрнутых или свёрнутых файлов при открытии диффов или вкладки «Код» пул-реквеста.",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "По умолчанию автовыбор тратит использование подписки. Провайдеры с оплатой за токены (кредиты API) не используются, если не разрешены здесь, и только до выбранного уровня. Автовыбор никогда не добавляет ключ, не входит в аккаунт и не покупает кредиты.",
  "Switches the hosted app release channel.": "Переключает канал релизов размещённого приложения.",
  "System default follows your browser or OS clock preference.":
    "«Системный» следует настройке часов браузера или ОС.",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "Размер вкладки для вас и агентов. «Заполнить» подгоняет под панель; другие размеры показывают панель устройства.",
  "Terminal output, independent from code blocks and diffs.":
    "Вывод терминала, отдельно от блоков кода и диффов.",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "Самый дешёвый уровень, который может использовать каждый тип задач. Код, ревью, дизайн и финальная анимация никогда не опускаются ниже Standard; прочая работа остаётся на Frontier. Неясные задачи остаются на своей обычной модели.",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "Цветовая схема, которую предпочитают страницы. «Системная» следует настройке ОС.",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "Обычная модель делает повседневную работу; передовая включается, когда нужна самая сильная, например для ревью на передовой глубине.",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "Затем идущая работа останавливается для обновления, приложение перезапускается, а запущенные и стоящие в очереди треды продолжаются после него.",
  "This routine no longer exists or is outside the selected project scope.":
    "Эта рутина больше не существует или не входит в выбранные проекты.",
  "Try again in a moment.": "Попробуйте ещё раз через минуту.",
  "Update this environment to manage Antigravity.":
    "Обновите это окружение, чтобы управлять Antigravity.",
  "Use the repository's template for change request descriptions when available.":
    "Использовать шаблон репозитория для описаний запросов на изменение, если он есть.",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "Использовать более тонкое сглаживание текста в оттенках серого вместо стандартного в macOS.",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "Используется для заголовков тредов и другого сгенерированного текста на подключённых устройствах с этим провайдером. Контроль версий может это переопределить.",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "Используется CURSOR_API_KEY. Уберите его из окружения этого провайдера, чтобы входить через браузер.",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "WSL недоступен, поэтому работает Windows. Выключите WSL, чтобы сбросить эту настройку.",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "Когда у модели дальше в линии осталось много квоты подписки и эта квота скоро сбрасывается (5-часовое окно в течение 90 минут, недельное в течение суток), исполнитель начинает с неё, чтобы первая модель сохранила свою квоту. Выбираются только модели, уже входящие в линию, и только по окнам квот, о которых сообщает подписка.",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "Когда в проекте больше чатов, чем указано, самые старые завершённые архивируются. История остаётся доступной, а «Разархивировать» возвращает чат. Запущенные, ожидающие, закреплённые и недавно активные чаты никогда не архивируются.",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "Если тред, перенесённый автовыбором, падает по причине, которую может исправить более сильная модель, он один раз продолжается в том же треде на модели, которую использовал бы без автовыбора. Делегированная задача сообщает о сбое треду, который её запустил, и тот может один раз повторить её на этой модели. Лимиты использования обрабатываются правилами резервных моделей выше.",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "Где открываются ссылки из чата и терминала. ⌘/Ctrl-клик минует встроенный браузер.",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "Какая из моделей каждого провайдера делает ревью, пока порядок ревьюеров пуст. Передовая модель медленнее и тратит больше плана; модели задаются в разделе «Обычные и передовые модели».",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "Какие навыки загружает каждый агент в этой папке, с версиями vskill и расхождениями.",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "Переносить длинные строки в блоках кода, диффах и превью файлов по умолчанию.",
  "Save usage": "Экономия",
  Balanced: "Сбалансированно",
  "Best model always": "Всегда лучшая модель",
  Disabled: "Выключено",
  "On request": "По запросу",
  Automatic: "Автоматически",
  Mixed: "Разные",
  Add: "Добавить",
  "Add custom model": "Добавить свою модель",
  "Add to favorites": "Добавить в избранное",
  "Add variable": "Добавить переменную",
  "Add {name} to favorites": "Добавить {name} в избранное",
  All: "Все",
  "All connected machines": "Все подключённые машины",
  Authenticated: "Вход выполнен",
  "Authenticated · {account}": "Вход выполнен · {account}",
  Available: "Доступен",
  "CLI not detected on PATH.": "CLI не найден в PATH.",
  Cancel: "Отмена",
  "Checking provider status": "Проверка статуса провайдера",
  "Clear {name}": "Очистить {name}",
  "Custom models are always shown in the picker": "Свои модели всегда видны в выборе модели",
  "Custom models: {reach}.": "Свои модели: {reach}.",
  "Disable all": "Отключить все",
  "Edit name and options": "Изменить название и параметры",
  "Edit {name}": "Изменить {name}",
  "Enable all": "Включить все",
  "Enable {name}": "Включить {name}",
  "Enter a model slug.": "Введите идентификатор модели.",
  Favorites: "Избранное",
  "Filter models": "Фильтр моделей",
  "Model ID": "ID модели",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "Звёзды и стрелки меняют только порядок в выборе модели. Модель, которая подхватывает работу при лимите использования, задаётся в разделах «Порядок резервных моделей» и «Уровни моделей».",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "Для модели, которой ещё нет в этом списке. Введите точный ID, который принимает провайдер; он отправляется как есть.",
  "Hidden from picker": "Скрыты из выбора",
  "Model slugs must be {max} characters or less.":
    "Идентификатор модели должен быть не длиннее {max} символов.",
  "Move down": "Ниже",
  "Move up": "Выше",
  "Move {name} down": "Переместить {name} ниже",
  "Move {name} up": "Переместить {name} выше",
  "Needs attention": "Требует внимания",
  "No models match.": "Нет подходящих моделей.",
  "No models reported for this provider yet.": "Провайдер пока не сообщил ни одной модели.",
  "Not authenticated": "Вход не выполнен",
  "Not authenticated · {account}": "Вход не выполнен · {account}",
  "Not found": "Не найден",
  "Remove custom model": "Удалить свою модель",
  "Remove from favorites": "Убрать из избранного",
  "Remove {name}": "Удалить {name}",
  "Remove {name} from favorites": "Убрать {name} из избранного",
  "SDK access and billing": "Доступ к SDK и оплата",
  "Select {name}": "Выбрать {name}",
  "Show {name} in the model picker": "Показывать {name} в выборе модели",
  "Shown in picker": "Видна в выборе",
  "Stored secret - enter a new value to replace":
    "Секрет сохранён: введите новое значение, чтобы заменить его",
  "That custom model is already saved.": "Эта модель уже сохранена.",
  "That model is already built in.": "Эта модель уже встроена.",
  "The provider failed its startup checks.": "Провайдер не прошёл проверки при запуске.",
  "This device": "Это устройство",
  "This machine: {name}": "Эта машина: {name}",
  "This project": "Этот проект",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "Провайдер установлен, но отключён для новых сессий в SpecWithCode.",
  Unavailable: "Недоступен",
  "Waiting for the server to report installation and authentication details.":
    "Ждём, пока сервер сообщит об установке и входе.",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "Grok Build (Cursor account) выключен на этой машине, поэтому поиск моделей аккаунта не запущен. Включите его и завершите настройку, чтобы проверить доступные модели.",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach}: избранное, видимость и порядок. Эти настройки привязаны к ID экземпляра провайдера, включая совпадающие слоты по умолчанию на других машинах.",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "{name} очищен, потому что изменился адрес сервера. Введите его снова, чтобы использовать там.",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Использует Agent SDK от Cursor с локальным циклом агента и облачным выводом. Войдите через аккаунт Cursor или используйте API-ключ. Для доступа к SDK может понадобиться платный план Cursor; модели и лимиты зависят от вашего аккаунта.",
  "Cursor API key": "API-ключ Cursor",
  "Optional. Overrides browser sign-in for this provider.":
    "Необязательно. Заменяет вход через браузер для этого провайдера.",
  "Paste API key": "Вставьте API-ключ",
  "Meta API key": "API-ключ Meta",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "Необязательный вариант с оплатой по факту. Для Wonder Full нужен вход через нативную подписку.",
  "The provider is installed, but the server could not fully verify it.":
    "Провайдер установлен, но сервер не смог полностью его проверить.",
  "Actions for {name}": "Действия для {name}",
  "Add project": "Добавить проект",
  "All machines": "Все машины",
  "Archive project": "Архивировать проект",
  "Archived chats": "Архивные чаты",
  "Archived projects": "Архивные проекты",
  "Automated projects": "Автоматические проекты",
  "Chat name": "Название чата",
  Chats: "Чаты",
  "Choose an available machine before starting a new chat.":
    "Выберите доступную машину, прежде чем начинать новый чат.",
  "Could not archive this chat": "Не удалось архивировать чат",
  "Could not change notifications for {name}": "Не удалось изменить уведомления для {name}",
  "Could not move {name}": "Не удалось переместить {name}",
  "Could not rename the project. Try again.":
    "Не удалось переименовать проект. Попробуйте ещё раз.",
  "Could not rename this chat. Try again.": "Не удалось переименовать чат. Попробуйте ещё раз.",
  "Could not reopen this chat": "Не удалось снова открыть чат",
  "Could not resolve this chat": "Не удалось завершить чат",
  Design: "Дизайн",
  Designs: "Дизайны",
  "Drop here to pin": "Перетащите сюда, чтобы закрепить",
  "Filter and sort chats": "Фильтр и сортировка чатов",
  "Filter and sort chats, filter active": "Фильтр и сортировка чатов, фильтр включён",
  "Its machine": "Его машина",
  Machine: "Машина",
  "Move to project…": "Переместить в проект…",
  "Chat settings": "Настройки чата",
  "New chat": "Новый чат",
  "New project": "Новый проект",
  "No chats on {machine} match this filter.": "Нет чатов на {machine}, подходящих под фильтр.",
  "No project": "Без проекта",
  "Not the same project": "Это не тот же проект",
  Notifications: "Уведомления",
  "Notifications off": "Уведомления выключены",
  "On {machine}": "На {machine}",
  Open: "Открыть",
  Overview: "Обзор",
  "Pin project": "Закрепить проект",
  Pinned: "Закреплён",
  "Project machine unavailable": "Машина проекта недоступна",
  "Project name": "Название проекта",
  Projects: "Проекты",
  "Rename project": "Переименовать проект",
  Reopen: "Открыть снова",
  "Reset to defaults": "Сбросить настройки",
  Resolve: "Завершить",
  "Restore project": "Восстановить проект",
  Review: "Проверить",
  "Set up": "Настроить",
  "Show all": "Показать все",
  "Show fewer": "Показать меньше",
  "Show more": "Показать ещё",
  "Show {count} more": "Показать ещё {count}",
  "Showing chats on {machine}. Show all machines":
    "Показаны чаты на {machine}. Показать все машины",
  "Unpin project": "Открепить проект",
  "Untitled chat": "Чат без названия",
  "Could not archive {name}": "Не удалось архивировать {name}",
  "Could not restore {name}": "Не удалось восстановить {name}",
  "No chats yet. Threads agents started are on their project page.":
    "Чатов пока нет. Треды, запущенные агентами, находятся на странице их проекта.",
  "No chats yet.": "Чатов пока нет.",
  "No chats match this filter.": "Нет чатов, подходящих под фильтр.",
  Today: "Сегодня",
  Yesterday: "Вчера",
  "Previous 7 days": "Последние 7 дней",
  "Previous 30 days": "Последние 30 дней",
  Older: "Раньше",
  "All chats": "Все чаты",
  "Needs you": "Ждут вас",
  Working: "В работе",
  Offline: "Не в сети",
  Idle: "Без дела",
  Resolved: "Завершены",
  Status: "Статус",
  "Last activity": "Последняя активность",
  "Agent threads": "Треды агентов",
  "Group by": "Группировать по",
  "Sort by": "Сортировать по",
  Active: "Активные",
  "Any time": "За всё время",
  "Last day": "За последний день",
  "Last 7 days": "За последние 7 дней",
  "Last 30 days": "За последние 30 дней",
  Hide: "Скрыть",
  Show: "Показать",
  Date: "Дата",
  None: "Нет",
  "Date created": "Дата создания",
  Name: "Название",
  "Waiting for background work": "Ждёт фоновую работу",
  "Run failed": "Запуск не удался",
  "Status unknown": "Статус неизвестен",
  "fallback for {model} ({reason})": "замена для {model} ({reason})",
  "saved model {model}": "сохранённая модель {model}",
  "{machine} can't be reached": "{machine} недоступна",
  "runs on {machine}": "выполняется на {machine}",
  "Add an MCP server": "Добавить MCP-сервер",
  "Server name": "Имя сервера",
  search: "поиск",
  "How the tool reaches the server": "Как инструмент подключается к серверу",
  Command: "Команда",
  npx: "npx",
  "Arguments, one per line": "Аргументы, по одному в строке",
  "Environment, KEY=value per line": "Окружение, KEY=value в каждой строке",
  "Headers, Name: value per line": "Заголовки, Name: value в каждой строке",
  "Add it to": "Добавить в",
  "Checking…": "Проверка…",
  Preview: "Предпросмотр",
  "Review the change": "Проверьте изменение",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "Сохраняется резервная копия, поэтому это можно отменить. Инструменты подхватят изменение при следующем запуске.",
  "Saving…": "Сохранение…",
  Save: "Сохранить",
  Copied: "Скопировано",
  "Copy location": "Копировать расположение",
  "Set by this project's settings": "Задано настройками этого проекта",
  "Managed in your ChatGPT account": "Управляется в вашем аккаунте ChatGPT",
  "Close details": "Закрыть подробности",
  Source: "Источник",
  Transport: "Транспорт",
  "Access owner": "Владелец доступа",
  "{value} manages native access": "{value} управляет нативным доступом",
  Session: "Сессия",
  "Not checked": "Не проверено",
  "Other declarations": "Другие объявления",
  "Not declared in any tool shown.": "Не объявлен ни в одном из показанных инструментов.",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "Доверие к проекту, права аккаунта и политика среды выполнения могут помешать использованию. Разрешения проектов SpecWithCode действуют только для вызовов, которыми управляет SpecWithCode.",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "Некоторые источники не удалось проверить: {value}. Результаты неполные.",
  "Connection limit reached. Results are incomplete.":
    "Достигнут предел подключений. Результаты неполные.",
  "No declarations could be confirmed.": "Не удалось подтвердить ни одного объявления.",
  "No MCP declarations found in the inspected configuration files.":
    "В проверенных файлах конфигурации не найдено объявлений MCP.",
  "Search servers, plugins, folders": "Поиск серверов, плагинов, папок",
  "Search connections": "Поиск подключений",
  "Filter by AI tool": "Фильтр по ИИ-инструменту",
  "Show tools": "Показать инструменты",
  "Filter by status": "Фильтр по статусу",
  "Show servers": "Показать серверы",
  Density: "Плотность",
  Compact: "Компактно",
  Detailed: "Подробно",
  "No connections match these filters.{button}":
    "Нет подключений, подходящих под эти фильтры.{button}",
  "Clear filters": "Сбросить фильтры",
  "Status legend": "Обозначения статусов",
  "Configured MCP connections by AI tool": "Настроенные MCP-подключения по ИИ-инструментам",
  Server: "Сервер",
  "Showing {length} of {length2} servers. {button}":
    "Показано {length} из {length2} серверов. {button}",
  "Plugins · {length}": "Плагины · {length}",
  " · From your ChatGPT account": " · Из вашего аккаунта ChatGPT",
  "About this list: sources and limits": "Об этом списке: источники и ограничения",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} «Включено» значит, что запись включена в своём файле; вход и доступность сессии не проверяются.",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}Плагины учитываются, только когда включены. Изменения вносятся только в пользовательские файлы, каждое сначала показывается и сохраняется в резервной копии, чтобы его можно было отменить. «Копировать расположение» копирует файл и ключ, но никогда не команду, URL или секреты. Кэшированные приложения аккаунта Codex показаны в списке; их текущий доступ к аккаунту не проверяется. Коннекторов аккаунта без локального объявления или кэша в списке нет. Управляемые настройки, конфигурации родительских папок и альтернативные профили клиентов не учитываются. Совпадение имён не доказывает, что серверы или аккаунты совпадают.",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "Просканировано {value} · Запущенные сеансы могут сохранять прежнюю конфигурацию",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "Конфигурация на этой машине. Загруженные инструкции, инструменты среды выполнения и вход не проверяются. У других машин своя конфигурация.",
  "Account app cached": "Приложение аккаунта в кэше",
  "Skills enabled": "Навыки включены",
  "Skills disabled": "Навыки выключены",
  "Enabled in config": "Включено в конфигурации",
  "Disabled in config": "Выключено в конфигурации",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}Подключите эту машину, чтобы проверить её конфигурации MCP.",
  "Filesystem read access is required to inspect configurations on this machine.":
    "Чтобы проверить конфигурации на этой машине, нужен доступ на чтение файловой системы.",
  "Scanning…": "Сканирование…",
  "Refresh configurations": "Обновить конфигурации",
  "Could not inspect connections. {error}": "Не удалось проверить подключения. {error}",
  "Undoing…": "Отмена изменения…",
  Undo: "Отменить",
  "Reading native configurations…": "Чтение нативных конфигураций…",
  "Rename…": "Переименовать…",
  "Delete…": "Удалить…",
  Checking: "Проверка",
  "Check again": "Проверить снова",
  Rescanning: "Повторное сканирование",
  Rescan: "Пересканировать",
  "New design system": "Новая дизайн-система",
  "Search design systems": "Поиск дизайн-систем",
  "Search by name": "Поиск по имени",
  "Pending proposals": "Ожидающие предложения",
  "Loading proposals…": "Загрузка предложений…",
  "No proposals are waiting for review.": "Нет предложений, ожидающих проверки.",
  "New: ": "Новое: ",
  "Update: ": "Обновление: ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "Дизайн-системы дают дизайнам в SpecWithCode ваши настоящие токены и компоненты. Системы проекта хранятся в его папке и переносятся вместе с репозиторием; системы Playground остаются на этой машине.",
  "Loading design systems…": "Загрузка дизайн-систем…",
  "No design systems yet. Start one with New design system.":
    "Дизайн-систем пока нет. Создайте первую кнопкой «Новая дизайн-система».",
  Owner: "Владелец",
  Sources: "Источники",
  Updated: "Обновлено",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} токенов · {componentCount} компонентов",
  "Loading…": "Загрузка…",
  "Removing…": "Удаление…",
  Remove: "Удалить",
  "Installing…": "Установка…",
  "Install / update agent": "Установить / обновить агента",
  "From the ACP Registry": "Из реестра ACP",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "Реестр ACP — это публичный каталог агентов для программирования, построенных на Agent Client Protocol, открытом стандарте, который позволяет любому приложению управлять любым агентом. Приложение устанавливает выбранного агента на эту машину. {a}",
  "About ACP": "Об ACP",
  "More agents": "Другие агенты",
  "Search the full registry, or add an agent by ID or local command":
    "Поиск по всему реестру или добавление агента по ID либо локальной команде",
  "Search ACP Registry": "Поиск в реестре ACP",
  "Search agents…": "Поиск агентов…",
  "Enter manually": "Ввести вручную",
  "Local ACP command": "Локальная команда ACP",
  "Searching the ACP Registry.": "Поиск в реестре ACP.",
  "Refreshing ACP Registry results.": "Обновление результатов реестра ACP.",
  "Searching the registry...": "Поиск в реестре...",
  "No compatible agents found": "Совместимые агенты не найдены",
  "Try a broader search.": "Попробуйте расширить запрос.",
  "About {name}": "О {name}",
  Added: "Добавлено",
  "Logging out": "Выход",
  "Log out": "Выйти",
  "Project for ACP sessions": "Проект для сессий ACP",
  Loading: "Загрузка",
  "List sessions": "Показать сессии",
  Refresh: "Обновить",
  Imported: "Импортировано",
  Importing: "Импорт",
  Import: "Импортировать",
  Deleting: "Удаление",
  Delete: "Удалить",
  "Load more": "Загрузить ещё",
  "Agent providers": "Провайдеры агентов",
  "Configure non-secret routing. Headers are write-only.":
    "Настройте маршрутизацию без секретов. Заголовки доступны только для записи.",
  "List providers": "Показать провайдеров",
  "Project for ACP providers": "Проект для провайдеров ACP",
  Configured: "Настроено",
  " · Required": " · Обязательно",
  Saving: "Сохранение",
  Disable: "Отключить",
  "active chat limit": "лимит активных чатов",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} чатов",
  Custom: "Свой",
  "No limit": "Без ограничения",
  "{input} chats": "{input} чатов",
  "Active chats to keep": "Сколько активных чатов держать",
  "Add an API account": "Добавить API-аккаунт",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "Ходы в этом аккаунте оплачиваются за токены из его кредитов по ценам API, а не из вашей подписки. Создайте ключ в {console}. Добавляйте по одному аккаунту на ключ; когда у одного закончатся кредиты, остановленный тред сможет продолжить на следующем.",
  "API key": "API-ключ",
  "Workspace ID (optional)": "ID рабочего пространства (необязательно)",
  "A workspace ID starts with wrkspc_.": "ID рабочего пространства начинается с wrkspc_.",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "Нужен для ключа, не привязанного к рабочему пространству (пользовательские ключи, sk-ant-usr…). Скопируйте его в Settings → Workspaces в Claude Console.",
  "Name (optional)": "Имя (необязательно)",
  "This device cannot change providers on that machine.":
    "Это устройство не может менять провайдеров на той машине.",
  "Adding…": "Добавление…",
  "Add account": "Добавить аккаунт",
  "Add Claude account": "Добавить аккаунт Claude",
  "Copy command": "Копировать команду",
  "Check sign-in": "Проверить вход",
  "e.g. Work or Marketing": "например, Работа или Маркетинг",
  Done: "Готово",
  "Finish later": "Закончить позже",
  "Adding account…": "Добавление аккаунта…",
  Continue: "Продолжить",
  "Add ChatGPT account": "Добавить аккаунт ChatGPT",
  "e.g. Personal or Work": "например, Личный или Рабочий",
  "Add an account or configure a provider on {environmentLabel}.":
    "Добавьте аккаунт или настройте провайдера на {environmentLabel}.",
  "Built-in providers": "Встроенные провайдеры",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "Grok Build CLI запускает grok CLI, уже установленный на {environmentLabel}. Там нет CLI? Добавьте ниже агента Grok Build из реестра: он установит собственную копию.",
  "How to connect": "Способ подключения",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Аккаунт Cursor (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "Запускает команду grok на этой машине с её собственным входом или API-ключом xAI.",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Для тарифа Cursor или API-ключа Cursor. Использует Cursor SDK; CLI не нужен.",
  "Enter an official registry ID and any local executable or auth override.":
    "Введите официальный ID из реестра и, при необходимости, локальный исполняемый файл или переопределение авторизации.",
  "Search registry": "Искать в реестре",
  Docs: "Документация",
  Label: "Название",
  "Shown in the provider list.": "Показывается в списке провайдеров.",
  "e.g. Work": "например, Работа",
  "Instance ID": "ID экземпляра",
  "Letters, digits, '-', or '_'.": "Буквы, цифры, «-» или «_».",
  "This driver has no required configuration. You can add the instance now.":
    "У этого драйвера нет обязательных настроек. Экземпляр можно добавить сразу.",
  Back: "Назад",
  "Configure manually": "Настроить вручную",
  "{claudeAI}Add Claude account": "{claudeAI}Добавить аккаунт Claude",
  Next: "Далее",
  "Continue to sign-in": "Перейти ко входу",
  "Add instance": "Добавить экземпляр",
  "Add a CLIProxyAPI usage hub": "Добавить хаб использования CLIProxyAPI",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "Читать квоты аккаунтов Codex на {environmentLabel}. Аккаунты Claude пропускаются. Это не подключает модели чата и не выполняет вход агента. Ключ остаётся на том сервере.",
  "Hub URL": "URL хаба",
  "Management key": "Ключ управления",
  "Label (optional)": "Название (необязательно)",
  "Defaults to the hub's host name": "По умолчанию — имя хоста хаба",
  "Add hub": "Добавить хаб",
  "automatic review": "автоматическая проверка",
  "review depth": "глубина проверки",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "Перебираются сверху вниз; проверяет первая готовая модель не из семейства автора.{policyTooltip}",
  "reviewer order": "порядок рецензентов",
  "No providers available": "Нет доступных провайдеров",
  Default: "По умолчанию",
  "{value}Availability follows the {button} rules.":
    "{value}Доступность определяется правилами {button}.",
  "This project's own order; reset it to use the {button}.":
    "Собственный порядок этого проекта; сбросьте его, чтобы использовать {button}.",
  "app-wide reviewer order": "общий порядок рецензентов приложения",
  "App-wide for this machine; a project can set its own in its settings.":
    "Для всего приложения на этой машине; проект может задать свой в своих настройках.",
  "fallback order": "порядка резервирования",
  "response style": "стиль ответов",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "Меняет то, что пишут координаторы, исполнители и треды, для всех провайдеров. Кнопка ответа в заголовке треда или проекта задаёт его для этого проекта. Настройка «Что показывают треды» меняет только то, сколько их работы показывается. Новые ходы используют сохранённый стиль.",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "Применяется к провайдерам Claude Code с поддержкой нативных воркфлоу. Уже запущенные исполнители сохраняют свои параметры запуска.",
  "agent instructions": "инструкции агентам",
  "Mixed. Enter instructions to apply to all selected targets.":
    "Разные значения. Введите инструкции, чтобы применить их ко всем выбранным целям.",
  "Add project conventions, goals, and verification rules.":
    "Добавьте соглашения проекта, цели и правила проверки.",
  "Add your working preferences and shared rules.":
    "Добавьте свои рабочие предпочтения и общие правила.",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "SpecWithCode добавляет после них собственные правила (стиль ответов, безопасность и оркестрация); редактирование или очистка этого текста их никогда не удаляет. Нативные инструкции проекта по-прежнему включаются. Они доходят до каждого координатора и исполнителя в Claude Code, Codex, Grok Build, OpenCode и агентах ACP, а также до исполнителей воркфлоу Claude. Новые сессии и возобновлённые ходы используют сохранённые правила; запущенные исполнители сохраняют контекст запуска.",
  "Effective instructions preview": "Предпросмотр действующих инструкций",
  "Global instructions": "Глобальные инструкции",
  "Global instructions + project additions": "Глобальные инструкции + дополнения проекта",
  "Connect a selected environment to edit agent instructions.":
    "Подключите выбранное окружение, чтобы редактировать инструкции агентам.",
  "Stored secret, enter a new value to replace":
    "Секрет сохранён; введите новое значение, чтобы заменить его",
  "Not set": "Не задано",
  "Bitbucket sign-in method": "Способ входа в Bitbucket",
  "Access token": "Токен доступа",
  "Atlassian account email": "Email аккаунта Atlassian",
  "API token": "API-токен",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "Без сохранённого токена сервер использует свои переменные окружения STUDIO_BITBUCKET_*.",
  "branch naming": "именование веток",
  "branch prefix": "префикс ветки",
  "No prefix": "Без префикса",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "Модель выбирает префикс, описывающий работу, например feat/add-search, fix/login-timeout или refactor/auth.",
  "branch naming instructions": "инструкции по именованию веток",
  "Use feature/ followed by the issue ID and a short description.":
    "Используйте feature/, затем ID задачи и краткое описание.",
  Copy: "Копировать",
  "This device cannot read that machine's settings.":
    "Это устройство не может читать настройки той машины.",
  "Add to Chrome": "Добавить в Chrome",
  "(opens the Chrome Web Store)": "(открывает Chrome Web Store)",
  "Chrome Web Store link": "Ссылка на Chrome Web Store",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "Установите его в Chrome на {machine}: скопируйте ссылку и откройте её там, в профиле, который должны использовать агенты.",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "Этот код работает только в Chrome на {machine}, а не в Chrome на {thisComputer}.",
  "Pairing code": "Код связывания",
  "pairing code": "код связывания",
  "Reset code": "Сбросить код",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "Вы на {b}. Здесь настраивается Chrome на {b2}, другом компьютере; его код связывания не работает в Chrome здесь.",
  "Set up Chrome on {thisComputer}": "Настроить Chrome на {thisComputer}",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "Все чаты, треды проектов и Percy на {machine}, с любым провайдером, одновременно используют связанный профиль Chrome. Каждый работает в своих вкладках, в синей группе вкладок SpecWithCode. Треды на других ваших подключённых машинах тоже могут его использовать, когда вы разрешите это здесь для той машины.",
  "Test connection": "Проверить подключение",
  Reconnect: "Переподключить",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "Это устройство может видеть Chrome на {machine}, но не может связать или проверить его.",
  "Reading Chrome on {machine}…": "Чтение Chrome на {machine}…",
  "Pair another Chrome profile": "Связать другой профиль Chrome",
  "Your other machines": "Ваши другие машины",
  "was declined": "отклонено",
  "This device cannot change who may use {machine}'s Chrome.":
    "Это устройство не может менять, кто может использовать Chrome на {machine}.",
  "Checked {value}": "Проверено {value}",
  Answered: "Ответ получен",
  "No answer": "Нет ответа",
  "Use SpecWithCode Browser in Claude threads": "Использовать SpecWithCode Browser в тредах Claude",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Пока профиль Chrome связан с {machine}, треды Claude там запускаются без Claude in Chrome, поэтому агенты используют указанный выше профиль, а не просят вас выбрать браузер. Если выключено, остаётся Claude in Chrome. Применяется со следующего сообщения треда.",
  "A thread no longer listed": "Тред, которого больше нет в списке",
  "{span} on {machine}": "{span} на {machine}",
  "Untitled thread": "Тред без названия",
  "Paired Chrome profiles": "Связанные профили Chrome",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · расширение {extensionVersion} · подключено {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "Загружено вручную, поэтому не обновляется само. Удалите его в {code}, затем {a} и свяжите его в разделе «Связать другой профиль Chrome» с тем же именем.",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "добавьте его из Chrome Web Store{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · вкладок: {tabs} · последнее действие {value2}",
  "Recent agent actions": "Недавние действия агентов",
  "Quit {name} to import": "Закройте {name}, чтобы импортировать",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "{name} открыт, поэтому его cookie пока нельзя прочитать. Закройте его и продолжите.",
  "I’ve quit it": "Я закрыл его",
  "Let SpecWithCode read {name}’s cookies": "Разрешите SpecWithCode читать cookie {name}",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "Чтобы импортировать cookie из {name}, SpecWithCode нужен полный доступ к диску. Включите его в Системных настройках и вернитесь, чтобы завершить импорт — после импорта доступ можно снова отозвать.",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "Доступ всё ещё нужен. Если вы только что его разрешили, закройте и снова откройте SpecWithCode, затем повторите импорт.",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "Если доступ не обновился после разрешения, закройте и снова откройте SpecWithCode, затем повторите импорт.",
  "Import from {name}": "Импорт из {name}",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "Выберите, какие cookie импортировать для {destinationEnvironmentName}.",
  From: "Откуда",
  Into: "Куда",
  "New profile": "Новый профиль",
  "Created for these cookies": "Создан для этих cookie",
  "Existing profile": "Существующий профиль",
  "Importing cookies": "Импорт cookie",
  "This may take a moment.": "Это может занять некоторое время.",
  "Importing…": "Импорт…",
  "Checking {sourceName}": "Проверка {sourceName}",
  "Checking Full Disk Access.": "Проверка полного доступа к диску.",
  "Checking whether the browser has closed.": "Проверка, закрыт ли браузер.",
  "Checking access…": "Проверка доступа…",
  "No cookies found": "Cookie не найдены",
  Skipped: "Пропущено",
  "Couldn’t import from {name}": "Не удалось импортировать из {name}",
  "Try again": "Повторить",
  "link target": "цель ссылок",
  Shortcut: "Сочетание клавиш",
  "Press your shortcut. Esc cancels.": "Нажмите сочетание клавиш. Esc — отмена.",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "Сохранено, но сочетание требует внимания. Подсказки — в разделе «Дополнительно».",
  "Shortcut removed.": "Сочетание удалено.",
  "Review the change below to remove your shortcut.":
    "Проверьте изменение ниже, чтобы удалить сочетание.",
  "Review the change below, then save your shortcut.":
    "Проверьте изменение ниже, затем сохраните сочетание.",
  "There's no capture shortcut to remove.": "Нет сочетания для захвата, которое можно удалить.",
  "This shortcut is already set up.": "Это сочетание уже настроено.",
  "Shortcut changes": "Изменения сочетания",
  "Only these changes will be saved. We'll keep a backup.":
    "Сохранятся только эти изменения. Мы сохраним резервную копию.",
  "Save shortcut": "Сохранить сочетание",
  "Remove shortcut": "Удалить сочетание",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "Разрешите SpecWithCode читать настройки рабочего стола. Все изменения вы проверите здесь перед сохранением.",
  "Preparing changes…": "Подготовка изменений…",
  "Review changes": "Проверить изменения",
  "Update SpecWithCode to finish setting up your shortcut.":
    "Обновите SpecWithCode, чтобы завершить настройку сочетания.",
  "Connecting to your desktop…": "Подключение к рабочему столу…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "Перезапустите SpecWithCode, чтобы завершить подключение сочетания.",
  Troubleshooting: "Устранение неполадок",
  "Settings file": "Файл настроек",
  "SpecWithCode also reads any files included by this file.":
    "SpecWithCode также читает все файлы, подключённые этим файлом.",
  "Linked to {resolvedPath}. The link will be kept.":
    "Связано с {resolvedPath}. Ссылка будет сохранена.",
  "Choose a different file…": "Выбрать другой файл…",
  "Remove shortcut…": "Удалить сочетание…",
  "Use your desktop's shortcut settings file. {value}":
    "Используйте файл настроек сочетаний вашего рабочего стола. {value}",
  "Backup: {backupPath}": "Резервная копия: {backupPath}",
  "Manual setup": "Ручная настройка",
  "{value} Change the keys if needed.": "{value} При необходимости измените клавиши.",
  "Copy shortcut": "Копировать сочетание",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "Чтобы остановить захват, выключите его в SpecWithCode. Удалите сочетание из {desktop}, чтобы освободить клавиши.",
  "I've added the shortcut": "Я добавил сочетание",
  "Reconnect ChatGPT": "Переподключить ChatGPT",
  "On OpenAI, sign in with the account you choose here.":
    "На сайте OpenAI войдите в аккаунт, который выберете здесь.",
  "ChatGPT account to connect": "Аккаунт ChatGPT для подключения",
  "Use a different account": "Использовать другой аккаунт",
  "Continue with ChatGPT": "Продолжить с ChatGPT",
  "Manage usage": "Управлять использованием",
  "Your ChatGPT plan is connected": "Ваш тариф ChatGPT подключён",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "Подходящее использование в SpecWithCode идёт за счёт вашего тарифа ChatGPT. Управляйте общим использованием и настройками кредитов в ChatGPT.",
  "{providerName} on {environmentLabel}": "{providerName} на {environmentLabel}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "Агенты публикуют, читают дашборды и заполняют формы в вашем настоящем Chrome, под вашим входом. Выберите компьютер, Chrome которого настраиваете: Chrome связывается только с SpecWithCode на своём компьютере.",
  "Connect a machine to set up Chrome on it.": "Подключите машину, чтобы настроить на ней Chrome.",
  "This computer": "Этот компьютер",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "Не нужно при установленном расширении выше. Открывайте, только если вы также используете расширение Claude in Chrome от Anthropic на {machine}.",
  "Claude in Chrome on {machine}": "Claude in Chrome на {machine}",
  "Checked {value}{value2}": "Проверено {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "Chrome на {machine} теперь показывает Connect в расширении. Нажмите его в профиле {AGENT_CHROME_PROFILE}. Ожидание до 2 минут.",
  "This device can view {machine}'s Chrome but not test it.":
    "Это устройство может видеть Chrome на {machine}, но не может проверить его.",
  "Connected browsers": "Подключённые браузеры",
  " · in use": " · используется",
  "How each provider reaches Chrome": "Как каждый провайдер подключается к Chrome",
  "Let {names} share Claude's browser": "Разрешить {names} использовать браузер Claude",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "Добавьте эту запись в MCP-настройки провайдера на этой машине, затем начните новый тред. Используются то же расширение и тот же профиль Chrome.",
  "Set up Claude in Chrome": "Настроить Claude in Chrome",
  "Signed in as {redactedSensitiveText}.": "Вход выполнен как {redactedSensitiveText}.",
  "Checking your Codex CLI...": "Проверка вашего Codex CLI...",
  "Code with your ChatGPT subscription.": "Программируйте по подписке ChatGPT.",
  Ready: "Готово",
  "Use existing CLI": "Использовать существующий CLI",
  "Open sign-in page": "Открыть страницу входа",
  "Finishing sign-in...": "Завершение входа...",
  "Retry connection": "Повторить подключение",
  "Open ChatGPT sign-in": "Открыть вход в ChatGPT",
  "Signing in...": "Вход...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "Если вход не возвращает в SpecWithCode, вставьте URL с последней страницы localhost.",
  "ChatGPT sign-in redirect URL": "URL перенаправления после входа в ChatGPT",
  "Paste the URL from the sign-in tab": "Вставьте URL со вкладки входа",
  Connect: "Подключить",
  "Try sign-in in your browser": "Попробовать войти в браузере",
  "Other ways to connect": "Другие способы подключения",
  "Use SpecWithCode desktop for automatic return":
    "Используйте SpecWithCode для компьютера для автоматического возврата",
  "Having trouble signing in?": "Не получается войти?",
  "Connected to ChatGPT.": "Подключено к ChatGPT.",
  "Setting up...": "Настройка...",
  "Reconnect account": "Переподключить аккаунт",
  "Codex setup": "Настройка Codex",
  "Change account": "Сменить аккаунт",
  Disconnect: "Отключить",
  "Could not read Codex setup status. Reconnect and try again.":
    "Не удалось прочитать состояние настройки Codex. Переподключитесь и попробуйте снова.",
  "Codex binary path": "Путь к исполняемому файлу Codex",
  "Could not read runtime path": "Не удалось прочитать путь среды выполнения",
  "Not installed": "Не установлено",
  "Codex home path": "Путь к домашней папке Codex",
  "Codex shadow home path": "Путь к теневой домашней папке Codex",
  "Not used": "Не используется",
  "Sign in to SpecWithCode Connect": "Войти в SpecWithCode Connect",
  "Use SpecWithCode Connect": "Использовать SpecWithCode Connect",
  "Retrying…": "Повтор…",
  "Retry now": "Повторить сейчас",
  "Show less": "Свернуть",
  "Connect a machine to see its MCP servers.": "Подключите машину, чтобы увидеть её MCP-серверы.",
  "Granted scopes": "Выданные права",
  "Pairing link scopes": "Права ссылки связывания",
  "Create a new link to share from this client.":
    "Создайте новую ссылку, чтобы поделиться с этого клиента.",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "Пока нет адреса, который могла бы открыть другая машина. Включите выше SpecWithCode Connect, Tailscale HTTPS или сетевой доступ, чтобы получить ссылку, которой можно поделиться, или скопируйте код и введите его вместе с адресом этой машины.",
  Share: "Поделиться",
  "Copy code": "Копировать код",
  "Show link": "Показать ссылку",
  "Show code": "Показать код",
  "Hosted app pairing link": "Ссылка связывания для размещённого приложения",
  "Pairing link": "Ссылка связывания",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "Копирование в буфер обмена здесь недоступно. Откройте или скопируйте вручную эту ссылку размещённого приложения на устройстве, которое хотите подключить.",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "Копирование в буфер обмена здесь недоступно. Откройте или скопируйте вручную этот полный URL связывания на устройстве, которое хотите подключить.",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "Копирование в буфер обмена здесь недоступно. Скопируйте этот код в другой клиент вручную.",
  "Pairing link — scan to open on another device":
    "Ссылка связывания — отсканируйте, чтобы открыть на другом устройстве",
  "Revoking…": "Отзыв…",
  Revoke: "Отозвать",
  "Endpoint the pairing QR code and URL use": "Адрес, который используют QR-код и URL связывания",
  "Reach this machine via": "Подключаться к этой машине через",
  "Copy link": "Копировать ссылку",
  "Copy code only": "Копировать только код",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "Для этого адреса нет QR-кода. Другое устройство, отсканировав loopback-ссылку, подключилось бы само к себе; лучше скопируйте URL для использования на этой машине.",
  "Client scopes": "Права клиента",
  "Revoke others": "Отозвать остальные",
  "Revoke {count} unused": "Отозвать неиспользуемые: {count}",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "Входы с компьютеров, связанные по ссылке или коду, без подключения 24 часа",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "Отозвать входы с компьютеров без подключения за последние 24 часа ({count})? Среди них есть и компьютер, который просто был выключен сутки: ему понадобится новая ссылка или код связывания. Это приложение, подключённые клиенты, телефоны, другие ваши машины и их ключи остаются.",
  "Revoked {count} unused sign-ins": "Отозвано неиспользуемых входов: {count}",
  "Could not revoke {count} sign-ins": "Не удалось отозвать входов: {count}",
  "Create link": "Создать ссылку",
  "Create pairing link": "Создать ссылку связывания",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "Создайте одноразовую ссылку, по которой другое устройство сможет связаться с этим сервером как авторизованный клиент.",
  "Client label (optional)": "Название клиента (необязательно)",
  "e.g. Living room iPad": "например, iPad в гостиной",
  "Limit what the paired client can do.": "Ограничьте, что может делать связанный клиент.",
  "Read only": "Только чтение",
  Standard: "Стандартный",
  "Select at least one permission.": "Выберите хотя бы одно разрешение.",
  "This client can create or revoke access for other devices.":
    "Этот клиент может выдавать и отзывать доступ для других устройств.",
  "Creating…": "Создание…",
  "No pairing links or client sessions.": "Нет ссылок связывания и клиентских сессий.",
  "Setup required": "Требуется настройка",
  "Set as default": "Сделать основным",
  "Reachable at": "Доступен по адресу",
  "Connection path": "Путь подключения",
  "Retry update": "Повторить обновление",
  Update: "Обновить",
  "Connect from this device": "Подключиться с этого устройства",
  "This client cannot connect to this machine.": "Этот клиент не может подключиться к этой машине.",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "Управляет подключением этого устройства. Не останавливает работу на другой машине и не меняет её разрешения.",
  "Hide routes": "Скрыть маршруты",
  Routes: "Маршруты",
  "Copy MCP URL": "Копировать MCP URL",
  "Copy public MCP URL": "Копировать публичный MCP URL",
  "Copy trace ID": "Копировать ID трассировки",
  "Remove from this device…": "Удалить с этого устройства…",
  "Sign in": "Войти",
  Host: "Хост",
  "Paste a full pairing URL here to fill both fields automatically.":
    "Вставьте сюда полный URL связывания, чтобы заполнить оба поля автоматически.",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "Эта машина есть в вашем аккаунте SpecWithCode Connect. Приложение может открывать её и через Connect.",
  "Add SpecWithCode Connect": "Добавить SpecWithCode Connect",
  "Add route": "Добавить маршрут",
  "SSH host or alias": "SSH-хост или псевдоним",
  "Search hosts or type devbox": "Поиск хостов или введите devbox",
  "Loading hosts…": "Загрузка хостов…",
  Username: "Имя пользователя",
  root: "root",
  Port: "Порт",
  "Enable network access": "Включить сетевой доступ",
  Retry: "Повторить",
  "Switch to Windows": "Переключиться на Windows",
  "WSL backend couldn't start: {preflightError}":
    "Не удалось запустить бэкенд WSL: {preflightError}",
  Off: "Выкл.",
  "Default distro": "Дистрибутив по умолчанию",
  "Run WSL only": "Только WSL",
  "Enable Tailscale HTTPS": "Включить Tailscale HTTPS",
  "More actions for this machine": "Другие действия для этой машины",
  "Up to date": "Актуальная версия",
  "This connection can create access links but cannot view authorized clients.":
    "Это подключение может создавать ссылки доступа, но не может видеть авторизованных клиентов.",
  "Enable network access?": "Включить сетевой доступ?",
  "Disable network access?": "Отключить сетевой доступ?",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "Позвольте другим своим устройствам подключаться к SpecWithCode по локальной сети. Этот режим использует обычный HTTP, поэтому трафик не шифруется: любой в той же сети может перехватить вход и управлять приложением. Включайте его только в сети, которой доверяете, а для удалённого доступа используйте SpecWithCode Connect или Tailscale HTTPS. Чтобы дать устройствам доступ, свяжите их. Приложение перезапустится.",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "Устройства, подключённые по локальной сети, отключатся. Существующие туннели, например SpecWithCode Connect или Tailscale HTTPS, продолжат работать. SpecWithCode перезапустится.",
  "Restarting…": "Перезапуск…",
  "Restart and enable": "Перезапустить и включить",
  "Restart and disable": "Перезапустить и отключить",
  "Turn off WSL and switch back to Windows?": "Выключить WSL и вернуться к Windows?",
  "Disable WSL backend?": "Отключить бэкенд WSL?",
  "Switch WSL distro?": "Сменить дистрибутив WSL?",
  "Start the WSL backend": "Запустить бэкенд WSL",
  "Run only the WSL backend?": "Запускать только бэкенд WSL?",
  "Re-enable the Windows backend?": "Снова включить бэкенд Windows?",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "SpecWithCode перезапустится на бэкенде Windows. Треды и проекты, открытые в WSL, сохранятся внутри дистрибутива и снова станут доступны, когда вы включите WSL.",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "Бэкенд WSL остановится. Треды и проекты, открытые в WSL, сохранятся внутри дистрибутива, но будут недоступны в SpecWithCode, пока вы снова не включите WSL.",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "SpecWithCode перезапустит бэкенд WSL на новом дистрибутиве. Сессии, ещё работающие на текущем дистрибутиве, будут прерваны.",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "Запускать бэкенд WSL вместе с Windows или остановить бэкенд Windows и использовать только WSL? Это можно изменить позже в настройках.",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "SpecWithCode перезапустится и запустит только бэкенд WSL. Проекты на стороне Windows будут недоступны, пока вы снова это не выключите.",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "SpecWithCode перезапустится и снова запустит бэкенд Windows вместе с WSL.",
  "Applying…": "Применение…",
  "Use only WSL": "Только WSL",
  "Run both backends": "Запустить оба бэкенда",
  "Disable WSL": "Отключить WSL",
  "Switch distro": "Сменить дистрибутив",
  "Disable Tailscale HTTPS?": "Отключить Tailscale HTTPS?",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "SpecWithCode перезапустит локальный бэкенд без Tailscale Serve.",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "Tailscale перестанет обслуживать HTTPS для сервиса SpecWithCode на этом компьютере.",
  "Set up Tailscale HTTPS?": "Настроить Tailscale HTTPS?",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "SpecWithCode перезапустит локальный бэкенд с включённым Tailscale Serve и попросит Tailscale проксировать HTTPS-трафик на этот бэкенд.",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "Tailscale будет обслуживать HTTPS в вашей tailnet и пересылать его сервису SpecWithCode на этом компьютере.",
  "HTTPS port": "HTTPS-порт",
  "Enter a port from 1 to 65535.": "Введите порт от 1 до 65535.",
  "HTTPS endpoint": "HTTPS-адрес",
  "Pending MagicDNS endpoint": "Ожидается адрес MagicDNS",
  Enable: "Включить",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "Снова свяжите эту машину по другому адресу, например по её имени в Tailscale. Она присоединится к существующим маршрутам, а не добавится второй машиной.",
  value: "значение",
  "Choice value": "Значение варианта",
  "Choice label": "Название варианта",
  "{switch}Default": "{switch}По умолчанию",
  "Default choice": "Вариант по умолчанию",
  "Remove choice": "Удалить вариант",
  "Option {value}": "Параметр {value}",
  "Option id": "ID параметра",
  "Custom…": "Свой…",
  "Option label": "Название параметра",
  "Option type": "Тип параметра",
  Toggle: "Переключатель",
  Choices: "Варианты",
  "Add choice": "Добавить вариант",
  "Options shown in the composer": "Параметры в поле ввода",
  "Copy options from a built-in model": "Скопировать параметры встроенной модели",
  "Copy from…": "Скопировать из…",
  "No custom options. The composer uses the provider's default options.":
    "Своих параметров нет. Поле ввода использует параметры провайдера по умолчанию.",
  "Custom option": "Свой параметр",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "Jev от TypeSafe выбирает один вариант из фиксированного списка гораздо быстрее секунды и почти ничего не стоит. Когда координатор не говорит, сложная задача или рутинная, Jev выбирает полосу, а также определяет тип работы, когда правила по ключевым словам не уверены. Координатор может задать ему любой вопрос с вариантами ответа. Если Jev медлит или недоступен, маршрутизация оставляет ответ правил.",
  "Decision model provider": "Провайдер модели решений",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "Jev отвечает, когда ключ сохранён. Создайте его на {a}. Он хранится в хранилище секретов этой машины и отправляется только в {label}.",
  Saved: "Сохранено",
  "Connect to this machine to see design systems.":
    "Подключитесь к этой машине, чтобы увидеть дизайн-системы.",
  "This window may not read design systems.": "Это окно не может читать дизайн-системы.",
  "Open {title}": "Открыть {title}",
  "Add device host": "Добавить хост устройств",
  "Edit device host": "Изменить хост устройств",
  "{value} Hosts on the same machine are skipped.": "{value} Хосты на той же машине пропускаются.",
  "Mac mini": "Mac mini",
  "SSH target": "SSH-цель",
  "user@host or SSH alias": "user@host или SSH-псевдоним",
  "SSH options": "Параметры SSH",
  "Identity file": "Файл ключа",
  "SSH config default": "По умолчанию из конфигурации SSH",
  "Optional. Resolved separately on each environment.":
    "Необязательно. Определяется отдельно в каждом окружении.",
  "Checking environments…": "Проверка окружений…",
  "Connection checks passed": "Проверки подключения пройдены",
  "Check access before saving": "Проверить доступ перед сохранением",
  "Already available locally": "Уже доступно локально",
  Failed: "Ошибка",
  Connected: "Подключено",
  "Show error": "Показать ошибку",
  "Save host": "Сохранить хост",
  "Add host": "Добавить хост",
  "Connect a selected environment to manage device hosts.":
    "Подключите выбранное окружение, чтобы управлять хостами устройств.",
  "No device hosts.": "Нет хостов устройств.",
  "iOS available": "iOS доступен",
  "Android available": "Android доступен",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "Список устройств Android может быть неполным. Обновите список, чтобы попробовать снова.",
  "Connection failed": "Не удалось подключиться",
  Edit: "Изменить",
  "Copied trace ID": "ID трассировки скопирован",
  "Copy full trace ID": "Копировать полный ID трассировки",
  Memory: "Память",
  Type: "Тип",
  Kill: "Завершить",
  "No live descendant processes found.": "Активные дочерние процессы не найдены.",
  "Avg {value}%, peak {value2}%": "В среднем {value}%, пик {value2}%",
  "Process history period": "Период истории процессов",
  Process: "Процесс",
  "CPU Time": "Время ЦП",
  Current: "Сейчас",
  Average: "В среднем",
  Peak: "Пик",
  "Max Mem": "Макс. память",
  "Checked unavailable": "Проверено, недоступно",
  Checked: "Проверено",
  "Connect an environment to see diagnostics.": "Подключите окружение, чтобы увидеть диагностику.",
  "Checking diagnostics access…": "Проверка доступа к диагностике…",
  "Refresh process diagnostics": "Обновить диагностику процессов",
  "Child Processes": "Дочерние процессы",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Суммарная загрузка ЦП активными дочерними процессами текущего серверного процесса. Оболочка рабочего стола и другие родительские процессы не учитываются.",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Суммарная резидентная память активных дочерних процессов текущего серверного процесса. Оболочка рабочего стола и другие родительские процессы не учитываются.",
  "Server PID": "PID сервера",
  "Loading live processes...": "Загрузка активных процессов...",
  "Refresh resource history": "Обновить историю ресурсов",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "Примерное активное время ЦП корневого процесса сервера SpecWithCode и его потомков за выбранный период. Оно растёт, только пока процессы из выборки используют ЦП, а старые замеры уходят по мере сдвига окна.",
  Samples: "Замеры",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "Замеры процессов, которые сервер хранит в памяти. Сбрасываются при перезапуске сервера.",
  Interval: "Интервал",
  Processes: "Процессы",
  "Collecting process resource samples...": "Сбор замеров ресурсов процессов...",
  "No process resource samples found for this window.":
    "Для этого периода нет замеров ресурсов процессов.",
  "Open logs folder": "Открыть папку логов",
  "Refresh trace diagnostics": "Обновить диагностику трассировок",
  Spans: "Спаны",
  Failures: "Сбои",
  "Slow Spans": "Медленные спаны",
  "Spans at or above the configured slow-span threshold.":
    "Спаны не короче заданного порога медленного спана.",
  "Parse Errors": "Ошибки разбора",
  "Loading failures...": "Загрузка сбоев...",
  "No failed spans found.": "Сбойных спанов не найдено.",
  "Loading failure groups...": "Загрузка групп сбоев...",
  "No repeated failures found.": "Повторяющихся сбоев не найдено.",
  "Loading slow spans...": "Загрузка медленных спанов...",
  "No spans found.": "Спаны не найдены.",
  Time: "Время",
  Level: "Уровень",
  Span: "Спан",
  Message: "Сообщение",
  Trace: "Трассировка",
  "Loading recent logs...": "Загрузка последних логов...",
  "No warnings or errors found.": "Предупреждений и ошибок не найдено.",
  "Loading span names...": "Загрузка имён спанов...",
  Icon: "Значок",
  detected: "обнаружено",
  default: "по умолчанию",
  "Connection paths to {destinationLabel}": "Пути подключения к {destinationLabel}",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "Перебираются в порядке приоритета. Если один не подключается, пробуется следующий. Перетащите, чтобы изменить порядок. Адрес может вести через другую машину; удостоверение назначения всё равно должно совпадать.",
  "Add connection path": "Добавить путь подключения",
  "Remove route": "Удалить маршрут",
  "In use": "Используется",
  "Saved alternative": "Сохранённая альтернатива",
  "Connected to": "Подключено к",
  Destination: "Назначение",
  "Address: {address}": "Адрес: {address}",
  "Identity verified by the current connection.":
    "Удостоверение подтверждено текущим подключением.",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "Используется, когда выбран по порядку подключения и доступности. Удостоверение проверяется при подключении.",
  " Found automatically.": " Найдено автоматически.",
  "Featured ACP providers": "Рекомендуемые провайдеры ACP",
  "Added · check setup": "Добавлено · проверьте настройку",
  "Checking registry…": "Проверка реестра…",
  "Registry unavailable": "Реестр недоступен",
  "Unavailable on this environment": "Недоступно в этом окружении",
  "Add another GitHub account": "Добавить ещё один аккаунт GitHub",
  "Preparing…": "Подготовка…",
  Manage: "Управлять",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "Добавьте агента, выполните вход, затем выберите его модели в чате. Агенты из реестра работают в папке проекта; для проектов с дополнительными одобренными папками сейчас нужен Codex, Claude или Muse Code.",
  "Main machine": "Главная машина",
  "Another machine": "Другая машина",
  "Invitation line for the main machine": "Строка приглашения для главной машины",
  " Use it within an hour; it works once.":
    " Используйте её в течение часа; она срабатывает один раз.",
  "Revoke this line": "Отозвать эту строку",
  "Name on the main machine (optional)": "Имя на главной машине (необязательно)",
  "Revoked. That line no longer works anywhere.": "Отозвано. Эта строка больше нигде не работает.",
  "Making the line…": "Создание строки…",
  "Manage access required": "Нужно право управления доступом",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "Tailscale здесь выключен, поэтому строка использует SpecWithCode Connect.",
  "Install Tailscale": "Установить Tailscale",
  "Or in Terminal:": "Или в Терминале:",
  "Command that installs Tailscale with Homebrew": "Команда установки Tailscale через Homebrew",
  "Opening Tailscale…": "Открытие Tailscale…",
  "Sign in to Tailscale": "Войти в Tailscale",
  "Open the sign-in page again": "Снова открыть страницу входа",
  "Checking SpecWithCode Connect…": "Проверка SpecWithCode Connect…",
  "Link SpecWithCode Connect first": "Сначала свяжите SpecWithCode Connect",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "Строка содержит адрес SpecWithCode Connect этой машины, поэтому главная машина сможет достучаться до неё откуда угодно. Обновится само, как только Connect будет связан здесь. Входить на главной машине не нужно.",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "SpecWithCode Connect связан на этой машине, поэтому строку можно создать сейчас. Входить в этом окне не нужно.",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "После этого главная машина сможет запускать работу здесь. Строка содержит адрес SpecWithCode Connect этой машины, поэтому сначала свяжите Connect здесь. Дальше собственные ключи главной машины будут доступны этой машине; никому не нужно оставаться в системе.",
  "Search fonts…": "Поиск шрифтов…",
  "No fonts found.": "Шрифты не найдены.",
  "Hidden account": "Скрытый аккаунт",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "Выберите, какой вход {code} использует каждый хост GitHub, или отключите хост.",
  "Hide GitHub accounts": "Скрыть аккаунты GitHub",
  "Reveal GitHub accounts": "Показать аккаунты GitHub",
  "Signed in as": "Вход выполнен как",
  "Active gh account{value}": "Активный аккаунт gh{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "Выбранный вход больше не активен, поэтому используется активный вход gh.",
  "Use active login": "Использовать активный вход",
  "can't be used: {value}": "нельзя использовать: {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "На сервере задана {environmentVariable}, поэтому она переопределяет выбранный здесь аккаунт, пока её не уберут.",
  "When adding a machine, copy this machine's GitHub sign-in":
    "При добавлении машины копировать вход GitHub с этой машины",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "Токен передаётся в хранилище секретов той машины через tailnet и используется только SpecWithCode. Если выключено, сначала предлагается одноразовый код.",
  "Ask before copying": "Спрашивать перед копированием",
  "Ask before copying this machine's GitHub sign-in":
    "Спрашивать перед копированием входа GitHub с этой машины",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "gh на {environmentLabel}: {value}. SpecWithCode никогда не переключает и не удаляет его.",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "Пул-реквесты и ревью SpecWithCode на {environmentLabel}, а также запускаемые там агенты, терминалы и git используют скопированный вход для github.com по HTTPS; он важнее GH_TOKEN и gh там. Входы gh, конфигурация git и помощники учётных данных на {environmentLabel2} остаются как были, а SSH-удалённые репозитории продолжают использовать SSH-ключи.",
  " (one for github.com)": " (один для github.com)",
  "Confirm copying the GitHub sign-in": "Подтвердите копирование входа GitHub",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "Скопировать вход GitHub {login} ({value}) с {sourceLabel}? Он хранится только в хранилище секретов {environmentLabel} и может быть удалён здесь; отзыв на GitHub выводит из системы все машины, которые его используют.{value2}",
  "Copy sign-in": "Копировать вход",
  "{checkbox}Don't ask again": "{checkbox}Больше не спрашивать",
  "Don't ask again": "Больше не спрашивать",
  "Remove copied sign-in": "Удалить скопированный вход",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "Использовать вместо этого {otherGhLogin} из gh для SpecWithCode",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "Машины, которым вы здесь доверяете, могут читать данные PR через доступ к GitHub друг друга. Включите обе машины. Чтение и действия могут использовать более широкие права, чем у машины-владельца. Применяется только к этому устройству.",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "Войдите отсюда: {environmentLabel} запускает gh, а вы подтверждаете вход на github.com в этом браузере. Вход остаётся на {environmentLabel2}.",
  "Starting gh on {environmentLabel}…": "Запуск gh на {environmentLabel}…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "Откройте {value} на этом устройстве, введите этот код и подтвердите. Вход сохраняется только на {environmentLabel}.",
  "Code copied": "Код скопирован",
  "Open {value}": "Открыть {value}",
  "Waiting for GitHub to confirm…": "Ожидание подтверждения GitHub…",
  "Checking the sign-in on {environmentLabel}…": "Проверка входа на {environmentLabel}…",
  "The GitHub sign-in stopped.": "Вход в GitHub прерван.",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "Сохранённый здесь токен используется раньше {code} и входа {code2}, поэтому GitHub работает без GitHub CLI. Дайте ему права на чтение и запись пул-реквестов и содержимого. {inlineButton}",
  "Create a token": "Создать токен",
  Token: "Токен",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "Токен не сохранён; сервер использует GH_TOKEN или вход gh.",
  "Default account": "Аккаунт по умолчанию",
  "Make default": "Сделать основным",
  "Morning briefing": "Утренняя сводка",
  "Not connected": "Не подключено",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "Сервис SpecWithCode, к которому подключено это приложение (версия {serverVersion}), старше поддержки аккаунтов Google. Обновите этот сервис, чтобы ею пользоваться.",
  "Your own OAuth client": "Свой OAuth-клиент",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}В Google Cloud Console включите API Gmail, Google Calendar и Google Drive, настройте экран согласия, затем создайте учётные данные типа {span} с типом приложения {span2}. Вставьте сюда его ID и секрет.",
  "OAuth client ID": "ID OAuth-клиента",
  "Desktop app": "Приложение для компьютера",
  "Google OAuth client ID": "ID OAuth-клиента Google",
  "Google OAuth client secret": "Секрет OAuth-клиента Google",
  "A client ID ends in .apps.googleusercontent.com.":
    "ID клиента заканчивается на .apps.googleusercontent.com.",
  "Save client": "Сохранить клиента",
  "Your OAuth client {span}": "Ваш OAuth-клиент {span}",
  "Replace client": "Заменить клиента",
  "not connected": "не подключено",
  "Label, such as Work or Personal": "Название, например Работа или Личное",
  "Save label": "Сохранить название",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "Вход выполнен как {span}. SpecWithCode может читать {value}.",
  "your account": "ваш аккаунт",
  "Connect your Google account": "Подключите аккаунт Google",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "Выберите, что SpecWithCode может читать. Черновики Gmail позволяют ассистенту сохранять ответы и отправлять точную копию только после того, как вы нажмёте «Отправить» на карточке проверки. Исходный черновик остаётся в Gmail. Google попросит подтвердить доступ в браузере.",
  "Connect Google": "Подключить Google",
  "Add another Google account": "Добавить ещё один аккаунт Google",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Если Google сообщает, что ещё не проверил SpecWithCode, выберите «Дополнительные настройки», затем «Перейти на SpecWithCode».",
  "Finish in the {a}. This page updates when Google sends you back.":
    "Завершите на {a}. Эта страница обновится, когда Google вернёт вас.",
  "Google sign-in tab": "вкладке входа Google",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Google возвращает на {redirectUri}. Если SpecWithCode работает на другой машине, эта страница не загрузится: скопируйте адрес из браузера и вставьте его сюда.",
  "Address Google sent you to": "Адрес, на который вас отправил Google",
  "Finish sign-in": "Завершить вход",
  "Projects that may read each account": "Проекты, которые могут читать каждый аккаунт",
  "Projects that may read it": "Проекты, которые могут его читать",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Позвольте Percy и выбранным проектам читать ваши Gmail, Calendar и Drive, чтобы Percy мог рассказать о вашем дне, найти документ или проверить, кто придёт на встречу.",
  "Agents in a project see only the services you turn on for it.":
    "Агенты в проекте видят только те сервисы, которые вы для него включили.",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "Агенты используют аккаунт по умолчанию, если не попросить другой, и могут читать все аккаунты, включённые здесь.",
  "Your personal assistant. It starts with access when you connect an account.":
    "Ваш личный ассистент. Он получает доступ, как только вы подключаете аккаунт.",
  "Hidden on this machine. You can still turn its access off here.":
    "Скрыт на этой машине. Здесь всё ещё можно отключить его доступ.",
  "Proactive briefing": "Проактивная сводка",
  "No projects yet. Percy above can already use this account.":
    "Проектов пока нет. Percy выше уже может пользоваться этим аккаунтом.",
  "No projects yet. Add one to let its agents read this account.":
    "Проектов пока нет. Добавьте проект, чтобы его агенты могли читать этот аккаунт.",
  "Enable {service} for all active projects": "Включить {service} для всех активных проектов",
  "Disable {service} for all projects": "Отключить {service} для всех проектов",
  "{service} for {title}": "{service} для {title}",
  "Make {account} the default for {title}": "Сделать {account} основным для {title}",
  "this account": "этот аккаунт",
  "Percy is opened from its own entry, not as a project":
    "Percy открывается из своего раздела, а не как проект",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "Агенты читают. Если включены черновики Gmail, они сохраняют черновики ответов и отправляют один, только когда вы нажмёте «Отправить» на карточке ответа; они ничего не меняют и не удаляют. SpecWithCode работает с Google с этой машины, хранит вход в закрытом файле на этой машине и не даёт проекту ничего, пока вы не включите это ниже. Доступ сразу есть только у Percy.",
  "Enable for all active projects": "Включить для всех активных проектов",
  "Not now": "Не сейчас",
  "{span} · {onCount} of {length} active": "{span} · {onCount} из {length} активных",
  "No active projects of your own here.": "Здесь нет ваших активных проектов.",
  automated: "автоматический",
  "Use your own OAuth client": "Использовать свой OAuth-клиент",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "Удаление стирает все входы, ваш OAuth-клиент, если вы его сохранили, и доступ всех проектов на этой машине.",
  "Move running threads…": "Перенести запущенные треды…",
  "Projects set differently": "Проекты с другими настройками",
  "A removed project": "Удалённый проект",
  "Use default": "По умолчанию",
  "A removed machine": "Удалённая машина",
  "More options": "Другие параметры",
  "inactive chat archiving": "архивация неактивных чатов",
  "After 30 days": "Через 30 дней",
  Never: "Никогда",
  "{input} days": "{input} дн.",
  "Archive after days": "Архивировать через, дней",
  "Machine sending work": "Машина, отправляющая работу",
  "Choose a machine": "Выберите машину",
  "Most access for this work{select}": "Максимальный доступ для этой работы{select}",
  "Most access for incoming work": "Максимальный доступ для входящей работы",
  "Setting up…": "Настройка…",
  "Allow {coordinatorLabel}": "Разрешить {coordinatorLabel}",
  Allowed: "Разрешено",
  Expiring: "Скоро истекает",
  "Not allowed": "Не разрешено",
  Revoked: "Отозвано",
  Expired: "Истекло",
  "On {coordinatorLabel}: done": "На {coordinatorLabel}: готово",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} может запускать работу здесь · {access} · до {date}",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} может запускать работу здесь · {access}",
  "Open the installed desktop app to set this up.":
    "Откройте установленное приложение для компьютера, чтобы настроить это.",
  "Connect to {coordinatorLabel} first.": "Сначала подключитесь к {coordinatorLabel}.",
  "Manage access is needed on {hereLabel}.": "Нужно право управления доступом на {hereLabel}.",
  "default browser viewport": "окно браузера по умолчанию",
  "Fill panel": "Заполнить панель",
  Responsive: "Адаптивно",
  "Default viewport width": "Ширина окна по умолчанию",
  "Default viewport height": "Высота окна по умолчанию",
  Rotate: "Повернуть",
  "default browser zoom": "масштаб браузера по умолчанию",
  "default browser appearance": "оформление браузера по умолчанию",
  "browser recording frame rate": "частота кадров записи браузера",
  "{frameRate} fps": "{frameRate} кадр/с",
  "{rate} fps": "{rate} кадр/с",
  "Updating…": "Обновление…",
  "Check versions": "Проверить версии",
  "simulator limit": "лимит симуляторов",
  "auto-show floating preview": "автопоказ плавающего предпросмотра",
  "Add profile": "Добавить профиль",
  "Blank profile": "Пустой профиль",
  "You’ve reached the profile limit": "Достигнут лимит профилей",
  "Import from": "Импортировать из",
  "Looking for browsers…": "Поиск браузеров…",
  "No supported browsers found": "Поддерживаемые браузеры не найдены",
  "Connect to an environment to import cookies":
    "Подключитесь к окружению, чтобы импортировать cookie",
  "Stop using for agents": "Не использовать для агентов",
  "Use for agents": "Использовать для агентов",
  "Clear cookies and cache": "Очистить cookie и кэш",
  "Remove profile and data": "Удалить профиль и данные",
  "Update the server to share logins with agents":
    "Обновите сервер, чтобы делиться входами с агентами",
  "Connect to an environment to clear profile data":
    "Подключитесь к окружению, чтобы очистить данные профиля",
  "Remove “{name}”?": "Удалить «{name}»?",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Его cookie и входы будут удалены. Уже открытые в этом профиле вкладки на компьютере останутся открытыми, пока вы их не закроете; вкладки серверного браузера закроются сразу.",
  "Connect to an environment to remove this profile and its data.":
    "Подключитесь к окружению, чтобы удалить этот профиль и его данные.",
  "Remove profile": "Удалить профиль",
  "Clear “{name}”’s cookies and cache?": "Очистить cookie и кэш «{name}»?",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "Вы выйдете со всех его сайтов. Вкладки серверного браузера, открытые в этом профиле, закроются сразу.",
  "Clear data": "Очистить данные",
  "Only available in the desktop app.": "Доступно только в приложении для компьютера.",
  "Search keybindings": "Поиск сочетаний клавиш",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "SpecWithCode пока не распознаёт это условие. Его можно сохранить, но оно может не сработать, если среда выполнения его не предоставляет.",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} Если могут сработать оба условия, побеждает последняя подходящая привязка.",
  Condition: "Условие",
  Not: "Не",
  "Negate group": "Инвертировать группу",
  and: "и",
  or: "или",
  Group: "Группа",
  When: "Когда",
  Always: "Всегда",
  "When expression": "Выражение «когда»",
  "Fix the expression above to continue editing visually.":
    "Исправьте выражение выше, чтобы продолжить визуальное редактирование.",
  "Press shortcut": "Нажмите сочетание",
  Unassigned: "Не назначено",
  "Reset to default": "Сбросить по умолчанию",
  "Cancel new keybinding": "Отменить новое сочетание",
  "Add keybinding": "Добавить сочетание",
  "Open keybindings.json": "Открыть keybindings.json",
  "This connection can view keybindings but cannot change them.":
    "Это подключение может просматривать сочетания клавиш, но не менять их.",
  "No keybindings match your search.": "Нет сочетаний, подходящих под запрос.",
  "Automatically balance load": "Автоматически распределять нагрузку",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "Новые треды в общих проектах запускаются на машине с наибольшим запасом ЦП и памяти с учётом приоритета каждой машины.",
  "SpecWithCode will restart and start running a server on this computer again.":
    "SpecWithCode перезапустится и снова запустит сервер на этом компьютере.",
  "Restart and turn off": "Перезапустить и выключить",
  "Restart and turn on": "Перезапустить и включить",
  "other machines": "другие машины",
  "No paired machines": "Нет связанных машин",
  "Couldn't read paired machines": "Не удалось прочитать связанные машины",
  "Checking paired machines": "Проверка связанных машин",
  "Machine targets": "Целевые машины",
  "Order tried": "Порядок перебора",
  "try first": "пробовать первой",
  "unknown usage": "использование неизвестно",
  "different rules": "другие правила",
  "not paired": "не связана",
  offline: "не в сети",
  "Ready to work on {environmentLabel}?": "Готовы работать на {environmentLabel}?",
  "Check readiness": "Проверить готовность",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "Входы в агентов для программирования никогда не копируются между машинами. Каждый выполняется на самой {environmentLabel}.",
  "Sign in on {environmentLabel}": "Войти на {environmentLabel}",
  "GitHub CLI: not installed": "GitHub CLI: не установлен",
  "GitHub CLI: not signed in": "GitHub CLI: вход не выполнен",
  "GitHub CLI: sign-in unknown": "GitHub CLI: состояние входа неизвестно",
  "Git uses the GitHub CLI's sign-in": "Git использует вход GitHub CLI",
  "Git has its own credential helper for GitHub": "У Git свой помощник учётных данных для GitHub",
  "Git has no credential helper for GitHub": "У Git нет помощника учётных данных для GitHub",
  "Git credential helper: unknown": "Помощник учётных данных Git: неизвестно",
  "no origin": "нет origin",
  "Every tool the project's actions call is installed":
    "Все инструменты, которые вызывают действия проекта, установлены",
  "{length} folders": "Папок: {length}",
  Archived: "В архиве",
  "Search projects and threads": "Поиск проектов и тредов",
  "Nothing matches “{value}”.": "Ничего не найдено по запросу «{value}».",
  "No projects on {name} yet.": "На {name} пока нет проектов.",
  "Temporary workspaces": "Временные рабочие пространства",
  "Hide temporary workspaces": "Скрыть временные рабочие пространства",
  "Recent threads": "Недавние треды",
  "No threads on {name} yet.": "На {name} пока нет тредов.",
  "Agents on {name}": "Агенты на {name}",
  "Opens setup on this machine. It does not start an agent.":
    "Открывает настройку на этой машине. Агента не запускает.",
  "Add a project": "Добавить проект",
  Online: "В сети",
  "Close terminal": "Закрыть терминал",
  "This connection cannot control terminals on this machine.":
    "Это подключение не может управлять терминалами на этой машине.",
  Close: "Закрыть",
  "Allow again": "Разрешить снова",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "Разрешено до того, как работу можно было ограничивать, поэтому она может использовать все проекты и входы здесь, пока вы это не измените.",
  "Whose machine is it": "Чья это машина",
  "Projects it may run work in": "Проекты, в которых она может запускать работу",
  "Sign-ins its work may use": "Входы, которые может использовать её работа",
  "Could not read who can run work here. Refresh to retry.":
    "Не удалось прочитать, кто может запускать работу здесь. Обновите, чтобы повторить.",
  "Checking who can run work here…": "Проверка, кто может запускать работу здесь…",
  "Checking your machines…": "Проверка ваших машин…",
  "No machines yet.": "Машин пока нет.",
  "Advanced connection settings": "Расширенные настройки подключения",
  "also on {value}": "также на {value}",
  "also on": "также на",
  "Same account on {value}": "Тот же аккаунт на {value}",
  "Connecting…": "Подключение…",
  "rules {fingerprint}": "правила {fingerprint}",
  "No projects of your own here.": "Здесь нет ваших проектов.",
  "Connect to see its projects.": "Подключитесь, чтобы увидеть её проекты.",
  Accounts: "Аккаунты",
  "Connect to see its accounts.": "Подключитесь, чтобы увидеть её аккаунты.",
  "No account reported.": "Аккаунты не сообщены.",
  "allow workers": "разрешите исполнителей",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "Срабатывает один раз, до {expiresAt}. Вставляйте её только в SpecWithCode на {machineLabel}, а не в чат.",
  Updates: "Обновления",
  "Service {currentVersion}": "Сервис {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "Машина недоступна. Сохранённое разрешение на обновления не изменилось.",
  "Update status unavailable. Permission has not been changed.":
    "Состояние обновлений недоступно. Разрешение не изменено.",
  "Reading update status…": "Чтение состояния обновлений…",
  "This machine does not have a managed service installation.":
    "На этой машине нет управляемой установки сервиса.",
  "Managed updates are unavailable on this installation.":
    "Управляемые обновления недоступны в этой установке.",
  "Managed by this machine's updater.": "Управляется программой обновления этой машины.",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "Автоматические обновления на {label}: {value}. Изменение разрешений сохраняет эту настройку.",
  "Last result: {value}{value2}. Last check: {value3}.":
    "Последний результат: {value}{value2}. Последняя проверка: {value3}.",
  "Update permission is separate from connection and agent work access.":
    "Разрешение на обновления не связано с подключением и доступом агентов к работе.",
  "Refresh status": "Обновить состояние",
  Repair: "Исправить",
  "Revoke update permission": "Отозвать разрешение на обновления",
  "Grant update permission": "Выдать разрешение на обновления",
  "Check for updates": "Проверить обновления",
  " Use the installed app on this machine.":
    " Используйте установленное приложение на этой машине.",
  " Being connected does not grant update permission.":
    " Подключение не даёт разрешения на обновления.",
  "Checking for updates requires permission for this connection.":
    "Для проверки обновлений нужно разрешение для этого подключения.",
  "This connection does not have maintenance access to check for updates.":
    "У этого подключения нет доступа на обслуживание для проверки обновлений.",
  "Check for updates finds releases; it does not download or install them.":
    "Проверка обновлений находит релизы, но не скачивает и не устанавливает их.",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "Запрос на обновление отклонён или не выполнен. Обновите состояние и попробуйте снова; изменённые разрешения требуют нового одобрения.",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "Общайтесь с координатором проекта с телефона, как с личным агентом. Ваши сообщения становятся работой для координатора на этой машине, а его ответы, результаты ваших рутин и ожидающие одобрения приходят обратно в чат.",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "Эта машина сама обращается к Telegram; ничего на ней не открывается в интернет. До координатора может достучаться только тот чат, который отправит код связывания, а одобрения по-прежнему происходят в SpecWithCode. Ответы приходят, пока эта машина не спит.",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "Сервис SpecWithCode, к которому подключено это приложение (версия {serverVersion}), старше канала Telegram. Обновите этот сервис, чтобы им пользоваться.",
  "Bot token": "Токен бота",
  "Telegram bot token": "Токен бота Telegram",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "В Telegram напишите @BotFather, отправьте /newbot и вставьте полученный токен. Он остаётся на этой машине.",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "Это не похоже на токен бота. В нём есть цифры, двоеточие, затем буквы.",
  "Project for the Telegram channel": "Проект для канала Telegram",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}Сообщения идут координатору этого проекта. {value2}",
  "Off stops listening; the pairing is kept.":
    "Выключение прекращает прослушивание; связка сохраняется.",
  "Telegram channel on": "Канал Telegram включён",
  "Connect bot": "Подключить бота",
  "Unpair chat": "Отвязать чат",
  "Paired with {span}{value}.": "Связано с {span}{value}.",
  "your chat": "вашим чатом",
  "Open the bot in Telegram": "Открыть бота в Telegram",
  "Pair your phone": "Свяжите телефон",
  "Scan the code with your phone, or open {value} and send:":
    "Отсканируйте код телефоном или откройте {value} и отправьте:",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "Код срабатывает один раз и истекает через 30 минут. Эта страница обновится, когда чат свяжется.",
  "The pairing code expired. Press Save to get a new one.":
    "Код связывания истёк. Нажмите «Сохранить», чтобы получить новый.",
  "No models configured for this lane. Workers keep their baseline model.":
    "Для этой полосы не настроены модели. Исполнители используют свою базовую модель.",
  "everyday work": "повседневная работа",
  "Seed from favorites": "Заполнить из избранного",
  "hardest work": "самая сложная работа",
  "learned preferences": "выученные предпочтения",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "Выученных предпочтений моделей пока нет. Правила появляются, когда вы даёте обратную связь в чате, или их может записать координатор.",
  "Feedback: “{note}”": "Отзыв: «{note}»",
  "Turn on": "Включить",
  "Review and approve": "Проверить и одобрить",
  "Turn off": "Выключить",
  "Draws its own commands and panes only.": "Рисует только свои команды и панели.",
  "Stopped with an error: {runtimeError}": "Остановлен с ошибкой: {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Моды добавляют в рабочее место команды, панели и статус. Каждый работает в песочнице без сети, файлов и учётных данных, и только после того, как вы одобрите его точное содержимое. Любая правка приостанавливает его до нового одобрения.",
  "{value} {span}. Check a mod with {span2}.": "{value} {span}. Проверьте мод с помощью {span2}.",
  "Folder on this host:": "Папка на этом хосте:",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "Сервис SpecWithCode, к которому подключено это приложение{value}, старше модов, поэтому показывать нечего. Обновите этот сервис, чтобы видеть, одобрять и запускать моды.",
  "No mods on this host yet.": "На этом хосте пока нет модов.",
  "Approve {name}?": "Одобрить {name}?",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "Сначала прочитайте файлы в {value}/{name}. Одобряется ровно содержимое с этим отпечатком; команда validate в CLI выводит тот же.",
  "It asks for no permissions beyond drawing its own UI.":
    "Он не просит никаких разрешений, кроме отрисовки собственного интерфейса.",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Мод никогда не может отвечать на запросы одобрения, выдавать папки, выбирать аккаунты или запускать ход.",
  Approve: "Одобрить",
  "Send test": "Отправить тест",
  "Connect notifications": "Подключить уведомления",
  "Project source": "Исходный код проекта",
  "Search open-source licenses": "Поиск лицензий открытого ПО",
  "Search licenses": "Поиск лицензий",
  "Open-source notices are unavailable": "Уведомления об открытом ПО недоступны",
  "No licenses match that search.": "Нет лицензий, подходящих под запрос.",
  "Loading open-source notices…": "Загрузка уведомлений об открытом ПО…",
  "Replay panel animation preview": "Повторить предпросмотр анимации панели",
  "Turning on…": "Включение…",
  "This phone": "Этот телефон",
  "Remove phone": "Удалить телефон",
  "Pair with a private QR code": "Связать через закрытый QR-код",
  "Computer address · no pairing code": "Адрес компьютера · без кода связывания",
  "Copy computer address": "Копировать адрес компьютера",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "Это окно не может создавать коды связывания. Откройте SpecWithCode заново с доступом к этому компьютеру.",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "Готово к сканированию. Телефон ещё не подтвердил подключение.",
  "This code expired. Generate a new code when your phone is ready.":
    "Срок действия кода истёк. Создайте новый, когда телефон будет готов.",
  "The computer address changed. Generate a new code for this address.":
    "Адрес компьютера изменился. Создайте новый код для этого адреса.",
  "Set up Tailscale HTTPS": "Настроить Tailscale HTTPS",
  "Copy pairing link": "Копировать ссылку связывания",
  "Generate pairing code": "Создать код связывания",
  "Generate new code": "Создать новый код",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "Это весь отчёт. Он содержит версии, счётчики диагностики и категории сбоев. Содержимое разговоров, сырые логи, файлы, учётные данные, пути и идентификаторы исключены.",
  "Diagnostics report preview": "Предпросмотр диагностического отчёта",
  "I reviewed this report": "Я проверил этот отчёт",
  "I reviewed this report and want to save a copy.":
    "Я проверил этот отчёт и хочу сохранить копию.",
  "Save report": "Сохранить отчёт",
  "The file is saved on your device. Share it with support only if you choose.":
    "Файл сохраняется на вашем устройстве. Передавайте его в поддержку, только если сами решите.",
  "Data and privacy": "Данные и конфиденциальность",
  "You control what you share.": "Вы решаете, чем делиться.",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "История чатов, загруженные вложения, настройки сервера и логи диагностики хранятся в используемом окружении. Логи провайдеров и вывод терминала могут содержать фрагменты разговоров или конфиденциальные данные.",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "Черновики, предпочтения и кэшированные данные интерфейса тоже могут оставаться на устройстве, где вы пользуетесь приложением, в том числе с удалённым окружением. Черновики могут содержать запросы, сведения о вложениях и выделенный текст терминала.",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "Когда вы начинаете ход агента или пользуетесь подключённым сервисом, выбранный провайдер получает нужный для этого запроса контекст согласно своей политике конфиденциальности.",
  "Send crash and error reports automatically": "Автоматически отправлять отчеты о сбоях и ошибках",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "Включено по умолчанию. Отправляет версию приложения, ОС, архитектуру, категорию сбоя, провайдера и модель, когда это важно, очищенную ошибку и стек без домашних путей и случайный id установки. Никогда не отправляет промпты, ответы, файлы, токены, id аккаунтов и разговоров. STUDIO_CRASH_REPORTS=false на сервере тоже отключает отправку.",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "Отключено через STUDIO_CRASH_REPORTS или правила команды на этом сервере.",
  "Update this server to change crash report settings.":
    "Обновите этот сервер, чтобы менять настройки отчетов о сбоях.",
  "Product usage collection": "Сбор данных об использовании продукта",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "По умолчанию сбор выключен. Если оператор сервера его включит, события использования будут содержать выбор провайдера и модели, результаты ходов, длительность и суммы токенов. В них нет запросов, ответов и содержимого файлов.",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "Локальный сбор диагностики помогает устранять неполадки. Внешний экспорт трассировок, метрик и логов не связан со сбором данных об использовании и может быть настроен оператором сервера.",
  "Connect an environment to inspect its diagnostic export settings.":
    "Подключите окружение, чтобы проверить его настройки экспорта диагностики.",
  "Technical details": "Технические подробности",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "Встроенного получателя аналитики нет. Для включения сбора нужны STUDIO_TELEMETRY_ENABLED=true и хост и ключ PostHog на сервере. Чтобы отключить, задайте STUDIO_TELEMETRY_ENABLED=false и перезапустите сервер. Внешний экспорт OpenTelemetry настраивается отдельно. Эти индикаторы показывают настройки запуска, а не подтверждённую доставку.",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "Создайте отчёт из выбранного окружения, проверьте каждое поле, затем сохраните его, если хотите поделиться. Создание отчёта не отправляет его.",
  "Preparing report…": "Подготовка отчёта…",
  "Preview diagnostic report": "Предпросмотр диагностического отчёта",
  "Could not prepare the report. Reconnect the environment and try again.":
    "Не удалось подготовить отчёт. Переподключите окружение и попробуйте снова.",
  "Send SIGINT": "Отправить SIGINT",
  "Send SIGKILL": "Отправить SIGKILL",
  "No actions configured.": "Действия не настроены.",
  setup: "настройка",
  "preview · desktop only": "предпросмотр · только на компьютере",
  "Import scripts": "Импортировать скрипты",
  "Import from studio.json": "Импортировать из studio.json",
  "Add actions declared by this checkout without editing them first.":
    "Добавьте действия, объявленные этой копией, не редактируя их заранее.",
  "Add action": "Добавить действие",
  "default model": "модель по умолчанию",
  "Open Projects": "Открыть «Проекты»",
  "Open project settings": "Открыть настройки проекта",
  "new worktrees start from origin": "новые worktree начинаются от origin",
  "Start new worktrees from origin by default": "По умолчанию начинать новые worktree от origin",
  "default permissions": "разрешения по умолчанию",
  "Default permissions": "Разрешения по умолчанию",
  "worktree submodules": "подмодули worktree",
  "Worktree submodules": "Подмодули worktree",
  "startup upstream refresh": "обновление upstream при запуске",
  "Reset startup upstream refresh to off": "Сбросить обновление upstream при запуске на «выкл.»",
  "agent credit removal": "удаление упоминания агента",
  "Keep agent credits": "Оставлять упоминание агентов",
  "default merge method": "способ слияния по умолчанию",
  "Reset to last selected": "Сбросить на последний выбранный",
  "Default pull request merge method": "Способ слияния пул-реквестов по умолчанию",
  "Last selected": "Последний выбранный",
  "default browser access": "доступ к браузеру по умолчанию",
  "default computer access": "доступ к компьютеру по умолчанию",
  "browser profile": "профиль браузера",
  "Isolated, no logins": "Изолированный, без входов",
  "Choose project icon": "Выберите значок проекта",
  "Default ({defaultText})": "По умолчанию ({defaultText})",
  "Monogram letters": "Буквы монограммы",
  "Search icons": "Поиск значков",
  "Search or paste an emoji": "Найдите или вставьте эмодзи",
  Icons: "Значки",
  "No icons found.": "Значки не найдены.",
  Emoji: "Эмодзи",
  "No emoji found. Paste any emoji to use it.":
    "Эмодзи не найдены. Вставьте любое эмодзи, чтобы использовать его.",
  "Icon color": "Цвет значка",
  "Icon type": "Тип значка",
  "Image…": "Изображение…",
  "Reset icon and color": "Сбросить значок и цвет",
  "Use app setting": "Как в настройках приложения",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.": "Не больше {MAX_PROJECT_SECRET_FILES} записей.",
  "Save secret files": "Сохранить секретные файлы",
  "Add a project from the sidebar to configure it here.":
    "Добавьте проект на боковой панели, чтобы настроить его здесь.",
  "This project is no longer available.": "Этот проект больше недоступен.",
  "Shared settings require permission to change every checkout in this group.":
    "Для изменения общих настроек нужно разрешение менять все копии в этой группе.",
  "This connection cannot change this project.": "Это подключение не может менять этот проект.",
  "Change the project icon": "Изменить значок проекта",
  "Change icon": "Изменить значок",
  "Open skills": "Открыть навыки",
  "Remove checkout": "Удалить копию",
  "Remove all entries": "Удалить все записи",
  "Remove project": "Удалить проект",
  Dismiss: "Скрыть",
  Apply: "Применить",
  "Install {span} {span2} on other machines.": "Установить {span} {span2} на других машинах.",
  "Reading the fleet…": "Чтение парка машин…",
  "No other machines are in this machine's fleet.": "В парке этой машины нет других машин.",
  unreachable: "недоступна",
  "project not there": "проекта там нет",
  "Install for": "Установить для",
  "{radio} This project": "{radio} Этот проект",
  "{radio} User": "{radio} Пользователь",
  Results: "Результаты",
  failed: "ошибка",
  "Needs permission to maintain machines.": "Нужно разрешение на обслуживание машин.",
  "Bump, publish and submit a new version in Skill Studio.":
    "Поднимите версию, опубликуйте и отправьте новую версию в Skill Studio.",
  "Release in Skill Studio": "Выпустить в Skill Studio",
  "Push to machines…": "Отправить на машины…",
  "Open source": "Открыть исходник",
  "Open on verified-skill.com": "Открыть на verified-skill.com",
  "Change version…": "Сменить версию…",
  "Remove…": "Удалить…",
  "Copy path": "Копировать путь",
  "Local skill. No registry versions.": "Локальный навык. Версий в реестре нет.",
  "pinned {value}": "закреплено {value}",
  "Versions could not be read: {error}": "Не удалось прочитать версии: {error}",
  "No versions": "Нет версий",
  installed: "установлено",
  Install: "Установить",
  Unpin: "Открепить",
  Pin: "Закрепить",
  "Update to {latest}": "Обновить до {latest}",
  "Choose a project to see which skills each agent loads in its folder.":
    "Выберите проект, чтобы увидеть, какие навыки загружает каждый агент в его папке.",
  "lock says {lock}": "в lock-файле {lock}",
  pinned: "закреплено",
  "agent only": "только агент",
  "Also listed as {value}.": "Также указан как {value}.",
  Problems: "Проблемы",
  "Discovered by": "Обнаруживают",
  "No agent reports this skill in this folder.":
    "Ни один агент не сообщает об этом навыке в этой папке.",
  "Declared dependencies present": "Объявленные зависимости на месте",
  "Cannot run here": "Здесь не запустить",
  "Readiness unknown": "Готовность неизвестна",
  "Identity not reported": "Идентификатор не сообщён",
  Folder: "Папка",
  "Native thread": "Нативный тред",
  "No live session selected": "Активный сеанс не выбран",
  Thread: "Тред",
  "Capability evidence stages": "Этапы подтверждения возможностей",
  Discovered: "Обнаружено",
  "Registered in session": "Зарегистрировано в сеансе",
  "Last safe check": "Последняя безопасная проверка",
  "Workflow dependencies": "Зависимости рабочего процесса",
  "{label} workflow capabilities": "Возможности рабочего процесса {label}",
  "{label} dependency checks": "Проверки зависимостей {label}",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "Обнаружение не доказывает, что инструкции загружены или есть доступ к сервису. Проверки относятся только к показанным машине, провайдеру, папке и сеансу.",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "Готовность неизвестна. Эта машина не передала данные о зависимостях; обновите вид или её сервер.",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "Инструменты с другой машины или аккаунта не проходят эти проверки. Настройте недостающие зависимости на этой машине; вход и доступ остаются под вашим контролем.",
  "plugin ": "плагин ",
  "as {name}": "как {name}",
  off: "выкл.",
  "{copies} separate copies on disk{value}": "Отдельных копий на диске: {copies}{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "Агенты: {value}. Lock-файлы: {value2}. {value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "Все навыки, которые каждый агент обнаруживает для вас на этой машине, во всех проектах. Выключение навыка меняет только собственные настройки этого агента, поэтому у других агентов он остаётся и ничего не удаляется. Выберите проект, чтобы увидеть и его навыки. Нажмите на навык, чтобы увидеть подробности.",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "Какие навыки каждый агент обнаруживает в {span} и совпадает ли каждый с версией, установленной vskill. Фильтруйте по агенту или уровню: навыки проекта лежат в этой папке, навыки пользователя применяются ко всем проектам. Нажмите на навык, чтобы увидеть подробности.",
  "· showing {length}": "· показано {length}",
  "Search skills": "Поиск навыков",
  "Search skills, agents, sources": "Поиск навыков, агентов, источников",
  "{switch}Only problems{value}": "{switch}Только проблемы{value}",
  "Only problems": "Только проблемы",
  Agent: "Агент",
  Tier: "Уровень",
  "Scanning skill folders and lockfiles…": "Сканирование папок навыков и lock-файлов…",
  "The last rescan failed ({error}); showing the previous result.":
    "Последнее повторное сканирование не удалось ({error}); показан предыдущий результат.",
  "Project skills": "Навыки проекта",
  Skill: "Навык",
  Scope: "Область",
  "Nothing needs attention.": "Ничего не требует внимания.",
  "No skills match these filters.": "Нет навыков, подходящих под эти фильтры.",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "Выберите проект, чтобы управлять его названием, значком, копиями и действиями.",
  "Accent color hue": "Оттенок акцентного цвета",
  "Custom hex accent color": "Свой акцентный цвет в hex",
  "Change accent color": "Изменить акцентный цвет",
  "Clear color": "Сбросить цвет",
  "Provider sign-in terminal": "Терминал входа провайдера",
  "Signed in as {redactedSensitiveText}": "Вход выполнен как {redactedSensitiveText}",
  "Signed in as {value}": "Вход выполнен как {value}",
  "Sign-in method": "Способ входа",
  "Provider default": "По умолчанию провайдера",
  "Open browser": "Открыть браузер",
  "Copy sign-in link": "Копировать ссылку для входа",
  "Open docs": "Открыть документацию",
  "Cancel sign-in": "Отменить вход",
  "Retry sign-in": "Повторить вход",
  "Sign out": "Выйти",
  "Sign in to {value} on {environmentLabel}": "Войдите в {value} на {environmentLabel}",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "Откройте страницу входа на этом устройстве, введите этот код и подтвердите доступ для аккаунта, который хотите использовать на {environmentLabel}.",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "Если провайдер попросит подтверждение, используйте терминал входа ниже.",
  "Loading sign-in terminal…": "Загрузка терминала входа…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "Если последняя страница localhost не загружается, вставьте сюда её полный URL.{input}",
  "Sensitive, stored separately": "Конфиденциально, хранится отдельно",
  "Plain text": "Обычный текст",
  "Sensitive values are stored separately and never returned to the app.":
    "Конфиденциальные значения хранятся отдельно и никогда не возвращаются в приложение.",
  Updating: "Обновление",
  "Update now": "Обновить сейчас",
  "{span}or, update manually using{span2}": "{span}или обновите вручную командой{span2}",
  "Copy update command": "Копировать команду обновления",
  "Turned on automatically because its CLI is signed in.{button}":
    "Включено автоматически, потому что вход в его CLI выполнен.{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "Этот экземпляр использует {code}, недоступный в этой сборке. Его конфигурация сохранена.",
  "Continue authentication": "Продолжить аутентификацию",
  "Instance label": "Название экземпляра",
  "usage limit rule": "правило лимита использования",
  "only these models": "только эти модели",
  "excluded models": "исключённые модели",
  "switch threshold": "порог переключения",
  "reset wait": "ожидание сброса",
  "subscription change approval": "одобрение смены подписки",
  "Continue on a new subscription automatically": "Автоматически продолжать на новой подписке",
  "banked reset use": "использование накопленных сбросов",
  "Keep banked resets for manual use": "Оставлять накопленные сбросы для ручного использования",
  "credit spending": "расход кредитов",
  "Stop spending credits automatically": "Автоматически прекращать расход кредитов",
  "API credit use": "использование кредитов API",
  "Stop using API credits automatically": "Автоматически прекращать использовать кредиты API",
  "Use machine settings": "Использовать настройки машины",
  "Reset to built-in": "Сбросить на встроенные",
  custom: "своё",
  "Add argument": "Добавить аргумент",
  "No connected devices": "Нет подключённых устройств",
  "Loading devices": "Загрузка устройств",
  "Connect an execution environment before configuring providers.":
    "Подключите среду выполнения, прежде чем настраивать провайдеров.",
  "Reading connected execution environments.": "Чтение подключённых сред выполнения.",
  "Refresh provider status": "Обновить состояние провайдеров",
  "Refreshing providers": "Обновление провайдеров",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "Настройте агентов на {environmentLabel}. Добавьте Copilot, Grok Build, Gemini или другого агента, завершите настройку, затем выберите его модели в чате.",
  "This provider instance is no longer available on this device.":
    "Этот экземпляр провайдера больше недоступен на этом устройстве.",
  "No providers configured.": "Провайдеры не настроены.",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Интервал задаётся здесь, а затем общая политика фоновой активности решает, можно ли запускать проверки провайдеров при срабатывании таймера. Свои интервалы отображаются как «Дополнительно» в общих настройках.",
  "provider health check interval": "интервал проверки состояния провайдеров",
  "Decrease provider health check interval": "Уменьшить интервал проверки состояния провайдеров",
  "Provider health check interval in seconds": "Интервал проверки состояния провайдеров в секундах",
  "Increase provider health check interval": "Увеличить интервал проверки состояния провайдеров",
  seconds: "секунд",
  "Antigravity setup": "Настройка Antigravity",
  "Enable Antigravity": "Включить Antigravity",
  "Uses the custom binary path below. Installation keeps that path.":
    "Использует указанный ниже путь к исполняемому файлу. Установка сохраняет этот путь.",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "Автоматическая установка недоступна. Задайте путь к исполняемому файлу или используйте другое окружение.",
  "Antigravity download": "Загрузка Antigravity",
  "Cancel installation": "Отменить установку",
  "Update Antigravity": "Обновить Antigravity",
  "Reinstall Antigravity": "Переустановить Antigravity",
  "Retry installation": "Повторить установку",
  "Install managed runtime": "Установить управляемую среду выполнения",
  "Install Antigravity": "Установить Antigravity",
  "Remove downloaded runtime": "Удалить скачанную среду выполнения",
  "Retry setup status": "Повторить проверку состояния настройки",
  "Skip for now": "Пропустить пока",
  "One step needs the administrator password": "Для одного шага нужен пароль администратора",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "SpecWithCode никогда его не запрашивает. В терминале на {environmentLabel} прочитайте скрипт, выполните эту строку, затем нажмите «Повторить».",
  "Your steps": "Ваши шаги",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "Подготовка никогда не выполняет вход, не копирует входы, не разрешает исполнителей и не включает оплату.",
  "Log: {logPath}": "Лог: {logPath}",
  "Provision {environmentLabel}": "Подготовить {environmentLabel}",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "Устанавливает инструменты, нужные исполнителям, в версиях, закреплённых этим релизом, на самой {environmentLabel}. Никогда не перезапускает там сервер SpecWithCode, не выполняет вход, не разрешает исполнителей и не включает оплату.",
  "Checking {environmentLabel}…": "Проверка {environmentLabel}…",
  "Check and finish": "Проверить и завершить",
  "Provisioning…": "Подготовка…",
  "Run again": "Запустить снова",
  "Needs permission to maintain that machine": "Нужно разрешение на обслуживание этой машины",
  Provision: "Подготовить",
  "provider order": "порядок провайдеров",
  "Providers for the recommended model": "Провайдеры для рекомендуемой модели",
  "Rename machine": "Переименовать машину",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "Это имя показывают «Запуск на», строки тредов, боковая панель и другие ваши устройства.",
  "Short name": "Короткое имя",
  "Computer name: {hostLabel}, unchanged.": "Имя компьютера: {hostLabel}, не меняется.",
  "Call it {name}": "Назвать {name}",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "Старая запись этого компьютера, которая не может подключиться, всё ещё называется {name}. Удалите её, чтобы это имя было только у этой машины.",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "Другая запись этого компьютера уже называется {name}. Если это старая копия, удалите её в разделе «Другие машины».",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} уже называется {name}. Две машины с одним именем трудно различить.",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "{host} сейчас не может подключиться и уже называется {name}. Если этой машины больше нет, удалите её в разделе «Другие машины».",
  "Use the computer name": "Использовать имя компьютера",
  "Chip letters": "Буквы на чипе",
  "Narrow chip": "Узкий чип",
  "Customize chip letters, color and icon": "Настроить буквы на чипе, цвет и значок",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "2 или 3 символа для чипа, в который не помещается имя. Пусто — берутся из имени.",
  "Old record": "Старая запись",
  "Old record: this machine joined again as a new one":
    "Старая запись: эта машина подключилась заново как новая",
  "Remove old record": "Удалить старую запись",
  "Could not remove the old record": "Не удалось удалить старую запись",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "Удалить с этого устройства старую запись {name} ({host})?\nМашина подключилась заново как новая и продолжает работать; уходят только мёртвая запись и её кэшированные треды здесь.",
  "Use 2 or 3 characters.": "Используйте 2 или 3 символа.",
  "{name} wears {color}": "У {name} цвет {color}",
  "Change the color of {name}, now {color}": "Изменить цвет {name}, сейчас {color}",
  "Change color": "Изменить цвет",
  "Color of {name}": "Цвет {name}",
  "{color}, also on {names}": "{color}, также у {names}",
  "Letters under a color name the machines that wear it.":
    "Буквы под цветом — машины, у которых он уже есть.",
  Violet: "Фиолетовый",
  Teal: "Бирюзовый",
  Amber: "Янтарный",
  Rose: "Розовый",
  Blue: "Синий",
  Green: "Зелёный",
  Orange: "Оранжевый",
  Slate: "Графитовый",
  "Computer name {hostLabel}": "Имя компьютера {hostLabel}",
  "Use {defaultName}": "Использовать {defaultName}",
  "Waiting for sample": "Ожидание замера",
  "Updated {span}{value}": "Обновлено {span}{value}",
  process: "процесс",
  processes: "процессы",
  Read: "Чтение",
  Write: "Запись",
  "Available when this page runs inside the desktop app.":
    "Доступно, когда эта страница работает внутри приложения для компьютера.",
  "Resource history period": "Период истории ресурсов",
  "{span} CPU average": "{span} средняя загрузка ЦП",
  "{span} I/O reads": "{span} операции чтения",
  "{span} I/O writes": "{span} операции записи",
  "CPU avg {value}%": "ЦП в среднем {value}%",
  "CPU peak {value}%": "ЦП пик {value}%",
  "Read {value}": "Чтение {value}",
  "Write {value}": "Запись {value}",
  Category: "Категория",
  "Read Total": "Всего прочитано",
  "Write Total": "Всего записано",
  "Waiting for the native process monitor.": "Ожидание нативного монитора процессов.",
  "Peak CPU": "Пик ЦП",
  "Peak Mem": "Пик памяти",
  "No retained process samples in this window.":
    "В этом периоде нет сохранённых замеров процессов.",
  Component: "Компонент",
  Operation: "Операция",
  "Logical Read": "Логическое чтение",
  "Logical Write": "Логическая запись",
  Count: "Количество",
  "No instrumented application I/O has been recorded yet.":
    "Инструментированный ввод-вывод приложения пока не записан.",
  Native: "Нативное",
  "Refresh resource telemetry": "Обновить телеметрию ресурсов",
  "Refresh telemetry snapshot": "Обновить снимок телеметрии",
  "SpecWithCode system footprint": "Нагрузка SpecWithCode на систему",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "Живые нативные счётчики сервера, провайдеров, терминалов, процессов приложения для компьютера и самого монитора.",
  "{span}Sampling every {value}": "{span}Замер каждые {value}",
  "Current CPU": "Текущая загрузка ЦП",
  "Resident memory": "Резидентная память",
  "Process count": "Число процессов",
  "Read throughput": "Скорость чтения",
  "Write throughput": "Скорость записи",
  "CPU speed limit": "Ограничение скорости ЦП",
  "Backend + agents": "Бэкенд + агенты",
  Desktop: "Компьютер",
  "Monitor overhead": "Накладные расходы монитора",
  "Retry monitor": "Перезапустить монитор",
  "{span}Host state": "{span}Состояние хоста",
  "Power source": "Источник питания",
  "Low power mode": "Режим энергосбережения",
  Thermal: "Температура",
  "Desktop host signals not connected": "Сигналы настольного хоста не подключены",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "Питание, простой, блокировку и тепловое состояние сообщает настольный хост. Телеметрия процессов в этом сеансе браузера продолжает работать полностью.",
  "{span}Collection health": "{span}Состояние сбора",
  "Native process monitor": "Нативный монитор процессов",
  "Electron main process": "Главный процесс Electron",
  "Collection time": "Время сбора",
  "Process scan": "Сканирование процессов",
  Inaccessible: "Недоступно",
  Sidecar: "Sidecar",
  Restarts: "Перезапуски",
  "Waiting for collector health.": "Ожидание состояния сборщика.",
  "Identity: {span}": "Идентификация: {span}",
  "PID + start time": "PID + время запуска",
  "Logical bytes by operation": "Логические байты по операциям",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "Нативные счётчики показывают, какой процесс читает или пишет. Эти счётчики уровня приложения определяют известные операции SpecWithCode, чтобы всплески процессов можно было связать с конкретными путями сохранения и логирования.",
  "Delete finished ({length})": "Удалить завершённые ({length})",
  "Search routines": "Поиск рутин",
  Provider: "Провайдер",
  State: "Состояние",
  "Group by {value}": "Группировать по: {value}",
  "paused and finished": "приостановленные и завершённые",
  Run: "Запустить",
  Pause: "Пауза",
  Resume: "Продолжить",
  Deliveries: "Доставки",
  "Deliveries · {title}": "Доставки · {title}",
  "Recent requests to this routine's webhook URL.": "Последние запросы к URL вебхука этой рутины.",
  "Loading delivery…": "Загрузка доставки…",
  "Signature verified": "Подпись проверена",
  "No run was started for this request.": "Для этого запроса запуск не начат.",
  "Empty placeholders: {value}": "Пустые плейсхолдеры: {value}",
  "Body (truncated)": "Тело (обрезано)",
  Body: "Тело",
  "Loading deliveries…": "Загрузка доставок…",
  "No requests yet.": "Запросов пока нет.",
  "{length} empty placeholder": "Пустых плейсхолдеров: {length}",
  "New routine": "Новая рутина",
  "No environments available": "Нет доступных окружений",
  "Connect an environment to manage routines.": "Подключите окружение, чтобы управлять рутинами.",
  "The URL appears after you save.": "URL появится после сохранения.",
  "Webhook URL": "URL вебхука",
  "Held for up to 24 hours while this environment is offline. ":
    "Хранится до 24 часов, пока это окружение офлайн. ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "Пересылается сразу. Пока это окружение офлайн, запросы не проходят. ",
  "Change in Connections": "Изменить в разделе «Подключения»",
  "Edit routine": "Изменить рутину",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "Запускать промпт автоматически — с интервалом, в заданное время или при вызове вебхука.",
  "Reconnect this environment before saving.": "Переподключите это окружение перед сохранением.",
  "Runs on": "Запускается на",
  "Unavailable environment": "Недоступное окружение",
  "This routine no longer exists.": "Этой рутины больше нет.",
  "e.g. Check for Sentry issues": "например, Проверить задачи в Sentry",
  "Select a project": "Выберите проект",
  "Create a new worktree": "Создать новый worktree",
  "Use the project checkout": "Использовать checkout проекта",
  "Use a specific checkout": "Использовать конкретный checkout",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "Запускается в собственном треде, поэтому история этой рутины хранится отдельно от координатора.",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "Запускается в собственном треде с именем рутины: первый запуск создаёт его в этом рабочем пространстве, следующие продолжают его.",
  "Continues the worker thread it was set up from.":
    "Продолжает тред воркера, из которого была настроена.",
  "Base branch": "Базовая ветка",
  "Checkout path": "Путь checkout",
  Prompt: "Промпт",
  "What should the agent do each time this runs?": "Что агент должен делать при каждом запуске?",
  "Use a specific model": "Использовать конкретную модель",
  "Every run uses this model.": "Каждый запуск использует эту модель.",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "Тред рутины начинается на этой модели, затем каждый запуск использует то, что использовал бы следующий ход, переключаясь на провайдера со свободным лимитом, когда текущий исчерпан.",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "Эта рутина использует устаревший интервал меньше минуты. При сохранении он станет не меньше минуты.",
  Schedule: "Расписание",
  "Schedule type": "Тип расписания",
  Once: "Один раз",
  "At a time": "В заданное время",
  "Every interval": "С интервалом",
  "On webhook": "По вебхуку",
  "When I ask": "По запросу",
  Monthly: "Ежемесячно",
  "Skip requests older than": "Пропускать запросы старше",
  "minutes, optional": "минут, необязательно",
  "Run every request": "Выполнять каждый запрос",
  "Require signature": "Требовать подпись",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "Отклонять запросы без действительной подписи тела HMAC-SHA256.",
  Header: "Заголовок",
  Prefix: "Префикс",
  Encoding: "Кодировка",
  hex: "hex",
  Secret: "Секрет",
  Unchanged: "Без изменений",
  "Shared secret": "Общий секрет",
  "Runs only when you press Run now, or an agent runs it for you.":
    "Запускается только когда вы нажимаете «Запустить сейчас» или агент запускает её за вас.",
  "Run once at": "Запустить один раз в",
  "then it turns off": "затем она выключится",
  Day: "День",
  at: "в",
  "Run at": "Запускать в",
  on: "по",
  "Days to run": "Дни запуска",
  "Run every": "Запускать каждые",
  minutes: "минут",
  Enabled: "Включено",
  "Paused routines stay saved but do not run.":
    "Приостановленные рутины сохраняются, но не запускаются.",
  "Save routine": "Сохранить рутину",
  "Create routine": "Создать рутину",
  "Overridden by": "Переопределено:",
  "Terminal font preview": "Предпросмотр шрифта терминала",
  "What's new": "Что нового",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "Фоновая активность",
  "Tune the shared power policy and the background intervals that feed it.":
    "Настройте общую политику энергопотребления и фоновые интервалы, которые на неё опираются.",
  "Shared policy": "Общая политика",
  "Controls whether background work may run after a subscribed interval fires.":
    "Определяет, может ли фоновая работа выполняться после срабатывания интервала.",
  "Shared background policy": "Общая фоновая политика",
  "Refresh remote branch status in the background.": "Обновлять статус удалённых веток в фоне.",
  "Decrease Git fetch interval": "Уменьшить интервал Git fetch",
  "Git fetch interval in seconds": "Интервал Git fetch в секундах",
  "Increase Git fetch interval": "Увеличить интервал Git fetch",
  "Provider health interval": "Интервал проверки провайдеров",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "Обновлять доступность провайдеров, версии, статус входа и метаданные моделей.",
  "Decrease provider health interval": "Уменьшить интервал проверки провайдеров",
  "Provider health interval in seconds": "Интервал проверки провайдеров в секундах",
  "Increase provider health interval": "Увеличить интервал проверки провайдеров",
  "Host power monitor": "Монитор питания хоста",
  "Poll host power state while clients are active.":
    "Опрашивать состояние питания хоста, пока клиенты активны.",
  "Decrease active host power interval": "Уменьшить интервал питания при активности",
  "Active host power interval in seconds": "Интервал питания при активности в секундах",
  "Increase active host power interval": "Увеличить интервал питания при активности",
  "Idle host monitor": "Монитор хоста в простое",
  "Poll host power state when no foreground client is active.":
    "Опрашивать состояние питания хоста, когда нет активного клиента на переднем плане.",
  "Decrease idle host power interval": "Уменьшить интервал питания в простое",
  "Idle host power interval in seconds": "Интервал питания в простое в секундах",
  "Increase idle host power interval": "Увеличить интервал питания в простое",
  "Reset all": "Сбросить всё",
  contrast: "контраст",
  "glass opacity": "прозрачность стекла",
  "environment identification": "обозначение окружения",
  "diff colors": "цвета диффа",
  "Blue & orange": "Синий и оранжевый",
  "Red & green": "Красный и зелёный",
  "Red & green (default)": "Красный и зелёный (по умолчанию)",
  "composer context": "контекст поля ввода",
  "Keep composer context visible in active threads":
    "Показывать контекст поля ввода в активных тредах",
  "chat width": "ширина чата",
  "Comfortable (default)": "Удобная (по умолчанию)",
  Wide: "Широкая",
  Full: "Во всю ширину",
  "what threads show": "что показывают треды",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} мс",
  "Panel animation duration": "Длительность анимации панелей",
  "panel animations": "анимации панелей",
  "font smoothing": "сглаживание шрифта",
  "word wrapping": "перенос строк",
  "Wrap code, diffs, and file previews by default":
    "Переносить код, диффы и превью файлов по умолчанию",
  "Advanced{switch}": "Дополнительно{switch}",
  "Show advanced typography settings": "Показать дополнительные настройки типографики",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "Устаревшие функции",
  "project grouping": "группировка проектов",
  "project order": "порядок проектов",
  "working section": "раздел «В работе»",
  "auto-resolve on verified merge": "авторазрешение после проверенного слияния",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "Бездействие никогда не завершает работу. «Отложить» временно скрывает тред, пока работа идёт; завершение, ошибки и запросы на одобрение могут разбудить его раньше.",
  "time format": "формат времени",
  "Timestamp format": "Формат времени",
  "response streaming": "потоковый вывод ответа",
  "diff whitespace changes": "изменения пробелов в диффе",
  "Hide whitespace changes by default": "Скрывать изменения пробелов по умолчанию",
  "default diff file state": "состояние файлов в диффе по умолчанию",
  Collapsed: "Свёрнуто",
  Expanded: "Развёрнуто",
  "diff layout": "макет диффа",
  "proactive panels": "проактивные панели",
  "skills in slash menu": "навыки в меню слэш-команд",
  "rich text composer": "форматированный ввод",
  "collapse composer on scroll": "сворачивать поле ввода при прокрутке",
  "context window indicator": "индикатор контекстного окна",
  "send shortcut": "сочетание для отправки",
  "follow-up behavior": "поведение уточнений",
  Queue: "Очередь",
  Steer: "Направить",
  "suggested prompts": "подсказки промптов",
  "provider update checks": "проверка обновлений провайдеров",
  "Check provider versions": "Проверять версии провайдеров",
  "continue threads after restarts": "продолжать треды после перезапуска",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "Эта общая политика ограничивает фоновую работу, например обновления Git и проверки провайдеров, после истечения их интервалов.",
  "background activity": "фоновая активность",
  "Background activity profile": "Профиль фоновой активности",
  "Configure advanced background activity": "Настроить расширенную фоновую активность",
  "Configure background activity": "Настроить фоновую активность",
  "add project base directory": "добавить базовую папку проектов",
  "Add project base directory": "Добавить базовую папку проектов",
  "unpin confirmation": "подтверждение открепления",
  "Confirm thread unpinning": "Подтверждать открепление треда",
  "archive confirmation": "подтверждение архивации",
  "Confirm thread archiving": "Подтверждать архивацию треда",
  "delete confirmation": "подтверждение удаления",
  "Confirm thread deletion": "Подтверждать удаление треда",
  "quit shortcut behavior": "поведение сочетания выхода",
  "Quit shortcut behavior": "Поведение сочетания выхода",
  "text generation model": "модель для генерации текста",
  "Connect an environment to choose its text generation model.":
    "Подключите окружение, чтобы выбрать модель для генерации текста.",
  "No text generation providers available.": "Нет провайдеров для генерации текста.",
  "View diagnostics": "Открыть диагностику",
  "View licenses": "Открыть лицензии",
  "Loading archived threads": "Загрузка архивных тредов",
  "Could not load archived threads": "Не удалось загрузить архивные треды",
  "No archived threads": "Нет архивных тредов",
  "Archived {value} · Created {value2}": "Архивирован {value} · Создан {value2}",
  Unarchive: "Вернуть из архива",
  "No {noun} match “{value}”.": "Нет совпадений ({noun}) для «{value}».",
  "{first}–{last} of {total}": "{first}–{last} из {total}",
  "Previous page": "Предыдущая страница",
  "Page {value} of {pageCount}": "Страница {value} из {pageCount}",
  "Next page": "Следующая страница",
  "Open all environments": "Открыть все окружения",
  "Nothing to choose yet.": "Пока не из чего выбрать.",
  "Applying settings {connective}": "Применение настроек {connective}",
  "Applying settings for": "Применение настроек для",
  "No environments": "Нет окружений",
  "All environments": "Все окружения",
  "No checkout": "Нет checkout",
  "Unavailable project": "Недоступный проект",
  "All projects": "Все проекты",
  "Enable snapshots": "Включить снимки",
  "Include app text in snapshots": "Включать текст приложения в снимки",
  "Change shortcut": "Изменить сочетание",
  "Shortcut permissions": "Разрешения для сочетания",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Воспроизвести Whoosh",
  "Play Click": "Воспроизвести Click",
  "Flash captured window": "Мигать захваченным окном",
  "Animate snapshots": "Анимировать снимки",
  "Set up snapshots": "Настроить снимки",
  "Reinstall helper": "Переустановить помощник",
  "Capture needs attention. Go back to check access.":
    "Захват требует внимания. Вернитесь, чтобы проверить доступ.",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "Не удалось завершить этот шаг. Попробуйте снова или загляните в «Дополнительно».",
  "Included with SpecWithCode. No download needed.":
    "Входит в SpecWithCode. Ничего скачивать не нужно.",
  "Disable extension": "Отключить расширение",
  "Remove capture helper": "Удалить помощник захвата",
  "Update helper": "Обновить помощник",
  "Install helper": "Установить помощник",
  "Enabling…": "Включение…",
  "Working…": "Выполняется…",
  "Update extension": "Обновить расширение",
  "Install extension": "Установить расширение",
  "Enable extension": "Включить расширение",
  "Test capture and continue": "Проверить захват и продолжить",
  "Allow capture": "Разрешить захват",
  "Save and finish": "Сохранить и завершить",
  "Coming Soon": "Скоро",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Этот интервал задаётся только для Git. Общая политика фоновой активности всё равно решает, можно ли обновлять Git при срабатывании таймера. Нестандартные интервалы отображаются как «Расширенный» в общих настройках.",
  "fetch interval": "интервал fetch",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "Обновлять удалённые ветки в фоне. Поставьте 0, чтобы избежать автоматических запросов Git.",
  "Decrease fetch interval": "Уменьшить интервал fetch",
  "Automatic Git fetch interval in seconds": "Интервал автоматического Git fetch в секундах",
  "Increase fetch interval": "Увеличить интервал fetch",
  "Could not scan the server environment": "Не удалось просканировать окружение сервера",
  "Nothing detected yet": "Пока ничего не найдено",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "Установите Git на сервер, добавьте нужные рабочему пространству интеграции хостинга или учётные данные, затем пересканируйте.",
  Scan: "Сканировать",
  "Rescan server environment": "Пересканировать окружение сервера",
  "Rescan Git and hosting integrations": "Пересканировать Git и интеграции хостинга",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "Подключите окружение, чтобы проверить его инструменты контроля версий и интеграции хостинга.",
  "source control writing style": "стиль текстов для контроля версий",
  "Custom source control instructions for all selected environments":
    "Свои инструкции для контроля версий во всех выбранных окружениях",
  "Write the instructions each selected environment should use.":
    "Напишите инструкции, которые должно использовать каждое выбранное окружение.",
  "Apply instructions to all": "Применить инструкции ко всем",
  "Write custom instructions for all": "Написать свои инструкции для всех",
  "Keep titles concise. Use short bullet points in descriptions.":
    "Делайте заголовки краткими. В описаниях используйте короткие пункты.",
  "Custom source control writing instructions": "Свои инструкции для текстов контроля версий",
  "change request templates": "шаблоны запросов на изменение",
  "Connect an environment to choose its source control writer model.":
    "Подключите окружение, чтобы выбрать модель для текстов контроля версий.",
  "Use a separate source control writer model":
    "Использовать отдельную модель для текстов контроля версий",
  "worktree storage": "хранение worktree",
  "Inside project": "Внутри проекта",
  "Custom folder": "Своя папка",
  "App-managed": "Под управлением приложения",
  "Worktree location": "Расположение worktree",
  "Storage differs across selected machines.": "Хранение различается на выбранных машинах.",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "Каждая выбранная машина использует собственное хранилище worktree. Выберите одну машину, чтобы увидеть её итоговый путь.",
  days: "дней",
  "Update the selected machines to configure project worktree cleanup.":
    "Обновите выбранные машины, чтобы настроить очистку worktree проектов.",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "Обновите выбранные окружения, чтобы использовать очистку хранилища, или выберите машину, которая её поддерживает.",
  Inherit: "Наследовать",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}, проверено {value}{value2}. Копии с общим местом на диске (клоны APFS) учитываются здесь полностью, так что на диске может занимать меньше.",
  Workers: "Воркеры",
  workers: "воркеры",
  " Allowing them needs Manage access.": " Чтобы разрешить их, нужен доступ «Управление».",
  "Most access a worker gets": "Максимальный доступ воркера",
  "the most access a worker gets": "максимальный доступ воркера",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "Максимум, что может делать воркер, запущенный на {label}, даже если у его координатора доступа больше.",
  "Change access": "Изменить доступ",
  "Private machines could not be checked. Refresh to retry.":
    "Не удалось проверить приватные машины. Обновите, чтобы повторить.",
  "Saved for the machine picker": "Сохранено для выбора машины",
  "Approve again": "Одобрить снова",
  "Connect machine": "Подключить машину",
  "Stop workers": "Остановить воркеров",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "Координаторы на этой машине больше не могут запускать треды на {label}. Уже работающие там воркеры продолжают работать.",
  "Remove machine": "Удалить машину",
  "Hide readiness": "Скрыть готовность",
  "Checking your private machines…": "Проверка ваших приватных машин…",
  "No other machines yet. Add another computer or a server you rent below.":
    "Других машин пока нет. Добавьте ниже ещё один компьютер или арендованный сервер.",
  "Connect automatically": "Подключаться автоматически",
  "Let agents on this machine start work on another computer.":
    "Разрешить агентам на этой машине запускать работу на другом компьютере.",
  "Connect command": "Команда подключения",
  "this machine's ID": "ID этой машины",
  "Without its window, run this command on that machine instead:":
    "Без её окна выполните эту команду на той машине:",
  "join line command": "команда со строкой подключения",
  "It works once, within an hour.": "Работает один раз, в течение часа.",
  "Invitation from the other machine": "Приглашение с другой машины",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "Добавить машину",
  "Adding a Linux server you rent? Start with the {a}.":
    "Добавляете арендованный Linux-сервер? Начните с {a}.",
  "Linux worker guide": "руководства по Linux-воркеру",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "Сначала подключите здесь SpecWithCode Connect, затем создайте строку для вставки на основной машине.",
  "Make a join line": "Создать строку подключения",
  "Turn Auto off": "Выключить Auto",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "Длинное аудио сначала расшифровывается (речь в текст), расшифровка делится на части, помещающиеся в контекст модели, и более дешёвая модель обрабатывает их по очереди. Auto никогда не отправляет аудио модели, которая не умеет его слушать.",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "Сбой на более дешёвой модели получает одну повторную попытку на модели, которая использовалась бы без Auto. Модель меняется только между ходами.",
  "Routing conflicts": "Конфликты маршрутизации",
  "task tiers": "уровни задач",
  "Default ({value})": "По умолчанию ({value})",
  "Let Auto use paid API models?": "Разрешить Auto платные API-модели?",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Воркеры этого проекта могут работать на провайдерах с потокенной оплатой, вплоть до выбранного уровня. Такие ходы оплачиваются с API-аккаунта провайдера по API-тарифам. SpecWithCode не может видеть или ограничивать этот баланс; задайте лимит расходов у провайдера.",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Воркеры могут работать на провайдерах с потокенной оплатой, вплоть до выбранного уровня, во всех проектах, где это не переопределено. Такие ходы оплачиваются с API-аккаунта провайдера по API-тарифам. SpecWithCode не может видеть или ограничивать этот баланс; задайте лимит расходов у провайдера.",
  "Allow paid API": "Разрешить платный API",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "В файле правил команды ошибка, поэтому на этой машине не может начаться ни один ход агента. Исправление файла возобновит работу агентов без перезапуска.{value}",
  "See {contact}.": "См. {contact}.",
  "{value}Your own choices come back if the rules are removed.":
    "{value}Ваши собственные настройки вернутся, если правила удалят.",
  "Why this is locked: {contact}.": "Почему это заблокировано: {contact}.",
  "Choose a color": "Выберите цвет",
  "Theme name": "Название темы",
  "e.g. Aurora": "например, Aurora",
  Light: "Светлая",
  Dark: "Тёмная",
  "Theme appearance": "Вид темы",
  Colors: "Цвета",
  "Two colors, rest derived": "Два цвета, остальные вычисляются",
  "Filter colors": "Фильтр цветов",
  "Use advanced theme colors": "Использовать расширенные цвета темы",
  "No matches.": "Нет совпадений.",
  Background: "Фон",
  Accent: "Акцент",
  "Edit theme": "Изменить тему",
  "Create theme": "Создать тему",
  "Select an element · Esc to cancel": "Выберите элемент · Esc для отмены",
  "Select a color below": "Выберите цвет ниже",
  "Cancel inspecting app colors": "Отменить проверку цветов приложения",
  "Inspect app colors": "Проверить цвета приложения",
  Inspect: "Проверить",
  "Cancel and clear the selection": "Отменить и очистить выбор",
  "Pick a color from the app": "Взять цвет из приложения",
  "Expand the theme editor": "Развернуть редактор темы",
  "Minimize the theme editor": "Свернуть редактор темы",
  "Close the theme editor": "Закрыть редактор темы",
  "Save changes": "Сохранить изменения",
  "Theme JSON": "JSON темы",
  "Add a theme": "Добавить тему",
  "or import a file": "или импортировать файл",
  "Reading…": "Чтение…",
  "Already installed": "Уже установлена",
  "Keep both": "Оставить обе",
  "Update existing": "Обновить существующую",
  "Theme file": "Файл темы",
  "Drop SpecWithCode or VS Code .json files": "Перетащите файлы .json SpecWithCode или VS Code",
  "Add theme": "Добавить тему",
  "Use for light mode only": "Только для светлого режима",
  "Use for dark mode only": "Только для тёмного режима",
  "Search community themes": "Поиск тем сообщества",
  "Find open-source themes from Open VSX.": "Найдите темы с открытым исходным кодом в Open VSX.",
  "Search Open VSX themes": "Поиск тем Open VSX",
  "Search themes...": "Поиск тем...",
  Popular: "Популярные",
  Sort: "Сортировка",
  "Sort themes": "Сортировать темы",
  "Searching themes...": "Поиск тем...",
  "No supported open-source themes found":
    "Поддерживаемых тем с открытым исходным кодом не найдено",
  "{publisher} · {value} downloads": "{publisher} · {value} загрузок",
  "A community color theme for your editor.": "Цветовая тема сообщества для вашего редактора.",
  "Update “{name}”?": "Обновить «{name}»?",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "Это заменит её установленные варианты, включая локальные правки. Варианты, которых больше нет в расширении, будут удалены.",
  "Update theme": "Обновить тему",
  "Light and dark theme variants": "Светлый и тёмный варианты темы",
  "Duplicate theme": "Дублировать тему",
  "Export theme file": "Экспортировать файл темы",
  "Remove themes": "Удалить темы",
  "Remove theme": "Удалить тему",
  "Use the first variants for light and dark": "Использовать первые варианты для светлой и тёмной",
  "Use for both light and dark": "Использовать для светлой и тёмной",
  "Appearance mode": "Режим оформления",
  "Follow the system appearance": "Как в системе",
  System: "Системная",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "Выберите варианты, которые хотите удалить. Их можно вернуть, снова импортировав расширение.",
  "You can bring it back anytime by importing its JSON file.":
    "Её можно вернуть в любой момент, импортировав её JSON-файл.",
  "Download updates in the background": "Скачивать обновления в фоне",
  "Install updates automatically": "Устанавливать обновления автоматически",
  "Install now": "Установить сейчас",
  "Check now": "Проверить сейчас",
  "Set up chat providers": "Настроить провайдеров чата",
  Running: "Работает",
  "Not running": "Не работает",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    ". При добавлении читается ключ управления на той машине; ключ никогда не попадает в этот браузер.",
  ". Its management key is not stored beside it, so paste the key to add it.":
    ". Его ключ управления не хранится рядом, поэтому вставьте ключ, чтобы добавить его.",
  "Add this hub": "Добавить этот хаб",
  "Add with key": "Добавить с ключом",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · Отчёт об использовании{value}{value2}{value3}",
  "Remove {label}?": "Удалить {label}?",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "Ключ управления хабом удаляется с этого сервера. Его аккаунты пропадают из раздела «Лимиты»; сам хаб не затрагивается. Добавьте его снова с URL и ключом, чтобы вернуть их.",
  "Remove hub": "Удалить хаб",
  "Background policy details": "Подробности фоновой политики",
  override: "переопределение",
  "Reset to inherited value": "Сбросить к унаследованному значению",
  "Restore device defaults": "Восстановить настройки устройства по умолчанию",
  "Reconnect {label} to change its settings.":
    "Переподключите {label}, чтобы изменить его настройки.",
  "{length} empty placeholders": "Пустых плейсхолдеров: {length}",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · вкладок: {tabs} · последнее действие {value2}",
  "in use by {count} thread": "используется тредами: {count}",
  "in use by {count} threads": "используется тредами: {count}",
  "{count} agent tab": "вкладок агента: {count}",
  "{count} agent tabs": "вкладок агента: {count}",
  idle: "простаивает",
  "{value} is built in": "{value} уже встроен",
  "{value} are built in": "{value} уже встроены",
  "Choose it under Built-in providers above.":
    "Выберите его выше в разделе «Встроенные провайдеры».",
  "Choose them under Built-in providers above.":
    "Выберите их выше в разделе «Встроенные провайдеры».",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Войдите выше или через {code} на {environmentLabel}, затем пересканируйте, чтобы выбрать аккаунты здесь. Подойдёт и сохранённый выше токен.",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Войдите через {code} на {environmentLabel}, затем пересканируйте, чтобы выбрать аккаунты здесь. Подойдёт и сохранённый выше токен.",
  "gh reports this login as invalid.": "gh сообщает, что этот вход недействителен.",
  "Already signed in as {login} on {environmentLabel}.":
    "Вход уже выполнен как {login} на {environmentLabel}.",
  "Already signed in on {environmentLabel}.": "Вход на {environmentLabel} уже выполнен.",
  "Signed in as {login} on {environmentLabel}.": "Выполнен вход как {login} на {environmentLabel}.",
  "Signed in on {environmentLabel}.": "Вход на {environmentLabel} выполнен.",
  nothing: "ничего",
  "Connected. Let the active project read {value2}?":
    "Подключено. Разрешить активному проекту читать {value2}?",
  "Connected. Let all {length} active projects read {value2}?":
    "Подключено. Разрешить всем активным проектам ({length}) читать {value2}?",
  "Reset it": "Сбросить",
  " · {version} available": " · доступна {version}",
  never: "никогда",
  " through @{bot}": " через @{bot}",
  ", and their contents differ.": ", и их содержимое различается.",
  ", all identical.": ", все одинаковые.",
  " · Disabled": " · Отключено",
  " · Not running": " · Не запущено",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "Или выполните gh auth login в терминале на {environmentLabel}.",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "Выполните gh auth login в терминале на {environmentLabel}.",
  "Ready to work on {environmentLabel}": "Готовность к работе на {environmentLabel}",
  "Turn on plugin {name}": "Включить плагин {name}",
  "Turn off plugin {name}": "Выключить плагин {name}",
  'No hosts match "{value}".': "Нет хостов, подходящих под «{value}».",
  "Branch changed — was": "Ветка изменилась — была",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "Этот тред последний раз работал на {threadBranch}. Отправка продолжится на {currentBranch}.",
  "Restore branch": "Вернуть ветку",
  "Pull requests unavailable": "Pull request недоступны",
  "Drop files to attach": "Перетащите файлы, чтобы прикрепить",
  "Switch to {code}?": "Переключиться на {code}?",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "У вас есть незакоммиченные изменения. Они перейдут на другую ветку или помешают переключению при конфликте.",
  "Switch branch": "Переключить ветку",
  "Edit from here?": "Редактировать отсюда?",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "Откатить чат до этого сообщения. Ваш промпт и вложения вернутся в поле ввода.",
  "Revert files too": "Откатить и файлы",
  "Revert and keep changes": "Откатить, сохранив изменения",
  "Asked for": "Запрошено",
  Deny: "Отклонить",
  "Allow for this session": "Разрешить на этот сеанс",
  "Always allow on this machine": "Всегда разрешать на этой машине",
  "on {hostLabel}": "на {hostLabel}",
  "Confirm and continue": "Подтвердить и продолжить",
  "Link and consolidate on {destName}": "Связать и объединить на {destName}",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{targetFolder} на {destName} уже содержит этот репозиторий. Проверьте, что придёт с {sourceName}; без вашего выбора там ничего не перезаписывается.",
  "{destName} needs {value} free for this copy and has {value2}.":
    "Для этой копии на {destName} нужно {value} свободного места, а есть {value2}.",
  "Secret files to send: {value}": "Секретные файлы для отправки: {value}",
  "The copy stopped.": "Копирование остановлено.",
  "Secret files sent": "Секретные файлы отправлены",
  " was already the same.": " уже совпадал.",
  " is in place, readable only by you.": " на месте, доступен для чтения только вам.",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{targetFolder} на {destName} возвращён в состояние до копирования.",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{targetFolder} на {destName} возвращён в состояние до копирования и не связан с {sourceName}.",
  "Cancel copy": "Отменить копирование",
  "Apply and link": "Применить и связать",
  "Undo and keep edited files aside": "Отменить, отложив изменённые файлы",
  "Undo the copy": "Отменить копирование",
  "Undo…": "Отменить…",
  "Link…": "Связать…",
  "Link and consolidate": "Связать и объединить",
  "Clone to {destName}": "Клонировать на {destName}",
  "Prepare {title} on {destName}": "Подготовить {title} на {destName}",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "На {destName} будет свой checkout. Подготовка не запускает работу и не переносит этот тред. Координатор остаётся на {sourceName}.",
  to: "на",
  "Cloning on {destName}…": "Клонирование на {destName}…",
  "Checking that {destName} can read the repository…":
    "Проверка, может ли {destName} читать репозиторий…",
  "Clone with": "Клонировать через",
  "{radio}Clone over SSH": "{radio}Клонировать по SSH",
  "Clone from": "Клонировать из",
  "Folder on {destName}": "Папка на {destName}",
  "Use {suggestion}": "Использовать {suggestion}",
  "{checkbox}Copy ignored files": "{checkbox}Копировать игнорируемые файлы",
  "Looking for secret files on {sourceName}…": "Поиск секретных файлов на {sourceName}…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} Клонирование по-прежнему работает; не удастся скопировать только дополнительные файлы.",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "Есть API-кредиты? Добавьте API-ключ, и этот ход продолжится на них с потокенной оплатой с этого аккаунта.",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "Продолжить на API-кредитах: та же модель, потокенная оплата с этого API-аккаунта по API-тарифам, а не из подписки. Ничего не покупается, и тред остаётся там, пока вы не вернёте модель.",
  "Continuing…": "Продолжаем…",
  "Continue on API credits": "Продолжить на API-кредитах",
  "Add an API key": "Добавить API-ключ",
  "Add another API key": "Добавить ещё один API-ключ",
  "Search artifacts": "Поиск артефактов",
  "No artifacts match “{query}”.": "Нет артефактов, подходящих под «{query}».",
  "View source": "Показать исходник",
  "Edit citation comment": "Изменить комментарий к цитате",
  "Add comment to citation": "Добавить комментарий к цитате",
  "Comment on selected text": "Прокомментировать выделенный текст",
  "Add an optional comment...": "Добавьте необязательный комментарий...",
  "Comments can contain up to {value} characters.":
    "Комментарий может содержать до {value} символов.",
  "Shorten comment": "Сократить комментарий",
  "Selection is too long to cite": "Выделение слишком длинное для цитаты",
  "Cite selection in composer": "Процитировать выделение в поле ввода",
  "Shorten selection": "Сократить выделение",
  Cite: "Цитировать",
  "Background work": "Фоновая работа",
  "{length} changed file": "Изменённых файлов: {length}",
  "{length} changed files": "Изменённых файлов: {length}",
  "{failedCount} failed": "Не удалось: {failedCount}",
  "+{length} not from edit tools": "+{length} не через инструменты правки",
  "Collapse all folders": "Свернуть все папки",
  "Expand all folders": "Развернуть все папки",
  "Open diff": "Открыть дифф",
  "Open the full diff": "Открыть полный дифф",
  Plan: "План",
  Build: "Сборка",
  "Open provider settings": "Открыть настройки провайдера",
  "No provider available": "Нет доступного провайдера",
  "Write custom answer": "Написать свой ответ",
  "Dismiss this error": "Скрыть эту ошибку",
  "Expand composer": "Развернуть поле ввода",
  "Choose an option above": "Выберите вариант выше",
  "Type your own answer, or leave this blank to use the selected option":
    "Введите свой ответ или оставьте пустым, чтобы использовать выбранный вариант",
  "Message the project coordinator…": "Сообщение координатору проекта…",
  "Enable a provider in Settings": "Включите провайдера в настройках",
  "Ask anything...": "Спросите что угодно...",
  "Send with credits": "Отправить за кредиты",
  "Send to this thread on {machine}": "Отправить в этот тред на {machine}",
  "Start a thread on {machine}": "Запустить тред на {machine}",
  "Start one thread per model on {machine}": "Запустить по треду на модель на {machine}",
  "Finding pull request...": "Поиск pull request...",
  "Searching workspace files...": "Поиск файлов в рабочей папке...",
  "Draft attachment may not persist": "Вложение черновика может не сохраниться",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "Вложение черновика не удалось сохранить локально, оно может потеряться при переходе.",
  "Attach again": "Прикрепить снова",
  "Remove to send": "Удалите, чтобы отправить",
  "Resolve this approval request to continue":
    "Ответьте на этот запрос одобрения, чтобы продолжить",
  "Reply in chat, or pick an option above": "Ответьте в чате или выберите вариант выше",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "Добавьте отзыв, чтобы уточнить план, или оставьте пустым, чтобы его выполнить",
  "Choose a project above to start a thread": "Выберите проект выше, чтобы начать тред",
  "Enable a provider in Settings to send a message":
    "Включите провайдера в настройках, чтобы отправить сообщение",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "Спросите что угодно, @отметьте файлы/папки, $используйте навыки или / для команд",
  "Attach files": "Прикрепить файлы",
  "{openAI}Using ChatGPT plan": "{openAI}Используется план ChatGPT",
  "New thread in {activeProjectName}": "Новый тред в {activeProjectName}",
  "Thread title": "Название треда",
  "Chrome is not connected on {machine}": "Chrome не подключён на {machine}",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "Скопируйте код связки в Настройки › Chrome и вставьте его во всплывающее окно SpecWithCode Browser в профиле Chrome, которым должны пользоваться агенты, затем попросите агента повторить.",
  "Connect Chrome on {machine}": "Подключить Chrome на {machine}",
  "More composer controls": "Другие элементы управления вводом",
  Mode: "Режим",
  Chat: "Чат",
  Access: "Доступ",
  "Show fewer notices": "Показать меньше уведомлений",
  Notices: "Уведомления",
  "Show notice details": "Показать подробности уведомления",
  "Notice details": "Подробности уведомления",
  "Dismiss notice": "Скрыть уведомление",
  "Searching workspace skills...": "Поиск навыков в рабочей папке...",
  "No skills found. Try / to browse provider commands.":
    "Навыки не найдены. Нажмите /, чтобы просмотреть команды провайдера.",
  "No matching files or folders.": "Нет подходящих файлов или папок.",
  "No matching command.": "Нет подходящей команды.",
  " Skill": " Навык",
  "Approves this and future requests in this chat": "Одобряет этот и будущие запросы в этом чате",
  "Switch chat to Full access": "Переключить чат на полный доступ",
  "Preview unavailable": "Предпросмотр недоступен",
  "1 of {pendingCount}": "1 из {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "Процесс провайдера завершился — прервите или перезапустите запуск, чтобы ответить.",
  "File path": "Путь к файлу",
  "Supplied patch": "Переданный патч",
  "Previous file path": "Прежний путь к файлу",
  "Show the question and its options": "Показать вопрос и варианты",
  "Question:": "Вопрос:",
  "Can't steer now": "Сейчас нельзя направить",
  "Show the full description": "Показать полное описание",
  "Hide the full description": "Скрыть полное описание",
  "Hide the question and its options": "Скрыть вопрос и варианты",
  "+{waitingCount} more": "+{waitingCount} ещё",
  "Dismiss question without answering": "Закрыть вопрос без ответа",
  "Select one or more options.": "Выберите один или несколько вариантов.",
  Recommended: "Рекомендуется",
  "Or just {button}.": "Или просто {button}.",
  "reply in chat": "ответьте в чате",
  "or reply in chat": "или ответьте в чате",
  "Plan ready": "План готов",
  "Stop generation": "Остановить генерацию",
  Interrupt: "Прервать",
  "Previous question": "Предыдущий вопрос",
  Previous: "Назад",
  Refine: "Уточнить",
  Implement: "Выполнить",
  "Implementation actions": "Действия выполнения",
  "Implement in a new thread": "Выполнить в новом треде",
  "Waiting for {waitingFor}": "Ожидание: {waitingFor}",
  "No skills match.": "Нет подходящих навыков.",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "Встроены в агента, например навыки Codex в ~/.codex/skills/.system.",
  "Open Skills settings": "Открыть настройки навыков",
  Stash: "Отложить",
  "Close stash": "Закрыть отложенное",
  "Stashed prompts": "Отложенные промпты",
  "Nothing stashed yet.{value}": "Пока ничего не отложено.{value}",
  "saving {pendingImageCount} image…": "сохранение изображений: {pendingImageCount}…",
  "saving {pendingImageCount} images…": "сохранение изображений: {pendingImageCount}…",
  "{value} image dropped": "Потеряно изображений: {value}",
  "{value} images dropped": "Потеряно изображений: {value}",
  "Delete stashed prompt": "Удалить отложенный промпт",
  Tasks: "Задачи",
  now: "сейчас",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "Сожмите разговор или начните новый тред с более коротким промптом, чтобы продолжить.",
  "Start a new thread with a shorter prompt to continue.":
    "Начните новый тред с более коротким промптом, чтобы продолжить.",
  "Compact context": "Сжать контекст",
  "New thread": "Новый тред",
  "Context Window": "Контекстное окно",
  "Context window usage": "Использование контекстного окна",
  "Total processed": "Всего обработано",
  Cost: "Стоимость",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}Включённый в план лимит учитывается отдельно. Продолжение использует уже оплаченные кредиты для этого запроса; кредиты не покупаются и автопополнение не включается.",
  "{balance} credits reported available. ": "Доступно кредитов: {balance}. ",
  "Credit balance unavailable. ": "Баланс кредитов недоступен. ",
  "Continue using credits": "Продолжить за кредиты",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "Обновите провайдеров, чтобы проверить этот аккаунт, модель и баланс кредитов перед продолжением.",
  Decision: "Решение",
  "Decision{value}": "Решение{value}",
  " · {count} answered": " · отвечено: {count}",
  "Answered by an agent": "Ответил агент",
  "Answered in chat": "Отвечено в чате",
  "Sent to the agent": "Отправлено агенту",
  replied: "ответил",
  chose: "выбрал",
  "Choose a project": "Выберите проект",
  "or start without a project": "или начните без проекта",
  "What should we work on?": "Над чем поработаем?",
  "What should we build in {projectSelector}?": "Что будем делать в {projectSelector}?",
  "{projectSelector} to start": "{projectSelector}, чтобы начать",
  "Add a project to start": "Добавьте проект, чтобы начать",
  "Selected machine": "Выбранная машина",
  Fix: "Исправить",
  "Run this draft on": "Запустить этот черновик на",
  "Auto balance matching projects": "Автобаланс подходящих проектов",
  "Add to another machine…": "Добавить на другую машину…",
  Link: "Связать",
  "Leave this machine…": "Уйти с этой машины…",
  "Another project or no project": "Другой проект или без проекта",
  "Rename a machine": "Переименовать машину",
  "Add {title} to": "Добавить {title} на",
  "Choose a project on": "Выберите проект на",
  "Project on {name}": "Проект на {name}",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "На {name} нет сохранённого активного checkout {title}. Выберите другой проект или «Без проекта». Черновик останется здесь, пока вы не выберете.",
  "No project is available on this machine.": "На этой машине нет доступного проекта.",
  "Run on": "Запустить на",
  "Can't reach": "Нет связи",
  "Not saved": "Не сохранено",
  Auto: "Авто",
  "Preparing machine…": "Подготовка машины…",
  "Connect machines…": "Подключить машины…",
  "Copy full path": "Копировать полный путь",
  "{value} of {imageCount}": "{value} из {imageCount}",
  "Previous media": "Предыдущий файл",
  "Next media": "Следующий файл",
  "Copy image": "Копировать изображение",
  "Open in file viewer": "Открыть в просмотрщике файлов",
  "This image could not be loaded.": "Не удалось загрузить это изображение.",
  "Image unavailable. The file may have been moved or deleted.":
    "Изображение недоступно. Файл мог быть перемещён или удалён.",
  "Expanded {mediaLabel} preview": "Развёрнутый предпросмотр: {mediaLabel}",
  "Switch model": "Сменить модель",
  Now: "Сейчас",
  "Meant for": "Предназначено для",
  Return: "Возврат",
  "By hand": "Вручную",
  Order: "Порядок",
  "Fallback order": "Резервный порядок",
  "Harness: {name} {span}": "Оболочка: {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "Оболочка запускает инструменты и хранит нативный сеанс. Ответы даёт модель ниже; её поставщик может отличаться от оболочки.",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "Оплата идёт с настроенного аккаунта или эндпоинта модели. Название модели или запись в каталоге не доказывают доступ по подписке или бесплатный ход.",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "Модели и возможности берутся из этой среды выполнения. Локальные, подписочные и API-модели могут по-разному поддерживать инструменты, изображения и оплату.",
  "Made a visual": "Создал визуал",
  "Loading visual…": "Загрузка визуала…",
  Report: "Отчёт",
  "Earlier version. The newest is further down.": "Более ранняя версия. Самая новая ниже.",
  "Motion presentation": "Анимированная презентация",
  Play: "Воспроизвести",
  "Plays full size with sound. Press Escape to close.":
    "Открывается во весь размер со звуком. Нажмите Escape, чтобы закрыть.",
  "Open report": "Открыть отчёт",
  "Open in reader": "Открыть в режиме чтения",
  "Loading report…": "Загрузка отчёта…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "Предпросмотр. Откройте отчёт, чтобы пользоваться его ссылками, вкладками и файлами с доказательствами.",
  "Stop command": "Остановить команду",
  "Run command": "Выполнить команду",
  "Stop the command": "Остановить команду",
  "Confirm command": "Подтвердить команду",
  "Command output": "Вывод команды",
  Stop: "Стоп",
  Clear: "Очистить",
  "Jump to latest, new messages below": "К последним, ниже новые сообщения",
  "Jump to latest": "К последним",
  "Jump to latest{value}": "К последним{value}",
  New: "Новое",
  "No other machine can take this thread now.":
    "Сейчас ни одна другая машина не может принять этот тред.",
  "Link increment": "Связать инкремент",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "Выберите инкремент SpecWeave, за которым следит карточка плана этого треда. SpecWithCode читает его спецификацию и журнал и никогда в них не пишет.",
  "Search increments by number or title": "Искать инкременты по номеру или названию",
  Increments: "Инкременты",
  "Showing {length} of {total}.{value}": "Показано {length} из {total}.{value}",
  "Search to narrow the list.": "Введите запрос, чтобы сузить список.",
  "No increment matches.": "Нет подходящих инкрементов.",
  "No increments in this thread's checkout (.specweave/increments).":
    "В checkout этого треда нет инкрементов (.specweave/increments).",
  "Could not list the increments.": "Не удалось получить список инкрементов.",
  "Open with the default app": "Открыть приложением по умолчанию",
  "{name} could not be read here: {error}": "Не удалось прочитать {name} здесь: {error}",
  "Loading {name}…": "Загрузка {name}…",
  "1 file": "1 файл",
  "Unable to render diagram: {message}": "Не удалось отрисовать диаграмму: {message}",
  "Expand diagram": "Развернуть диаграмму",
  "Copy message": "Копировать сообщение",
  "Send a message to start the conversation.": "Отправьте сообщение, чтобы начать разговор.",
  "Load earlier turns": "Загрузить более ранние ходы",
  "Loading earlier turns…": "Загрузка более ранних ходов…",
  "User message": "Сообщение пользователя",
  "Download {name}": "Скачать {name}",
  "Message from coordinator": "Сообщение от координатора",
  "Message from another thread": "Сообщение из другого треда",
  "Message from another agent": "Сообщение от другого агента",
  Coordinator: "Координатор",
  You: "Вы",
  "Queued behind the active turn": "В очереди за активным ходом",
  "Originally queued, then promoted to steer the active turn":
    "Был в очереди, затем повышен до направления активного хода",
  "Steered the active turn": "Направил активный ход",
  "Edit from here": "Редактировать отсюда",
  "Load earlier steps": "Загрузить более ранние шаги",
  "Loading earlier steps…": "Загрузка более ранних шагов…",
  "Collapse · {label}": "Свернуть · {label}",
  "Partial output retained": "Сохранён частичный вывод",
  "Fork from this response": "Ответвить от этого ответа",
  Inherited: "Унаследовано",
  Synthetic: "Синтетическое",
  "From {sourceThreadId}": "Из {sourceThreadId}",
  Activity: "Активность",
  "Tool calls": "Вызовы инструментов",
  "Working for {workingTimer}": "Работает {workingTimer}",
  " offline, status may be stale": " офлайн, статус может быть устаревшим",
  "Waiting on": "Ожидает",
  "No activity {value}": "Нет активности {value}",
  "Quiet run actions": "Действия тихого запуска",
  "Compacting…": "Сжатие…",
  "No new events": "Нет новых событий",
  Thinking: "Думает",
  "Tool call failed": "Вызов инструмента не удался",
  "Thinking {liveDuration}": "Думает {liveDuration}",
  note: "заметка",
  notes: "заметок",
  "Annotated preview crop": "Обрезанный фрагмент предпросмотра с пометками",
  "Screenshot unavailable": "Снимок экрана недоступен",
  "Preview annotation": "Пометка на предпросмотре",
  "{value} more selected elements": "Ещё выбранных элементов: {value}",
  "This context is no longer available.": "Этот контекст больше недоступен.",
  "· earlier turn": "· более ранний ход",
  "+{moreCount} more": "+{moreCount} ещё",
  "Open chat": "Открыть чат",
  "Open subagent thread": "Открыть тред субагента",
  "Open subagent": "Открыть субагента",
  "Copy paths": "Копировать пути",
  "Copy script": "Копировать скрипт",
  "Checking where the file is…": "Проверка, где находится файл…",
  "Files with similar names in {folder}:": "Файлы с похожими именами в {folder}:",
  "New model": "Новая модель",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "Готово на {value}. Аккаунты и входы настраиваются для каждой машины отдельно.",
  "Retry install": "Повторить установку",
  "Provider setup": "Настройка провайдера",
  "Only the owner of {machine} can install providers there.":
    "Устанавливать провайдеров на {machine} может только её владелец.",
  "Ready now instead. Picking one switches this chat to that provider.":
    "Уже готовы. Выбор переключит этот чат на этого провайдера.",
  "No other provider is ready here.": "Здесь нет других готовых провайдеров.",
  "Search models or providers": "Поиск моделей или провайдеров",
  "Legacy models": "Устаревшие модели",
  "{count} models": "Моделей: {count}",
  Effort: "Усилие",
  Fast: "Быстро",
  "Open provider setup": "Открыть настройку провайдера",
  "No models found": "Модели не найдены",
  "Turned on {value}": "Включено {value}",
  "On your other machines": "На других ваших машинах",
  "· ready on {value}": "· готово на {value}",
  "Turn on here": "Включить здесь",
  "Add or manage providers": "Добавить провайдеров или управлять ими",
  "1 provider": "1 провайдер",
  "Hide older": "Скрыть старые",
  "Connection: {connection}": "Подключение: {connection}",
  "Reset, not read since": "Сброшено, не обновлялось с",
  "Shared by every model": "Общий для всех моделей",
  "Limits for one model family": "Лимиты для одного семейства моделей",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} Ваш выбор, {pickLabel}, начнёт действовать со следующего сообщения.",
  "This turn stays on {runningLabel}.": "Этот ход остаётся на {runningLabel}.",
  "Picks apply from your next message.": "Выбор применяется со следующего сообщения.",
  "New messages": "Новые сообщения",
  "No SSH route to {environmentLabel}": "Нет SSH-маршрута к {environmentLabel}",
  "No installed editors found": "Установленные редакторы не найдены",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "Открывается по SSH. Нужен ваш ключ на {environmentLabel}",
  "Open in {label}": "Открыть в {label}",
  "Open in…": "Открыть в…",
  "Open in editor": "Открыть в редакторе",
  "Open file in preferred editor": "Открыть файл в предпочитаемом редакторе",
  "Choose editor": "Выбрать редактор",
  "Toggle thread details panel": "Показать или скрыть панель сведений о треде",
  "Toggle thread details{value}": "Показать или скрыть сведения о треде{value}",
  "Toggle terminal drawer": "Показать или скрыть панель терминала",
  "Terminal drawer is unavailable": "Панель терминала недоступна",
  "Toggle right panel": "Показать или скрыть правую панель",
  "Plan actions": "Действия с планом",
  "Copied!": "Скопировано!",
  "Copy to clipboard": "Копировать в буфер обмена",
  "Download as markdown": "Скачать как markdown",
  "Save to workspace": "Сохранить в рабочую папку",
  "Collapse plan": "Свернуть план",
  "Expand plan": "Развернуть план",
  "Save plan to workspace": "Сохранить план в рабочую папку",
  "Enter a path relative to {code}.": "Укажите путь относительно {code}.",
  "the workspace": "рабочей папки",
  "Workspace path": "Путь в рабочей папке",
  "Runs on its own": "Работает самостоятельно",
  "Open parent thread": "Открыть родительский тред",
  "Queued by you": "Поставлено в очередь вами",
  "Queued by": "Поставил в очередь",
  "Dismiss queue error": "Скрыть ошибку очереди",
  Discard: "Отбросить",
  "Collapse queued messages": "Свернуть сообщения в очереди",
  "Expand queued messages": "Развернуть сообщения в очереди",
  "Reorder queued message (drag, or press the arrow keys)":
    "Изменить порядок сообщения в очереди (перетащите или используйте стрелки)",
  "Editing queued message:": "Редактирование сообщения в очереди:",
  "Saving queued message": "Сохранение сообщения в очереди",
  "Delivered by the server": "Доставлено сервером",
  "on {pickedModel}": "на {pickedModel}",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "Автоматическую доставку нельзя редактировать, направлять, удалять или перемещать.",
  "Delivers after this turn": "Будет доставлено после этого хода",
  "Steering…": "Направление…",
  "Remove queued message": "Удалить сообщение из очереди",
  "Remove from queue": "Убрать из очереди",
  "Cancel editing queued message": "Отменить редактирование сообщения в очереди",
  "Edit queued message": "Редактировать сообщение в очереди",
  "Steer now": "Направить сейчас",
  "Run now": "Запустить сейчас",
  "Report · {value} words": "Отчёт · слов: {value}",
  "Save to increment": "Сохранить в инкремент",
  "Save to reports": "Сохранить в отчёты",
  Increment: "Инкремент",
  Outline: "Оглавление",
  "Find in report": "Найти в отчёте",
  "Previous match": "Предыдущее совпадение",
  "Next match": "Следующее совпадение",
  "Close find": "Закрыть поиск",
  "Copy report": "Копировать отчёт",
  "More actions": "Другие действия",
  "Show in chat": "Показать в чате",
  "Copy saved path": "Копировать путь сохранения",
  "Save securely": "Сохранить безопасно",
  Decline: "Отклонить",
  "View accessibility data": "Показать данные специальных возможностей",
  "No accessibility data": "Нет данных специальных возможностей",
  "Accessibility data": "Данные специальных возможностей",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "Структурированные элементы специальных возможностей включены, но у них нет читаемых имён или значений.",
  "The app or capture backend did not provide verified accessibility data.":
    "Приложение или механизм захвата не предоставили проверенные данные специальных возможностей.",
  "Captured window": "Захваченное окно",
  Yes: "Да",
  empty: "пусто",
  none: "нет",
  "{value} more rows in the raw view": "Ещё строк в исходном виде: {value}",
  "{value} more entries in the raw view": "Ещё записей в исходном виде: {value}",
  "Captured terminal output": "Захваченный вывод терминала",
  "{value}. {name} can be opened once it is back.":
    "{value}. {name} можно будет открыть, когда она вернётся.",
  "The machine is offline": "Машина офлайн",
  "{value} of {count}": "{value} из {count}",
  "Previous artifact": "Предыдущий артефакт",
  "Next artifact": "Следующий артефакт",
  "Open in panel": "Открыть в панели",
  "Open this file from a thread to preview it.":
    "Откройте этот файл из треда, чтобы посмотреть его.",
  "Open in browser": "Открыть в браузере",
  "{name} could not be loaded from the host.": "Не удалось загрузить {name} с хоста.",
  Attachments: "Вложения",
  "Artifacts in this thread": "Артефакты в этом треде",
  "Artifacts {span}": "Артефакты {span}",
  "Manage routines": "Управлять рутинами",
  "Could not load routines: {error}": "Не удалось загрузить рутины: {error}",
  " · paused": " · приостановлена",
  Blocked: "Заблокировано",
  "Blocked:": "Заблокировано:",
  "Thread details": "Сведения о треде",
  "Chat folder": "Папка чата",
  "Version Control": "Контроль версий",
  "Merge conflicts with {baseBranch}": "Конфликты слияния с {baseBranch}",
  file: "файл",
  files: "файлов",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "Наблюдение: агент проснётся, когда завершатся проверки, кто-то оставит комментарий или в ветке появится конфликт. Нажмите, чтобы остановить.",
  "Merge pull request?": "Слить pull request?",
  "This merges #{number} using {selectedMergeMethod}.":
    "Будет слит #{number} методом {selectedMergeMethod}.",
  Merge: "Слить",
  "ChatGPT usage limit reached": "Достигнут лимит использования ChatGPT",
  "Review your usage settings in ChatGPT to continue.":
    "Проверьте настройки использования в ChatGPT, чтобы продолжить.",
  "Dismiss error": "Скрыть ошибку",
  "Turn timing": "Время ходов",
  "Current turn elapsed": "Прошло в текущем ходе",
  "Last turn elapsed": "Длительность последнего хода",
  "Not started": "Не начат",
  "Recorded turn elapsed": "Записанная длительность хода",
  "Turns with timing": "Ходы с замером времени",
  "{timedCount} of {recordedCount} recorded": "Записано {timedCount} из {recordedCount}",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "Время от начала до конца включает ожидание инструментов, провайдера и ответов. Это не измеренная активная работа. Паузы между ходами и фоновое наблюдение вне хода не учитываются; пересекающиеся интервалы считаются один раз.",
  "Only the available history is included. This is not a lifetime total.":
    "Учитывается только доступная история. Это не итог за всё время.",
  "Subagent of": "Субагент треда",
  "Show fewer pull requests": "Показать меньше pull request",
  Fewer: "Меньше",
  unverified: "не проверено",
  "this thread": "этот тред",
  "Agent checklist progress": "Прогресс чек-листа агента",
  "Plan progress": "Прогресс плана",
  "Now:": "Сейчас:",
  "No increment": "Нет инкремента",
  "Next: {next}": "Далее: {next}",
  "{verified} of {total} acceptance criteria verified":
    "Проверено {verified} из {total} критериев приёмки",
  "· verify {span}": "· проверить {span}",
  passed: "пройдено",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "Собственный чек-лист агента от его провайдера. Это не инкремент SpecWeave.",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "Этот тред изменил код без инкремента SpecWeave. Инкременты рекомендуются, но не обязательны: свяжите тот, над которым он работает, или отметьте, что он не нужен.",
  Steps: "Шаги",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "Пока нет ни инкремента SpecWeave, ни чек-листа агента. Свяжите инкремент, над которым работает этот тред, или шаги появятся, когда агент напишет свой чек-лист.",
  "The increment's tasks or ledger could not be read.":
    "Не удалось прочитать задачи или журнал инкремента.",
  "No steps yet.": "Шагов пока нет.",
  "Acceptance criteria{span}": "Критерии приёмки{span}",
  "Open spec": "Открыть спецификацию",
  "Open spec in editor": "Открыть спецификацию в редакторе",
  editor: "редактор",
  "Open increment": "Открыть инкремент",
  "Change increment": "Сменить инкремент",
  Unlink: "Отвязать",
  "No increment needed": "Инкремент не нужен",
  "{length} accepted skip{value2}": "Принятых пропусков: {length}{value2}",
  "{length} accepted skips{value2}": "Принятых пропусков: {length}{value2}",
  "; other requirements remain open": "; остальные требования ещё открыты",
  "Accepted by {acceptedBy} · {time}": "Принял {acceptedBy} · {time}",
  "Authorization: {authorization}": "Основание: {authorization}",
  "Recorded by {by} · {at}": "Записал {by} · {at}",
  "Acceptance criteria": "Критерии приёмки",
  "No story": "Без истории",
  "Related threads": "Связанные треды",
  "Show {value} more": "Показать ещё {value}",
  Lineage: "Происхождение",
  "More thread actions": "Другие действия с тредом",
  "Disconnect agent session": "Отключить сеанс агента",
  "Merge back to source conversation": "Слить обратно в исходный разговор",
  "Complete a run in this fork before merging it back":
    "Завершите запуск в этом ответвлении, прежде чем сливать его обратно",
  "Merge this conversation back into its source": "Слить этот разговор обратно в исходный",
  "Stop {childNoun}": "Остановить: {childNoun}",
  "Agent replies in this project": "Ответы агентов в этом проекте",
  "This connection cannot change project settings.":
    "Это подключение не может менять настройки проекта.",
  "Conversation shows": "В разговоре показывать",
  "Applies to": "Применяется к",
  "This thread": "Этот тред",
  "Every thread": "Все треды",
  "Other threads show {value}.": "Остальные треды показывают: {value}.",
  "Next level": "Следующий уровень",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    "В тексте промпта есть «ultrathink». Удалите его, чтобы изменить этот параметр.",
  "Not set: follows the Claude workflow mode": "Не задано: следует режиму работы Claude",
  "Ultrafast mode on": "Режим Ultrafast включён",
  "Fast mode on": "Быстрый режим включён",
  "Turning into project...": "Превращение в проект...",
  "Now a project": "Теперь это проект",
  "Turn into project": "Превратить в проект",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "Этот чат продолжился. Включённый лимит исходного провайдера может быть всё ещё исчерпан.",
  "Usage limit resolved — chat continued.": "Лимит использования снят — чат продолжился.",
  "Execution environment: {environmentId}": "Среда выполнения: {environmentId}",
  "Open routing thread": "Открыть тред маршрутизации",
  "Open sending thread": "Открыть тред-отправитель",
  "via another thread": "через другой тред",
  "from coordinator": "от координатора",
  "from another agent": "от другого агента",
  "Sent by routine": "Отправлено рутиной",
  "Message received from coordinator · View coordinator":
    "Сообщение от координатора · Открыть координатора",
  "Sent by another agent": "Отправлено другим агентом",
  "Copy details": "Копировать подробности",
  "Tool output image": "Изображение из вывода инструмента",
  Output: "Вывод",
  "Loading output…": "Загрузка вывода…",
  "Couldn't load output: {error}": "Не удалось загрузить вывод: {error}",
  "No output.": "Вывода нет.",
  Input: "Ввод",
  "exit {exitCode}": "код выхода {exitCode}",
  "Copying…": "Копирование…",
  "Couldn't copy": "Не удалось скопировать",
  "Copy full": "Копировать полностью",
  patch: "патч",
  "Too large to show here": "Слишком большой, чтобы показать здесь",
  Patch: "Патч",
  "Couldn't load: {error}": "Не удалось загрузить: {error}",
  "The provider's old and new text could not be compared.":
    "Не удалось сравнить старый и новый текст провайдера.",
  "No inline patch for this edit.": "Для этой правки нет встроенного патча.",
  "Show all {length} files": "Показать все файлы ({length})",
  "Loading patch…": "Загрузка патча…",
  "Couldn't load the patch: {error}": "Не удалось загрузить патч: {error}",
  "Search result": "Результат поиска",
  "{value} · {length} files": "{value} · файлов: {length}",
  "Roll back": "Откатить",
  "Open fork": "Открыть ответвление",
  "Transfer {value} · {status}": "Перенос {value} · {status}",
  "Interrupt requested": "Запрошено прерывание",
  "Run interrupted": "Запуск прерван",
  "Switched model": "Модель сменена",
  "{model} limit": "Лимит {model}",
  "{model} limit until {date}": "Лимит {model} до {date}",
  "Forked from conversation": "Ответвлено от разговора",
  "Conversation fork": "Ответвление разговора",
  "Open source conversation": "Открыть исходный разговор",
  "Created thread": "Создан тред",
  "Created thread{value}": "Создан тред{value}",
  "Open with default app": "Открыть приложением по умолчанию",
  "Copy name": "Копировать имя",
  "Image controls": "Управление изображением",
  "Zoom out": "Уменьшить",
  "Zoom in": "Увеличить",
  "Fit to view": "Вписать",
  Reveal: "Показать",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "{name} не найден. Ссылка называет его, но не говорит, где он находится, и его нет ни в одном из этих мест:",
  "Ask the worker for its full path, or look in its worktree.":
    "Спросите у воркера полный путь или поищите в его worktree.",
  "This is a folder. Open it in the panel to browse it.":
    "Это папка. Откройте её в панели, чтобы просмотреть.",
  "This is a folder, so there is nothing to read here.": "Это папка, здесь нечего читать.",
  "Use the project folder": "Использовать папку проекта",
  "Use worktree": "Использовать worktree",
  "Current checkout": "Текущий checkout",
  Branch: "Ветка",
  Base: "База",
  Path: "Путь",
  "Worktree setup": "Настройка worktree",
  Details: "Подробности",
  "Open terminal": "Открыть терминал",
  "Work locally": "Работать локально",
  "{value}% zoom": "Масштаб {value}%",
  "Load earlier": "Загрузить ранее",
  Raw: "Исходный вид",
  Wrap: "Перенос",
  Collapse: "Свернуть",
  Expand: "Развернуть",
  "Couldn't copy. Select the text and copy it manually.":
    "Не удалось скопировать. Выделите текст и скопируйте вручную.",
  "No projects yet. Create one or open a folder.":
    "Проектов пока нет. Создайте проект или откройте папку.",
  "Run this command on {where}?": "Выполнить эту команду на {where}?",
  "Run this command?": "Выполнить эту команду?",
  On: "Вкл.",
  "Saving...": "Сохранение...",
  "Sending...": "Отправка...",
  "Restoring...": "Восстановление...",
  "Continuing...": "Продолжаем...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " Нажмите {shortcut}, когда в поле ввода есть промпт, чтобы отложить его.",
  "{host} in {cwd}": "{host}, {cwd}",
  "Toggle main sidebar": "Показать или скрыть главную боковую панель",
  "Toggle main sidebar ({shortcut})": "Показать или скрыть главную боковую панель ({shortcut})",
  "Projects and chats": "Проекты и чаты",
  "Agents on this machine cannot see or control its desktop.":
    "Агенты на этой машине не могут видеть её рабочий стол и управлять им.",
  "Project configuration includes user declarations and project overrides.":
    "Конфигурация проекта включает пользовательские объявления и переопределения проекта.",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "Пользовательские конфигурации, плагины и записи Claude Code только для папок на этой машине.",
  "Only the registered project root is inspected. ":
    "Проверяется только зарегистрированный корень проекта. ",
  "Select a project to inspect its project files and overrides. ":
    "Выберите проект, чтобы проверить его файлы и переопределения. ",
  "{label}: version {version}. Show details": "{label}: версия {version}. Показать подробности",
  "{label}: not installed. Show details": "{label}: не установлено. Показать подробности",
  "{label}: version unknown. Show details": "{label}: версия неизвестна. Показать подробности",
  "Version unknown": "Версия неизвестна",
  "Versions unavailable": "Версии недоступны",
  Versions: "Версии",
  "Device tools": "Инструменты устройств",
  Required: "Требуется",
  Installed: "Установлено",
  "Versions have not been checked.": "Версии ещё не проверялись.",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "Управляет: {owner}. Инструменты обновляются на этом хосте автоматически, когда нужно.",
  "Tools update automatically on this host when needed.":
    "Инструменты обновляются на этом хосте автоматически, когда нужно.",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "Дополнительные правила для этого проекта. Глобальные инструкции всегда идут перед этими дополнениями.",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "Ваши собственные правила, отправляемые с каждым запросом координатора и исполнителей, у любого провайдера, в каждом проекте в каждом выбранном окружении. По умолчанию пусто.",
  "Effective instructions for {label}": "Действующие инструкции: {label}",
  "Ask Google for {service}": "Запросить у Google: {service}",
  "Edit shortcut for {command}: {shortcut}": "Изменить сочетание для {command}: {shortcut}",
  "Edit when clause for {command}": "Изменить условие для {command}",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "Сопряжённые машины, на которые может перейти тред, упёршийся в лимит, лучшие первыми. Тред продолжится там с последнего чекпоинта. Машина подходит, только если её аккаунт отличается от исчерпанного, использование ниже порога переключения, она в сети, вошла в провайдера и её разрешение на работу охватывает этот проект.",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "Какой список тред с лимитом пробует первым: другие машины или резервный порядок этой машины. Если ничего не подходит, тред ждёт, а баннер лимита называет причину для каждой машины.",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "Считать машину, чей провайдер не сообщает об использовании, свободной. По умолчанию выключено: машина, которая может быть на том же аккаунте или близко к лимиту, пропускается.",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}. Выберите другой проект для сохранения или выключите канал. ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "Личный ассистент лучше всего подходит для повседневных дел; проект с кодом удобен, чтобы проверять сборки с телефона.",
  "A code project works for checking on builds from your phone.":
    "Проект с кодом удобен, чтобы проверять сборки с телефона.",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "Ваши модели для обычных, чётко поставленных задач в этом проекте, лучшие первыми. Новая задача начинается на первой доступной. Без резервного порядка тред, исчерпавший лимит, идёт дальше по этому списку, каждая модель у любого провайдера, который её предоставляет, затем по самым сложным задачам.",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "Ваши модели для обычных, чётко поставленных задач, лучшие первыми. Новая задача начинается на первой доступной. Без резервного порядка тред, исчерпавший лимит, идёт дальше по этому списку, каждая модель у любого провайдера, который её предоставляет, затем по самым сложным задачам. Проекты могут это переопределить.",
  "Add model to everyday work": "Добавить модель для повседневной работы",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "Ваши лучшие модели для архитектуры, дизайна, глубокой отладки и открытых задач в этом проекте, лучшие первыми. Сложные задачи и координатор начинают на первой доступной. Без резервного порядка тред, исчерпавший лимит, идёт дальше по этому списку, затем по повседневной работе.",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "Ваши лучшие модели для архитектуры, дизайна, глубокой отладки и открытых задач, лучшие первыми. Сложные задачи и координатор начинают на первой доступной. Без резервного порядка тред, исчерпавший лимит, идёт дальше по этому списку, затем по повседневной работе. Проекты могут это переопределить.",
  "Add model to hardest work": "Добавить модель для самых сложных задач",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Правила, извлечённые из ваших отзывов в этом проекте или записанные координатором. Подходящие правила «предпочитать» пробуются первыми; правила «избегать» пропускаются.",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Правила, извлечённые из ваших отзывов или записанные координатором. Подходящие правила «предпочитать» пробуются первыми; правила «избегать» пропускаются.",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "Оповещения от подключённых машин на этом устройстве, пока окно SpecWithCode открыто или свёрнуто. Мобильное приложение не нужно.",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "Оповещения от подключённых машин на этом устройстве, пока открыта эта страница браузера. Если закрыть её, доставка прекратится.",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "Это окно не может создавать коды сопряжения. Закройте и снова откройте SpecWithCode, чтобы он вошёл с полным доступом к этому компьютеру.",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "Выбранное окружение: локальная трассировка включена; внешний экспорт диагностики настроен.",
  "Selected environment: local tracing on; external diagnostic export off.":
    "Выбранное окружение: локальная трассировка включена; внешний экспорт диагностики выключен.",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "Выбранное окружение: локальная трассировка выключена; внешний экспорт диагностики настроен.",
  "Selected environment: local tracing off; external diagnostic export off.":
    "Выбранное окружение: локальная трассировка выключена; внешний экспорт диагностики выключен.",
  "Thread and worker model": "Модель тредов и воркеров",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "Новые треды в этом проекте и все воркеры, запущенные здесь без указанной модели. Полосы моделей и Auto работают, только когда это не задано; воркер, ушедший с этой модели из-за лимита, помечается в своём треде.",
  "Default model for new threads. Projects can override it.":
    "Модель по умолчанию для новых тредов. Проекты могут её переопределить.",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "Разрешения для всех существующих и будущих чатов в этом проекте. Активные ходы провайдера завершаются перед перезапуском. Разрешения приложений остаются отдельными.",
  "Default permissions for new threads. Projects can override them.":
    "Разрешения по умолчанию для новых тредов. Проекты могут их переопределить.",
  "How new worktrees in this project populate git submodules.":
    "Как новые worktree в этом проекте заполняют подмодули git.",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "Как новые worktree заполняют подмодули git. Проекты и их specweave-studio.json могут это переопределить.",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "Загружает upstream-ссылки этого проекта при запуске SpecWithCode. Используйте Pull, чтобы обновить рабочую копию.",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "Загружает upstream-ссылки при запуске SpecWithCode. Используйте Pull, чтобы обновить рабочие копии. Проекты могут это переопределить.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "Когда тред в своём worktree завершается и в очереди ничего нет, его ветка нацеливается на ветку по умолчанию этого репозитория. Слияние ждёт обязательных проверок и защиты ветки; ничего не пушится принудительно.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "Когда тред в своём worktree завершается и в очереди ничего нет, его ветка нацеливается на ветку по умолчанию репозитория. Слияние ждёт обязательных проверок и защиты ветки; ничего не пушится принудительно. Новые проекты начинают с «Открыть PR» и автослияния.",
  "Pull requests in this project start with this method.":
    "Pull request в этом проекте начинаются с этого метода.",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "Pull request начинаются с этого метода. «Последний выбранный» повторяет то, что вы выбрали последним на этом устройстве.",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "Разрешить агентам в этом проекте пользоваться общим браузером. Применяется при следующем запуске сессии агента.",
  "Allow agents to use the shared browser. Projects can override it.":
    "Разрешить агентам пользоваться общим браузером. Проекты могут это переопределить.",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "Позволить агентам на этой машине, в каждом проекте и с любым провайдером, видеть её рабочий стол и управлять им через приложение SpecWithCode, для системных настроек и других нативных приложений. Пока доступно только в macOS; Windows и Linux ещё не поддерживаются. macOS нужны разрешения «Запись экрана» и «Универсальный доступ» для SpecWithCode; разрешите их ниже. Применяется при следующем запуске сессии агента.",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "Профиль браузера SpecWithCode, в котором агенты этого проекта открывают страницы, с его сохранёнными входами. Изолированные вкладки не хранят входы.",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "Профиль браузера SpecWithCode, в котором агенты открывают страницы, с его сохранёнными входами. Проекты могут выбрать свой.",
  "Change accent color for {name}": "Изменить акцентный цвет для {name}",
  "Add accent color for {name}": "Добавить акцентный цвет для {name}",
  "{summary} · {count} project override": "{summary} · переопределений в проектах: {count}",
  "{summary} · {count} project overrides": "{summary} · переопределений в проектах: {count}",
  "{summary}. Show where this value comes from": "{summary}. Показать, откуда берётся это значение",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "Выберите, сколько работы агентов показывают треды и координаторы проектов; агенты пишут одно и то же в любом случае. {detail}.",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "Ставьте уточнения в очередь, пока агент работает, или направляйте текущий запуск. Нажмите {modifier} + Enter для однострочных промптов или {modifier} + Shift + Enter для многострочных, чтобы сделать наоборот для одного сообщения.",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "Ставьте уточнения в очередь, пока агент работает, или направляйте текущий запуск. Нажмите {shortcut} + Enter, чтобы сделать наоборот для одного сообщения.",
  'Leave empty to use "~/" when the Add Project browser opens.':
    "Оставьте пустым, чтобы использовать «~/» при открытии обзора для добавления проекта.",
  "Inspect processes, resource use, and logs on this environment.":
    "Просмотр процессов, использования ресурсов и логов в этом окружении.",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "Просмотр процессов, использования ресурсов и логов по одному окружению за раз.",
  "Support for {label} is coming soon.": "Поддержка {label} скоро появится.",
  "Not available on this server: {hint}": "Недоступно на этом сервере: {hint}",
  as: "как",
  "Available. {hint}": "Доступно. {hint}",
  "Every {label} host is turned off.": "Все хосты {label} выключены.",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} не аутентифицирован на этом сервере. Войдите или настройте учётные данные с помощью инструмента {tool} на хосте сервера, чтобы включить функции запросов на изменения.",
  "Could not verify {label}. {detail}": "Не удалось проверить {label}. {detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "Откройте там «Настройки > Машины > SpecWithCode Connect» или выполните эту команду. Подойдёт любой аккаунт Connect. Этой машине не нужно входить.",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "Там выберите «Присоединитесь к одному из своих компьютеров» в «Настройки > Машины» и введите ID этой машины:",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "Выбирает модель для делегированных исполнителей этого проекта по потребностям задачи: рутинная работа вроде перевода, расшифровок или первого черновика анимации может идти на более дешёвой модели, а финальный код, ревью и дизайн остаются на сильной. Модель, указанная для треда, всегда побеждает. Решается правилами, без вызова модели.",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "Выбирает модель для делегированных исполнителей по потребностям задачи: рутинная работа вроде перевода, расшифровок или первого черновика анимации может идти на более дешёвой модели, а финальный код, ревью и дизайн остаются на сильной. Модель, указанная для треда, всегда побеждает. Решается правилами, без вызова модели. Проекты могут это переопределить.",
  "the environment": "окружение",
  "Mixed across selected environments": "Различается в выбранных окружениях",
  "Overridden for this project": "Переопределено для этого проекта",
  "Inherited from the repository's specweave-studio.json":
    "Унаследовано из specweave-studio.json репозитория",
  "Inherited from {source}": "Унаследовано: {source}",
  "Set on the environment": "Задано в окружении",
  "Built-in default": "Встроенное значение по умолчанию",
  "Hosts & capacity": "Хосты и ёмкость",
  "Manage connections": "Управлять подключениями",
  "Independent capacity unknown": "Независимая ёмкость неизвестна",
  "{count} verified quota pool": "Проверенных пулов квот: {count}",
  "{count} verified quota pools": "Проверенных пулов квот: {count}",
  "{eligible} eligible · {unknownPools} unverified":
    "{eligible} подходящих · {unknownPools} не проверено",
  "Hosts and prepared slots do not create additional subscriptions.":
    "Хосты и подготовленные слоты не создают дополнительных подписок.",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "Подходящие профили привязаны к проверенному пулу квот. Хосты и подготовленные слоты не создают дополнительных подписок.",
  "Connect a host.": "Подключите хост.",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "Добавьте приватное подключение по сопряжению, чтобы видеть его нативные сессии и наблюдаемую ёмкость.",
  "Open Connections": "Открыть подключения",
  "This action could not be completed. Check the connection or its permissions.":
    "Не удалось выполнить действие. Проверьте подключение или его разрешения.",
  "Reconnect this host to observe current capacity.":
    "Переподключите этот хост, чтобы видеть текущую ёмкость.",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "Чтение ёмкости не удалось или было запрещено. Доступная ёмкость не предполагается.",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "Локальная служба Switch недоступна. Запустите Switch на этой машине, затем выберите «Обновить наблюдения».",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "Время ожидания локальной службы Switch истекло. Выберите «Обновить наблюдения», чтобы повторить попытку. Если время ожидания истекает снова, перезапустите Switch на этой машине.",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "Не удалось проверить ответ локальной службы Switch. Обновите Switch на этой машине, затем выберите «Обновить наблюдения».",
  "No providers signed in yet.": "Вход пока не выполнен ни у одного провайдера.",
  "Set up providers": "Настроить провайдеров",
  "Capacity is unavailable with this connection’s session read permission.":
    "Ёмкость недоступна с разрешением этого подключения на чтение сессий.",
  "Client not supported": "Клиент не поддерживается",
  "Reading host-local observations…": "Чтение локальных наблюдений хоста…",
  "No native profiles were reported.": "Нативные профили не обнаружены.",
  "Show {value} more prepared profiles": "Показать ещё подготовленные профили: {value}",
  "Show primary profiles": "Показать основные профили",
  "Capacity policy": "Политика ёмкости",
  "No eligible native instance for this policy.":
    "Нет подходящего нативного экземпляра для этой политики.",
  "How selection works": "Как работает выбор",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} Применяется к новым сессиям. Существующие сессии сохраняют свой аккаунт и провайдера, чтобы не терять привязку кэша.",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "Использовать подходящую квоту, которая сбрасывается раньше всех; при равном сбросе предпочитается та, где осталось меньше.",
  "Use the eligible quota with the least left first.":
    "Сначала использовать подходящую квоту, где осталось меньше всего.",
  "Use the eligible quota with the most left first.":
    "Сначала использовать подходящую квоту, где осталось больше всего.",
  "A pinned account waits if it is unavailable.": "Закреплённый аккаунт ждёт, если он недоступен.",
  "Selection is automatic.": "Выбор происходит автоматически.",
  "Draft using capacity policy": "Черновик по политике ёмкости",
  "Return to Automatic": "Вернуться к автоматическому",
  "Refresh observations": "Обновить наблюдения",
  "Provider spend control blocks new work": "Контроль расходов провайдера блокирует новую работу",
  "Not observed": "Не наблюдается",
  " · pool verified": " · пул проверен",
  " · pool unverified": " · пул не проверен",
  "Spend limit reached": "Лимит расходов достигнут",
  "Provider allows new work": "Провайдер разрешает новую работу",
  "Included usage unavailable": "Включённое использование недоступно",
  "Provider allowance unknown": "Лимит провайдера неизвестен",
  " · provider reported a limit": " · провайдер сообщил о лимите",
  "Banked resets unknown": "Накопленные сбросы неизвестны",
  "No supported quota observation": "Нет поддерживаемых наблюдений квоты",
  "Pool identity unknown": "Идентичность пула неизвестна",
  "Open native draft": "Открыть нативный черновик",
  Preferred: "Предпочтительно",
  Prefer: "Предпочесть",
  Unknown: "Неизвестно",
  "Resets {value}": "Сброс {value}",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "Этот выбор ёмкости больше недоступен. Обновите наблюдения или проверьте подключение хоста и разрешения, затем выберите снова.",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "Не удалось открыть черновик. Переподключите хост или проверьте проект, затем попробуйте снова.",
  "Private workspace": "Приватное рабочее пространство",
  Connections: "Подключения",
  "New session": "Новая сессия",
  "The project’s native provider and permission settings apply.":
    "Применяются нативные настройки провайдера и разрешений проекта.",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "С рабочим разрешением этого подключения нет доступных подключённых проектов. {link} или {link2}.",
  "Choose a registered project…": "Выберите зарегистрированный проект…",
  "Opening…": "Открытие…",
  "A clear desk.": "На столе чисто.",
  "Add your first project.": "Добавьте свой первый проект.",
  "Untitled session": "Сессия без названия",
  "Project unavailable": "Проект недоступен",
  "What you can do": "Что можно сделать",
  "{done} of {total} done": "Готово: {done} из {total}",
  "Dismiss What you can do": "Скрыть «Что можно сделать»",
  "Toggle Sidebar": "Показать или скрыть боковую панель",
  "Resize Sidebar": "Изменить размер боковой панели",
  "Drag to resize sidebar": "Перетащите, чтобы изменить размер боковой панели",
  "Each paragraph or code block appears as soon as it is complete.":
    "Каждый абзац или блок кода появляется, как только готов.",
  "Text appears once the agent finishes its turn.":
    "Текст появляется, когда агент завершит свой ход.",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "Предлагать следующий промпт после каждого ответа: собственный от Claude или написанный моделью генерации текста для других провайдеров. Нажмите Tab, чтобы использовать.",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Предлагать следующий промпт, только когда Claude присылает его вместе с ответом. Нажмите Tab, чтобы использовать.",
  "Never suggest a next prompt.": "Никогда не предлагать следующий промпт.",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "Приостанавливает опросы для неактивных клиентов, заблокированных хостов или в режиме энергосбережения.",
  "Allows scoped background probes while any subscribed client remains connected.":
    "Разрешает ограниченные фоновые опросы, пока подключён хотя бы один подписанный клиент.",
  "Also pauses background probes when the host or client is on battery.":
    "Также приостанавливает фоновые опросы, когда хост или клиент работают от батареи.",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "Скрывать размышления, запуски инструментов и промежуточные сообщения; одна строка на ход, раскрывается по клику",
  "Fold finished turns and tool groups": "Сворачивать завершённые ходы и группы инструментов",
  "Open every turn, tool call and thought":
    "Раскрывать каждый ход, вызов инструмента и размышление",
  "In each project, matches recent change descriptions and change request titles.":
    "В каждом проекте следует недавним описаниям изменений и заголовкам запросов на изменения.",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Использовать префиксы Conventional Commits и писать текст запросов на изменения кратко.",
  "Use your instructions for change descriptions and change requests in every project.":
    "Использовать ваши инструкции для описаний изменений и запросов на изменения во всех проектах.",
  "Network settings are managed where this server runs.":
    "Сетевые настройки управляются там, где работает этот сервер.",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "Привязан к этой машине. Приватные HTTPS- и SSH-туннели по-прежнему могут дать удалённый доступ.",
  "Remote connections are enabled. Pairing is required for access.":
    "Удалённые подключения включены. Для доступа требуется сопряжение.",
  "Check the server launch settings for its listener address.":
    "Проверьте параметры запуска сервера, чтобы узнать адрес, на котором он слушает.",
  "Automatic capture isn't available here. Choose a window instead.":
    "Автоматический захват здесь недоступен. Выберите окно вместо этого.",
  "Capture a window and attach it to your current draft.":
    "Захватите окно и прикрепите его к текущему черновику.",
  "This desktop only provides a screenshot.": "Этот рабочий стол даёт только скриншот.",
  "Update the desktop app to use snapshots.":
    "Обновите настольное приложение, чтобы пользоваться снимками.",
  "Unknown — this environment does not report its usage collection settings.":
    "Неизвестно — это окружение не сообщает свои настройки сбора использования.",
  "On — usage events are enabled for a configured destination.":
    "Включено — события использования отправляются в настроенное назначение.",
  "Unknown — collection configuration is incomplete.": "Неизвестно — настройка сбора неполная.",
  "Off — a destination is configured, but collection is disabled.":
    "Выключено — назначение настроено, но сбор отключён.",
  "Off — no analytics destination is configured.":
    "Выключено — назначение для аналитики не настроено.",
  "Account not reported": "Аккаунт не указан",
  "Apps allowed on this machine": "Приложения, разрешённые на этой машине",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "На этой машине пока нет разрешённых приложений. Когда агент попросит доступ к приложению, выберите «Всегда на этой машине», чтобы он больше не спрашивал.",
  "Devices allowed on this machine": "Устройства, разрешённые на этой машине",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "На этой машине пока нет разрешённых устройств. Когда агент попросит доступ к устройству, выберите «Всегда на этой машине», чтобы он больше не спрашивал.",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "Разрешить этому окружению открывать симуляторы и эмуляторы, работают ли они здесь или на удалённом хосте устройств.",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "Разрешить новым сессиям агентов в этом окружении запускать локальные и удалённые устройства и управлять ими, с автоматической настройкой нужных инструментов.",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "У каждого ИИ-инструмента свой список MCP, поэтому сервер, включённый в Claude Code, недоступен в Codex, пока его не добавят и туда.",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "Claude Code загружает их, только когда работает в этой папке. Другие папки, проекты и провайдеры их не получают. Они хранятся в вашем ~/.claude.json.",
  "Codex user config.toml": "Пользовательский config.toml Codex",
  "Project .codex/config.toml": "Файл проекта .codex/config.toml",
  "Codex plugins": "Плагины Codex",
  "Claude user .claude.json": "Пользовательский .claude.json Claude",
  "This folder's entry in ~/.claude.json": "Запись этой папки в ~/.claude.json",
  "Folder-only entries in ~/.claude.json": "Записи только для папок в ~/.claude.json",
  "Project .mcp.json": "Файл проекта .mcp.json",
  "Claude Code plugins": "Плагины Claude Code",
  "Claude user settings.json": "Пользовательский settings.json Claude",
  "Native configuration": "Нативная конфигурация",
  "This agent is unavailable on this machine.": "Этот агент недоступен на этой машине.",
  "Connect an agent": "Подключить агента",
  "Sign in to Claude, Codex or another provider.":
    "Войдите в Claude, Codex или другого провайдера.",
  "Open Providers": "Открыть провайдеров",
  "Point SpecWithCode at a folder or repository.": "Укажите SpecWithCode папку или репозиторий.",
  "Start a session": "Начать сессию",
  "Describe a task and an agent works on it.": "Опишите задачу, и агент возьмётся за неё.",
  "Set up a routine": "Настроить рутину",
  "Run a task on a schedule, without asking each time.":
    "Запускайте задачу по расписанию, не спрашивая каждый раз.",
  "Open Routines": "Открыть рутины",
  "Add another machine": "Добавить ещё одну машину",
  "See it from here, then let agents work on it.":
    "Видите её отсюда, а затем пусть агенты работают на ней.",
  "Open Machines": "Открыть машины",
  "Agent device": "Агентское устройство",
  Gmail: "Gmail",
  Calendar: "Календарь",
  Drive: "Drive",
  "Gmail drafts": "Черновики Gmail",
  "Keybinding for {command}": "Сочетание клавиш для {command}",
  "Actions for {command}": "Действия для {command}",
  "No models reported yet. Refresh provider status after completing setup.":
    "Модели пока не сообщены. Обновите статус провайдера после завершения настройки.",
  "Pinned: {account} · ": "Закреплено: {account} · ",
  "Recommended: {label} · next reset {time}": "Рекомендуется: {label} · следующий сброс {time}",
  "Recommended: {label} · next reset unknown":
    "Рекомендуется: {label} · следующий сброс неизвестен",
  "{count} banked reset": "Накоплено сбросов: {count}",
  "{count} banked resets": "Накоплено сбросов: {count}",
  " · next expires {time}": " · следующее истечение {time}",
  "Manual observation · {time}": "Ручное наблюдение · {time}",
  "Native observation · {time}": "Нативное наблюдение · {time}",
  " · stale": " · устарело",
  "Pool identity verified · {time}": "Идентичность пула проверена · {time}",
  "{left}% left": "Осталось {left}%",
  "limit reached": "лимит достигнут",
  " · last observed": " · последнее наблюдение",
  "Time unknown": "Время неизвестно",
  "Just now": "Только что",
  "{count}m ago": "{count} мин назад",
  "{count}h ago": "{count} ч назад",
  "{count}d ago": "{count} дн назад",
  "Native instance: {instance} · {model}": "Нативный экземпляр: {instance} · {model}",
  "No project, not available here": "Без проекта, здесь недоступно",
  "Archived project, not available here": "Архивный проект, здесь недоступен",
  "Automated project, not available here": "Автоматизированный проект, здесь недоступен",
  "Not a code project, not available here": "Не проект с кодом, здесь недоступен",
  "Could not load the apps allowed on this machine.":
    "Не удалось загрузить приложения, разрешённые на этой машине.",
  "Could not load the devices allowed on this machine.":
    "Не удалось загрузить устройства, разрешённые на этой машине.",
  "Project .claude/settings.json": "Файл проекта .claude/settings.json",
  "Project .claude/settings.local.json": "Файл проекта .claude/settings.local.json",
  "Signed in": "Вход выполнен",
  "Not reported": "Не сообщается",
  "Set up here": "Настроить здесь",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "Percy один и тот же на каждой машине, где вы его включили. Чат остаётся на машине, где он был начат.",
  "This assistant lives on {name}.": "Этот ассистент находится на {name}.",
  "Open this machine's assistant": "Открыть ассистента этой машины",
  "Optional. Reach this computer from your phone and other machines.":
    "Необязательно. Подключайтесь к этому компьютеру с телефона и других машин.",
  "Sign-in did not load": "Вход не загрузился",
  "Connect sign-in did not load, so check this computer's network.":
    "Вход в Connect не загрузился, проверьте сеть этого компьютера.",
  "You can add a computer with a pairing link instead.":
    "Вместо этого можно добавить компьютер по ссылке для сопряжения.",
  "Continue without an agent": "Продолжить без агента",
  "Checking which agents can run…": "Проверяем, какие агенты могут работать…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "Ни один агент пока не готов, поэтому чаты не запустятся. Войдите или установите агента выше.",
  "Ready: {agents}.": "Готово: {agents}.",
  "Could not confirm {agents}; your first chat will tell.":
    "Не удалось проверить {agents}; станет ясно в первом чате.",
  "Nothing is ready on {machines}, so chats there will not start.":
    "На {machines} ничего не готово, поэтому чаты там не запустятся.",
  "{agent} on {machine}": "{agent} на {machine}",
  "Catching up": "Обновляется",
  "Chats that need you": "Чаты, которые ждут вас",
  "Chats that need you or are working are listed above.":
    "Чаты, которые ждут вас или работают, показаны выше.",
  "Chats you start or continue show here while they work.":
    "Чаты, которые вы начинаете или продолжаете, видны здесь, пока работают.",
  "Check connection": "Проверить подключение",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "Нажмите «Новый чат» выше. Планы, одобрения и чекпоинты остаются в чате.",
  "Connect this machine or another one in Connections.":
    "Подключите эту или другую машину в разделе «Подключения».",
  "Connection settings for {machine}": "Настройки подключения для {machine}",
  "Each connected machine reports its chats.": "Каждая подключённая машина сообщает о своих чатах.",
  Earlier: "Ранее",
  "Filter chats": "Фильтр чатов",
  "New chat in {project}": "Новый чат в {project}",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "Нет одобрений, вопросов или планов с подключённых машин, требующих решения.",
  "No chats match.": "Нет подходящих чатов.",
  "No finished chats yet.": "Завершённых чатов пока нет.",
  "No other open chats.": "Других открытых чатов нет.",
  "None working": "Нет активных",
  "Nothing is running.": "Ничего не запущено.",
  "Nothing needs you": "Ничего не ждёт вас",
  "Project and machine": "Проект и машина",
  "Projects and machines": "Проекты и машины",
  "Reading your chats…": "Читаем ваши чаты…",
  Recent: "Недавние",
  Reconnecting: "Переподключение",
  "Register a folder on a connected machine to start chats in it.":
    "Зарегистрируйте папку на подключённой машине, чтобы начинать в ней чаты.",
  "Show all {count}": "Показать все ({count})",
  "Show only chats that need you in {project}":
    "Показать только чаты, которые ждут вас в {project}",
  "Showing chats in {name}": "Чаты в {name}",
  "Showing chats on {name}": "Чаты на {name}",
  "Some machines are still reporting, so these counts may be incomplete.":
    "Некоторые машины ещё передают данные, поэтому подсчёты могут быть неполными.",
  "The next chat starts here.": "Здесь начнётся следующий чат.",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "Это устройство не в сети. Сохранённые чаты могут быть устаревшими; переподключитесь, прежде чем начинать работу.",
  "Try a shorter name, or switch between Open and Done.":
    "Попробуйте имя короче или переключитесь между «Открытые» и «Готовые».",
  move: "перейти",
  open: "открыть",
  "this machine": "эта машина",
  "{count} chat": "{count} чат",
  "{count} chats": "чатов: {count}",
  "{count} machine": "{count} машина",
  "{count} machines": "машин: {count}",
  "{count} project": "{count} проект",
  "{count} projects": "проектов: {count}",
  "{count} working": "в работе: {count}",
  "{em} need you": "Ждут вас · {em}",
  "{em} needs you": "{em} ждёт вас",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} не актуальны, поэтому их чаты могут не попасть в эти подсчёты.",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine}: {status}, поэтому её чаты могут не попасть в эти подсчёты.",
  "{shown} of {total}": "{shown} из {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} · {projects} · {machines}",
  "Access requested": "Запрошен доступ",
  "Answer needed": "Нужен ответ",
  "Approval requested": "Нужно одобрение",
  "No recent activity": "Нет недавней активности",
  "Plan ready to review": "План готов к проверке",
  "Queued messages held": "Очередь сообщений на паузе",
  "Queue held": "Очередь на паузе",
  "Reply needed": "Ждёт ответа",
  "Sign-in needed": "Нужен вход",
  "Usage limit reached": "Лимит использования исчерпан",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "Каждый новый тред получает свою ветку и worktree, поэтому параллельные треды не делят один checkout. Выкл.: треды работают в папке проекта.",
  "Adding a machine to this one?": "Добавляете машину к этой?",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Агенты на {here} уже запускают работу на {machines}. Строка, созданная здесь, позволит выбранной машине запускать работу на {here}. Чтобы вместо этого добавить новую машину к {here}, откройте SpecWithCode на новой машине, выберите там «Присоединитесь к одному из своих компьютеров» и вставьте её строку здесь, в разделе «Добавить машину».",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Агенты на этой машине уже запускают работу на {machines}. Строка, созданная здесь, позволит выбранной машине запускать работу на этой. Чтобы вместо этого добавить новую машину к этой, откройте SpecWithCode на новой машине, выберите там «Присоединитесь к одному из своих компьютеров» и вставьте её строку здесь, в разделе «Добавить машину».",
  "{count} more": "ещё {count}",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "Приложение обновляется в простое, если это включено ниже, или при следующем выходе. Служба обновляется, когда ни одна сессия не работает. Если включено «Приостанавливать работу для обновлений», идущая работа приостанавливается для неё после ожидания ниже и продолжается после обновления. «Выключено» значит, что вы устанавливаете отсюда.",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "Действует, когда включено «Приостанавливать работу для обновлений»: сколько автоматическое обновление службы SpecWithCode ждёт завершения работы. Затем ходы приостанавливаются, служба обновляется, и они продолжаются с того же места. «Позже» в боковой панели ждёт ещё час.",
  "Pause running work for updates": "Приостанавливать работу для обновлений",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "После ожидания из «Приостанавливать работу через» идущие ходы приостанавливаются, обновление устанавливается, и они продолжаются с того же места.",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "После 30 минут ожидания идущие ходы приостанавливаются, обновление устанавливается, и они продолжаются с того же места.",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "После ожидания идущие ходы приостанавливаются, обновление устанавливается, и они продолжаются с того же места. На Mac ожидание задаёт «Приостанавливать работу через», на Linux это 30 минут.",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "Обновление ждёт, пока на {machine} не останется идущей работы, сколько бы это ни заняло. «Обновить сейчас» по-прежнему устанавливает сразу.",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "Обновление ждёт до 30 минут, пока на {machine} не останется идущей работы. Если {machine} всё ещё занят, он остаётся на своей версии до следующего обновления. «Обновить сейчас» по-прежнему устанавливает сразу.",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "Обновление ждёт, пока на {machine} не останется идущей работы. Mac ждёт сколько потребуется; машина с Linux ждёт до 30 минут и, если всё ещё занята, остаётся на своей версии до следующего обновления. «Обновить сейчас» по-прежнему устанавливает сразу.",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "Не действует на {machine}, пока там выключено «Продолжать треды после перезапуска»: приостановленные ходы не продолжились бы, поэтому обновления ждут затишья. Включите его в Настройки > Общие.",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} недоступна, поэтому сейчас эту настройку не изменить.",
  "This connection cannot change settings on {machine}.":
    "Это подключение не может менять настройки на {machine}.",
  "Could not save update settings": "Не удалось сохранить настройки обновлений",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "Не удалось подтвердить изменение на {machine}. Переключатель показывает то, что сообщает {machine}.",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "На {machine} версия SpecWithCode без этой настройки. Сначала обновите {machine}.",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} может запускать только проект, копия которого на ней есть. Сначала откройте проект на этой машине, затем добавьте его на {name} здесь.",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} может запускать только проект, копия которого на ней есть. Добавьте проект, затем выберите {name} в меню «Запустить на» в чате или внесите её в список «Machines for workers» в настройках проекта.",
  "Add {project} to {name}": "Добавить {project} на {name}",
  "Add a project to {name}": "Добавить проект на {name}",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "Когда вы откроете {machineLabel} на {coordinatorLabel}, можно будет добавить туда копию проекта. В меню компьютеров проекта выберите «{addAction}». В новом чате выберите {machineLabel} в меню «{runOn}».",
  "Signed in as {account}": "Вход выполнен: {account}",
  "Loading sign-in…": "Загрузка входа…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "Впервые здесь? Здесь же создаётся учётная запись, одна для всех ваших компьютеров и телефона.",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "На {hereLabel} откройте «Настройки» > «Машины» > «Присоединитесь к одному из своих компьютеров», выберите {coordinatorLabel} и скопируйте строку. На {coordinatorLabel} откройте «Настройки» > «Машины» > «Добавить машину», вставьте строку и нажмите «Разрешить» на карточке {hereLabel}.",
  "Join one of your machines": "Присоединитесь к одному из своих компьютеров",
  "Your other machines are listed here once this {machine} is linked.":
    "Другие ваши компьютеры появятся здесь, когда этот {machine} будет привязан.",
  "{label} can start work on this {machine}": "Этот {machine} принимает работу от {label}",
  "{count} of your machines can start work on this {machine}":
    "Этот {machine} принимает работу от ваших компьютеров: {count}",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "Выберите его ниже и нажмите «Разрешить». Ничего копировать и вставлять не нужно.",
  "If this is your first machine, there is nothing to choose: continue.":
    "Если это ваш первый компьютер, выбирать нечего: продолжайте.",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "Телефон: установите SpecWithCode с specwithcode.com/get и войдите как {account}. Этот {machine} появится там сам.",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "Войдите один раз. Этот {machine} сам привяжется к вашей учётной записи и покажет другие ваши компьютеры.",
  "Turn on SpecWithCode Connect": "Включить SpecWithCode Connect",
  "Set up other computers too": "Настроить и другие компьютеры",
  "Use without an account": "Использовать без учётной записи",
  "Link this {machine}": "Привязать этот {machine}",
  "Happens by itself after you sign in.": "Происходит само после входа.",
  "Checking this {machine}…": "Проверяем этот {machine}…",
  "Linking this {machine}…": "Привязываем этот {machine}…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Получаем помощник Connect: проверяем, что уже установлено (шаг 1 из 7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Получаем помощник Connect: ждём завершения другой установки (шаг 2 из 7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Получаем помощник Connect: загрузка (шаг 3 из 7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Получаем помощник Connect: проверяем загруженный файл (шаг 4 из 7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Получаем помощник Connect: установка (шаг 5 из 7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Получаем помощник Connect: проверяем работу (шаг 6 из 7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Получаем помощник Connect: включаем (шаг 7 из 7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "Привязка ещё идёт. На новом {machine} это может занять минуту. Можно продолжить: она завершится сама.",
  "This {machine} is linked": "Этот {machine} привязан",
  "Your other machines and your phone can reach it.":
    "Другие ваши компьютеры и телефон могут к нему подключаться.",
  "This {machine} could not be linked": "Не удалось привязать этот {machine}",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "Не удалось прочитать SpecWithCode Connect. Проверьте, что этот {machine} подключён к интернету.",
  "SpecWithCode Connect is off on this {machine}":
    "Этот {machine} работает без SpecWithCode Connect: он выключен",
  "Turn it on and your other machines can reach this one.":
    "Включите его, и другие ваши компьютеры смогут подключаться к этому.",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "Правила команды держат его выключенным здесь, поэтому другие ваши компьютеры не могут подключиться к этому.",
  "This window is not allowed to turn it on.": "Этому окну не разрешено его включать.",
  "Done:": "Готово:",
  "Linking…": "Привязываем…",
  "Signed in here. This links the machine without leaving this window.":
    "Вход здесь выполнен. Компьютер будет привязан без выхода из этого окна.",
  "Connect admin": "Администрирование Connect",
  Totals: "Итоги",
  "Tunnel address": "Адрес туннеля",
  "No tunnel address": "Адреса туннеля нет",
  "Machine id": "ID машины",
  Linked: "Привязана",
  "Last update": "Последнее обновление",
  Unlinked: "Отвязана",
  "Connection last changed": "Последняя смена соединения",
  "App {version}": "Приложение {version}",
  "Last seen {time}": "Последняя активность: {time}",
  "Never seen": "Активности не было",
  "Loading machines and phones…": "Загрузка машин и телефонов…",
  "No machine has been linked to this account.": "К этому аккаунту не привязана ни одна машина.",
  Phones: "Телефоны",
  "No phone is signed in to this account.": "В этот аккаунт не вошёл ни один телефон.",
  "Founder #{number}": "Основатель №{number}",
  "Machines: {count}": "Машины: {count}",
  "Phones: {count}": "Телефоны: {count}",
  "First seen {time}": "Первая активность: {time}",
  "Loading totals…": "Загрузка итогов…",
  "Search accounts": "Поиск аккаунтов",
  "Email, name or account id": "Почта, имя или ID аккаунта",
  "Loading accounts…": "Загрузка аккаунтов…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "Не удалось получить имена и почту из Clerk. Показаны ID аккаунтов.",
  "More accounts match than are shown. Narrow the search.":
    "Совпадений больше, чем показано. Уточните запрос.",
  "No account matches that search.": "По этому запросу аккаунтов нет.",
  "No one has signed in to SpecWithCode Connect yet.":
    "В SpecWithCode Connect ещё никто не входил.",
  "Checking this account…": "Проверка аккаунта…",
  "Could not check whether this account is an owner.":
    "Не удалось проверить, является ли этот аккаунт владельцем.",
  "This page is only for the owners of SpecWithCode Connect.":
    "Эта страница только для владельцев SpecWithCode Connect.",
  "No machine limit, set by an owner": "Без лимита машин, задано владельцем",
  "No machine limit": "Без лимита машин",
  "Machine limit: {count}, set by an owner": "Лимит машин: {count}, задан владельцем",
  "Machine limit: {count}, founder": "Лимит машин: {count}, основатель",
  "Machine limit: {count}, free plan": "Лимит машин: {count}, бесплатный план",
  "Linked machines": "Привязанные машины",
  "Tunnels ready / allocated": "Туннели: готово / выделено",
  "Founder seats taken": "Занято мест основателей",
  "Machine limit on the free plan": "Лимит машин в бесплатном плане",
  "Tunnel cap for all accounts": "Предел туннелей на все аккаунты",
  "No cap": "Без предела",
  "Linked without a Connect tunnel": "Привязана без туннеля Connect",
  "Tunnel is being set up": "Туннель настраивается",
  "Offline: the machine gave its tunnel back": "Не в сети: машина вернула свой туннель",
  "Online, connection degraded": "В сети, соединение нестабильно",
  "Offline: the tunnel is down": "Не в сети: туннель не работает",
  "Offline: the tunnel never connected": "Не в сети: туннель ни разу не подключался",
  "Tunnel ready, live status not read": "Туннель готов, текущий статус не получен",
  "This page needs a Connect session in this window.":
    "Этой странице нужна сессия Connect в этом окне.",
  "This account is not a Connect owner": "Этот аккаунт не владелец Connect",
  "SpecWithCode Connect does not list this account as an owner.":
    "SpecWithCode Connect не считает этот аккаунт владельцем.",
  "No Connect account has that id": "Аккаунта Connect с таким ID нет",
  "It may have been deleted since the list was read.":
    "Возможно, его удалили после загрузки списка.",
  "SpecWithCode Connect could not read its data":
    "SpecWithCode Connect не смог прочитать свои данные",
  "Nothing was changed. Try again in a moment.": "Ничего не изменилось. Повторите через минуту.",
  "SpecWithCode Connect did not answer in time": "SpecWithCode Connect не ответил вовремя",
  "Could not reach SpecWithCode Connect": "Не удалось связаться с SpecWithCode Connect",
  "Could not read this window's Connect session": "Не удалось прочитать сеанс Connect в этом окне",
  "Check this computer's connection, then try again.":
    "Проверьте подключение этого компьютера и повторите.",
  "SpecWithCode Connect sent an answer this page could not read":
    "SpecWithCode Connect прислал ответ, который страница не смогла прочитать",
  "Get SpecWithCode on your phone": "Установите SpecWithCode на телефон",
  "It gets a private address that only your account can use.":
    "Она получит закрытый адрес, которым может пользоваться только ваш аккаунт.",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "В один шаг подключает {machine} к вашему аккаунту. Без VPN, открытых портов и терминала.",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "Подключено как {account}. Доступно откуда угодно, но только вашему аккаунту.",
  "Pair over your own network instead.": "Или подключите по своей сети.",
  "Reachable from anywhere, by its account only.":
    "Доступна откуда угодно, но только своему аккаунту.",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "Наведите камеру телефона на этот код. На iPhone откроется App Store, на Android Google Play. Или найдите «SpecWithCode» в магазине приложений.",
  "Sign in on the phone as {account}": "Войдите на телефоне как {account}",
  "Sign in on the phone with the same account": "Войдите на телефоне в тот же аккаунт",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "Вы вошли как {account}. Она получит закрытый адрес, которым может пользоваться только ваш аккаунт.",
  "SpecWithCode Connect is not in this build": "В этой сборке нет SpecWithCode Connect",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "Чтобы добавить ещё один телефон, наведите на этот код его камеру. На iPhone откроется App Store, на Android Google Play.",
  "Turn on SpecWithCode Connect for {machine}": "Включить SpecWithCode Connect для {machine}",
  "Your phone": "Ваш телефон",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone или Android. Код магазина появится здесь, когда эта машина подключится к SpecWithCode Connect.",
  "{machine} is on SpecWithCode Connect": "{machine} работает через SpecWithCode Connect",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} появляется на телефоне автоматически, а телефон появляется здесь. Ничего сканировать и вводить не нужно.",
  "{machine} shows up there by itself.": "{machine} появляется там автоматически.",
  "Next step": "Следующий шаг",
  "Open SpecWithCode on {machine} to do this.":
    "Чтобы сделать это, откройте SpecWithCode на {machine}.",
  "Waiting for your phone…": "Ждём ваш телефон…",
  "You are set": "Всё готово",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "Агенты работают на этой машине. Если выключить, они будут работать только на ваших других машинах.",
  "Run agents on this machine": "Запускать агентов на этой машине",
  "Run agents on this machine again?": "Снова запускать агентов на этой машине?",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "SpecWithCode перезапустится и не будет запускать сервер на этом компьютере. Все агенты и терминалы, работающие здесь, остановятся, а другие устройства больше не смогут подключаться к этому компьютеру. Ваши проекты, история и другие машины не затрагиваются.",
  "Stop running agents on this machine?": "Перестать запускать агентов на этой машине?",
  "Turned off. Agents run only on your other machines.":
    "Выключено. Агенты работают только на ваших других машинах.",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play":
    "Код, который открывает App Store или Google Play",
  "Main machine ID": "ID главной машины",
  "This machine’s ID: {code}": "ID этой машины: {code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "Скопируйте адрес компьютера ниже и откройте его в браузере телефона. Если он не загружается, проверьте Tailscale на обоих устройствах, прежде чем создавать код.",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "На случай, если нельзя использовать SpecWithCode Connect. Телефон должен напрямую достучаться до этого компьютера, в той же сети или через Tailscale. Сначала подготовьте подключение, затем создайте одноразовый код.",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "Если сканирование не удаётся, проверьте адрес в браузере телефона, VPN-подключение и срок действия кода. То, что адрес работает на этом компьютере, не доказывает, что телефон может до него достучаться.",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "Установите Tailscale на телефон. Войдите в ту же сеть Tailscale, что и этот компьютер, и включите VPN.",
  "Network access, for a phone on the same Wi-Fi or network.":
    "Доступ к сети: для телефона в той же сети (Wi-Fi или другой).",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "Откройте SpecWithCode на телефоне, выберите «Связать машину», затем «Сканировать QR-код».",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "Откройте адрес компьютера в браузере телефона. Когда он загрузится, откройте SpecWithCode и выберите «Связать машину», затем «Сканировать QR-код».",
  "Pair over your own network": "Подключить по своей сети",
  "Pairing code for the SpecWithCode phone app":
    "Код связывания для приложения SpecWithCode на телефоне",
  "Scan with your phone": "Сканируйте телефоном",
  "Show Network access and Tailscale HTTPS": "Показать «Доступ к сети» и Tailscale HTTPS",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS: для телефона в вашей сети Tailscale, откуда угодно.",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "В этом окне нельзя изменить способ доступа к этому компьютеру. Откройте SpecWithCode на этом компьютере и включите там «Доступ к сети» или Tailscale HTTPS либо войдите в SpecWithCode Connect, где не нужно ни то, ни другое.",
  "Turn on Network access": "Включить «Доступ к сети»",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "Телефону нужен адрес этого компьютера. Сначала включите один из вариантов:",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "Добавляйте машины, управляйте их маршрутами и разрешайте или останавливайте исполнителей в {link}. Машины, которые могут запускать работу здесь, находятся в разделе «Кто может запускать работу здесь». Чтобы отключить машину, используйте её карточку там: «Удалить машину» запрещает агентам здесь использовать её, а «Удалить» в разделе «Сохранённые подключения» скрывает её от этого приложения.",
  "Projects and accounts on this machine": "Проекты и аккаунты на этой машине",
  "Activity for phone notifications": "Активность для уведомлений на телефоне",
  "Machine icon": "Значок машины",
  "Saved connections": "Сохранённые подключения",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "Дополнительно: запуск агентов на этой машине, доступ к сети, Tailscale, браузеры и приложения с выполненным входом, сохранённые подключения",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "Хранить запросы вебхуков до 24 часов, пока эта машина не в сети, и затем доставлять их. Если выключить, SpecWithCode Connect только пересылает запросы и ничего не хранит.",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "Необязательно. Войдите, чтобы подключаться к своим машинам откуда угодно и менять настройки ниже.",
  "Send activity for phone notifications": "Отправлять активность в уведомления на телефоне",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "Отправлять активность агентов в уведомления и Live Activities на телефоне, даже когда SpecWithCode Connect выключен для этой машины. Если выключить, телефон не будет показывать активность этой машины.",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "Войдите в SpecWithCode Connect, чтобы изменить это. Уведомления приходят на телефоны, где выполнен вход в ваш аккаунт.",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "Включите, чтобы подключаться к этой машине с телефона и с других своих машин откуда угодно.",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "Телефон и другие ваши машины подключаются к этой машине откуда угодно. Если выключить, так подключиться к ней уже не получится.",
  "Current machine": "Текущая машина",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "Чтобы подключить машину, откройте ссылку связывания от владельца этого сервера с {value} или используйте «Добавить подключение» со ссылкой самой машины.",
  "Cannot use Connect? Pair over your own network":
    "Нельзя использовать Connect? Подключите по своей сети",
  "Cannot use Connect? Pair over your own network.":
    "Нельзя использовать Connect? Подключите по своей сети.",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "Отсканируйте одноразовый код в приложении SpecWithCode на телефоне. Оно подключится к {url}.",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "Чтобы подключить по своей сети, откройте эти настройки в приложении SpecWithCode для компьютера на этом компьютере и включите «Доступ к сети» или Tailscale HTTPS.",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "Чтобы подключить по своей сети, телефону нужен адрес этого компьютера. Сначала включите «Доступ к сети» или Tailscale HTTPS.",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "Телефон должен открывать этот адрес. Не давайте этому компьютеру засыпать и не отключайте его от сети.",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "На телефоне нужно приложение Tailscale с входом в ту же сеть Tailscale, что и на этом компьютере.",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "Телефон должен быть в той же сети Wi-Fi, что и этот компьютер. Чтобы подключаться откуда угодно, войдите в SpecWithCode Connect.",
  "Add a connection": "Добавить подключение",
  "Add connection": "Добавить подключение",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "Нажмите «Добавить подключение», чтобы подключить ещё одну машину, или подключите её через SpecWithCode Connect.",
  "Click “Add connection” to pair another machine.":
    "Нажмите «Добавить подключение», чтобы подключить ещё одну машину.",
  "Connect a machine to see its settings and access.":
    "Подключите машину, чтобы увидеть её настройки и доступ.",
  "No machine connected": "Нет подключённых машин",
  "No saved connections": "Нет сохранённых подключений",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "Без шифрования: любой в той же сети может перехватить вход. Если выключить, открыть приложение сможет только эта машина. Для удалённого доступа используйте SpecWithCode Connect или Tailscale HTTPS.",
  "Pair another machine with this app.": "Подключите ещё одну машину к этому приложению.",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "Запускать только бэкенд WSL. Если выключить, бэкенд Windows снова работает рядом с ним. При изменении SpecWithCode перезапускается.",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "Включите, чтобы подключаться к этой машине по HTTPS-адресу в вашей tailnet через Tailscale Serve.",
  "Add your phone": "Добавьте телефон",
  "Connect: checking…": "Connect: проверка…",
  "Connect: could not check": "Connect: не удалось проверить",
  "Connect: linked as {account}": "Connect: подключён как {account}",
  "Connect: linked to another account": "Connect: подключён к другому аккаунту",
  "Connect: not in this build": "Connect: нет в этой сборке",
  "Connect: not signed in": "Connect: вход не выполнен",
  "Connect: off by your team's rules": "Connect: выключен правилами вашей команды",
  "Connect: off for this machine": "Connect: выключен для этой машины",
  "Connect: on": "Connect: включён",
  "Helper for {machine}": "Помощник для {machine}",
  "Helper for {machine} and {count} more": "Помощник для {machine} и ещё: {count}",
  "Not set up": "Не настроено",
  "Other machines: none": "Другие машины: нет",
  "Other machines: {count}": "Других машин: {count}",
  "Phone: 1 linked": "Телефон: 1 подключён",
  "Phone: checking…": "Телефон: проверка…",
  "Phone: none yet": "Телефон: пока нет",
  "Phone: sign in to see": "Телефон: войдите, чтобы увидеть",
  "Phones: {count} linked": "Подключено телефонов: {count}",
  "Turn on SpecWithCode Connect for this machine": "Включить SpecWithCode Connect для этой машины",
  "{version}, up to date": "{version}, актуальная версия",
  "{version}, update to {next} available": "{version}, доступно обновление до {next}",
  "{url}. Turn off and this address stops answering.":
    "{url}. Если выключить, этот адрес перестанет отвечать.",
  "Unlink {machine}": "Отвязать {machine}",
  "Remove {phone}": "Удалить {phone}",
  "Change the machine limit for {account}": "Изменить лимит машин для {account}",
  "Change limit": "Изменить лимит",
  "Machine limit": "Лимит машин",
  "Machine limit for {account}": "Лимит машин для {account}",
  "It applies to the account's next link. Machines already linked stay linked.":
    "Действует со следующей привязки аккаунта. Уже привязанные машины остаются привязанными.",
  "Now: {limit}": "Сейчас: {limit}",
  "Plan default": "По тарифу",
  "This many machines": "Столько машин",
  "Number of machines": "Число машин",
  "Enter a whole number from 0 to {max}.": "Введите целое число от 0 до {max}.",
  "Account id: {id}": "ID аккаунта: {id}",
  "The change is recorded with your account id.": "Изменение записывается с ID вашего аккаунта.",
  "Unlink “{machine}” from {account}?": "Отвязать «{machine}» от {account}?",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "Машина теряет привязку к Connect, учётные данные и туннель. Аккаунт может привязать её снова с этой машины.",
  "Unlink machine": "Отвязать машину",
  "Unlinking…": "Отвязывается…",
  "Remove “{phone}” from {account}?": "Удалить «{phone}» из {account}?",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "Телефон выходит из SpecWithCode Connect, и машины аккаунта перестают принимать его ключи.",
  "That machine or phone is no longer on this account":
    "Этой машины или телефона больше нет в этом аккаунте",
  "Refresh to see the account as it is now.":
    "Обновите, чтобы увидеть аккаунт в текущем состоянии.",
  "SpecWithCode Connect could not record the change":
    "SpecWithCode Connect не смог записать изменение",
  "The change stopped part way": "Изменение остановилось на полпути",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "Оно записано как неудачное. Проверьте аккаунт и при необходимости отправьте снова.",
  "No clear answer from SpecWithCode Connect": "Нет ясного ответа от SpecWithCode Connect",
  "The change may or may not have been made. Close this and check the account.":
    "Изменение могло быть внесено, а могло и нет. Закройте это окно и проверьте аккаунт.",
  "Recent changes": "Недавние изменения",
  "Loading recent changes…": "Загрузка недавних изменений…",
  "No owner has changed anything yet.": "Ни один владелец пока ничего не менял.",
  "Unlinked machine {name}": "Отвязана машина {name}",
  "Removed phone {name}": "Удалён телефон {name}",
  "Changed the machine limit": "Изменён лимит машин",
  "Set the machine limit to {count}": "Лимит машин установлен: {count}",
  "Removed the machine limit": "Лимит машин снят",
  "Reset the machine limit to the plan default": "Лимит машин возвращён к тарифному",
  "Account {id}": "Аккаунт {id}",
  "By {id}": "Кем: {id}",
  "Not finished": "Не завершено",
  "Setup can be closed once the import finishes.":
    "Настройку можно закрыть, когда импорт завершится.",
  "Add a folder on this machine": "Добавить папку с этого компьютера",
  "Start with SpecWeave, for plans and a board": "Начать со SpecWeave: планы и доска",
  "Type a path, browse or drop a folder": "Введите путь, выберите или перетащите папку",
  "Starting from nothing?": "Начинаете с нуля?",
  "New empty project or clone a repository": "Новый пустой проект или клонировать репозиторий",
  "Add {folder}": "Добавить {folder}",
  "That drop held no folder. Type or paste the path instead.":
    "В перетащенном нет папки. Введите или вставьте путь.",
  "Used the folder that holds the dropped file.":
    "Использована папка, в которой лежит перетащенный файл.",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "Папки этого компьютера находятся внутри WSL. Введите или вставьте путь.",
  "Shown on the device you are using. Your other computers show a badge.":
    "Показывается на устройстве, которым вы пользуетесь. На других компьютерах появляется значок.",
  "{count} more on {machine}, in use there": "Ещё {count} на {machine}, там сейчас работают",
  "Agents found on {machine}": "Агенты, найденные на {machine}",
  "Looking for {agents}…": "Ищем {agents}…",
  "{found} of {count} agents found on {machine}.":
    "Найдено агентов на {machine}: {found} из {count}.",
  "Find agents": "Найти агентов",
  "Installed, not added.": "Установлен, не добавлен.",
  "Signed in, not turned on.": "Вход выполнен, не включён.",
  "Installed, not signed in.": "Установлен, вход не выполнен.",
  "Installed, not turned on.": "Установлен, не включён.",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "Muse Code может передавать ваш код в Meta, когда включён режим Contributor. Проверьте эту настройку, прежде чем включать.",
  "Add agent": "Добавить агента",
  "Not found: {agents}.": "Не найдены: {agents}.",
  "No answer from: {agents}.": "Нет ответа от: {agents}.",
  "Where it looked": "Где искали",
  "{names} and {count} more": "{names} и ещё {count}",
  "Turn on {agent}": "Включить {agent}",
  "Add {agent}": "Добавить {agent}",
  "Sign-in failed. Try again.": "Не удалось войти. Попробуйте ещё раз.",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "Это не весь код. Скопируйте его со страницы ещё раз: в нём две части, соединённые знаком #.",
  "Could not copy. Select the text and copy it.":
    "Не удалось скопировать. Выделите текст и скопируйте его.",
  "Signed in as {account}.": "Вход выполнен: {account}.",
  "Signed in.": "Вход выполнен.",
  "Plan: {plan}.": "Тариф: {plan}.",
  "Its limits now show under Usage > Limits.":
    "Лимиты этого аккаунта теперь показаны в разделе «Использование > Лимиты».",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "Выполните команду ниже один раз в терминале на {machine}. Она откроет страницу Claude в браузере.",
  "A sign-in for this account is in progress in another window.":
    "Вход для этого аккаунта уже идёт в другом окне.",
  "Starting Claude Code's sign-in…": "Запускаем вход Claude Code…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "Войдите на открывшейся странице. Если она покажет код, вставьте его сюда.",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "Страница входа Claude откроется в вашем браузере. Терминал не нужен.",
  "Finish in your browser": "Завершите в браузере",
  "Could not open the page. Copy the link.": "Не удалось открыть страницу. Скопируйте ссылку.",
  "Open the page again": "Открыть страницу ещё раз",
  "Link copied": "Ссылка скопирована",
  "Copy the link": "Скопировать ссылку",
  "Sign in with Claude": "Войти через Claude",
  "Code from the page": "Код со страницы",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "У приложения Claude для компьютера свой вход, и здесь он не считается.",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "Вход внутри WSL или под другим пользователем Windows тоже не считается.",
  "Show command": "Показать команду",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "После входа в терминале приложение проверит ещё раз, когда вы вернётесь в это окно.",
  "Add another ChatGPT account": "Добавить ещё один аккаунт ChatGPT",
  "More for Codex": "Ещё для Codex",
  "Not installed: {agents}.": "Не установлены: {agents}.",
  "Pi signs in from inside. Type /login once it has opened.":
    "Pi входит изнутри. Введите /login, когда он откроется.",
  "Sign in to {agent}": "Войти в {agent}",
  "Sign in with ChatGPT": "Войти через ChatGPT",
  "The existing Codex sign-in is used.": "Используется существующий вход Codex.",
  "Use another account": "Использовать другой аккаунт",
  "Uses its own sign-in": "Использует собственный вход",
  "Uses the accounts set up in OpenCode": "Использует аккаунты, настроенные в OpenCode",
  "Uses the accounts set up in Pi": "Использует аккаунты, настроенные в Pi",
  "Uses your ChatGPT plan": "Использует ваш тариф ChatGPT",
  "Uses your Claude plan": "Использует ваш тариф Claude",
  "Uses your Cursor plan": "Использует ваш тариф Cursor",
  "Uses your GitHub Copilot plan": "Использует ваш тариф GitHub Copilot",
  "Uses your Google account": "Использует ваш аккаунт Google",
  "Uses your Grok account": "Использует ваш аккаунт Grok",
  "Uses your Meta account": "Использует ваш аккаунт Meta",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "Вход в {agent} выполняется здесь. Строка обновится, когда он завершится.",
  "The sign-in ended before {agent} was signed in. Try again.":
    "Вход завершился до того, как {agent} вошёл в аккаунт. Попробуйте ещё раз.",
  Usage: "Использование",
  "Loading usage…": "Загрузка данных об использовании…",
  "Signed up in total": "Всего регистраций",
  "Last 24 hours": "Последние 24 часа",
  "New sign-ups": "Новые регистрации",
  "People active": "Активные люди",
  "New accounts on Connect": "Новые аккаунты в Connect",
  "Accounts seen by Connect": "Аккаунты, которые видел Connect",
  "Machines linked": "Привязано машин",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "Не удалось прочитать регистрации из Clerk. Показаны данные SpecWithCode Connect.",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "Clerk вернул только часть людей за эти периоды. Регистраций не меньше, чем показано.",
  "Sign-ups per week": "Регистрации по неделям",
  "New accounts on Connect per week": "Новые аккаунты в Connect по неделям",
  "Week of {date}: {count}": "Неделя с {date}: {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "Эти цифры считают людей, вошедших в SpecWithCode Connect. Приложение не отправляет данных об использовании, поэтому работа без входа не учитывается.",
  "As of {time}": "По состоянию на {time}",
  Downloads: "Загрузки",
  "Loading downloads…": "Загрузка данных о загрузках…",
  "Installer downloads could not be read from GitHub.":
    "Не удалось прочитать загрузки установщика с GitHub.",
  "Mac installer": "Установщик для Mac",
  "Windows installer": "Установщик для Windows",
  "Linux packages": "Пакеты для Linux",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "Загрузки установщика, суммарно по {count} релизам на GitHub. Для Mac это новые установки. Для Windows и Linux сюда входят и обновления.",
  "Older releases were not counted.": "Более старые релизы не учтены.",
  "Installs from npm could not be read.": "Не удалось прочитать установки из npm.",
  "Installs from npm": "Установки из npm",
  "Machine access settings": "Настройки доступа между машинами",
  "{machine} offline": "{machine} не в сети",
  coordinator: "координатор",
  "Link them below to make one project.": "Свяжите их ниже, чтобы получился один проект.",
  "{value}Messages go to Percy. {value2}": "{value}Сообщения идут в Percy. {value2}",
  "Show only topics that need you in {project}":
    "Показать только темы, которые ждут вас в {project}",
  "New topic in {title}": "Новая тема в {title}",
  Percy: "Percy",
  "Ask again": "Спросить снова",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "macOS просят установить инструменты разработчика, в которые входит Git. Это лог установки.",
  "Install Git": "Установить Git",
  "Install and sign in": "Установить и войти",
  "Install {agent} and sign in": "Установить {agent} и войти",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "Идёт установка. Дождитесь её окончания или закройте журнал, чтобы остановить её.",
  "Installing {agent}. This is its log.": "Устанавливается {agent}. Это лог установки.",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "Устанавливается {agent}. Это лог установки. Вход откроется, когда установка завершится.",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "Установка идёт. Лог ниже, а вход откроется, когда установка завершится.",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "Ещё не установлено. Один клик устанавливает и открывает вход.",
  "Not installed. Install Git, then press Check again.":
    "Не установлено. Установите Git и нажмите «Проверить снова».",
  "Recommended. Agents use Git to track and undo their changes.":
    "Рекомендуется. Агенты используют Git, чтобы отслеживать и отменять свои изменения.",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "Установка {agent} завершилась с ошибкой (код выхода {code}). Лог ниже.",
  "The install of {agent} stopped before it was done. Its log is below.":
    "Установка {agent} остановилась, не дойдя до конца. Лог ниже.",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "Не установлено. На Mac Git входит в инструменты разработчика Apple. Без них macOS показывает собственный запрос, когда что-то впервые запускает Git.",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "Подтвердите в открывшемся окне macOS. Загрузка может занять несколько минут, а эта строка обновится, когда всё будет готово.",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "Установка завершилась с ошибкой. Лог ниже. Нажмите там «Повторить» или выполните команду в терминале.",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "Нужен другой агент или свой провайдер, например Muse Code? Добавьте его в любой момент после настройки в разделе Настройки > Провайдеры.",
  "Connect automatically is off.": "Автоподключение выключено.",
  "SpecWithCode Connect did not answer for it.": "SpecWithCode Connect не ответил за эту машину.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "Нет в списке: {names}. Чтобы использовать машину здесь, откройте на ней Настройки > Машины и разрешите этой машине запускать там работу.",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "Нет в списке: {names}. Это приложение к ним ещё не подключено. Войдите здесь в SpecWithCode Connect с тем же аккаунтом или подключите их в",
  "Settings > Machines": "Настройки > Машины",
  "Connecting over SpecWithCode Connect…": "Подключение через SpecWithCode Connect…",
  "Not connected to this app yet.": "Ещё не подключена к этому приложению.",
  "Removed from this app.": "Удалена из этого приложения.",
  "SpecWithCode Connect cannot be reached right now.": "SpecWithCode Connect сейчас недоступен.",
  "Could not connect over SpecWithCode Connect.":
    "Не удалось подключиться через SpecWithCode Connect.",
  "SpecWithCode Connect took it, but it was not added here.":
    "SpecWithCode Connect принял её, но здесь она не добавлена.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "Нет в списке: {names}. Чтобы использовать машину здесь, откройте на ней Настройки > Машины и разрешите {machine} запускать там работу.",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "Эта машина доступна только через SpecWithCode Connect, а аккаунт Connect в этом приложении её пока не показывает. Войдите здесь в SpecWithCode Connect тем же аккаунтом, подождите немного и снова нажмите «Подключить».",
  "1 chosen project (could not read this machine's projects)":
    "1 выбранный проект (не удалось прочитать проекты этой машины)",
  "1 more machine": "Ещё 1 машина",
  "1 running thread": "1 запущенный тред",
  "1 running thread stops at {time}": "1 запущенный тред остановится в {time}",
  "Active until {time}": "Активно до {time}",
  "Add {machineLabel}": "Добавить {machineLabel}",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "{machineLabel} добавлена. После «Обновить» нажмите «Разрешить» в этой строке.",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "После каждого хода копирует треды этой машины, включая существующие, на ваши другие машины с тем же проектом, чтобы любая из них могла продолжить. Расходует чуть больше токенов.",
  "After you left with Away. Ask shows one button to bring it back.":
    "После того как вы ушли в режиме «Не на месте». «Спросить» показывает одну кнопку, чтобы вернуть работу.",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "Эта машина ещё не подтвердила, что закрытие крышки ничего не переносит. Другая машина ещё может продолжить тред, когда эта перестанет отвечать. Когда это возможно, эта копия ставится на паузу.",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "На {machine}, возможно, ещё работает старая версия, которая продолжает тред, когда эта машина перестаёт отвечать. Пока {machine} не подтвердит обратное, такой тред здесь ставится на паузу. Обновите {machine}, чтобы это прекратилось.",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "Агенты на {hereLabel} могут запускать работу на {thereLabel}",
  "All sign-ins": "Все входы",
  "All sign-ins on this machine": "Все входы на этой машине",
  Allow: "Разрешить",
  "Allow all projects": "Разрешить все проекты",
  "Allow another machine": "Разрешить другую машину",
  "Allowing them needs Manage access on this machine.":
    "Чтобы разрешить их, нужно право управления доступом на этой машине.",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "Уже подключены к ней? Откройте {link} и нажмите «Добавить» на её карточке. Копировать ничего не нужно. Иначе выполните эти шаги:",
  "Away target": "Машина для режима «Не на месте»",
  "Can manage routines": "Может управлять рутинами",
  "Cannot manage routines": "Не может управлять рутинами",
  "Changing this needs Manage access on this machine.":
    "Чтобы изменить это, нужно право управления доступом на этой машине.",
  "Checking your SpecWithCode Connect sign-in…": "Проверяем ваш вход в SpecWithCode Connect…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "Нажмите «Разрешить» на её карточке выше, в строке о том, что агенты отсюда запускают на ней работу.",
  Chosen: "Выбрано",
  "Chosen projects": "Выбранные проекты",
  "Connection details": "Сведения о подключении",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "Подключает это приложение к вашим машинам, которые отвечают, чтобы их проекты были видны здесь. Выключено: вы подключаете каждую сами. Разрешения не меняет. Только на этом устройстве.",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "Не удалось открыть {label} через SpecWithCode Connect. Проверьте, что машина в сети, и выберите её снова.",
  "Could not read this machine's projects. The grant keeps its choices.":
    "Не удалось прочитать проекты этой машины. Разрешение сохраняет свой выбор.",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "Все остальные машины, известные приложению, уже есть в разделе «Кто может запускать здесь работу» в «Настройки > Машины». Изменить, отозвать или восстановить доступ можно там.",
  "Expired: that machine must allow workers here again":
    "Истекло: та машина должна снова разрешить исполнителей здесь",
  Filter: "Фильтр",
  "Filter: {label}": "Фильтр: {label}",
  "Its app sees this machine": "Её приложение видит эту машину",
  "Its work may use any sign-in on this machine.":
    "Её работа может использовать любой вход на этой машине.",
  "Its work may use no sign-in here, so every launch is refused.":
    "Её работа не может использовать здесь ни один вход, поэтому каждый запуск отклоняется.",
  Lasts: "Действует",
  "Let another of your machines run work here":
    "Разрешить другой вашей машине запускать здесь работу",
  "Let {machine} manage scheduled routines":
    "Разрешить {machine} управлять запланированными рутинами",
  Limits: "Ограничения",
  "Linked projects": "Связанные проекты",
  "Linked to it": "Связано с ней",
  "Looking for your other machines…": "Ищем ваши другие машины…",
  "Make pairing link": "Создать ссылку связывания",
  "Most access for agents from {hereLabel}": "Максимальный доступ для агентов с {hereLabel}",
  "Most its work may do": "Максимум, что может её работа",
  "My machine": "Моя машина",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "Больше не отвечает. Если её стёрли или переустановили, удалите её здесь: новая установка подключится как новая машина.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "Пока нет машин для выбора. В этой сборке нет SpecWithCode Connect, поэтому машина подключается по коду или строке подключения: откройте ниже «Другой аккаунт или без Connect».",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "Пока нет машин для выбора. В этой сборке нет SpecWithCode Connect, поэтому машина подключается по коду или строке подключения: откройте «Настройки > Машины», затем «Другой аккаунт или без Connect».",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "Ни одна другая машина не может запускать здесь работу. Чтобы разрешить, нажмите «Разрешить» на её карточке выше, в строке о том, что её агенты могут запускать работу на этой машине.",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "В вашем аккаунте SpecWithCode Connect пока нет других машин. На другой машине установите SpecWithCode и войдите в SpecWithCode Connect с этим аккаунтом. После этого она появится здесь.",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "В {account} пока не вошла ни одна другая машина. На другой машине установите SpecWithCode и войдите в SpecWithCode Connect с этим аккаунтом. После этого она появится здесь.",
  "No project folder (chats)": "Без папки проекта (чаты)",
  "No projects": "Нет проектов",
  "No projects allowed": "Проекты не разрешены",
  "No sign-ins": "Нет входов",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "На этой машине пока нет входов. Добавьте вход в «Настройки > Провайдеры».",
  "No sign-ins: every launch is refused": "Нет входов: каждый запуск отклоняется",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Не удалось проверить. Чтобы открыть проекты этой машины с {machineLabel}, создайте здесь одноразовую ссылку и откройте её там.",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Нет. Чтобы открыть проекты этой машины с {machineLabel}, создайте здесь одноразовую ссылку и откройте её там.",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "Да. {machineLabel} уже видит эту машину; откройте её там в разделе Настройки > Машины.",
  "Not set up yet.": "Ещё не настроено.",
  "Nothing allowed yet: tick a project or pick All projects":
    "Пока ничего не разрешено: отметьте проект или выберите «Все проекты»",
  "Nothing matches.": "Ничего не найдено.",
  "Nothing to choose on this machine yet.": "На этой машине пока нечего выбрать.",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "Выключено: агенты на {machine} могут запускать здесь работу, но не могут создавать, менять, запускать или удалять запланированные рутины на этой машине. Включите, если {machine} должна настраивать здесь повторяющуюся работу.",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "На {coordinatorLabel} агенты теперь могут выбирать эту машину. Держите SpecWithCode открытым здесь: пока машина спит или приложение закрыто, там она отображается как не отвечающая. Чтобы прекратить, нажмите «Отозвать» в разделе «Кто может запускать здесь работу» в «Настройки > Машины».",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "Включено: агенты на {machine} могут создавать, менять, запускать и удалять запланированные рутины на этой машине в доступных ей проектах. Выключите, чтобы они могли запускать здесь работу, но не трогали расписания.",
  "Opening {label} through SpecWithCode Connect…": "Открываем {label} через SpecWithCode Connect…",
  "Pick the machine whose agents may start work here.":
    "Выберите машину, агенты которой могут запускать здесь работу.",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "Выберите машину, агенты которой могут запускать здесь работу. Машины из вашего аккаунта SpecWithCode Connect появляются сами.",
  "Projects linked to {machine} (could not read this machine's projects)":
    "Проекты, связанные с {machine} (не удалось прочитать проекты этой машины)",
  "Projects linked to {machine} (none yet)": "Проекты, связанные с {machine} (пока нет)",
  "Projects linked to {machine}: {projects}": "Проекты, связанные с {machine}: {projects}",
  "Projects {machine} may use": "Проекты, которые может использовать {machine}",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "Сразу отклоняет новую работу. Треды, которые она запустила здесь, остановятся через 2 минуты; их worktree и изменения сохранятся.",
  "Search sign-ins": "Поиск входов",
  Secrets: "Секреты",
  "Set when it first starts work": "Задаётся при первом запуске работы",
  Shared: "Общие",
  "Show the switch": "Показать переключатель",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "Войдите в SpecWithCode Connect на этой машине. После этого здесь появятся ваши другие машины с тем же аккаунтом.",
  "Sign-ins": "Входы",
  "Sign-ins {machine} may use": "Входы, которые может использовать {machine}",
  Skip: "Пропустить",
  "Someone else's machine": "Чужая машина",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "SpecWithCode Connect сейчас недоступен, поэтому список ваших машин получить нельзя. Проверьте подключение этой машины к интернету и нажмите «Проверить снова».",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "SpecWithCode Connect выключен на этой машине, поэтому ваши другие машины не могут до неё достучаться. Включите переключатель SpecWithCode Connect в «Настройки > Машины», затем нажмите «Разрешить».",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "Максимум, что тред, запущенный здесь машиной {machine}, может делать без запроса. Тред может работать с меньшим доступом, но не с большим. Выбирается на {machine}, на карточке этой машины; менять там же.",
  "The same choice as in a chat.": "Тот же выбор, что и в чате.",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "Эти машины, как и эта, вошли в {account}. Выберите, чьи агенты могут запускать здесь работу.",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "На этой машине пока нет проектов. Добавьте здесь папку проекта или передайте ей проект, затем отметьте его.",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "Пока вы не остановите это здесь или на {coordinatorLabel}. После «Разрешить» карточка покажет, продлевается ли доступ сам или заканчивается в определённую дату.",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "Пока вы не остановите это здесь или на {coordinatorLabel}. Продлевается само.",
  "Until you stop it, here or on that machine.":
    "Пока вы не остановите это здесь или на той машине.",
  "When this machine wakes": "Когда эта машина просыпается",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "Куда режим «Не на месте» отправляет ваши треды, рутины и координаторов, когда вы уходите с этой машины.",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "Куда режим «Не на месте» отправляет ваши треды, рутины и координаторов, когда вы уходите с этой машины. Закрытие крышки ничего не переносит.",
  "Who is it for": "Для кого это",
  "Whose machine {machine} is": "Чья машина {machine}",
  "Work from {machine}": "Работа с {machine}",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "Работа, которую {machine} запускает здесь, может сама запустить работу ещё на одной машине, но не дальше. Вернуться к {machine} она никогда не может.",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "Работа, которую {machine} запускает здесь, может сама запускать работу ещё на {count} машинах, но не дальше. Вернуться к {machine} она никогда не может.",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "Работа, которую {machine} запускает здесь, остаётся здесь: с этой машины она не может запускать работу на другой.",
  "archived, uncheck to remove": "в архиве, снимите отметку, чтобы убрать",
  "automated, uncheck to remove": "автоматический, снимите отметку, чтобы убрать",
  "checking…": "проверка…",
  "folder for chats, uncheck to remove": "папка для чатов, снимите отметку, чтобы убрать",
  "not answering right now": "сейчас не отвечает",
  "not connected in this app": "не подключена в этом приложении",
  "not signed in": "вход не выполнен",
  online: "в сети",
  "renews automatically": "продлевается автоматически",
  "until {date}": "до {date}",
  "up to {access}": "не больше чем {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "Выбрано проектов: {count} (не удалось прочитать проекты этой машины)",
  "{count} more machines": "Ещё машин: {count}",
  "{count} running threads": "Запущено тредов: {count}",
  "{count} running threads stop at {time}": "Запущенные треды ({count}) остановятся в {time}",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} задаст это при следующем запуске работы здесь. Это максимум, что запущенный ею здесь тред может делать без запроса.",
  "{title} (archived)": "{title} (в архиве)",
  "{title} (automated)": "{title} (автоматический)",
  "This window is signed out": "Это окно вышло из аккаунта",
  "Quit and reopen the app to sign in again.":
    "Закройте и снова откройте приложение, чтобы войти заново.",
  "SpecWithCode on this machine stopped answering":
    "SpecWithCode на этом компьютере перестал отвечать",
  "Quit and reopen the app to continue.": "Закройте и снова откройте приложение, чтобы продолжить.",
  "SpecWithCode on this machine is busy": "SpecWithCode на этом компьютере занят",
  "You can send once it catches up. Your draft stays here.":
    "Отправить можно, когда он догонит. Черновик останется здесь.",
  "Catching up…": "Догоняет…",
  "Signed out of {machine}": "Выполнен выход на {machine}",
  "Signed out of this host": "Выполнен выход на этом хосте",
  "Reload the page to sign in again.": "Перезагрузите страницу, чтобы войти заново.",
  "Connecting to {machine}…": "Подключение к {machine}…",
  "Connecting to this host…": "Подключение к этому хосту…",
  "This device is offline": "Это устройство не в сети",
  "Nothing is sent until it is back online. Your draft stays here.":
    "Ничего не отправится, пока устройство не вернётся в сеть. Черновик останется здесь.",
  "{machine} is offline": "{machine} не в сети",
  "This host is offline": "Этот хост не в сети",
  "Reconnecting…": "Переподключение…",
  "This page shows the copy synced here, read-only.":
    "Эта страница показывает копию, синхронизированную здесь, только для чтения.",
  "Never synced on this device.": "На этом устройстве ни разу не синхронизировался.",
  "Last synced {age}.": "Последняя синхронизация: {age}.",
  "Synced just now.": "Синхронизировано только что.",
  "Hide details": "Скрыть подробности",
  connected: "подключён",
  "Last viewed machine not listed": "Последний просмотренный компьютер не в списке",
  "Viewing {machine}. Choose a machine to view":
    "Просмотр {machine}. Выберите компьютер для просмотра",
  "{machine}: this project's machines": "{machine}: компьютеры этого проекта",
  "Nothing is sent to another machine.": "На другой компьютер ничего не отправляется.",
  "Your draft stays here until it reconnects.":
    "Черновик останется здесь, пока связь не восстановится.",
  "You can start these once it reconnects.": "Их можно запустить, когда связь восстановится.",
  "If this does not clear, reload the page.": "Если это не пройдёт, перезагрузите страницу.",
  "You can start these once it catches up.": "Их можно запустить, когда он догонит.",
  Connecting: "Подключение",
  Disconnected: "Отключено",
  "Signed out": "Выполнен выход",
  "Get {tool}": "Скачать {tool}",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "Рекомендуется. SpecWeave работает на Node.js, и он нужен многим инструментам агентов.",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "Публикует проекты на GitHub и открывает pull request прямо из приложения.",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "Установлено. Когда захотите публиковать, войдите в GitHub командой gh auth login.",
  "Installing. Its log is below.": "Установка идёт. Лог ниже.",
  "The install ended with an error. Its log is below.":
    "Установка завершилась с ошибкой. Лог ниже.",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "Не установлено. Один клик устанавливает через winget, а Windows запросит ваше разрешение.",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "Не установлено. Скачайте Git for Windows, установите его и нажмите «Проверить снова».",
  "Not installed. Run this command in a terminal, then press Check again.":
    "Не установлено. Выполните эту команду в терминале и нажмите «Проверить снова».",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "Не установлено. Установите Git через пакетный менеджер системы и нажмите «Проверить снова».",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "Не установлено. Один клик устанавливает Node.js 22 в собственную папку SpecWithCode, без пароля администратора. Если позже вы установите Node.js сами, он будет использоваться в первую очередь.",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "Не установлено. Один клик устанавливает в собственную папку SpecWithCode, без пароля администратора.",
  "Not installed. Get it from its own site, then press Check again.":
    "Не установлено. Скачайте с официального сайта и нажмите «Проверить снова».",
  "Install {tool}": "Установить {tool}",
  "Git, Node.js and GitHub CLI are ready.": "Git, Node.js и GitHub CLI готовы.",
  "Git and Node.js are ready.": "Git и Node.js готовы.",
  "Optional, for publishing to GitHub: GitHub CLI":
    "Необязательно, для публикации на GitHub: GitHub CLI",
  "Install log": "Лог установки",
  "Starting…": "Запуск…",
  "Install {tool} on {machine}": "Установить {tool} на {machine}",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "SpecWeave работает на Node.js. После его установки настройте SpecWeave снова.",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "Новый проект это репозиторий Git. После установки Git создайте его снова.",
  "Publishing to GitHub uses the GitHub CLI.": "Для публикации на GitHub используется GitHub CLI.",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "На этой машине старая версия SpecWithCode, которая не умеет это устанавливать. Обновите там SpecWithCode или установите сами.",
  "{tool} is already on this machine.": "{tool} уже есть на этой машине.",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "Не установлен. Выполните эту команду в терминале на этом Mac, затем нажмите «Проверить снова».",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "Не установлен. Скачайте его с официального сайта или попросите того, кто может обслуживать эту машину, установить его отсюда.",
  "Browse…": "Обзор…",
  "Add to this machine…": "Добавить на этот компьютер…",
  "Agent status": "Статус агента",
  "Last time it was not signed in.": "В прошлый раз вход не был выполнен.",
  "Last time it was signed in as {account}.": "В прошлый раз вход был выполнен как {account}.",
  "Last time it was signed in.": "В прошлый раз вход был выполнен.",
  "Not signed in": "Вход не выполнен",
  "Sign in with {account}": "Войти через {account}",
  "Switch account": "Сменить аккаунт",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "Это вход командной строки Codex на этом компьютере. Приложение Codex входит отдельно, поэтому смена аккаунта там здесь ничего не меняет.",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "В приложении Codex другой аккаунт ChatGPT? Оно входит отдельно. Смените аккаунт, чтобы использовать его здесь.",
  "Turn it on to use it in chat.": "Включите его, чтобы использовать в чате.",
  "On other machines": "На других компьютерах",
  "Reviewed by {model}": "Проверено: {model}",
  "Reviewed by {model} at {commit}": "Проверено: {model}, коммит {commit}",
  ship: "можно выпускать",
  "fix first": "сначала исправить",
  "same family as the author": "та же семья моделей, что у автора",
  "Review by another model family required": "Нужна проверка моделью другой семьи",
  "{family} review required": "Нужна проверка {family}",
  "Reviewed, model not recorded": "Проверено, модель не записана",
  "Stopped {time}. New work is refused": "Остановлено {time}. Новая работа отклоняется",
  "Stopped. New work is refused": "Остановлено. Новая работа отклоняется",
  "Time limit ended {time}. New work is refused": "Срок истёк {time}. Новая работа отклоняется",
  "Until {date}": "До {date}",
  "Until I stop it": "Пока я не остановлю",
  "Allow for": "Разрешить на",
  "1 hour": "1 час",
  "1 day": "1 день",
  "1 week": "1 неделю",
  "Allow {machine} again for": "Снова разрешить {machine} на",
  "How long {machine} may start work here": "Как долго {machine} может запускать работу здесь",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "GitHub Copilot CLI работает на Node.js. После установки войдите снова.",
  "Plans and tracks work in SpecWeave projects.":
    "Планирует и отслеживает работу в проектах SpecWeave.",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "Рекомендуется. Планирует и отслеживает работу в проектах SpecWeave.",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "Версия {version} старее, чем нужно SpecWeave и Copilot (Node.js 20 или новее). Обновите там, где устанавливали.",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "Версия {version} старее, чем нужно SpecWithCode. Обновите там, где устанавливали.",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "Копия SpecWithCode имеет версию {version}. Один клик заменит её версией, которую использует этот релиз.",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "Не установлено. Один клик установит вместе с Node.js в собственную папку SpecWithCode, без пароля администратора.",
  "Update {tool}": "Обновить {tool}",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "После обновления до {version} SpecWithCode проверит их снова, когда на этой машине не будет идущей работы.",
  "After the update to {version}, an install did not finish: {detail}":
    "После обновления до {version} одна установка не завершилась: {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "После обновления до {version} SpecWithCode установил {tools}.",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git, Node.js, SpecWeave и GitHub CLI готовы.",
  "Git, Node.js and SpecWeave are ready.": "Git, Node.js и SpecWeave готовы.",
  "{count} tools are missing or out of date on this machine.":
    "Инструментов отсутствует или устарело на этой машине: {count}.",
  "Install everything missing": "Установить всё недостающее",
  "GitHub Copilot in VS Code": "GitHub Copilot в VS Code",
  "GitHub CLI signed in as {account} on {host}":
    "GitHub CLI: вход выполнен как {account} на {host}",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "У Copilot CLI свой вход. Войдите один раз с тем же аккаунтом; код уйдёт на {host}.",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "У Copilot CLI свой вход, и SpecWithCode никогда не копирует вход другого приложения. Войдите один раз с тем же аккаунтом.",
  "Machine basics": "Основа машины",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "Копия SpecWithCode имеет версию {version}, старее той, что использует этот релиз.",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "Инструменты остаются на каждой машине и не копируются. {machineName} ещё нужны некоторые из них, чтобы агенты могли работать там над этим проектом.",
  Other: "Другое",
  Total: "Итого",
  "Remove chart": "Удалить диаграмму",
  "This chart's range is not valid.": "Диапазон этой диаграммы задан неверно.",
  "This chart has no numbers to draw.": "В этой диаграмме нет чисел для построения.",
  "This sheet could not be read.": "Не удалось прочитать эту таблицу.",
  "The chart could not be saved.": "Не удалось сохранить диаграмму.",
  "Formula bar": "Строка формул",
  "Select the cells to chart first.": "Сначала выделите ячейки для диаграммы.",
  "Insert chart": "Вставить диаграмму",
  "Chart type": "Тип диаграммы",
  Bar: "Столбцы",
  Line: "Линия",
  Donut: "Кольцо",
  "Chart title": "Название диаграммы",
  "Add chart": "Добавить диаграмму",
  "Showing the first {rows} rows and {columns} columns.":
    "Показаны первые {rows} строк и {columns} столбцов.",
  "Sheet tabs": "Листы таблицы",
  "This sheet is too large to open here.": "Эта таблица слишком велика, чтобы открыть её здесь.",
  Sheet: "Таблица",
  "Can’t reach it · retrying": "Недоступен · повтор",
  "Chats and projects not counted": "Чаты и проекты не учтены",
  "Nothing running": "Ничего не запущено",
  "update available": "доступно обновление",
  current: "актуальная",
  "{version} is available": "Доступна версия {version}",
  "still reading {machines}": "ещё читаем {machines}",
  "catching up": "обновляется",
  connecting: "подключается",
  "not reachable": "недоступен",
  "unable to connect": "не может подключиться",
  extra: "дополнительный",
  "Reconnecting to {machine}…": "Переподключение к {machine}…",
  "Catching up with {machine}…": "Синхронизация с {machine}…",
  "{machine} isn't answering": "{machine} не отвечает",
  "Can't reach {machine}": "Нет связи с {machine}",
  "This device has no network": "На этом устройстве нет сети",
  "Connection to {machine} failed": "Не удалось подключиться к {machine}",
  "{machine} is not connected": "{machine} не подключён",
  "{machine} needs an app update": "{machine} нужно обновить приложение",
  "{machine} is connected": "{machine} подключён",
  "Not answering": "Не отвечает",
  "No network": "Нет сети",
  "Retrying by itself": "Повторяет попытки сам",
  "Reconnects when the network is back": "Переподключится, когда появится сеть",
  "Last answered just now": "Последний ответ только что",
  "Last answered {age} ago": "Последний ответ {age} назад",
  "Reconnecting to this host…": "Переподключение к этому хосту…",
  "This host isn't answering": "Этот хост не отвечает",
  "Can't reach this host": "Нет связи с этим хостом",
  "Some machines can't be reached": "Некоторые машины недоступны",
  "not answering": "не отвечает",
  reconnecting: "переподключается",
  "This host is connected": "Этот хост подключён",
  "Catching up with this host…": "Синхронизация с этим хостом…",
  "Connection to this host failed": "Не удалось подключиться к этому хосту",
  "This host is not connected": "Этот хост не подключён",
  "Installed, matches this app ({version}).": "Установлена, совпадает с приложением ({version}).",
  "Installed, version {version}; this app is {appVersion}.":
    "Установлена версия {version}; у приложения {appVersion}.",
  "Installed.": "Установлена.",
  "Installed, but it runs another copy of the app at {path}.":
    "Установлена, но запускает другую копию приложения: {path}.",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "Команда указывает на копию приложения, которой больше нет ({path}). «Исправить» направит её на это приложение.",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} установлена консольной установкой SpecWithCode, которая сама её обновляет. Приложение её не трогает.",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "По пути {path} уже есть другой файл. Приложение его не заменит; уберите его, чтобы установить туда команду приложения.",
  "Not installed.": "Не установлена.",
  "Open a new terminal window to use it.": "Откройте новое окно терминала, чтобы ею пользоваться.",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "Папки {folder} пока нет в PATH терминала, поэтому новый терминал не найдёт команду.",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "Приложению не удалось прочитать PATH терминала. Если новый терминал пишет command not found, добавьте эту строку.",
  "Add it to {file}": "Добавить в {file}",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "Добавляет только эту строку с пометкой SpecWithCode. «Удалить» уберёт её.",
  "Added to {file}. Open a new terminal window to use it.":
    "Добавлено в {file}. Откройте новое окно терминала.",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "Команда specwithcode это то же приложение, но из терминала: та же версия, и она общается с уже запущенным приложением. Это не вторая копия, отдельный вход не нужен. Пригодится по SSH, на машине без экрана, в скриптах и агентах.",
  "What is this?": "Что это?",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "Установка создаёт {path}, который запускает команду внутри приложения, и добавляет {folder} в PATH пользователя. Пароль администратора не нужен.",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "Установка добавляет {path}, ссылку на команду внутри приложения. Больше ничего не меняется, пароль администратора не нужен.",
  "Install command-line tool": "Установить консольную команду",
  "Use this copy": "Использовать эту копию",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "Другая команда specwithcode ({path}) стоит в PATH раньше, поэтому терминал запустит её. Приложение её не меняло.",
  "Command line": "Командная строка",
  "A development build has no command to install.":
    "В сборке для разработки нет команды для установки.",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "Эта копия приложения запущена с образа диска или из временной папки. Сначала перенесите SpecWithCode в «Программы» и откройте оттуда.",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "В этой копии приложения нет команды specwithcode. Переустановите приложение.",
  "Add to PATH": "Добавить в PATH",
  "permission denied": "нет доступа",
  "not found": "не найден",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "Пока приложение работало, в {path} что-то изменилось, поэтому ничего не заменено. Проверьте и попробуйте снова.",
  "The app does not know this shell's startup file. Add the line yourself.":
    "Приложение не знает файл запуска этой оболочки. Добавьте строку сами.",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} уже существует и не изменён. Добавьте строку сами.",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "{path} не удалось прочитать полностью, поэтому приложение его не изменило. Добавьте строку сами.",
  "Could not change {path} ({error}). Add the line yourself.":
    "Не удалось изменить {path} ({error}). Добавьте строку сами.",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "Команда удалена, но строку в {path} убрать не удалось ({error}). Удалите строку с пометкой Added by SpecWithCode сами.",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "Команда удалена, но {folder} всё ещё в вашем пользовательском PATH. Уберите его сами в переменных среды.",
  "Could not read your user PATH.": "Не удалось прочитать ваш пользовательский PATH.",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "Не удалось обновить ваш пользовательский PATH. Добавьте в него {folder} сами.",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "Ваш пользовательский PATH изменился, пока приложение его обновляло. Ничего не изменено; попробуйте снова.",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "Путь к AppImage нельзя записать в команду. Переместите AppImage в папку с простым путём и откройте его оттуда.",
  "Could not write {path} ({error}).": "Не удалось записать {path} ({error}).",
  "until you stop it": "пока вы не остановите",
  "renews by itself": "продлевается само",
  "{from} can now start work on {to}": "{from} теперь может запускать работу на {to}",
  "Could not allow {machine}": "Не удалось разрешить {machine}",
  "1 running thread stops at {time}.": "1 работающий поток остановится в {time}.",
  "{count} running threads stop at {time}.": "Работающие потоки ({count}) остановятся в {time}.",
  "Its access ran out {date}.": "Доступ истёк {date}.",
  "Its access ran out.": "Доступ истёк.",
  "Time limit ended {date}.": "Срок закончился {date}.",
  "Stopped {date}.": "Остановлено {date}.",
  "Stopped.": "Остановлено.",
  "{there} stopped it.": "{there} остановил это.",
  "{there} has not allowed it yet.": "{there} ещё не разрешил это.",
  "Allow…": "Разрешить…",
  "Set up…": "Настроить…",
  "Change…": "Изменить…",
  "Allow {there} to start work here for": "Разрешить {there} начинать работу здесь на",
  "More for {machine}": "Ещё для {machine}",
  "Hide connection details": "Скрыть сведения о подключении",
  "Let {thereLabel} start work here": "Разрешить {thereLabel} начинать работу здесь",
  "Allow {there} to start work here": "Разрешить {there} начинать работу здесь",
  "Stop {there} starting work here": "Запретить {there} начинать работу здесь",
  "Allow {there} again to start work here": "Снова разрешить {there} начинать работу здесь",
  Advisor: "Советник",
  "Let threads ask a stronger model": "Разрешить тредам спрашивать более сильную модель",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "Тред может попросить более сильную модель проверить свой подход и продолжить работу. Каждая консультация расходует лимит модели-советника.",
  advisor: "советник",
  "Advisor model": "Модель-советник",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "Собственный советник Claude может быть той же моделью, что и тред. Сводка всегда уходит другой модели, следующей в порядке.",
  "advisor model": "модель-советник",
  "Use the default advisor order": "Использовать порядок советников по умолчанию",
  "The Complex track": "Трек Complex",
  "Advisor: {model}": "Advisor: {model}",
  "Advisor: {model}, same model as this thread":
    "Advisor: {model}, та же модель, что у этого треда",
  "Past {limit} tokens: {model}": "Больше {limit} токенов: {model}",
  "No model can advise this thread right now.":
    "Сейчас ни одна модель не может консультировать этот тред.",
  "Claude's own advisor setting answered here: {model}":
    "Здесь ответила собственная настройка advisor в Claude: {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "В тредах Claude встроенный советник Claude перечитывает весь разговор при каждой консультации. Советник Fable оплачивается кредитами использования Claude.",
  "Claude's own advisor": "собственный советник Claude",
  "Context limit for Claude's advisor": "Лимит контекста для советника Claude",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "Если контекст больше этого числа токенов, тред Claude отправляет сжатую сводку.",
  "context limit": "лимит контекста",
  tokens: "токенов",
  "Consults per run": "Консультаций за запуск",
  "Further consults in the same run are refused.":
    "Следующие консультации в том же запуске отклоняются.",
  "consults per run": "консультаций за запуск",
  "Brief size": "Размер сводки",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "Максимум, который консультация отправляет советнику. Старые действия отбрасываются первыми.",
  "brief size": "размер сводки",
  "Asking the advisor": "Запрашиваю совет",
  "Asked the advisor": "Совет запрошен",
  "Did not ask the advisor": "Совет не запрошен",
  "The advisor gave no advice": "Советник не дал совета",
  "Advisor unavailable": "Советник недоступен",
  "Claude built-in": "Встроенный в Claude",
  "The advisor is still working. Its advice arrives as a new message.":
    "Советник ещё работает. Совет придёт новым сообщением.",
  "Still working": "Ещё работает",
  "{count} left this run": "Осталось в этом запуске: {count}",
  "Advice applied (hidden by Claude)": "Совет учтён (скрыт Claude)",
  "Advisor consult": "Консультация советника",
  "Follow project (on)": "Как в проекте (вкл.)",
  "Follow project (off)": "Как в проекте (выкл.)",
  "Lets this thread ask a stronger model to check its work.":
    "Позволяет этому треду просить более сильную модель проверить работу.",
  "Has a model from another family review this thread's work when its feature is finished.":
    "Когда функция в этом треде готова, работу треда проверяет модель другого семейства.",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "Удалять worktree, чаты которых решены или в архиве и неактивны столько дней. Ветки и история чатов сохраняются.",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "Удалять worktree, пул-реквест которых смержен, а коммиты вошли в основную ветку, или закрыт без слияния, а все коммиты отправлены, после 2 дней без активности. Чат, который работает или ждёт ответа, всегда сохраняет папку. Ветка остаётся, поэтому открытый заново чат получает папку обратно. Также удаляет чистые отправленные worktree, которые агенты создали без чата, когда их пул-реквест смержен или закрыт и они простаивают сутки.",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "Удалять worktree решённых или архивных чатов, в ветке которых нет коммитов сверх основной ветки, после 2 дней без активности.",
  "What cleanup would remove": "Что удалит очистка",
  "Chat worktrees and leftover downloads": "Worktree чатов и остатки загрузок",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "Показывает, что очистка удалит, что оставит и почему. Проверка спрашивает Git-хостинг о каждой завершённой папке, поэтому запускается только по кнопке «Проверить».",
  Check: "Проверить",
  "Clean up now": "Очистить сейчас",
  "Cleaning up…": "Очистка…",
  "Would be removed": "Будет удалено",
  Kept: "Остаётся",
  "At least {size} would be freed.": "Освободится не меньше {size}.",
  "Dependency folders are left out: their files are shared with the package store.":
    "Папки зависимостей не учитываются: их файлы общие с хранилищем пакетов.",
  "Some folders could not be fully checked.": "Некоторые папки не удалось полностью проверить.",
  "size unknown": "размер неизвестен",
  "Leftover files of stopped downloads": "Остатки прерванных загрузок",
  "Nothing to remove right now.": "Сейчас удалять нечего.",
  "Nothing was removed.": "Ничего не удалено.",
  "Removed 1 folder, at least {size}.": "Удалена 1 папка, не меньше {size}.",
  "Removed {count} folders, at least {size}.": "Удалено папок: {count}, не меньше {size}.",
  "The check could not finish.": "Проверку не удалось завершить.",
  "This connection cannot change this machine's storage.":
    "Это подключение не может менять хранилище этой машины.",
  "Delete worktrees of resolved chats": "Удалять worktree решённых чатов",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "Удаляет worktree решённого или архивного чата после 2 дней без активности, когда всё в нём закоммичено и отправлено, включая проверенные игнорируемые Git артефакты сборки (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). Если в проекте включена автоматическая очистка worktree, в сохранённых завершённых worktree неактивные игнорируемые Git каталоги node_modules всё равно очищаются после 2 дней без активности (при повторном открытии переустановите зависимости). Ветка остаётся, поэтому открытый заново чат получает папку обратно.",
  "Its pull request merged.": "Его пул-реквест смержен.",
  "Its pull request closed and every commit is on the remote.":
    "Его пул-реквест закрыт, и все коммиты есть на удалённом репозитории.",
  "Its chats are resolved or archived and everything is pushed.":
    "Его чаты решены или в архиве, и всё отправлено.",
  "Its chat was deleted.": "Его чат удалён.",
  "Its chats are resolved or archived and it has been inactive.":
    "Его чаты решены или в архиве, и он давно не используется.",
  "Its branch has no commits of its own.": "В его ветке нет своих коммитов.",
  "Leftover files of stopped downloads.": "Остатки прерванных загрузок.",
  "Work in it has not finished.": "Работа в нём не закончена.",
  "A chat that is still open works in it or near it.":
    "Ещё открытый чат работает в нём или рядом с ним.",
  "It was used less than 2 days ago.": "Им пользовались меньше 2 дней назад.",
  "It has uncommitted changes.": "В нём есть незакоммиченные изменения.",
  "It has files Git does not track.": "В нём есть файлы, которые Git не отслеживает.",
  "It has commits that exist only on this machine.":
    "В нём есть коммиты, которые есть только на этой машине.",
  "A stash was made on its branch.": "В его ветке есть stash.",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "В нём есть игнорируемые файлы вне проверенных артефактов сборки (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo), в которых могут быть данные.",
  "It holds more media than is copied automatically.":
    "В нём больше медиафайлов, чем копируется автоматически.",
  "Something is working in it, or it is locked.": "В нём что-то работает, или он заблокирован.",
  "Its Git registration is broken. Check it by hand.":
    "Его регистрация в Git сломана. Проверьте её вручную.",
  "Another repository or hidden changes sit inside it.":
    "Внутри есть другой репозиторий или скрытые изменения.",
  "No cleanup rule covers it.": "Ни одно правило очистки его не касается.",
  "It could not be fully checked, so it is kept.":
    "Его не удалось проверить полностью, поэтому он оставлен.",
  "Installed, but it does not start": "Установлен, но не запускается",
  "Install {agent} on {machine} with this command:":
    "Установите {agent} на {machine} этой командой:",
  "Run its installer again:": "Запустите его установщик ещё раз:",
  "Install {agent} on {machine} from its own site.": "Установите {agent} на {machine} с его сайта.",
  "Open its install guide": "Открыть руководство по установке",
  "Run in terminal": "Запустить в терминале",
  "Waiting for the install. This page updates by itself.":
    "Ждём установку. Эта страница обновится сама.",
  "After it installs, choose Check again.": "После установки выберите «Проверить снова».",
  "Switching…": "Переключаем…",
  "Link {machine} to this project…": "Связать {machine} с этим проектом…",
  "Link {machine} to this project": "Связать {machine} с этим проектом",
  "Link {machine}": "Связать {machine}",
  "Review each finished increment automatically":
    "Автоматически проверять каждый готовый инкремент",
  "Review each finished increment": "Проверять каждый готовый инкремент",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Когда запущенный вами тред завершается и все задачи его инкремента выполнены или пропущены, модель из другого семейства проверяет работу в новом треде, один раз на инкремент. Действует для проектов этой машины, если проект не задал своё. Проверки, которые просите вы или агент, и проверка при закрытии инкремента идут в любом случае.",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Когда запущенный вами тред завершается и все задачи его инкремента выполнены или пропущены, модель из другого семейства проверяет работу в новом треде, один раз на инкремент. Действует только для этого проекта. Проверки, которые просите вы или агент, и проверка при закрытии инкремента идут в любом случае.",
  "Nothing on {machine} is replaced without asking.":
    "На {machine} ничего не заменяется без вопроса.",
  "the other machine": "другой машине",
  "Link with a project on another machine": "Связать с проектом на другой машине",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "На других подключённых машинах нет проектов. Сначала добавьте папку на той машине, затем свяжите её здесь.",
  "{project} on {machine}": "{project} на {machine}",
  "Not a copy:": "Не копия:",
  "Compared when you review the link.": "Сравнение при проверке связи.",
  "Reading folders…": "Чтение папок…",
  "Other projects ({count})": "Другие проекты ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "Судя по папкам, это не копии {project}. Выбирайте только если это переименованная или заново клонированная копия.",
  "Review link": "Проверить связь",
  "1 device waiting": "1 устройство ждёт",
  "A Linux computer": "Компьютер Linux",
  "A Mac": "Mac",
  "A Windows PC": "ПК с Windows",
  "A computer": "Компьютер",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "Устройство не может одобрить само себя. Введите этот код на другом устройстве или на машине.",
  "A new device wants to use {machine}": "Новое устройство хочет использовать {machine}",
  "{count} devices want to use {machine}":
    "Устройств, которые хотят использовать {machine}: {count}",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "У каждого свой код. Введите код с того устройства, которое хотите разрешить.",
  "Type the code shown on the device you want to allow":
    "Введите код с устройства, которое хотите разрешить",
  "Allowed {device}. It can now use {machine}.":
    "{device} разрешено. Теперь оно может использовать {machine}.",
  "ID {id}": "ID {id}",
  "Deny {device}": "Отклонить {device}",
  "Signed in to SpecWithCode Connect as {account}":
    "Вход в SpecWithCode Connect выполнен как {account}",
  "Signed in to your SpecWithCode Connect account":
    "Вход выполнен в ваш аккаунт SpecWithCode Connect",
  "Paired through {hub}": "Подключено через {hub}",
  "Paired through another of your machines": "Подключено через другую вашу машину",
  "Waiting for approval": "Ожидают разрешения",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "ID этого устройства: {id}. Машина показывает тот же ID рядом с ним.",
  "Open SpecWithCode on each machine below and type its code:":
    "Откройте SpecWithCode на каждой машине ниже и введите её код:",
  "This device connects on its own once a machine allows it.":
    "Это устройство подключится само, как только одна из машин его разрешит.",
  "A phone": "Телефон",
  "A tablet": "Планшет",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "Разрешить {coordinatorLabel} запускать работу на {hereLabel}?",
  "Allowing…": "Разрешаем…",
  "An Android phone": "Телефон Android",
  "An Android tablet": "Планшет Android",
  "An iPad": "iPad",
  "An iPhone": "iPhone",
  "Approve this device on the machine.": "Одобрите это устройство на машине.",
  "Approved {date} by {approver}": "Одобрено {date} ({approver})",
  "Checking devices…": "Проверка устройств…",
  "Could not reach this machine.": "Не удалось связаться с этой машиной.",
  "Could not reach this machine. Try again.":
    "Не удалось связаться с этой машиной. Попробуйте ещё раз.",
  "Could not remove {device}": "Не удалось удалить устройство {device}",
  "Could not repair the list": "Не удалось восстановить список",
  "Could not save the list": "Не удалось сохранить список",
  "Could not turn that device away": "Не удалось отклонить это устройство",
  "Deny turns it away for a day.": "«Отклонить» не пускает его сутки.",
  "Devices that can use this machine": "Устройства, которые могут использовать эту машину",
  "First seen {date}": "Впервые замечено {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "Оно также получает ключ к этой машине на год: терминалы, файлы, настройки и входы, а также доступ, обновления и навыки. Ограничения проектов продолжают действовать.",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "Оно сразу перестаёт использовать {machine}. Чтобы снова получить доступ, оно запросит его с новым кодом.",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "Его приложение одобрено здесь по коду, поэтому оно может открывать эту машину. Агенты этой машины теперь могут запускать работу на {label}; его агенты не могут работать здесь, пока вы не разрешите это в «Настройки > Машины». Чтобы открыть {label} из этого приложения, один раз введите на {label} код, показанный здесь.",
  "Kept by the update": "Сохранено при обновлении",
  "Kept by the update. Check this list.": "Сохранено при обновлении. Проверьте этот список.",
  Later: "Позже",
  "New device approved on {machine} by {approver}":
    "Новое устройство одобрено на {machine} ({approver})",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "Нет устройства, которое ждёт с этим кодом. Проверьте код на устройстве, которое запросило доступ к {machine}.",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "Других устройств пока нет. Телефон или компьютер, вошедший в SpecWithCode Connect, сначала запрашивает доступ здесь, с кодом.",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "Сами по себе не отправляются. Каждая передача секретов сначала спрашивает разрешения, и эта карточка появляется на машине, которая запрашивает, а не на этой.",
  "Open SpecWithCode on {machine} and type this code:":
    "Откройте SpecWithCode на {machine} и введите этот код:",
  "Remove {device}?": "Удалить устройство {device}?",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "Снова войдите в SpecWithCode Connect на этом устройстве, чтобы запросить одобрение у {machine}.",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "Список устройств на {machine} повреждён, поэтому другие устройства не допускаются, пока его не восстановят. Восстановление создаёт пустой список; затем устройства снова запрашивают доступ с кодом.",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "Список устройств на {machine} повреждён. Откройте SpecWithCode на {machine}, чтобы восстановить его.",
  "The list is right": "Список верный",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "Эти устройства работали во время обновления на {machine}, поэтому они сохранены. Удалите те, которые вы не знаете.",
  "This device connects on its own once {machine} allows it.":
    "Это устройство подключится само, как только {machine} его разрешит.",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "Эта машина пока не умеет проверять новые устройства. Откройте на ней SpecWithCode и обновите.",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "Эта машина пока не спрашивает, прежде чем подключаются новые устройства. Обновите её, чтобы выбирать, какие устройства могут её использовать.",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "Слишком много неверных кодов. Введите код прямо на {machine} или подождите 10 минут.",
  "Try again.": "Попробуйте ещё раз.",
  "Turning away…": "Отклоняем…",
  "6 characters": "6 символов",
  "Type the code shown on {device}": "Введите код, который показывает {device}",
  "another device": "другое устройство",
  "the update": "обновление",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} получает ключ к {hereLabel} на год: терминалы, файлы, настройки и входы, а также доступ, обновления и навыки. Его работа ограничена: {cap}. Ограничения проектов продолжают действовать. Каждая передача секретов сначала спрашивает разрешения на {coordinatorLabel}.",
  "{count} devices waiting": "Устройств в ожидании: {count}",
  "{device} can now use {machine}": "{device} теперь может использовать {machine}",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} запрашивает доступ. Вход в SpecWithCode Connect выполнен как {account}.",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} запрашивает доступ. Вход выполнен в ваш аккаунт SpecWithCode Connect.",
  "{device} is waiting to use {machine}.": "{device} ждёт доступа к {machine}.",
  "{label} joined": "Подключено: {label}",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} больше не пускает это устройство. Одобрите его снова в SpecWithCode на {machine}.",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "Если нажать «Разрешить», приложение SpecWithCode на устройстве, с которого пришёл запрос, сможет открыть {machine} и пользоваться там чатами и запущенной из них работой, терминалами, файлами, настройками и входами в аккаунты, а также одобрять и удалять другие устройства. Пускать ли сюда агентов другой машины, решается отдельно.",
  "Asked at {time}": "Запрос в {time}",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "Имя устройство выбирает само. Доказывает, что это устройство перед вами, только код, поэтому разрешайте лишь код, который видите на нём.",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "Слишком много устройств ждут одобрения на {machine}. Попробуйте через несколько минут.",
  "{device} is asking. It was paired through another of your machines.":
    "{device} запрашивает доступ. Оно подключено через другую вашу машину.",
  "{device} is asking. It was paired through {hub}.":
    "{device} запрашивает доступ. Оно подключено через {hub}.",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} отклонила это устройство. Запросите снова завтра или одобрите его в SpecWithCode на {machine}.",
  "Different machine at address": "По адресу другой компьютер",
  "{machine}'s address now answers as a different SpecWithCode":
    "По адресу {machine} теперь отвечает другой SpecWithCode",
  "This host's address now answers as a different SpecWithCode":
    "По адресу этого хоста теперь отвечает другой SpecWithCode",
  "Open Settings > Machines to fix it.": "Откройте Настройки > Машины, чтобы это исправить.",
  "Resolved history from {machines} could not be loaded.":
    "Не удалось загрузить завершённую историю с {machines}.",
  "Resolved history from another machine could not be loaded.":
    "Не удалось загрузить завершённую историю с другого компьютера.",
  "Set up for {project} on {machine}": "Настройка для {project} на {machine}",
  "Unavailable machine": "Компьютер недоступен",
  "No machines": "Нет компьютеров",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "У каждого компьютера свой набор. Изменения здесь касаются только {machine}.",
  "Not on {machine}": "Нет на {machine}",
  "Needs sign-in": "Нужен вход",
  "Update available {version}": "Доступно обновление {version}",
  "Built into the agent": "Встроены в агента",
  "Read {time}, scan incomplete": "Прочитано в {time}, проверка неполная",
  "Read {time}": "Прочитано в {time}",
  "Offline, not read": "Не в сети, не прочитано",
  "No project there, not read": "Там нет проекта, не прочитано",
  "Could not be read": "Не удалось прочитать",
  "copies differ": "копии различаются",
  "Across machines": "По всем компьютерам",
  "No skills reported in these reads.": "В этих чтениях навыки не найдены.",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "Показаны первые 32 компьютера. Остальные смотрите в разделе «Подключения».",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "Не удалось обновить список компьютеров. Показанные компьютеры могут быть устаревшими.",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "Они поставляются с агентом или его аккаунтом. Показаны, чтобы было видно, что он загружает; установить, выключить или изменить их здесь нельзя.",
  "{agent}: no skills installed on {machine}": "{agent}: на {machine} нет установленных навыков",
  "This project has no folder on {machine}. Pick another machine above.":
    "У этого проекта нет папки на {machine}. Выберите другой компьютер выше.",
  "Nothing is installed on {machine} yet.": "На {machine} пока ничего не установлено.",
  "Skills view": "Вид навыков",
  "You are on {machine}": "Вы на {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} не в сети. Настройки появятся, когда он снова подключится.",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "С этим входом можно смотреть настройки {machine}, но нельзя их менять.",
  "Needs permission to change files and run vskill here.":
    "Нужно разрешение менять файлы и запускать vskill здесь.",
  "Needs permission to change settings on this machine.":
    "Нужно разрешение менять настройки на этой машине.",
  "Loaded now": "Уже загружен",
  "Next message": "Со следующего сообщения",
  "Next session": "Со следующей сессии",
  "Update available": "Есть обновление",
  "Changed at source": "Изменён в источнике",
  "Not updated from here": "Отсюда не обновляется",
  "Needs GitHub sign-in": "Нужен вход в GitHub",
  "Name the repo as owner/repo or paste its GitHub link.":
    "Укажите репозиторий как owner/repo или вставьте ссылку на GitHub.",
  "Sign in to GitHub on {machine} to read {repo}":
    "Войдите в GitHub на {machine}, чтобы прочитать {repo}",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "Для аккаунта, вошедшего на {machine}, на GitHub нет {repo}.",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "GitHub ограничивает запросы с {machine}. Войдите там в GitHub или повторите позже.",
  "GitHub could not be reached from {machine}.": "Не удалось связаться с GitHub с {machine}.",
  "Installed {skill} {version}": "Установлен {skill} {version}",
  "Updated {skill} to {version}": "{skill} обновлён до {version}",
  "{skill} is already up to date": "{skill} уже актуален",
  "Skipped {skill}": "{skill} пропущен",
  "{skill} was not changed": "{skill} не изменён",
  "Search skills and notes": "Поиск навыков и заметок",
  "Search installed skills, connected repos and notes":
    "Искать в установленных навыках, подключённых репозиториях и заметках",
  "Installed on {machine}": "Установлено на {machine}",
  "No installed skill matches.": "Среди установленных навыков совпадений нет.",
  "Available in a connected repo": "Доступно в подключённом репозитории",
  "No skill in a connected repo matches.": "В подключённых репозиториях совпадений нет.",
  Private: "Приватный",
  Notes: "Заметки",
  "No Obsidian vault on {machine}.": "На {machine} нет хранилища Obsidian.",
  "No note matches.": "Совпадений в заметках нет.",
  "Open in Obsidian": "Открыть в Obsidian",
  "More notes may match. Narrow the search.": "Могут быть и другие заметки. Уточните запрос.",
  "Obsidian on {machine} did not open the note.": "Obsidian на {machine} не открыл заметку.",
  "When each agent has it": "Когда навык появится у каждого агента",
  "Versions and updates": "Версии и обновления",
  "Update all ({count})": "Обновить все ({count})",
  "No skill on {machine} records a source yet.":
    "На {machine} пока нет навыков с записанным источником.",
  "Skill repos": "Репозитории навыков",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "Подключены только на {machine}. Приватный репозиторий читается через вход в GitHub на {machine} и никогда не отправляется в реестр.",
  "Skill repo": "Репозиторий навыков",
  "owner/repo or a GitHub link": "owner/repo или ссылка на GitHub",
  Suggested: "Рекомендуем",
  "Connect {repo}": "Подключить {repo}",
  Public: "Публичный",
  "Skills: {count}": "Навыков: {count}",
  "No skills found in this repo.": "В этом репозитории навыков не найдено.",
  "This repo holds more skills than are listed here.":
    "В этом репозитории больше навыков, чем показано здесь.",
  "Agent access": "Доступ агентов",
  "MCP servers": "MCP-серверы",
  "Preview and recording": "Предпросмотр и запись",
  "Integrations sections": "Разделы интеграций",
  "Set up on {machine}": "Настройка на {machine}",
  "Only in this app window": "Только в этом окне приложения",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "Хранится в приложении на этом компьютере. У других компьютеров и телефона свои настройки.",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "Настройки появятся, когда компьютер снова подключится. Чтобы настроить другой, выберите его выше.",
  "Needs an app update": "Нужно обновить приложение",
  "No permission": "Нет доступа",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "Агенты работают в вашем Chrome с выполненным входом через расширение SpecWithCode. У него своя страница настроек.",
  "Open Chrome settings": "Открыть настройки Chrome",
  "Manage hosts": "Управлять хостами",
  "Manage profiles": "Управлять профилями",
  "Profiles: {count}": "Профили: {count}",
  "Device hosts: {count}": "Хосты устройств: {count}",
  "Let this machine continue a coordinator": "Разрешить этой машине продолжать работу координатора",
  "Separate project · also on {machine}": "Отдельный проект · также на {machine}",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "На {machine} этот репозиторий добавлен как отдельный проект. Свяжите их из меню проекта, чтобы у них были общие координатор, план и память.",
  "No other machine has this project.": "Ни на одной другой машине нет этого проекта.",
  "Connect to see its state": "Подключитесь, чтобы увидеть состояние",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "Приложение не видит эту машину, поэтому не может сказать, что она делает для этого проекта.",
  "Continue here": "Продолжить здесь",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} есть на {machine}. Координатор остаётся на {main}.",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "На {machine} этот репозиторий добавлен как отдельный проект, его координатор на {main}. Ничего не связано.",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "На {machine} этот репозиторий добавлен как отдельный проект. Ничего не связано.",
  "Continue the coordinator on {machine}": "Продолжить работу координатора на {machine}",
  "{project} on your machines": "{project} на ваших машинах",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "Отдельный проект: на {machine} этот репозиторий добавлен самостоятельно, со своим координатором, тредами и памятью.",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "Выберите машину, чтобы увидеть её треды и файлы. Ничего не переносится, пока вы не запустите синхронизацию или передачу.",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "Это отдельные проекты для этого репозитория, у каждого свой координатор, свои треды и своя память. Любой из них всё равно можно открыть и написать в него.",
  "Connect…": "Подключить…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "Проект на {machine} станет частью этого. Координатор остаётся на месте, треды и файлы тоже останутся на своих местах. Сначала вы подтвердите, от чего откажется {machine}.",
  "Work on {machine}": "Работа на {machine}",
  "Continue in the folder already there": "Продолжить в папке, которая там уже есть",
  "Other machine": "Другая машина",
  "{project} was not found on another machine.": "{project} на другой машине не найден.",
  "Preparing the machine that keeps its coordinator…":
    "Подготовка машины, на которой остаётся координатор…",
  "Joining the other machine…": "Присоединение другой машины…",
  "Copying notes and listing both machines…":
    "Копирование заметок и добавление обеих машин в список…",
  "Reading both machines…": "Чтение обеих машин…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "Координатор не может продолжить работу на {machine}: там этот репозиторий добавлен как отдельный проект. Сначала свяжите его.",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "Продолжает в папке, уже сохранённой там, которая обновляется из origin. Всегда переносит туда координатора.",
  "Not available: that machine already has the coordinator.":
    "Недоступно: координатор уже на этой машине.",
  "Not available: it would move the coordinator into a separate project.":
    "Недоступно: координатор перешёл бы в отдельный проект.",
  "On {machine}. Not on this device.": "На {machine}. На этом устройстве нет.",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "Эта машина ещё не подтвердила, где координатор. Переподключите её, чтобы отправлять сообщения.",
  "Separate project": "Отдельный проект",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "С {source}. На {machine} этот репозиторий добавлен как отдельный проект (координатор на {main}).",
  "From {source}. {machine} has this repository as a separate project.":
    "С {source}. На {machine} этот репозиторий добавлен как отдельный проект.",
  "From {source}. The coordinator continues on {machine}.":
    "С {source}. Координатор продолжит работу на {machine}.",
  "From {source}. The coordinator continues on the machine you choose.":
    "С {source}. Координатор продолжит работу на выбранной машине.",
  "From {source}. The coordinator stays on {main}.": "С {source}. Координатор остаётся на {main}.",
  "From {source}.": "С {source}.",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "В папку на {machine} попадут только файлы. Координатор этого проекта остаётся на {main}. Чтобы это был один проект, свяжите {source} с ним через меню машин.",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "В папку на {machine} попадут только файлы. Координатор этого проекта не меняется. Чтобы это был один проект, свяжите {source} с ним через меню машин.",
  "The coordinator stays where it is.": "Координатор остаётся на месте.",
  "Finishing the move…": "Завершаем перенос…",
  "This window cannot open {machine}": "Это окно не может открыть {machine}",
  "Offline · last seen {time}": "Не в сети · последняя активность: {time}",
  "this project": "этот проект",
  Send: "Отправить",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} ещё не подтвердила, где координатор. Переподключите эту машину, чтобы отправлять сообщения.",
  "Coordinator conversations": "Разговоры координатора",
  Threads: "Треды",
  "another machine": "другая машина",
  "Coordinator on {machine}": "Координатор на {machine}",
  "On {here} and {machines}": "На {here} и {machines}",
  "On {machines} and {last}": "На {machines} и {last}",
  "On {coordinator} (coordinator) and {last}": "На {coordinator} (координатор) и {last}",
  "On {coordinator} (coordinator), {machines} and {last}":
    "На {coordinator} (координатор), {machines} и {last}",
  "Connect {machine}": "Подключить {machine}",
  "Project on another machine": "Проект на другой машине",
  "Not reachable from here": "Недоступно отсюда",
  "Sign in to reach {machine}": "Войдите, чтобы открыть {machine}",
  "Can't reach {machine} from this window": "{machine} недоступен из этого окна",
  "Signed out of SpecWithCode Connect": "Вы вышли из SpecWithCode Connect",
  "This machine is not affected.": "Этот компьютер работает как обычно.",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "Нужен вход. Войдите в SpecWithCode Connect, чтобы открыть его из этого окна",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "Войдите в SpecWithCode Connect, чтобы открыть его из этого окна.",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "Это окно подключается к нему через SpecWithCode Connect, а вход не выполнен. Войдите, чтобы снова подключиться.",
  "{machines} can't be reached from this window until you sign in.":
    "{machines}: недоступно из этого окна, пока вы не войдёте.",
  "Still connected: {machines}.": "Подключены: {machines}.",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "Некоторые ваши компьютеры недоступны из этого окна, пока вы не войдёте. Этот компьютер работает как обычно.",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} работает, но это окно не подключится к нему, пока вы не войдёте.",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} работают, но это окно не подключится к ним, пока вы не войдёте.",
  "Sign in to reach this machine": "Войдите, чтобы подключиться к этому компьютеру",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Профили и история Chrome и Safari",
  Mail: "Почта",
  Messages: "Сообщения",
  "Photos library": "Медиатека Фото",
  "Time Machine backups": "Резервные копии Time Machine",
  "Other apps' data": "Данные других приложений",
  "Screen Recording": "Запись экрана",
  Accessibility: "Универсальный доступ",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "Каждый агент на {machine}, в любом проекте и с любым провайдером, получает это, пока вы не выключите его в Системных настройках.",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "Настройка работает и без Connect, его можно добавить позже в Настройки > Машины.",
  "Each row has its own button. Change any of it later in Settings.":
    "У каждой строки своя кнопка. Любую можно изменить позже в настройках.",
  "Continue changes nothing.": "«Продолжить» ничего не меняет.",
  "On {machines}.": "На {machines}.",
  "Full access: agents edit and run without asking each time.":
    "Полный доступ: агенты редактируют и запускают, не спрашивая каждый раз.",
  "What it allows": "Что это разрешает",
  "New chats start with Full access.": "Новые чаты начинаются с полным доступом.",
  "New chats stay Supervised.": "Новые чаты остаются под присмотром.",
  "New chats keep their current access.": "Новые чаты сохраняют текущий доступ.",
  "Change it in Settings > General.": "Изменить можно в Настройки > Общие.",
  "Files and commands": "Файлы и команды",
  "Not changed": "Без изменений",
  Change: "Изменить",
  "Checking Chrome…": "Проверяем Chrome…",
  "{machine} is offline.": "{machine} не в сети.",
  "Turned off by your team's rules.": "Отключено правилами вашей команды.",
  "This window cannot pair a browser with {machine}.":
    "Из этого окна нельзя связать браузер с {machine}.",
  "Chrome is not installed on {machine}.": "Chrome не установлен на {machine}.",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} просит использовать этот Chrome для своих тредов.",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} просит использовать этот Chrome для своих тредов. Это окно не может ответить: ответьте в Настройки > Chrome, где можно изменить доступ.",
  "Paired, not answering. Open Chrome, or reconnect.":
    "Связан, но не отвечает. Откройте Chrome или переподключите.",
  "{profiles}: an older extension.": "{profiles}: устаревшее расширение.",
  "Update the extension": "Обновить расширение",
  "{profiles}: not from the Chrome Web Store.": "{profiles}: не из Chrome Web Store.",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles}: дайте ему имя, по которому агенты его отличат.",
  "Paired: {names}": "Связано: {names}",
  "Pair another profile": "Связать ещё один профиль",
  "Your browser": "Ваш браузер",
  "That did not go through. Try again.": "Не получилось. Попробуйте ещё раз.",
  "Screen Recording and Accessibility are allowed.":
    "Запись экрана и Универсальный доступ разрешены.",
  "Partly allowed: {missing} is still off.": "Разрешено частично. Осталось включить: {missing}.",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "Нужно перезапустить: macOS применяет «Запись экрана» после повторного запуска SpecWithCode.",
  "Could not check the Mac's permissions.": "Не удалось проверить разрешения Mac.",
  "Agents see the screen and click and type in any app.":
    "Агенты видят экран, нажимают и печатают в любом приложении.",
  "Mac apps": "Приложения Mac",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "Агенты используют только те профили Chrome, которые вы связали, и только пока они связаны.",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "Они работают в открытом браузере, в синей группе вкладок, из которой можно вытащить вкладку. Они никогда не читают файлы Chrome на диске, которые полный доступ к диску открыл бы всем агентам.",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "SpecWithCode читает названия профилей Chrome, чтобы показать этот список.",
  "Pick the profile where the accounts agents need are signed in.":
    "Выберите профиль, в котором выполнен вход в нужные агентам аккаунты.",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "Одного профиля достаточно, если в нём выполнен вход во всё, что нужно агентам. Свяжите второй для рабочего аккаунта или аккаунтов другого бренда. Инструменты браузера никогда не доберутся до профиля, который вы не связали.",
  "Agents use the profile you name.": "Агенты используют профиль, который вы назовёте.",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "Откроется в последнем использованном профиле Chrome. Чтобы связать другой, сначала переключитесь на него в Chrome.",
  "Anyone with this code can pair a browser with this computer.":
    "Любой, у кого есть этот код, может связать браузер с этим компьютером.",
  "Chrome profile": "Профиль Chrome",
  "Pick a profile above first.": "Сначала выберите профиль выше.",
  "Opens the store page in {profile}.": "Открывает страницу магазина в профиле {profile}.",
  "Opens the store page in Chrome.": "Открывает страницу магазина в Chrome.",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "Вставьте его на странице расширения или нажмите его значок на панели Chrome и вставьте там.",
  "Waiting for Chrome…": "Ждём Chrome…",
  "The pairing code could not be read. Try again.":
    "Не удалось прочитать код связывания. Попробуйте ещё раз.",
  "The code could not be copied. Press Show instead.":
    "Не удалось скопировать код. Нажмите «Показать».",
  "Developer: allow copies not from the Chrome Web Store":
    "Для разработчиков: разрешить копии не из Chrome Web Store",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "Выключено: к {machine} может подключиться только SpecWithCode Browser из Chrome Web Store. Включено: может подключиться и любое другое расширение, например копия, загруженная вручную в chrome://extensions, но по-прежнему только с кодом связывания, и она помечается как не из Chrome Web Store. Выключение отключает эти копии.",
  "Give it a name agents can tell apart": "Дайте ему имя, по которому агенты его отличат",
  "What agents can use on this {machine}": "Что агенты могут использовать на этом {machine}",
  "What agents can use": "Что могут использовать агенты",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Он нужен для некоторых задач: показать профили Chrome, прочитать Почту или Сообщения, искать в истории Safari или работать с файлами другого приложения. macOS блокирует это для всех приложений, пока вы не разрешите.",
  "What it unlocks": "Что это открывает",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Инструкция, спрятанная на веб-странице или в файле, может попросить агента прочитать вашу почту. Включайте, только если это нужно.",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "В Системные настройки › Конфиденциальность и безопасность › Полный доступ к диску включите",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "Здесь агенты работают под фоновой службой, поэтому macOS спрашивает о ней, а не о приложении. В Системные настройки › Конфиденциальность и безопасность › Полный доступ к диску добавьте",
  "How Full Disk Access works and how to turn it off":
    "Как работает полный доступ к диску и как его выключить",
  "Full Disk Access for agents: allowed, restart running threads":
    "Полный доступ к диску для агентов: разрешён, перезапустите работающие треды",
  "Full Disk Access for agents: allowed": "Полный доступ к диску для агентов: разрешён",
  "Full Disk Access for agents: could not be checked":
    "Полный доступ к диску для агентов: не удалось проверить",
  "Full Disk Access for agents: off": "Полный доступ к диску для агентов: выключен",
  "Privacy access": "Доступ к конфиденциальным данным",
  "Restart needed": "Нужен перезапуск",
  Optional: "Необязательно",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "Новые запуски агентов его получают. Треды, которые уже работали, получат его после перезапуска.",
  "Optional. Agents on": "Необязательно. Агенты на",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "не могут читать профили Chrome или Safari, Почту, Сообщения, Заметки и данные других приложений.",
  "What this allows": "Что это разрешает",
  "Open System Settings": "Открыть Системные настройки",
  "Open SpecWithCode on": "Откройте SpecWithCode на",
  "to allow it there.": "и разрешите там.",
  "Full Disk Access for agents (optional)": "Полный доступ к диску для агентов (необязательно)",
  "Already allowed on this Mac.": "На этом Mac уже разрешено.",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "Это можно пропустить. Это есть и в Настройки › Машины, а агенты спросят, когда задаче это понадобится.",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "Используйте claude, codex и specweave и в Терминале. Добавляет один помеченный блок в файл запуска оболочки; выключить можно в любой момент в Настройки > Общие.",
  "Your Connect sign-in ends at {time}": "Вход в Connect закончится в {time}",
  "Sign in again to keep reaching {machines} from this window.":
    "Войдите снова, чтобы и дальше открывать {machines} из этого окна.",
  "Sign in again now": "Войти снова сейчас",
  "SpecWithCode Connect did not accept this sign-in": "SpecWithCode Connect не принял этот вход",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "Войдите снова, чтобы открывать свои машины через SpecWithCode Connect.",
  "Sign in again": "Войти снова",
  first: "первая",
  "None of the ready agents runs a model on this list.":
    "Ни один из готовых агентов не использует модель из этого списка.",
  "No reviewer yet.": "Проверяющего пока нет.",
  "A review needs a model from a second family, such as {first} or {second}.":
    "Для проверки нужна модель другого семейства, например {first} или {second}.",
  "Add one": "Добавить",
  "+{n} more": "ещё {n}",
  "Ready once an agent is signed in.": "Будет готово, когда агент войдёт в систему.",
  // 1398: the first feature guide and its offer.
  "Your first feature": "Ваша первая функция",
  "Turn SpecWeave on": "Включить SpecWeave",
  "Ask for it whole": "Попросить всё сразу",
  "Read the review": "Прочитать ревью",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "В этом проекте пока нет планов и доски. Включите SpecWeave.",
  "Show me": "Показать",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "Попросите всю функцию одним запросом. Ваши агенты спланируют её, сделают, проверят и закроют.",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "Попросите всю функцию одним запросом. Ваши агенты спланируют её, сделают и закроют.",
  "Write it for me": "Написать за меня",
  "Open the thread": "Открыть тред",
  Planning: "Планирование",
  "Working: {done} of {total} tasks": "В работе: {done} из {total} задач",
  "In review": "На ревью",
  "Fixing what the review found": "Исправляет найденное на ревью",
  "When the card is in Done, open it and read what the review found.":
    "Когда карточка окажется в «Готово», откройте её и прочитайте, что нашло ревью.",
  "Open the review": "Открыть ревью",
  Ship: "Можно выпускать",
  "Fix first": "Сначала исправить",
  "No verdict": "Без вердикта",
  "A reviewer": "Ревьюер",
  "Reviewed by {model}, the same family that built it.":
    "Проверено моделью {model} из того же семейства, что и сделала работу.",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "Ревью не запускалось. Для ревью нужна модель из второго семейства, например {codex} или {muse}.",
  "No review is recorded for this feature.": "Для этой функции не записано ни одного ревью.",
  "Skip this step": "Пропустить шаг",
  "Leave the guide": "Выйти из руководства",
  "Waiting on this step. The Board tab says what went wrong.":
    "Этот шаг ждёт. На вкладке «Доска» написано, что пошло не так.",
  "Waiting on this step. The coordinator's last message says why.":
    "Этот шаг ждёт. Причина в последнем сообщении координатора.",
  "That is the loop: plan, board, work, review, done.":
    "Вот и весь цикл: план, доска, работа, ревью, готово.",
  "Review finished features in all projects on this Mac":
    "Проверять готовые функции во всех проектах на этом Mac",
  "Each review uses the reviewer's plan.": "Каждое ревью расходует тариф ревьюера.",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "Включено для всех проектов на этом Mac. Каждое ревью расходует тариф ревьюера.",
  "Remove the sample project": "Удалить учебный проект",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "Удалить {name} из SpecWithCode? Папка и файлы останутся на диске.",
  "Build a first feature": "Сделайте первую функцию",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "Ваши агенты спланируют и сделают одну небольшую функцию, а другая модель её проверит, на ваших собственных тарифах.",
  "Try a first feature": "Попробовать",
  "Sign in an agent first": "Сначала подключите агента",
  "Continue your first feature": "Продолжите первую функцию",
  "Your sample project is where you left it.": "Учебный проект ждёт там, где вы остановились.",
  "Open it": "Открыть",
  "Dismiss Build a first feature": "Скрыть «Сделайте первую функцию»",
  "First feature guide": "Руководство по первой функции",
  "Automatic review is still on for the sample":
    "Автоматическое ревью в учебном проекте всё ещё включено",
  done: "готово",
  skipped: "пропущено",
  Reviews: "Ревью",
  "Removed {name}": "{name} удалён",
  "Its folder and files stay on disk.": "Папка и файлы остались на диске.",
  "The guide could not be updated. Try again.":
    "Не удалось обновить руководство. Попробуйте ещё раз.",
  "The setting was not saved. Try again.": "Настройка не сохранилась. Попробуйте ещё раз.",
  "The sample project was not removed. Try again.": "Учебный проект не удалён. Попробуйте ещё раз.",
  "Could not make the sample project": "Не удалось создать учебный проект",
  "The sample project has no first commit": "В учебном проекте нет первого коммита",
  "The sample project is ready": "Учебный проект готов",
  "It appears in the sidebar once this window catches up.":
    "Он появится на боковой панели, когда окно обновится.",
  "This connection cannot change the settings of this Mac.":
    "Это подключение не может менять настройки этого Mac.",
  "How much longer work takes with {setting}":
    "Насколько дольше идёт работа с настройкой «{setting}»",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "Работа может занять намного больше времени: в замерах проверенная работа шла по медиане в 2,6 раза дольше, чем та же работа до проверки (у половины запусков в 1,6–3,6 раза), потому что каждый раунд проверки и его исправления добавляют время.",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "Работа может занять больше времени: каждая консультация добавляет около 2 минут. В замерах треды с консультациями шли примерно в 1,1 раза дольше, а каждый десятый — в 1,4 раза дольше или больше.",
  "{count} not done": "Не завершено: {count}",
  "Project folder is {count} commit behind {branch}":
    "Папка проекта отстаёт от {branch} на {count} коммит",
  "Project folder is {count} commits behind {branch}":
    "Папка проекта отстаёт от {branch} на {count} коммитов",
  "Last fetched just now.": "Последнее получение: только что.",
  "Last fetched {age} ago.": "Последнее получение: {age} назад.",
  "From worktree {name}": "Из worktree {name}",
  "From {branch}": "Из {branch}",
  "From {branch}, fetched just now": "Из {branch}, получено только что",
  "From {branch}, fetched {age} ago": "Из {branch}, получено {age} назад",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "Это самая новая копия инкремента. Копия в папке проекта старее или отсутствует.",
  "This copy's files could not be read on this machine.":
    "Файлы этой копии не удалось прочитать на этом компьютере.",
  "Review stays here: no permitted reviewer on {machine}":
    "Ревью остаётся здесь: на {machine} нет разрешённого ревьюера",
  "Review stays here: update SpecWithCode on {machine}":
    "Ревью остаётся здесь: обновите SpecWithCode на {machine}",
  "Close. The code stays in Settings > Machines.": "Закрыть. Код останется в Настройки > Машины.",
  "Waiting for {machine}": "Ждём {machine}",
  "Waiting for machines to allow this device": "Ждём, пока машины разрешат это устройство",
  "Waiting to join": "Ожидает подключения",
  "Sign in or switch account": "Войти или сменить аккаунт",
  "Reinstall or update": "Переустановить или обновить",
  "Pick command": "Выбрать команду",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "Вход, похоже, истёк или отсутствует. Войдите снова, с этим аккаунтом или другим.",
  "The install looks broken. Reinstall or update it, then check again.":
    "Установка, похоже, повреждена. Переустановите или обновите, затем проверьте снова.",
  "The command could not be started. Pick the command to run, or reinstall.":
    "Не удалось запустить команду. Выберите команду или переустановите.",
  "Checked at {time}. Still not working.": "Проверено в {time}. Всё ещё не работает.",
  "Checked at {time}.": "Проверено в {time}.",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "Эта папка принадлежит одному сеансу терминала и исчезает, когда он закрывается. Приложение снова найдёт команду при следующей проверке.",
  Pending: "Ожидает",
  "Held on {machine}": "Удерживается на {machine}",
  "Waiting for confirmation": "Ожидает подтверждения",
  Resumed: "Возобновлён",
  "Resumed on {machine}": "Возобновлён на {machine}",
  "Ready on {machine}": "Готов на {machine}",
  Stayed: "Остался",
  "Not held yet": "Ещё не удержан",
  "Paused on {machine}, not sent yet": "Приостановлен на {machine}, ещё не отправлен",
  "{machine} has not answered yet": "{machine} ещё не ответила",
  "Sent at {time}. {machine} has not answered yet": "Отправлен в {time}. {machine} ещё не ответила",
  "Its interrupted run continues there": "Прерванный запуск продолжается там",
  "Idle. Installed on {machine}; nothing started":
    "Простаивает. Установлен на {machine}; ничего не запущено",
  "It stays on {machine}": "Остаётся на {machine}",
  "{target} did not accept it. It runs on {source} again":
    "{target} не приняла его. Он снова работает на {source}",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "Машины с тем же аккаунтом или с неизвестным расходом никогда не выбираются автоматически, и другой трек не используется.",
  "{track} track is out on every machine": "Трек {track} исчерпан на всех машинах",
  "1 thread stays on {machine}. Nothing moves.":
    "1 тред остаётся на {machine}. Ничего не переносится.",
  "{n} threads stay on {machine}. Nothing moves.":
    "Тредов остаётся на {machine}: {n}. Ничего не переносится.",
  "Next reset: {machine} at {time}": "Следующий сброс: {machine} в {time}",
  "Checked again then.": "Тогда проверим снова.",
  "Reset unknown": "Время сброса неизвестно",
  "No eligible sign-in reports when it resets.":
    "Ни один подходящий вход не сообщает, когда он сбросится.",
  "Threads finished": "Завершённые треды",
  Wait: "Ждать",
  "Open on {machine}": "Открыть на {machine}",
  "Resume here": "Возобновить здесь",
  "It is being sent now, so it was not released. Nothing changed.":
    "Он отправляется прямо сейчас, поэтому не был освобождён. Ничего не изменилось.",
  "Hand off progress": "Ход передачи",
  "This machine keeps no record of that hand off any more.":
    "На этой машине больше нет записи об этой передаче.",
  "All {n} on {machine}": "Все {n} на {machine}",
  "{f} of {n} finished": "Завершено {f} из {n}",
  "{f} of {n} finished: {counts}": "Завершено {f} из {n}: {counts}",
  "{track} track out of tokens on {machine}": "Трек {track} исчерпал токены на {machine}",
  "Out of tokens on {machine}": "Токены на {machine} исчерпаны",
  "You asked to hand off": "Вы попросили передать работу",
  "You asked to continue on {machine}": "Вы попросили продолжить на {machine}",
  "You asked to hand off to {machine}": "Вы попросили передать работу на {machine}",
  "Hand off “{project}”": "Передать «{project}»",
  "Hand off “{project}” to {machine}": "Передать «{project}» на {machine}",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "Ожидание не означает сбой. {source} не запускает ни один из этих тредов, пока {target} не ответила.",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "«Готов» значит установлен и простаивает: на {machine} ничего не запустится, пока вы не напишете.",
  "{n} resumed": "возобновлено: {n}",
  "{n} ready": "готово: {n}",
  "{n} stayed": "осталось: {n}",
  "{n} failed": "не удалось: {n}",
  "Hand off work from {machine}": "Передать работу с {machine}",
  "Scope: {project}": "Область: {project}",
  "Scope: every project on {machine}": "Область: все проекты на {machine}",
  "Handing off…": "Передача…",
  "Nothing can go": "Нечего передавать",
  "Hand off to {machine}": "Передать на {machine}",
  "Hand off": "Передать",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "Отметьте, что уходит. Работа продолжится на выбранной машине. Всё, что уйти не может, останется здесь без изменений, с указанием причины.",
  "Hand off to": "Передать на",
  "Running ({n})": "Выполняются ({n})",
  "Running threads": "Выполняющиеся треды",
  Goes: "Уходит",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} завершит эту передачу сама. Это окно можно закрыть.",
  "This machine can't hand threads off yet.": "Эта машина пока не умеет передавать треды.",
  "Hand off work to another machine": "Передать работу на другую машину",
  "Hand off every project on this machine": "Передать все проекты этой машины",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} больше не хранит все треды этой передачи, поэтому список неполный.",
  "Show hand off progress": "Показать ход передачи",
  "Nothing in {project} on {machine} can go.": "Из {project} на {machine} передать нечего.",
  "Nothing here can go.": "Отсюда передать нечего.",
  "Waiting for your next message ({n})": "Ждут вашего следующего сообщения ({n})",
  "Waiting for your next message": "Ждут вашего следующего сообщения",
  "Stays ({n})": "Остаются ({n})",
  "Stays here": "Остаются здесь",
  "Answer it first": "Сначала ответьте",
  "The personal assistant stays on this machine.": "Личный ассистент остаётся на этом компьютере.",
  "Its queued messages do not travel in a hand off by hand yet.":
    "При ручной передаче сообщения из очереди пока не переносятся.",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "За одну передачу уходит до {n} тредов. Остальные передайте потом.",
  "{provider} sign-in expired on {machine}": "Вход в {provider} на {machine} истёк",
  "{provider} sign-in expired": "Вход в {provider} истёк",
  "{from} can start work on {to}": "{from} может начинать работу на {to}",
  "{from} can't start work on {to}": "{from} не может начинать работу на {to}",
  "Allow it on {there} in Settings > Machines": "Разрешите это на {there} в «Настройки > Машины»",
  "Set up {here} to start work on {there}": "Настроить {here}, чтобы начинать работу на {there}",
  "Change what {here} may do on {there}": "Изменить, что {here} можно на {there}",
  "Only on {machine}": "Только на {machine}",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} может начинать работу на {here}: агенты на {there} могут запускать треды в проектах {here}. «Остановить» сразу отклоняет новую работу; уже запущенные треды останавливаются через 2 минуты. {here} может начинать работу на {there}: агенты на {here} могут запускать там треды в пределах доступа, который разрешает {there}.",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "Разрешить это может только {machineLabel}. На {machineLabel} откройте «Настройки > Машины» и найдите карточку {hereLabel}: если там есть «Подключить», сначала подключите, затем нажмите «Разрешить…».",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "Ещё не настроено. Шаг 1: добавьте {machineLabel}, чтобы сервер {hereLabel} мог до неё достучаться. Шаг 2: «Разрешить».",
  "Its app": "Его приложение",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "Когда приложение той машины откроет эту, оно один раз попросит код: код показывается там, а вводите его здесь.",
  Column: "Колонки",
  "Runs as administrator on {host}": "Выполняется от имени администратора на {host}",
  "Changes system settings: {items}": "Меняет системные настройки: {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "Локальный диалог пароля на {host} аутентифицирует sudo. Приложение, сервер и логи SpecWithCode его не видят.",
  "Open in Terminal": "Открыть в Терминале",
  "Waiting for your password on {host}": "Ждём ваш пароль на {host}",
  "Enter the password on {host}'s screen": "Введите пароль на экране {host}",
  "Password not given. Nothing has run.": "Пароль не введён. Ничего не выполнено.",
  "Nobody answered on {host}. Nothing has run.": "На {host} никто не ответил. Ничего не выполнено.",
  "Password not accepted. Nothing has run.": "Пароль не принят. Ничего не выполнено.",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "Нужен пароль администратора. Выполните команду в терминале на {host}.",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "Открыто в Терминале на {host}. Вывод остаётся там. У Терминала свой переключатель «Доступ ко всему диску», отдельный от SpecWithCode.",
  "This command is asking for an administrator password.":
    "Эта команда запрашивает пароль администратора.",
  "Run again with the Mac's prompt": "Запустить снова с запросом Mac",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "macOS заблокировала защищённый файл. У {app} нет доступа ко всему диску на {host}. Включение может не открыть этот файл.",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "macOS заблокировала этот файл даже для администратора. Некоторые системные файлы защищает сама macOS.",
  "macOS blocked a protected file.": "macOS заблокировала защищённый файл.",
  "Computer use": "Управление компьютером",
  "In-app browser": "Встроенный браузер",
  Simulators: "Симуляторы",
  "Agents use your signed-in Chrome, through the extension.":
    "Агенты используют ваш Chrome с выполненным входом через расширение.",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "Агенты видят экран, нажимают и печатают в приложениях Mac. Только Mac.",
  "A browser inside the app for testing sites and screenshots.":
    "Браузер внутри приложения для проверки сайтов и снимков экрана.",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "Симулятор iOS и эмулятор Android. Нужен Xcode или Android Studio.",
  "Chrome settings": "Настройки Chrome",
  Paired: "Подключён",
  "Needs setup": "Нужна настройка",
  "Mac only": "Только Mac",
  "Built into SpecWithCode": "Встроено в SpecWithCode",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "Это часть приложения. Их не добавляют как MCP-серверы, поэтому в списке ниже их нет.",
  "Web address": "Веб-адрес",
  "Program on this machine": "Программа на этом компьютере",
  "Web address (SSE)": "Веб-адрес (SSE)",
  "Unknown kind": "Неизвестный тип",
  "{tool}: from the {plugin} plugin": "{tool}: из плагина {plugin}",
  "{tool}: only in the folder {folder}": "{tool}: только в папке {folder}",
  "{tool}: from this project's folder": "{tool}: из папки этого проекта",
  "No MCP servers on {machine} yet": "На {machine} пока нет MCP-серверов",
  "Turn it on in {tool}.": "Включите его в {tool}.",
  "Search servers": "Поиск серверов",
  "No server matches the search.": "Ни один сервер не подходит под запрос.",
  "AI tools that have it": "ИИ-инструменты, где он есть",
  "{tool}, off": "{tool}, выключен",
  "{tool}, broken entry": "{tool}, повреждённая запись",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "MCP-серверы дают агентам дополнительные инструменты, например Higgsfield для видео или Linear для задач.",
  "Your servers on {machine}": "Ваши серверы на {machine}",
  "Compare by AI tool": "Сравнить по ИИ-инструментам",
  "Enter details by hand": "Ввести данные вручную",
  Undone: "Отменено",
  "Turned off": "Выключен",
  "Turned on": "Включён",
  Removed: "Удалён",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "Некоторые файлы конфигурации не удалось прочитать, поэтому список может быть неполным. «Сравнить по ИИ-инструментам» покажет, какие.",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "SpecWithCode читает файлы конфигурации каждого инструмента на {machine}. Он не может определить, выполнен ли вход на сервере и работает ли он.",
  "Scanned {when}.": "Проверено: {when}.",
  "No MCP servers yet.": "MCP-серверов пока нет.",
  "Where is the code?": "Где находится код?",
  "Open SpecWithCode on {device}.": "Откройте SpecWithCode на {device}.",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "Код для {machine} показан вверху экрана, под «Allow this phone».",
  "Check that it also shows ID {id}.": "Проверьте, что там же указан ID {id}.",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "На {device} откройте в SpecWithCode чат на {machine}. Код там.",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "Кода нет? Обновите SpecWithCode на {device} и откройте снова.",
  "Open SpecWithCode on the device that is asking.":
    "Откройте SpecWithCode на устройстве, которое запрашивает доступ.",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "На устройстве, которое запрашивает доступ, откройте в SpecWithCode чат на {machine}. Код там.",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "Кода нет? Обновите SpecWithCode на этом устройстве и откройте снова.",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "Код для {machine} показан на карточке в приложении и в Настройки > Машины, в разделе «Ожидает подключения».",
  "The code is shown where it lists {machine} as waiting for approval.":
    "Код показан там, где {machine} значится как ожидающая одобрения.",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "Каждое устройство показывает свой код там, где {machine} значится как ожидающая одобрения. На iPhone смотрите вверху экрана или в чате на {machine}.",
  "Later hides it in every window of this machine.":
    "«Позже» скрывает его во всех окнах этой машины.",
  // Quick guides on Overview.
  "Plan an increment": "Запланируйте инкремент",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "Откройте доску проекта и настройте SpecWeave, если нужно. Попросите координатора спланировать одну функцию. Инкремент хранит цель, критерии проверки и задачи.",
  "Follow it on the Board": "Следите за работой на доске",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "Откройте карточку, чтобы прочитать спецификацию и увидеть ход задач. Критерии приёмки покажут, что проверено.",
  "Read the evidence": "Прочитайте результаты проверок",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "Перед выпуском откройте завершённую карточку и прочитайте результаты тестов и замечания ревью.",
  Artifacts: "Артефакты",
  "Create an artifact": "Создайте артефакт",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "Артефакты хранят результаты проекта: отчёты, таблицы, документы и доски. Попросите агента сделать артефакт или выберите «Создать» в разделе «Артефакты».",
  "Open it from Artifacts": "Откройте в разделе «Артефакты»",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "Выберите файл в разделе «Артефакты» проекта или откройте карточку, которой агент поделился в треде.",
  "Edit where supported": "Отредактируйте в редакторе",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "Таблицы, документы и доски открываются в своих редакторах. Нажмите «Сохранить», если есть такая кнопка. Если доступен только просмотр, измените исходник или попросите агента исправить файл.",
  "Multiple machines": "Несколько машин",
  "Join a machine": "Подключите машину",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "На новой машине войдите в Connect и выберите машину, к которой хотите подключиться. На выбранной машине введите код с новой. На новой машине проверьте доступ и нажмите «Разрешить».",
  "Sync project files": "Синхронизируйте файлы проекта",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "В меню машин проекта выберите {sync}, чтобы обновить копии, или {add}, если на целевой машине нет проекта. Проверьте изменения перед подтверждением.",
  "Hand off unfinished work": "Передайте незавершённую работу",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "На исходной машине откройте передачу командой /away. Выберите целевую машину, проверьте треды и подтвердите. Следите за ходом передачи в её окне.",
  "Quick guides": "Краткие руководства",
};
