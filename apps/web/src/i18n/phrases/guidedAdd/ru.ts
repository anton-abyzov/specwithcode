import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddRu: PhraseCatalog = {
  "The machine did not confirm the change.": "Компьютер не подтвердил изменение.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "Используйте имя, которое начинается с буквы: буквы, цифры, - и _.",
  "Tick at least one tool.": "Отметьте хотя бы один инструмент.",
  "Fill in {key} first.": "Сначала заполните {key}.",
  "The machine did not show the change.": "Компьютер не показал изменение.",
  "Add a server": "Добавить сервер",
  "Add {server}": "Добавить {server}",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "Вставьте то, что даёт страница установки сервера: веб-адрес, команду или блок настроек.",
  "Web address, command or settings block": "Веб-адрес, команда или блок настроек",
  "Popular servers": "Популярные серверы",
  "What will be added": "Что будет добавлено",
  Kind: "Тип",
  Address: "Адрес",
  "In each tool, if the server asks for it.": "В каждом инструменте, если сервер попросит.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "Это программа. Она будет запускаться на каждом отмеченном компьютере с правами вашей учётной записи.",
  "Which AI tools get it": "Какие ИИ-инструменты его получат",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode не может добавлять веб-адреса в {tool}",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "У каждого инструмента свой список. Тред видит этот сервер, если отмечен инструмент, на котором он работает. Треды Grok Build читают список Claude Code.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Другие ИИ-инструменты, например Cursor или Gemini CLI, появятся здесь, когда будут установлены на {machine}.",
  Where: "Где",
  "Also add on": "Добавить также на",
  "This overlaps with something built in": "Это пересекается со встроенной возможностью",
  "Open {page}: {tool}": "Открыть {page}: {tool}",
  "Add anyway": "Всё равно добавить",
  "Checking {machine}…": "Проверка {machine}…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "Ничего не записывается, пока вы не сохраните. Сохраняется резервная копия, поэтому изменение можно отменить.",
  "Cannot be added on {machine}": "Нельзя добавить на {machine}",
  "Not added": "Не добавлен",
  "Where it was added": "Куда добавлен",
  "One step left: sign in once in each tool":
    "Остался один шаг: войдите один раз в каждом инструменте",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "Если {server} попросит войти, сделайте это один раз в каждом инструменте. SpecWithCode не видит, выполнен ли вход, поэтому не гадает.",
  "In a terminal on {machine}, run": "В терминале на {machine} выполните",
  "Tools pick the change up when they next start.":
    "Инструменты подхватят изменение при следующем запуске.",
  "This sign-in cannot change files on {machine}": "Этот вход не может изменять файлы на {machine}",
  "Update SpecWithCode on {machine} to add servers from here.":
    "Обновите SpecWithCode на {machine}, чтобы добавлять серверы отсюда.",
  "None of the ticked AI tools is installed on {machine}.":
    "Ни один из отмеченных ИИ-инструментов не установлен на {machine}.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "В одном из инструментов на {machine} уже есть сервер с именем {name}. Компьютер {machine} будет пропущен. Переименуйте этот сервер или удалите тот, чтобы включить этот компьютер.",
  "Agents here already browse and click in your signed-in Chrome.":
    "Агенты здесь уже открывают сайты и нажимают в вашем Chrome, где выполнен вход.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "Этот сервер добавляет инструменты разработчика Chrome, например трассировки производительности и сетевые журналы.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "Агенты здесь уже открывают страницы, нажимают и делают снимки экрана во встроенном браузере.",
  "This server adds a separate browser that it starts itself.":
    "Этот сервер добавляет отдельный браузер, который запускает сам.",
  "Agents here already see the screen, click and type in Mac apps.":
    "Агенты здесь уже видят экран, нажимают и печатают в приложениях Mac.",
  "This server adds its own way of controlling the screen.":
    "Этот сервер добавляет собственный способ управления экраном.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "Агенты здесь уже открывают iOS Simulator и Android Emulator.",
  "This server adds its own simulator commands.":
    "Этот сервер добавляет собственные команды симулятора.",
  "On {machine} only.": "Только на {machine}.",
  "Save on {machines}": "Сохранить на {machines}",
  "This is not a web address, a command or a settings block.":
    "Это не веб-адрес, не команда и не блок настроек.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "Это SSE-сервер. SpecWithCode добавляет веб-адреса, которые работают по streamable HTTP; запросите такой адрес у поставщика.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "Путь к программе {command} относительный, поэтому для разных инструментов это был бы не один и тот же файл. Укажите полный путь.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode не может перенести параметр {flag} из {cli} в другие инструменты. Уберите его или используйте «Ввести данные вручную».",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "В этой команде используется {feature}, а файл настроек этого не вмещает. Вставьте простую команду, которая запускает сервер.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode читает строки вида «{cli} mcp add …». А это «{cli} mcp {verb}».",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "Настройка «{key}» работает только в том инструменте, для которого написан этот блок, поэтому SpecWithCode не может добавить её в остальные. Уберите её или используйте «Ввести данные вручную».",
  "This block has {count} servers. Paste one at a time.":
    "В этом блоке серверов: {count}. Вставляйте по одному.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "Изображения и видео. Вход через браузер, расходует ваши кредиты Higgsfield.",
  "In the browser, after you add it. No key to paste.":
    "В браузере, после добавления. Ключ вставлять не нужно.",
  "Generations use your Higgsfield credits at the standard rates.":
    "Генерации расходуют ваши кредиты Higgsfield по стандартным тарифам.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Задачи, пул-реквесты, поиск по коду. Нужен персональный токен доступа.",
  "With a GitHub personal access token, pasted below.":
    "С персональным токеном доступа GitHub, вставленным ниже.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "В собственных инструкциях GitHub для Claude Code и Codex используется персональный токен доступа.",
  "GitHub personal access token": "Персональный токен доступа GitHub",
  "Issues and projects. Browser sign-in.": "Задачи и проекты. Вход через браузер.",
  "Pages and databases. Browser sign-in.": "Страницы и базы данных. Вход через браузер.",
  "Only members of a workspace can connect; guests are refused.":
    "Подключаться могут только участники рабочего пространства; гостям отказано.",
  "Errors and traces. Browser sign-in.": "Ошибки и трассировки. Вход через браузер.",
  "Current library docs. No sign-in.": "Актуальная документация библиотек. Без входа.",
  "None needed. An API key from Context7 raises the limits.":
    "Не нужен. API-ключ от Context7 повышает лимиты.",
  "Designs and components. Browser sign-in.": "Макеты и компоненты. Вход через браузер.",
  "How many calls you get depends on your Figma plan and seat.":
    "Количество доступных вызовов зависит от вашего тарифа и места в Figma.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma пускает только ИИ-инструменты из собственного списка, например Claude Code и Cursor.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "На {machine} работает версия, которая не может показать изменение до записи. После обновления на этой странице появится поле добавления.",
  "Pick one below, or paste what the server's setup page gives you.":
    "Выберите сервер ниже или вставьте то, что даёт страница установки сервера.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} открывает окно браузера для входа. SpecWithCode не видит, выполнен ли вход, поэтому не гадает.",
  "{machine} did not answer": "Нет ответа от {machine}",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "Вход",
  "a server": "сервер",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "Путь {path} относительный, поэтому каждый инструмент искал бы его в своей папке. Укажите полный путь.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "Аргумент {argument} использует переменную оболочки, а файл настроек её хранить не может. Подставьте настоящее значение.",
  "This block turns the server off. Remove “{key}” to add it.":
    "Этот блок выключает сервер. Уберите «{key}», чтобы добавить его.",
  "This command has a quote that is never closed. Paste the whole command.":
    "В этой команде есть незакрытая кавычка. Вставьте команду целиком.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Эта команда запускает внутри себя другую команду, а файл настроек так не умеет. Вставьте простую команду, которая запускает сервер.",
};
