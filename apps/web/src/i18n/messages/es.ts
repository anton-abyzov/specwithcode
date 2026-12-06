import type { Messages } from "./en";

/** Spanish (neutral). "Hilo" for thread, "proveedor" for provider, "respaldo" for fallback. */
export const es: Messages = {
  "common.sentenceSpace": " ",
  "settings.language.title": "Idioma",
  "settings.language.description":
    "El idioma de SpecWithCode en este dispositivo. Algunas pantallas siguen en inglés.",
  "settings.language.system": "Sistema ({language})",

  "wizard.title": "Configura SpecWithCode",
  "wizard.stage.connect": "Ordenadores",
  "wizard.stage.agents": "Agentes",
  "wizard.stage.access": "Acceso",
  "wizard.stage.projects": "Proyectos",
  "wizard.close": "Cerrar configuración",
  "wizard.noun.mac": "Mac",
  "wizard.noun.machine": "equipo",
  "wizard.computer": "Equipo",
  "wizard.continue": "Continuar",
  "wizard.back": "Atrás",
  "wizard.retry": "Reintentar",
  "wizard.closeTerminal": "Cerrar",
  "wizard.toast.settingsNotSaved": "No se pudo guardar la configuración. Inténtalo de nuevo.",
  "wizard.toast.historyNotImported": "Parte del historial no se importó",
  "wizard.toast.imported": { one: "Se importó {count} hilo", other: "Se importaron {count} hilos" },
  "wizard.toast.finishFailed": "No se pudo terminar la configuración",

  "wizard.connection.title": "Conecta tus equipos",
  "wizard.connection.description":
    "Los agentes se ejecutan en los equipos que elijas aquí, así que elige cada uno en el que quieras trabajar.",
  "wizard.connection.legend": "Equipos para configurar",
  "wizard.connection.connected": "Conectado",
  "wizard.connection.connecting": "Conectando…",
  "wizard.connection.addComputer": "Añadir un equipo",
  "wizard.connection.telemetry":
    "La telemetría de uso está desactivada por defecto. SpecWithCode no envía datos de uso del producto salvo que la actives en el entorno del servidor.",
  "wizard.connect.loadingSignIn": "Cargando inicio de sesión…",
  "wizard.connect.signIn": "Iniciar sesión",
  "wizard.connect.loadingComputers": "Cargando equipos…",
  "wizard.connect.noComputers": "Aún no hay equipos vinculados.",
  "wizard.connect.runThis":
    "Ejecuta esto en cada equipo que quieras conectar. El equipo será accesible desde tus otros dispositivos, sin Tailscale ni redirección de puertos.",
  "wizard.connect.keepRunning":
    "Mantén SpecWithCode abierto. Selecciona arriba los equipos que quieres configurar.",

  "wizard.pairing.failed": "No se pudo emparejar.",
  "wizard.pairing.label": "Enlace de emparejamiento",
  "wizard.pairing.need": "¿Necesitas un enlace de emparejamiento?",
  "wizard.pairing.pairing": "Emparejando...",
  "wizard.pairing.pair": "Emparejar",
  "wizard.pairing.runThis": "Ejecuta esto en el equipo donde está tu código.",
  "wizard.pairing.startFirst":
    "Primero abre SpecWithCode o ejecuta {serve}. Añade {tailscale} para usar tu tailnet.",

  "wizard.agents.title": "Conecta tus agentes",
  "wizard.agents.description":
    "Un agente escribe el código, así que al menos uno debe tener la sesión iniciada antes de tu primer chat. Aquí aparecen los agentes encontrados en tus ordenadores. Puedes añadir más después en Ajustes > Proveedores.",
  "wizard.agents.noTerminal": "Esta conexión no puede controlar terminales.",
  "wizard.agents.anotherChatGpt": "Conectar otra cuenta de ChatGPT",
  "wizard.agents.readyToCode": "Listo para programar.",
  "wizard.agents.ready": "Listo",
  "wizard.agents.checking": "Comprobando...",
  "wizard.agents.disabled": "Desactivado",
  "wizard.agents.signIn": "Iniciar sesión",
  "wizard.agents.install": "Instalar",
  "wizard.terminal.runCommand": "Ejecuta {command} en esta terminal.",
  "wizard.terminal.review": "Revisa el comando y pulsa Enter para ejecutarlo.",
  "wizard.terminal.openFailed": "No se pudo abrir la terminal de configuración.",
  "wizard.terminal.preparing": "Preparando el comando...",
  "wizard.terminal.label": "Instalar {driver}",

  "wizard.import.noPermission":
    "Esta conexión no puede importar proyectos ni el historial de hilos.",
  "wizard.import.scanLimit":
    "Se alcanzó el límite de búsqueda. Puede que falten algunos proyectos o conversaciones.",
  "wizard.import.importedThreads": {
    one: "Se importó {count} hilo.",
    other: "Se importaron {count} hilos.",
  },
  "wizard.import.skippedThreads": {
    one: "No se pudo importar {count} hilo.",
    other: "No se pudieron importar {count} hilos.",
  },
  "wizard.import.someHistoryFailed": "Parte del historial de hilos no se pudo importar.",
  "wizard.import.historyFailed": "No se pudo importar el historial de hilos.",
  "wizard.import.yourProjects": "Tus proyectos",
  "wizard.import.lookingInAgents": "Buscando proyectos de Claude Code y Codex…",
  "wizard.import.skip": "No importar proyectos",
  "wizard.import.title": "Elige tus proyectos",
  "wizard.import.description":
    "Un proyecto es una carpeta en la que trabajan tus agentes, así que elige los que quieras traer junto con sus conversaciones.",
  "wizard.import.selectedCount": "{selected} de {total} seleccionados",
  "wizard.import.selectAll": "Seleccionar todo",
  "wizard.import.selectNone": "No seleccionar nada",
  "wizard.import.looking": "Buscando proyectos…",
  "wizard.import.checkFailed": "No se pudieron revisar los proyectos. {error}",
  "wizard.import.none": "No se encontraron proyectos de agentes.",
  "wizard.import.importing": "Importando…",
  "wizard.import.importButton": {
    one: "Importar {count} proyecto",
    other: "Importar {count} proyectos",
  },
  "wizard.import.otherFolders": "Otras carpetas",
  "wizard.import.folderCount": { one: "{count} carpeta", other: "{count} carpetas" },
  "wizard.import.now": "ahora",

  "wizard.access.title": "¿Dejar que los agentes trabajen sin parar a preguntar?",
  "wizard.access.description":
    "Esto define cómo empiezan los chats nuevos. Puedes cambiarlo en cualquier chat desde el cuadro de mensaje o más tarde en Ajustes.",
  "wizard.access.fullAccess": "Acceso total",
  "wizard.access.recommended": "Recomendado",
  "wizard.access.allowsIntro":
    "Los agentes terminan la tarea por su cuenta. Sin preguntar antes, pueden:",
  "wizard.access.allowCommands":
    "Ejecutar comandos de terminal: instalar paquetes, ejecutar pruebas, usar git",
  "wizard.access.allowFiles": "Crear, cambiar y eliminar archivos en el equipo",
  "wizard.access.allowNetwork": "Usar la red y las herramientas que conectaste",
  "wizard.access.stillStops":
    "Sigue parando para tus decisiones, inicios de sesión y aprobaciones de apps como enviar correo",
  "wizard.access.supervised": "Supervisado",
  "wizard.access.supervisedDescription":
    "Los agentes preguntan antes de cada comando y cambio de archivo. El trabajo espera tu respuesta.",
  "wizard.access.use": "Usar acceso total",
  "wizard.access.keepSupervised": "Mantener supervisado",
  "wizard.access.keepCurrent": "Mantener el acceso actual",
  "wizard.access.saving": "Guardando…",
  "wizard.access.askedOnce": "Solo se pregunta una vez. Cámbialo en Ajustes > Proyectos > Hilos.",
  "wizard.access.saveFailed":
    "No se guardó el acceso total. Revisa la conexión e inténtalo de nuevo.",
  "wizard.access.calloutTitle": "Recomendado: acceso total",
  "wizard.access.calloutIntroSupervised":
    "Este chat es supervisado, así que el agente para antes de cada comando y cambio de archivo. Con acceso total trabaja por su cuenta y puede:",
  "wizard.access.calloutIntroOther":
    "Este chat todavía pregunta antes de algunas acciones. Con acceso total el agente trabaja por su cuenta y puede:",
  "wizard.access.switch": "Cambiar a acceso total",
  "wizard.access.calloutNote":
    "Se aplica a este chat y a los nuevos. Solo se pregunta una vez; cámbialo aquí cuando quieras.",
  "wizard.access.close": "Cerrar",
  "wizard.access.onTitle": "El acceso total está activado",
  "wizard.access.onDescription":
    "Para este chat y los nuevos. Cámbialo desde el cuadro de mensaje o en Ajustes > Proyectos > Hilos.",
  "wizard.access.undo": "Deshacer",
  "wizard.access.undoFailed": "No se pudo deshacer. Cámbialo en Ajustes > Proyectos > Hilos.",

  "update.downloadFailed": "No se pudo descargar la actualización",
  "update.startFailed": "No se pudo iniciar la descarga de la actualización",
  "update.unexpected": "Se produjo un error inesperado.",
  "update.downloaded": "Actualización descargada",
  "update.quitReopen": "Cierra y vuelve a abrir SpecWithCode para instalarla.",
  "update.productVersion": "SpecWithCode {version}",
  "update.productNewer": "Una versión más reciente de SpecWithCode",
  "update.available": "{product} está disponible. Actualiza antes de configurar.",
  "update.downloading": "Descargando la actualización…",
  "update.downloadingPercent": "Descargando la actualización ({percent} %)…",
  "update.lastFailed": "La última instalación falló: {reason}",
  "update.ready": "{product} está lista para instalarse.",
  "update.aria": "Actualización de la app",
  "update.download": "Descargar actualización",
  "update.checking": "Comprobando…",
  "update.retry": "Reintentar actualización",
  "update.restart": "Reiniciar para actualizar",

  "limit.unavailable.missing": "no está en este equipo",
  "limit.unavailable.limited": "en su límite",
  "limit.unavailable.signedOut": "sesión cerrada",
  "limit.unavailable.perToken": "se factura por token",
  "limit.unavailable.full": "lleno",
  "limit.unavailable.fullUntil": "lleno hasta las {time}",
  "limit.unavailable.tooSmall": "ventana de contexto demasiado pequeña",
  "limit.unavailable.unverified": "sin lectura de uso reciente",
  "limit.unavailable.providerWarning": "aviso del proveedor",
  "limit.unavailable.notReady": "no configurado en este equipo",
  "limit.unavailable.excluded": "excluido del respaldo automático",
  "limit.duration.minutes": "{count} min",
  "limit.duration.hours": "{count} h",
  "limit.duration.hoursMinutes": "{hours} h {minutes} min",
  "limit.duration.days": { one: "{count} día", other: "{count} días" },
  "limit.sentenceJoin": ". ",
  "limit.reset.unavailable": "Hora de reinicio no disponible",
  "limit.reset.in": "Se reinicia en {duration} ({clock})",
  "limit.reset.at": "Se reinició a las {clock}",
  "limit.next.waiting":
    "El reinicio está cerca, así que este hilo espera y continúa aquí en lugar de cambiar.",
  "limit.next.resumingNow": "Continuando aquí ahora que el límite se reinició.",
  "limit.next.continuesAtReset":
    "Este hilo continúa por sí solo al reiniciarse, o antes si el límite se libera antes.",
  "limit.next.continuingNow": "Continuando ahora que el límite se reinició.",
  "limit.next.byRule": "Continuando con {label} según la regla del proyecto.",
  "limit.title.credits": "Créditos de API agotados",
  "limit.title.included": "Se alcanzó el límite de uso incluido",
  "limit.title.usage": "Se alcanzó el límite de uso",
  "limit.creditsExhausted":
    "Esta cuenta de API no tiene créditos. Añade fondos o continúa en otra cuenta.",
  "limit.error.continueOn": "No se pudo continuar en {label}.",
  "limit.error.resetPassed": "La hora de reinicio ya pasó. Reintenta el hilo manualmente.",
  "limit.error.recovery": "No se pudo cambiar la recuperación del límite.",
  "limit.error.project": "No se pudo cambiar la configuración del proyecto.",
  "limit.auto.savedHint":
    "Guardado para este hilo. SpecWithCode continúa el turno detenido por sí solo, incluso tras un reinicio.",
  "limit.auto.whenUsage": "Continuar automáticamente cuando haya uso disponible",
  "limit.auto.whenReset": "Continuar automáticamente cuando se reinicie el límite",
  "limit.saving": "Guardando...",
  "limit.project.global": "Activado para todos los proyectos en Configuración.",
  "limit.project.hint": "También continúa los hilos de este proyecto que ya esperan por un límite.",
  "limit.project.label":
    "Continuar automáticamente los hilos de este proyecto cuando se reinicien los límites",
  "limit.noReset.withHandoffs":
    "El proveedor no indicó cuándo se reinicia este límite. Con la continuación automática activada, el hilo lo intenta de nuevo por sí solo unas cuantas veces, y en cuanto se vuelve a iniciar sesión en su cuenta. Cambia ahora a otro modelo o equipo, o envía un mensaje después del reinicio.",
  "limit.noReset":
    "El proveedor no indicó cuándo se reinicia este límite. Con la continuación automática activada, el hilo lo intenta de nuevo por sí solo unas cuantas veces, y en cuanto se vuelve a iniciar sesión en su cuenta. Envía un mensaje después del reinicio.",
  "limit.orElsewhere": "O cambia ahora a otro modelo o equipo:",
  "limit.insteadOfWaiting": "Cambia a otro modelo o equipo en vez de esperar:",
  "limit.fallback.hint":
    "Cambiar este hilo a {label} ({model}) y continuar el turno detenido con su conversación",
  "limit.fallback.continueWith": "Continuar con {label} · {model}",
  "limit.otherModelsAria": "Otros modelos de respaldo",
  "limit.otherModels": "Otros modelos",
  "limit.chooseModel": "Elegir un modelo",
  "limit.chooseAnyModel": "Elegir cualquier modelo…",
  "limit.device.hint":
    "Iniciar un hilo en {label} ({model}) con un resumen escrito de esta conversación. Los cambios no enviados desde este dispositivo no se llevan.",
  "limit.device.fresh": "Empezar de cero en {label} (solo resumen)",
  "limit.device.continue": "Continuar en {label}",
  "limit.checkRequested": "Comprobación solicitada",
  "limit.checkNow": "Comprobar ahora",
  "limit.snooze": "Posponer hasta el reinicio",
  "limit.check.allowedOn":
    "La última comprobación permitió el uso normal; la continuación automática está activada.",
  "limit.check.allowedOff":
    "La última comprobación permitió el uso normal. Marca Continuar automáticamente para continuar.",
  "limit.check.denied": "Este perfil sigue sin permitir el uso normal.",
  "limit.check.changed": "La cuenta o el perfil cambió. La recuperación automática está bloqueada.",
  "limit.check.reconfirm":
    "Comprueba ahora y luego desmarca y vuelve a marcar Continuar automáticamente para confirmar el perfil actual.",
  "limit.check.unverified":
    "No se pudo verificar el permiso de uso normal. El hilo sigue detenido.",
  "limit.approaching.title": "A {provider} le queda un {percent} % de uso",
  "limit.approaching.question":
    "Los turnos siguen en {provider} hasta que rechace uno. Después puedes terminar con el mismo modelo tras el reinicio, o cambiar ahora a {label}.",
  "limit.approaching.switch": "Cambiar a {label}",
  "limit.approaching.notNow": "Ahora no",
  "limit.preswitch.blocked":
    "{model} se acercó a su límite de uso, así que este hilo cambió antes de su siguiente turno. Se queda en el respaldo: {reason}.",
  "limit.preswitch.hasRoom":
    "{model} se acercó a su límite de uso y vuelve a tener margen. El hilo inactivo regresa por sí solo.",
  "limit.preswitch.noRoom":
    "{model} se acercó a su límite de uso. El hilo inactivo regresa por sí solo cuando tenga margen.",

  "fallback.chip.ready": "Listo",
  "fallback.chip.unverified": "Uso desconocido",
  "fallback.chip.full": "Uso lleno",
  "fallback.chip.fullUntil": "Lleno hasta las {time}",
  "fallback.chip.limited": "En su límite",
  "fallback.chip.signedOut": "Sesión cerrada",
  "fallback.chip.perToken": "Se factura por token",
  "fallback.chip.tooSmall": "Contexto insuficiente",
  "fallback.chip.notReady": "Sin configurar",
  "fallback.chip.missing": "No está en este equipo",
  "fallback.chip.excluded": "Excluido",
  "fallback.chip.unknownBilling": "Facturación desconocida",
  "fallback.family": "familia {family}",
  "fallback.moveUp": "Subir {label}",
  "fallback.moveDown": "Bajar {label}",
  "fallback.remove": "Quitar {label}",
  "fallback.orderLabel": "Orden de respaldo",
  "fallback.status.ready": "Puede tomar un hilo limitado",
  "fallback.status.unverified": "Sesión iniciada, sin lectura de uso reciente",
  "fallback.status.current": "El modelo de este hilo",
  "fallback.status.excluded": "Excluido del respaldo automático",
  "fallback.status.disabled": "Desactivado",
  "fallback.status.signedOut": "Sesión cerrada",
  "fallback.status.notReady": "No configurado en este equipo",
  "fallback.status.limited": "En su límite",
  "fallback.status.full": "Lleno",
  "fallback.status.fullUntil": "Lleno hasta las {time}",
  "fallback.status.perToken":
    "Se factura por token: solo si lo eliges tú o permites créditos de API",
  "fallback.status.neverAutomatic": "Factura a un proyecto de Google Cloud: nunca automático",
  "fallback.status.namedOnly": "Facturación desconocida: solo si lo eliges tú",
  "fallback.access.notRead": "Uso del plan sin leer",
  "fallback.access.reported": "Uso del plan informado",
  "fallback.access.lastRead": "Última lectura: {percent} % usado",
  "fallback.access.planUsage": "Uso del plan: {percent} %",
  "fallback.access.noUsage": "Sesión iniciada; el proveedor no informa el uso",
  "fallback.access.perToken": "Se factura por token",
  "fallback.access.unknown": "Acceso desconocido",
  "fallback.inOrder": "N.º {index} en el orden",
  "fallback.include": "Incluir",
  "fallback.exclude": "Excluir",
  "fallback.includeAria": "Incluir {model}",
  "fallback.excludeAria": "Excluir {model}",
  "fallback.providerModels": "Modelos de {provider}",
  "fallback.hideOlder": "Ocultar versiones anteriores",
  "fallback.showOlder": {
    one: "Mostrar {count} versión anterior",
    other: "Mostrar {count} versiones anteriores",
  },
  "fallback.noProviders": "Aún no hay proveedores en este equipo.",
  "fallback.footnote":
    "Excluir un modelo lo deja fuera de todo cambio automático en todos los proveedores; aún puedes elegirlo tú. Los modelos nuevos se permiten hasta que los excluyas. El acceso que se muestra es solo el que SpecWithCode puede ver: los minutos de GitHub Actions, una suscripción de X o los créditos para startups no dan acceso a modelos salvo que uno de estos proveedores haya iniciado sesión con ellos.",
  "fallback.summary.models": { one: "{count} modelo", other: "{count} modelos" },
  "fallback.summary.ready": "{count} listos ahora",
  "fallback.summary.excluded": "{count} excluidos",

  "limitSettings.mixed": "Mixto",
  "limitSettings.cancel": "Cancelar",
  "limitSettings.action.ask": "Ofrecer el respaldo",
  "limitSettings.action.wait": "Esperar el reinicio",
  "limitSettings.action.switch": "Cambiar automáticamente",
  "limitSettings.switchAtOption": "Con {percent} % restante",
  "limitSettings.switchAtOptionDefault": "Con {percent} % restante (predeterminado)",
  "limitSettings.waitOption.never": "No esperar nunca",
  "limitSettings.waitOption.hour": "Menos de 1 hora",
  "limitSettings.waitOption.twoHours": "Menos de 2 horas",
  "limitSettings.waitOption.minutes": "Menos de {minutes} min",
  "limitSettings.action.title": "Cuando un proveedor se agota",
  "limitSettings.action.descriptionProject":
    "Qué hacen los hilos de este proyecto cuando su proveedor alcanza un límite de uso. Al cambiar, el hilo se traspasa con su contexto, en el mismo árbol de trabajo.",
  "limitSettings.action.description":
    "Qué hacen los hilos cuando su proveedor alcanza un límite de uso. Los proyectos pueden cambiarlo.",
  "limitSettings.order.title": "Orden de respaldo",
  "limitSettings.order.description":
    "Los modelos en los que continúa un hilo limitado, del mejor al peor. El primero con sesión iniciada y margen disponible toma el hilo; un hilo que ya está en uno lo omite, así que los hilos de Codex pueden pasar a Claude con la misma lista.",
  "limitSettings.order.descriptionTiers":
    "Déjala vacía para seguir tus niveles de modelos; una lista aquí los reemplaza para los límites.",
  "limitSettings.order.descriptionWaits": "Si ninguno tiene margen, el hilo espera.",
  "limitSettings.order.descriptionAny":
    "Después de estos, SpecWithCode prueba cualquier otro proveedor listo.",
  "limitSettings.order.statusTiers": "Usa tus niveles de modelos",
  "limitSettings.order.statusAny": "Cualquier proveedor listo",
  "limitSettings.order.addModel": "Añadir modelo",
  "limitSettings.order.addAria": "Añadir un modelo de respaldo",
  "limitSettings.order.noProviders": "No hay proveedores disponibles",
  "limitSettings.listOnly.title": "Solo estos modelos",
  "limitSettings.listOnly.descriptionTiers":
    "Nunca continuar un hilo limitado en un modelo fuera de tus niveles de modelos. Si ninguno tiene margen, el hilo espera su reinicio.",
  "limitSettings.listOnly.descriptionOrder":
    "Nunca continuar un hilo limitado en un modelo fuera del orden de respaldo. Si ninguno tiene margen, el hilo espera su reinicio.",
  "limitSettings.options.title": "Dónde puede continuar un hilo limitado",
  "limitSettings.options.description":
    "Los modelos de este equipo a los que podría pasar un hilo limitado, agrupados por familia y por proveedor, con las versiones anteriores ocultas. Excluye un modelo para dejarlo fuera del respaldo automático; para fijar el mínimo de una familia, excluye los modelos por debajo.",
  "limitSettings.options.none": "Nada excluido",
  "limitSettings.options.count": "{count} excluidos",
  "limitSettings.switchAt.title": "Cambiar antes del límite",
  "limitSettings.switchAt.description":
    "Con Cambiar automáticamente, el siguiente turno empieza en el respaldo cuando a la ventana de uso más baja del proveedor solo le queda esto. Con Ofrecer el respaldo, el hilo sugiere el cambio en ese momento. Nunca a mitad de un turno, y solo a un proveedor con más margen.",
  "limitSettings.switchAt.off": "Solo cuando se detiene",
  "limitSettings.switchAt.custom": "Personalizado…",
  "limitSettings.switchAt.customLabel": "Porcentaje restante al que cambiar",
  "limitSettings.switchAt.customUnit": "% restante",
  "limitSettings.switchAt.customError": "Escribe un número entero de {min} a {max}.",
  "limitSettings.waitUnder.title": "Esperar si el reinicio está cerca",
  "limitSettings.waitUnder.description":
    "Si el uso que alcanzó el límite o el umbral se reinicia dentro de este tiempo, nada cambia, se canjea ni se gasta: el hilo espera y continúa en el mismo proveedor al reiniciarse. Si una ventana semanal también está llena, la espera no se aplica.",
  "limitSettings.subscription.title": "Continuar en una nueva suscripción automáticamente",
  "limitSettings.subscription.description":
    "Cuando un hilo espera por un límite de uso y su CLI inició sesión en otra suscripción con margen, continúa el hilo allí sin preguntar, esté o no activada la continuación automática. Un hilo cuyo último informe quedó bloqueado por un límite de uso también recibe el aviso del cambio. Un hilo que detuviste sigue detenido. Desactivado: el hilo muestra el cambio y espera tu confirmación. El proveedor y el modelo no cambian.",
  "limitSettings.redeem.title": "Canjear primero un reinicio guardado",
  "limitSettings.redeem.description":
    "Cuando un turno se detiene en el límite y una lectura de uso reciente confirma que la cuenta lo alcanzó, usa uno de los reinicios guardados de la cuenta (Claude y Codex los otorgan) y continúa en el mismo proveedor antes de cualquier respaldo. Como máximo uno por ventana de límite, nunca mientras se simulan límites.",
  "limitSettings.spend.title": "Gastar primero créditos de Codex",
  "limitSettings.spend.description":
    "Cuando un turno de Codex se detiene en el límite del plan y la cuenta tiene créditos pagados, continúa ese turno con créditos antes de cualquier respaldo. SpecWithCode nunca compra créditos ni cambia la recarga automática.",
  "limitSettings.api.title": "Usar primero créditos de API",
  "limitSettings.api.description":
    "Cuando un turno de una suscripción de Claude se detiene en el límite y una nueva lectura de uso lo confirma, continúa ese turno con el mismo modelo en una instancia de Claude facturada con créditos de la API de Anthropic (con su propia clave de API o un inicio de sesión en Claude Console), antes de cualquier respaldo. Con varias cuentas de API, un turno que una rechaza por falta de créditos pasa a la siguiente. El hilo vuelve a la suscripción cuando se reinicia el límite o en cuanto se desactiva esto. Nunca mientras se simulan límites. Sin esto, el aviso de límite igualmente ofrece cada cuenta como un botón.",
  "limitSettings.api.statusNext":
    "Continúa en {name} y luego en la siguiente de {count} cuentas de API",
  "limitSettings.api.statusOne": "Continúa en {name} cuando incluye el modelo del hilo",
  "limitSettings.api.statusNotReady": "{name} no está listo, así que nada cambia",
  "limitSettings.api.statusNeeds": "Necesita una cuenta de Claude API: añade una con su clave",
  "limitSettings.api.addKey": "Añadir una clave de API",
  "limitSettings.api.addAnother": "Añadir otra",
  "limitSettings.redeem.confirmTitle": "¿Canjear reinicios guardados automáticamente?",
  "limitSettings.redeem.confirmProject":
    "Los turnos de este proyecto que se detengan en un límite de uso confirmado canjearán uno de los reinicios guardados de la cuenta sin preguntar, como máximo uno por ventana de límite. Un reinicio canjeado no se recupera.",
  "limitSettings.redeem.confirmGlobal":
    "Los turnos que se detengan en un límite de uso confirmado canjearán uno de los reinicios guardados de la cuenta sin preguntar, como máximo uno por ventana de límite, en todos los proyectos que no lo cambien. Un reinicio canjeado no se recupera.",
  "limitSettings.redeem.confirm": "Canjear reinicios",
  "limitSettings.spend.confirmTitle": "¿Gastar créditos pagados de Codex automáticamente?",
  "limitSettings.spend.confirmProject":
    "Los turnos de este proyecto que se detengan en el límite del plan de Codex continuarán con los créditos pagados de la cuenta sin preguntar. Los créditos cuestan dinero y no se reembolsan.",
  "limitSettings.spend.confirmGlobal":
    "Los turnos que se detengan en el límite del plan de Codex continuarán con los créditos pagados de la cuenta sin preguntar, en todos los proyectos que no lo cambien. Los créditos cuestan dinero y no se reembolsan.",
  "limitSettings.spend.confirm": "Gastar créditos",
  "limitSettings.api.confirmTitle": "¿Usar créditos de Claude API automáticamente?",
  "limitSettings.api.confirmProject":
    "Los turnos de este proyecto que se detengan en un límite confirmado de la suscripción de Claude continuarán en tu instancia de Claude con clave de API sin preguntar, pasando a tu siguiente cuenta de API si una se queda sin créditos, y el hilo se queda allí hasta que se reinicie el límite. Cada turno que se ejecute allí, y cualquier hilo que se inicie desde allí, se factura a la organización de API de la clave con tarifas de API. SpecWithCode no puede leer ni limitar ese saldo; fija un límite de gasto en Claude Console.",
  "limitSettings.api.confirmGlobal":
    "Los turnos que se detengan en un límite confirmado de la suscripción de Claude continuarán en tu instancia de Claude con clave de API sin preguntar, pasando a tu siguiente cuenta de API si una se queda sin créditos, en todos los proyectos que no lo cambien, y el hilo se queda allí hasta que se reinicie el límite. Cada turno que se ejecute allí, y cualquier hilo que se inicie desde allí, se factura a la organización de API de la clave con tarifas de API. SpecWithCode no puede leer ni limitar ese saldo; fija un límite de gasto en Claude Console.",
  "limitSettings.api.confirm": "Usar créditos de API",
  "providerModels.count": { one: "{count} modelo", other: "{count} modelos" },
  "providerModels.favorites": { one: "{count} favorito", other: "{count} favoritos" },
  "providerModels.hidden": { one: "{count} oculto", other: "{count} ocultos" },
  "sidebar.needYou": { one: "te necesita", other: "te necesitan" },
  "sidebar.chatCount": { one: "{count} chat", other: "{count} chats" },
  "sidebar.openChatCount": { one: "{count} chat abierto", other: "{count} chats abiertos" },
};
