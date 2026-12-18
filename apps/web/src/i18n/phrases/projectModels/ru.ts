import type { PhraseCatalog } from "../../phrases";

/** Project settings > Models: a project follows the global model setup part by part (1733). */
export const projectModelsRu: PhraseCatalog = {
  "Automatic review": "Автоматическая проверка",
  "Built-in order": "Встроенный порядок",
  "Complex track": "Трек «Сложные»",
  Customize: "Настроить",
  "Customize for this project": "Настроить для этого проекта",
  "Daily track": "Трек «Повседневные»",
  "Follow global": "Как в глобальной",
  "Follow global (Off)": "Как в глобальной (Выкл.)",
  "Follow global (On)": "Как в глобальной (Вкл.)",
  "Frontier model": "Передовая модель",
  Global: "Глобальная",
  "Global differs by machine; this shows the machine in view.":
    "Глобальная настройка различается на компьютерах; здесь показана настройка открытого компьютера.",
  "Global is {value}. This project does not follow changes made there.":
    "Глобальное значение: {value}. Этот проект не следует изменениям там.",
  "Global setup, with 1 part of its own": "Глобальная настройка, 1 часть своя",
  "Global setup, with {count} parts of its own": "Глобальная настройка, своих частей: {count}",
  "It covers threads a person starts, work they hand to workers, and any thread whose own review is On.":
    "Относится к тредам, которые запускает человек, к работе, которую они передают исполнителям, и к любому треду, у которого своя проверка Вкл.",
  "Make global the same on all machines":
    "Сделать глобальную настройку одинаковой на всех компьютерах",
  "Not connected, so not shown or changed here: {machines}.":
    "Не подключены, поэтому здесь не показаны и не меняются: {machines}.",
  "Not the same on every machine: this project's own on {owners}; following global on {followers}.":
    "Не везде одинаково: своё значение проекта на {owners}; следует глобальной на {followers}.",
  "Not the same on every machine: {owners} hold different values.":
    "Не везде одинаково: у {owners} разные значения.",
  "On for {names}": "Вкл. на {names}",
  "On: each finished increment is reviewed": "Вкл.: каждый готовый инкремент проверяется",
  "Open global Models settings": "Открыть глобальные настройки моделей",
  "Regular model": "Обычная модель",
  "Reset to global": "Вернуть глобальную",
  "Same as global now ({value}), but this project's own: it does not follow changes made there.":
    "Сейчас совпадает с глобальной ({value}), но это своё значение проекта: изменения там не применяются.",
  "Still following global. A change here makes this part the project's own.":
    "Пока следует глобальной. Изменение здесь сделает эту часть собственной для проекта.",
  "The machines this page changes have different values. Switching sets the same value on all of them.":
    "У компьютеров, которые меняет эта страница, разные значения. Переключение задаст всем одно значение.",
  "This project differs by machine: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "Этот проект различается на компьютерах: вкл. на {onNames}, выкл. на {offNames}. Переключение включит его на всех компьютерах.",
  "This project follows Settings > Models. Changes there apply here.":
    "Этот проект следует Настройки > Модели. Изменения там применяются здесь.",
  "Use this on all {count} machines": "Использовать на всех компьютерах ({count})",
  "Use this on the machine": "Использовать на компьютере",
  "Using your global setup": "Используется глобальная настройка",
  "When a limit hits": "При достижении лимита",
  "{parts}: this project's own. Everything else follows Settings > Models.":
    "{parts}: своё значение проекта. Всё остальное следует Настройки > Модели.",
  "Still following Settings > Models. A part becomes this project's own when you change it.":
    "По-прежнему следует Настройки > Модели. Часть становится собственной для проекта, когда вы её измените.",
  "Applies on machines using One model ({machines}). Machines on Tracks ({tracks}) use the Daily and Complex tracks below.":
    "Применяется на компьютерах с режимом «Одна модель» ({machines}). Компьютеры с режимом «Треки» ({tracks}) используют треки «Повседневные» и «Сложные» ниже.",
  "Applies to new threads without a named model and unpinned routines once a machine reconnects. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "Применится к новым тредам без указанной модели и незакреплённым рутинам, когда компьютер снова подключится. Модель координатора, явный выбор модели и закреплённые рутины не меняются.",
  "Applies to new topics without a named model and unpinned routines once a machine reconnects. Persi's model, explicit model picks, and pinned routines do not change.":
    "Применится к новым темам без указанной модели и незакреплённым рутинам, когда компьютер снова подключится. Модель Persi, явный выбор модели и закреплённые рутины не меняются.",
  "Choosing Tracks or One model applies it to all connected machines.":
    "Выбор «Треки» или «Одна модель» применит режим ко всем подключённым компьютерам.",
  "Connected machines use different defaults for new threads without a named model. Pick a mode to apply it to connected machines. Explicit model picks and pinned routines do not change.":
    "На подключённых компьютерах заданы разные режимы по умолчанию для новых тредов без указанной модели. Выберите режим, чтобы применить его ко всем подключённым компьютерам. Явный выбор модели и закреплённые рутины не меняются.",
  "Connected machines use different modes for new threads without a named model and unpinned routines. Pick a mode to apply it to connected machines. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "На подключённых компьютерах заданы разные режимы для новых тредов без указанной модели и незакреплённых рутин. Выберите режим, чтобы применить его ко всем подключённым компьютерам. Модель координатора, явный выбор модели и закреплённые рутины не меняются.",
  "Connected machines use different modes for new topics without a named model and unpinned routines. Pick a mode to apply it to connected machines. Persi's model, explicit model picks, and pinned routines do not change.":
    "На подключённых компьютерах заданы разные режимы для новых тем без указанной модели и незакреплённых рутин. Выберите режим, чтобы применить его ко всем подключённым компьютерам. Модель Persi, явный выбор модели и закреплённые рутины не меняются.",
  "Default mode for new threads without a named model once a machine reconnects. Explicit model picks and pinned routines do not change.":
    "Режим по умолчанию для новых тредов без указанной модели после повторного подключения компьютера. Явный выбор модели и закреплённые рутины не меняются.",
  "Follows global": "Как в глобальной",
  "Machine details": "По компьютерам",
  "Machine details for all {count} machines": "Сведения по всем компьютерам ({count})",
  "Mode by machine": "Режим по компьютерам",
  "Needs app update (not changed here): {machines}.":
    "Нужно обновить приложение (здесь не меняется): {machines}.",
  "Needs app update, not changed here": "Нужно обновить приложение, здесь не меняется",
  "New threads use": "Новые треды используют",
  "New threads use saved": "Режим для новых тредов сохранён",
  "New threads without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "Новые треды без указанной модели и незакреплённые рутины начинают с трека «Сложные» для трудных задач, иначе с трека «Повседневные», и переключаются при достижении лимита. Модель координатора, явный выбор модели и закреплённые рутины не меняются.",
  "New threads without a named model start on the Complex track for hard work, else the Daily track. Explicit model picks and pinned routines do not change.":
    "Новые треды без указанной модели начинают с трека «Сложные» для трудных задач, иначе с трека «Повседневные». Явный выбор модели и закреплённые рутины не меняются.",
  "New threads without a named model take the model below, or the machine default if unset. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "Новые треды без указанной модели используют модель ниже или модель компьютера по умолчанию, если она не задана. Модель координатора, явный выбор модели и закреплённые рутины не меняются.",
  "New threads without a named model use the machine's default model. Explicit model picks and pinned routines do not change.":
    "Новые треды без указанной модели используют модель компьютера по умолчанию. Явный выбор модели и закреплённые рутины не меняются.",
  "New topics use": "Новые темы используют",
  "New topics use saved": "Режим для новых тем сохранён",
  "New topics without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. Persi's model, explicit model picks, and pinned routines do not change.":
    "Новые темы без указанной модели и незакреплённые рутины начинают с трека «Сложные» для трудных задач, иначе с трека «Повседневные», и переключаются при достижении лимита. Модель Persi, явный выбор модели и закреплённые рутины не меняются.",
  "New topics without a named model take the model below, or the machine default if unset. Persi's model, explicit model picks, and pinned routines do not change.":
    "Новые темы без указанной модели используют модель ниже или модель компьютера по умолчанию, если она не задана. Модель Persi, явный выбор модели и закреплённые рутины не меняются.",
  "Not connected (not changed here): {machines}.": "Не подключены (здесь не меняются): {machines}.",
  "Not connected, not changed here": "Не подключён, здесь не меняется",
  "Not saved on {machines}. Reconnect or update the app and try again.":
    "Не сохранено на {machines}. Переподключитесь или обновите приложение и попробуйте снова.",
  "One model": "Одна модель",
  "Project override": "Своя настройка проекта",
  "Tracks (Recommended)": "Треки (Рекомендуется)",
  "Tracks on {tracks}; One model on {model}.": "Треки на {tracks}; Одна модель на {model}.",
  "Unavailable machines keep their current setting until reconnected or updated.":
    "Недоступные компьютеры сохранят текущую настройку до переподключения или обновления.",
  "Varies by machine": "Различается по компьютерам",
  "new thread model choice": "выбор модели для новых тредов",
  "new topic model choice": "выбор модели для новых тем",
};
