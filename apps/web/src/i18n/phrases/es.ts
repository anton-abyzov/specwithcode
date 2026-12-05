import type { PhraseCatalog } from "../phrases";
import { syncEs } from "./sync/es";
import { handoffEs } from "./handoff/es";
import { iphoneEs } from "./iphone/es";
import { machineLabelsEs } from "./machineLabels/es";
import { actionMachineEs } from "./actionMachine/es";
import { coordinatorMessagesEs } from "./coordinatorMessages/es";
import { providerSignInEs } from "./providerSignIn/es";
import { limitHopsEs } from "./limitHops/es";
import { installedPagesEs } from "./installedPages/es";
import { guidedTourEs } from "./guidedTour/es";
import { helperChatsEs } from "./helperChats/es";
import { skillInstallScopeEs } from "./skillInstallScope/es";
import { accountConnectorsEs } from "./accountConnectors/es";
import { mcpSignInEs } from "./mcpSignIn/es";
import { deviceStepsEs } from "./deviceSteps/es";
import { previewUnreachableEs } from "./previewUnreachable/es";
import { guidedAddEs } from "./guidedAdd/es";
import { starNoticeEs } from "./starNotice/es";
import { featureLoadEs } from "./featureLoad/es";

/** Spanish Settings titles and labels. "hilo" for thread, as in the message catalog. */
export const es: PhraseCatalog = {
  ...syncEs,
  ...skillInstallScopeEs,
  ...accountConnectorsEs,
  ...mcpSignInEs,
  ...deviceStepsEs,
  ...previewUnreachableEs,
  ...guidedAddEs,
  ...starNoticeEs,
  ...featureLoadEs,
  ...handoffEs,
  ...iphoneEs,
  ...machineLabelsEs,
  ...actionMachineEs,
  ...coordinatorMessagesEs,
  ...providerSignInEs,
  ...limitHopsEs,
  ...installedPagesEs,
  ...guidedTourEs,
  ...helperChatsEs,
  About: "Acerca de",
  "Accent color": "Color de acento",
  Account: "Cuenta",
  "Account name": "Nombre de la cuenta",
  "Accounts & integrations": "Cuentas e integraciones",
  Actions: "Acciones",
  "Add a device with a code": "Añadir un dispositivo con un código",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "Añade este proyecto en otra máquina. Cada máquina ejecuta su propio coordinador.",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "Convierte este proyecto y el mismo proyecto en otra máquina en un solo proyecto. Cada máquina conserva su propio coordinador.",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "Necesita una actualización: esta máquina usa una versión anterior a que cada máquina tuviera su propio coordinador.",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "Elige {project} en otra máquina. Se une a este proyecto y conserva su propio coordinador.",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "Elige {project} en otra máquina. Al vincularlos pasan a ser un solo proyecto; cada máquina conserva su propio coordinador.",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} se ha unido al proyecto; vuelve a intentarlo para terminar de registrarlo en {kept}.",
  "Runs its own coordinator for this project.": "Ejecuta su propio coordinador para este proyecto.",
  "Update SpecWithCode on {machine} to link projects.":
    "Actualiza SpecWithCode en {machine} para vincular proyectos.",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "Usa este equipo desde el navegador de un teléfono u otro ordenador, también cuando SpecWithCode Connect está desactivado o no se puede alcanzar. La app de SpecWithCode con la misma cuenta de Connect no necesita ningún código.",
  "Add a device": "Añadir un dispositivo",
  "Add a machine": "Añadir un equipo",
  "Add project starts in": "Carpeta inicial al añadir proyectos",
  Advanced: "Avanzado",
  "Advanced connections": "Conexiones avanzadas",
  "Adversarial review": "Revisión adversarial",
  "Agent browser access": "Acceso de los agentes al navegador",
  "Agent computer access": "Acceso de los agentes al ordenador",
  "Agent device access": "Acceso de los agentes a dispositivos",
  "Agent installation": "Instalación de agentes",
  "Agent instructions": "Instrucciones para agentes",
  Agents: "Agentes",
  "Agents are paused": "Los agentes están en pausa",
  "Alert when a thread needs you": "Avisar cuando un hilo te necesite",
  "Also back up syncs to the repository's remote":
    "Guardar también las sincronizaciones en el remoto del repositorio",
  "Also served by": "También servido por",
  "Also treat these as secrets": "Tratar también estos como secretos",
  App: "App",
  "App folder": "Carpeta de la app",
  "App folder size": "Tamaño de la carpeta de la app",
  Appearance: "Apariencia",
  Archive: "Archivar",
  "Archive confirmation": "Confirmación al archivar",
  "Archive inactive chats": "Archivar chats inactivos",
  "Archived threads": "Hilos archivados",
  Arguments: "Argumentos",
  "Artifacts and logs": "Artefactos y registros",
  Assistant: "Asistente",
  "Authorized clients": "Clientes autorizados",
  "Auto model routing": "Selección automática de modelo",
  "Auto-resolve verified merged threads": "Resolver automáticamente hilos fusionados y verificados",
  "Auto-resume limited threads": "Reanudar automáticamente hilos limitados",
  "Auto-show floating preview": "Mostrar automáticamente la vista previa flotante",
  "Automatic worktree cleanup": "Limpieza automática de worktrees",
  "Background activity": "Actividad en segundo plano",
  Behavior: "Comportamiento",
  "Binary path": "Ruta del ejecutable",
  "Bitbucket credentials": "Credenciales de Bitbucket",
  "Branch naming instructions": "Instrucciones para nombrar ramas",
  "Branch prefix": "Prefijo de rama",
  Browser: "Navegador",
  "Browser profile for agents": "Perfil de navegador para agentes",
  "Browser profiles": "Perfiles de navegador",
  "Browser recording frame rate": "Fotogramas por segundo de las grabaciones",
  "CODEX_HOME path": "Ruta de CODEX_HOME",
  "Capture animations": "Animaciones de captura",
  "Capture flash": "Destello de captura",
  "Capture shortcut": "Atajo de captura",
  "Capture sound": "Sonido de captura",
  "Chat history": "Historial de chats",
  "Chat width": "Ancho del chat",
  "ChatGPT account": "Cuenta de ChatGPT",
  "Check for updates automatically": "Buscar actualizaciones automáticamente",
  Checkouts: "Copias de trabajo",
  Chrome: "Chrome",
  "Chrome for agents": "Chrome para agentes",
  "Claude in Chrome (optional)": "Claude en Chrome (opcional)",
  "Claude workflow mode": "Modo de flujos de Claude",
  "Claude workflows": "Flujos de Claude",
  "Code & machines": "Código y equipos",
  "Code font": "Fuente del código",
  "Codex runtime": "Entorno de ejecución de Codex",
  "Collapse composer on scroll": "Contraer el editor al desplazarse",
  "Color scheme": "Esquema de colores",
  "Colors & themes": "Colores y temas",
  "Compact archived chats": "Compactar chats archivados",
  "Composer context": "Contexto del editor",
  Confirmations: "Confirmaciones",
  "Connect private machines automatically": "Conectar equipos privados automáticamente",
  "Context window indicator": "Indicador de ventana de contexto",
  "Continue threads after restarts": "Continuar hilos tras reiniciar",
  Contrast: "Contraste",
  "Could not check SpecWithCode Connect": "No se pudo comprobar SpecWithCode Connect",
  "Could not load your phones": "No se pudieron cargar tus teléfonos",
  "Cursor account": "Cuenta de Cursor",
  "Cursor account usage": "Uso de la cuenta de Cursor",
  "Custom worktree folder": "Carpeta de worktrees personalizada",
  Danger: "Zona de peligro",
  "Data & privacy": "Datos y privacidad",
  "Default browser appearance": "Apariencia predeterminada del navegador",
  "Default browser profile": "Perfil de navegador predeterminado",
  "Default browser viewport": "Tamaño de ventana predeterminado del navegador",
  "Default browser zoom": "Zoom predeterminado del navegador",
  "Default diff file state": "Estado predeterminado de archivos en el diff",
  "Default merge method": "Método de fusión predeterminado",
  "Default model": "Modelo predeterminado",
  "Delete confirmation": "Confirmación al eliminar",
  "Delete inactive worktrees": "Eliminar worktrees inactivos",
  "Delete merged worktrees": "Eliminar worktrees fusionados",
  "Delete old browser artifacts": "Eliminar artefactos antiguos del navegador",
  "Delete old rotated logs": "Eliminar registros rotados antiguos",
  "Delete old scratch folders": "Eliminar carpetas temporales antiguas",
  "Delete unchanged worktrees": "Eliminar worktrees sin cambios",
  "Delete worktrees with deleted threads": "Eliminar worktrees de hilos eliminados",
  "Design systems": "Sistemas de diseño",
  "Detailed history": "Historial detallado",
  "Device hosts": "Hosts de dispositivos",
  "Device hub": "Centro de dispositivos",
  Devices: "Dispositivos",
  Diagnostics: "Diagnóstico",
  "Diagnostics report": "Informe de diagnóstico",
  "Diff colors": "Colores del diff",
  "Diff layout": "Diseño del diff",
  "Different actions across environments": "Acciones distintas según el entorno",
  "Display name": "Nombre visible",
  "Download in the background": "Descargar en segundo plano",
  Driver: "Controlador",
  "Environment identification": "Identificación del entorno",
  "Environment-wide setting. Select an environment to change it.":
    "Ajuste de todo el entorno. Selecciona un entorno para cambiarlo.",
  Environments: "Entornos",
  Error: "Error",
  "Everyday work": "Trabajo diario",
  "Follow change request templates": "Seguir plantillas de solicitudes de cambio",
  "Follow-up behavior": "Comportamiento de seguimiento",
  "Font smoothing": "Suavizado de fuentes",
  General: "General",
  "Git fetch interval": "Intervalo de git fetch",
  "GitHub accounts and token": "Cuentas y token de GitHub",
  "GitHub sharing": "Compartir en GitHub",
  "Glass opacity": "Opacidad del cristal",
  "Google account": "Cuenta de Google",
  "Hardest work": "Trabajo más difícil",
  "Health check interval": "Intervalo de comprobación de estado",
  "Help improve SpecWithCode": "Ayuda a mejorar SpecWithCode",
  "Hide whitespace changes": "Ocultar cambios de espacios",
  "Hold webhooks while offline": "Retener webhooks sin conexión",
  "Host & collection": "Host y recopilación",
  "In-app notifications": "Notificaciones en la app",
  "Include app text": "Incluir texto de la app",
  "Install automatically": "Instalar automáticamente",
  "Instrumented application I/O": "E/S instrumentada de la aplicación",
  Integrations: "Integraciones",
  Interface: "Interfaz",
  "Interface font": "Fuente de la interfaz",
  "Keep active chats per project": "Chats activos por proyecto",
  "Keep awake while sessions work": "Mantener despierto mientras trabajan las sesiones",
  "Keep this project's threads ready to move":
    "Mantener los hilos de este proyecto listos para mover",
  "Keep threads ready to move": "Mantener los hilos listos para mover",
  Keybindings: "Atajos de teclado",
  Language: "Idioma",
  "Latest Failures": "Últimos fallos",
  "Learned model preferences": "Preferencias de modelo aprendidas",
  "Limited permissions": "Permisos limitados",
  "Linked routine": "Rutina vinculada",
  "Live Processes": "Procesos activos",
  "Live process tree": "Árbol de procesos activos",
  "Load balancing": "Balanceo de carga",
  "MCP connections": "Conexiones MCP",
  Machines: "Equipos",
  Messaging: "Mensajería",
  "Minimum tier": "Nivel mínimo",
  Model: "Modelo",
  "Model tier per task": "Nivel de modelo por tarea",
  "Model tiers": "Niveles de modelo",
  Models: "Modelos",
  Mods: "Mods",
  "Most Common Failures": "Fallos más comunes",
  Motion: "Movimiento",
  "Moving work": "Mover trabajo",
  "Moving work between machines": "Mover trabajo entre equipos",
  "Name and icon": "Nombre e icono",
  "Native sessions": "Sesiones nativas",
  "Network access": "Acceso a la red",
  "New keybinding": "Nuevo atajo",
  "New threads": "Hilos nuevos",
  "No hubs configured.": "No hay centros configurados.",
  "No matching routines": "No hay rutinas que coincidan",
  "No routines": "No hay rutinas",
  "No routines for active projects": "No hay rutinas para proyectos activos",
  "No routines match these filters": "Ninguna rutina coincide con estos filtros",
  "Open links in": "Abrir enlaces en",
  "Open source licenses": "Licencias de código abierto",
  Organization: "Organización",
  "Other machines": "Otros equipos",
  "Other thread alerts": "Otros avisos de hilos",
  Overrides: "Anulaciones",
  "Paid API models": "Modelos de API de pago",
  "Pair a phone": "Vincular un teléfono",
  "Pair a phone with a private QR code": "Vincular un teléfono con un código QR privado",
  "Panel animations": "Animaciones de paneles",
  "Pause running work after": "Pausar el trabajo en curso tras",
  Permissions: "Permisos",
  "Personal assistant": "Asistente personal",
  Phone: "Teléfono",
  "Plan mode (legacy)": "Modo plan (antiguo)",
  "Proactive panels": "Paneles proactivos",
  "Product improvement and diagnostics": "Mejora del producto y diagnóstico",
  Project: "Proyecto",
  "Project defaults and overrides": "Valores predeterminados y anulaciones del proyecto",
  "Project grouping": "Agrupación de proyectos",
  "Project order": "Orden de proyectos",
  "Project overview": "Resumen del proyecto",
  "Projects & threads": "Proyectos e hilos",
  "Prompt font": "Fuente del prompt",
  "Provider update checks": "Comprobación de actualizaciones de proveedores",
  Providers: "Proveedores",
  "Providers Auto may use": "Proveedores que puede usar Auto",
  "Publish agent activity": "Publicar la actividad de los agentes",
  "Purge deleted chats": "Purgar chats eliminados",
  "Quality preference": "Preferencia de calidad",
  "Quit shortcut": "Atajo para salir",
  "Reconnect the selected environment to change this setting.":
    "Vuelve a conectar el entorno seleccionado para cambiar este ajuste.",
  "Refresh upstreams at startup": "Actualizar upstreams al iniciar",
  "Regular and frontier models": "Modelos normales y de frontera",
  "Remove agent credits when merging": "Quitar créditos de agentes al fusionar",
  "Resource History": "Historial de recursos",
  "Resource monitor": "Monitor de recursos",
  "Resource timeline": "Cronología de recursos",
  "Response streaming": "Respuestas en streaming",
  "Response style": "Estilo de respuesta",
  "Restart automatically when idle": "Reiniciar automáticamente en reposo",
  "Restart when idle waits up to": "El reinicio en reposo espera hasta",
  "Retry once on the usual model": "Reintentar una vez con el modelo habitual",
  "Review depth": "Profundidad de la revisión",
  "Reviewer order": "Orden de revisores",
  "Rich text composer": "Editor de texto enriquecido",
  "Routine unavailable": "Rutina no disponible",
  Routines: "Rutinas",
  Runtime: "Entorno de ejecución",
  Search: "Buscar",
  "Search settings": "Buscar ajustes",
  "Secret files": "Archivos secretos",
  "Send shortcut": "Atajo para enviar",
  "Server environment": "Entorno del servidor",
  "Server listener": "Escucha del servidor",
  "Set on the Project page": "Se define en la página del proyecto",
  Settings: "Ajustes",
  "Settings breadcrumb": "Ruta de navegación de ajustes",
  Setup: "Configuración",
  "Setup unavailable": "Configuración no disponible",
  "Shadow home path": "Ruta del home sombra",
  "Show What you can do": "Mostrar «Qué puedes hacer»",
  "Show key presses in recordings": "Mostrar pulsaciones de teclas en las grabaciones",
  "Show mouse presses in recordings": "Mostrar clics del ratón en las grabaciones",
  "Show skills in slash menu": "Mostrar habilidades en el menú /",
  "Sidebar (inbox)": "Barra lateral (bandeja)",
  "Sidebar (legacy)": "Barra lateral (antigua)",
  "Simulator limit": "Límite del simulador",
  "Simulator support": "Compatibilidad con simulador",
  Skills: "Habilidades",
  "Slowest Spans": "Spans más lentos",
  SnapShots: "Instantáneas",
  "Snooze limited threads": "Posponer hilos limitados",
  "Source Control": "Control de versiones",
  "Source control": "Control de versiones",
  "Source control writer model": "Modelo de redacción para control de versiones",
  "Source control writing style": "Estilo de redacción para control de versiones",
  "Span Logs": "Registros de spans",
  "SpecWithCode Browser extension": "Extensión de navegador de SpecWithCode",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "Cuenta de SpecWithCode Connect",
  "SpecWithCode service": "Servicio de SpecWithCode",
  "Start from origin": "Empezar desde origin",
  Storage: "Almacenamiento",
  Submodules: "Submódulos",
  "Suggested prompts": "Prompts sugeridos",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "Reglas del equipo",
  Telegram: "Telegram",
  "Telegram channel": "Canal de Telegram",
  "Terminal font": "Fuente del terminal",
  "Text generation": "Generación de texto",
  "Text generation model": "Modelo de generación de texto",
  Themes: "Temas",
  "Third-party notices": "Avisos de terceros",
  "This connection does not have permission to change environment settings.":
    "Esta conexión no tiene permiso para cambiar los ajustes del entorno.",
  "This machine": "Este equipo",
  "Thread notifications": "Notificaciones de hilos",
  "Time format": "Formato de hora",
  "What threads show": "Qué muestran los hilos",
  "Top Span Names": "Nombres de spans más frecuentes",
  "Trace Diagnostics": "Diagnóstico de trazas",
  "Try first": "Probar primero",
  "Turn summary": "Resumen del turno",
  Typography: "Tipografía",
  "Unavailable selection": "Selección no disponible",
  "Unpin confirmation": "Confirmación al desfijar",
  "Update required": "Actualización necesaria",
  "Update track": "Canal de actualizaciones",
  "Usage data": "Datos de uso",
  "Usage reporting": "Informes de uso",
  "Usage reporting only": "Solo informes de uso",
  "Use Jev for decisions": "Usar Jev para decisiones",
  "Use machines with unknown usage": "Usar equipos con uso desconocido",
  "Use quota before it resets": "Usar la cuota antes de que se reinicie",
  "Use worktrees": "Usar worktrees",
  Variables: "Variables",
  Version: "Versión",
  "Voice calls with the coordinator": "Llamadas de voz con el coordinador",
  "WSL backend": "Backend de WSL",
  "WSL only": "Solo WSL",
  "Warn when the app folder is large": "Avisar cuando la carpeta de la app sea grande",
  "When a thread finishes": "Cuando termina un hilo",
  "Who can run work here": "Quién puede ejecutar trabajo aquí",
  "Word wrap": "Ajuste de línea",
  "Working section (beta)": "Sección En curso (beta)",
  Workspace: "Espacio de trabajo",
  "Worktree branch naming": "Nombres de ramas de worktree",
  "Worktree cleanup": "Limpieza de worktrees",
  "Worktree storage": "Almacenamiento de worktrees",
  Worktrees: "Worktrees",
  "Your data": "Tus datos",
  "specweave-studio.json is invalid": "specweave-studio.json no es válido",
  "Clear settings search": "Borrar la búsqueda de ajustes",
  "No settings found": "No se encontraron ajustes",
  "Settings search results": "Resultados de búsqueda de ajustes",
  "Settings sections": "Secciones de ajustes",
  "Settings section": "Sección de ajustes",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "Una lista breve en Resumen que se marca según lo que ya configuraste. Desaparece cuando todo está hecho.",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "Una nota breve al final de cada turno: qué está hecho, qué sigue y preguntas abiertas. Ayuda al siguiente equipo a continuar.",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "En esta copia de trabajo hay un specweave-studio.json que no se puede analizar, así que se ignoran todas las acciones e iconos que declara. Revisa la sintaxis JSON y los valores de los iconos.",
  "API keys, base URLs, and other per-instance CLI settings.":
    "Claves de API, URL base y otros ajustes de la CLI de esta instancia.",
  "Add provider": "Añadir proveedor",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "Añade equipos remotos con simuladores o emuladores instalados, y los entornos seleccionados se conectarán por SSH y configurarán las herramientas de dispositivos automáticamente.",
  "Adjust the contrast of colors and borders across the interface.":
    "Ajusta el contraste de colores y bordes en toda la interfaz.",
  "Allow workers": "Permitir workers",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "Incluir también las habilidades en el menú de comandos /. Las habilidades siempre aparecen al escribir $.",
  "Animate captured windows into your draft.": "Animar las ventanas capturadas hacia tu borrador.",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "Se añade al prompt de nombres. El modelo devuelve el nombre completo de la rama; no se añade prefijo ni sufijo.",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "Archivar los chats terminados tras 30 días sin actividad. Los chats en curso, detenidos, fijados o programados y los borradores guardados quedan protegidos. El historial sigue disponible. La limpieza de worktrees es una política aparte y conserva el trabajo sin confirmar o sin enviar.",
  "Ask before deleting a thread and its chat history.":
    "Preguntar antes de eliminar un hilo y su historial de chat.",
  "Ask before unpinning a thread from the pinned section.":
    "Preguntar antes de desfijar un hilo de la sección de fijados.",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "Auto solo elige entre proveedores activados aquí, con sesión iniciada y por debajo del umbral de uso. Un worker nunca pasa a un proveedor que desactives.",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "Reanudar automáticamente los hilos interrumpidos tras una actualización, un fallo o un reinicio del equipo en los entornos seleccionados.",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "Equilibrado usa los niveles de abajo. Ahorrar uso pasa el trabajo de texto rutinario (traducción, transcripciones, resúmenes, investigación) a modelos Economy. Siempre el mejor modelo mantiene cada tarea en su modelo habitual.",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "Los centros CLIProxyAPI informan de las cuotas de las cuentas de Codex y omiten las de Claude. Añadir un centro no conecta sus modelos a los chats de SpecWithCode.",
  "Check installed provider CLIs for newer available versions.":
    "Comprobar si hay versiones más nuevas de las CLI de proveedores instaladas.",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "Elige avisos de finalización, fallos y bloqueos. Los avisos de entrada necesaria tienen su propio interruptor abajo. Desconectar apaga todos los avisos del sistema.",
  "Choose colors for additions and deletions, including change counts.":
    "Elige los colores de añadidos y eliminaciones, incluidos los recuentos de cambios.",
  "Choose how Dev and Nightly environments are identified.":
    "Elige cómo se identifican los entornos Dev y Nightly.",
  "Choose how new worktree branches are named from your first message.":
    "Elige cómo se nombran las nuevas ramas de worktree a partir de tu primer mensaje.",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "Elige un entorno para editar su lista. Una acción añadida aquí se añade en todos los entornos seleccionados.",
  "Choose the sound played when capture starts.":
    "Elige el sonido que suena al empezar una captura.",
  "Choose when Enter sends a prompt or inserts a new line":
    "Elige cuándo Enter envía un prompt o inserta una nueva línea",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "Elige dónde se crean las nuevas copias aisladas. La carpeta del proyecto no cambia. Los worktrees existentes se quedan donde están.",
  "Code blocks, diffs, file previews, and the terminal.":
    "Bloques de código, diffs, vistas previas de archivos y el terminal.",
  "Combine matching repositories across environments.":
    "Combinar repositorios coincidentes entre entornos.",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "Comandos que se ejecutan en la copia de trabajo de este proyecto o en su worktree, con atajos opcionales.",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "Los agentes concisos empiezan por el resultado en unas pocas frases sencillas y envían a los coordinadores el resultado y la ruta o el enlace que lo demuestra, en lugar de repetir sus pasos. Los agentes detallados explican sus pasos. Los errores, las pruebas fallidas y los avisos de seguridad se muestran completos en ambos casos.",
  "Couldn't load the WSL backend state.": "No se pudo cargar el estado del backend de WSL.",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "Crea el worktree desde la rama coincidente más reciente en origin en lugar de tu rama local.",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "Crea los worktrees de este proyecto desde la rama coincidente más reciente en origin en lugar de la rama local.",
  "Current version of the application.": "Versión actual de la aplicación.",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "Eliminar las carpetas de la carpeta temporal que no hayan cambiado en esta cantidad de días. Las carpetas que usa un hilo, proyecto, sesión de agente, terminal o proceso en ejecución se conservan siempre. Las carpetas eliminadas no se copian a ningún sitio. Desactivado hasta que lo actives.",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "Eliminar los archivos de registro rotados inactivos tras esta cantidad de días. Los registros actuales se conservan.",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "Eliminar las capturas de navegador guardadas tras esta cantidad de días. Los enlaces a capturas antiguas dejarán de abrirse.",
  "Device that runs this provider.": "Dispositivo que ejecuta este proveedor.",
  "Device unavailable": "Dispositivo no disponible",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "Desactivado impide los flujos nativos y Ultracode. Bajo petición los inicia cuando lo pides. Automático activa Ultracode en los hilos que no lo definen. El interruptor de Ultracode propio de cada modelo y su nivel de razonamiento se configuran en el selector de modelos.",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "Borrar el registro de eventos sin procesar de los chats archivados y sin tocar durante esta cantidad de días. Sus mensajes, pasos, títulos y enlaces a pull requests siguen legibles. 2 días por defecto.",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "Cada cuenta tiene su propia instancia de Codex y su propio inicio de sesión. Elige la otra cuenta en la página de inicio de sesión.",
  "Enable a provider to choose its regular and frontier models.":
    "Activa un proveedor para elegir sus modelos normales y de frontera.",
  Environment: "Entorno",
  "Environment variables": "Variables de entorno",
  "Every routine here belongs to an archived project.":
    "Todas las rutinas de aquí pertenecen a un proyecto archivado.",
  "Everything outside code blocks and the terminal.":
    "Todo lo que no son bloques de código ni el terminal.",
  "Fetch and verify a new release as soon as it is found.":
    "Descargar y verificar una nueva versión en cuanto se encuentre.",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "Agrupar los hilos en curso y en seguimiento en una sección En curso. Vuelven arriba de la bandeja cuando te necesitan.",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "Por ejemplo, specweave-studio o studio/ produce studio/add-search. Déjalo vacío para no usar prefijo.",
  Headers: "Encabezados",
  "Higher values make menus, dialogs, and the composer more solid.":
    "Los valores altos hacen más sólidos los menús, los diálogos y el editor.",
  "Highlight mouse presses and held buttons in new recordings.":
    "Resaltar las pulsaciones y los botones mantenidos del ratón en las nuevas grabaciones.",
  "Hold mode also quits on two quick presses.":
    "El modo mantener también sale con dos pulsaciones rápidas.",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "Evitar la suspensión por inactividad mientras una sesión trabaja, para que los turnos en este equipo sigan. Cerrar la tapa lo suspende igualmente.",
  "Include text and controls when the app makes them available.":
    "Incluir texto y controles cuando la app los pone a disposición.",
  "Install and manage Antigravity.": "Instala y gestiona Antigravity.",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "Mantener los controles de rama y worktree bajo el editor cuando empieza un hilo.",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "Conservar el registro de eventos sin procesar de cada chat (detalle para reproducirlo) durante esta cantidad de días. La actividad anterior se integra en el propio chat: mensajes, pasos, títulos y enlaces a pull requests siguen legibles. Los chats vinculados a otro equipo o todavía en curso nunca se integran. 7 días por defecto.",
  "Link SpecWithCode Connect on the other machine":
    "Vincula SpecWithCode Connect en el otro equipo",
  "Make a join line there": "Crea allí una línea de unión",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "Marcar la carpeta de la app aquí cuando supere este tamaño o cuando una parte crezca 10 GB o más entre comprobaciones. El tamaño se comprueba cada seis horas. Solo aparece un aviso cuando al propio disco le queda poco espacio.",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "Velocidad máxima de grabación. 30 fps ahorra CPU y almacenamiento; 60 fps es más fluido.",
  "Measured a few minutes after the app starts, then every six hours.":
    "Se mide unos minutos después de iniciar la app y luego cada seis horas.",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "Modelo para los textos de control de versiones y los nombres de ramas o marcadores. Desactivado usa el modelo de generación de texto del entorno.",
  "Monospace font": "Fuente monoespaciada",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "Máximo de simuladores y emuladores que pueden ejecutarse a la vez en cada host de dispositivos. Iniciar otro falla hasta que se apague uno. Los dispositivos físicos no cuentan.",
  "No coding agent is installed and enabled there.":
    "Allí no hay ningún agente de código instalado y activado.",
  "No routines match this machine and project selection.":
    "Ninguna rutina coincide con este equipo y proyecto.",
  "No task routes below this tier, whatever its class allows.":
    "Ninguna tarea baja de este nivel, permita lo que permita su clase.",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "Avisos de dependencias, recursos y herramientas opcionales que usa SpecWithCode.",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "Avisar cuando un hilo necesite tu respuesta o aprobación. Primero conecta las notificaciones de arriba. Desconectar tiene prioridad sobre este interruptor en este dispositivo.",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "Desactivado por defecto. El servidor solo envía eventos de uso del producto cuando STUDIO_TELEMETRY_ENABLED vale true en su entorno.",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "En este equipo, reiniciar una actualización descargada de la app tras cinco minutos sin actividad de teclado o ratón, cuando no haya trabajo ni preguntas pendientes. Nunca detiene el trabajo en curso. Desactívalo para instalar la app al salir o con Reiniciar. Cada equipo mantiene su propio ajuste.",
  "One literal argument per row, in launch order.":
    "Un argumento literal por fila, en orden de ejecución.",
  "One moment.": "Un momento.",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "Uno por línea, como en .gitignore: settings.local.json o config/keys/. Una copia solo los ofrece cuando incluyes secretos. Una entrada con ~/, como ~/.config/acme/token.json, se muestra para que la copies tú; los archivos de inicio de sesión y de arranque nunca se muestran.",
  "Only the box you write prompts in. Mono works well here.":
    "Solo el cuadro donde escribes los prompts. Aquí funciona bien una fuente monoespaciada.",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "Abrir primero los pull requests vinculados. Si no, abrir Cambios cuando se editen al menos 3 archivos o 50 líneas.",
  "Optional marker shown in the picker.": "Marca opcional que se muestra en el selector.",
  "Order of projects in the sidebar project picker and command palette.":
    "Orden de los proyectos en el selector de proyectos de la barra lateral y en la paleta de comandos.",
  "Page zoom applied to new browser tabs.":
    "Zoom de página aplicado a las nuevas pestañas del navegador.",
  "Paste the join line here": "Pega aquí la línea de unión",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "Eliminar definitivamente los mensajes, pasos y adjuntos de los chats eliminados hace esta cantidad de días, para mantener pequeña la base de datos. 7 días por defecto; no se puede deshacer.",
  "Preparing managed setup.": "Preparando la configuración gestionada.",
  "Preparing sign-in.": "Preparando el inicio de sesión.",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "Los perfiles separan cookies e inicios de sesión. Los datos de incógnito se borran al cerrar la app. Los agentes abren cada pestaña sin sesión a menos que elijas un perfil para ellos.",
  "Prompt sent to the agent": "Prompt enviado al agente",
  "Provider setup is read-only.": "La configuración del proveedor es de solo lectura.",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "Envía cada sincronización a origin en refs/specwithcode/handoff, incluidos los archivos sin confirmar y sin seguimiento. Mover no lo necesita. Tus ramas nunca se envían.",
  Query: "Consulta",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "Muestra los límites del plan y el historial de Cursor leyendo el inicio de sesión de Cursor de este equipo. Cursor no tiene una API pública de uso, así que sigue desactivado hasta que lo actives.",
  "Turn on Cursor account usage?": "¿Activar el uso de la cuenta de Cursor?",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "Cursor no tiene una API pública de uso. La app lee tu inicio de sesión de Cursor y llama a endpoints privados de Cursor, lo que según Cursor incumple sus términos y puede hacer que bloqueen tu cuenta.",
  "Reconnect this device to set up its provider, or select another device.":
    "Vuelve a conectar este dispositivo para configurar su proveedor, o selecciona otro dispositivo.",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "Actualizar en segundo plano el estado, las versiones y los modelos de los proveedores. 0 lo desactiva.",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "Quitar las líneas de crédito de agentes reconocidas de los mensajes de merge y squash de GitHub, manteniendo a los coautores humanos. Incluye el auto-merge. Excluye colas de merge, merges de pilas y commits existentes.",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "Eliminar los worktrees sin uso al eliminar hilos activos o archivados. Los worktrees con cambios locales se conservan.",
  Rename: "Renombrar",
  "Require a second click on the inline archive action before a thread is archived.":
    "Pedir un segundo clic en la acción de archivar en línea antes de archivar un hilo.",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "Resolver solo cuando todos los pull requests relevantes estén fusionados y el último turno haya registrado pruebas de entrega: push, merge, despliegue y verificación. Un merge solo o pruebas desconocidas mantienen el hilo activo.",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "Reducir a una sola línea el editor de un hilo existente al desplazar la conversación. Enfoca el editor o empieza a escribir para expandirlo de nuevo.",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Recuperar Build/Plan, /plan, /default y Mayús+Tab. Desactivado usa el modo build.",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "Recuperar los árboles de hilos por proyecto en lugar de la barra lateral plana predeterminada.",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "Recuperar las pestañas Proyectos y Recientes con fijado y posponer en lugar de proyectos y chats.",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "Reanudar las conversaciones de los agentes como hilos de SpecWithCode.",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "Reanudar las paradas por límite de uso a la hora de reinicio indicada. Cada hilo puede cancelar su continuación programada.",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "Ejecutar la distribución de WSL seleccionada junto a Windows. Los proyectos siguen en su sistema de archivos actual.",
  "Selected by SpecWithCode.": "Elegido por SpecWithCode.",
  "Set how fast panels open and close.":
    "Define la velocidad con que se abren y cierran los paneles.",
  "Set how wide messages and the composer can grow on large screens.":
    "Define cuánto pueden ensancharse los mensajes y el editor en pantallas grandes.",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "Define si el panel de diff ignora por defecto los cambios que solo afectan a espacios.",
  "Shared Codex config, sessions, and state.":
    "Configuración, sesiones y estado compartidos de Codex.",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "Mostrar Percy, tu asistente personal, en la barra lateral y en la paleta de comandos. Desactivado lo oculta sin borrar sus chats.",
  "Show a gentle cue on the captured window.":
    "Mostrar una señal discreta en la ventana capturada.",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "Mostrar un aviso cuando otro hilo termine, falle o necesite una respuesta o aprobación mientras esta app tiene el foco.",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "Mostrar los diffs apilados o en paralelo. El interruptor de la barra del diff también lo cambia.",
  "Show formatted Markdown as you type.": "Mostrar el Markdown formateado mientras escribes.",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "Mostrar las teclas y atajos pulsados en las nuevas grabaciones. Se excluyen los campos de contraseña.",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "Mostrar la vista previa flotante cuando un agente abre un navegador o un dispositivo, salvo que el agente indique lo contrario.",
  "Shown for this project group in the sidebar and thread lists.":
    "Se muestra para este grupo de proyectos en la barra lateral y en las listas de hilos.",
  "Shown in the provider list and model picker.":
    "Se muestra en la lista de proveedores y en el selector de modelos.",
  "Shown in the provider list, the model picker and Limits.":
    "Se muestra en la lista de proveedores, en el selector de modelos y en Límites.",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "Muestra el uso de la ventana de contexto como un indicador circular en el editor, con el punto en que se compacta la conversación.",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "Posponer las paradas por límite de uso hasta la hora de reinicio indicada. Combínalo con la reanudación automática para continuar al despertar.",
  "Source Control Providers": "Proveedores de control de versiones",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "Empezar con los archivos expandidos o contraídos al abrir diffs o la pestaña Código de un pull request.",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "Por defecto, Auto gasta el uso de la suscripción. Los proveedores que cobran por token (créditos de API) quedan fuera salvo que se permitan aquí, y solo hasta el nivel que elijas. Auto nunca añade una clave, inicia sesión ni compra créditos.",
  "Switches the hosted app release channel.": "Cambia el canal de versiones de la app alojada.",
  "System default follows your browser or OS clock preference.":
    "El valor del sistema sigue la preferencia de reloj del navegador o del sistema operativo.",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "Tamaño de la pestaña para ti y los agentes. Ajustar llena el panel; los demás tamaños muestran la barra de dispositivo.",
  "Terminal output, independent from code blocks and diffs.":
    "Salida del terminal, independiente de los bloques de código y los diffs.",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "El nivel más barato que puede usar cada tipo de tarea. El código, la revisión, el diseño y la animación final nunca bajan de Standard; el resto del trabajo se queda en Frontier. Las tareas poco claras mantienen su modelo habitual.",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "El esquema de colores que se pide preferir a las páginas. Sistema sigue el ajuste del sistema operativo.",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "El modelo normal hace el trabajo diario; el modelo de frontera se usa cuando se pide el más potente, como una revisión a profundidad de frontera.",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "Después, el trabajo en curso se detiene para la actualización, la app se reinicia y los hilos en curso y en cola continúan tras ella.",
  "This routine no longer exists or is outside the selected project scope.":
    "Esta rutina ya no existe o está fuera de los proyectos seleccionados.",
  "Try again in a moment.": "Vuelve a intentarlo en un momento.",
  "Update this environment to manage Antigravity.":
    "Actualiza este entorno para gestionar Antigravity.",
  "Use the repository's template for change request descriptions when available.":
    "Usar la plantilla del repositorio para las descripciones de solicitudes de cambio cuando exista.",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "Usar un suavizado de texto en escala de grises más fino en lugar del predeterminado de macOS.",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "Se usa para los títulos de hilos y otros textos generados en los dispositivos conectados con este proveedor. Control de versiones puede anularlo.",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "Se usa CURSOR_API_KEY. Quítala del entorno de este proveedor para iniciar sesión desde el navegador.",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "WSL no está disponible, así que se usa Windows. Desactiva WSL para borrar esta preferencia.",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "Cuando un modelo posterior de una vía tiene mucha cuota de suscripción disponible y esa cuota se reinicia pronto (la ventana de 5 horas en 90 minutos, la semanal en un día), el worker empieza allí para que el primer modelo conserve su cuota. Solo elige modelos que ya están en la vía y solo por ventanas de cuota que informa una suscripción.",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "Cuando un proyecto tiene más chats que esto, se archivan los terminados más antiguos. El historial sigue disponible y Desarchivar recupera un chat. Los chats en curso, en espera, fijados o con actividad reciente nunca se archivan.",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "Cuando un hilo que Auto movió falla por un motivo que un modelo más potente podría resolver, continúa una vez, en el mismo hilo, con el modelo que habría usado sin Auto. Una tarea delegada informa de su fallo al hilo que la inició, que puede reintentarla una vez con ese modelo. Los límites de uso quedan para las reglas de respaldo de arriba.",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "Dónde se abren los enlaces del chat y del terminal. ⌘/Ctrl-clic omite el navegador de la app.",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "Qué modelo de cada proveedor revisa mientras el orden de revisores está vacío. Un modelo de frontera es más lento y consume más del plan; configura los modelos en Modelos normales y de frontera.",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "Qué habilidades carga cada agente en esta carpeta, con versiones de vskill y desviaciones.",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "Ajustar las líneas largas en bloques de código, diffs y vistas previas de archivos por defecto.",
  "Save usage": "Ahorrar uso",
  Balanced: "Equilibrado",
  "Best model always": "Siempre el mejor modelo",
  Disabled: "Desactivado",
  "On request": "Bajo petición",
  Automatic: "Automático",
  Mixed: "Mixto",
  Add: "Añadir",
  "Add custom model": "Añadir modelo propio",
  "Add to favorites": "Añadir a favoritos",
  "Add variable": "Añadir variable",
  "Add {name} to favorites": "Añadir {name} a favoritos",
  All: "Todos",
  "All connected machines": "Todas las máquinas conectadas",
  Authenticated: "Sesión iniciada",
  "Authenticated · {account}": "Sesión iniciada · {account}",
  Available: "Disponible",
  "CLI not detected on PATH.": "CLI no encontrada en PATH.",
  Cancel: "Cancelar",
  "Checking provider status": "Comprobando el estado del proveedor",
  "Clear {name}": "Borrar {name}",
  "Custom models are always shown in the picker":
    "Los modelos propios siempre se muestran en el selector",
  "Custom models: {reach}.": "Modelos propios: {reach}.",
  "Disable all": "Desactivar todos",
  "Edit name and options": "Editar nombre y opciones",
  "Edit {name}": "Editar {name}",
  "Enable all": "Activar todos",
  "Enable {name}": "Activar {name}",
  "Enter a model slug.": "Escribe el identificador del modelo.",
  Favorites: "Favoritos",
  "Filter models": "Filtrar modelos",
  "Model ID": "ID del modelo",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "Las estrellas y flechas solo ordenan el selector de modelos. El modelo que toma el relevo al llegar a un límite de uso se define en Orden de respaldo y Niveles de modelo.",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "Para un modelo que esta lista aún no muestra. Escribe el ID exacto que acepta el proveedor; se envía tal cual.",
  "Hidden from picker": "Ocultos en el selector",
  "Model slugs must be {max} characters or less.":
    "El identificador del modelo debe tener {max} caracteres o menos.",
  "Move down": "Bajar",
  "Move up": "Subir",
  "Move {name} down": "Bajar {name}",
  "Move {name} up": "Subir {name}",
  "Needs attention": "Requiere atención",
  "No models match.": "Ningún modelo coincide.",
  "No models reported for this provider yet.":
    "Este proveedor aún no ha informado de ningún modelo.",
  "Not authenticated": "Sin sesión iniciada",
  "Not authenticated · {account}": "Sin sesión iniciada · {account}",
  "Not found": "No encontrado",
  "Remove custom model": "Quitar modelo propio",
  "Remove from favorites": "Quitar de favoritos",
  "Remove {name}": "Quitar {name}",
  "Remove {name} from favorites": "Quitar {name} de favoritos",
  "SDK access and billing": "Acceso al SDK y facturación",
  "Select {name}": "Seleccionar {name}",
  "Show {name} in the model picker": "Mostrar {name} en el selector de modelos",
  "Shown in picker": "Visible en el selector",
  "Stored secret - enter a new value to replace":
    "Secreto guardado: escribe un valor nuevo para reemplazarlo",
  "That custom model is already saved.": "Ese modelo propio ya está guardado.",
  "That model is already built in.": "Ese modelo ya viene incluido.",
  "The provider failed its startup checks.": "El proveedor no superó las comprobaciones de inicio.",
  "This device": "Este dispositivo",
  "This machine: {name}": "Este equipo: {name}",
  "This project": "Este proyecto",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "El proveedor está instalado, pero desactivado para nuevas sesiones en SpecWithCode.",
  Unavailable: "No disponible",
  "Waiting for the server to report installation and authentication details.":
    "Esperando a que el servidor informe de la instalación y la autenticación.",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "Grok Build (Cursor account) está desactivado en este equipo, así que no se buscan los modelos de la cuenta. Actívalo y completa la configuración para ver los modelos disponibles.",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach}: favoritos, visibilidad y orden. Estas preferencias siguen al ID de la instancia del proveedor, incluidas las ranuras predeterminadas equivalentes en otras máquinas.",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "{name} se borró porque cambió la dirección del servidor. Vuelve a escribirlo para usarlo allí.",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Usa el Agent SDK de Cursor con un bucle de agente local e inferencia alojada. Inicia sesión con tu cuenta de Cursor o usa una clave de API. El acceso al SDK puede requerir un plan de pago de Cursor; los modelos y el uso dependen de tu cuenta.",
  "Cursor API key": "Clave de API de Cursor",
  "Optional. Overrides browser sign-in for this provider.":
    "Opcional. Sustituye el inicio de sesión en el navegador para este proveedor.",
  "Paste API key": "Pega la clave de API",
  "Meta API key": "Clave de API de Meta",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "Opción opcional de pago por uso. Wonder Full requiere iniciar sesión con la suscripción nativa.",
  "The provider is installed, but the server could not fully verify it.":
    "El proveedor está instalado, pero el servidor no pudo verificarlo por completo.",
  "Actions for {name}": "Acciones para {name}",
  "Add project": "Añadir proyecto",
  "All machines": "Todas las máquinas",
  "Archive project": "Archivar proyecto",
  "Archived chats": "Chats archivados",
  "Archived projects": "Proyectos archivados",
  "Automated projects": "Proyectos automáticos",
  "Chat name": "Nombre del chat",
  Chats: "Chats",
  "Choose an available machine before starting a new chat.":
    "Elige una máquina disponible antes de empezar un chat nuevo.",
  "Could not archive this chat": "No se pudo archivar este chat",
  "Could not change notifications for {name}":
    "No se pudieron cambiar las notificaciones de {name}",
  "Could not move {name}": "No se pudo mover {name}",
  "Could not rename the project. Try again.":
    "No se pudo renombrar el proyecto. Inténtalo de nuevo.",
  "Could not rename this chat. Try again.": "No se pudo renombrar este chat. Inténtalo de nuevo.",
  "Could not reopen this chat": "No se pudo reabrir este chat",
  "Could not resolve this chat": "No se pudo resolver este chat",
  Design: "Diseño",
  Designs: "Diseños",
  "Drop here to pin": "Suelta aquí para fijar",
  "Filter and sort chats": "Filtrar y ordenar chats",
  "Filter and sort chats, filter active": "Filtrar y ordenar chats, filtro activo",
  "Its machine": "Su máquina",
  Machine: "Máquina",
  "Move to project…": "Mover a un proyecto…",
  "Chat settings": "Ajustes del chat",
  "New chat": "Nuevo chat",
  "New project": "Nuevo proyecto",
  "No chats on {machine} match this filter.": "Ningún chat en {machine} coincide con este filtro.",
  "No project": "Sin proyecto",
  "Not the same project": "No es el mismo proyecto",
  Notifications: "Notificaciones",
  "Notifications off": "Notificaciones desactivadas",
  "On {machine}": "En {machine}",
  Open: "Abrir",
  Overview: "Resumen",
  "Pin project": "Fijar proyecto",
  Pinned: "Fijado",
  "Project machine unavailable": "La máquina del proyecto no está disponible",
  "Project name": "Nombre del proyecto",
  Projects: "Proyectos",
  "Rename project": "Renombrar proyecto",
  Reopen: "Reabrir",
  "Reset to defaults": "Restablecer valores predeterminados",
  Resolve: "Resolver",
  "Restore project": "Restaurar proyecto",
  Review: "Revisar",
  "Set up": "Configurar",
  "Show all": "Mostrar todo",
  "Show fewer": "Mostrar menos",
  "Show more": "Mostrar más",
  "Show {count} more": "Mostrar {count} más",
  "Showing chats on {machine}. Show all machines":
    "Mostrando chats en {machine}. Mostrar todas las máquinas",
  "Unpin project": "Desfijar proyecto",
  "Untitled chat": "Chat sin título",
  "Could not archive {name}": "No se pudo archivar {name}",
  "Could not restore {name}": "No se pudo restaurar {name}",
  "No chats yet. Threads agents started are on their project page.":
    "Aún no hay chats. Los hilos que iniciaron los agentes están en la página de su proyecto.",
  "No chats yet.": "Aún no hay chats.",
  "No chats match this filter.": "Ningún chat coincide con este filtro.",
  Today: "Hoy",
  Yesterday: "Ayer",
  "Previous 7 days": "Últimos 7 días",
  "Previous 30 days": "Últimos 30 días",
  Older: "Anteriores",
  "All chats": "Todos los chats",
  "Needs you": "Te necesitan",
  Working: "En curso",
  Offline: "Sin conexión",
  Idle: "Inactivos",
  Resolved: "Resueltos",
  Status: "Estado",
  "Last activity": "Última actividad",
  "Agent threads": "Hilos de agentes",
  "Group by": "Agrupar por",
  "Sort by": "Ordenar por",
  Active: "Activos",
  "Any time": "Cualquier momento",
  "Last day": "Último día",
  "Last 7 days": "Últimos 7 días",
  "Last 30 days": "Últimos 30 días",
  Hide: "Ocultar",
  Show: "Mostrar",
  Date: "Fecha",
  None: "Ninguno",
  "Date created": "Fecha de creación",
  Name: "Nombre",
  "Waiting for background work": "Esperando trabajo en segundo plano",
  "Run failed": "La ejecución falló",
  "Status unknown": "Estado desconocido",
  "fallback for {model} ({reason})": "sustituto de {model} ({reason})",
  "saved model {model}": "modelo guardado {model}",
  "{machine} can't be reached": "No se puede acceder a {machine}",
  "runs on {machine}": "se ejecuta en {machine}",
  "Add an MCP server": "Añadir un servidor MCP",
  "Server name": "Nombre del servidor",
  search: "buscar",
  "How the tool reaches the server": "Cómo llega la herramienta al servidor",
  Command: "Comando",
  npx: "npx",
  "Arguments, one per line": "Argumentos, uno por línea",
  "Environment, KEY=value per line": "Entorno, KEY=value por línea",
  "Headers, Name: value per line": "Cabeceras, Name: value por línea",
  "Add it to": "Añadirlo a",
  "Checking…": "Comprobando…",
  Preview: "Vista previa",
  "Review the change": "Revisa el cambio",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "Se guarda una copia de seguridad, así que puedes deshacerlo. Las herramientas aplican el cambio la próxima vez que se inicien.",
  "Saving…": "Guardando…",
  Save: "Guardar",
  Copied: "Copiado",
  "Copy location": "Copiar ubicación",
  "Set by this project's settings": "Definido por la configuración de este proyecto",
  "Managed in your ChatGPT account": "Se gestiona en tu cuenta de ChatGPT",
  "Close details": "Cerrar detalles",
  Source: "Origen",
  Transport: "Transporte",
  "Access owner": "Propietario del acceso",
  "{value} manages native access": "{value} gestiona el acceso nativo",
  Session: "Sesión",
  "Not checked": "Sin comprobar",
  "Other declarations": "Otras declaraciones",
  "Not declared in any tool shown.": "No está declarado en ninguna de las herramientas mostradas.",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "La confianza del proyecto, los permisos de la cuenta y la política de ejecución pueden impedir su uso. Los permisos de proyecto de SpecWithCode solo se aplican a las llamadas que gestiona SpecWithCode.",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "No se pudieron revisar algunas fuentes: {value}. Los resultados están incompletos.",
  "Connection limit reached. Results are incomplete.":
    "Se alcanzó el límite de conexiones. Los resultados están incompletos.",
  "No declarations could be confirmed.": "No se pudo confirmar ninguna declaración.",
  "No MCP declarations found in the inspected configuration files.":
    "No se encontraron declaraciones MCP en los archivos de configuración revisados.",
  "Search servers, plugins, folders": "Buscar servidores, plugins, carpetas",
  "Search connections": "Buscar conexiones",
  "Filter by AI tool": "Filtrar por herramienta de IA",
  "Show tools": "Mostrar herramientas",
  "Filter by status": "Filtrar por estado",
  "Show servers": "Mostrar servidores",
  Density: "Densidad",
  Compact: "Compacta",
  Detailed: "Detallada",
  "No connections match these filters.{button}":
    "Ninguna conexión coincide con estos filtros.{button}",
  "Clear filters": "Quitar filtros",
  "Status legend": "Leyenda de estados",
  "Configured MCP connections by AI tool": "Conexiones MCP configuradas por herramienta de IA",
  Server: "Servidor",
  "Showing {length} of {length2} servers. {button}":
    "Mostrando {length} de {length2} servidores. {button}",
  "Plugins · {length}": "Plugins · {length}",
  " · From your ChatGPT account": " · De tu cuenta de ChatGPT",
  "About this list: sources and limits": "Sobre esta lista: fuentes y límites",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} Activado significa que la entrada está activada en su archivo; no se comprueban el inicio de sesión ni la disponibilidad de la sesión.",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}Los plugins solo cuentan cuando están activados. Los cambios solo van a archivos de usuario, cada uno con vista previa y copia de seguridad para poder deshacerlo. Copiar ubicación copia el archivo y la clave, nunca el comando, la URL ni los secretos. Las apps de cuenta de Codex en caché aparecen; su acceso actual a la cuenta no se comprueba. Los conectores de cuenta sin declaración local ni caché no aparecen. No se inventarían la configuración gestionada, las configuraciones de carpetas superiores ni los perfiles de cliente alternativos. Que los nombres coincidan no demuestra que coincidan los servidores o las cuentas.",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "Escaneado {value} · Las sesiones en curso pueden conservar su configuración anterior",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "Configuración de esta máquina. No se comprueban las instrucciones cargadas, las herramientas en tiempo de ejecución ni el inicio de sesión. Otras máquinas tienen su propia configuración.",
  "Account app cached": "App de cuenta en caché",
  "Skills enabled": "Skills activadas",
  "Skills disabled": "Skills desactivadas",
  "Enabled in config": "Activado en la configuración",
  "Disabled in config": "Desactivado en la configuración",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}Conecta este equipo para revisar sus configuraciones MCP.",
  "Filesystem read access is required to inspect configurations on this machine.":
    "Se necesita acceso de lectura al sistema de archivos para revisar las configuraciones de este equipo.",
  "Scanning…": "Escaneando…",
  "Refresh configurations": "Actualizar configuraciones",
  "Could not inspect connections. {error}": "No se pudieron revisar las conexiones. {error}",
  "Undoing…": "Deshaciendo…",
  Undo: "Deshacer",
  "Reading native configurations…": "Leyendo configuraciones nativas…",
  "Rename…": "Cambiar nombre…",
  "Delete…": "Eliminar…",
  Checking: "Comprobando",
  "Check again": "Volver a comprobar",
  Rescanning: "Reescaneando",
  Rescan: "Reescanear",
  "New design system": "Nuevo sistema de diseño",
  "Search design systems": "Buscar sistemas de diseño",
  "Search by name": "Buscar por nombre",
  "Pending proposals": "Propuestas pendientes",
  "Loading proposals…": "Cargando propuestas…",
  "No proposals are waiting for review.": "No hay propuestas esperando revisión.",
  "New: ": "Nuevo: ",
  "Update: ": "Actualización: ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "Los sistemas de diseño dan a los diseños de SpecWithCode tus tokens y componentes reales. Los sistemas de un proyecto se guardan en su carpeta y viajan con el repositorio; los sistemas de Playground se quedan en este equipo.",
  "Loading design systems…": "Cargando sistemas de diseño…",
  "No design systems yet. Start one with New design system.":
    "Aún no hay sistemas de diseño. Crea uno con Nuevo sistema de diseño.",
  Owner: "Propietario",
  Sources: "Fuentes",
  Updated: "Actualizado",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} tokens · {componentCount} componentes",
  "Loading…": "Cargando…",
  "Removing…": "Quitando…",
  Remove: "Quitar",
  "Installing…": "Instalando…",
  "Install / update agent": "Instalar / actualizar agente",
  "From the ACP Registry": "Del ACP Registry",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "El ACP Registry es el catálogo público de agentes de programación creados sobre Agent Client Protocol, un estándar abierto que permite a cualquier app manejar cualquier agente. La app instala en este equipo el agente que elijas. {a}",
  "About ACP": "Acerca de ACP",
  "More agents": "Más agentes",
  "Search the full registry, or add an agent by ID or local command":
    "Busca en todo el registro o añade un agente por ID o comando local",
  "Search ACP Registry": "Buscar en el ACP Registry",
  "Search agents…": "Buscar agentes…",
  "Enter manually": "Introducir manualmente",
  "Local ACP command": "Comando ACP local",
  "Searching the ACP Registry.": "Buscando en el ACP Registry.",
  "Refreshing ACP Registry results.": "Actualizando resultados del ACP Registry.",
  "Searching the registry...": "Buscando en el registro...",
  "No compatible agents found": "No se encontraron agentes compatibles",
  "Try a broader search.": "Prueba una búsqueda más amplia.",
  "About {name}": "Acerca de {name}",
  Added: "Añadido",
  "Logging out": "Cerrando sesión",
  "Log out": "Cerrar sesión",
  "Project for ACP sessions": "Proyecto para sesiones ACP",
  Loading: "Cargando",
  "List sessions": "Listar sesiones",
  Refresh: "Actualizar",
  Imported: "Importado",
  Importing: "Importando",
  Import: "Importar",
  Deleting: "Eliminando",
  Delete: "Eliminar",
  "Load more": "Cargar más",
  "Agent providers": "Proveedores de agentes",
  "Configure non-secret routing. Headers are write-only.":
    "Configura el enrutamiento sin secretos. Las cabeceras son de solo escritura.",
  "List providers": "Listar proveedores",
  "Project for ACP providers": "Proyecto para proveedores ACP",
  Configured: "Configurado",
  " · Required": " · Obligatorio",
  Saving: "Guardando",
  Disable: "Desactivar",
  "active chat limit": "límite de chats activos",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} chats",
  Custom: "Personalizado",
  "No limit": "Sin límite",
  "{input} chats": "{input} chats",
  "Active chats to keep": "Chats activos que mantener",
  "Add an API account": "Añadir una cuenta de API",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "Los turnos en esta cuenta se cobran por token de sus créditos a precios de API, no de tu suscripción. Crea la clave en la {console}. Añade una cuenta por clave; cuando una se quede sin créditos, un hilo detenido puede continuar en la siguiente.",
  "API key": "Clave de API",
  "Workspace ID (optional)": "ID del workspace (opcional)",
  "A workspace ID starts with wrkspc_.": "Un ID de workspace empieza por wrkspc_.",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "Necesario para una clave que no está limitada a un workspace (claves de usuario, sk-ant-usr…). Cópialo desde Settings → Workspaces en Claude Console.",
  "Name (optional)": "Nombre (opcional)",
  "This device cannot change providers on that machine.":
    "Este dispositivo no puede cambiar proveedores en ese equipo.",
  "Adding…": "Añadiendo…",
  "Add account": "Añadir cuenta",
  "Add Claude account": "Añadir cuenta de Claude",
  "Copy command": "Copiar comando",
  "Check sign-in": "Comprobar inicio de sesión",
  "e.g. Work or Marketing": "p. ej., Trabajo o Marketing",
  Done: "Hecho",
  "Finish later": "Terminar más tarde",
  "Adding account…": "Añadiendo cuenta…",
  Continue: "Continuar",
  "Add ChatGPT account": "Añadir cuenta de ChatGPT",
  "e.g. Personal or Work": "p. ej., Personal o Trabajo",
  "Add an account or configure a provider on {environmentLabel}.":
    "Añade una cuenta o configura un proveedor en {environmentLabel}.",
  "Built-in providers": "Proveedores integrados",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "Grok Build CLI ejecuta la CLI de grok que ya está en {environmentLabel}. ¿No hay CLI allí? Añade abajo el agente del registro Grok Build; instala su propia copia.",
  "How to connect": "Cómo conectar",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Cuenta de Cursor (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "Ejecuta el comando grok en este equipo, con su propio inicio de sesión o una clave de API de xAI.",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Para un plan de Cursor o una clave de API de Cursor. Usa el SDK de Cursor; no hace falta CLI.",
  "Enter an official registry ID and any local executable or auth override.":
    "Introduce un ID oficial del registro y, si hace falta, un ejecutable local o una anulación de autenticación.",
  "Search registry": "Buscar en el registro",
  Docs: "Documentación",
  Label: "Etiqueta",
  "Shown in the provider list.": "Se muestra en la lista de proveedores.",
  "e.g. Work": "p. ej., Trabajo",
  "Instance ID": "ID de instancia",
  "Letters, digits, '-', or '_'.": "Letras, dígitos, '-' o '_'.",
  "This driver has no required configuration. You can add the instance now.":
    "Este controlador no necesita configuración. Puedes añadir la instancia ahora.",
  Back: "Atrás",
  "Configure manually": "Configurar manualmente",
  "{claudeAI}Add Claude account": "{claudeAI}Añadir cuenta de Claude",
  Next: "Siguiente",
  "Continue to sign-in": "Continuar al inicio de sesión",
  "Add instance": "Añadir instancia",
  "Add a CLIProxyAPI usage hub": "Añadir un hub de uso de CLIProxyAPI",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "Lee las cuotas de cuentas de Codex en {environmentLabel}. Las cuentas de Claude se omiten. Esto no conecta modelos de chat ni inicia sesión en un agente. La clave se queda en ese servidor.",
  "Hub URL": "URL del hub",
  "Management key": "Clave de administración",
  "Label (optional)": "Etiqueta (opcional)",
  "Defaults to the hub's host name": "Por defecto, el nombre de host del hub",
  "Add hub": "Añadir hub",
  "automatic review": "revisión automática",
  "review depth": "profundidad de revisión",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "Se prueba de arriba abajo; revisa el primer modelo disponible fuera de la familia del autor.{policyTooltip}",
  "reviewer order": "orden de revisores",
  "No providers available": "No hay proveedores disponibles",
  Default: "Predeterminado",
  "{value}Availability follows the {button} rules.":
    "{value}La disponibilidad sigue las reglas del {button}.",
  "This project's own order; reset it to use the {button}.":
    "Orden propio de este proyecto; restablécelo para usar el {button}.",
  "app-wide reviewer order": "orden de revisores de toda la app",
  "App-wide for this machine; a project can set its own in its settings.":
    "Para toda la app en este equipo; un proyecto puede definir el suyo en su configuración.",
  "fallback order": "orden de respaldo",
  "response style": "estilo de respuesta",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "Cambia lo que escriben coordinadores, workers e hilos, para todos los proveedores. El botón de respuesta en la cabecera de un hilo o proyecto lo define para ese proyecto. «Qué muestran los hilos» solo cambia cuánto de su trabajo se muestra. Los turnos nuevos usan el estilo guardado.",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "Se aplica a proveedores de Claude Code con soporte nativo de flujos de trabajo. Los workers que ya están en marcha conservan su configuración de inicio.",
  "agent instructions": "instrucciones del agente",
  "Mixed. Enter instructions to apply to all selected targets.":
    "Mixto. Escribe instrucciones para aplicarlas a todos los destinos seleccionados.",
  "Add project conventions, goals, and verification rules.":
    "Añade convenciones del proyecto, objetivos y reglas de verificación.",
  "Add your working preferences and shared rules.":
    "Añade tus preferencias de trabajo y reglas compartidas.",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "SpecWithCode añade sus propias reglas (estilo de respuesta, seguridad y orquestación) después de estas; editar o borrar este texto nunca las elimina. Las instrucciones nativas del proyecto siguen incluidas. Llegan a cada coordinador y worker en Claude Code, Codex, Grok Build, OpenCode y agentes ACP, y a los workers de flujos de trabajo de Claude. Las sesiones nuevas y los turnos reanudados usan las reglas guardadas; los workers en marcha conservan su contexto de inicio.",
  "Effective instructions preview": "Vista previa de las instrucciones efectivas",
  "Global instructions": "Instrucciones globales",
  "Global instructions + project additions": "Instrucciones globales + añadidos del proyecto",
  "Connect a selected environment to edit agent instructions.":
    "Conecta un entorno seleccionado para editar las instrucciones del agente.",
  "Stored secret, enter a new value to replace":
    "Secreto guardado; introduce un valor nuevo para reemplazarlo",
  "Not set": "Sin definir",
  "Bitbucket sign-in method": "Método de inicio de sesión de Bitbucket",
  "Access token": "Token de acceso",
  "Atlassian account email": "Correo de la cuenta de Atlassian",
  "API token": "Token de API",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "Sin un token guardado, el servidor usa sus variables de entorno STUDIO_BITBUCKET_*.",
  "branch naming": "nombres de ramas",
  "branch prefix": "prefijo de rama",
  "No prefix": "Sin prefijo",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "El modelo elige un prefijo que describe el trabajo, como feat/add-search, fix/login-timeout o refactor/auth.",
  "branch naming instructions": "instrucciones de nombres de ramas",
  "Use feature/ followed by the issue ID and a short description.":
    "Usa feature/ seguido del ID de la incidencia y una descripción breve.",
  Copy: "Copiar",
  "This device cannot read that machine's settings.":
    "Este dispositivo no puede leer la configuración de ese equipo.",
  "Add to Chrome": "Añadir a Chrome",
  "(opens the Chrome Web Store)": "(abre la Chrome Web Store)",
  "Chrome Web Store link": "Enlace a la Chrome Web Store",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "Instálala en Chrome en {machine}: copia el enlace y ábrelo allí, en el perfil que deben usar los agentes.",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "Este código solo funciona en Chrome en {machine}, no en Chrome en {thisComputer}.",
  "Pairing code": "Código de vinculación",
  "pairing code": "código de vinculación",
  "Reset code": "Restablecer código",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "Estás en {b}. Esto configura Chrome en {b2}, otro equipo; su código de vinculación no funciona en el Chrome de aquí.",
  "Set up Chrome on {thisComputer}": "Configurar Chrome en {thisComputer}",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "Cada chat, hilo de proyecto y Percy en {machine}, con cualquier proveedor, usa a la vez el perfil de Chrome vinculado. Cada uno trabaja en sus propias pestañas, en el grupo de pestañas azul de SpecWithCode. Los hilos de tus otros equipos conectados también pueden usarlo, una vez que permitas ese equipo aquí.",
  "Test connection": "Probar conexión",
  Reconnect: "Reconectar",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "Este dispositivo puede ver el Chrome de {machine}, pero no vincularlo ni probarlo.",
  "Reading Chrome on {machine}…": "Leyendo Chrome en {machine}…",
  "Pair another Chrome profile": "Vincular otro perfil de Chrome",
  "Your other machines": "Tus otros equipos",
  "was declined": "fue rechazado",
  "This device cannot change who may use {machine}'s Chrome.":
    "Este dispositivo no puede cambiar quién puede usar el Chrome de {machine}.",
  "Checked {value}": "Comprobado {value}",
  Answered: "Respondido",
  "No answer": "Sin respuesta",
  "Use SpecWithCode Browser in Claude threads": "Usar SpecWithCode Browser en hilos de Claude",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Mientras un perfil de Chrome esté vinculado con {machine}, los hilos de Claude allí empiezan sin Claude in Chrome, así que los agentes usan el perfil indicado arriba en vez de pedirte que elijas un navegador. Desactivado mantiene Claude in Chrome. Se aplica desde el siguiente mensaje del hilo.",
  "A thread no longer listed": "Un hilo que ya no aparece",
  "{span} on {machine}": "{span} en {machine}",
  "Untitled thread": "Hilo sin título",
  "Paired Chrome profiles": "Perfiles de Chrome vinculados",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · extensión {extensionVersion} · conectado {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "Se cargó a mano, así que no se actualiza sola. Quítala en {code}, luego {a} y vincúlala en Vincular otro perfil de Chrome, con el mismo nombre.",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "añádela desde la Chrome Web Store{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · {tabs} pestaña · última acción {value2}",
  "Recent agent actions": "Acciones recientes de agentes",
  "Quit {name} to import": "Cierra {name} para importar",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "{name} está abierto, así que aún no se pueden leer sus cookies. Ciérralo y continúa.",
  "I’ve quit it": "Ya lo cerré",
  "Let SpecWithCode read {name}’s cookies": "Permite que SpecWithCode lea las cookies de {name}",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "Para importar cookies de {name}, SpecWithCode necesita acceso total al disco. Actívalo en Ajustes del Sistema y vuelve para terminar la importación; puedes revocarlo cuando termine.",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "Todavía se necesita acceso. Si acabas de permitirlo, cierra y vuelve a abrir SpecWithCode y repite la importación.",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "Si el acceso no se actualiza después de permitirlo, cierra y vuelve a abrir SpecWithCode y repite la importación.",
  "Import from {name}": "Importar de {name}",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "Elige qué cookies importar para {destinationEnvironmentName}.",
  From: "De",
  Into: "A",
  "New profile": "Perfil nuevo",
  "Created for these cookies": "Creado para estas cookies",
  "Existing profile": "Perfil existente",
  "Importing cookies": "Importando cookies",
  "This may take a moment.": "Puede tardar un momento.",
  "Importing…": "Importando…",
  "Checking {sourceName}": "Comprobando {sourceName}",
  "Checking Full Disk Access.": "Comprobando el acceso total al disco.",
  "Checking whether the browser has closed.": "Comprobando si el navegador se cerró.",
  "Checking access…": "Comprobando acceso…",
  "No cookies found": "No se encontraron cookies",
  Skipped: "Omitido",
  "Couldn’t import from {name}": "No se pudo importar de {name}",
  "Try again": "Reintentar",
  "link target": "destino de enlaces",
  Shortcut: "Atajo",
  "Press your shortcut. Esc cancels.": "Pulsa tu atajo. Esc cancela.",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "Guardado, pero el atajo necesita atención. Consulta Avanzado para obtener ayuda.",
  "Shortcut removed.": "Atajo eliminado.",
  "Review the change below to remove your shortcut.":
    "Revisa el cambio de abajo para eliminar tu atajo.",
  "Review the change below, then save your shortcut.":
    "Revisa el cambio de abajo y guarda tu atajo.",
  "There's no capture shortcut to remove.": "No hay atajo de captura que eliminar.",
  "This shortcut is already set up.": "Este atajo ya está configurado.",
  "Shortcut changes": "Cambios del atajo",
  "Only these changes will be saved. We'll keep a backup.":
    "Solo se guardarán estos cambios. Guardaremos una copia de seguridad.",
  "Save shortcut": "Guardar atajo",
  "Remove shortcut": "Eliminar atajo",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "Permite que SpecWithCode lea la configuración de tu escritorio. Revisarás cualquier cambio aquí antes de guardarlo.",
  "Preparing changes…": "Preparando cambios…",
  "Review changes": "Revisar cambios",
  "Update SpecWithCode to finish setting up your shortcut.":
    "Actualiza SpecWithCode para terminar de configurar tu atajo.",
  "Connecting to your desktop…": "Conectando con tu escritorio…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "Reinicia SpecWithCode para terminar de conectar tu atajo.",
  Troubleshooting: "Solución de problemas",
  "Settings file": "Archivo de configuración",
  "SpecWithCode also reads any files included by this file.":
    "SpecWithCode también lee los archivos que incluya este archivo.",
  "Linked to {resolvedPath}. The link will be kept.":
    "Enlazado a {resolvedPath}. El enlace se mantendrá.",
  "Choose a different file…": "Elegir otro archivo…",
  "Remove shortcut…": "Eliminar atajo…",
  "Use your desktop's shortcut settings file. {value}":
    "Usa el archivo de configuración de atajos de tu escritorio. {value}",
  "Backup: {backupPath}": "Copia de seguridad: {backupPath}",
  "Manual setup": "Configuración manual",
  "{value} Change the keys if needed.": "{value} Cambia las teclas si hace falta.",
  "Copy shortcut": "Copiar atajo",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "Desactiva la captura en SpecWithCode para detenerla. Quita el atajo de {desktop} para liberar las teclas.",
  "I've added the shortcut": "Ya añadí el atajo",
  "Reconnect ChatGPT": "Reconectar ChatGPT",
  "On OpenAI, sign in with the account you choose here.":
    "En OpenAI, inicia sesión con la cuenta que elijas aquí.",
  "ChatGPT account to connect": "Cuenta de ChatGPT que conectar",
  "Use a different account": "Usar otra cuenta",
  "Continue with ChatGPT": "Continuar con ChatGPT",
  "Manage usage": "Gestionar uso",
  "Your ChatGPT plan is connected": "Tu plan de ChatGPT está conectado",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "El uso compatible en SpecWithCode usa tu plan de ChatGPT. Gestiona tu uso compartido y los ajustes de créditos en ChatGPT.",
  "{providerName} on {environmentLabel}": "{providerName} en {environmentLabel}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "Los agentes publican, leen paneles y rellenan formularios en tu Chrome real, con tu sesión iniciada. Elige el equipo cuyo Chrome estás configurando: Chrome solo se vincula con SpecWithCode en su propio equipo.",
  "Connect a machine to set up Chrome on it.": "Conecta un equipo para configurar Chrome en él.",
  "This computer": "Este equipo",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "No hace falta con la extensión de arriba. Ábrelo solo si también usas la extensión Claude in Chrome de Anthropic en {machine}.",
  "Claude in Chrome on {machine}": "Claude in Chrome en {machine}",
  "Checked {value}{value2}": "Comprobado {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "Chrome en {machine} muestra ahora Connect en la extensión. Púlsalo en el perfil {AGENT_CHROME_PROFILE}. Esperando hasta 2 minutos.",
  "This device can view {machine}'s Chrome but not test it.":
    "Este dispositivo puede ver el Chrome de {machine}, pero no probarlo.",
  "Connected browsers": "Navegadores conectados",
  " · in use": " · en uso",
  "How each provider reaches Chrome": "Cómo llega cada proveedor a Chrome",
  "Let {names} share Claude's browser": "Permitir que {names} compartan el navegador de Claude",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "Añade esta entrada a la configuración MCP del proveedor en este equipo y empieza un hilo nuevo. Usa la misma extensión y el mismo perfil de Chrome.",
  "Set up Claude in Chrome": "Configurar Claude in Chrome",
  "Signed in as {redactedSensitiveText}.": "Sesión iniciada como {redactedSensitiveText}.",
  "Checking your Codex CLI...": "Comprobando tu Codex CLI...",
  "Code with your ChatGPT subscription.": "Programa con tu suscripción de ChatGPT.",
  Ready: "Listo",
  "Use existing CLI": "Usar la CLI existente",
  "Open sign-in page": "Abrir página de inicio de sesión",
  "Finishing sign-in...": "Terminando el inicio de sesión...",
  "Retry connection": "Reintentar conexión",
  "Open ChatGPT sign-in": "Abrir inicio de sesión de ChatGPT",
  "Signing in...": "Iniciando sesión...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "Si el inicio de sesión no vuelve a SpecWithCode, pega la URL de la última página de localhost.",
  "ChatGPT sign-in redirect URL": "URL de redirección del inicio de sesión de ChatGPT",
  "Paste the URL from the sign-in tab": "Pega la URL de la pestaña de inicio de sesión",
  Connect: "Conectar",
  "Try sign-in in your browser": "Probar el inicio de sesión en tu navegador",
  "Other ways to connect": "Otras formas de conectar",
  "Use SpecWithCode desktop for automatic return":
    "Usa SpecWithCode de escritorio para volver automáticamente",
  "Having trouble signing in?": "¿Problemas para iniciar sesión?",
  "Connected to ChatGPT.": "Conectado a ChatGPT.",
  "Setting up...": "Configurando...",
  "Reconnect account": "Reconectar cuenta",
  "Codex setup": "Configuración de Codex",
  "Change account": "Cambiar cuenta",
  Disconnect: "Desconectar",
  "Could not read Codex setup status. Reconnect and try again.":
    "No se pudo leer el estado de configuración de Codex. Reconecta e inténtalo de nuevo.",
  "Codex binary path": "Ruta del binario de Codex",
  "Could not read runtime path": "No se pudo leer la ruta de ejecución",
  "Not installed": "No instalado",
  "Codex home path": "Ruta de inicio de Codex",
  "Codex shadow home path": "Ruta de inicio sombra de Codex",
  "Not used": "No se usa",
  "Sign in to SpecWithCode Connect": "Iniciar sesión en SpecWithCode Connect",
  "Use SpecWithCode Connect": "Usar SpecWithCode Connect",
  "Retrying…": "Reintentando…",
  "Retry now": "Reintentar ahora",
  "Show less": "Mostrar menos",
  "Connect a machine to see its MCP servers.": "Conecta un equipo para ver sus servidores MCP.",
  "Granted scopes": "Permisos concedidos",
  "Pairing link scopes": "Permisos del enlace de vinculación",
  "Create a new link to share from this client.":
    "Crea un enlace nuevo para compartir desde este cliente.",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "Aún no hay una dirección que otro equipo pueda abrir. Activa SpecWithCode Connect, Tailscale HTTPS o el acceso de red arriba para tener un enlace que compartir, o copia el código e introdúcelo con la dirección de este equipo.",
  Share: "Compartir",
  "Copy code": "Copiar código",
  "Show link": "Mostrar enlace",
  "Show code": "Mostrar código",
  "Hosted app pairing link": "Enlace de vinculación de la app alojada",
  "Pairing link": "Enlace de vinculación",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "Aquí no se puede copiar al portapapeles. Abre o copia manualmente este enlace de la app alojada en el dispositivo que quieras conectar.",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "Aquí no se puede copiar al portapapeles. Abre o copia manualmente esta URL de vinculación completa en el dispositivo que quieras conectar.",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "Aquí no se puede copiar al portapapeles. Copia este código manualmente en otro cliente.",
  "Pairing link — scan to open on another device":
    "Enlace de vinculación: escanéalo para abrirlo en otro dispositivo",
  "Revoking…": "Revocando…",
  Revoke: "Revocar",
  "Endpoint the pairing QR code and URL use":
    "Dirección que usan el código QR y la URL de vinculación",
  "Reach this machine via": "Llegar a este equipo mediante",
  "Copy link": "Copiar enlace",
  "Copy code only": "Copiar solo el código",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "No hay QR para esta dirección. Otro dispositivo que escanee un enlace de loopback se llamaría a sí mismo; copia la URL para usarla en este equipo.",
  "Client scopes": "Permisos del cliente",
  "Revoke others": "Revocar los demás",
  "Revoke {count} unused": "Revocar {count} sin uso",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "Inicios de sesión de ordenadores vinculados por enlace o código sin conexión en 24 horas",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "¿Revocar {count} inicios de sesión de ordenadores sin conexión en las últimas 24 horas? Un ordenador que solo estuvo apagado un día está entre ellos y necesitará un nuevo enlace o código de vinculación. Se conservan esta app, los clientes conectados, los teléfonos, tus otras máquinas y sus claves.",
  "Revoked {count} unused sign-ins": "Se revocaron {count} inicios de sesión sin uso",
  "Could not revoke {count} sign-ins": "No se pudieron revocar {count} inicios de sesión",
  "Create link": "Crear enlace",
  "Create pairing link": "Crear enlace de vinculación",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "Genera un enlace de un solo uso que otro dispositivo puede usar para vincularse con este backend como cliente autorizado.",
  "Client label (optional)": "Etiqueta del cliente (opcional)",
  "e.g. Living room iPad": "p. ej., iPad del salón",
  "Limit what the paired client can do.": "Limita lo que puede hacer el cliente vinculado.",
  "Read only": "Solo lectura",
  Standard: "Estándar",
  "Select at least one permission.": "Selecciona al menos un permiso.",
  "This client can create or revoke access for other devices.":
    "Este cliente puede crear o revocar el acceso de otros dispositivos.",
  "Creating…": "Creando…",
  "No pairing links or client sessions.": "No hay enlaces de vinculación ni sesiones de cliente.",
  "Setup required": "Configuración necesaria",
  "Set as default": "Establecer como predeterminado",
  "Reachable at": "Accesible en",
  "Connection path": "Ruta de conexión",
  "Retry update": "Reintentar actualización",
  Update: "Actualizar",
  "Connect from this device": "Conectar desde este dispositivo",
  "This client cannot connect to this machine.": "Este cliente no puede conectarse a este equipo.",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "Controla la conexión de este dispositivo. No detiene el trabajo en el otro equipo ni cambia sus permisos.",
  "Hide routes": "Ocultar rutas",
  Routes: "Rutas",
  "Copy MCP URL": "Copiar URL de MCP",
  "Copy public MCP URL": "Copiar URL pública de MCP",
  "Copy trace ID": "Copiar ID de traza",
  "Remove from this device…": "Quitar de este dispositivo…",
  "Sign in": "Iniciar sesión",
  Host: "Host",
  "Paste a full pairing URL here to fill both fields automatically.":
    "Pega aquí una URL de vinculación completa para rellenar ambos campos automáticamente.",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "Este equipo está en tu cuenta de SpecWithCode Connect. Esta app también puede abrirlo a través de Connect.",
  "Add SpecWithCode Connect": "Añadir SpecWithCode Connect",
  "Add route": "Añadir ruta",
  "SSH host or alias": "Host o alias SSH",
  "Search hosts or type devbox": "Busca hosts o escribe devbox",
  "Loading hosts…": "Cargando hosts…",
  Username: "Usuario",
  root: "root",
  Port: "Puerto",
  "Enable network access": "Activar acceso de red",
  Retry: "Reintentar",
  "Switch to Windows": "Cambiar a Windows",
  "WSL backend couldn't start: {preflightError}":
    "No se pudo iniciar el backend de WSL: {preflightError}",
  Off: "Desactivado",
  "Default distro": "Distribución predeterminada",
  "Run WSL only": "Ejecutar solo WSL",
  "Enable Tailscale HTTPS": "Activar Tailscale HTTPS",
  "More actions for this machine": "Más acciones para este equipo",
  "Up to date": "Actualizado",
  "This connection can create access links but cannot view authorized clients.":
    "Esta conexión puede crear enlaces de acceso, pero no puede ver los clientes autorizados.",
  "Enable network access?": "¿Activar el acceso de red?",
  "Disable network access?": "¿Desactivar el acceso de red?",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "Permite que tus otros dispositivos se conecten a SpecWithCode por tu red local. Este modo usa HTTP sin cifrar: cualquiera en la misma red puede capturar el inicio de sesión y usarlo para controlar la app. Actívalo solo en una red de confianza y usa SpecWithCode Connect o Tailscale HTTPS para el acceso remoto. Vincula los dispositivos para darles acceso. La app se reiniciará.",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "Los dispositivos conectados por tu red local se desconectarán. Los túneles existentes, como SpecWithCode Connect o Tailscale HTTPS, siguen funcionando. SpecWithCode se reiniciará.",
  "Restarting…": "Reiniciando…",
  "Restart and enable": "Reiniciar y activar",
  "Restart and disable": "Reiniciar y desactivar",
  "Turn off WSL and switch back to Windows?": "¿Desactivar WSL y volver a Windows?",
  "Disable WSL backend?": "¿Desactivar el backend de WSL?",
  "Switch WSL distro?": "¿Cambiar la distribución de WSL?",
  "Start the WSL backend": "Iniciar el backend de WSL",
  "Run only the WSL backend?": "¿Ejecutar solo el backend de WSL?",
  "Re-enable the Windows backend?": "¿Volver a activar el backend de Windows?",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "SpecWithCode se reiniciará en el backend de Windows. Los hilos y proyectos abiertos en WSL quedan a salvo dentro de la distribución y vuelven a estar disponibles cuando reactives WSL.",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "El backend de WSL se detendrá. Los hilos y proyectos abiertos en WSL quedan a salvo dentro de la distribución, pero no estarán disponibles en SpecWithCode hasta que reactives WSL.",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "SpecWithCode reiniciará el backend de WSL en la nueva distribución. Las sesiones que sigan en la distribución actual se interrumpirán.",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "¿Ejecutar el backend de WSL junto al de Windows, o detener el backend de Windows y usar solo WSL? Puedes cambiarlo después en Configuración.",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "SpecWithCode se reiniciará e iniciará solo el backend de WSL. Tus proyectos del lado de Windows no estarán accesibles hasta que desactives esto.",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "SpecWithCode se reiniciará y volverá a levantar el backend de Windows junto a WSL.",
  "Applying…": "Aplicando…",
  "Use only WSL": "Usar solo WSL",
  "Run both backends": "Ejecutar ambos backends",
  "Disable WSL": "Desactivar WSL",
  "Switch distro": "Cambiar distribución",
  "Disable Tailscale HTTPS?": "¿Desactivar Tailscale HTTPS?",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "SpecWithCode reiniciará el backend local sin Tailscale Serve.",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "Tailscale dejará de servir HTTPS para el servicio de SpecWithCode en este equipo.",
  "Set up Tailscale HTTPS?": "¿Configurar Tailscale HTTPS?",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "SpecWithCode reiniciará el backend local con Tailscale Serve activado y pedirá a Tailscale que redirija el tráfico HTTPS a este backend.",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "Tailscale servirá HTTPS en tu tailnet y lo reenviará al servicio de SpecWithCode en este equipo.",
  "HTTPS port": "Puerto HTTPS",
  "Enter a port from 1 to 65535.": "Introduce un puerto del 1 al 65535.",
  "HTTPS endpoint": "Dirección HTTPS",
  "Pending MagicDNS endpoint": "Dirección de MagicDNS pendiente",
  Enable: "Activar",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "Vuelve a vincular este equipo por otra dirección, como su nombre de Tailscale. Se une a las rutas existentes en lugar de añadir un segundo equipo.",
  value: "valor",
  "Choice value": "Valor de la opción",
  "Choice label": "Etiqueta de la opción",
  "{switch}Default": "{switch}Predeterminada",
  "Default choice": "Opción predeterminada",
  "Remove choice": "Quitar opción",
  "Option {value}": "Opción {value}",
  "Option id": "ID de la opción",
  "Custom…": "Personalizado…",
  "Option label": "Etiqueta de la opción",
  "Option type": "Tipo de opción",
  Toggle: "Interruptor",
  Choices: "Opciones",
  "Add choice": "Añadir opción",
  "Options shown in the composer": "Opciones mostradas en el compositor",
  "Copy options from a built-in model": "Copiar opciones de un modelo integrado",
  "Copy from…": "Copiar de…",
  "No custom options. The composer uses the provider's default options.":
    "No hay opciones personalizadas. El compositor usa las opciones predeterminadas del proveedor.",
  "Custom option": "Opción personalizada",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "Jev, de TypeSafe, elige una opción de una lista fija en mucho menos de un segundo y casi no cuesta nada. Cuando el coordinador no dice si una tarea es compleja o rutinaria, Jev elige el carril, y decide el tipo de trabajo cuando las reglas de palabras clave no están seguras. El coordinador también puede hacerle cualquier pregunta de opción múltiple. Si Jev es lento o no responde, el enrutamiento mantiene la respuesta de las reglas.",
  "Decision model provider": "Proveedor del modelo de decisión",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "Jev responde una vez guardada una clave. Crea una en {a}. Se queda en el almacén de secretos de este equipo y solo se envía a {label}.",
  Saved: "Guardado",
  "Connect to this machine to see design systems.":
    "Conéctate a este equipo para ver los sistemas de diseño.",
  "This window may not read design systems.": "Esta ventana no puede leer sistemas de diseño.",
  "Open {title}": "Abrir {title}",
  "Add device host": "Añadir host de dispositivos",
  "Edit device host": "Editar host de dispositivos",
  "{value} Hosts on the same machine are skipped.": "{value} Los hosts del mismo equipo se omiten.",
  "Mac mini": "Mac mini",
  "SSH target": "Destino SSH",
  "user@host or SSH alias": "user@host o alias SSH",
  "SSH options": "Opciones de SSH",
  "Identity file": "Archivo de identidad",
  "SSH config default": "Predeterminado de la configuración SSH",
  "Optional. Resolved separately on each environment.":
    "Opcional. Se resuelve por separado en cada entorno.",
  "Checking environments…": "Comprobando entornos…",
  "Connection checks passed": "Las comprobaciones de conexión se superaron",
  "Check access before saving": "Comprobar acceso antes de guardar",
  "Already available locally": "Ya disponible localmente",
  Failed: "Falló",
  Connected: "Conectado",
  "Show error": "Mostrar error",
  "Save host": "Guardar host",
  "Add host": "Añadir host",
  "Connect a selected environment to manage device hosts.":
    "Conecta un entorno seleccionado para gestionar hosts de dispositivos.",
  "No device hosts.": "No hay hosts de dispositivos.",
  "iOS available": "iOS disponible",
  "Android available": "Android disponible",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "Puede que la lista de dispositivos Android esté incompleta. Actualiza los dispositivos para volver a intentarlo.",
  "Connection failed": "Error de conexión",
  Edit: "Editar",
  "Copied trace ID": "ID de traza copiado",
  "Copy full trace ID": "Copiar ID de traza completo",
  Memory: "Memoria",
  Type: "Tipo",
  Kill: "Finalizar",
  "No live descendant processes found.": "No se encontraron procesos descendientes activos.",
  "Avg {value}%, peak {value2}%": "Media {value}%, pico {value2}%",
  "Process history period": "Periodo del historial de procesos",
  Process: "Proceso",
  "CPU Time": "Tiempo de CPU",
  Current: "Actual",
  Average: "Media",
  Peak: "Pico",
  "Max Mem": "Mem. máx.",
  "Checked unavailable": "Comprobado: no disponible",
  Checked: "Comprobado",
  "Connect an environment to see diagnostics.": "Conecta un entorno para ver los diagnósticos.",
  "Checking diagnostics access…": "Comprobando acceso a diagnósticos…",
  "Refresh process diagnostics": "Actualizar diagnósticos de procesos",
  "Child Processes": "Procesos hijos",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "CPU total de los procesos hijos activos del proceso de servidor actual. No se incluyen el shell de escritorio ni otros procesos padre.",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Memoria residente total de los procesos hijos activos del proceso de servidor actual. No se incluyen el shell de escritorio ni otros procesos padre.",
  "Server PID": "PID del servidor",
  "Loading live processes...": "Cargando procesos activos...",
  "Refresh resource history": "Actualizar historial de recursos",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "Tiempo de CPU activo aproximado del proceso raíz del servidor de SpecWithCode y sus descendientes durante la ventana seleccionada. Solo crece mientras los procesos muestreados usan CPU, y las muestras antiguas salen a medida que avanza la ventana.",
  Samples: "Muestras",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "Muestras de procesos que el servidor guarda en memoria. Se reinician cuando el servidor se reinicia.",
  Interval: "Intervalo",
  Processes: "Procesos",
  "Collecting process resource samples...": "Recopilando muestras de recursos de procesos...",
  "No process resource samples found for this window.":
    "No hay muestras de recursos de procesos en esta ventana.",
  "Open logs folder": "Abrir carpeta de registros",
  "Refresh trace diagnostics": "Actualizar diagnósticos de trazas",
  Spans: "Spans",
  Failures: "Fallos",
  "Slow Spans": "Spans lentos",
  "Spans at or above the configured slow-span threshold.":
    "Spans iguales o superiores al umbral de span lento configurado.",
  "Parse Errors": "Errores de análisis",
  "Loading failures...": "Cargando fallos...",
  "No failed spans found.": "No se encontraron spans fallidos.",
  "Loading failure groups...": "Cargando grupos de fallos...",
  "No repeated failures found.": "No se encontraron fallos repetidos.",
  "Loading slow spans...": "Cargando spans lentos...",
  "No spans found.": "No se encontraron spans.",
  Time: "Hora",
  Level: "Nivel",
  Span: "Span",
  Message: "Mensaje",
  Trace: "Traza",
  "Loading recent logs...": "Cargando registros recientes...",
  "No warnings or errors found.": "No se encontraron avisos ni errores.",
  "Loading span names...": "Cargando nombres de spans...",
  Icon: "Icono",
  detected: "detectado",
  default: "predeterminado",
  "Connection paths to {destinationLabel}": "Rutas de conexión a {destinationLabel}",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "Se prueban por orden de preferencia. Si una no conecta, se prueba otra. Arrastra para cambiar el orden. Una dirección puede reenviar a través de otro equipo; la identidad del destino debe coincidir igualmente.",
  "Add connection path": "Añadir ruta de conexión",
  "Remove route": "Quitar ruta",
  "In use": "En uso",
  "Saved alternative": "Alternativa guardada",
  "Connected to": "Conectado a",
  Destination: "Destino",
  "Address: {address}": "Dirección: {address}",
  "Identity verified by the current connection.": "Identidad verificada por la conexión actual.",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "Se usa cuando la eligen el orden de conexión y la disponibilidad. La identidad se comprueba al conectar.",
  " Found automatically.": " Encontrada automáticamente.",
  "Featured ACP providers": "Proveedores ACP destacados",
  "Added · check setup": "Añadido · revisa la configuración",
  "Checking registry…": "Comprobando el registro…",
  "Registry unavailable": "Registro no disponible",
  "Unavailable on this environment": "No disponible en este entorno",
  "Add another GitHub account": "Añadir otra cuenta de GitHub",
  "Preparing…": "Preparando…",
  Manage: "Gestionar",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "Añade un agente, completa su inicio de sesión y luego elige sus modelos en el chat. Los agentes del registro trabajan en la carpeta del proyecto; los proyectos con carpetas aprobadas adicionales requieren por ahora Codex, Claude o Muse Code.",
  "Main machine": "Equipo principal",
  "Another machine": "Otro equipo",
  "Invitation line for the main machine": "Línea de invitación para el equipo principal",
  " Use it within an hour; it works once.": " Úsala en menos de una hora; funciona una vez.",
  "Revoke this line": "Revocar esta línea",
  "Name on the main machine (optional)": "Nombre en el equipo principal (opcional)",
  "Revoked. That line no longer works anywhere.":
    "Revocada. Esa línea ya no funciona en ningún sitio.",
  "Making the line…": "Creando la línea…",
  "Manage access required": "Se necesita Gestionar acceso",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "Tailscale está desactivado aquí, así que la línea usa SpecWithCode Connect.",
  "Install Tailscale": "Instalar Tailscale",
  "Or in Terminal:": "O en Terminal:",
  "Command that installs Tailscale with Homebrew": "Comando que instala Tailscale con Homebrew",
  "Opening Tailscale…": "Abriendo Tailscale…",
  "Sign in to Tailscale": "Iniciar sesión en Tailscale",
  "Open the sign-in page again": "Volver a abrir la página de inicio de sesión",
  "Checking SpecWithCode Connect…": "Comprobando SpecWithCode Connect…",
  "Link SpecWithCode Connect first": "Vincula primero SpecWithCode Connect",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "La línea lleva la dirección de SpecWithCode Connect de este equipo, así que tu equipo principal puede llegar a él desde cualquier lugar. Se actualiza sola cuando Connect se vincule aquí. Tu equipo principal no necesita tener la sesión iniciada.",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "SpecWithCode Connect está vinculado en este equipo, así que puedes crear la línea ahora. No hace falta iniciar sesión en esta ventana.",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "Después tu equipo principal podrá iniciar trabajo aquí. La línea lleva la dirección de SpecWithCode Connect de este equipo, así que vincula Connect aquí primero. A partir de ahí, las claves del propio equipo principal llegan a este equipo; nadie necesita mantener la sesión iniciada.",
  "Search fonts…": "Buscar fuentes…",
  "No fonts found.": "No se encontraron fuentes.",
  "Hidden account": "Cuenta oculta",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "Elige qué inicio de sesión de {code} usa cada host de GitHub, o desactiva un host.",
  "Hide GitHub accounts": "Ocultar cuentas de GitHub",
  "Reveal GitHub accounts": "Mostrar cuentas de GitHub",
  "Signed in as": "Sesión iniciada como",
  "Active gh account{value}": "Cuenta de gh activa{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "El inicio de sesión elegido ya no está activo, así que se usa el inicio de sesión activo de gh.",
  "Use active login": "Usar el inicio de sesión activo",
  "can't be used: {value}": "no se puede usar: {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "{environmentVariable} está definida en el servidor, así que anula la cuenta elegida aquí hasta que se quite.",
  "When adding a machine, copy this machine's GitHub sign-in":
    "Al añadir un equipo, copiar el inicio de sesión de GitHub de este equipo",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "El token va al almacén de secretos de ese equipo por la tailnet y solo lo usa SpecWithCode. Desactivado: primero se ofrece un código de un solo uso.",
  "Ask before copying": "Preguntar antes de copiar",
  "Ask before copying this machine's GitHub sign-in":
    "Preguntar antes de copiar el inicio de sesión de GitHub de este equipo",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "gh en {environmentLabel}: {value}. SpecWithCode nunca lo cambia ni lo quita.",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "Las pull requests y revisiones de SpecWithCode en {environmentLabel}, y los agentes, terminales y git que inicia allí, usan el inicio de sesión copiado para github.com por HTTPS; tiene prioridad sobre GH_TOKEN y gh allí. Los inicios de sesión de gh, la configuración de git y los asistentes de credenciales de {environmentLabel2} quedan como estaban, y los remotos SSH siguen usando claves SSH.",
  " (one for github.com)": " (uno para github.com)",
  "Confirm copying the GitHub sign-in": "Confirmar la copia del inicio de sesión de GitHub",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "¿Copiar el inicio de sesión de GitHub de {login} ({value}) desde {sourceLabel}? Solo se guarda en el almacén de secretos de {environmentLabel} y puede quitarse aquí; revocarlo en GitHub cierra la sesión en todos los equipos que lo usan.{value2}",
  "Copy sign-in": "Copiar inicio de sesión",
  "{checkbox}Don't ask again": "{checkbox}No volver a preguntar",
  "Don't ask again": "No volver a preguntar",
  "Remove copied sign-in": "Quitar el inicio de sesión copiado",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "Usar en su lugar {otherGhLogin} de gh para SpecWithCode",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "Los equipos en los que confías aquí pueden leer datos de PR a través del acceso a GitHub de los otros. Activa ambos equipos. Leer y actuar pueden usar permisos más amplios que los del equipo propietario. Solo se aplica a este dispositivo.",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "Inicia sesión desde aquí: {environmentLabel} ejecuta gh y tú lo apruebas en github.com en este navegador. El inicio de sesión se queda en {environmentLabel2}.",
  "Starting gh on {environmentLabel}…": "Iniciando gh en {environmentLabel}…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "Abre {value} en este dispositivo, introduce este código y apruébalo. El inicio de sesión solo se guarda en {environmentLabel}.",
  "Code copied": "Código copiado",
  "Open {value}": "Abrir {value}",
  "Waiting for GitHub to confirm…": "Esperando la confirmación de GitHub…",
  "Checking the sign-in on {environmentLabel}…":
    "Comprobando el inicio de sesión en {environmentLabel}…",
  "The GitHub sign-in stopped.": "El inicio de sesión de GitHub se detuvo.",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "Un token guardado aquí se usa antes que {code} y el inicio de sesión de {code2}, así que GitHub funciona sin la CLI de GitHub. Dale acceso de lectura y escritura a pull requests y contenidos. {inlineButton}",
  "Create a token": "Crear un token",
  Token: "Token",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "No hay token guardado; el servidor usa GH_TOKEN o el inicio de sesión de gh.",
  "Default account": "Cuenta predeterminada",
  "Make default": "Hacer predeterminada",
  "Morning briefing": "Resumen matutino",
  "Not connected": "No conectado",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "El servicio de SpecWithCode al que está conectada esta app (versión {serverVersion}) es anterior a la compatibilidad con cuentas de Google. Actualiza ese servicio para usarla.",
  "Your own OAuth client": "Tu propio cliente OAuth",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}En Google Cloud Console, activa las API de Gmail, Google Calendar y Google Drive, configura la pantalla de consentimiento y crea credenciales de tipo {span} y tipo de aplicación {span2}. Pega aquí su ID y su secreto.",
  "OAuth client ID": "ID de cliente OAuth",
  "Desktop app": "App de escritorio",
  "Google OAuth client ID": "ID de cliente OAuth de Google",
  "Google OAuth client secret": "Secreto de cliente OAuth de Google",
  "A client ID ends in .apps.googleusercontent.com.":
    "Un ID de cliente termina en .apps.googleusercontent.com.",
  "Save client": "Guardar cliente",
  "Your OAuth client {span}": "Tu cliente OAuth {span}",
  "Replace client": "Reemplazar cliente",
  "not connected": "no conectado",
  "Label, such as Work or Personal": "Etiqueta, como Trabajo o Personal",
  "Save label": "Guardar etiqueta",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "Sesión iniciada como {span}. SpecWithCode puede leer {value}.",
  "your account": "tu cuenta",
  "Connect your Google account": "Conecta tu cuenta de Google",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "Elige qué puede leer SpecWithCode. Los borradores de Gmail permiten a tu asistente guardar respuestas y enviar una copia exacta solo después de que elijas Enviar en su tarjeta de revisión. El borrador original se queda en Gmail. Google te pide confirmar el acceso en el navegador.",
  "Connect Google": "Conectar Google",
  "Add another Google account": "Añadir otra cuenta de Google",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Si Google dice que aún no ha verificado SpecWithCode, elige Configuración avanzada y luego Ir a SpecWithCode.",
  "Finish in the {a}. This page updates when Google sends you back.":
    "Termina en la {a}. Esta página se actualiza cuando Google te devuelva.",
  "Google sign-in tab": "pestaña de inicio de sesión de Google",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Google vuelve a {redirectUri}. Si SpecWithCode se ejecuta en otro equipo, esa página no cargará: copia la dirección del navegador y pégala aquí.",
  "Address Google sent you to": "Dirección a la que te envió Google",
  "Finish sign-in": "Terminar el inicio de sesión",
  "Projects that may read each account": "Proyectos que pueden leer cada cuenta",
  "Projects that may read it": "Proyectos que pueden leerla",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Permite que Percy y los proyectos que elijas lean tu Gmail, Calendar y Drive, para que Percy pueda resumirte el día, encontrar un documento o ver quién viene a una reunión.",
  "Agents in a project see only the services you turn on for it.":
    "Los agentes de un proyecto solo ven los servicios que actives para él.",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "Los agentes usan la cuenta predeterminada salvo que se les pida otra, y pueden leer todas las cuentas activadas aquí.",
  "Your personal assistant. It starts with access when you connect an account.":
    "Tu asistente personal. Tiene acceso en cuanto conectas una cuenta.",
  "Hidden on this machine. You can still turn its access off here.":
    "Oculto en este equipo. Aún puedes desactivar su acceso aquí.",
  "Proactive briefing": "Resumen proactivo",
  "No projects yet. Percy above can already use this account.":
    "Aún no hay proyectos. Percy, arriba, ya puede usar esta cuenta.",
  "No projects yet. Add one to let its agents read this account.":
    "Aún no hay proyectos. Añade uno para que sus agentes lean esta cuenta.",
  "Enable {service} for all active projects": "Activar {service} para todos los proyectos activos",
  "Disable {service} for all projects": "Desactivar {service} para todos los proyectos",
  "{service} for {title}": "{service} para {title}",
  "Make {account} the default for {title}": "Hacer {account} predeterminada para {title}",
  "this account": "esta cuenta",
  "Percy is opened from its own entry, not as a project":
    "Percy se abre desde su propia entrada, no como proyecto",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "Los agentes leen. Con los borradores de Gmail activados guardan borradores de respuesta, y envían uno solo cuando eliges Enviar en una tarjeta de respuesta; nunca cambian ni borran nada. SpecWithCode habla con Google desde este equipo, guarda el inicio de sesión en un archivo privado en este equipo y no da nada a un proyecto hasta que lo actives abajo. Solo Percy empieza con acceso.",
  "Enable for all active projects": "Activar para todos los proyectos activos",
  "Not now": "Ahora no",
  "{span} · {onCount} of {length} active": "{span} · {onCount} de {length} activos",
  "No active projects of your own here.": "Aquí no hay proyectos activos tuyos.",
  automated: "automatizado",
  "Use your own OAuth client": "Usar tu propio cliente OAuth",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "Quitar olvida todos los inicios de sesión, tu propio cliente OAuth si guardaste uno y el acceso de todos los proyectos en este equipo.",
  "Move running threads…": "Mover hilos en ejecución…",
  "Projects set differently": "Proyectos configurados de otra forma",
  "A removed project": "Un proyecto eliminado",
  "Use default": "Usar predeterminado",
  "A removed machine": "Un equipo eliminado",
  "More options": "Más opciones",
  "inactive chat archiving": "archivado de chats inactivos",
  "After 30 days": "Después de 30 días",
  Never: "Nunca",
  "{input} days": "{input} días",
  "Archive after days": "Archivar después de (días)",
  "Machine sending work": "Equipo que envía trabajo",
  "Choose a machine": "Elige un equipo",
  "Most access for this work{select}": "Acceso máximo para este trabajo{select}",
  "Most access for incoming work": "Acceso máximo para el trabajo entrante",
  "Setting up…": "Configurando…",
  "Allow {coordinatorLabel}": "Permitir {coordinatorLabel}",
  Allowed: "Permitido",
  Expiring: "Por vencer",
  "Not allowed": "No permitido",
  Revoked: "Revocado",
  Expired: "Vencido",
  "On {coordinatorLabel}: done": "En {coordinatorLabel}: listo",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} puede ejecutar trabajo aquí · {access} · hasta el {date}",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} puede ejecutar trabajo aquí · {access}",
  "Open the installed desktop app to set this up.":
    "Abre la app de escritorio instalada para configurarlo.",
  "Connect to {coordinatorLabel} first.": "Conéctate primero a {coordinatorLabel}.",
  "Manage access is needed on {hereLabel}.": "Se necesita gestionar el acceso en {hereLabel}.",
  "default browser viewport": "ventana gráfica del navegador predeterminada",
  "Fill panel": "Llenar el panel",
  Responsive: "Adaptable",
  "Default viewport width": "Ancho predeterminado de la ventana gráfica",
  "Default viewport height": "Alto predeterminado de la ventana gráfica",
  Rotate: "Girar",
  "default browser zoom": "zoom predeterminado del navegador",
  "default browser appearance": "apariencia predeterminada del navegador",
  "browser recording frame rate": "fotogramas por segundo de la grabación del navegador",
  "{frameRate} fps": "{frameRate} fps",
  "{rate} fps": "{rate} fps",
  "Updating…": "Actualizando…",
  "Check versions": "Comprobar versiones",
  "simulator limit": "límite de simuladores",
  "auto-show floating preview": "mostrar automáticamente la vista previa flotante",
  "Add profile": "Añadir perfil",
  "Blank profile": "Perfil en blanco",
  "You’ve reached the profile limit": "Has alcanzado el límite de perfiles",
  "Import from": "Importar de",
  "Looking for browsers…": "Buscando navegadores…",
  "No supported browsers found": "No se encontraron navegadores compatibles",
  "Connect to an environment to import cookies": "Conéctate a un entorno para importar cookies",
  "Stop using for agents": "Dejar de usar para agentes",
  "Use for agents": "Usar para agentes",
  "Clear cookies and cache": "Borrar cookies y caché",
  "Remove profile and data": "Quitar perfil y datos",
  "Update the server to share logins with agents":
    "Actualiza el servidor para compartir inicios de sesión con los agentes",
  "Connect to an environment to clear profile data":
    "Conéctate a un entorno para borrar los datos del perfil",
  "Remove “{name}”?": "¿Quitar «{name}»?",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Se eliminan sus cookies e inicios de sesión. Las pestañas de escritorio ya abiertas en este perfil siguen abiertas hasta que las cierres; las pestañas del navegador del servidor se cierran ahora.",
  "Connect to an environment to remove this profile and its data.":
    "Conéctate a un entorno para quitar este perfil y sus datos.",
  "Remove profile": "Quitar perfil",
  "Clear “{name}”’s cookies and cache?": "¿Borrar las cookies y la caché de «{name}»?",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "Se cerrará la sesión en sus sitios. Las pestañas del navegador del servidor abiertas en este perfil se cierran ahora.",
  "Clear data": "Borrar datos",
  "Only available in the desktop app.": "Solo disponible en la app de escritorio.",
  "Search keybindings": "Buscar atajos de teclado",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "SpecWithCode aún no reconoce esta condición. Se puede guardar igualmente, pero puede que no coincida si el entorno de ejecución no la proporciona.",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} Gana la asignación coincidente más reciente cuando ambas condiciones pueden aplicarse.",
  Condition: "Condición",
  Not: "No",
  "Negate group": "Negar grupo",
  and: "y",
  or: "o",
  Group: "Grupo",
  When: "Cuando",
  Always: "Siempre",
  "When expression": "Expresión de condición",
  "Fix the expression above to continue editing visually.":
    "Corrige la expresión de arriba para seguir editando visualmente.",
  "Press shortcut": "Pulsa el atajo",
  Unassigned: "Sin asignar",
  "Reset to default": "Restablecer valor predeterminado",
  "Cancel new keybinding": "Cancelar nuevo atajo",
  "Add keybinding": "Añadir atajo",
  "Open keybindings.json": "Abrir keybindings.json",
  "This connection can view keybindings but cannot change them.":
    "Esta conexión puede ver los atajos de teclado, pero no cambiarlos.",
  "No keybindings match your search.": "Ningún atajo coincide con tu búsqueda.",
  "Automatically balance load": "Equilibrar la carga automáticamente",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "Los hilos nuevos en proyectos compartidos empiezan en el equipo con más CPU y memoria libres, ponderado por la preferencia de cada equipo.",
  "SpecWithCode will restart and start running a server on this computer again.":
    "SpecWithCode se reiniciará y volverá a ejecutar un servidor en este equipo.",
  "Restart and turn off": "Reiniciar y desactivar",
  "Restart and turn on": "Reiniciar y activar",
  "other machines": "otros equipos",
  "No paired machines": "No hay equipos vinculados",
  "Couldn't read paired machines": "No se pudieron leer los equipos vinculados",
  "Checking paired machines": "Comprobando equipos vinculados",
  "Machine targets": "Equipos de destino",
  "Order tried": "Orden de prueba",
  "try first": "probar primero",
  "unknown usage": "uso desconocido",
  "different rules": "reglas distintas",
  "not paired": "no vinculado",
  offline: "sin conexión",
  "Ready to work on {environmentLabel}?": "¿Listo para trabajar en {environmentLabel}?",
  "Check readiness": "Comprobar preparación",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "Los inicios de sesión de los agentes de programación nunca se copian entre equipos. Cada uno se hace en el propio {environmentLabel}.",
  "Sign in on {environmentLabel}": "Iniciar sesión en {environmentLabel}",
  "GitHub CLI: not installed": "GitHub CLI: no instalada",
  "GitHub CLI: not signed in": "GitHub CLI: sin sesión iniciada",
  "GitHub CLI: sign-in unknown": "GitHub CLI: estado de sesión desconocido",
  "Git uses the GitHub CLI's sign-in": "Git usa el inicio de sesión de la CLI de GitHub",
  "Git has its own credential helper for GitHub":
    "Git tiene su propio asistente de credenciales para GitHub",
  "Git has no credential helper for GitHub": "Git no tiene asistente de credenciales para GitHub",
  "Git credential helper: unknown": "Asistente de credenciales de Git: desconocido",
  "no origin": "sin origin",
  "Every tool the project's actions call is installed":
    "Todas las herramientas que llaman las acciones del proyecto están instaladas",
  "{length} folders": "{length} carpetas",
  Archived: "Archivado",
  "Search projects and threads": "Buscar proyectos e hilos",
  "Nothing matches “{value}”.": "Nada coincide con «{value}».",
  "No projects on {name} yet.": "Aún no hay proyectos en {name}.",
  "Temporary workspaces": "Espacios de trabajo temporales",
  "Hide temporary workspaces": "Ocultar espacios de trabajo temporales",
  "Recent threads": "Hilos recientes",
  "No threads on {name} yet.": "Aún no hay hilos en {name}.",
  "Agents on {name}": "Agentes en {name}",
  "Opens setup on this machine. It does not start an agent.":
    "Abre la configuración en este equipo. No inicia ningún agente.",
  "Add a project": "Añadir un proyecto",
  Online: "En línea",
  "Close terminal": "Cerrar terminal",
  "This connection cannot control terminals on this machine.":
    "Esta conexión no puede controlar terminales en este equipo.",
  Close: "Cerrar",
  "Allow again": "Volver a permitir",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "Se permitió antes de que el trabajo pudiera limitarse, así que puede usar todos los proyectos e inicios de sesión de aquí hasta que lo cambies.",
  "Whose machine is it": "¿De quién es este equipo?",
  "Projects it may run work in": "Proyectos en los que puede ejecutar trabajo",
  "Sign-ins its work may use": "Inicios de sesión que puede usar su trabajo",
  "Could not read who can run work here. Refresh to retry.":
    "No se pudo leer quién puede ejecutar trabajo aquí. Actualiza para reintentar.",
  "Checking who can run work here…": "Comprobando quién puede ejecutar trabajo aquí…",
  "Checking your machines…": "Comprobando tus equipos…",
  "No machines yet.": "Aún no hay equipos.",
  "Advanced connection settings": "Configuración avanzada de conexión",
  "also on {value}": "también en {value}",
  "also on": "también en",
  "Same account on {value}": "Misma cuenta en {value}",
  "Connecting…": "Conectando…",
  "rules {fingerprint}": "reglas {fingerprint}",
  "No projects of your own here.": "Aquí no hay proyectos tuyos.",
  "Connect to see its projects.": "Conéctate para ver sus proyectos.",
  Accounts: "Cuentas",
  "Connect to see its accounts.": "Conéctate para ver sus cuentas.",
  "No account reported.": "No se informó ninguna cuenta.",
  "allow workers": "permite workers",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "Funciona una vez, hasta {expiresAt}. Pégalo solo en SpecWithCode en {machineLabel}, no en un chat.",
  Updates: "Actualizaciones",
  "Service {currentVersion}": "Servicio {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "Equipo inaccesible. El permiso de actualización guardado no ha cambiado.",
  "Update status unavailable. Permission has not been changed.":
    "Estado de actualización no disponible. El permiso no ha cambiado.",
  "Reading update status…": "Leyendo el estado de actualización…",
  "This machine does not have a managed service installation.":
    "Este equipo no tiene una instalación de servicio gestionada.",
  "Managed updates are unavailable on this installation.":
    "Las actualizaciones gestionadas no están disponibles en esta instalación.",
  "Managed by this machine's updater.": "Gestionado por el actualizador de este equipo.",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "Actualizaciones automáticas en {label}: {value}. Los cambios de permiso conservan este ajuste.",
  "Last result: {value}{value2}. Last check: {value3}.":
    "Último resultado: {value}{value2}. Última comprobación: {value3}.",
  "Update permission is separate from connection and agent work access.":
    "El permiso de actualización es independiente de la conexión y del acceso de trabajo de los agentes.",
  "Refresh status": "Actualizar estado",
  Repair: "Reparar",
  "Revoke update permission": "Revocar permiso de actualización",
  "Grant update permission": "Conceder permiso de actualización",
  "Check for updates": "Buscar actualizaciones",
  " Use the installed app on this machine.": " Usa la app instalada en este equipo.",
  " Being connected does not grant update permission.":
    " Estar conectado no concede permiso de actualización.",
  "Checking for updates requires permission for this connection.":
    "Buscar actualizaciones requiere permiso para esta conexión.",
  "This connection does not have maintenance access to check for updates.":
    "Esta conexión no tiene acceso de mantenimiento para buscar actualizaciones.",
  "Check for updates finds releases; it does not download or install them.":
    "Buscar actualizaciones encuentra versiones; no las descarga ni las instala.",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "La solicitud de actualización se rechazó o falló. Actualiza el estado e inténtalo de nuevo; los permisos cambiados necesitan una nueva aprobación.",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "Habla con el coordinador de un proyecto desde tu teléfono, como con un agente personal. Los mensajes que envías se convierten en trabajo para el coordinador en este equipo, y sus respuestas, los resultados de tus rutinas y las aprobaciones pendientes vuelven al chat.",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "Este equipo llama a Telegram; nada en él se abre a internet. Solo el chat que envíe el código de vinculación puede llegar al coordinador, y las aprobaciones siguen haciéndose en SpecWithCode. Las respuestas llegan mientras este equipo está despierto.",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "El servicio de SpecWithCode al que está conectada esta app (versión {serverVersion}) es anterior al canal de Telegram. Actualiza ese servicio para usarlo.",
  "Bot token": "Token del bot",
  "Telegram bot token": "Token del bot de Telegram",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "En Telegram, escribe a @BotFather, envía /newbot y pega el token que te dé. Se queda en este equipo.",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "Eso no parece un token de bot. Tiene dígitos, dos puntos y luego letras.",
  "Project for the Telegram channel": "Proyecto para el canal de Telegram",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}Los mensajes van al coordinador de este proyecto. {value2}",
  "Off stops listening; the pairing is kept.":
    "Desactivado deja de escuchar; la vinculación se conserva.",
  "Telegram channel on": "Canal de Telegram activado",
  "Connect bot": "Conectar bot",
  "Unpair chat": "Desvincular chat",
  "Paired with {span}{value}.": "Vinculado con {span}{value}.",
  "your chat": "tu chat",
  "Open the bot in Telegram": "Abrir el bot en Telegram",
  "Pair your phone": "Vincula tu teléfono",
  "Scan the code with your phone, or open {value} and send:":
    "Escanea el código con tu teléfono, o abre {value} y envía:",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "El código funciona una vez y caduca en 30 minutos. Esta página se actualiza cuando el chat se vincula.",
  "The pairing code expired. Press Save to get a new one.":
    "El código de vinculación caducó. Pulsa Guardar para obtener uno nuevo.",
  "No models configured for this lane. Workers keep their baseline model.":
    "No hay modelos configurados para este carril. Los workers mantienen su modelo base.",
  "everyday work": "trabajo diario",
  "Seed from favorites": "Rellenar desde favoritos",
  "hardest work": "trabajo más difícil",
  "learned preferences": "preferencias aprendidas",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "Aún no hay preferencias de modelo aprendidas. Las reglas se aprenden cuando das feedback en el chat, o el coordinador puede registrarlas.",
  "Feedback: “{note}”": "Feedback: «{note}»",
  "Turn on": "Activar",
  "Review and approve": "Revisar y aprobar",
  "Turn off": "Desactivar",
  "Draws its own commands and panes only.": "Solo dibuja sus propios comandos y paneles.",
  "Stopped with an error: {runtimeError}": "Se detuvo con un error: {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Los mods añaden comandos, paneles y estado al banco de trabajo. Cada uno se ejecuta en un sandbox sin red, archivos ni credenciales, y solo después de que apruebes su contenido exacto. Cualquier edición lo pausa hasta que vuelvas a aprobarlo.",
  "{value} {span}. Check a mod with {span2}.": "{value} {span}. Comprueba un mod con {span2}.",
  "Folder on this host:": "Carpeta en este host:",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "El servicio de SpecWithCode al que está conectada esta app{value} es anterior a los mods, así que no tiene mods que mostrar. Actualiza ese servicio para listar, aprobar y ejecutar mods.",
  "No mods on this host yet.": "Aún no hay mods en este host.",
  "Approve {name}?": "¿Aprobar {name}?",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "Lee primero los archivos de {value}/{name}. Esto aprueba exactamente el contenido con esta huella; el comando validate de la CLI muestra la misma.",
  "It asks for no permissions beyond drawing its own UI.":
    "No pide más permisos que dibujar su propia interfaz.",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Un mod nunca puede responder aprobaciones, conceder carpetas, elegir cuentas ni iniciar un turno.",
  Approve: "Aprobar",
  "Send test": "Enviar prueba",
  "Connect notifications": "Conectar notificaciones",
  "Project source": "Código fuente del proyecto",
  "Search open-source licenses": "Buscar licencias de código abierto",
  "Search licenses": "Buscar licencias",
  "Open-source notices are unavailable": "Los avisos de código abierto no están disponibles",
  "No licenses match that search.": "Ninguna licencia coincide con esa búsqueda.",
  "Loading open-source notices…": "Cargando avisos de código abierto…",
  "Replay panel animation preview": "Repetir la vista previa de la animación del panel",
  "Turning on…": "Activando…",
  "This phone": "Este teléfono",
  "Remove phone": "Quitar teléfono",
  "Pair with a private QR code": "Vincular con un código QR privado",
  "Computer address · no pairing code": "Dirección del equipo · sin código de vinculación",
  "Copy computer address": "Copiar dirección del equipo",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "Esta ventana no puede crear códigos de vinculación. Vuelve a abrir SpecWithCode con acceso a este equipo.",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "Listo para escanear. El teléfono aún no ha confirmado la conexión.",
  "This code expired. Generate a new code when your phone is ready.":
    "Este código caducó. Genera uno nuevo cuando tu teléfono esté listo.",
  "The computer address changed. Generate a new code for this address.":
    "La dirección del equipo cambió. Genera un código nuevo para esta dirección.",
  "Set up Tailscale HTTPS": "Configurar Tailscale HTTPS",
  "Copy pairing link": "Copiar enlace de vinculación",
  "Generate pairing code": "Generar código de vinculación",
  "Generate new code": "Generar código nuevo",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "Este es el informe completo. Contiene versiones, recuentos de diagnóstico y categorías de fallos. Se excluyen el contenido de las conversaciones, los registros sin procesar, los archivos, las credenciales, las rutas y los identificadores.",
  "Diagnostics report preview": "Vista previa del informe de diagnóstico",
  "I reviewed this report": "He revisado este informe",
  "I reviewed this report and want to save a copy.":
    "He revisado este informe y quiero guardar una copia.",
  "Save report": "Guardar informe",
  "The file is saved on your device. Share it with support only if you choose.":
    "El archivo se guarda en tu dispositivo. Compártelo con soporte solo si lo decides.",
  "Data and privacy": "Datos y privacidad",
  "You control what you share.": "Tú controlas lo que compartes.",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "El historial de chat, los adjuntos subidos, la configuración del servidor y los registros de diagnóstico se guardan en el entorno que uses. Los registros de proveedores y la salida de terminal pueden contener contenido de conversaciones o datos sensibles.",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "Los borradores, las preferencias y los datos de interfaz en caché también pueden quedarse en el dispositivo donde usas la app, incluso con un entorno remoto. Los borradores pueden contener prompts, detalles de adjuntos y texto de terminal seleccionado.",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "Cuando inicias un turno de agente o usas un servicio conectado, el proveedor seleccionado recibe el contexto necesario para esa solicitud bajo su propia política de privacidad.",
  "Send crash and error reports automatically":
    "Enviar informes de fallos y errores automáticamente",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "Activado de forma predeterminada. Envía la versión de la app, el sistema operativo, la arquitectura, la categoría del fallo, el proveedor y el modelo cuando corresponde, un error y una traza depurados sin rutas personales y un id de instalación aleatorio. Nunca envía prompts, respuestas, archivos, tokens ni ids de cuenta o conversación. STUDIO_CRASH_REPORTS=false en el servidor también lo desactiva.",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "Desactivado por STUDIO_CRASH_REPORTS o reglas del equipo en este servidor.",
  "Update this server to change crash report settings.":
    "Actualiza este servidor para cambiar la configuración de informes de fallos.",
  "Product usage collection": "Recopilación de uso del producto",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "La recopilación está desactivada por defecto. Si el operador del servidor la activa, los eventos de uso incluyen la elección de proveedor y modelo, los resultados de los turnos, las duraciones y los totales de tokens. Excluyen prompts, respuestas y contenido de archivos.",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "La recopilación local de diagnósticos ayuda a solucionar problemas. La exportación externa de trazas, métricas y registros es independiente de la recopilación de uso del producto y la puede configurar el operador del servidor.",
  "Connect an environment to inspect its diagnostic export settings.":
    "Conecta un entorno para revisar su configuración de exportación de diagnósticos.",
  "Technical details": "Detalles técnicos",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "No hay un destino de analítica integrado. Activar la recopilación requiere STUDIO_TELEMETRY_ENABLED=true y un host y una clave de PostHog en el servidor. Para desactivarla, define STUDIO_TELEMETRY_ENABLED=false y reinicia el servidor. La exportación externa de OpenTelemetry se configura por separado. Estos indicadores muestran la configuración de inicio, no una entrega confirmada.",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "Crea un informe desde el entorno seleccionado, revisa cada campo y guárdalo si quieres compartirlo. Crear un informe no lo sube.",
  "Preparing report…": "Preparando informe…",
  "Preview diagnostic report": "Vista previa del informe de diagnóstico",
  "Could not prepare the report. Reconnect the environment and try again.":
    "No se pudo preparar el informe. Vuelve a conectar el entorno e inténtalo de nuevo.",
  "Send SIGINT": "Enviar SIGINT",
  "Send SIGKILL": "Enviar SIGKILL",
  "No actions configured.": "No hay acciones configuradas.",
  setup: "configuración",
  "preview · desktop only": "vista previa · solo escritorio",
  "Import scripts": "Importar scripts",
  "Import from studio.json": "Importar desde studio.json",
  "Add actions declared by this checkout without editing them first.":
    "Añade las acciones declaradas por este checkout sin editarlas antes.",
  "Add action": "Añadir acción",
  "default model": "modelo predeterminado",
  "Open Projects": "Abrir Proyectos",
  "Open project settings": "Abrir configuración del proyecto",
  "new worktrees start from origin": "los worktrees nuevos parten de origin",
  "Start new worktrees from origin by default":
    "Iniciar los worktrees nuevos desde origin por defecto",
  "default permissions": "permisos predeterminados",
  "Default permissions": "Permisos predeterminados",
  "worktree submodules": "submódulos de worktree",
  "Worktree submodules": "Submódulos de worktree",
  "startup upstream refresh": "actualización de upstream al inicio",
  "Reset startup upstream refresh to off":
    "Restablecer la actualización de upstream al inicio a desactivada",
  "agent credit removal": "eliminación de créditos del agente",
  "Keep agent credits": "Mantener los créditos del agente",
  "default merge method": "método de fusión predeterminado",
  "Reset to last selected": "Restablecer al último seleccionado",
  "Default pull request merge method": "Método de fusión predeterminado de pull requests",
  "Last selected": "Último seleccionado",
  "default browser access": "acceso predeterminado al navegador",
  "default computer access": "acceso predeterminado al equipo",
  "browser profile": "perfil del navegador",
  "Isolated, no logins": "Aislado, sin inicios de sesión",
  "Choose project icon": "Elegir icono del proyecto",
  "Default ({defaultText})": "Predeterminado ({defaultText})",
  "Monogram letters": "Letras del monograma",
  "Search icons": "Buscar iconos",
  "Search or paste an emoji": "Busca o pega un emoji",
  Icons: "Iconos",
  "No icons found.": "No se encontraron iconos.",
  Emoji: "Emoji",
  "No emoji found. Paste any emoji to use it.":
    "No se encontraron emojis. Pega cualquier emoji para usarlo.",
  "Icon color": "Color del icono",
  "Icon type": "Tipo de icono",
  "Image…": "Imagen…",
  "Reset icon and color": "Restablecer icono y color",
  "Use app setting": "Usar el ajuste de la app",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.": "Máximo {MAX_PROJECT_SECRET_FILES} entradas.",
  "Save secret files": "Guardar archivos secretos",
  "Add a project from the sidebar to configure it here.":
    "Añade un proyecto desde la barra lateral para configurarlo aquí.",
  "This project is no longer available.": "Este proyecto ya no está disponible.",
  "Shared settings require permission to change every checkout in this group.":
    "La configuración compartida requiere permiso para cambiar todos los checkouts de este grupo.",
  "This connection cannot change this project.": "Esta conexión no puede cambiar este proyecto.",
  "Change the project icon": "Cambiar el icono del proyecto",
  "Change icon": "Cambiar icono",
  "Open skills": "Abrir skills",
  "Remove checkout": "Quitar checkout",
  "Remove all entries": "Quitar todas las entradas",
  "Remove project": "Quitar proyecto",
  Dismiss: "Descartar",
  Apply: "Aplicar",
  "Install {span} {span2} on other machines.": "Instala {span} {span2} en otros equipos.",
  "Reading the fleet…": "Leyendo la flota…",
  "No other machines are in this machine's fleet.":
    "No hay otros equipos en la flota de este equipo.",
  unreachable: "inaccesible",
  "project not there": "el proyecto no está allí",
  "Install for": "Instalar para",
  "{radio} This project": "{radio} Este proyecto",
  "{radio} User": "{radio} Usuario",
  Results: "Resultados",
  failed: "falló",
  "Needs permission to maintain machines.": "Necesita permiso para mantener equipos.",
  "Bump, publish and submit a new version in Skill Studio.":
    "Sube la versión, publica y envía una nueva versión en Skill Studio.",
  "Release in Skill Studio": "Publicar en Skill Studio",
  "Push to machines…": "Enviar a equipos…",
  "Open source": "Abrir código fuente",
  "Open on verified-skill.com": "Abrir en verified-skill.com",
  "Change version…": "Cambiar versión…",
  "Remove…": "Quitar…",
  "Copy path": "Copiar ruta",
  "Local skill. No registry versions.": "Skill local. Sin versiones en el registro.",
  "pinned {value}": "fijado {value}",
  "Versions could not be read: {error}": "No se pudieron leer las versiones: {error}",
  "No versions": "Sin versiones",
  installed: "instalado",
  Install: "Instalar",
  Unpin: "Desfijar",
  Pin: "Fijar",
  "Update to {latest}": "Actualizar a {latest}",
  "Choose a project to see which skills each agent loads in its folder.":
    "Elige un proyecto para ver qué skills carga cada agente en su carpeta.",
  "lock says {lock}": "el lock dice {lock}",
  pinned: "fijado",
  "agent only": "solo el agente",
  "Also listed as {value}.": "También aparece como {value}.",
  Problems: "Problemas",
  "Discovered by": "Lo detectan",
  "No agent reports this skill in this folder.":
    "Ningún agente informa de esta skill en esta carpeta.",
  "Declared dependencies present": "Dependencias declaradas presentes",
  "Cannot run here": "No se puede ejecutar aquí",
  "Readiness unknown": "Disponibilidad desconocida",
  "Identity not reported": "Identidad no informada",
  Folder: "Carpeta",
  "Native thread": "Hilo nativo",
  "No live session selected": "Ninguna sesión activa seleccionada",
  Thread: "Hilo",
  "Capability evidence stages": "Etapas de evidencia de capacidades",
  Discovered: "Detectado",
  "Registered in session": "Registrado en la sesión",
  "Last safe check": "Última comprobación segura",
  "Workflow dependencies": "Dependencias del flujo de trabajo",
  "{label} workflow capabilities": "Capacidades de flujo de trabajo de {label}",
  "{label} dependency checks": "Comprobaciones de dependencias de {label}",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "Detectar una skill no demuestra que sus instrucciones se hayan cargado ni que haya acceso al servicio. Las comprobaciones solo se aplican a la máquina, el proveedor, la carpeta y la sesión mostrados.",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "Disponibilidad desconocida. Esta máquina no ha enviado evidencia de dependencias; actualiza la vista o su servidor.",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "Las herramientas de otra máquina o cuenta no cumplen estas comprobaciones. Configura las dependencias que faltan en esta máquina; el inicio de sesión y el acceso siguen bajo tu control.",
  "plugin ": "plugin ",
  "as {name}": "como {name}",
  off: "desactivado",
  "{copies} separate copies on disk{value}": "{copies} copias separadas en disco{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "Agentes: {value}. Lockfiles: {value2}. {value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "Todas las skills que cada agente detecta para ti en este equipo, en todos los proyectos. Desactivar una solo cambia la configuración de ese agente, así que los demás agentes la conservan y no se borra nada. Elige un proyecto para ver también sus skills de proyecto. Haz clic en una skill para ver los detalles.",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "Qué skills detecta cada agente en {span} y si cada una sigue coincidiendo con la versión que instaló vskill. Filtra por agente o por nivel: las skills de proyecto están en esta carpeta, las skills de usuario se aplican a todos los proyectos. Haz clic en una skill para ver los detalles.",
  "· showing {length}": "· mostrando {length}",
  "Search skills": "Buscar skills",
  "Search skills, agents, sources": "Buscar skills, agentes, fuentes",
  "{switch}Only problems{value}": "{switch}Solo problemas{value}",
  "Only problems": "Solo problemas",
  Agent: "Agente",
  Tier: "Nivel",
  "Scanning skill folders and lockfiles…": "Escaneando carpetas de skills y lockfiles…",
  "The last rescan failed ({error}); showing the previous result.":
    "El último reescaneo falló ({error}); se muestra el resultado anterior.",
  "Project skills": "Skills del proyecto",
  Skill: "Skill",
  Scope: "Ámbito",
  "Nothing needs attention.": "Nada requiere atención.",
  "No skills match these filters.": "Ninguna skill coincide con estos filtros.",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "Elige un proyecto para gestionar su nombre, icono, checkouts y acciones.",
  "Accent color hue": "Tono del color de acento",
  "Custom hex accent color": "Color de acento hexadecimal personalizado",
  "Change accent color": "Cambiar color de acento",
  "Clear color": "Quitar color",
  "Provider sign-in terminal": "Terminal de inicio de sesión del proveedor",
  "Signed in as {redactedSensitiveText}": "Sesión iniciada como {redactedSensitiveText}",
  "Signed in as {value}": "Sesión iniciada como {value}",
  "Sign-in method": "Método de inicio de sesión",
  "Provider default": "Predeterminado del proveedor",
  "Open browser": "Abrir navegador",
  "Copy sign-in link": "Copiar enlace de inicio de sesión",
  "Open docs": "Abrir documentación",
  "Cancel sign-in": "Cancelar inicio de sesión",
  "Retry sign-in": "Reintentar inicio de sesión",
  "Sign out": "Cerrar sesión",
  "Sign in to {value} on {environmentLabel}": "Inicia sesión en {value} en {environmentLabel}",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "Abre la página de inicio de sesión en este dispositivo, introduce este código y aprueba el acceso de la cuenta que quieras usar en {environmentLabel}.",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "Si el proveedor pide confirmación, usa la terminal de inicio de sesión de abajo.",
  "Loading sign-in terminal…": "Cargando la terminal de inicio de sesión…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "Si la última página de localhost no carga, pega aquí su URL completa.{input}",
  "Sensitive, stored separately": "Sensible, guardado aparte",
  "Plain text": "Texto sin formato",
  "Sensitive values are stored separately and never returned to the app.":
    "Los valores sensibles se guardan aparte y nunca se devuelven a la app.",
  Updating: "Actualizando",
  "Update now": "Actualizar ahora",
  "{span}or, update manually using{span2}": "{span}o actualiza manualmente con{span2}",
  "Copy update command": "Copiar comando de actualización",
  "Turned on automatically because its CLI is signed in.{button}":
    "Se activó automáticamente porque su CLI tiene la sesión iniciada.{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "Esta instancia usa {code}, que no está disponible en esta compilación. Su configuración se conserva.",
  "Continue authentication": "Continuar la autenticación",
  "Instance label": "Etiqueta de la instancia",
  "usage limit rule": "regla de límite de uso",
  "only these models": "solo estos modelos",
  "excluded models": "modelos excluidos",
  "switch threshold": "umbral de cambio",
  "reset wait": "espera de restablecimiento",
  "subscription change approval": "aprobación de cambio de suscripción",
  "Continue on a new subscription automatically":
    "Continuar automáticamente en una suscripción nueva",
  "banked reset use": "uso de restablecimientos acumulados",
  "Keep banked resets for manual use": "Guardar los restablecimientos acumulados para uso manual",
  "credit spending": "gasto de créditos",
  "Stop spending credits automatically": "Dejar de gastar créditos automáticamente",
  "API credit use": "uso de créditos de API",
  "Stop using API credits automatically": "Dejar de usar créditos de API automáticamente",
  "Use machine settings": "Usar la configuración del equipo",
  "Reset to built-in": "Restablecer a lo integrado",
  custom: "personalizado",
  "Add argument": "Añadir argumento",
  "No connected devices": "No hay dispositivos conectados",
  "Loading devices": "Cargando dispositivos",
  "Connect an execution environment before configuring providers.":
    "Conecta un entorno de ejecución antes de configurar proveedores.",
  "Reading connected execution environments.": "Leyendo los entornos de ejecución conectados.",
  "Refresh provider status": "Actualizar estado de proveedores",
  "Refreshing providers": "Actualizando proveedores",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "Configura agentes en {environmentLabel}. Añade Copilot, Grok Build, Gemini u otro agente, completa la configuración y luego elige sus modelos en el chat.",
  "This provider instance is no longer available on this device.":
    "Esta instancia de proveedor ya no está disponible en este dispositivo.",
  "No providers configured.": "No hay proveedores configurados.",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Este intervalo se configura aquí y luego la política compartida de actividad en segundo plano decide si las comprobaciones de proveedores pueden ejecutarse cuando salta el temporizador. Los intervalos personalizados aparecen como Avanzado en la configuración General.",
  "provider health check interval": "intervalo de comprobación de estado de proveedores",
  "Decrease provider health check interval":
    "Reducir el intervalo de comprobación de estado de proveedores",
  "Provider health check interval in seconds":
    "Intervalo de comprobación de estado de proveedores en segundos",
  "Increase provider health check interval":
    "Aumentar el intervalo de comprobación de estado de proveedores",
  seconds: "segundos",
  "Antigravity setup": "Configuración de Antigravity",
  "Enable Antigravity": "Activar Antigravity",
  "Uses the custom binary path below. Installation keeps that path.":
    "Usa la ruta de binario personalizada de abajo. La instalación conserva esa ruta.",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "La instalación automática no está disponible. Define una ruta de binario o usa otro entorno.",
  "Antigravity download": "Descarga de Antigravity",
  "Cancel installation": "Cancelar instalación",
  "Update Antigravity": "Actualizar Antigravity",
  "Reinstall Antigravity": "Reinstalar Antigravity",
  "Retry installation": "Reintentar instalación",
  "Install managed runtime": "Instalar entorno de ejecución gestionado",
  "Install Antigravity": "Instalar Antigravity",
  "Remove downloaded runtime": "Quitar el entorno de ejecución descargado",
  "Retry setup status": "Reintentar estado de configuración",
  "Skip for now": "Omitir por ahora",
  "One step needs the administrator password": "Un paso necesita la contraseña de administrador",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "SpecWithCode nunca la pide. En una terminal en {environmentLabel}, lee el script, ejecuta esta línea y luego pulsa Reintentar.",
  "Your steps": "Tus pasos",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "El aprovisionamiento nunca inicia sesión, copia inicios de sesión, permite workers ni activa la facturación.",
  "Log: {logPath}": "Registro: {logPath}",
  "Provision {environmentLabel}": "Aprovisionar {environmentLabel}",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "Instala las herramientas que necesitan los workers, en las versiones que fija esta versión, en el propio {environmentLabel}. Nunca reinicia allí el servidor de SpecWithCode, inicia sesión, permite workers ni activa la facturación.",
  "Checking {environmentLabel}…": "Comprobando {environmentLabel}…",
  "Check and finish": "Comprobar y terminar",
  "Provisioning…": "Aprovisionando…",
  "Run again": "Ejecutar de nuevo",
  "Needs permission to maintain that machine": "Necesita permiso para mantener ese equipo",
  Provision: "Aprovisionar",
  "provider order": "orden de proveedores",
  "Providers for the recommended model": "Proveedores para el modelo recomendado",
  "Rename machine": "Cambiar nombre del equipo",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "Ejecutar en, las filas de hilos, la barra lateral y tus otros dispositivos muestran este nombre.",
  "Short name": "Nombre corto",
  "Computer name: {hostLabel}, unchanged.": "Nombre del ordenador: {hostLabel}, sin cambios.",
  "Call it {name}": "Llamarlo {name}",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "Un registro antiguo de este equipo, que no puede conectarse, todavía se llama {name}. Quítalo para que solo este equipo tenga el nombre.",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "Otro registro de este equipo ya se llama {name}. Si es una copia antigua, quítalo en Otros equipos.",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} ya se llama {name}. Dos equipos con el mismo nombre son difíciles de distinguir.",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "{host}, que ahora no puede conectarse, ya se llama {name}. Si ya no existe, quítalo en Otros equipos.",
  "Use the computer name": "Usar el nombre del ordenador",
  "Chip letters": "Letras del chip",
  "Narrow chip": "Chip estrecho",
  "Customize chip letters, color and icon": "Personalizar letras del chip, color e icono",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "2 o 3 caracteres para un chip demasiado estrecho para el nombre. Vacío sigue al nombre.",
  "Old record": "Registro antiguo",
  "Old record: this machine joined again as a new one":
    "Registro antiguo: esta máquina se unió de nuevo como una nueva",
  "Remove old record": "Quitar registro antiguo",
  "Could not remove the old record": "No se pudo quitar el registro antiguo",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "¿Quitar de este dispositivo el registro antiguo de {name} ({host})?\nLa máquina se unió de nuevo como una nueva y sigue funcionando; solo se van el registro muerto y sus hilos en caché aquí.",
  "Use 2 or 3 characters.": "Usa 2 o 3 caracteres.",
  "{name} wears {color}": "{name} usa {color}",
  "Change the color of {name}, now {color}": "Cambiar el color de {name}, ahora {color}",
  "Change color": "Cambiar color",
  "Color of {name}": "Color de {name}",
  "{color}, also on {names}": "{color}, también en {names}",
  "Letters under a color name the machines that wear it.":
    "Las letras bajo un color indican las máquinas que lo usan.",
  Violet: "Violeta",
  Teal: "Verde azulado",
  Amber: "Ámbar",
  Rose: "Rosa",
  Blue: "Azul",
  Green: "Verde",
  Orange: "Naranja",
  Slate: "Pizarra",
  "Computer name {hostLabel}": "Nombre del ordenador {hostLabel}",
  "Use {defaultName}": "Usar {defaultName}",
  "Waiting for sample": "Esperando muestra",
  "Updated {span}{value}": "Actualizado {span}{value}",
  process: "proceso",
  processes: "procesos",
  Read: "Lectura",
  Write: "Escritura",
  "Available when this page runs inside the desktop app.":
    "Disponible cuando esta página se ejecuta dentro de la app de escritorio.",
  "Resource history period": "Periodo del historial de recursos",
  "{span} CPU average": "{span} CPU media",
  "{span} I/O reads": "{span} lecturas de E/S",
  "{span} I/O writes": "{span} escrituras de E/S",
  "CPU avg {value}%": "CPU media {value}%",
  "CPU peak {value}%": "CPU pico {value}%",
  "Read {value}": "Lectura {value}",
  "Write {value}": "Escritura {value}",
  Category: "Categoría",
  "Read Total": "Lectura total",
  "Write Total": "Escritura total",
  "Waiting for the native process monitor.": "Esperando al monitor nativo de procesos.",
  "Peak CPU": "CPU pico",
  "Peak Mem": "Mem. pico",
  "No retained process samples in this window.":
    "No hay muestras de procesos guardadas en esta ventana.",
  Component: "Componente",
  Operation: "Operación",
  "Logical Read": "Lectura lógica",
  "Logical Write": "Escritura lógica",
  Count: "Recuento",
  "No instrumented application I/O has been recorded yet.":
    "Aún no se ha registrado E/S instrumentada de la aplicación.",
  Native: "Nativo",
  "Refresh resource telemetry": "Actualizar telemetría de recursos",
  "Refresh telemetry snapshot": "Actualizar instantánea de telemetría",
  "SpecWithCode system footprint": "Huella de SpecWithCode en el sistema",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "Contadores nativos en vivo del servidor, los proveedores, las terminales, los procesos de escritorio y el propio monitor.",
  "{span}Sampling every {value}": "{span}Muestreo cada {value}",
  "Current CPU": "CPU actual",
  "Resident memory": "Memoria residente",
  "Process count": "Número de procesos",
  "Read throughput": "Rendimiento de lectura",
  "Write throughput": "Rendimiento de escritura",
  "CPU speed limit": "Límite de velocidad de CPU",
  "Backend + agents": "Backend + agentes",
  Desktop: "Escritorio",
  "Monitor overhead": "Sobrecarga del monitor",
  "Retry monitor": "Reintentar monitor",
  "{span}Host state": "{span}Estado del host",
  "Power source": "Fuente de alimentación",
  "Low power mode": "Modo de bajo consumo",
  Thermal: "Temperatura",
  "Desktop host signals not connected": "Señales del host de escritorio no conectadas",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "El host de escritorio proporciona el estado de energía, inactividad, bloqueo y temperatura. La telemetría de procesos sigue completamente activa en esta sesión del navegador.",
  "{span}Collection health": "{span}Estado de la recopilación",
  "Native process monitor": "Monitor de procesos nativo",
  "Electron main process": "Proceso principal de Electron",
  "Collection time": "Tiempo de recopilación",
  "Process scan": "Escaneo de procesos",
  Inaccessible: "Inaccesible",
  Sidecar: "Sidecar",
  Restarts: "Reinicios",
  "Waiting for collector health.": "Esperando el estado del recolector.",
  "Identity: {span}": "Identidad: {span}",
  "PID + start time": "PID + hora de inicio",
  "Logical bytes by operation": "Bytes lógicos por operación",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "Los contadores nativos identifican qué proceso lee o escribe. Estos contadores a nivel de aplicación identifican operaciones conocidas de SpecWithCode para que los picos de procesos puedan relacionarse con rutas concretas de persistencia y registro.",
  "Delete finished ({length})": "Eliminar terminadas ({length})",
  "Search routines": "Buscar rutinas",
  Provider: "Proveedor",
  State: "Estado",
  "Group by {value}": "Agrupar por {value}",
  "paused and finished": "pausadas y terminadas",
  Run: "Ejecutar",
  Pause: "Pausar",
  Resume: "Reanudar",
  Deliveries: "Entregas",
  "Deliveries · {title}": "Entregas · {title}",
  "Recent requests to this routine's webhook URL.":
    "Solicitudes recientes a la URL del webhook de esta rutina.",
  "Loading delivery…": "Cargando entrega…",
  "Signature verified": "Firma verificada",
  "No run was started for this request.": "No se inició ninguna ejecución para esta solicitud.",
  "Empty placeholders: {value}": "Marcadores vacíos: {value}",
  "Body (truncated)": "Cuerpo (truncado)",
  Body: "Cuerpo",
  "Loading deliveries…": "Cargando entregas…",
  "No requests yet.": "Aún no hay solicitudes.",
  "{length} empty placeholder": "{length} marcador vacío",
  "New routine": "Nueva rutina",
  "No environments available": "No hay entornos disponibles",
  "Connect an environment to manage routines.": "Conecta un entorno para gestionar rutinas.",
  "The URL appears after you save.": "La URL aparece después de guardar.",
  "Webhook URL": "URL del webhook",
  "Held for up to 24 hours while this environment is offline. ":
    "Se retienen hasta 24 horas mientras este entorno está sin conexión. ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "Se reenvían en directo. Las solicitudes fallan mientras este entorno está sin conexión. ",
  "Change in Connections": "Cambiar en Conexiones",
  "Edit routine": "Editar rutina",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "Ejecuta un prompt automáticamente: cada cierto intervalo, a una hora fija o cuando se llama a un webhook.",
  "Reconnect this environment before saving.": "Vuelve a conectar este entorno antes de guardar.",
  "Runs on": "Se ejecuta en",
  "Unavailable environment": "Entorno no disponible",
  "This routine no longer exists.": "Esta rutina ya no existe.",
  "e.g. Check for Sentry issues": "p. ej., Revisar incidencias de Sentry",
  "Select a project": "Selecciona un proyecto",
  "Create a new worktree": "Crear un worktree nuevo",
  "Use the project checkout": "Usar el checkout del proyecto",
  "Use a specific checkout": "Usar un checkout concreto",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "Se ejecuta en su propio hilo, lo que mantiene el historial de esta rutina separado del coordinador.",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "Se ejecuta en un hilo propio con el nombre de la rutina: la primera ejecución lo inicia en este espacio de trabajo y las siguientes lo continúan.",
  "Continues the worker thread it was set up from.":
    "Continúa el hilo del worker desde el que se configuró.",
  "Base branch": "Rama base",
  "Checkout path": "Ruta del checkout",
  Prompt: "Prompt",
  "What should the agent do each time this runs?":
    "¿Qué debe hacer el agente cada vez que se ejecute?",
  "Use a specific model": "Usar un modelo concreto",
  "Every run uses this model.": "Cada ejecución usa este modelo.",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "El hilo de la rutina empieza con este modelo y después cada ejecución usa lo que usaría su siguiente turno, cambiando a un proveedor con margen cuando uno se agota.",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "Esta rutina usa un intervalo heredado de menos de un minuto. Al guardar se actualiza a un minuto como mínimo.",
  Schedule: "Programación",
  "Schedule type": "Tipo de programación",
  Once: "Una vez",
  "At a time": "A una hora",
  "Every interval": "Cada intervalo",
  "On webhook": "Con webhook",
  "When I ask": "Cuando lo pida",
  Monthly: "Mensual",
  "Skip requests older than": "Omitir solicitudes con más de",
  "minutes, optional": "minutos, opcional",
  "Run every request": "Ejecutar cada solicitud",
  "Require signature": "Exigir firma",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "Rechazar solicitudes sin una firma HMAC-SHA256 válida del cuerpo.",
  Header: "Encabezado",
  Prefix: "Prefijo",
  Encoding: "Codificación",
  hex: "hex",
  Secret: "Secreto",
  Unchanged: "Sin cambios",
  "Shared secret": "Secreto compartido",
  "Runs only when you press Run now, or an agent runs it for you.":
    "Solo se ejecuta cuando pulsas Ejecutar ahora o un agente la ejecuta por ti.",
  "Run once at": "Ejecutar una vez el",
  "then it turns off": "y luego se desactiva",
  Day: "Día",
  at: "a las",
  "Run at": "Ejecutar a las",
  on: "el",
  "Days to run": "Días de ejecución",
  "Run every": "Ejecutar cada",
  minutes: "minutos",
  Enabled: "Activada",
  "Paused routines stay saved but do not run.":
    "Las rutinas en pausa se guardan pero no se ejecutan.",
  "Save routine": "Guardar rutina",
  "Create routine": "Crear rutina",
  "Overridden by": "Anulado por",
  "Terminal font preview": "Vista previa de la fuente del terminal",
  "What's new": "Novedades",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "Actividad en segundo plano",
  "Tune the shared power policy and the background intervals that feed it.":
    "Ajusta la política de energía compartida y los intervalos en segundo plano que la alimentan.",
  "Shared policy": "Política compartida",
  "Controls whether background work may run after a subscribed interval fires.":
    "Controla si el trabajo en segundo plano puede ejecutarse cuando se cumple un intervalo suscrito.",
  "Shared background policy": "Política compartida en segundo plano",
  "Refresh remote branch status in the background.":
    "Actualizar el estado de las ramas remotas en segundo plano.",
  "Decrease Git fetch interval": "Reducir el intervalo de Git fetch",
  "Git fetch interval in seconds": "Intervalo de Git fetch en segundos",
  "Increase Git fetch interval": "Aumentar el intervalo de Git fetch",
  "Provider health interval": "Intervalo de salud de proveedores",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "Actualizar la disponibilidad, versiones, estado de autenticación y metadatos de modelos de los proveedores.",
  "Decrease provider health interval": "Reducir el intervalo de salud de proveedores",
  "Provider health interval in seconds": "Intervalo de salud de proveedores en segundos",
  "Increase provider health interval": "Aumentar el intervalo de salud de proveedores",
  "Host power monitor": "Monitor de energía del host",
  "Poll host power state while clients are active.":
    "Consultar el estado de energía del host mientras haya clientes activos.",
  "Decrease active host power interval": "Reducir el intervalo de energía con actividad",
  "Active host power interval in seconds": "Intervalo de energía con actividad en segundos",
  "Increase active host power interval": "Aumentar el intervalo de energía con actividad",
  "Idle host monitor": "Monitor del host inactivo",
  "Poll host power state when no foreground client is active.":
    "Consultar el estado de energía del host cuando no hay ningún cliente activo en primer plano.",
  "Decrease idle host power interval": "Reducir el intervalo de energía en reposo",
  "Idle host power interval in seconds": "Intervalo de energía en reposo en segundos",
  "Increase idle host power interval": "Aumentar el intervalo de energía en reposo",
  "Reset all": "Restablecer todo",
  contrast: "contraste",
  "glass opacity": "opacidad del cristal",
  "environment identification": "identificación del entorno",
  "diff colors": "colores del diff",
  "Blue & orange": "Azul y naranja",
  "Red & green": "Rojo y verde",
  "Red & green (default)": "Rojo y verde (predeterminado)",
  "composer context": "contexto del editor",
  "Keep composer context visible in active threads":
    "Mantener visible el contexto del editor en hilos activos",
  "chat width": "ancho del chat",
  "Comfortable (default)": "Cómodo (predeterminado)",
  Wide: "Ancho",
  Full: "Completo",
  "what threads show": "qué muestran los hilos",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} ms",
  "Panel animation duration": "Duración de la animación de paneles",
  "panel animations": "animaciones de paneles",
  "font smoothing": "suavizado de fuentes",
  "word wrapping": "ajuste de línea",
  "Wrap code, diffs, and file previews by default":
    "Ajustar código, diffs y vistas previas de archivos por defecto",
  "Advanced{switch}": "Avanzado{switch}",
  "Show advanced typography settings": "Mostrar ajustes avanzados de tipografía",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "Funciones heredadas",
  "project grouping": "agrupación de proyectos",
  "project order": "orden de proyectos",
  "working section": "sección En curso",
  "auto-resolve on verified merge": "resolver al fusionar con verificación",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "La inactividad nunca resuelve el trabajo. Posponer oculta un hilo temporalmente mientras el trabajo sigue activo; la finalización, los errores y las solicitudes de aprobación pueden despertarlo antes.",
  "time format": "formato de hora",
  "Timestamp format": "Formato de marca de tiempo",
  "response streaming": "transmisión de respuestas",
  "diff whitespace changes": "cambios de espacios en el diff",
  "Hide whitespace changes by default": "Ocultar cambios de espacios por defecto",
  "default diff file state": "estado predeterminado de archivos en el diff",
  Collapsed: "Contraído",
  Expanded: "Expandido",
  "diff layout": "diseño del diff",
  "proactive panels": "paneles proactivos",
  "skills in slash menu": "skills en el menú de barra",
  "rich text composer": "editor de texto enriquecido",
  "collapse composer on scroll": "contraer el editor al desplazarse",
  "context window indicator": "indicador de ventana de contexto",
  "send shortcut": "atajo de envío",
  "follow-up behavior": "comportamiento de seguimiento",
  Queue: "En cola",
  Steer: "Dirigir",
  "suggested prompts": "prompts sugeridos",
  "provider update checks": "comprobación de actualizaciones de proveedores",
  "Check provider versions": "Comprobar versiones de proveedores",
  "continue threads after restarts": "continuar hilos tras reinicios",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "Esta política compartida regula el trabajo en segundo plano, como las actualizaciones de Git y las comprobaciones de salud de proveedores, cuando se cumplen sus intervalos.",
  "background activity": "actividad en segundo plano",
  "Background activity profile": "Perfil de actividad en segundo plano",
  "Configure advanced background activity": "Configurar actividad en segundo plano avanzada",
  "Configure background activity": "Configurar actividad en segundo plano",
  "add project base directory": "añadir directorio base de proyectos",
  "Add project base directory": "Añadir directorio base de proyectos",
  "unpin confirmation": "confirmación al desfijar",
  "Confirm thread unpinning": "Confirmar al desfijar hilos",
  "archive confirmation": "confirmación al archivar",
  "Confirm thread archiving": "Confirmar al archivar hilos",
  "delete confirmation": "confirmación al eliminar",
  "Confirm thread deletion": "Confirmar al eliminar hilos",
  "quit shortcut behavior": "comportamiento del atajo de salir",
  "Quit shortcut behavior": "Comportamiento del atajo de salir",
  "text generation model": "modelo de generación de texto",
  "Connect an environment to choose its text generation model.":
    "Conecta un entorno para elegir su modelo de generación de texto.",
  "No text generation providers available.":
    "No hay proveedores de generación de texto disponibles.",
  "View diagnostics": "Ver diagnóstico",
  "View licenses": "Ver licencias",
  "Loading archived threads": "Cargando hilos archivados",
  "Could not load archived threads": "No se pudieron cargar los hilos archivados",
  "No archived threads": "No hay hilos archivados",
  "Archived {value} · Created {value2}": "Archivado {value} · Creado {value2}",
  Unarchive: "Desarchivar",
  "No {noun} match “{value}”.": "Ningún resultado de {noun} coincide con «{value}».",
  "{first}–{last} of {total}": "{first}–{last} de {total}",
  "Previous page": "Página anterior",
  "Page {value} of {pageCount}": "Página {value} de {pageCount}",
  "Next page": "Página siguiente",
  "Open all environments": "Abrir todos los entornos",
  "Nothing to choose yet.": "Todavía no hay nada que elegir.",
  "Applying settings {connective}": "Aplicando ajustes {connective}",
  "Applying settings for": "Aplicando ajustes para",
  "No environments": "Sin entornos",
  "All environments": "Todos los entornos",
  "No checkout": "Sin checkout",
  "Unavailable project": "Proyecto no disponible",
  "All projects": "Todos los proyectos",
  "Enable snapshots": "Activar capturas",
  "Include app text in snapshots": "Incluir texto de la app en las capturas",
  "Change shortcut": "Cambiar atajo",
  "Shortcut permissions": "Permisos del atajo",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Reproducir Whoosh",
  "Play Click": "Reproducir Click",
  "Flash captured window": "Destellar la ventana capturada",
  "Animate snapshots": "Animar capturas",
  "Set up snapshots": "Configurar capturas",
  "Reinstall helper": "Reinstalar asistente",
  "Capture needs attention. Go back to check access.":
    "La captura necesita atención. Vuelve atrás para revisar el acceso.",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "No se pudo terminar este paso. Inténtalo de nuevo o consulta Avanzado para obtener ayuda.",
  "Included with SpecWithCode. No download needed.":
    "Incluido con SpecWithCode. No hace falta descargar nada.",
  "Disable extension": "Desactivar extensión",
  "Remove capture helper": "Quitar asistente de captura",
  "Update helper": "Actualizar asistente",
  "Install helper": "Instalar asistente",
  "Enabling…": "Activando…",
  "Working…": "Trabajando…",
  "Update extension": "Actualizar extensión",
  "Install extension": "Instalar extensión",
  "Enable extension": "Activar extensión",
  "Test capture and continue": "Probar captura y continuar",
  "Allow capture": "Permitir captura",
  "Save and finish": "Guardar y terminar",
  "Coming Soon": "Próximamente",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Este intervalo se configura solo para Git. La política compartida de actividad en segundo plano sigue decidiendo si las actualizaciones de Git pueden ejecutarse cuando salta el temporizador. Los intervalos personalizados aparecen como Avanzado en los ajustes generales.",
  "fetch interval": "intervalo de fetch",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "Actualizar ramas remotas en segundo plano. Pon 0 para evitar peticiones automáticas de Git.",
  "Decrease fetch interval": "Reducir el intervalo de fetch",
  "Automatic Git fetch interval in seconds": "Intervalo de Git fetch automático en segundos",
  "Increase fetch interval": "Aumentar el intervalo de fetch",
  "Could not scan the server environment": "No se pudo escanear el entorno del servidor",
  "Nothing detected yet": "Aún no se ha detectado nada",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "Instala Git en el servidor, añade las integraciones de hosting o credenciales opcionales que necesite tu espacio de trabajo y vuelve a escanear.",
  Scan: "Escanear",
  "Rescan server environment": "Volver a escanear el entorno del servidor",
  "Rescan Git and hosting integrations": "Volver a escanear Git e integraciones de hosting",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "Conecta un entorno para revisar sus herramientas de control de versiones e integraciones de hosting.",
  "source control writing style": "estilo de redacción del control de versiones",
  "Custom source control instructions for all selected environments":
    "Instrucciones personalizadas de control de versiones para todos los entornos seleccionados",
  "Write the instructions each selected environment should use.":
    "Escribe las instrucciones que debe usar cada entorno seleccionado.",
  "Apply instructions to all": "Aplicar instrucciones a todos",
  "Write custom instructions for all": "Escribir instrucciones personalizadas para todos",
  "Keep titles concise. Use short bullet points in descriptions.":
    "Mantén los títulos concisos. Usa viñetas cortas en las descripciones.",
  "Custom source control writing instructions":
    "Instrucciones personalizadas de redacción del control de versiones",
  "change request templates": "plantillas de solicitudes de cambio",
  "Connect an environment to choose its source control writer model.":
    "Conecta un entorno para elegir su modelo de redacción del control de versiones.",
  "Use a separate source control writer model":
    "Usar un modelo aparte para redactar el control de versiones",
  "worktree storage": "almacenamiento de worktrees",
  "Inside project": "Dentro del proyecto",
  "Custom folder": "Carpeta personalizada",
  "App-managed": "Gestionado por la app",
  "Worktree location": "Ubicación de worktrees",
  "Storage differs across selected machines.":
    "El almacenamiento difiere entre los equipos seleccionados.",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "Cada equipo seleccionado usa su propio almacenamiento de worktrees. Selecciona un equipo para ver su ruta resuelta.",
  days: "días",
  "Update the selected machines to configure project worktree cleanup.":
    "Actualiza los equipos seleccionados para configurar la limpieza de worktrees de proyectos.",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "Actualiza los entornos seleccionados para usar la limpieza de almacenamiento, o elige un equipo que la admita.",
  Inherit: "Heredar",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}, comprobado {value}{value2}. Las copias que comparten espacio en disco (clones APFS) cuentan completas aquí, así que el disco puede usar menos.",
  Workers: "Workers",
  workers: "workers",
  " Allowing them needs Manage access.": " Permitirlos requiere acceso de gestión.",
  "Most access a worker gets": "Máximo acceso de un worker",
  "the most access a worker gets": "el máximo acceso de un worker",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "Lo máximo que puede hacer un worker iniciado en {label}, aunque su coordinador tenga más.",
  "Change access": "Cambiar acceso",
  "Private machines could not be checked. Refresh to retry.":
    "No se pudieron comprobar los equipos privados. Actualiza para reintentar.",
  "Saved for the machine picker": "Guardado para el selector de equipos",
  "Approve again": "Aprobar de nuevo",
  "Connect machine": "Conectar equipo",
  "Stop workers": "Detener workers",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "Los coordinadores de este equipo ya no pueden iniciar hilos en {label}. Los workers que ya se ejecutan allí siguen funcionando.",
  "Remove machine": "Quitar equipo",
  "Hide readiness": "Ocultar preparación",
  "Checking your private machines…": "Comprobando tus equipos privados…",
  "No other machines yet. Add another computer or a server you rent below.":
    "Aún no hay otros equipos. Añade abajo otro ordenador o un servidor que alquiles.",
  "Connect automatically": "Conectar automáticamente",
  "Let agents on this machine start work on another computer.":
    "Permitir que los agentes de este equipo inicien trabajo en otro ordenador.",
  "Connect command": "Comando de conexión",
  "this machine's ID": "el ID de este equipo",
  "Without its window, run this command on that machine instead:":
    "Sin su ventana, ejecuta en ese equipo este comando:",
  "join line command": "comando de línea de unión",
  "It works once, within an hour.": "Funciona una vez, durante una hora.",
  "Invitation from the other machine": "Invitación del otro equipo",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "Añadir equipo",
  "Adding a Linux server you rent? Start with the {a}.":
    "¿Añades un servidor Linux que alquilas? Empieza por la {a}.",
  "Linux worker guide": "guía de workers en Linux",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "Vincula primero SpecWithCode Connect aquí y después crea una línea para pegar en tu equipo principal.",
  "Make a join line": "Crear una línea de unión",
  "Turn Auto off": "Desactivar Auto",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "El audio largo se transcribe primero (voz a texto), la transcripción se divide en fragmentos que caben en el contexto del modelo y el modelo más barato los procesa uno a uno. Auto nunca envía audio a un modelo que no puede oírlo.",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "Un fallo en el modelo más barato tiene un reintento en el modelo que el trabajo habría usado sin Auto. Los cambios de modelo solo ocurren entre turnos.",
  "Routing conflicts": "Conflictos de enrutamiento",
  "task tiers": "niveles de tarea",
  "Default ({value})": "Predeterminado ({value})",
  "Let Auto use paid API models?": "¿Permitir que Auto use modelos de API de pago?",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Los workers de este proyecto pueden ejecutarse en proveedores que cobran por token, hasta el nivel que elegiste. Esos turnos se cobran a la cuenta de API del proveedor con tarifas de API. SpecWithCode no puede leer ni limitar ese saldo; fija un límite de gasto con el proveedor.",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Los workers pueden ejecutarse en proveedores que cobran por token, hasta el nivel que elegiste, en todos los proyectos que no lo anulen. Esos turnos se cobran a la cuenta de API del proveedor con tarifas de API. SpecWithCode no puede leer ni limitar ese saldo; fija un límite de gasto con el proveedor.",
  "Allow paid API": "Permitir API de pago",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "El archivo de reglas del equipo tiene un error, así que ningún turno de agente puede empezar en este equipo. Corregir el archivo reanuda los agentes sin reiniciar.{value}",
  "See {contact}.": "Consulta {contact}.",
  "{value}Your own choices come back if the rules are removed.":
    "{value}Tus propias elecciones vuelven si se eliminan las reglas.",
  "Why this is locked: {contact}.": "Por qué está bloqueado: {contact}.",
  "Choose a color": "Elige un color",
  "Theme name": "Nombre del tema",
  "e.g. Aurora": "p. ej., Aurora",
  Light: "Claro",
  Dark: "Oscuro",
  "Theme appearance": "Apariencia del tema",
  Colors: "Colores",
  "Two colors, rest derived": "Dos colores, el resto derivado",
  "Filter colors": "Filtrar colores",
  "Use advanced theme colors": "Usar colores avanzados del tema",
  "No matches.": "Sin coincidencias.",
  Background: "Fondo",
  Accent: "Acento",
  "Edit theme": "Editar tema",
  "Create theme": "Crear tema",
  "Select an element · Esc to cancel": "Selecciona un elemento · Esc para cancelar",
  "Select a color below": "Selecciona un color abajo",
  "Cancel inspecting app colors": "Cancelar la inspección de colores de la app",
  "Inspect app colors": "Inspeccionar colores de la app",
  Inspect: "Inspeccionar",
  "Cancel and clear the selection": "Cancelar y borrar la selección",
  "Pick a color from the app": "Tomar un color de la app",
  "Expand the theme editor": "Expandir el editor de temas",
  "Minimize the theme editor": "Minimizar el editor de temas",
  "Close the theme editor": "Cerrar el editor de temas",
  "Save changes": "Guardar cambios",
  "Theme JSON": "JSON del tema",
  "Add a theme": "Añadir un tema",
  "or import a file": "o importa un archivo",
  "Reading…": "Leyendo…",
  "Already installed": "Ya instalado",
  "Keep both": "Conservar ambos",
  "Update existing": "Actualizar el existente",
  "Theme file": "Archivo del tema",
  "Drop SpecWithCode or VS Code .json files": "Suelta archivos .json de SpecWithCode o VS Code",
  "Add theme": "Añadir tema",
  "Use for light mode only": "Usar solo en modo claro",
  "Use for dark mode only": "Usar solo en modo oscuro",
  "Search community themes": "Buscar temas de la comunidad",
  "Find open-source themes from Open VSX.": "Encuentra temas de código abierto en Open VSX.",
  "Search Open VSX themes": "Buscar temas en Open VSX",
  "Search themes...": "Buscar temas...",
  Popular: "Populares",
  Sort: "Ordenar",
  "Sort themes": "Ordenar temas",
  "Searching themes...": "Buscando temas...",
  "No supported open-source themes found": "No se encontraron temas de código abierto compatibles",
  "{publisher} · {value} downloads": "{publisher} · {value} descargas",
  "A community color theme for your editor.": "Un tema de color de la comunidad para tu editor.",
  "Update “{name}”?": "¿Actualizar «{name}»?",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "Esto reemplaza sus variantes instaladas, incluidas las ediciones locales. Se eliminarán las variantes que ya no estén en la extensión.",
  "Update theme": "Actualizar tema",
  "Light and dark theme variants": "Variantes clara y oscura del tema",
  "Duplicate theme": "Duplicar tema",
  "Export theme file": "Exportar archivo del tema",
  "Remove themes": "Quitar temas",
  "Remove theme": "Quitar tema",
  "Use the first variants for light and dark": "Usar las primeras variantes para claro y oscuro",
  "Use for both light and dark": "Usar para claro y oscuro",
  "Appearance mode": "Modo de apariencia",
  "Follow the system appearance": "Seguir la apariencia del sistema",
  System: "Sistema",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "Selecciona las variantes que quieres quitar. Puedes recuperarlas importando la extensión de nuevo.",
  "You can bring it back anytime by importing its JSON file.":
    "Puedes recuperarlo cuando quieras importando su archivo JSON.",
  "Download updates in the background": "Descargar actualizaciones en segundo plano",
  "Install updates automatically": "Instalar actualizaciones automáticamente",
  "Install now": "Instalar ahora",
  "Check now": "Comprobar ahora",
  "Set up chat providers": "Configurar proveedores de chat",
  Running: "En ejecución",
  "Not running": "Detenido",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    ". Al añadirlo se lee la clave de gestión en ese equipo; la clave nunca llega a este navegador.",
  ". Its management key is not stored beside it, so paste the key to add it.":
    ". Su clave de gestión no se guarda junto a él, así que pega la clave para añadirlo.",
  "Add this hub": "Añadir este hub",
  "Add with key": "Añadir con clave",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · Informe de uso{value}{value2}{value3}",
  "Remove {label}?": "¿Quitar {label}?",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "La clave de gestión del hub se elimina de este servidor. Sus cuentas salen de la vista Límites; el hub en sí no se toca. Añádelo de nuevo con la URL y la clave para recuperarlas.",
  "Remove hub": "Quitar hub",
  "Background policy details": "Detalles de la política en segundo plano",
  override: "anulación",
  "Reset to inherited value": "Restablecer al valor heredado",
  "Restore device defaults": "Restaurar valores predeterminados del dispositivo",
  "Reconnect {label} to change its settings.":
    "Vuelve a conectar {label} para cambiar sus ajustes.",
  "{length} empty placeholders": "{length} marcadores vacíos",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · {tabs} pestañas · última acción {value2}",
  "in use by {count} thread": "en uso por {count} hilo",
  "in use by {count} threads": "en uso por {count} hilos",
  "{count} agent tab": "{count} pestaña del agente",
  "{count} agent tabs": "{count} pestañas del agente",
  idle: "inactivo",
  "{value} is built in": "{value} ya está integrado",
  "{value} are built in": "{value} ya están integrados",
  "Choose it under Built-in providers above.": "Elígelo arriba, en Proveedores integrados.",
  "Choose them under Built-in providers above.": "Elígelos arriba, en Proveedores integrados.",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Inicia sesión arriba, o con {code} en {environmentLabel}, y vuelve a escanear para elegir cuentas aquí. Un token guardado arriba también sirve.",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Inicia sesión con {code} en {environmentLabel} y vuelve a escanear para elegir cuentas aquí. Un token guardado arriba también sirve.",
  "gh reports this login as invalid.": "gh indica que este inicio de sesión no es válido.",
  "Already signed in as {login} on {environmentLabel}.":
    "Ya has iniciado sesión como {login} en {environmentLabel}.",
  "Already signed in on {environmentLabel}.": "Ya has iniciado sesión en {environmentLabel}.",
  "Signed in as {login} on {environmentLabel}.":
    "Has iniciado sesión como {login} en {environmentLabel}.",
  "Signed in on {environmentLabel}.": "Has iniciado sesión en {environmentLabel}.",
  nothing: "nada",
  "Connected. Let the active project read {value2}?":
    "Conectado. ¿Permitir que el proyecto activo lea {value2}?",
  "Connected. Let all {length} active projects read {value2}?":
    "Conectado. ¿Permitir que los {length} proyectos activos lean {value2}?",
  "Reset it": "Restablecerlo",
  " · {version} available": " · {version} disponible",
  never: "nunca",
  " through @{bot}": " a través de @{bot}",
  ", and their contents differ.": ", y su contenido es distinto.",
  ", all identical.": ", todas idénticas.",
  " · Disabled": " · Desactivado",
  " · Not running": " · Detenido",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "O, en un terminal de {environmentLabel}, ejecuta gh auth login.",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "En un terminal de {environmentLabel}, ejecuta gh auth login.",
  "Ready to work on {environmentLabel}": "Listo para trabajar en {environmentLabel}",
  "Turn on plugin {name}": "Activar el plugin {name}",
  "Turn off plugin {name}": "Desactivar el plugin {name}",
  'No hosts match "{value}".': "Ningún host coincide con «{value}».",
  "Branch changed — was": "La rama cambió: era",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "Este hilo se ejecutó por última vez en {threadBranch}. Al enviar continuará en {currentBranch}.",
  "Restore branch": "Restaurar rama",
  "Pull requests unavailable": "Pull requests no disponibles",
  "Drop files to attach": "Suelta archivos para adjuntar",
  "Switch to {code}?": "¿Cambiar a {code}?",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "Tienes cambios sin confirmar. Se trasladarán a la otra rama o bloquearán el cambio si hay conflicto.",
  "Switch branch": "Cambiar de rama",
  "Edit from here?": "¿Editar desde aquí?",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "Rebobina el chat a antes de este mensaje. Tu prompt y tus adjuntos vuelven al editor.",
  "Revert files too": "Revertir también los archivos",
  "Revert and keep changes": "Revertir y conservar cambios",
  "Asked for": "Solicitado",
  Deny: "Denegar",
  "Allow for this session": "Permitir en esta sesión",
  "Always allow on this machine": "Permitir siempre en este equipo",
  "on {hostLabel}": "en {hostLabel}",
  "Confirm and continue": "Confirmar y continuar",
  "Link and consolidate on {destName}": "Vincular y consolidar en {destName}",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{targetFolder} en {destName} ya tiene este repositorio. Revisa lo que llega desde {sourceName}; no se sobrescribe nada sin tu elección.",
  "{destName} needs {value} free for this copy and has {value2}.":
    "{destName} necesita {value} libres para esta copia y tiene {value2}.",
  "Secret files to send: {value}": "Archivos secretos para enviar: {value}",
  "The copy stopped.": "La copia se detuvo.",
  "Secret files sent": "Archivos secretos enviados",
  " was already the same.": " ya era igual.",
  " is in place, readable only by you.": " está en su sitio, legible solo por ti.",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{targetFolder} en {destName} vuelve a estar como antes de la copia.",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{targetFolder} en {destName} vuelve a estar como antes de la copia y no está vinculado a {sourceName}.",
  "Cancel copy": "Cancelar copia",
  "Apply and link": "Aplicar y vincular",
  "Undo and keep edited files aside": "Deshacer y apartar los archivos editados",
  "Undo the copy": "Deshacer la copia",
  "Undo…": "Deshacer…",
  "Link…": "Vincular…",
  "Link and consolidate": "Vincular y consolidar",
  "Clone to {destName}": "Clonar en {destName}",
  "Prepare {title} on {destName}": "Preparar {title} en {destName}",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "{destName} tendrá su propio checkout. Prepararlo no inicia trabajo ni mueve este hilo. El coordinador se queda en {sourceName}.",
  to: "a",
  "Cloning on {destName}…": "Clonando en {destName}…",
  "Checking that {destName} can read the repository…":
    "Comprobando que {destName} puede leer el repositorio…",
  "Clone with": "Clonar con",
  "{radio}Clone over SSH": "{radio}Clonar por SSH",
  "Clone from": "Clonar desde",
  "Folder on {destName}": "Carpeta en {destName}",
  "Use {suggestion}": "Usar {suggestion}",
  "{checkbox}Copy ignored files": "{checkbox}Copiar archivos ignorados",
  "Looking for secret files on {sourceName}…": "Buscando archivos secretos en {sourceName}…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} La clonación sigue funcionando; solo no se pueden copiar los archivos extra.",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "¿Tienes créditos de API? Añade una clave de API y este turno puede continuar con ellos, cobrado por token a esa cuenta.",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "Continuar con créditos de API: el mismo modelo, cobrado por token a esa cuenta de API con tarifas de API, no a tu suscripción. No se compra nada y el hilo se queda ahí hasta que vuelvas a cambiar su modelo.",
  "Continuing…": "Continuando…",
  "Continue on API credits": "Continuar con créditos de API",
  "Add an API key": "Añadir una clave de API",
  "Add another API key": "Añadir otra clave de API",
  "Search artifacts": "Buscar artefactos",
  "No artifacts match “{query}”.": "Ningún artefacto coincide con «{query}».",
  "View source": "Ver código fuente",
  "Edit citation comment": "Editar comentario de la cita",
  "Add comment to citation": "Añadir comentario a la cita",
  "Comment on selected text": "Comentar el texto seleccionado",
  "Add an optional comment...": "Añade un comentario opcional...",
  "Comments can contain up to {value} characters.":
    "Los comentarios pueden tener hasta {value} caracteres.",
  "Shorten comment": "Acortar comentario",
  "Selection is too long to cite": "La selección es demasiado larga para citarla",
  "Cite selection in composer": "Citar la selección en el editor",
  "Shorten selection": "Acortar selección",
  Cite: "Citar",
  "Background work": "Trabajo en segundo plano",
  "{length} changed file": "{length} archivo cambiado",
  "{length} changed files": "{length} archivos cambiados",
  "{failedCount} failed": "{failedCount} con error",
  "+{length} not from edit tools": "+{length} sin herramientas de edición",
  "Collapse all folders": "Contraer todas las carpetas",
  "Expand all folders": "Expandir todas las carpetas",
  "Open diff": "Abrir diff",
  "Open the full diff": "Abrir el diff completo",
  Plan: "Plan",
  Build: "Construir",
  "Open provider settings": "Abrir ajustes del proveedor",
  "No provider available": "No hay proveedor disponible",
  "Write custom answer": "Escribir respuesta propia",
  "Dismiss this error": "Descartar este error",
  "Expand composer": "Expandir editor",
  "Choose an option above": "Elige una opción arriba",
  "Type your own answer, or leave this blank to use the selected option":
    "Escribe tu propia respuesta o déjalo en blanco para usar la opción seleccionada",
  "Message the project coordinator…": "Escribe al coordinador del proyecto…",
  "Enable a provider in Settings": "Activa un proveedor en Ajustes",
  "Ask anything...": "Pregunta lo que quieras...",
  "Send with credits": "Enviar con créditos",
  "Send to this thread on {machine}": "Enviar a este hilo en {machine}",
  "Start a thread on {machine}": "Iniciar un hilo en {machine}",
  "Start one thread per model on {machine}": "Iniciar un hilo por modelo en {machine}",
  "Finding pull request...": "Buscando pull request...",
  "Searching workspace files...": "Buscando archivos del espacio de trabajo...",
  "Draft attachment may not persist": "Puede que el adjunto del borrador no se conserve",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "El adjunto del borrador no se pudo guardar localmente y puede perderse al navegar.",
  "Attach again": "Adjuntar de nuevo",
  "Remove to send": "Quítalo para enviar",
  "Resolve this approval request to continue":
    "Resuelve esta solicitud de aprobación para continuar",
  "Reply in chat, or pick an option above": "Responde en el chat o elige una opción arriba",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "Añade comentarios para afinar el plan o déjalo en blanco para implementarlo",
  "Choose a project above to start a thread": "Elige un proyecto arriba para empezar un hilo",
  "Enable a provider in Settings to send a message":
    "Activa un proveedor en Ajustes para enviar un mensaje",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "Pregunta lo que quieras, @etiqueta archivos/carpetas, $usa skills o / para comandos",
  "Attach files": "Adjuntar archivos",
  "{openAI}Using ChatGPT plan": "{openAI}Usando el plan de ChatGPT",
  "New thread in {activeProjectName}": "Nuevo hilo en {activeProjectName}",
  "Thread title": "Título del hilo",
  "Chrome is not connected on {machine}": "Chrome no está conectado en {machine}",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "Copia el código de emparejamiento de Ajustes › Chrome y pégalo en la ventana de SpecWithCode Browser del perfil de Chrome que deben usar los agentes; luego pide al agente que lo intente de nuevo.",
  "Connect Chrome on {machine}": "Conectar Chrome en {machine}",
  "More composer controls": "Más controles del editor",
  Mode: "Modo",
  Chat: "Chat",
  Access: "Acceso",
  "Show fewer notices": "Mostrar menos avisos",
  Notices: "Avisos",
  "Show notice details": "Mostrar detalles del aviso",
  "Notice details": "Detalles del aviso",
  "Dismiss notice": "Descartar aviso",
  "Searching workspace skills...": "Buscando skills del espacio de trabajo...",
  "No skills found. Try / to browse provider commands.":
    "No se encontraron skills. Prueba / para ver los comandos del proveedor.",
  "No matching files or folders.": "No hay archivos ni carpetas coincidentes.",
  "No matching command.": "No hay ningún comando coincidente.",
  " Skill": " Skill",
  "Approves this and future requests in this chat":
    "Aprueba esta y futuras solicitudes en este chat",
  "Switch chat to Full access": "Cambiar el chat a acceso total",
  "Preview unavailable": "Vista previa no disponible",
  "1 of {pendingCount}": "1 de {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "El proceso del proveedor ya no existe: interrumpe o reinicia la ejecución para responder.",
  "File path": "Ruta del archivo",
  "Supplied patch": "Parche aportado",
  "Previous file path": "Ruta anterior del archivo",
  "Show the question and its options": "Mostrar la pregunta y sus opciones",
  "Question:": "Pregunta:",
  "Can't steer now": "No se puede dirigir ahora",
  "Show the full description": "Mostrar la descripción completa",
  "Hide the full description": "Ocultar la descripción completa",
  "Hide the question and its options": "Ocultar la pregunta y sus opciones",
  "+{waitingCount} more": "+{waitingCount} más",
  "Dismiss question without answering": "Descartar la pregunta sin responder",
  "Select one or more options.": "Elige una o más opciones.",
  Recommended: "Recomendado",
  "Or just {button}.": "O simplemente {button}.",
  "reply in chat": "responde en el chat",
  "or reply in chat": "o responde en el chat",
  "Plan ready": "Plan listo",
  "Stop generation": "Detener generación",
  Interrupt: "Interrumpir",
  "Previous question": "Pregunta anterior",
  Previous: "Anterior",
  Refine: "Afinar",
  Implement: "Implementar",
  "Implementation actions": "Acciones de implementación",
  "Implement in a new thread": "Implementar en un hilo nuevo",
  "Waiting for {waitingFor}": "Esperando a {waitingFor}",
  "No skills match.": "Ningún skill coincide.",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "Integrados en el agente, como los skills de Codex en ~/.codex/skills/.system.",
  "Open Skills settings": "Abrir ajustes de skills",
  Stash: "Guardar",
  "Close stash": "Cerrar guardados",
  "Stashed prompts": "Prompts guardados",
  "Nothing stashed yet.{value}": "Aún no hay nada guardado.{value}",
  "saving {pendingImageCount} image…": "guardando {pendingImageCount} imagen…",
  "saving {pendingImageCount} images…": "guardando {pendingImageCount} imágenes…",
  "{value} image dropped": "{value} imagen descartada",
  "{value} images dropped": "{value} imágenes descartadas",
  "Delete stashed prompt": "Eliminar prompt guardado",
  Tasks: "Tareas",
  now: "ahora",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "Compacta la conversación o empieza un hilo nuevo con un prompt más corto para continuar.",
  "Start a new thread with a shorter prompt to continue.":
    "Empieza un hilo nuevo con un prompt más corto para continuar.",
  "Compact context": "Compactar contexto",
  "New thread": "Nuevo hilo",
  "Context Window": "Ventana de contexto",
  "Context window usage": "Uso de la ventana de contexto",
  "Total processed": "Total procesado",
  Cost: "Coste",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}Tu cuota incluida es aparte. Continuar usa créditos de pago existentes para esta solicitud; no compra créditos ni activa la recarga automática.",
  "{balance} credits reported available. ": "{balance} créditos disponibles según el proveedor. ",
  "Credit balance unavailable. ": "Saldo de créditos no disponible. ",
  "Continue using credits": "Seguir usando créditos",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "Actualiza Proveedores para verificar esta cuenta, el modelo y el saldo de créditos antes de continuar.",
  Decision: "Decisión",
  "Decision{value}": "Decisión{value}",
  " · {count} answered": " · {count} respondidas",
  "Answered by an agent": "Respondida por un agente",
  "Answered in chat": "Respondida en el chat",
  "Sent to the agent": "Enviada al agente",
  replied: "respondió",
  chose: "eligió",
  "Choose a project": "Elige un proyecto",
  "or start without a project": "o empieza sin proyecto",
  "What should we work on?": "¿En qué trabajamos?",
  "What should we build in {projectSelector}?": "¿Qué construimos en {projectSelector}?",
  "{projectSelector} to start": "{projectSelector} para empezar",
  "Add a project to start": "Añade un proyecto para empezar",
  "Selected machine": "Equipo seleccionado",
  Fix: "Corregir",
  "Run this draft on": "Ejecutar este borrador en",
  "Auto balance matching projects": "Equilibrar automáticamente los proyectos coincidentes",
  "Add to another machine…": "Añadir a otro equipo…",
  Link: "Vincular",
  "Leave this machine…": "Dejar este equipo…",
  "Another project or no project": "Otro proyecto o ninguno",
  "Rename a machine": "Renombrar un equipo",
  "Add {title} to": "Añadir {title} a",
  "Choose a project on": "Elige un proyecto en",
  "Project on {name}": "Proyecto en {name}",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "No hay ningún checkout activo de {title} guardado en {name}. Elige otro proyecto o Sin proyecto. Tu borrador se queda aquí hasta que elijas.",
  "No project is available on this machine.": "No hay ningún proyecto disponible en este equipo.",
  "Run on": "Ejecutar en",
  "Can't reach": "No accesible",
  "Not saved": "No guardado",
  Auto: "Auto",
  "Preparing machine…": "Preparando el equipo…",
  "Connect machines…": "Conectar equipos…",
  "Copy full path": "Copiar ruta completa",
  "{value} of {imageCount}": "{value} de {imageCount}",
  "Previous media": "Elemento anterior",
  "Next media": "Elemento siguiente",
  "Copy image": "Copiar imagen",
  "Open in file viewer": "Abrir en el visor de archivos",
  "This image could not be loaded.": "No se pudo cargar esta imagen.",
  "Image unavailable. The file may have been moved or deleted.":
    "Imagen no disponible. Puede que el archivo se haya movido o eliminado.",
  "Expanded {mediaLabel} preview": "Vista previa ampliada de {mediaLabel}",
  "Switch model": "Cambiar modelo",
  Now: "Ahora",
  "Meant for": "Pensado para",
  Return: "Regreso",
  "By hand": "A mano",
  Order: "Orden",
  "Fallback order": "Orden de respaldo",
  "Harness: {name} {span}": "Harness: {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "El harness ejecuta las herramientas y mantiene la sesión nativa. El modelo de abajo genera las respuestas; su proveedor puede ser distinto del harness.",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "La facturación procede de la cuenta o del endpoint del modelo configurado. Un nombre de modelo o una entrada del catálogo no prueban acceso por suscripción ni un turno gratis.",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "Los modelos y sus capacidades vienen de este runtime. Los modelos locales, de suscripción y de API pueden admitir herramientas, imágenes y facturación de forma distinta.",
  "Made a visual": "Creó un visual",
  "Loading visual…": "Cargando visual…",
  Report: "Informe",
  "Earlier version. The newest is further down.":
    "Versión anterior. La más reciente está más abajo.",
  "Motion presentation": "Presentación animada",
  Play: "Reproducir",
  "Plays full size with sound. Press Escape to close.":
    "Se reproduce a tamaño completo con sonido. Pulsa Escape para cerrar.",
  "Open report": "Abrir informe",
  "Open in reader": "Abrir en el lector",
  "Loading report…": "Cargando informe…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "Una vista previa. Abre el informe para usar sus enlaces, pestañas y archivos de evidencia.",
  "Stop command": "Detener comando",
  "Run command": "Ejecutar comando",
  "Stop the command": "Detener el comando",
  "Confirm command": "Confirmar comando",
  "Command output": "Salida del comando",
  Stop: "Detener",
  Clear: "Borrar",
  "Jump to latest, new messages below": "Ir a lo último, mensajes nuevos abajo",
  "Jump to latest": "Ir a lo último",
  "Jump to latest{value}": "Ir a lo último{value}",
  New: "Nuevo",
  "No other machine can take this thread now.": "Ningún otro equipo puede tomar este hilo ahora.",
  "Link increment": "Vincular incremento",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "Elige el incremento de SpecWeave que sigue la tarjeta de plan de este hilo. SpecWithCode lee su spec y su registro y nunca escribe en ellos.",
  "Search increments by number or title": "Buscar incrementos por número o título",
  Increments: "Incrementos",
  "Showing {length} of {total}.{value}": "Mostrando {length} de {total}.{value}",
  "Search to narrow the list.": "Busca para acotar la lista.",
  "No increment matches.": "Ningún incremento coincide.",
  "No increments in this thread's checkout (.specweave/increments).":
    "No hay incrementos en el checkout de este hilo (.specweave/increments).",
  "Could not list the increments.": "No se pudieron listar los incrementos.",
  "Open with the default app": "Abrir con la app predeterminada",
  "{name} could not be read here: {error}": "{name} no se pudo leer aquí: {error}",
  "Loading {name}…": "Cargando {name}…",
  "1 file": "1 archivo",
  "Unable to render diagram: {message}": "No se puede mostrar el diagrama: {message}",
  "Expand diagram": "Ampliar diagrama",
  "Copy message": "Copiar mensaje",
  "Send a message to start the conversation.": "Envía un mensaje para empezar la conversación.",
  "Load earlier turns": "Cargar turnos anteriores",
  "Loading earlier turns…": "Cargando turnos anteriores…",
  "User message": "Mensaje del usuario",
  "Download {name}": "Descargar {name}",
  "Message from coordinator": "Mensaje del coordinador",
  "Message from another thread": "Mensaje de otro hilo",
  "Message from another agent": "Mensaje de otro agente",
  Coordinator: "Coordinador",
  You: "Tú",
  "Queued behind the active turn": "En cola detrás del turno activo",
  "Originally queued, then promoted to steer the active turn":
    "Estaba en cola y luego pasó a dirigir el turno activo",
  "Steered the active turn": "Dirigió el turno activo",
  "Edit from here": "Editar desde aquí",
  "Load earlier steps": "Cargar pasos anteriores",
  "Loading earlier steps…": "Cargando pasos anteriores…",
  "Collapse · {label}": "Contraer · {label}",
  "Partial output retained": "Se conservó una salida parcial",
  "Fork from this response": "Bifurcar desde esta respuesta",
  Inherited: "Heredado",
  Synthetic: "Sintético",
  "From {sourceThreadId}": "Desde {sourceThreadId}",
  Activity: "Actividad",
  "Tool calls": "Llamadas a herramientas",
  "Working for {workingTimer}": "Trabajando desde hace {workingTimer}",
  " offline, status may be stale": " sin conexión, el estado puede estar desactualizado",
  "Waiting on": "Esperando a",
  "No activity {value}": "Sin actividad {value}",
  "Quiet run actions": "Acciones de ejecución silenciosa",
  "Compacting…": "Compactando…",
  "No new events": "No hay eventos nuevos",
  Thinking: "Pensando",
  "Tool call failed": "La llamada a la herramienta falló",
  "Thinking {liveDuration}": "Pensando {liveDuration}",
  note: "nota",
  notes: "notas",
  "Annotated preview crop": "Recorte anotado de la vista previa",
  "Screenshot unavailable": "Captura de pantalla no disponible",
  "Preview annotation": "Anotación de la vista previa",
  "{value} more selected elements": "{value} elementos seleccionados más",
  "This context is no longer available.": "Este contexto ya no está disponible.",
  "· earlier turn": "· turno anterior",
  "+{moreCount} more": "+{moreCount} más",
  "Open chat": "Abrir chat",
  "Open subagent thread": "Abrir hilo del subagente",
  "Open subagent": "Abrir subagente",
  "Copy paths": "Copiar rutas",
  "Copy script": "Copiar script",
  "Checking where the file is…": "Comprobando dónde está el archivo…",
  "Files with similar names in {folder}:": "Archivos con nombres parecidos en {folder}:",
  "New model": "Modelo nuevo",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "Listo en {value}. Las cuentas y los inicios de sesión son por equipo.",
  "Retry install": "Reintentar instalación",
  "Provider setup": "Configuración del proveedor",
  "Only the owner of {machine} can install providers there.":
    "Solo el propietario de {machine} puede instalar proveedores allí.",
  "Ready now instead. Picking one switches this chat to that provider.":
    "Listos ahora. Elegir uno cambia este chat a ese proveedor.",
  "No other provider is ready here.": "No hay otro proveedor listo aquí.",
  "Search models or providers": "Buscar modelos o proveedores",
  "Legacy models": "Modelos heredados",
  "{count} models": "{count} modelos",
  Effort: "Esfuerzo",
  Fast: "Rápido",
  "Open provider setup": "Abrir configuración del proveedor",
  "No models found": "No se encontraron modelos",
  "Turned on {value}": "Activado {value}",
  "On your other machines": "En tus otros equipos",
  "· ready on {value}": "· listo en {value}",
  "Turn on here": "Activar aquí",
  "Add or manage providers": "Añadir o gestionar proveedores",
  "1 provider": "1 proveedor",
  "Hide older": "Ocultar anteriores",
  "Connection: {connection}": "Conexión: {connection}",
  "Reset, not read since": "Restablecido, sin leer desde",
  "Shared by every model": "Compartido por todos los modelos",
  "Limits for one model family": "Límites para una familia de modelos",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} Tu elección, {pickLabel}, empieza con tu próximo mensaje.",
  "This turn stays on {runningLabel}.": "Este turno sigue en {runningLabel}.",
  "Picks apply from your next message.": "Las elecciones se aplican desde tu próximo mensaje.",
  "New messages": "Mensajes nuevos",
  "No SSH route to {environmentLabel}": "No hay ruta SSH a {environmentLabel}",
  "No installed editors found": "No se encontraron editores instalados",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "Se abre por SSH. Necesita tu clave en {environmentLabel}",
  "Open in {label}": "Abrir en {label}",
  "Open in…": "Abrir en…",
  "Open in editor": "Abrir en el editor",
  "Open file in preferred editor": "Abrir archivo en el editor preferido",
  "Choose editor": "Elegir editor",
  "Toggle thread details panel": "Mostrar u ocultar el panel de detalles del hilo",
  "Toggle thread details{value}": "Mostrar u ocultar detalles del hilo{value}",
  "Toggle terminal drawer": "Mostrar u ocultar el panel del terminal",
  "Terminal drawer is unavailable": "El panel del terminal no está disponible",
  "Toggle right panel": "Mostrar u ocultar el panel derecho",
  "Plan actions": "Acciones del plan",
  "Copied!": "¡Copiado!",
  "Copy to clipboard": "Copiar al portapapeles",
  "Download as markdown": "Descargar como markdown",
  "Save to workspace": "Guardar en el espacio de trabajo",
  "Collapse plan": "Contraer plan",
  "Expand plan": "Expandir plan",
  "Save plan to workspace": "Guardar plan en el espacio de trabajo",
  "Enter a path relative to {code}.": "Introduce una ruta relativa a {code}.",
  "the workspace": "el espacio de trabajo",
  "Workspace path": "Ruta en el espacio de trabajo",
  "Runs on its own": "Se ejecuta por su cuenta",
  "Open parent thread": "Abrir hilo principal",
  "Queued by you": "En cola por ti",
  "Queued by": "En cola por",
  "Dismiss queue error": "Descartar error de la cola",
  Discard: "Descartar",
  "Collapse queued messages": "Contraer mensajes en cola",
  "Expand queued messages": "Expandir mensajes en cola",
  "Reorder queued message (drag, or press the arrow keys)":
    "Reordenar mensaje en cola (arrastra o usa las flechas)",
  "Editing queued message:": "Editando mensaje en cola:",
  "Saving queued message": "Guardando mensaje en cola",
  "Delivered by the server": "Entregado por el servidor",
  "on {pickedModel}": "con {pickedModel}",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "Una entrega automática no se puede editar, dirigir, quitar ni mover.",
  "Delivers after this turn": "Se entrega después de este turno",
  "Steering…": "Dirigiendo…",
  "Remove queued message": "Quitar mensaje en cola",
  "Remove from queue": "Quitar de la cola",
  "Cancel editing queued message": "Cancelar edición del mensaje en cola",
  "Edit queued message": "Editar mensaje en cola",
  "Steer now": "Dirigir ahora",
  "Run now": "Ejecutar ahora",
  "Report · {value} words": "Informe · {value} palabras",
  "Save to increment": "Guardar en el incremento",
  "Save to reports": "Guardar en informes",
  Increment: "Incremento",
  Outline: "Índice",
  "Find in report": "Buscar en el informe",
  "Previous match": "Coincidencia anterior",
  "Next match": "Coincidencia siguiente",
  "Close find": "Cerrar búsqueda",
  "Copy report": "Copiar informe",
  "More actions": "Más acciones",
  "Show in chat": "Mostrar en el chat",
  "Copy saved path": "Copiar ruta guardada",
  "Save securely": "Guardar de forma segura",
  Decline: "Rechazar",
  "View accessibility data": "Ver datos de accesibilidad",
  "No accessibility data": "Sin datos de accesibilidad",
  "Accessibility data": "Datos de accesibilidad",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "Se incluyeron elementos de accesibilidad estructurados, pero no tienen nombres ni valores legibles.",
  "The app or capture backend did not provide verified accessibility data.":
    "La app o el sistema de captura no proporcionó datos de accesibilidad verificados.",
  "Captured window": "Ventana capturada",
  Yes: "Sí",
  empty: "vacío",
  none: "ninguno",
  "{value} more rows in the raw view": "{value} filas más en la vista sin formato",
  "{value} more entries in the raw view": "{value} entradas más en la vista sin formato",
  "Captured terminal output": "Salida del terminal capturada",
  "{value}. {name} can be opened once it is back.": "{value}. {name} podrá abrirse cuando vuelva.",
  "The machine is offline": "El equipo está sin conexión",
  "{value} of {count}": "{value} de {count}",
  "Previous artifact": "Artefacto anterior",
  "Next artifact": "Artefacto siguiente",
  "Open this file from a thread to preview it.":
    "Abre este archivo desde un hilo para ver la vista previa.",
  "Open in panel": "Abrir en el panel",
  "Open in browser": "Abrir en el navegador",
  "{name} could not be loaded from the host.": "No se pudo cargar {name} desde el host.",
  Attachments: "Adjuntos",
  "Artifacts in this thread": "Artefactos de este hilo",
  "Artifacts {span}": "Artefactos {span}",
  "Manage routines": "Gestionar rutinas",
  "Could not load routines: {error}": "No se pudieron cargar las rutinas: {error}",
  " · paused": " · en pausa",
  Blocked: "Bloqueado",
  "Blocked:": "Bloqueado:",
  "Thread details": "Detalles del hilo",
  "Chat folder": "Carpeta del chat",
  "Version Control": "Control de versiones",
  "Merge conflicts with {baseBranch}": "Conflictos de fusión con {baseBranch}",
  file: "archivo",
  files: "archivos",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "Vigilando: el agente se activa cuando terminan las comprobaciones, alguien comenta o la rama entra en conflicto. Haz clic para detener.",
  "Merge pull request?": "¿Fusionar la pull request?",
  "This merges #{number} using {selectedMergeMethod}.":
    "Se fusionará #{number} con {selectedMergeMethod}.",
  Merge: "Fusionar",
  "ChatGPT usage limit reached": "Se alcanzó el límite de uso de ChatGPT",
  "Review your usage settings in ChatGPT to continue.":
    "Revisa tus ajustes de uso en ChatGPT para continuar.",
  "Dismiss error": "Descartar error",
  "Turn timing": "Tiempo de los turnos",
  "Current turn elapsed": "Tiempo del turno actual",
  "Last turn elapsed": "Tiempo del último turno",
  "Not started": "Sin empezar",
  "Recorded turn elapsed": "Tiempo registrado del turno",
  "Turns with timing": "Turnos con tiempo",
  "{timedCount} of {recordedCount} recorded": "{timedCount} de {recordedCount} registrados",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "El tiempo de principio a fin incluye esperas de herramientas, proveedor y respuestas. No es trabajo activo medido. Se excluyen las pausas entre turnos y la vigilancia en segundo plano fuera de un turno; los tramos superpuestos cuentan una vez.",
  "Only the available history is included. This is not a lifetime total.":
    "Solo se incluye el historial disponible. No es un total histórico.",
  "Subagent of": "Subagente de",
  "Show fewer pull requests": "Mostrar menos pull requests",
  Fewer: "Menos",
  unverified: "sin verificar",
  "this thread": "este hilo",
  "Agent checklist progress": "Progreso de la lista del agente",
  "Plan progress": "Progreso del plan",
  "Now:": "Ahora:",
  "No increment": "Sin incremento",
  "Next: {next}": "Siguiente: {next}",
  "{verified} of {total} acceptance criteria verified":
    "{verified} de {total} criterios de aceptación verificados",
  "· verify {span}": "· verificar {span}",
  passed: "superado",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "La lista de comprobación propia del agente, de su proveedor. No es un incremento de SpecWeave.",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "Este hilo cambió código sin un incremento de SpecWeave. Los incrementos se recomiendan, no son obligatorios: vincula aquel en el que trabaja o márcalo como que no necesita uno.",
  Steps: "Pasos",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "Aún no hay incremento de SpecWeave ni lista del agente. Vincula el incremento en el que trabaja este hilo, o los pasos aparecerán cuando el agente escriba su lista.",
  "The increment's tasks or ledger could not be read.":
    "No se pudieron leer las tareas o el registro del incremento.",
  "No steps yet.": "Aún no hay pasos.",
  "Acceptance criteria{span}": "Criterios de aceptación{span}",
  "Open spec": "Abrir spec",
  "Open spec in editor": "Abrir spec en el editor",
  editor: "editor",
  "Open increment": "Abrir incremento",
  "Change increment": "Cambiar incremento",
  Unlink: "Desvincular",
  "No increment needed": "No necesita incremento",
  "{length} accepted skip{value2}": "{length} omisión aceptada{value2}",
  "{length} accepted skips{value2}": "{length} omisiones aceptadas{value2}",
  "; other requirements remain open": "; quedan otros requisitos abiertos",
  "Accepted by {acceptedBy} · {time}": "Aceptado por {acceptedBy} · {time}",
  "Authorization: {authorization}": "Autorización: {authorization}",
  "Recorded by {by} · {at}": "Registrado por {by} · {at}",
  "Acceptance criteria": "Criterios de aceptación",
  "No story": "Sin historia",
  "Related threads": "Hilos relacionados",
  "Show {value} more": "Mostrar {value} más",
  Lineage: "Linaje",
  "More thread actions": "Más acciones del hilo",
  "Disconnect agent session": "Desconectar la sesión del agente",
  "Merge back to source conversation": "Fusionar de vuelta en la conversación de origen",
  "Complete a run in this fork before merging it back":
    "Completa una ejecución en esta bifurcación antes de fusionarla de vuelta",
  "Merge this conversation back into its source":
    "Fusionar esta conversación de vuelta en su origen",
  "Stop {childNoun}": "Detener {childNoun}",
  "Agent replies in this project": "Respuestas de agentes en este proyecto",
  "This connection cannot change project settings.":
    "Esta conexión no puede cambiar los ajustes del proyecto.",
  "Conversation shows": "La conversación muestra",
  "Applies to": "Se aplica a",
  "This thread": "Este hilo",
  "Every thread": "Todos los hilos",
  "Other threads show {value}.": "Los demás hilos muestran {value}.",
  "Next level": "Siguiente nivel",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    'Tu prompt contiene "ultrathink" en el texto. Quítalo para cambiar esta opción.',
  "Not set: follows the Claude workflow mode": "Sin definir: sigue el modo de trabajo de Claude",
  "Ultrafast mode on": "Modo Ultrafast activado",
  "Fast mode on": "Modo rápido activado",
  "Turning into project...": "Convirtiendo en proyecto...",
  "Now a project": "Ahora es un proyecto",
  "Turn into project": "Convertir en proyecto",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "Este chat continuó. Puede que la cuota incluida del proveedor original siga agotada.",
  "Usage limit resolved — chat continued.": "Límite de uso resuelto: el chat continuó.",
  "Execution environment: {environmentId}": "Entorno de ejecución: {environmentId}",
  "Open routing thread": "Abrir hilo de enrutamiento",
  "Open sending thread": "Abrir hilo de envío",
  "via another thread": "a través de otro hilo",
  "from coordinator": "del coordinador",
  "from another agent": "de otro agente",
  "Sent by routine": "Enviado por una rutina",
  "Message received from coordinator · View coordinator":
    "Mensaje recibido del coordinador · Ver coordinador",
  "Sent by another agent": "Enviado por otro agente",
  "Copy details": "Copiar detalles",
  "Tool output image": "Imagen de salida de la herramienta",
  Output: "Salida",
  "Loading output…": "Cargando salida…",
  "Couldn't load output: {error}": "No se pudo cargar la salida: {error}",
  "No output.": "Sin salida.",
  Input: "Entrada",
  "exit {exitCode}": "salida {exitCode}",
  "Copying…": "Copiando…",
  "Couldn't copy": "No se pudo copiar",
  "Copy full": "Copiar todo",
  patch: "parche",
  "Too large to show here": "Demasiado grande para mostrarlo aquí",
  Patch: "Parche",
  "Couldn't load: {error}": "No se pudo cargar: {error}",
  "The provider's old and new text could not be compared.":
    "No se pudieron comparar el texto antiguo y el nuevo del proveedor.",
  "No inline patch for this edit.": "No hay parche en línea para esta edición.",
  "Show all {length} files": "Mostrar los {length} archivos",
  "Loading patch…": "Cargando parche…",
  "Couldn't load the patch: {error}": "No se pudo cargar el parche: {error}",
  "Search result": "Resultado de búsqueda",
  "{value} · {length} files": "{value} · {length} archivos",
  "Roll back": "Revertir",
  "Open fork": "Abrir bifurcación",
  "Transfer {value} · {status}": "Transferencia {value} · {status}",
  "Interrupt requested": "Interrupción solicitada",
  "Run interrupted": "Ejecución interrumpida",
  "Switched model": "Modelo cambiado",
  "{model} limit": "Límite de {model}",
  "{model} limit until {date}": "Límite de {model} hasta el {date}",
  "Forked from conversation": "Bifurcado de la conversación",
  "Conversation fork": "Bifurcación de la conversación",
  "Open source conversation": "Abrir conversación de origen",
  "Created thread": "Hilo creado",
  "Created thread{value}": "Hilo creado{value}",
  "Open with default app": "Abrir con la app predeterminada",
  "Copy name": "Copiar nombre",
  "Image controls": "Controles de imagen",
  "Zoom out": "Alejar",
  "Zoom in": "Acercar",
  "Fit to view": "Ajustar a la vista",
  Reveal: "Mostrar",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "No se encontró {name}. El enlace lo nombra sin decir dónde está, y no está en ninguno de estos lugares:",
  "Ask the worker for its full path, or look in its worktree.":
    "Pide al worker su ruta completa o búscalo en su worktree.",
  "This is a folder. Open it in the panel to browse it.":
    "Es una carpeta. Ábrela en el panel para explorarla.",
  "This is a folder, so there is nothing to read here.":
    "Es una carpeta, así que aquí no hay nada que leer.",
  "Use the project folder": "Usar la carpeta del proyecto",
  "Use worktree": "Usar worktree",
  "Current checkout": "Checkout actual",
  Branch: "Rama",
  Base: "Base",
  Path: "Ruta",
  "Worktree setup": "Configuración del worktree",
  Details: "Detalles",
  "Open terminal": "Abrir terminal",
  "Work locally": "Trabajar en local",
  "{value}% zoom": "Zoom {value}%",
  "Load earlier": "Cargar anteriores",
  Raw: "Sin formato",
  Wrap: "Ajustar",
  Collapse: "Contraer",
  Expand: "Expandir",
  "Couldn't copy. Select the text and copy it manually.":
    "No se pudo copiar. Selecciona el texto y cópialo a mano.",
  "No projects yet. Create one or open a folder.":
    "Aún no hay proyectos. Crea uno o abre una carpeta.",
  "Run this command on {where}?": "¿Ejecutar este comando en {where}?",
  "Run this command?": "¿Ejecutar este comando?",
  On: "Activado",
  "Saving...": "Guardando...",
  "Sending...": "Enviando...",
  "Restoring...": "Restaurando...",
  "Continuing...": "Continuando...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " Pulsa {shortcut} con un prompt en el editor para guardarlo.",
  "{host} in {cwd}": "{host} en {cwd}",
  "Toggle main sidebar": "Mostrar u ocultar la barra lateral principal",
  "Toggle main sidebar ({shortcut})": "Mostrar u ocultar la barra lateral principal ({shortcut})",
  "Projects and chats": "Proyectos y chats",
  "Agents on this machine cannot see or control its desktop.":
    "Los agentes de esta máquina no pueden ver ni controlar su escritorio.",
  "Project configuration includes user declarations and project overrides.":
    "La configuración del proyecto incluye declaraciones del usuario y anulaciones del proyecto.",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "Configuraciones de usuario, plugins y entradas de Claude Code solo para carpetas en esta máquina.",
  "Only the registered project root is inspected. ":
    "Solo se inspecciona la raíz registrada del proyecto. ",
  "Select a project to inspect its project files and overrides. ":
    "Selecciona un proyecto para inspeccionar sus archivos y anulaciones. ",
  "{label}: version {version}. Show details": "{label}: versión {version}. Mostrar detalles",
  "{label}: not installed. Show details": "{label}: no instalado. Mostrar detalles",
  "{label}: version unknown. Show details": "{label}: versión desconocida. Mostrar detalles",
  "Version unknown": "Versión desconocida",
  "Versions unavailable": "Versiones no disponibles",
  Versions: "Versiones",
  "Device tools": "Herramientas de dispositivos",
  Required: "Requerida",
  Installed: "Instaladas",
  "Versions have not been checked.": "Las versiones aún no se han comprobado.",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "Gestionado por {owner}. Las herramientas se actualizan automáticamente en este host cuando hace falta.",
  "Tools update automatically on this host when needed.":
    "Las herramientas se actualizan automáticamente en este host cuando hace falta.",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "Reglas adicionales para este proyecto. Las instrucciones globales siempre se incluyen antes de estos añadidos.",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "Tus propias reglas, enviadas con cada solicitud del coordinador y de los workers, en cada proveedor, en cada proyecto de cada entorno seleccionado. Vacío por defecto.",
  "Effective instructions for {label}": "Instrucciones efectivas para {label}",
  "Ask Google for {service}": "Pedir a Google: {service}",
  "Edit shortcut for {command}: {shortcut}": "Editar atajo de {command}: {shortcut}",
  "Edit when clause for {command}": "Editar condición de {command}",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "Máquinas emparejadas a las que puede pasar un hilo limitado, la mejor primero. El hilo continúa allí desde su último checkpoint. Una máquina cuenta solo si su cuenta es distinta de la que se agotó, su uso está por debajo del umbral de cambio, está en línea, con sesión iniciada en el proveedor y su permiso de trabajo cubre este proyecto.",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "Qué lista prueba primero un hilo limitado: otras máquinas o el orden de respaldo de esta máquina. Cuando nada cumple, el hilo espera y el aviso de límite indica el motivo de cada máquina.",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "Contar como disponible una máquina cuyo proveedor no informa uso. Desactivado por defecto: una máquina que podría estar en la misma cuenta o cerca de su límite se omite.",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}. Elige otro proyecto para guardar o desactiva el canal. ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "Un asistente personal funciona mejor para recados cotidianos; un proyecto de código sirve para revisar builds desde el teléfono.",
  "A code project works for checking on builds from your phone.":
    "Un proyecto de código sirve para revisar builds desde el teléfono.",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "Tus modelos para tareas habituales y bien definidas en este proyecto, el mejor primero. Una tarea nueva empieza en el primero disponible. Sin orden de respaldo, un hilo que se queda sin cuota sigue por esta lista, cada modelo en cualquier proveedor que lo ofrezca, y luego por el trabajo más difícil.",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "Tus modelos para tareas habituales y bien definidas, el mejor primero. Una tarea nueva empieza en el primero disponible. Sin orden de respaldo, un hilo que se queda sin cuota sigue por esta lista, cada modelo en cualquier proveedor que lo ofrezca, y luego por el trabajo más difícil. Los proyectos pueden anularlo.",
  "Add model to everyday work": "Añadir modelo al trabajo cotidiano",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "Tus mejores modelos para arquitectura, diseño, depuración profunda y trabajo abierto en este proyecto, el mejor primero. Las tareas difíciles y el coordinador empiezan en el primero disponible. Sin orden de respaldo, un hilo que se queda sin cuota sigue por esta lista y luego por el trabajo cotidiano.",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "Tus mejores modelos para arquitectura, diseño, depuración profunda y trabajo abierto, el mejor primero. Las tareas difíciles y el coordinador empiezan en el primero disponible. Sin orden de respaldo, un hilo que se queda sin cuota sigue por esta lista y luego por el trabajo cotidiano. Los proyectos pueden anularlo.",
  "Add model to hardest work": "Añadir modelo al trabajo más difícil",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Reglas aprendidas de tus comentarios en este proyecto o registradas por el coordinador. Las reglas de preferir que coinciden se prueban primero; las de evitar se omiten.",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Reglas aprendidas de tus comentarios o registradas por el coordinador. Las reglas de preferir que coinciden se prueban primero; las de evitar se omiten.",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "Alertas de máquinas conectadas en este dispositivo mientras una ventana de SpecWithCode está abierta o minimizada. No hace falta la app móvil.",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "Alertas de máquinas conectadas en este dispositivo mientras esta página del navegador está abierta. Al cerrarla se detiene la entrega.",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "Esta ventana no puede crear códigos de emparejamiento. Cierra y vuelve a abrir SpecWithCode para que inicie sesión con acceso completo a este ordenador.",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "Entorno seleccionado: rastreo local activado; exportación de diagnóstico externa configurada.",
  "Selected environment: local tracing on; external diagnostic export off.":
    "Entorno seleccionado: rastreo local activado; exportación de diagnóstico externa desactivada.",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "Entorno seleccionado: rastreo local desactivado; exportación de diagnóstico externa configurada.",
  "Selected environment: local tracing off; external diagnostic export off.":
    "Entorno seleccionado: rastreo local desactivado; exportación de diagnóstico externa desactivada.",
  "Thread and worker model": "Modelo de hilos y workers",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "Hilos nuevos en este proyecto y cada worker que se inicia aquí sin un modelo indicado. Los carriles de modelo y Auto solo se aplican si esto no está definido; un worker que sale de él por un límite de uso queda marcado en su hilo.",
  "Default model for new threads. Projects can override it.":
    "Modelo predeterminado para hilos nuevos. Los proyectos pueden anularlo.",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "Permisos para todos los chats actuales y futuros de este proyecto. Los turnos activos del proveedor terminan antes de reiniciar. Las aprobaciones de apps siguen separadas.",
  "Default permissions for new threads. Projects can override them.":
    "Permisos predeterminados para hilos nuevos. Los proyectos pueden anularlos.",
  "How new worktrees in this project populate git submodules.":
    "Cómo rellenan los submódulos de git los worktrees nuevos de este proyecto.",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "Cómo rellenan los submódulos de git los worktrees nuevos. Los proyectos y su specweave-studio.json pueden anularlo.",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "Obtiene las referencias upstream de este proyecto cuando SpecWithCode se inicia. Usa Pull para actualizar la copia de trabajo.",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "Obtiene las referencias upstream cuando SpecWithCode se inicia. Usa Pull para actualizar las copias de trabajo. Los proyectos pueden anularlo.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "Cuando un hilo en su propio worktree termina sin nada en cola, su rama apunta a la rama predeterminada de este repositorio. La fusión espera las comprobaciones obligatorias y la protección de rama; nunca se hace force-push.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "Cuando un hilo en su propio worktree termina sin nada en cola, su rama apunta a la rama predeterminada del repositorio. La fusión espera las comprobaciones obligatorias y la protección de rama; nunca se hace force-push. Los proyectos nuevos empiezan con Abrir PR y fusión automática.",
  "Pull requests in this project start with this method.":
    "Las pull requests de este proyecto empiezan con este método.",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "Las pull requests empiezan con este método. Último seleccionado reutiliza lo que elegiste más recientemente en este dispositivo.",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "Permitir que los agentes de este proyecto usen el navegador compartido. Se aplica cuando la sesión del agente vuelve a iniciarse.",
  "Allow agents to use the shared browser. Projects can override it.":
    "Permitir que los agentes usen el navegador compartido. Los proyectos pueden anularlo.",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "Permite que los agentes de esta máquina, en cada proyecto y con cada proveedor, vean y controlen su escritorio a través de la app SpecWithCode, para Ajustes del Sistema y otras apps nativas. Por ahora solo en macOS; Windows y Linux aún no son compatibles. macOS necesita Grabación de pantalla y Accesibilidad para SpecWithCode; permítelos abajo. Se aplica cuando una sesión de agente vuelve a iniciarse.",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "El perfil de navegador de SpecWithCode en el que los agentes de este proyecto abren páginas, con sus inicios de sesión guardados. Las pestañas aisladas no conservan inicios de sesión.",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "El perfil de navegador de SpecWithCode en el que los agentes abren páginas, con sus inicios de sesión guardados. Los proyectos pueden elegir el suyo.",
  "Change accent color for {name}": "Cambiar color de acento de {name}",
  "Add accent color for {name}": "Añadir color de acento a {name}",
  "{summary} · {count} project override": "{summary} · {count} anulación en proyectos",
  "{summary} · {count} project overrides": "{summary} · {count} anulaciones en proyectos",
  "{summary}. Show where this value comes from": "{summary}. Mostrar de dónde viene este valor",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "Elige cuánto trabajo de los agentes muestran los hilos y los coordinadores de proyecto; los agentes escriben lo mismo en cualquier caso. {detail}.",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "Pon en cola los mensajes de seguimiento mientras el agente trabaja o dirige la ejecución actual. Pulsa {modifier} + Enter para prompts de una línea o {modifier} + Shift + Enter para prompts de varias líneas para hacer lo contrario en un mensaje.",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "Pon en cola los mensajes de seguimiento mientras el agente trabaja o dirige la ejecución actual. Pulsa {shortcut} + Enter para hacer lo contrario en un mensaje.",
  'Leave empty to use "~/" when the Add Project browser opens.':
    "Déjalo vacío para usar «~/» cuando se abra el explorador de Añadir proyecto.",
  "Inspect processes, resource use, and logs on this environment.":
    "Inspecciona procesos, uso de recursos y registros en este entorno.",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "Inspecciona procesos, uso de recursos y registros de un entorno a la vez.",
  "Support for {label} is coming soon.": "La compatibilidad con {label} llegará pronto.",
  "Not available on this server: {hint}": "No disponible en este servidor: {hint}",
  as: "como",
  "Available. {hint}": "Disponible. {hint}",
  "Every {label} host is turned off.": "Todos los hosts de {label} están desactivados.",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} no está autenticado en este servidor. Inicia sesión o configura credenciales con la herramienta {tool} en el host del servidor para activar las funciones de solicitudes de cambio.",
  "Could not verify {label}. {detail}": "No se pudo verificar {label}. {detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "Allí, abre Ajustes > Máquinas > SpecWithCode Connect o ejecuta este comando. Sirve cualquier cuenta de Connect. Esta máquina no necesita tener sesión iniciada.",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "Allí, elige Únete a uno de tus equipos en Ajustes > Equipos e introduce el ID de esta máquina:",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "Elige el modelo para los workers delegados de este proyecto según lo que necesita la tarea: el trabajo rutinario como traducciones, transcripciones o un primer borrador de animación puede ir en un modelo más barato, mientras que el código final, la revisión y el diseño se quedan en uno potente. Un modelo indicado para un hilo siempre gana. Lo deciden reglas, sin llamar a un modelo.",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "Elige el modelo para los workers delegados según lo que necesita la tarea: el trabajo rutinario como traducciones, transcripciones o un primer borrador de animación puede ir en un modelo más barato, mientras que el código final, la revisión y el diseño se quedan en uno potente. Un modelo indicado para un hilo siempre gana. Lo deciden reglas, sin llamar a un modelo. Los proyectos pueden anularlo.",
  "the environment": "el entorno",
  "Mixed across selected environments": "Distinto en los entornos seleccionados",
  "Overridden for this project": "Anulado para este proyecto",
  "Inherited from the repository's specweave-studio.json":
    "Heredado del specweave-studio.json del repositorio",
  "Inherited from {source}": "Heredado de: {source}",
  "Set on the environment": "Definido en el entorno",
  "Built-in default": "Valor predeterminado integrado",
  "Hosts & capacity": "Hosts y capacidad",
  "Manage connections": "Gestionar conexiones",
  "Independent capacity unknown": "Capacidad independiente desconocida",
  "{count} verified quota pool": "{count} grupo de cuota verificado",
  "{count} verified quota pools": "{count} grupos de cuota verificados",
  "{eligible} eligible · {unknownPools} unverified":
    "{eligible} aptos · {unknownPools} sin verificar",
  "Hosts and prepared slots do not create additional subscriptions.":
    "Los hosts y los slots preparados no crean suscripciones adicionales.",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "Los perfiles aptos corresponden a un grupo de cuota verificado. Los hosts y los slots preparados no crean suscripciones adicionales.",
  "Connect a host.": "Conecta un host.",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "Añade una conexión de emparejamiento privada para ver sus sesiones nativas y la capacidad observada.",
  "Open Connections": "Abrir Conexiones",
  "This action could not be completed. Check the connection or its permissions.":
    "No se pudo completar esta acción. Revisa la conexión o sus permisos.",
  "Reconnect this host to observe current capacity.":
    "Vuelve a conectar este host para observar la capacidad actual.",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "La lectura de capacidad falló o fue denegada. No se supone capacidad disponible.",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "El servicio Switch local no está disponible. Inicia Switch en este equipo y luego elige «Actualizar observaciones».",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "El servicio Switch local agotó el tiempo de espera. Elige «Actualizar observaciones» para volver a intentarlo. Si sigue agotándose, reinicia Switch en este equipo.",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "No se pudo verificar la respuesta del servicio Switch local. Actualiza Switch en este equipo y luego elige «Actualizar observaciones».",
  "No providers signed in yet.": "Aún no has iniciado sesión en ningún proveedor.",
  "Set up providers": "Configurar proveedores",
  "Capacity is unavailable with this connection’s session read permission.":
    "La capacidad no está disponible con el permiso de lectura de sesiones de esta conexión.",
  "Client not supported": "Cliente no compatible",
  "Reading host-local observations…": "Leyendo observaciones locales del host…",
  "No native profiles were reported.": "No se informaron perfiles nativos.",
  "Show {value} more prepared profiles": "Mostrar {value} perfiles preparados más",
  "Show primary profiles": "Mostrar perfiles principales",
  "Capacity policy": "Política de capacidad",
  "No eligible native instance for this policy.":
    "No hay una instancia nativa apta para esta política.",
  "How selection works": "Cómo funciona la selección",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} Se aplica a sesiones nuevas. Las sesiones existentes conservan su cuenta y proveedor para mantener la afinidad de caché.",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "Usar la cuota apta que se restablece antes; con restablecimientos iguales se prefiere la que tiene menos restante.",
  "Use the eligible quota with the least left first.":
    "Usar primero la cuota apta con menos restante.",
  "Use the eligible quota with the most left first.":
    "Usar primero la cuota apta con más restante.",
  "A pinned account waits if it is unavailable.": "Una cuenta fijada espera si no está disponible.",
  "Selection is automatic.": "La selección es automática.",
  "Draft using capacity policy": "Borrador con la política de capacidad",
  "Return to Automatic": "Volver a Automático",
  "Refresh observations": "Actualizar observaciones",
  "Provider spend control blocks new work":
    "El control de gasto del proveedor bloquea el trabajo nuevo",
  "Not observed": "No observado",
  " · pool verified": " · grupo verificado",
  " · pool unverified": " · grupo sin verificar",
  "Spend limit reached": "Límite de gasto alcanzado",
  "Provider allows new work": "El proveedor permite trabajo nuevo",
  "Included usage unavailable": "Uso incluido no disponible",
  "Provider allowance unknown": "Asignación del proveedor desconocida",
  " · provider reported a limit": " · el proveedor informó un límite",
  "Banked resets unknown": "Restablecimientos acumulados desconocidos",
  "No supported quota observation": "No hay observación de cuota compatible",
  "Pool identity unknown": "Identidad del grupo desconocida",
  "Open native draft": "Abrir borrador nativo",
  Preferred: "Preferido",
  Prefer: "Preferir",
  Unknown: "Desconocido",
  "Resets {value}": "Se restablece {value}",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "Esta opción de capacidad ya no está disponible. Actualiza las observaciones o revisa la conexión del host y los permisos, y vuelve a elegir.",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "No se pudo abrir el borrador. Vuelve a conectar el host o revisa el proyecto e inténtalo de nuevo.",
  "Private workspace": "Espacio de trabajo privado",
  Connections: "Conexiones",
  "New session": "Nueva sesión",
  "The project’s native provider and permission settings apply.":
    "Se aplican los ajustes nativos de proveedor y permisos del proyecto.",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "No hay ningún proyecto conectado disponible con el permiso operativo de esta conexión. {link} o {link2}.",
  "Choose a registered project…": "Elige un proyecto registrado…",
  "Opening…": "Abriendo…",
  "A clear desk.": "Escritorio despejado.",
  "Add your first project.": "Añade tu primer proyecto.",
  "Untitled session": "Sesión sin título",
  "Project unavailable": "Proyecto no disponible",
  "What you can do": "Qué puedes hacer",
  "{done} of {total} done": "{done} de {total} hechos",
  "Dismiss What you can do": "Ocultar Qué puedes hacer",
  "Toggle Sidebar": "Mostrar u ocultar la barra lateral",
  "Resize Sidebar": "Redimensionar la barra lateral",
  "Drag to resize sidebar": "Arrastra para redimensionar la barra lateral",
  "Each paragraph or code block appears as soon as it is complete.":
    "Cada párrafo o bloque de código aparece en cuanto está completo.",
  "Text appears once the agent finishes its turn.":
    "El texto aparece cuando el agente termina su turno.",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "Sugerir un siguiente prompt tras cada respuesta: el propio de Claude o uno escrito por el modelo de generación de texto para otros proveedores. Pulsa Tab para usarlo.",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Sugerir un siguiente prompt solo cuando Claude envía uno con su respuesta. Pulsa Tab para usarlo.",
  "Never suggest a next prompt.": "No sugerir nunca un siguiente prompt.",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "Pausa los sondeos para clientes inactivos, hosts bloqueados o modo de bajo consumo.",
  "Allows scoped background probes while any subscribed client remains connected.":
    "Permite sondeos en segundo plano limitados mientras haya algún cliente suscrito conectado.",
  "Also pauses background probes when the host or client is on battery.":
    "También pausa los sondeos en segundo plano cuando el host o el cliente funcionan con batería.",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "Ocultar razonamiento, ejecuciones de herramientas y mensajes intermedios; una línea por turno, se abre al hacer clic",
  "Fold finished turns and tool groups":
    "Plegar los turnos terminados y los grupos de herramientas",
  "Open every turn, tool call and thought": "Abrir cada turno, llamada a herramienta y pensamiento",
  "In each project, matches recent change descriptions and change request titles.":
    "En cada proyecto, sigue las descripciones de cambios y los títulos de solicitudes de cambio recientes.",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Usar prefijos de Conventional Commits y mantener concisos los textos de las solicitudes de cambio.",
  "Use your instructions for change descriptions and change requests in every project.":
    "Usar tus instrucciones para descripciones de cambios y solicitudes de cambio en todos los proyectos.",
  "Network settings are managed where this server runs.":
    "Los ajustes de red se gestionan donde se ejecuta este servidor.",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "Vinculado a esta máquina. Los túneles HTTPS privados y SSH aún pueden dar acceso remoto.",
  "Remote connections are enabled. Pairing is required for access.":
    "Las conexiones remotas están activadas. Se requiere emparejamiento para acceder.",
  "Check the server launch settings for its listener address.":
    "Revisa los ajustes de inicio del servidor para conocer su dirección de escucha.",
  "Automatic capture isn't available here. Choose a window instead.":
    "La captura automática no está disponible aquí. Elige una ventana en su lugar.",
  "Capture a window and attach it to your current draft.":
    "Captura una ventana y adjúntala a tu borrador actual.",
  "This desktop only provides a screenshot.":
    "Este escritorio solo ofrece una captura de pantalla.",
  "Update the desktop app to use snapshots.": "Actualiza la app de escritorio para usar capturas.",
  "Unknown — this environment does not report its usage collection settings.":
    "Desconocido — este entorno no informa de sus ajustes de recopilación de uso.",
  "On — usage events are enabled for a configured destination.":
    "Activado — los eventos de uso están habilitados para un destino configurado.",
  "Unknown — collection configuration is incomplete.":
    "Desconocido — la configuración de recopilación está incompleta.",
  "Off — a destination is configured, but collection is disabled.":
    "Desactivado — hay un destino configurado, pero la recopilación está deshabilitada.",
  "Off — no analytics destination is configured.":
    "Desactivado — no hay ningún destino de analítica configurado.",
  "Account not reported": "Cuenta no informada",
  "Apps allowed on this machine": "Apps permitidas en esta máquina",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "Aún no hay apps permitidas en esta máquina. Cuando un agente pida usar una app, elige Siempre en esta máquina para que no vuelva a preguntar.",
  "Devices allowed on this machine": "Dispositivos permitidos en esta máquina",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "Aún no hay dispositivos permitidos en esta máquina. Cuando un agente pida usar un dispositivo, elige Siempre en esta máquina para que no vuelva a preguntar.",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "Permite que este entorno abra simuladores y emuladores, tanto si se ejecutan aquí como en un host de dispositivos remoto.",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "Permite que las nuevas sesiones de agente de este entorno inicien y controlen dispositivos locales y remotos, con las herramientas necesarias configuradas automáticamente.",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "Cada herramienta de IA tiene su propia lista de MCP, así que un servidor activado en Claude Code no está disponible en Codex hasta que se añada allí también.",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "Claude Code solo los carga cuando se ejecuta en esa carpeta. Otras carpetas, proyectos y proveedores no los reciben. Se guardan en tu ~/.claude.json.",
  "Codex user config.toml": "config.toml de usuario de Codex",
  "Project .codex/config.toml": ".codex/config.toml del proyecto",
  "Codex plugins": "Plugins de Codex",
  "Claude user .claude.json": ".claude.json de usuario de Claude",
  "This folder's entry in ~/.claude.json": "Entrada de esta carpeta en ~/.claude.json",
  "Folder-only entries in ~/.claude.json": "Entradas solo para carpetas en ~/.claude.json",
  "Project .mcp.json": ".mcp.json del proyecto",
  "Claude Code plugins": "Plugins de Claude Code",
  "Claude user settings.json": "settings.json de usuario de Claude",
  "Native configuration": "Configuración nativa",
  "This agent is unavailable on this machine.": "Este agente no está disponible en esta máquina.",
  "Connect an agent": "Conecta un agente",
  "Sign in to Claude, Codex or another provider.":
    "Inicia sesión en Claude, Codex u otro proveedor.",
  "Open Providers": "Abrir Proveedores",
  "Point SpecWithCode at a folder or repository.":
    "Apunta SpecWithCode a una carpeta o un repositorio.",
  "Start a session": "Empieza una sesión",
  "Describe a task and an agent works on it.": "Describe una tarea y un agente trabaja en ella.",
  "Set up a routine": "Configura una rutina",
  "Run a task on a schedule, without asking each time.":
    "Ejecuta una tarea según una programación, sin preguntar cada vez.",
  "Open Routines": "Abrir Rutinas",
  "Add another machine": "Añade otra máquina",
  "See it from here, then let agents work on it.":
    "Mírala desde aquí y luego deja que los agentes trabajen en ella.",
  "Open Machines": "Abrir Máquinas",
  "Agent device": "Dispositivo del agente",
  Gmail: "Gmail",
  Calendar: "Calendar",
  Drive: "Drive",
  "Gmail drafts": "Borradores de Gmail",
  "Keybinding for {command}": "Atajo de {command}",
  "Actions for {command}": "Acciones de {command}",
  "No models reported yet. Refresh provider status after completing setup.":
    "Aún no se han informado modelos. Actualiza el estado del proveedor después de completar la configuración.",
  "Pinned: {account} · ": "Fijada: {account} · ",
  "Recommended: {label} · next reset {time}":
    "Recomendado: {label} · próximo restablecimiento {time}",
  "Recommended: {label} · next reset unknown":
    "Recomendado: {label} · próximo restablecimiento desconocido",
  "{count} banked reset": "{count} restablecimiento acumulado",
  "{count} banked resets": "{count} restablecimientos acumulados",
  " · next expires {time}": " · próximo vencimiento {time}",
  "Manual observation · {time}": "Observación manual · {time}",
  "Native observation · {time}": "Observación nativa · {time}",
  " · stale": " · desactualizado",
  "Pool identity verified · {time}": "Identidad del grupo verificada · {time}",
  "{left}% left": "{left} % restante",
  "limit reached": "límite alcanzado",
  " · last observed": " · última observación",
  "Time unknown": "Hora desconocida",
  "Just now": "Justo ahora",
  "{count}m ago": "hace {count} min",
  "{count}h ago": "hace {count} h",
  "{count}d ago": "hace {count} d",
  "Native instance: {instance} · {model}": "Instancia nativa: {instance} · {model}",
  "No project, not available here": "Sin proyecto, no disponible aquí",
  "Archived project, not available here": "Proyecto archivado, no disponible aquí",
  "Automated project, not available here": "Proyecto automatizado, no disponible aquí",
  "Not a code project, not available here": "No es un proyecto de código, no disponible aquí",
  "Could not load the apps allowed on this machine.":
    "No se pudieron cargar las apps permitidas en esta máquina.",
  "Could not load the devices allowed on this machine.":
    "No se pudieron cargar los dispositivos permitidos en esta máquina.",
  "Project .claude/settings.json": ".claude/settings.json del proyecto",
  "Project .claude/settings.local.json": ".claude/settings.local.json del proyecto",
  "Signed in": "Sesión iniciada",
  "Not reported": "No informado",
  "Set up here": "Configurar aquí",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "Percy es el mismo en cada equipo donde lo activaste. Un chat se queda en el equipo donde se inició.",
  "This assistant lives on {name}.": "Este asistente vive en {name}.",
  "Open this machine's assistant": "Abrir el asistente de esta máquina",
  "Optional. Reach this computer from your phone and other machines.":
    "Opcional. Accede a este ordenador desde tu teléfono y otras máquinas.",
  "Sign-in did not load": "No se cargó el inicio de sesión",
  "Connect sign-in did not load, so check this computer's network.":
    "No se cargó el inicio de sesión de Connect; revisa la red de este ordenador.",
  "You can add a computer with a pairing link instead.":
    "En su lugar, puedes añadir un ordenador con un enlace de emparejamiento.",
  "Continue without an agent": "Continuar sin agente",
  "Checking which agents can run…": "Comprobando qué agentes pueden ejecutarse…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "Todavía no hay ningún agente listo, así que los chats no se iniciarán. Inicia sesión o instala uno arriba.",
  "Ready: {agents}.": "Listo: {agents}.",
  "Could not confirm {agents}; your first chat will tell.":
    "No se pudo confirmar {agents}; tu primer chat lo dirá.",
  "Nothing is ready on {machines}, so chats there will not start.":
    "No hay nada listo en {machines}, así que allí los chats no se iniciarán.",
  "{agent} on {machine}": "{agent} en {machine}",
  "Catching up": "Actualizando",
  "Chats that need you": "Chats que te necesitan",
  "Chats that need you or are working are listed above.":
    "Los chats que te necesitan o están en curso aparecen arriba.",
  "Chats you start or continue show here while they work.":
    "Los chats que inicies o continúes aparecen aquí mientras trabajan.",
  "Check connection": "Revisar conexión",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "Elige Nuevo chat arriba. Los planes, aprobaciones y puntos de control se quedan con el chat.",
  "Connect this machine or another one in Connections.":
    "Conecta este equipo u otro en Conexiones.",
  "Connection settings for {machine}": "Ajustes de conexión de {machine}",
  "Each connected machine reports its chats.": "Cada equipo conectado informa de sus chats.",
  Earlier: "Anteriores",
  "Filter chats": "Filtrar chats",
  "New chat in {project}": "Nuevo chat en {project}",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "Ninguna aprobación, pregunta o plan de los equipos conectados necesita una decisión.",
  "No chats match.": "Ningún chat coincide.",
  "No finished chats yet.": "Aún no hay chats terminados.",
  "No other open chats.": "No hay más chats abiertos.",
  "None working": "Ninguno en curso",
  "Nothing is running.": "No hay nada en ejecución.",
  "Nothing needs you": "Nada te necesita",
  "Project and machine": "Proyecto y equipo",
  "Projects and machines": "Proyectos y equipos",
  "Reading your chats…": "Leyendo tus chats…",
  Recent: "Recientes",
  Reconnecting: "Reconectando",
  "Register a folder on a connected machine to start chats in it.":
    "Registra una carpeta en un equipo conectado para iniciar chats en ella.",
  "Show all {count}": "Mostrar los {count}",
  "Show only chats that need you in {project}":
    "Mostrar solo los chats que te necesitan en {project}",
  "Showing chats in {name}": "Chats en {name}",
  "Showing chats on {name}": "Chats en {name}",
  "Some machines are still reporting, so these counts may be incomplete.":
    "Algunos equipos aún están informando, así que estos recuentos pueden estar incompletos.",
  "The next chat starts here.": "El próximo chat empieza aquí.",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "Este dispositivo no tiene conexión. Los chats guardados pueden estar desactualizados; vuelve a conectarte antes de empezar.",
  "Try a shorter name, or switch between Open and Done.":
    "Prueba un nombre más corto o cambia entre Abiertos y Terminados.",
  move: "mover",
  open: "abrir",
  "this machine": "este equipo",
  "{count} chat": "{count} chat",
  "{count} chats": "{count} chats",
  "{count} machine": "{count} equipo",
  "{count} machines": "{count} equipos",
  "{count} project": "{count} proyecto",
  "{count} projects": "{count} proyectos",
  "{count} working": "{count} en curso",
  "{em} need you": "{em} te necesitan",
  "{em} needs you": "{em} te necesita",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} no están al día, así que sus chats pueden faltar en estos recuentos.",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine}: {status}, así que sus chats pueden faltar en estos recuentos.",
  "{shown} of {total}": "{shown} de {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} en {projects} en {machines}",
  "Access requested": "Acceso solicitado",
  "Answer needed": "Falta una respuesta",
  "Approval requested": "Aprobación solicitada",
  "No recent activity": "Sin actividad reciente",
  "Plan ready to review": "Plan listo para revisar",
  "Queued messages held": "Mensajes en cola retenidos",
  "Queue held": "Cola retenida",
  "Reply needed": "Falta tu respuesta",
  "Sign-in needed": "Hay que iniciar sesión",
  "Usage limit reached": "Límite de uso alcanzado",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "Cada hilo nuevo recibe su propia rama y worktree, así los hilos en paralelo nunca comparten un checkout. Desactivado: los hilos trabajan en la carpeta del proyecto.",
  "Adding a machine to this one?": "¿Vas a añadir un equipo a este?",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Los agentes de {here} ya inician trabajo en {machines}. Una línea creada aquí permite que el equipo que elijas inicie trabajo en {here}. Para añadir un equipo nuevo a {here}, abre SpecWithCode en el equipo nuevo, elige allí «Únete a uno de tus equipos» y pega su línea aquí, en «Añadir un equipo».",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Los agentes de este equipo ya inician trabajo en {machines}. Una línea creada aquí permite que el equipo que elijas inicie trabajo en este. Para añadir un equipo nuevo a este, abre SpecWithCode en el equipo nuevo, elige allí «Únete a uno de tus equipos» y pega su línea aquí, en «Añadir un equipo».",
  "{count} more": "{count} más",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "La app se actualiza en reposo si está activado abajo, o la próxima vez que la cierres. El servicio se actualiza cuando ninguna sesión está trabajando. Con «Pausar el trabajo en curso para actualizar» activado, el trabajo en curso se pausa tras la espera de abajo y continúa después de la actualización. Desactivado significa que instalas desde aquí.",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "Se aplica cuando «Pausar el trabajo en curso para actualizar» está activado: cuánto espera una actualización automática del servicio de SpecWithCode al trabajo en curso. Después, los turnos en curso se pausan, el servicio se actualiza y continúan donde lo dejaron. Más tarde, en la barra lateral, espera una hora más.",
  "Pause running work for updates": "Pausar el trabajo en curso para actualizar",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "Tras la espera de «Pausar el trabajo en curso tras», los turnos en curso se pausan, se instala la actualización y continúan donde lo dejaron.",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "Tras 30 minutos de espera, los turnos en curso se pausan, se instala la actualización y continúan donde lo dejaron.",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "Tras la espera, los turnos en curso se pausan, se instala la actualización y continúan donde lo dejaron. En un Mac la espera es «Pausar el trabajo en curso tras»; en Linux son 30 minutos.",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "Una actualización espera a que {machine} no tenga trabajo en curso, tarde lo que tarde. Actualizar ahora sigue instalando al momento.",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "Una actualización espera hasta 30 minutos a que {machine} no tenga trabajo en curso. Si sigue ocupado, {machine} se queda en su versión hasta la próxima actualización. Actualizar ahora sigue instalando al momento.",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "Una actualización espera a que {machine} no tenga trabajo en curso. Un Mac espera lo que haga falta; una máquina Linux espera hasta 30 minutos y, si sigue ocupada, se queda en su versión hasta la próxima actualización. Actualizar ahora sigue instalando al momento.",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "No tiene efecto en {machine} mientras «Continuar hilos tras reiniciar» esté desactivado allí: los turnos pausados no continuarían, así que las actualizaciones esperan a que no haya actividad. Actívalo en Ajustes > General.",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} no está accesible, así que ahora no se puede cambiar este ajuste.",
  "This connection cannot change settings on {machine}.":
    "Esta conexión no puede cambiar ajustes en {machine}.",
  "Could not save update settings": "No se pudieron guardar los ajustes de actualización",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "No se pudo confirmar el cambio en {machine}. El interruptor muestra lo que indica {machine}.",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "{machine} usa una versión de SpecWithCode sin este ajuste. Actualiza primero {machine}.",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} solo puede ejecutar un proyecto del que tiene una copia. Abre primero un proyecto en este equipo y luego añádelo a {name} aquí.",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} solo puede ejecutar un proyecto del que tiene una copia. Añade uno y luego elige {name} en «Ejecutar en» dentro de un chat, o inclúyelo en «Machines for workers» en los ajustes del proyecto.",
  "Add {project} to {name}": "Añadir {project} a {name}",
  "Add a project to {name}": "Añadir un proyecto a {name}",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "Cuando abras {machineLabel} en {coordinatorLabel}, podrás añadir allí una copia del proyecto. En el menú de equipos del proyecto, elige «{addAction}». En un chat nuevo, selecciona {machineLabel} en «{runOn}».",
  "Signed in as {account}": "Sesión iniciada como {account}",
  "Loading sign-in…": "Cargando el inicio de sesión…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "¿Es tu primera vez? Aquí también se crea tu cuenta, una para todos tus equipos y tu teléfono.",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "En {hereLabel}, abre Ajustes > Equipos > «Únete a uno de tus equipos», elige {coordinatorLabel} y copia la línea. En {coordinatorLabel}, abre Ajustes > Equipos > «Añadir un equipo», pega la línea y elige «Permitir» en la tarjeta de {hereLabel}.",
  "Join one of your machines": "Únete a uno de tus equipos",
  "Your other machines are listed here once this {machine} is linked.":
    "Tus otros equipos aparecen aquí cuando este {machine} esté vinculado.",
  "{label} can start work on this {machine}": "{label} puede iniciar trabajo en este {machine}",
  "{count} of your machines can start work on this {machine}":
    "{count} de tus equipos pueden iniciar trabajo en este {machine}",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "Elígelo abajo y pulsa Permitir. Nada que copiar ni pegar.",
  "If this is your first machine, there is nothing to choose: continue.":
    "Si este es tu primer equipo, no hay nada que elegir: continúa.",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "Tu teléfono: consigue SpecWithCode en specwithcode.com/get e inicia sesión como {account}. Este {machine} aparece allí por sí solo.",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "Inicia sesión una vez. Este {machine} se vincula entonces a tu cuenta y muestra tus otros equipos por sí solo.",
  "Turn on SpecWithCode Connect": "Activar SpecWithCode Connect",
  "Set up other computers too": "Configurar también otros ordenadores",
  "Use without an account": "Usar sin cuenta",
  "Link this {machine}": "Vincular este {machine}",
  "Happens by itself after you sign in.": "Ocurre por sí solo después de iniciar sesión.",
  "Checking this {machine}…": "Comprobando este {machine}…",
  "Linking this {machine}…": "Vinculando este {machine}…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Obteniendo el asistente de Connect: comprobando lo instalado (paso 1 de 7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Obteniendo el asistente de Connect: esperando a que termine otra instalación (paso 2 de 7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Obteniendo el asistente de Connect: descargando (paso 3 de 7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Obteniendo el asistente de Connect: comprobando la descarga (paso 4 de 7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Obteniendo el asistente de Connect: instalando (paso 5 de 7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Obteniendo el asistente de Connect: probándolo (paso 6 de 7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Obteniendo el asistente de Connect: activándolo (paso 7 de 7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "Sigue vinculando. En un {machine} nuevo puede tardar un minuto. Puedes continuar: termina solo.",
  "This {machine} is linked": "Este {machine} está vinculado",
  "Your other machines and your phone can reach it.":
    "Tus otros equipos y tu teléfono pueden llegar a él.",
  "This {machine} could not be linked": "No se pudo vincular este {machine}",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "No se pudo leer SpecWithCode Connect en este {machine}. Comprueba su conexión a internet.",
  "SpecWithCode Connect is off on this {machine}":
    "SpecWithCode Connect está desactivado en este {machine}",
  "Turn it on and your other machines can reach this one.":
    "Actívalo y tus otros equipos podrán llegar a este.",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "Las reglas del equipo lo mantienen desactivado aquí, así que tus otros equipos no pueden llegar a este.",
  "This window is not allowed to turn it on.": "Esta ventana no tiene permiso para activarlo.",
  "Done:": "Hecho:",
  "Linking…": "Vinculando…",
  "Signed in here. This links the machine without leaving this window.":
    "Sesión iniciada aquí. Esto vincula el equipo sin salir de esta ventana.",
  "Connect admin": "Administración de Connect",
  Totals: "Totales",
  "Tunnel address": "Dirección del túnel",
  "No tunnel address": "Sin dirección de túnel",
  "Machine id": "ID del equipo",
  Linked: "Vinculado",
  "Last update": "Última actualización",
  Unlinked: "Desvinculado",
  "Connection last changed": "Último cambio de conexión",
  "App {version}": "App {version}",
  "Last seen {time}": "Última actividad: {time}",
  "Never seen": "Sin actividad",
  "Loading machines and phones…": "Cargando equipos y teléfonos…",
  "No machine has been linked to this account.": "No se ha vinculado ningún equipo a esta cuenta.",
  Phones: "Teléfonos",
  "No phone is signed in to this account.": "Ningún teléfono ha iniciado sesión en esta cuenta.",
  "Founder #{number}": "Fundador n.º {number}",
  "Machines: {count}": "Equipos: {count}",
  "Phones: {count}": "Teléfonos: {count}",
  "First seen {time}": "Primera actividad: {time}",
  "Loading totals…": "Cargando totales…",
  "Search accounts": "Buscar cuentas",
  "Email, name or account id": "Correo, nombre o ID de cuenta",
  "Loading accounts…": "Cargando cuentas…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "No se pudieron leer los nombres y correos de Clerk. Se muestran los ID de cuenta.",
  "More accounts match than are shown. Narrow the search.":
    "Hay más coincidencias de las que se muestran. Afina la búsqueda.",
  "No account matches that search.": "Ninguna cuenta coincide con esa búsqueda.",
  "No one has signed in to SpecWithCode Connect yet.":
    "Nadie ha iniciado sesión en SpecWithCode Connect todavía.",
  "Checking this account…": "Comprobando esta cuenta…",
  "Could not check whether this account is an owner.":
    "No se pudo comprobar si esta cuenta es propietaria.",
  "This page is only for the owners of SpecWithCode Connect.":
    "Esta página es solo para los propietarios de SpecWithCode Connect.",
  "No machine limit, set by an owner": "Sin límite de equipos, fijado por un propietario",
  "No machine limit": "Sin límite de equipos",
  "Machine limit: {count}, set by an owner":
    "Límite de equipos: {count}, fijado por un propietario",
  "Machine limit: {count}, founder": "Límite de equipos: {count}, fundador",
  "Machine limit: {count}, free plan": "Límite de equipos: {count}, plan gratuito",
  "Linked machines": "Equipos vinculados",
  "Tunnels ready / allocated": "Túneles listos / asignados",
  "Founder seats taken": "Plazas de fundador ocupadas",
  "Machine limit on the free plan": "Límite de equipos del plan gratuito",
  "Tunnel cap for all accounts": "Tope de túneles para todas las cuentas",
  "No cap": "Sin tope",
  "Linked without a Connect tunnel": "Vinculado sin túnel de Connect",
  "Tunnel is being set up": "El túnel se está configurando",
  "Offline: the machine gave its tunnel back": "Sin conexión: el equipo devolvió su túnel",
  "Online, connection degraded": "En línea, conexión degradada",
  "Offline: the tunnel is down": "Sin conexión: el túnel está caído",
  "Offline: the tunnel never connected": "Sin conexión: el túnel nunca se conectó",
  "Tunnel ready, live status not read": "Túnel listo, estado en vivo no leído",
  "This page needs a Connect session in this window.":
    "Esta página necesita una sesión de Connect en esta ventana.",
  "This account is not a Connect owner": "Esta cuenta no es propietaria de Connect",
  "SpecWithCode Connect does not list this account as an owner.":
    "SpecWithCode Connect no tiene esta cuenta como propietaria.",
  "No Connect account has that id": "Ninguna cuenta de Connect tiene ese ID",
  "It may have been deleted since the list was read.":
    "Puede que se haya eliminado después de leer la lista.",
  "SpecWithCode Connect could not read its data": "SpecWithCode Connect no pudo leer sus datos",
  "Nothing was changed. Try again in a moment.":
    "No se cambió nada. Inténtalo de nuevo en un momento.",
  "SpecWithCode Connect did not answer in time": "SpecWithCode Connect no respondió a tiempo",
  "Could not reach SpecWithCode Connect": "No se pudo conectar con SpecWithCode Connect",
  "Could not read this window's Connect session":
    "No se pudo leer la sesión de Connect de esta ventana",
  "Check this computer's connection, then try again.":
    "Comprueba la conexión de este ordenador y vuelve a intentarlo.",
  "SpecWithCode Connect sent an answer this page could not read":
    "SpecWithCode Connect envió una respuesta que esta página no pudo leer",
  "Get SpecWithCode on your phone": "Consigue SpecWithCode en tu teléfono",
  "It gets a private address that only your account can use.":
    "Recibe una dirección privada que solo puede usar tu cuenta.",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "Vincula {machine} a tu cuenta con el mismo clic. Sin VPN, puertos abiertos ni terminal.",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "Vinculado como {account}. Accesible desde cualquier lugar, solo con tu cuenta.",
  "Pair over your own network instead.": "Vincula por tu propia red en su lugar.",
  "Reachable from anywhere, by its account only.":
    "Accesible desde cualquier lugar, solo con su cuenta.",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "Escanea esto con la cámara del teléfono. Abre App Store en un iPhone y Google Play en Android. O busca «SpecWithCode» en la tienda.",
  "Sign in on the phone as {account}": "Inicia sesión en el teléfono como {account}",
  "Sign in on the phone with the same account": "Inicia sesión en el teléfono con la misma cuenta",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "Sesión iniciada como {account}. Recibe una dirección privada que solo puede usar tu cuenta.",
  "SpecWithCode Connect is not in this build": "SpecWithCode Connect no está en esta versión",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "Para añadir otro teléfono, escanea esto con su cámara. Abre App Store en un iPhone y Google Play en Android.",
  "Turn on SpecWithCode Connect for {machine}": "Activar SpecWithCode Connect para {machine}",
  "Your phone": "Tu teléfono",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone o Android. El código de la tienda aparece aquí cuando este equipo esté en SpecWithCode Connect.",
  "{machine} is on SpecWithCode Connect": "{machine} está en SpecWithCode Connect",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} aparece en el teléfono automáticamente, y el teléfono aparece aquí. Nada que escanear ni escribir.",
  "{machine} shows up there by itself.": "{machine} aparece allí automáticamente.",
  "Next step": "Siguiente paso",
  "Open SpecWithCode on {machine} to do this.": "Abre SpecWithCode en {machine} para hacerlo.",
  "Waiting for your phone…": "Esperando a tu teléfono…",
  "You are set": "Todo listo",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "Los agentes se ejecutan en este equipo. Si lo desactivas, se ejecutan solo en tus otros equipos.",
  "Run agents on this machine": "Ejecutar agentes en este equipo",
  "Run agents on this machine again?": "¿Volver a ejecutar agentes en este equipo?",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "SpecWithCode se reiniciará sin ejecutar un servidor en este equipo. Los agentes y terminales que se ejecuten aquí se detendrán, y otros dispositivos ya no podrán conectarse a este equipo. Tus proyectos, tu historial y tus otros equipos no se ven afectados.",
  "Stop running agents on this machine?": "¿Dejar de ejecutar agentes en este equipo?",
  "Turned off. Agents run only on your other machines.":
    "Desactivado. Los agentes se ejecutan solo en tus otros equipos.",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play": "Código que abre App Store o Google Play",
  "Main machine ID": "ID del equipo principal",
  "This machine’s ID: {code}": "ID de este equipo: {code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "Copia la dirección del equipo de abajo y ábrela en el navegador del teléfono. Si no carga, revisa Tailscale en ambos dispositivos antes de crear un código.",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "Para cuando no puedas usar SpecWithCode Connect. Tu teléfono debe llegar directamente a este equipo, en la misma red o por Tailscale. Prepara primero la conexión y luego crea un código de un solo uso.",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "Si el escaneo falla, revisa la dirección en el navegador del teléfono, la conexión VPN y la caducidad del código. Que la dirección funcione en este equipo no demuestra que tu teléfono pueda llegar a ella.",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "Instala Tailscale en tu teléfono. Inicia sesión en la misma red de Tailscale que este equipo y activa la VPN.",
  "Network access, for a phone on the same Wi-Fi or network.":
    "Acceso a la red, para un teléfono en la misma Wi-Fi o red.",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "Abre SpecWithCode en tu teléfono, elige Vincular un equipo y luego Escanear código QR.",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "Abre la dirección del equipo en el navegador del teléfono. Cuando cargue, abre SpecWithCode y elige Vincular un equipo y luego Escanear código QR.",
  "Pair over your own network": "Vincular por tu propia red",
  "Pairing code for the SpecWithCode phone app":
    "Código de vinculación para la app SpecWithCode del teléfono",
  "Scan with your phone": "Escanea con tu teléfono",
  "Show Network access and Tailscale HTTPS": "Mostrar Acceso a la red y Tailscale HTTPS",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS, para un teléfono en tu red de Tailscale, desde cualquier lugar.",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "Esta ventana no puede cambiar cómo se accede a este equipo. Abre SpecWithCode en este equipo y activa allí Acceso a la red o Tailscale HTTPS, o inicia sesión en SpecWithCode Connect, que no necesita ninguno.",
  "Turn on Network access": "Activar Acceso a la red",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "Tu teléfono necesita una dirección para este equipo. Primero activa una de estas:",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "Añade un equipo, gestiona sus rutas y permite o detén workers en {link}. Los equipos que pueden ejecutar trabajo aquí están en Quién puede ejecutar trabajo aquí. Para desconectar uno, usa su tarjeta allí: Quitar equipo impide que los agentes de aquí lo usen, y Quitar en Conexiones guardadas hace que esta app deje de verlo.",
  "Projects and accounts on this machine": "Proyectos y cuentas de este equipo",
  "Activity for phone notifications": "Actividad para las notificaciones del teléfono",
  "Machine icon": "Icono del equipo",
  "Saved connections": "Conexiones guardadas",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "Avanzado: ejecutar agentes en este equipo, acceso a la red, Tailscale, navegadores y apps con sesión iniciada, conexiones guardadas",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "Guarda las solicitudes de webhook hasta 24 horas mientras este equipo está sin conexión y luego las entrega. Si lo desactivas, SpecWithCode Connect solo reenvía las solicitudes y no guarda nada.",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "Opcional. Inicia sesión para acceder a tus equipos desde cualquier lugar y cambiar los ajustes de abajo.",
  "Send activity for phone notifications": "Enviar actividad para las notificaciones del teléfono",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "Envía la actividad de los agentes a las notificaciones y Live Activities de tu teléfono, incluso con SpecWithCode Connect desactivado para este equipo. Si lo desactivas, tu teléfono no muestra actividad de este equipo.",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "Inicia sesión en SpecWithCode Connect para cambiarlo. Las notificaciones llegan a los teléfonos con sesión iniciada en tu cuenta.",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "Actívalo para acceder a este equipo desde tu teléfono y tus otros equipos, desde cualquier lugar.",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "Tu teléfono y tus otros equipos acceden a este equipo desde cualquier lugar. Si lo desactivas, ya no podrán acceder de esta forma.",
  "Current machine": "Equipo actual",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "Para conectar uno, abre un enlace de vinculación del propietario de este servidor con {value}, o usa Añadir conexión con el enlace propio de ese equipo.",
  "Cannot use Connect? Pair over your own network":
    "¿No puedes usar Connect? Vincula por tu propia red",
  "Cannot use Connect? Pair over your own network.":
    "¿No puedes usar Connect? Vincula por tu propia red.",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "Escanea un código de un solo uso con la app SpecWithCode de tu teléfono. Se conecta a {url}.",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "Para vincular por tu propia red, abre estos ajustes en la app de escritorio de SpecWithCode en este equipo y activa Acceso a la red o Tailscale HTTPS.",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "Para vincular por tu propia red, tu teléfono necesita una dirección para este equipo. Primero activa Acceso a la red o Tailscale HTTPS.",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "Tu teléfono debe poder abrir esta dirección. Mantén este equipo activo y con conexión.",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "Tu teléfono necesita la app de Tailscale, con sesión iniciada en la misma red de Tailscale que este equipo.",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "Tu teléfono debe estar en la misma Wi-Fi que este equipo. Para acceder desde cualquier lugar, inicia sesión en SpecWithCode Connect.",
  "Add a connection": "Añadir una conexión",
  "Add connection": "Añadir conexión",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "Haz clic en «Añadir conexión» para vincular otro equipo, o conecta uno desde SpecWithCode Connect.",
  "Click “Add connection” to pair another machine.":
    "Haz clic en «Añadir conexión» para vincular otro equipo.",
  "Connect a machine to see its settings and access.":
    "Conecta un equipo para ver sus ajustes y su acceso.",
  "No machine connected": "Ningún equipo conectado",
  "No saved connections": "No hay conexiones guardadas",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "Sin cifrar: cualquiera en la misma red puede capturar el inicio de sesión. Si lo desactivas, solo este equipo puede abrir la app. Para acceso remoto, usa SpecWithCode Connect o Tailscale HTTPS.",
  "Pair another machine with this app.": "Vincula otro equipo con esta app.",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "Ejecuta solo el backend de WSL. Si lo desactivas, el backend de Windows vuelve a ejecutarse a su lado. SpecWithCode se reinicia cuando esto cambia.",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "Actívalo para acceder a este equipo en una dirección HTTPS de tu tailnet, mediante Tailscale Serve.",
  "Add your phone": "Añade tu teléfono",
  "Connect: checking…": "Connect: comprobando…",
  "Connect: could not check": "Connect: no se pudo comprobar",
  "Connect: linked as {account}": "Connect: vinculado como {account}",
  "Connect: linked to another account": "Connect: vinculado a otra cuenta",
  "Connect: not in this build": "Connect: no está en esta versión",
  "Connect: not signed in": "Connect: sin iniciar sesión",
  "Connect: off by your team's rules": "Connect: desactivado por las reglas de tu equipo",
  "Connect: off for this machine": "Connect: desactivado para este equipo",
  "Connect: on": "Connect: activado",
  "Helper for {machine}": "Ayudante de {machine}",
  "Helper for {machine} and {count} more": "Ayudante de {machine} y {count} más",
  "Not set up": "Sin configurar",
  "Other machines: none": "Otros equipos: ninguno",
  "Other machines: {count}": "Otros equipos: {count}",
  "Phone: 1 linked": "Teléfono: 1 vinculado",
  "Phone: checking…": "Teléfono: comprobando…",
  "Phone: none yet": "Teléfono: ninguno aún",
  "Phone: sign in to see": "Teléfono: inicia sesión para verlo",
  "Phones: {count} linked": "Teléfonos: {count} vinculados",
  "Turn on SpecWithCode Connect for this machine": "Activar SpecWithCode Connect para este equipo",
  "{version}, up to date": "{version}, al día",
  "{version}, update to {next} available": "{version}, actualización a {next} disponible",
  "{url}. Turn off and this address stops answering.":
    "{url}. Si lo desactivas, esta dirección deja de responder.",
  "Unlink {machine}": "Desvincular {machine}",
  "Remove {phone}": "Quitar {phone}",
  "Change the machine limit for {account}": "Cambiar el límite de equipos de {account}",
  "Change limit": "Cambiar límite",
  "Machine limit": "Límite de equipos",
  "Machine limit for {account}": "Límite de equipos de {account}",
  "It applies to the account's next link. Machines already linked stay linked.":
    "Se aplica a la próxima vinculación de la cuenta. Los equipos ya vinculados siguen vinculados.",
  "Now: {limit}": "Ahora: {limit}",
  "Plan default": "Valor del plan",
  "This many machines": "Este número de equipos",
  "Number of machines": "Número de equipos",
  "Enter a whole number from 0 to {max}.": "Introduce un número entero de 0 a {max}.",
  "Account id: {id}": "ID de la cuenta: {id}",
  "The change is recorded with your account id.":
    "El cambio queda registrado con el ID de tu cuenta.",
  "Unlink “{machine}” from {account}?": "¿Desvincular «{machine}» de {account}?",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "El equipo pierde su vínculo con Connect, sus credenciales y su túnel. La cuenta puede volver a vincularlo desde ese equipo.",
  "Unlink machine": "Desvincular equipo",
  "Unlinking…": "Desvinculando…",
  "Remove “{phone}” from {account}?": "¿Quitar «{phone}» de {account}?",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "El teléfono cierra sesión en SpecWithCode Connect y los equipos de la cuenta dejan de aceptar sus claves.",
  "That machine or phone is no longer on this account":
    "Ese equipo o teléfono ya no está en esta cuenta",
  "Refresh to see the account as it is now.": "Actualiza para ver la cuenta como está ahora.",
  "SpecWithCode Connect could not record the change":
    "SpecWithCode Connect no pudo registrar el cambio",
  "The change stopped part way": "El cambio se detuvo a medias",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "Queda registrado como fallido. Revisa la cuenta y envíalo de nuevo si hace falta.",
  "No clear answer from SpecWithCode Connect": "SpecWithCode Connect no dio una respuesta clara",
  "The change may or may not have been made. Close this and check the account.":
    "Puede que el cambio se haya hecho o no. Cierra esto y revisa la cuenta.",
  "Recent changes": "Cambios recientes",
  "Loading recent changes…": "Cargando cambios recientes…",
  "No owner has changed anything yet.": "Ningún propietario ha cambiado nada todavía.",
  "Unlinked machine {name}": "Equipo {name} desvinculado",
  "Removed phone {name}": "Teléfono {name} quitado",
  "Changed the machine limit": "Límite de equipos cambiado",
  "Set the machine limit to {count}": "Límite de equipos fijado en {count}",
  "Removed the machine limit": "Límite de equipos quitado",
  "Reset the machine limit to the plan default": "Límite de equipos restablecido al valor del plan",
  "Account {id}": "Cuenta {id}",
  "By {id}": "Por {id}",
  "Not finished": "Sin terminar",
  "Setup can be closed once the import finishes.":
    "La configuración se puede cerrar cuando termine la importación.",
  "Add a folder on this machine": "Añadir una carpeta de este equipo",
  "Start with SpecWeave, for plans and a board": "Empezar con SpecWeave, para planes y un tablero",
  "Type a path, browse or drop a folder": "Escribe una ruta, explora o suelta una carpeta",
  "Starting from nothing?": "¿Empiezas de cero?",
  "New empty project or clone a repository": "Nuevo proyecto vacío o clonar un repositorio",
  "Add {folder}": "Añadir {folder}",
  "That drop held no folder. Type or paste the path instead.":
    "Lo que soltaste no contenía ninguna carpeta. Escribe o pega la ruta.",
  "Used the folder that holds the dropped file.":
    "Se usó la carpeta que contiene el archivo soltado.",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "Este equipo guarda sus carpetas dentro de WSL. Escribe o pega la ruta.",
  "Shown on the device you are using. Your other computers show a badge.":
    "Se muestra en el dispositivo que estás usando. Tus otros ordenadores muestran una insignia.",
  "{count} more on {machine}, in use there": "{count} más en {machine}, en uso allí",
  "Agents found on {machine}": "Agentes encontrados en {machine}",
  "Looking for {agents}…": "Buscando {agents}…",
  "{found} of {count} agents found on {machine}.":
    "{found} de {count} agentes encontrados en {machine}.",
  "Find agents": "Buscar agentes",
  "Installed, not added.": "Instalado, no añadido.",
  "Signed in, not turned on.": "Con sesión iniciada, no activado.",
  "Installed, not signed in.": "Instalado, sin sesión iniciada.",
  "Installed, not turned on.": "Instalado, no activado.",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "Muse Code puede compartir tu código con Meta cuando su modo Contributor está activado. Revisa ese ajuste antes de activarlo.",
  "Add agent": "Añadir agente",
  "Not found: {agents}.": "No encontrados: {agents}.",
  "No answer from: {agents}.": "Sin respuesta de: {agents}.",
  "Where it looked": "Dónde se buscó",
  "{names} and {count} more": "{names} y {count} más",
  "Turn on {agent}": "Activar {agent}",
  "Add {agent}": "Añadir {agent}",
  "Sign-in failed. Try again.": "No se pudo iniciar sesión. Inténtalo de nuevo.",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "Ese no es el código completo. Cópialo otra vez de la página: tiene dos partes unidas por #.",
  "Could not copy. Select the text and copy it.":
    "No se pudo copiar. Selecciona el texto y cópialo.",
  "Signed in as {account}.": "Sesión iniciada como {account}.",
  "Signed in.": "Sesión iniciada.",
  "Plan: {plan}.": "Plan: {plan}.",
  "Its limits now show under Usage > Limits.": "Sus límites ya aparecen en Uso > Límites.",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "Ejecuta una vez el comando de abajo en una terminal de {machine}. Abre la página de Claude en el navegador.",
  "A sign-in for this account is in progress in another window.":
    "Hay un inicio de sesión de esta cuenta en curso en otra ventana.",
  "Starting Claude Code's sign-in…": "Iniciando el inicio de sesión de Claude Code…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "Inicia sesión en la página que se abrió. Si muestra un código, pégalo aquí.",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "La página de inicio de sesión de Claude se abre en tu navegador. No hace falta terminal.",
  "Finish in your browser": "Termina en tu navegador",
  "Could not open the page. Copy the link.": "No se pudo abrir la página. Copia el enlace.",
  "Open the page again": "Abrir la página otra vez",
  "Link copied": "Enlace copiado",
  "Copy the link": "Copiar el enlace",
  "Sign in with Claude": "Iniciar sesión con Claude",
  "Code from the page": "Código de la página",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "La app de escritorio de Claude tiene su propio inicio de sesión, y aquí no cuenta.",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "Un inicio de sesión dentro de WSL o con otro usuario de Windows tampoco cuenta.",
  "Show command": "Mostrar comando",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "Tras iniciar sesión en una terminal, la app vuelve a comprobar cuando regresas a esta ventana.",
  "Add another ChatGPT account": "Añadir otra cuenta de ChatGPT",
  "More for Codex": "Más para Codex",
  "Not installed: {agents}.": "No instalados: {agents}.",
  "Pi signs in from inside. Type /login once it has opened.":
    "Pi inicia sesión desde dentro. Escribe /login cuando se haya abierto.",
  "Sign in to {agent}": "Iniciar sesión en {agent}",
  "Sign in with ChatGPT": "Iniciar sesión con ChatGPT",
  "The existing Codex sign-in is used.": "Se usa la sesión de Codex que ya existe.",
  "Use another account": "Usar otra cuenta",
  "Uses its own sign-in": "Usa su propio inicio de sesión",
  "Uses the accounts set up in OpenCode": "Usa las cuentas configuradas en OpenCode",
  "Uses the accounts set up in Pi": "Usa las cuentas configuradas en Pi",
  "Uses your ChatGPT plan": "Usa tu plan de ChatGPT",
  "Uses your Claude plan": "Usa tu plan de Claude",
  "Uses your Cursor plan": "Usa tu plan de Cursor",
  "Uses your GitHub Copilot plan": "Usa tu plan de GitHub Copilot",
  "Uses your Google account": "Usa tu cuenta de Google",
  "Uses your Grok account": "Usa tu cuenta de Grok",
  "Uses your Meta account": "Usa tu cuenta de Meta",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "El inicio de sesión de {agent} se está ejecutando aquí. Su fila se actualiza al terminar.",
  "The sign-in ended before {agent} was signed in. Try again.":
    "El inicio de sesión terminó antes de que {agent} iniciara sesión. Inténtalo de nuevo.",
  Usage: "Uso",
  "Loading usage…": "Cargando uso…",
  "Signed up in total": "Registros en total",
  "Last 24 hours": "Últimas 24 horas",
  "New sign-ups": "Registros nuevos",
  "People active": "Personas activas",
  "New accounts on Connect": "Cuentas nuevas en Connect",
  "Accounts seen by Connect": "Cuentas vistas por Connect",
  "Machines linked": "Máquinas vinculadas",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "No se pudieron leer los registros de Clerk. Se muestran los números de SpecWithCode Connect.",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "Clerk devolvió solo una parte de las personas de estos periodos. Los números de registros son como mínimo estos.",
  "Sign-ups per week": "Registros por semana",
  "New accounts on Connect per week": "Cuentas nuevas en Connect por semana",
  "Week of {date}: {count}": "Semana del {date}: {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "Estos números cuentan a las personas que iniciaron sesión en SpecWithCode Connect. La app no envía datos de uso, así que el uso sin iniciar sesión no se cuenta.",
  "As of {time}": "Datos del {time}",
  Downloads: "Descargas",
  "Loading downloads…": "Cargando descargas…",
  "Installer downloads could not be read from GitHub.":
    "No se pudieron leer las descargas del instalador en GitHub.",
  "Mac installer": "Instalador para Mac",
  "Windows installer": "Instalador para Windows",
  "Linux packages": "Paquetes para Linux",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "Descargas del instalador sumadas en {count} versiones de GitHub. En Mac cuentan las instalaciones nuevas. En Windows y Linux también cuentan las actualizaciones.",
  "Older releases were not counted.": "Las versiones más antiguas no se contaron.",
  "Installs from npm could not be read.": "No se pudieron leer las instalaciones desde npm.",
  "Installs from npm": "Instalaciones desde npm",
  "Machine access settings": "Ajustes de acceso entre equipos",
  "{machine} offline": "{machine} sin conexión",
  coordinator: "coordinador",
  "Link them below to make one project.": "Vincúlalos abajo para que sean un solo proyecto.",
  "{value}Messages go to Percy. {value2}": "{value}Los mensajes van a Percy. {value2}",
  "Show only topics that need you in {project}":
    "Mostrar solo los temas que te necesitan en {project}",
  "New topic in {title}": "Nuevo tema en {title}",
  Percy: "Percy",
  "Ask again": "Preguntar de nuevo",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "Pidiendo a macOS que instale sus herramientas de desarrollo, que incluyen Git. Este es su registro.",
  "Install Git": "Instalar Git",
  "Install and sign in": "Instalar e iniciar sesión",
  "Install {agent} and sign in": "Instalar {agent} e iniciar sesión",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "Hay una instalación en curso. Espera a que termine o cierra su registro para detenerla.",
  "Installing {agent}. This is its log.": "Instalando {agent}. Este es su registro.",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "Instalando {agent}. Este es su registro. El inicio de sesión se abre al terminar la instalación.",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "Instalando. Su registro está abajo y el inicio de sesión se abre al terminar la instalación.",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "Aún no instalado. Un clic lo instala y luego abre el inicio de sesión.",
  "Not installed. Install Git, then press Check again.":
    "No instalado. Instala Git y pulsa Volver a comprobar.",
  "Recommended. Agents use Git to track and undo their changes.":
    "Recomendado. Los agentes usan Git para seguir y deshacer sus cambios.",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "La instalación de {agent} terminó con un error (código de salida {code}). Su registro está abajo.",
  "The install of {agent} stopped before it was done. Its log is below.":
    "La instalación de {agent} se detuvo antes de terminar. Su registro está abajo.",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "No instalado. En un Mac viene con las herramientas de desarrollo de Apple. Sin ellas, macOS muestra su propio aviso la primera vez que algo ejecuta Git.",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "Confirma en la ventana de macOS que se abrió. La descarga puede tardar unos minutos, y esta fila se actualiza al terminar.",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "La instalación terminó con un error. Su registro está abajo. Pulsa Reintentar allí o ejecuta el comando en una terminal.",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "¿Quieres otro agente o un proveedor personalizado, como Muse Code? Añádelo cuando quieras después de la configuración en Ajustes > Proveedores.",
  "Connect automatically is off.": "Conectar automáticamente está desactivado.",
  "SpecWithCode Connect did not answer for it.":
    "SpecWithCode Connect no respondió por esta máquina.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "No aparecen: {names}. Para usar una aquí, abre en ella Ajustes > Máquinas y permite que esta máquina ejecute trabajo allí.",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "No aparecen: {names}. Esta app aún no está conectada a ellas. Inicia sesión aquí en SpecWithCode Connect con la misma cuenta o conéctalas en",
  "Settings > Machines": "Ajustes > Máquinas",
  "Connecting over SpecWithCode Connect…": "Conectando a través de SpecWithCode Connect…",
  "Not connected to this app yet.": "Aún no está conectada a esta app.",
  "Removed from this app.": "Quitada de esta app.",
  "SpecWithCode Connect cannot be reached right now.":
    "No se puede acceder a SpecWithCode Connect en este momento.",
  "Could not connect over SpecWithCode Connect.":
    "No se pudo conectar a través de SpecWithCode Connect.",
  "SpecWithCode Connect took it, but it was not added here.":
    "SpecWithCode Connect la aceptó, pero no se añadió aquí.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "No aparecen: {names}. Para usar una aquí, abre Ajustes > Máquinas en ella y permite que {machine} ejecute trabajo allí.",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "Esta máquina solo se alcanza por SpecWithCode Connect, y la cuenta de Connect de esta app aún no la muestra. Inicia sesión aquí en SpecWithCode Connect con la misma cuenta, espera un momento y vuelve a pulsar Conectar.",
  "1 chosen project (could not read this machine's projects)":
    "1 proyecto elegido (no se pudieron leer los proyectos de esta máquina)",
  "1 more machine": "1 máquina más",
  "1 running thread": "1 hilo en curso",
  "1 running thread stops at {time}": "1 hilo en curso se detiene a las {time}",
  "Active until {time}": "Activo hasta las {time}",
  "Add {machineLabel}": "Añadir {machineLabel}",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "Se añadió {machineLabel}. Elige Permitir en esta línea después de Actualizar.",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "Después de cada turno, copia los hilos de esta máquina, también los existentes, a tus otras máquinas con el mismo proyecto, para que cualquiera pueda continuarlos. Usa algunos tokens más.",
  "After you left with Away. Ask shows one button to bring it back.":
    "Después de irte con Ausente. Preguntar muestra un botón para traer el trabajo de vuelta.",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "Este equipo aún no ha confirmado que cerrar la tapa no mueve nada. Otro equipo aún podría continuar un hilo cuando este deje de responder. Esta copia se pausa cuando eso puede ocurrir.",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "{machine} puede seguir con una versión anterior que continúa un hilo cuando este equipo deja de responder. Hasta que lo confirme, ese hilo se pausa aquí. Actualiza {machine} para terminar con esto.",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "Los agentes de {hereLabel} pueden iniciar trabajo en {thereLabel}",
  "All sign-ins": "Todos los inicios de sesión",
  "All sign-ins on this machine": "Todos los inicios de sesión de esta máquina",
  Allow: "Permitir",
  "Allow all projects": "Permitir todos los proyectos",
  "Allow another machine": "Permitir otra máquina",
  "Allowing them needs Manage access on this machine.":
    "Para permitirlos se necesita Gestionar acceso en esta máquina.",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "¿Ya estás conectado a ella? Abre {link} y elige Añadir en su tarjeta. No hay nada que copiar. Si no, sigue estos pasos:",
  "Away target": "Destino de Ausente",
  "Can manage routines": "Puede gestionar rutinas",
  "Cannot manage routines": "No puede gestionar rutinas",
  "Changing this needs Manage access on this machine.":
    "Para cambiar esto se necesita Gestionar acceso en esta máquina.",
  "Checking your SpecWithCode Connect sign-in…":
    "Comprobando tu inicio de sesión en SpecWithCode Connect…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "Elige Permitir en su tarjeta de arriba, en la línea sobre los agentes de aquí que inician trabajo en ella.",
  Chosen: "Elegidos",
  "Chosen projects": "Proyectos elegidos",
  "Connection details": "Detalles de la conexión",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "Conecta esta app a tus máquinas que responden, para que sus proyectos aparezcan aquí. Desactivado: conectas cada una tú mismo. No cambia ningún permiso. Solo este dispositivo.",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "No se pudo abrir {label} a través de SpecWithCode Connect. Comprueba que esté en línea y vuelve a elegirla.",
  "Could not read this machine's projects. The grant keeps its choices.":
    "No se pudieron leer los proyectos de esta máquina. El permiso conserva sus elecciones.",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "Todas las demás máquinas que conoce esta app ya aparecen en Quién puede ejecutar trabajo aquí, en Ajustes > Máquinas. Cámbialas, revócalas o restáuralas allí.",
  "Expired: that machine must allow workers here again":
    "Vencido: esa máquina debe volver a permitir workers aquí",
  Filter: "Filtrar",
  "Filter: {label}": "Filtro: {label}",
  "Its app sees this machine": "Su app ve esta máquina",
  "Its work may use any sign-in on this machine.":
    "Su trabajo puede usar cualquier inicio de sesión de esta máquina.",
  "Its work may use no sign-in here, so every launch is refused.":
    "Su trabajo no puede usar ningún inicio de sesión aquí, así que se rechaza cada inicio.",
  Lasts: "Dura",
  "Let another of your machines run work here":
    "Permitir que otra de tus máquinas ejecute trabajo aquí",
  "Let {machine} manage scheduled routines":
    "Permitir que {machine} gestione las rutinas programadas",
  Limits: "Límites",
  "Linked projects": "Proyectos vinculados",
  "Linked to it": "Vinculado a ella",
  "Looking for your other machines…": "Buscando tus otras máquinas…",
  "Make pairing link": "Crear enlace de vinculación",
  "Most access for agents from {hereLabel}": "Acceso máximo para los agentes de {hereLabel}",
  "Most its work may do": "Lo máximo que puede hacer su trabajo",
  "My machine": "Mi máquina",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "Ya no responde. Si se borró o se reinstaló, quítala aquí; una instalación nueva se une como una máquina nueva.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "Aún no hay ninguna máquina para elegir. Esta versión no tiene SpecWithCode Connect, así que una máquina se une con un código o una línea de unión: abre Otra cuenta, o sin Connect, abajo.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "Aún no hay ninguna máquina para elegir. Esta versión no tiene SpecWithCode Connect, así que una máquina se une con un código o una línea de unión: abre Ajustes > Máquinas y luego Otra cuenta, o sin Connect.",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "Ninguna otra máquina puede iniciar trabajo aquí. Para permitir una, elige Permitir en su tarjeta de arriba, en la línea que dice que sus agentes pueden iniciar trabajo en esta máquina.",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Aún no hay otra máquina en tu cuenta de SpecWithCode Connect. En la otra máquina, instala SpecWithCode e inicia sesión en SpecWithCode Connect con esta cuenta. Luego aparecerá aquí.",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Aún no hay otra máquina con sesión iniciada en {account}. En la otra máquina, instala SpecWithCode e inicia sesión en SpecWithCode Connect con esta cuenta. Luego aparecerá aquí.",
  "No project folder (chats)": "Sin carpeta de proyecto (chats)",
  "No projects": "Sin proyectos",
  "No projects allowed": "Ningún proyecto permitido",
  "No sign-ins": "Sin inicios de sesión",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "Aún no hay inicios de sesión en esta máquina. Añade uno en Ajustes > Proveedores.",
  "No sign-ins: every launch is refused": "Sin inicios de sesión: se rechaza cada inicio",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "No se pudo comprobar. Para abrir los proyectos de esta máquina desde {machineLabel}, crea aquí un enlace de un solo uso y ábrelo allí.",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "No. Para abrir los proyectos de esta máquina desde {machineLabel}, crea aquí un enlace de un solo uso y ábrelo allí.",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "Sí. {machineLabel} ya muestra esta máquina; ábrela allí en Ajustes > Máquinas.",
  "Not set up yet.": "Aún no configurado.",
  "Nothing allowed yet: tick a project or pick All projects":
    "Aún no hay nada permitido: marca un proyecto o elige Todos los proyectos",
  "Nothing matches.": "Nada coincide.",
  "Nothing to choose on this machine yet.": "Aún no hay nada que elegir en esta máquina.",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "Desactivado: los agentes de {machine} pueden iniciar trabajo aquí, pero no pueden crear, cambiar, ejecutar ni eliminar rutinas programadas en esta máquina. Actívalo si {machine} debe configurar trabajo recurrente aquí.",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "En {coordinatorLabel}, los agentes ya pueden elegir esta máquina. Mantén SpecWithCode abierto aquí; mientras esta máquina duerme o la app está cerrada, allí aparece como que no responde. Para detenerlo, elige Revocar en Quién puede ejecutar trabajo aquí, en Ajustes > Máquinas.",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "Activado: los agentes de {machine} pueden crear, cambiar, ejecutar y eliminar rutinas programadas en esta máquina, en los proyectos que puede usar. Desactívalo para que puedan iniciar trabajo aquí sin tocar las programaciones.",
  "Opening {label} through SpecWithCode Connect…":
    "Abriendo {label} a través de SpecWithCode Connect…",
  "Pick the machine whose agents may start work here.":
    "Elige la máquina cuyos agentes pueden iniciar trabajo aquí.",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "Elige la máquina cuyos agentes pueden iniciar trabajo aquí. Las máquinas de tu cuenta de SpecWithCode Connect aparecen solas.",
  "Projects linked to {machine} (could not read this machine's projects)":
    "Proyectos vinculados a {machine} (no se pudieron leer los proyectos de esta máquina)",
  "Projects linked to {machine} (none yet)": "Proyectos vinculados a {machine} (aún ninguno)",
  "Projects linked to {machine}: {projects}": "Proyectos vinculados a {machine}: {projects}",
  "Projects {machine} may use": "Proyectos que puede usar {machine}",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "Rechaza trabajo nuevo al instante. Los hilos que inició aquí se detienen en 2 minutos; sus worktrees y cambios se conservan.",
  "Search sign-ins": "Buscar inicios de sesión",
  Secrets: "Secretos",
  "Set when it first starts work": "Se define cuando inicia trabajo por primera vez",
  Shared: "Compartido",
  "Show the switch": "Mostrar el interruptor",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "Inicia sesión en SpecWithCode Connect en esta máquina. Luego tus otras máquinas con la misma cuenta aparecerán aquí.",
  "Sign-ins": "Inicios de sesión",
  "Sign-ins {machine} may use": "Inicios de sesión que puede usar {machine}",
  Skip: "Omitir",
  "Someone else's machine": "Máquina de otra persona",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "No se puede acceder a SpecWithCode Connect en este momento, así que no se pueden mostrar tus máquinas. Comprueba la conexión a internet de esta máquina y elige Volver a comprobar.",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "SpecWithCode Connect está desactivado en esta máquina, así que tus otras máquinas no pueden alcanzarla. Activa el interruptor de SpecWithCode Connect en Ajustes > Máquinas y elige Permitir.",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "Lo máximo que puede hacer sin preguntar un hilo que {machine} inicia aquí. Un hilo puede ejecutarse con menos, nunca con más. Se elige en {machine}, en la tarjeta de esta máquina; cámbialo allí.",
  "The same choice as in a chat.": "La misma opción que en un chat.",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "Estas máquinas tienen sesión iniciada en {account}, como esta. Elige cuáles de sus agentes pueden iniciar trabajo aquí.",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "Esta máquina aún no tiene proyectos. Añade aquí una carpeta de proyecto, o pásale un proyecto, y luego márcalo.",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "Hasta que lo detengas aquí o en {coordinatorLabel}. Después de Permitir, esta tarjeta indica si se renueva solo o termina en una fecha.",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "Hasta que lo detengas aquí o en {coordinatorLabel}. Se renueva solo.",
  "Until you stop it, here or on that machine.": "Hasta que lo detengas, aquí o en esa máquina.",
  "When this machine wakes": "Cuando esta máquina se despierta",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "A dónde envía Ausente tus hilos, rutinas y coordinadores cuando dejas este equipo.",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "A dónde envía Ausente tus hilos, rutinas y coordinadores cuando dejas este equipo. Cerrar la tapa no mueve nada.",
  "Who is it for": "Para quién es",
  "Whose machine {machine} is": "De quién es la máquina {machine}",
  "Work from {machine}": "Trabajo de {machine}",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "El trabajo que {machine} inicia aquí puede a su vez iniciar trabajo en una máquina más, y no más allá. Nunca puede volver a {machine}.",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "El trabajo que {machine} inicia aquí puede a su vez iniciar trabajo en {count} máquinas más, y no más allá. Nunca puede volver a {machine}.",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "El trabajo que {machine} inicia aquí se queda aquí: no puede iniciar trabajo en otra máquina desde esta.",
  "archived, uncheck to remove": "archivado, desmárcalo para quitarlo",
  "automated, uncheck to remove": "automatizado, desmárcalo para quitarlo",
  "checking…": "comprobando…",
  "folder for chats, uncheck to remove": "carpeta para chats, desmárcala para quitarla",
  "not answering right now": "no responde en este momento",
  "not connected in this app": "no conectada en esta app",
  "not signed in": "sin sesión iniciada",
  online: "en línea",
  "renews automatically": "se renueva automáticamente",
  "until {date}": "hasta el {date}",
  "up to {access}": "hasta {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "{count} proyectos elegidos (no se pudieron leer los proyectos de esta máquina)",
  "{count} more machines": "{count} máquinas más",
  "{count} running threads": "{count} hilos en curso",
  "{count} running threads stop at {time}": "{count} hilos en curso se detienen a las {time}",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} lo define la próxima vez que inicie trabajo aquí. Es lo máximo que puede hacer sin preguntar un hilo que inicie aquí.",
  "{title} (archived)": "{title} (archivado)",
  "{title} (automated)": "{title} (automatizado)",
  "This window is signed out": "Esta ventana cerró la sesión",
  "Quit and reopen the app to sign in again.":
    "Cierra y vuelve a abrir la app para iniciar sesión de nuevo.",
  "SpecWithCode on this machine stopped answering":
    "SpecWithCode en esta máquina dejó de responder",
  "Quit and reopen the app to continue.": "Cierra y vuelve a abrir la app para continuar.",
  "SpecWithCode on this machine is busy": "SpecWithCode en esta máquina está ocupado",
  "You can send once it catches up. Your draft stays here.":
    "Podrás enviar cuando se ponga al día. Tu borrador se queda aquí.",
  "Catching up…": "Poniéndose al día…",
  "Signed out of {machine}": "Sesión cerrada en {machine}",
  "Signed out of this host": "Sesión cerrada en este host",
  "Reload the page to sign in again.": "Recarga la página para iniciar sesión de nuevo.",
  "Connecting to {machine}…": "Conectando con {machine}…",
  "Connecting to this host…": "Conectando con este host…",
  "This device is offline": "Este dispositivo no tiene conexión",
  "Nothing is sent until it is back online. Your draft stays here.":
    "No se envía nada hasta que vuelva la conexión. Tu borrador se queda aquí.",
  "{machine} is offline": "{machine} no tiene conexión",
  "This host is offline": "Este host no tiene conexión",
  "Reconnecting…": "Reconectando…",
  "This page shows the copy synced here, read-only.":
    "Esta página muestra la copia sincronizada aquí, solo lectura.",
  "Never synced on this device.": "Nunca se sincronizó en este dispositivo.",
  "Last synced {age}.": "Última sincronización: {age}.",
  "Synced just now.": "Sincronizado hace un momento.",
  "Hide details": "Ocultar detalles",
  connected: "conectado",
  "Last viewed machine not listed": "La última máquina vista no aparece",
  "Viewing {machine}. Choose a machine to view": "Viendo {machine}. Elige una máquina para ver",
  "{machine}: this project's machines": "{machine}: las máquinas de este proyecto",
  "Nothing is sent to another machine.": "No se envía nada a otra máquina.",
  "Your draft stays here until it reconnects.": "Tu borrador se queda aquí hasta que se reconecte.",
  "You can start these once it reconnects.": "Podrás iniciarlos cuando se reconecte.",
  "If this does not clear, reload the page.": "Si no se resuelve, recarga la página.",
  "You can start these once it catches up.": "Podrás iniciarlos cuando se ponga al día.",
  Connecting: "Conectando",
  Disconnected: "Desconectado",
  "Signed out": "Sesión cerrada",
  "Get {tool}": "Obtener {tool}",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "Recomendado. SpecWeave funciona con Node.js, y muchas herramientas de agentes lo necesitan.",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "Publica proyectos en GitHub y abre pull requests desde la app.",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "Instalado. Inicia sesión en GitHub con gh auth login cuando quieras publicar.",
  "Installing. Its log is below.": "Instalando. Su registro está abajo.",
  "The install ended with an error. Its log is below.":
    "La instalación terminó con un error. Su registro está abajo.",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "No instalado. Un clic lo instala con winget, y Windows te pide permiso.",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "No instalado. Descarga Git for Windows, instálalo y pulsa Volver a comprobar.",
  "Not installed. Run this command in a terminal, then press Check again.":
    "No instalado. Ejecuta este comando en un terminal y pulsa Volver a comprobar.",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "No instalado. Instala Git con el gestor de paquetes de tu sistema y pulsa Volver a comprobar.",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "No instalado. Un clic instala Node.js 22 en la carpeta propia de SpecWithCode, sin contraseña de administrador. Un Node.js que instales tú más adelante sigue teniendo prioridad.",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "No instalado. Un clic lo instala en la carpeta propia de SpecWithCode, sin contraseña de administrador.",
  "Not installed. Get it from its own site, then press Check again.":
    "No instalado. Obtenlo en su propio sitio y pulsa Volver a comprobar.",
  "Install {tool}": "Instalar {tool}",
  "Git, Node.js and GitHub CLI are ready.": "Git, Node.js y GitHub CLI están listos.",
  "Git and Node.js are ready.": "Git y Node.js están listos.",
  "Optional, for publishing to GitHub: GitHub CLI": "Opcional, para publicar en GitHub: GitHub CLI",
  "Install log": "Registro de instalación",
  "Starting…": "Iniciando…",
  "Install {tool} on {machine}": "Instalar {tool} en {machine}",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "SpecWeave funciona con Node.js. Cuando esté instalado, vuelve a configurar SpecWeave.",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "Un proyecto nuevo es un repositorio Git. Cuando Git esté instalado, vuelve a crearlo.",
  "Publishing to GitHub uses the GitHub CLI.": "Publicar en GitHub usa la GitHub CLI.",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "Este equipo ejecuta una versión antigua de SpecWithCode que no puede instalarlo. Actualiza SpecWithCode allí o instálalo tú.",
  "{tool} is already on this machine.": "{tool} ya está en este equipo.",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "No está instalado. Ejecuta este comando en un terminal de ese Mac y luego pulsa Volver a comprobar.",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "No está instalado. Descárgalo de su propio sitio o pide a alguien que pueda mantener esta máquina que lo instale desde aquí.",
  "Browse…": "Explorar…",
  "Add to this machine…": "Añadir a este equipo…",
  "Agent status": "Estado del agente",
  "Last time it was not signed in.": "La última vez no tenía la sesión iniciada.",
  "Last time it was signed in as {account}.":
    "La última vez tenía la sesión iniciada como {account}.",
  "Last time it was signed in.": "La última vez tenía la sesión iniciada.",
  "Not signed in": "Sin iniciar sesión",
  "Sign in with {account}": "Iniciar sesión con {account}",
  "Switch account": "Cambiar de cuenta",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "Este es el inicio de sesión de la línea de comandos de Codex en este equipo. La app de Codex inicia sesión por separado, así que cambiar de cuenta allí no lo cambia aquí.",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "¿Usas otra cuenta de ChatGPT en la app de Codex? Inicia sesión por separado. Cambia de cuenta para usarla aquí.",
  "Turn it on to use it in chat.": "Actívalo para usarlo en el chat.",
  "On other machines": "En otros equipos",
  "Reviewed by {model}": "Revisado por {model}",
  "Reviewed by {model} at {commit}": "Revisado por {model} en {commit}",
  ship: "listo para publicar",
  "fix first": "corregir primero",
  "same family as the author": "misma familia que el autor",
  "Review by another model family required": "Se requiere revisión de otra familia de modelos",
  "{family} review required": "Se requiere revisión de {family}",
  "Reviewed, model not recorded": "Revisado, modelo no registrado",
  "Stopped {time}. New work is refused": "Detenido {time}. Se rechaza trabajo nuevo",
  "Stopped. New work is refused": "Detenido. Se rechaza trabajo nuevo",
  "Time limit ended {time}. New work is refused":
    "El límite de tiempo terminó {time}. Se rechaza trabajo nuevo",
  "Until {date}": "Hasta {date}",
  "Until I stop it": "Hasta que lo detenga",
  "Allow for": "Permitir durante",
  "1 hour": "1 hora",
  "1 day": "1 día",
  "1 week": "1 semana",
  "Allow {machine} again for": "Permitir de nuevo a {machine} durante",
  "How long {machine} may start work here": "Cuánto tiempo puede {machine} iniciar trabajo aquí",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "GitHub Copilot CLI funciona con Node.js. Cuando esté instalado, vuelve a iniciar sesión.",
  "Plans and tracks work in SpecWeave projects.":
    "Planifica y sigue el trabajo en proyectos de SpecWeave.",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "Recomendado. Planifica y sigue el trabajo en proyectos de SpecWeave.",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "La versión {version} es más antigua de lo que necesitan SpecWeave y Copilot (Node.js 20 o posterior). Actualízalo donde lo instalaste.",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "La versión {version} es más antigua de lo que necesita SpecWithCode. Actualízalo donde lo instalaste.",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "La copia de SpecWithCode tiene la versión {version}. Con un clic se reemplaza por la versión que usa esta release.",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "No instalado. Con un clic se instala con Node.js en la carpeta propia de SpecWithCode, sin contraseña de administrador.",
  "Update {tool}": "Actualizar {tool}",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "Tras la actualización a {version}, SpecWithCode vuelve a comprobarlos cuando no haya trabajo en marcha en este equipo.",
  "After the update to {version}, an install did not finish: {detail}":
    "Tras la actualización a {version}, una instalación no terminó: {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "Tras la actualización a {version}, SpecWithCode instaló {tools}.",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git, Node.js, SpecWeave y GitHub CLI están listos.",
  "Git, Node.js and SpecWeave are ready.": "Git, Node.js y SpecWeave están listos.",
  "{count} tools are missing or out of date on this machine.":
    "Faltan {count} herramientas o están desactualizadas en este equipo.",
  "Install everything missing": "Instalar todo lo que falta",
  "GitHub Copilot in VS Code": "GitHub Copilot en VS Code",
  "GitHub CLI signed in as {account} on {host}":
    "GitHub CLI con sesión iniciada como {account} en {host}",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "Copilot CLI tiene su propio inicio de sesión. Inicia sesión una vez con la misma cuenta; el código va a {host}.",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "Copilot CLI tiene su propio inicio de sesión, y SpecWithCode nunca copia el de otra app. Inicia sesión una vez con la misma cuenta.",
  "Machine basics": "Lo básico del equipo",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "La copia de SpecWithCode es la versión {version}, anterior a la que usa esta versión.",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "Las herramientas se quedan en cada equipo y no se copian. {machineName} aún necesita algunas antes de que los agentes puedan trabajar allí en este proyecto.",
  Other: "Otros",
  Total: "Total",
  "Remove chart": "Quitar gráfico",
  "This chart's range is not valid.": "El rango de este gráfico no es válido.",
  "This chart has no numbers to draw.": "Este gráfico no tiene números que dibujar.",
  "This sheet could not be read.": "No se pudo leer esta hoja.",
  "The chart could not be saved.": "No se pudo guardar el gráfico.",
  "Formula bar": "Barra de fórmulas",
  "Select the cells to chart first.": "Primero selecciona las celdas para el gráfico.",
  "Insert chart": "Insertar gráfico",
  "Chart type": "Tipo de gráfico",
  Bar: "Barras",
  Line: "Líneas",
  Donut: "Anillo",
  "Chart title": "Título del gráfico",
  "Add chart": "Añadir gráfico",
  "Showing the first {rows} rows and {columns} columns.":
    "Se muestran las primeras {rows} filas y {columns} columnas.",
  "Sheet tabs": "Pestañas de la hoja",
  "This sheet is too large to open here.": "Esta hoja es demasiado grande para abrirla aquí.",
  Sheet: "Hoja",
  "Can’t reach it · retrying": "No responde · reintentando",
  "Chats and projects not counted": "Chats y proyectos sin contar",
  "Nothing running": "Nada en ejecución",
  "update available": "actualización disponible",
  current: "al día",
  "{version} is available": "{version} está disponible",
  "still reading {machines}": "aún leyendo {machines}",
  "catching up": "actualizándose",
  connecting: "conectando",
  "not reachable": "inaccesible",
  "unable to connect": "sin poder conectar",
  extra: "adicional",
  "Reconnecting to {machine}…": "Reconectando con {machine}…",
  "Catching up with {machine}…": "Poniéndose al día con {machine}…",
  "{machine} isn't answering": "{machine} no responde",
  "Can't reach {machine}": "No se puede acceder a {machine}",
  "This device has no network": "Este dispositivo no tiene red",
  "Connection to {machine} failed": "Falló la conexión con {machine}",
  "{machine} is not connected": "{machine} no está conectado",
  "{machine} needs an app update": "{machine} necesita actualizar la app",
  "{machine} is connected": "{machine} está conectado",
  "Not answering": "No responde",
  "No network": "Sin red",
  "Retrying by itself": "Reintentando automáticamente",
  "Reconnects when the network is back": "Se reconecta cuando vuelva la red",
  "Last answered just now": "Respondió hace un momento",
  "Last answered {age} ago": "Respondió por última vez hace {age}",
  "Reconnecting to this host…": "Reconectando con este host…",
  "This host isn't answering": "Este host no responde",
  "Can't reach this host": "No se puede acceder a este host",
  "Some machines can't be reached": "No se puede acceder a algunas máquinas",
  "not answering": "no responde",
  reconnecting: "reconectando",
  "This host is connected": "Este host está conectado",
  "Catching up with this host…": "Poniéndose al día con este host…",
  "Connection to this host failed": "Falló la conexión con este host",
  "This host is not connected": "Este host no está conectado",
  "Installed, matches this app ({version}).": "Instalado, coincide con esta app ({version}).",
  "Installed, version {version}; this app is {appVersion}.":
    "Instalado, versión {version}; esta app es {appVersion}.",
  "Installed.": "Instalado.",
  "Installed, but it runs another copy of the app at {path}.":
    "Instalado, pero ejecuta otra copia de la app en {path}.",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "El comando apunta a una copia de la app que ya no existe ({path}). Reparar lo apunta a esta app.",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} viene de la instalación por línea de comandos de SpecWithCode, que lo mantiene al día. La app lo deja como está.",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "Ya hay otra cosa en {path}. La app no la reemplazará; muévela para instalar ahí el comando de la app.",
  "Not installed.": "No instalado.",
  "Open a new terminal window to use it.": "Abre una ventana nueva de terminal para usarlo.",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "{folder} aún no está en el PATH de tu terminal, así que una terminal nueva no encontrará el comando.",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "La app no pudo leer el PATH de tu terminal. Si una terminal nueva dice command not found, añade esta línea.",
  "Add it to {file}": "Añadir a {file}",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "Añade solo esta línea, marcada como añadida por SpecWithCode. Quitar la elimina de nuevo.",
  "Added to {file}. Open a new terminal window to use it.":
    "Añadido a {file}. Abre una ventana nueva de terminal para usarlo.",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "El comando specwithcode es esta app manejada desde una terminal: la misma versión, hablando con la app que ya está abierta. No es una segunda copia y no necesita otro inicio de sesión. Úsalo por SSH, en un equipo sin pantalla o en scripts y agentes.",
  "What is this?": "¿Qué es esto?",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "Instalar crea {path}, que ejecuta el comando dentro de la app, y añade {folder} al PATH de tu usuario. Sin contraseña de administrador.",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "Instalar añade {path}, un enlace al comando dentro de la app. Nada más cambia y no hace falta contraseña de administrador.",
  "Install command-line tool": "Instalar herramienta de línea de comandos",
  "Use this copy": "Usar esta copia",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "Otro specwithcode en {path} va primero en tu PATH, así que la terminal ejecuta ese. La app no lo cambió.",
  "Command line": "Línea de comandos",
  "A development build has no command to install.":
    "Una compilación de desarrollo no tiene comando que instalar.",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "Esta copia de la app se ejecuta desde una imagen de disco o una carpeta temporal. Primero mueve SpecWithCode a Aplicaciones y ábrelo desde ahí.",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "Esta copia de la app no tiene el comando specwithcode. Reinstala la app.",
  "Add to PATH": "Añadir a PATH",
  "permission denied": "permiso denegado",
  "not found": "no encontrado",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "Algo cambió en {path} mientras la app trabajaba, así que no se reemplazó nada. Revísalo e inténtalo de nuevo.",
  "The app does not know this shell's startup file. Add the line yourself.":
    "La app no conoce el archivo de inicio de este shell. Añade la línea tú mismo.",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} ya existe y no se modificó. Añade la línea tú mismo.",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "No se pudo leer {path} completo, así que la app no lo modificó. Añade la línea tú mismo.",
  "Could not change {path} ({error}). Add the line yourself.":
    "No se pudo modificar {path} ({error}). Añade la línea tú mismo.",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "El comando se eliminó, pero no se pudo quitar la línea de {path} ({error}). Borra tú mismo la línea marcada Added by SpecWithCode.",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "El comando se eliminó, pero {folder} sigue en tu PATH de usuario. Quítalo tú mismo en Variables de entorno.",
  "Could not read your user PATH.": "No se pudo leer tu PATH de usuario.",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "No se pudo actualizar tu PATH de usuario. Añade {folder} tú mismo.",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "Tu PATH de usuario cambió mientras la app lo actualizaba. No se cambió nada; inténtalo de nuevo.",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "La ruta del AppImage no se puede escribir en el comando. Mueve el AppImage a una carpeta más simple y ábrelo desde allí.",
  "Could not write {path} ({error}).": "No se pudo escribir {path} ({error}).",
  "until you stop it": "hasta que lo detengas",
  "renews by itself": "se renueva solo",
  "{from} can now start work on {to}": "{from} ya puede iniciar trabajo en {to}",
  "Could not allow {machine}": "No se pudo permitir {machine}",
  "1 running thread stops at {time}.": "1 hilo en curso se detiene a las {time}.",
  "{count} running threads stop at {time}.": "{count} hilos en curso se detienen a las {time}.",
  "Its access ran out {date}.": "Su acceso caducó el {date}.",
  "Its access ran out.": "Su acceso caducó.",
  "Time limit ended {date}.": "El límite de tiempo terminó el {date}.",
  "Stopped {date}.": "Detenido el {date}.",
  "Stopped.": "Detenido.",
  "{there} stopped it.": "{there} lo detuvo.",
  "{there} has not allowed it yet.": "{there} aún no lo ha permitido.",
  "Allow…": "Permitir…",
  "Set up…": "Configurar…",
  "Change…": "Cambiar…",
  "Allow {there} to start work here for": "Permitir que {there} empiece trabajo aquí durante",
  "More for {machine}": "Más para {machine}",
  "Hide connection details": "Ocultar detalles de conexión",
  "Let {thereLabel} start work here": "Dejar que {thereLabel} empiece trabajo aquí",
  "Allow {there} to start work here": "Permitir que {there} inicie trabajo aquí",
  "Stop {there} starting work here": "Impedir que {there} inicie trabajo aquí",
  "Allow {there} again to start work here": "Volver a permitir que {there} inicie trabajo aquí",
  Advisor: "Asesor",
  "Let threads ask a stronger model": "Permitir que los hilos consulten a un modelo más potente",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "Un hilo puede pedir a un modelo más potente que revise su enfoque y luego seguir trabajando. Cada consulta gasta uso del modelo asesor.",
  advisor: "asesor",
  "Advisor model": "Modelo asesor",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "El asesor propio de Claude puede ser el mismo modelo del hilo. Un resumen siempre va a otro modelo, el siguiente del orden.",
  "advisor model": "modelo asesor",
  "Use the default advisor order": "Usar el orden de asesores predeterminado",
  "The Complex track": "La pista Complex",
  "Advisor: {model}": "Advisor: {model}",
  "Advisor: {model}, same model as this thread": "Advisor: {model}, el mismo modelo que este hilo",
  "Past {limit} tokens: {model}": "Más de {limit} tokens: {model}",
  "No model can advise this thread right now.": "Ahora ningún modelo puede asesorar este hilo.",
  "Claude's own advisor setting answered here: {model}":
    "Aquí respondió el ajuste de advisor propio de Claude: {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "En los hilos de Claude, el asesor integrado de Claude lee toda la conversación en cada consulta. Un asesor Fable se cobra de los créditos de uso de Claude.",
  "Claude's own advisor": "asesor propio de Claude",
  "Context limit for Claude's advisor": "Límite de contexto para el asesor de Claude",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "Por encima de esta cantidad de tokens de contexto, un hilo de Claude envía el resumen acotado.",
  "context limit": "límite de contexto",
  tokens: "tokens",
  "Consults per run": "Consultas por ejecución",
  "Further consults in the same run are refused.":
    "Las consultas adicionales en la misma ejecución se rechazan.",
  "consults per run": "consultas por ejecución",
  "Brief size": "Tamaño del resumen",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "Lo máximo que una consulta envía al asesor. La actividad más antigua se omite primero.",
  "brief size": "tamaño del resumen",
  "Asking the advisor": "Consultando al asesor",
  "Asked the advisor": "Asesor consultado",
  "Did not ask the advisor": "No se consultó al asesor",
  "The advisor gave no advice": "El asesor no dio consejo",
  "Advisor unavailable": "Asesor no disponible",
  "Claude built-in": "Integrado en Claude",
  "The advisor is still working. Its advice arrives as a new message.":
    "El asesor sigue trabajando. Su consejo llegará como un mensaje nuevo.",
  "Still working": "Sigue trabajando",
  "{count} left this run": "Quedan {count} en esta ejecución",
  "Advice applied (hidden by Claude)": "Consejo aplicado (oculto por Claude)",
  "Advisor consult": "Consulta al asesor",
  "Follow project (on)": "Como el proyecto (activado)",
  "Follow project (off)": "Como el proyecto (desactivado)",
  "Lets this thread ask a stronger model to check its work.":
    "Permite que este hilo pida a un modelo más potente que revise su trabajo.",
  "Has a model from another family review this thread's work when its feature is finished.":
    "Hace que un modelo de otra familia revise el trabajo de este hilo cuando su función esté terminada.",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "Eliminar worktrees cuyos chats están resueltos o archivados y llevan inactivos este número de días. Las ramas y el historial del chat se conservan.",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "Eliminar worktrees cuyo pull request se fusionó y cuyos commits están en la rama predeterminada, o se cerró sin fusionar con todos los commits enviados, tras 2 días sin actividad. Un chat en ejecución o en espera siempre conserva su carpeta. La rama se conserva, así que un chat reabierto recupera su carpeta. También elimina worktrees limpios y enviados que los agentes crearon sin un chat cuando su pull request se fusiona o se cierra y llevan un día inactivos.",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "Eliminar worktrees de chats resueltos o archivados cuya rama no tiene commits más allá de la rama predeterminada, tras 2 días sin actividad.",
  "What cleanup would remove": "Qué eliminaría la limpieza",
  "Chat worktrees and leftover downloads": "Worktrees de chats y restos de descargas",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "Muestra qué eliminaría la limpieza, qué conserva y por qué. La comprobación consulta al host de Git por cada carpeta terminada, así que solo se ejecuta cuando pulsas Comprobar.",
  Check: "Comprobar",
  "Clean up now": "Limpiar ahora",
  "Cleaning up…": "Limpiando…",
  "Would be removed": "Se eliminaría",
  Kept: "Se conserva",
  "At least {size} would be freed.": "Se liberarían al menos {size}.",
  "Dependency folders are left out: their files are shared with the package store.":
    "No se cuentan las carpetas de dependencias: sus archivos se comparten con el almacén de paquetes.",
  "Some folders could not be fully checked.":
    "Algunas carpetas no se pudieron comprobar por completo.",
  "size unknown": "tamaño desconocido",
  "Leftover files of stopped downloads": "Restos de descargas detenidas",
  "Nothing to remove right now.": "No hay nada que eliminar ahora.",
  "Nothing was removed.": "No se eliminó nada.",
  "Removed 1 folder, at least {size}.": "Se eliminó 1 carpeta, al menos {size}.",
  "Removed {count} folders, at least {size}.": "Se eliminaron {count} carpetas, al menos {size}.",
  "The check could not finish.": "La comprobación no pudo terminar.",
  "This connection cannot change this machine's storage.":
    "Esta conexión no puede cambiar el almacenamiento de esta máquina.",
  "Delete worktrees of resolved chats": "Eliminar worktrees de chats resueltos",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "Elimina el worktree de un chat resuelto o archivado tras 2 días sin actividad cuando todo lo que contiene tiene commit y está enviado, incluidas las salidas de compilación verificadas ignoradas por Git (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). Cuando un proyecto tiene activada la limpieza automática de worktrees, los worktrees terminados que se conservan siguen limpiando node_modules inactivos ignorados por Git tras 2 días sin actividad (reinstala las dependencias si se reabre). La rama se conserva, así que un chat reabierto recupera su carpeta.",
  "Its pull request merged.": "Su pull request se fusionó.",
  "Its pull request closed and every commit is on the remote.":
    "Su pull request se cerró y cada commit está en el remoto.",
  "Its chats are resolved or archived and everything is pushed.":
    "Sus chats están resueltos o archivados y todo está enviado.",
  "Its chat was deleted.": "Su chat se eliminó.",
  "Its chats are resolved or archived and it has been inactive.":
    "Sus chats están resueltos o archivados y ha estado inactivo.",
  "Its branch has no commits of its own.": "Su rama no tiene commits propios.",
  "Leftover files of stopped downloads.": "Restos de descargas detenidas.",
  "Work in it has not finished.": "El trabajo en él no ha terminado.",
  "A chat that is still open works in it or near it.":
    "Un chat que sigue abierto trabaja en él o cerca de él.",
  "It was used less than 2 days ago.": "Se usó hace menos de 2 días.",
  "It has uncommitted changes.": "Tiene cambios sin commit.",
  "It has files Git does not track.": "Tiene archivos que Git no rastrea.",
  "It has commits that exist only on this machine.":
    "Tiene commits que solo existen en esta máquina.",
  "A stash was made on its branch.": "Se hizo un stash en su rama.",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "Tiene archivos ignorados fuera de las salidas de compilación verificadas (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) que pueden contener datos.",
  "It holds more media than is copied automatically.":
    "Contiene más multimedia de la que se copia automáticamente.",
  "Something is working in it, or it is locked.": "Algo está trabajando en él, o está bloqueado.",
  "Its Git registration is broken. Check it by hand.":
    "Su registro de Git está roto. Revísalo a mano.",
  "Another repository or hidden changes sit inside it.":
    "Dentro hay otro repositorio o cambios ocultos.",
  "No cleanup rule covers it.": "Ninguna regla de limpieza lo cubre.",
  "It could not be fully checked, so it is kept.":
    "No se pudo comprobar del todo, así que se conserva.",
  "Installed, but it does not start": "Instalado, pero no se inicia",
  "Install {agent} on {machine} with this command:":
    "Instala {agent} en {machine} con este comando:",
  "Run its installer again:": "Vuelve a ejecutar su instalador:",
  "Install {agent} on {machine} from its own site.":
    "Instala {agent} en {machine} desde su propio sitio.",
  "Open its install guide": "Abrir su guía de instalación",
  "Run in terminal": "Ejecutar en la terminal",
  "Waiting for the install. This page updates by itself.":
    "Esperando la instalación. Esta página se actualiza sola.",
  "After it installs, choose Check again.": "Cuando se instale, elige Volver a comprobar.",
  "Switching…": "Cambiando…",
  "Link {machine} to this project…": "Vincular {machine} a este proyecto…",
  "Link {machine} to this project": "Vincular {machine} a este proyecto",
  "Link {machine}": "Vincular {machine}",
  "Review each finished increment automatically":
    "Revisar automáticamente cada incremento terminado",
  "Review each finished increment": "Revisar cada incremento terminado",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Cuando termina un hilo que iniciaste y todas las tareas de su incremento están hechas u omitidas, un modelo de otra familia revisa el trabajo en un hilo nuevo, una vez por incremento. Se aplica a los proyectos de esta máquina salvo que un proyecto lo cambie. Las revisiones que pidas tú o un agente, y la revisión al cerrar el incremento, se hacen igualmente.",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Cuando termina un hilo que iniciaste y todas las tareas de su incremento están hechas u omitidas, un modelo de otra familia revisa el trabajo en un hilo nuevo, una vez por incremento. Se aplica solo a este proyecto. Las revisiones que pidas tú o un agente, y la revisión al cerrar el incremento, se hacen igualmente.",
  "Nothing on {machine} is replaced without asking.":
    "Nada en {machine} se reemplaza sin preguntar.",
  "the other machine": "el otro equipo",
  "Link with a project on another machine": "Vincular con un proyecto en otra máquina",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "No hay proyectos en otra máquina conectada. Primero añade la carpeta en esa máquina y luego vincúlala aquí.",
  "{project} on {machine}": "{project} en {machine}",
  "Not a copy:": "No es una copia:",
  "Compared when you review the link.": "Se compara al revisar el vínculo.",
  "Reading folders…": "Leyendo carpetas…",
  "Other projects ({count})": "Otros proyectos ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "Por sus carpetas, no son copias de {project}. Elige uno solo si es una copia renombrada o clonada de nuevo.",
  "Review link": "Revisar vínculo",
  "1 device waiting": "1 dispositivo esperando",
  "A Linux computer": "Un ordenador Linux",
  "A Mac": "Un Mac",
  "A Windows PC": "Un PC con Windows",
  "A computer": "Un ordenador",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "Un dispositivo no puede aprobarse a sí mismo. Escribe este código en otro dispositivo o en el equipo.",
  "A new device wants to use {machine}": "Un dispositivo nuevo quiere usar {machine}",
  "{count} devices want to use {machine}": "{count} dispositivos quieren usar {machine}",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "Cada uno muestra su propio código. Escribe el código del dispositivo que quieres permitir.",
  "Type the code shown on the device you want to allow":
    "Escribe el código que muestra el dispositivo que quieres permitir",
  "Allowed {device}. It can now use {machine}.": "{device} permitido. Ya puede usar {machine}.",
  "ID {id}": "ID {id}",
  "Deny {device}": "Denegar {device}",
  "Signed in to SpecWithCode Connect as {account}":
    "Inició sesión en SpecWithCode Connect como {account}",
  "Signed in to your SpecWithCode Connect account":
    "Inició sesión en tu cuenta de SpecWithCode Connect",
  "Paired through {hub}": "Vinculado a través de {hub}",
  "Paired through another of your machines": "Vinculado a través de otro de tus equipos",
  "Waiting for approval": "Esperando aprobación",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "El ID de este dispositivo es {id}. El equipo muestra el mismo ID a su lado.",
  "Open SpecWithCode on each machine below and type its code:":
    "Abre SpecWithCode en cada equipo de abajo y escribe su código:",
  "This device connects on its own once a machine allows it.":
    "Este dispositivo se conecta solo en cuanto un equipo lo permita.",
  "A phone": "Un teléfono",
  "A tablet": "Una tableta",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "¿Permitir que {coordinatorLabel} ejecute trabajo en {hereLabel}?",
  "Allowing…": "Permitiendo…",
  "An Android phone": "Un teléfono Android",
  "An Android tablet": "Una tableta Android",
  "An iPad": "Un iPad",
  "An iPhone": "Un iPhone",
  "Approve this device on the machine.": "Aprueba este dispositivo en el equipo.",
  "Approved {date} by {approver}": "Aprobado el {date} por {approver}",
  "Checking devices…": "Comprobando dispositivos…",
  "Could not reach this machine.": "No se pudo contactar con este equipo.",
  "Could not reach this machine. Try again.":
    "No se pudo contactar con este equipo. Inténtalo de nuevo.",
  "Could not remove {device}": "No se pudo quitar {device}",
  "Could not repair the list": "No se pudo reparar la lista",
  "Could not save the list": "No se pudo guardar la lista",
  "Could not turn that device away": "No se pudo rechazar ese dispositivo",
  "Deny turns it away for a day.": "Denegar lo rechaza durante un día.",
  "Devices that can use this machine": "Dispositivos que pueden usar este equipo",
  "First seen {date}": "Visto por primera vez el {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "También recibe una clave de este equipo durante un año: terminales, archivos, ajustes e inicios de sesión, además de acceso, actualizaciones y habilidades. Los límites del proyecto siguen vigentes.",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "Deja de usar {machine} de inmediato. Para volver a usarlo, lo pedirá con un código nuevo.",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "Su app se aprobó aquí con un código, así que puede abrir este equipo. Los agentes de aquí ya pueden ejecutar trabajo en {label}; sus agentes no pueden trabajar aquí salvo que lo permitas en Ajustes > Máquinas. Para abrir {label} desde esta app, escribe una vez en {label} el código que se muestra aquí.",
  "Kept by the update": "Conservado por la actualización",
  "Kept by the update. Check this list.": "Conservado por la actualización. Revisa esta lista.",
  Later: "Más tarde",
  "New device approved on {machine} by {approver}":
    "Nuevo dispositivo aprobado en {machine} por {approver}",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "Ningún dispositivo espera con ese código. Revisa el código que muestra el dispositivo que pidió acceso a {machine}.",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "Aún no hay otros dispositivos. Un teléfono u ordenador con sesión iniciada en SpecWithCode Connect lo pide aquí primero, con un código.",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "No se envían solos. Cada transferencia de secretos pide permiso primero, y esa tarjeta aparece en el equipo que la pide, no en este.",
  "Open SpecWithCode on {machine} and type this code:":
    "Abre SpecWithCode en {machine} y escribe este código:",
  "Remove {device}?": "¿Quitar {device}?",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "Vuelve a iniciar sesión en SpecWithCode Connect en este dispositivo para pedir la aprobación de {machine}.",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "La lista de dispositivos de {machine} está dañada, así que se rechazan los demás dispositivos hasta repararla. Al repararla se empieza una lista vacía; después los dispositivos vuelven a pedir acceso con un código.",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "La lista de dispositivos de {machine} está dañada. Abre SpecWithCode en {machine} para repararla.",
  "The list is right": "La lista es correcta",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "Estos dispositivos estaban en uso cuando {machine} se actualizó, así que se conservaron. Quita los que no conozcas.",
  "This device connects on its own once {machine} allows it.":
    "Este dispositivo se conecta solo en cuanto {machine} lo permita.",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "Este equipo aún no puede comprobar dispositivos nuevos. Abre SpecWithCode en él y actualízalo.",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "Este equipo aún no pregunta antes de que se conecten dispositivos nuevos. Actualízalo para elegir qué dispositivos pueden usarlo.",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "Demasiados códigos incorrectos. Escribe el código directamente en {machine} o espera 10 minutos.",
  "Try again.": "Inténtalo de nuevo.",
  "Turning away…": "Rechazando…",
  "6 characters": "6 caracteres",
  "Type the code shown on {device}": "Escribe el código mostrado en {device}",
  "another device": "otro dispositivo",
  "the update": "la actualización",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} recibe una clave de {hereLabel} durante un año: terminales, archivos, ajustes e inicios de sesión, además de acceso, actualizaciones y habilidades. Su trabajo tiene un límite de {cap}. Los límites del proyecto siguen vigentes. Cada transferencia de secretos pide permiso primero, en {coordinatorLabel}.",
  "{count} devices waiting": "{count} dispositivos esperando",
  "{device} can now use {machine}": "{device} ya puede usar {machine}",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} está pidiendo acceso. Inició sesión en SpecWithCode Connect como {account}.",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} está pidiendo acceso. Inició sesión en tu cuenta de SpecWithCode Connect.",
  "{device} is waiting to use {machine}.": "{device} espera para usar {machine}.",
  "{label} joined": "{label} se unió",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} ya no deja entrar a este dispositivo. Vuelve a aprobarlo en SpecWithCode en {machine}.",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "Permitir deja que la app SpecWithCode de ese dispositivo abra {machine} y use sus chats y el trabajo que inician, terminales, archivos, ajustes e inicios de sesión, y apruebe o quite otros dispositivos. Dejar que los agentes de otra máquina trabajen aquí es una decisión aparte.",
  "Asked at {time}": "Pedido a las {time}",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "El nombre lo pone el propio dispositivo. Solo el código demuestra que es el dispositivo que tienes delante, así que permite solo un código que puedas leer en él.",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "Hay demasiados dispositivos esperando aprobación en {machine}. Inténtalo de nuevo en unos minutos.",
  "{device} is asking. It was paired through another of your machines.":
    "{device} está pidiendo acceso. Se vinculó a través de otro de tus equipos.",
  "{device} is asking. It was paired through {hub}.":
    "{device} está pidiendo acceso. Se vinculó a través de {hub}.",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} rechazó este dispositivo. Vuelve a pedirlo mañana o apruébalo en SpecWithCode en {machine}.",
  "Different machine at address": "Otra máquina en la dirección",
  "{machine}'s address now answers as a different SpecWithCode":
    "La dirección de {machine} ahora responde como otro SpecWithCode",
  "This host's address now answers as a different SpecWithCode":
    "La dirección de este host ahora responde como otro SpecWithCode",
  "Open Settings > Machines to fix it.": "Abre Ajustes > Equipos para arreglarlo.",
  "Resolved history from {machines} could not be loaded.":
    "No se pudo cargar el historial resuelto de {machines}.",
  "Resolved history from another machine could not be loaded.":
    "No se pudo cargar el historial resuelto de otra máquina.",
  "Set up for {project} on {machine}": "Configurar para {project} en {machine}",
  "Unavailable machine": "Equipo no disponible",
  "No machines": "Sin equipos",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "Cada equipo tiene los suyos. Los cambios aquí solo afectan a {machine}.",
  "Not on {machine}": "No está en {machine}",
  "Needs sign-in": "Requiere iniciar sesión",
  "Update available {version}": "Actualización disponible: {version}",
  "Built into the agent": "Incluidas en el agente",
  "Read {time}, scan incomplete": "Leído a las {time}, análisis incompleto",
  "Read {time}": "Leído a las {time}",
  "Offline, not read": "Sin conexión, no leído",
  "No project there, not read": "Sin proyecto allí, no leído",
  "Could not be read": "No se pudo leer",
  "copies differ": "las copias difieren",
  "Across machines": "Entre equipos",
  "No skills reported in these reads.": "No se informó de ningún skill en estas lecturas.",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "Se muestran los primeros 32 equipos. Abre Conexiones para ver el resto.",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "No se pudo actualizar la lista de equipos. Los equipos mostrados pueden estar desactualizados.",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "Vienen con el agente o con su cuenta. Se muestran para que veas qué carga, y aquí no se pueden instalar, desactivar ni editar.",
  "{agent}: no skills installed on {machine}": "{agent}: no hay skills instaladas en {machine}",
  "This project has no folder on {machine}. Pick another machine above.":
    "Este proyecto no tiene carpeta en {machine}. Elige otro equipo arriba.",
  "Nothing is installed on {machine} yet.": "Todavía no hay nada instalado en {machine}.",
  "Skills view": "Vista de skills",
  "You are on {machine}": "Estás en {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} está sin conexión. Su configuración aparecerá cuando vuelva a conectarse.",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "Con este inicio de sesión puedes ver la configuración de {machine}, pero no cambiarla.",
  "Needs permission to change files and run vskill here.":
    "Hace falta permiso para cambiar archivos y ejecutar vskill aquí.",
  "Needs permission to change settings on this machine.":
    "Hace falta permiso para cambiar los ajustes de esta máquina.",
  "Loaded now": "Cargado ahora",
  "Next message": "Próximo mensaje",
  "Next session": "Próxima sesión",
  "Update available": "Actualización disponible",
  "Changed at source": "Cambió en el origen",
  "Not updated from here": "No se actualiza desde aquí",
  "Needs GitHub sign-in": "Requiere iniciar sesión en GitHub",
  "Name the repo as owner/repo or paste its GitHub link.":
    "Escribe el repositorio como owner/repo o pega su enlace de GitHub.",
  "Sign in to GitHub on {machine} to read {repo}":
    "Inicia sesión en GitHub en {machine} para leer {repo}",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "GitHub no tiene {repo} para la cuenta con sesión iniciada en {machine}.",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "GitHub está limitando las lecturas desde {machine}. Inicia sesión en GitHub allí o inténtalo más tarde.",
  "GitHub could not be reached from {machine}.": "No se pudo conectar con GitHub desde {machine}.",
  "Installed {skill} {version}": "Instalado {skill} {version}",
  "Updated {skill} to {version}": "{skill} actualizado a {version}",
  "{skill} is already up to date": "{skill} ya está al día",
  "Skipped {skill}": "Se omitió {skill}",
  "{skill} was not changed": "{skill} no se cambió",
  "Search skills and notes": "Buscar skills y notas",
  "Search installed skills, connected repos and notes":
    "Busca en skills instaladas, repositorios conectados y notas",
  "Installed on {machine}": "Instaladas en {machine}",
  "No installed skill matches.": "Ninguna skill instalada coincide.",
  "Available in a connected repo": "Disponibles en un repositorio conectado",
  "No skill in a connected repo matches.": "Ninguna skill de un repositorio conectado coincide.",
  Private: "Privado",
  Notes: "Notas",
  "No Obsidian vault on {machine}.": "No hay bóveda de Obsidian en {machine}.",
  "No note matches.": "Ninguna nota coincide.",
  "Open in Obsidian": "Abrir en Obsidian",
  "More notes may match. Narrow the search.": "Puede haber más notas. Acota la búsqueda.",
  "Obsidian on {machine} did not open the note.": "Obsidian en {machine} no abrió la nota.",
  "When each agent has it": "Cuándo la tiene cada agente",
  "Versions and updates": "Versiones y actualizaciones",
  "Update all ({count})": "Actualizar todo ({count})",
  "No skill on {machine} records a source yet.":
    "Ninguna skill de {machine} registra un origen todavía.",
  "Skill repos": "Repositorios de skills",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "Conectados solo en {machine}. Un repositorio privado se lee con la sesión de GitHub de {machine} y nunca se envía a un registro.",
  "Skill repo": "Repositorio de skills",
  "owner/repo or a GitHub link": "owner/repo o un enlace de GitHub",
  Suggested: "Sugeridos",
  "Connect {repo}": "Conectar {repo}",
  Public: "Público",
  "Skills: {count}": "Skills: {count}",
  "No skills found in this repo.": "No se encontraron skills en este repositorio.",
  "This repo holds more skills than are listed here.":
    "Este repositorio tiene más skills de las que se muestran aquí.",
  "Agent access": "Acceso de agentes",
  "MCP servers": "Servidores MCP",
  "Preview and recording": "Vista previa y grabación",
  "Integrations sections": "Secciones de Integraciones",
  "Set up on {machine}": "Configurar en {machine}",
  "Only in this app window": "Solo en esta ventana de la app",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "Se guarda en la app de este equipo. Los demás equipos y tu teléfono tienen los suyos.",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "Su configuración aparecerá cuando vuelva a conectarse. Elige otro equipo arriba para configurarlo.",
  "Needs an app update": "Hay que actualizar la app",
  "No permission": "Sin permiso",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "Los agentes usan tu Chrome con la sesión iniciada mediante la extensión de SpecWithCode. Tiene su propia página de ajustes.",
  "Open Chrome settings": "Abrir ajustes de Chrome",
  "Manage hosts": "Gestionar hosts",
  "Manage profiles": "Gestionar perfiles",
  "Profiles: {count}": "Perfiles: {count}",
  "Device hosts: {count}": "Hosts de dispositivos: {count}",
  "Let this machine continue a coordinator": "Permitir que esta máquina continúe un coordinador",
  "Separate project · also on {machine}": "Proyecto separado · también en {machine}",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "{machine} tiene este repositorio como un proyecto separado. Vincúlalos desde el menú del proyecto para compartir un coordinador, un plan y una memoria.",
  "No other machine has this project.": "Ninguna otra máquina tiene este proyecto.",
  "Connect to see its state": "Conéctate para ver su estado",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "Esta app no ve esta máquina, así que no puede saber qué hace para este proyecto.",
  "Continue here": "Continuar aquí",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} está en {machine}. El coordinador sigue en {main}.",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "{machine} tiene este repositorio como un proyecto separado, cuyo coordinador está en {main}. No se vinculó nada.",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "{machine} tiene este repositorio como un proyecto separado. No se vinculó nada.",
  "Continue the coordinator on {machine}": "Continuar el coordinador en {machine}",
  "{project} on your machines": "{project} en tus máquinas",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "Proyecto separado: {machine} añadió este repositorio por su cuenta, con su propio coordinador, sus hilos y su memoria.",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "Elige una máquina para ver sus hilos y archivos. Nada se mueve hasta que sincronices o hagas un traspaso.",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "Son proyectos separados para este repositorio, cada uno con su propio coordinador, sus hilos y su memoria. Aun así puedes abrir cada uno y enviarle mensajes.",
  "Connect…": "Conectar…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "Convierte el proyecto de {machine} en parte de este. El coordinador sigue donde está, y los hilos y los archivos se quedan donde están. Antes confirmas a qué renuncia {machine}.",
  "Work on {machine}": "Trabajo en {machine}",
  "Continue in the folder already there": "Continuar en la carpeta que ya está allí",
  "Other machine": "Otra máquina",
  "{project} was not found on another machine.": "No se encontró {project} en otra máquina.",
  "Preparing the machine that keeps its coordinator…":
    "Preparando la máquina que conserva su coordinador…",
  "Joining the other machine…": "Uniendo la otra máquina…",
  "Copying notes and listing both machines…": "Copiando las notas y registrando ambas máquinas…",
  "Reading both machines…": "Leyendo ambas máquinas…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "El coordinador no puede continuar en {machine}: tiene este repositorio como un proyecto separado. Vincúlala primero.",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "Continúa en una carpeta ya guardada allí, que se actualiza desde origin. Siempre mueve el coordinador allí.",
  "Not available: that machine already has the coordinator.":
    "No disponible: esa máquina ya tiene el coordinador.",
  "Not available: it would move the coordinator into a separate project.":
    "No disponible: movería el coordinador a un proyecto separado.",
  "On {machine}. Not on this device.": "En {machine}. No está en este dispositivo.",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "Esta máquina aún no ha confirmado dónde está el coordinador. Vuelve a conectarla para enviar mensajes.",
  "Separate project": "Proyecto separado",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "Desde {source}. {machine} tiene este repositorio como un proyecto separado (coordinador en {main}).",
  "From {source}. {machine} has this repository as a separate project.":
    "Desde {source}. {machine} tiene este repositorio como un proyecto separado.",
  "From {source}. The coordinator continues on {machine}.":
    "Desde {source}. El coordinador continúa en {machine}.",
  "From {source}. The coordinator continues on the machine you choose.":
    "Desde {source}. El coordinador continúa en la máquina que elijas.",
  "From {source}. The coordinator stays on {main}.":
    "Desde {source}. El coordinador sigue en {main}.",
  "From {source}.": "Desde {source}.",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "Solo van archivos a la carpeta de {machine}. Su coordinador sigue en {main}. Para que sean un solo proyecto, vincula {source} desde el menú de equipos.",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "Solo van archivos a la carpeta de {machine}. Su coordinador no cambia. Para que sean un solo proyecto, vincula {source} desde el menú de equipos.",
  "The coordinator stays where it is.": "El coordinador sigue donde está.",
  "Finishing the move…": "Terminando el traslado…",
  "This window cannot open {machine}": "Esta ventana no puede abrir {machine}",
  "Offline · last seen {time}": "Sin conexión · última actividad: {time}",
  "this project": "este proyecto",
  Send: "Enviar",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} aún no ha confirmado dónde está el coordinador. Vuelve a conectarla para enviar mensajes.",
  "Coordinator conversations": "Conversaciones del coordinador",
  Threads: "Hilos",
  "another machine": "otra máquina",
  "Coordinator on {machine}": "Coordinador en {machine}",
  "On {here} and {machines}": "En {here} y {machines}",
  "On {machines} and {last}": "En {machines} y {last}",
  "On {coordinator} (coordinator) and {last}": "En {coordinator} (coordinador) y {last}",
  "On {coordinator} (coordinator), {machines} and {last}":
    "En {coordinator} (coordinador), {machines} y {last}",
  "Connect {machine}": "Conectar {machine}",
  "Project on another machine": "Proyecto en otra máquina",
  "Not reachable from here": "No accesible desde aquí",
  "Sign in to reach {machine}": "Inicia sesión para acceder a {machine}",
  "Can't reach {machine} from this window": "No se puede acceder a {machine} desde esta ventana",
  "Signed out of SpecWithCode Connect": "Sesión cerrada en SpecWithCode Connect",
  "This machine is not affected.": "Este equipo no se ve afectado.",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "Requiere iniciar sesión. Inicia sesión en SpecWithCode Connect para acceder desde esta ventana",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "Inicia sesión en SpecWithCode Connect para acceder desde esta ventana.",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "Esta ventana accede a ella mediante SpecWithCode Connect y no tiene la sesión iniciada. Inicia sesión para volver a acceder.",
  "{machines} can't be reached from this window until you sign in.":
    "{machines}: no se puede acceder desde esta ventana hasta que inicies sesión.",
  "Still connected: {machines}.": "Siguen conectados: {machines}.",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "No se puede acceder a algunos de tus equipos desde esta ventana hasta que inicies sesión. Este equipo no se ve afectado.",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} está en marcha, pero esta ventana no puede acceder hasta que inicies sesión.",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} están en marcha, pero esta ventana no puede acceder hasta que inicies sesión.",
  "Sign in to reach this machine": "Inicia sesión para acceder a este equipo",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Perfiles e historial de Chrome y Safari",
  Mail: "Mail",
  Messages: "Mensajes",
  "Photos library": "Fototeca de Fotos",
  "Time Machine backups": "Copias de seguridad de Time Machine",
  "Other apps' data": "Datos de otras apps",
  "Screen Recording": "Grabación de pantalla",
  Accessibility: "Accesibilidad",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "Todos los agentes en {machine}, en cada proyecto y con cada proveedor, lo tienen hasta que lo desactives en Ajustes del Sistema.",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "La configuración funciona sin Connect, y puedes añadirlo más tarde en Ajustes > Máquinas.",
  "Each row has its own button. Change any of it later in Settings.":
    "Cada fila tiene su propio botón. Puedes cambiar cualquiera más tarde en Ajustes.",
  "Continue changes nothing.": "Continuar no cambia nada.",
  "On {machines}.": "En {machines}.",
  "Full access: agents edit and run without asking each time.":
    "Acceso total: los agentes editan y ejecutan sin preguntar cada vez.",
  "What it allows": "Qué permite",
  "New chats start with Full access.": "Los chats nuevos empiezan con acceso total.",
  "New chats stay Supervised.": "Los chats nuevos siguen supervisados.",
  "New chats keep their current access.": "Los chats nuevos mantienen su acceso actual.",
  "Change it in Settings > General.": "Cámbialo en Ajustes > General.",
  "Files and commands": "Archivos y comandos",
  "Not changed": "Sin cambios",
  Change: "Cambiar",
  "Checking Chrome…": "Comprobando Chrome…",
  "{machine} is offline.": "{machine} está sin conexión.",
  "Turned off by your team's rules.": "Desactivado por las reglas de tu equipo.",
  "This window cannot pair a browser with {machine}.":
    "Esta ventana no puede vincular un navegador con {machine}.",
  "Chrome is not installed on {machine}.": "Chrome no está instalado en {machine}.",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} pide usar este Chrome para sus hilos.",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} pide usar este Chrome para sus hilos. Esta ventana no puede responder: responde en Ajustes > Chrome, donde puedes cambiar el acceso.",
  "Paired, not answering. Open Chrome, or reconnect.":
    "Vinculado, no responde. Abre Chrome o vuelve a conectar.",
  "{profiles}: an older extension.": "{profiles}: una extensión antigua.",
  "Update the extension": "Actualizar la extensión",
  "{profiles}: not from the Chrome Web Store.": "{profiles}: fuera de la Chrome Web Store.",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles}: dale un nombre que los agentes puedan distinguir.",
  "Paired: {names}": "Vinculado: {names}",
  "Pair another profile": "Vincular otro perfil",
  "Your browser": "Tu navegador",
  "That did not go through. Try again.": "No se pudo completar. Inténtalo de nuevo.",
  "Screen Recording and Accessibility are allowed.":
    "Grabación de pantalla y Accesibilidad están permitidas.",
  "Partly allowed: {missing} is still off.": "Permitido en parte: falta activar {missing}.",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "Hay que reabrir: macOS aplica Grabación de pantalla cuando SpecWithCode se vuelve a abrir.",
  "Could not check the Mac's permissions.": "No se pudieron comprobar los permisos del Mac.",
  "Agents see the screen and click and type in any app.":
    "Los agentes ven la pantalla y hacen clic y escriben en cualquier app.",
  "Mac apps": "Apps del Mac",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "Los agentes solo usan los perfiles de Chrome que vinculas, y solo mientras estén vinculados.",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "Trabajan en el navegador abierto, en un grupo de pestañas azul del que puedes sacar una pestaña. Nunca leen los archivos de Chrome en el disco, que Acceso total al disco abriría a todos los agentes.",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "SpecWithCode lee los nombres de los perfiles de Chrome para mostrar esta lista.",
  "Pick the profile where the accounts agents need are signed in.":
    "Elige el perfil donde tienen la sesión iniciada las cuentas que necesitan los agentes.",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "Un perfil basta si todo lo que necesitan los agentes tiene la sesión iniciada ahí. Vincula un segundo para una cuenta de trabajo o las cuentas de otra marca. Las herramientas del navegador nunca llegan a un perfil que no vinculaste.",
  "Agents use the profile you name.": "Los agentes usan el perfil que nombres.",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "Se abre en el último perfil de Chrome que usaste. Para vincular otro, cambia primero a él en Chrome.",
  "Anyone with this code can pair a browser with this computer.":
    "Cualquiera con este código puede vincular un navegador con este ordenador.",
  "Chrome profile": "Perfil de Chrome",
  "Pick a profile above first.": "Primero elige un perfil arriba.",
  "Opens the store page in {profile}.": "Abre la página de la tienda en {profile}.",
  "Opens the store page in Chrome.": "Abre la página de la tienda en Chrome.",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "Pégalo en la página de la extensión, o haz clic en su icono en la barra de Chrome y pégalo ahí.",
  "Waiting for Chrome…": "Esperando a Chrome…",
  "The pairing code could not be read. Try again.":
    "No se pudo leer el código de vinculación. Inténtalo de nuevo.",
  "The code could not be copied. Press Show instead.":
    "No se pudo copiar el código. Pulsa Mostrar en su lugar.",
  "Developer: allow copies not from the Chrome Web Store":
    "Desarrollador: permitir copias que no son de la Chrome Web Store",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "Desactivado, solo SpecWithCode Browser de la Chrome Web Store puede conectarse a {machine}. Activado, también puede conectarse cualquier otro id de extensión, como una copia cargada a mano en chrome://extensions, pero siempre con el código de vinculación, y se marca como que no es de la Chrome Web Store. Al desactivarlo se desconectan esas copias.",
  "Give it a name agents can tell apart": "Dale un nombre que los agentes puedan distinguir",
  "What agents can use on this {machine}": "Qué pueden usar los agentes en este {machine}",
  "What agents can use": "Qué pueden usar los agentes",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Algunas tareas lo necesitan: listar perfiles de Chrome, leer Mail o Mensajes, buscar en el historial de Safari o trabajar con los archivos de otra app. macOS lo bloquea para todas las apps hasta que lo permitas.",
  "What it unlocks": "Qué desbloquea",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Una instrucción oculta en una página web o un archivo podría pedirle a un agente que lea tu correo. Actívalo solo si lo necesitas.",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "En Ajustes del Sistema › Privacidad y seguridad › Acceso total al disco, activa",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "Aquí los agentes se ejecutan bajo un servicio en segundo plano, así que macOS pregunta por él, no por la app. En Ajustes del Sistema › Privacidad y seguridad › Acceso total al disco, añade",
  "How Full Disk Access works and how to turn it off":
    "Cómo funciona Acceso total al disco y cómo desactivarlo",
  "Full Disk Access for agents: allowed, restart running threads":
    "Acceso total al disco para agentes: permitido, reinicia los hilos en curso",
  "Full Disk Access for agents: allowed": "Acceso total al disco para agentes: permitido",
  "Full Disk Access for agents: could not be checked":
    "Acceso total al disco para agentes: no se pudo comprobar",
  "Full Disk Access for agents: off": "Acceso total al disco para agentes: desactivado",
  "Privacy access": "Acceso de privacidad",
  "Restart needed": "Hay que reiniciar",
  Optional: "Opcional",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "Las nuevas ejecuciones de agentes lo tienen. Los hilos que ya estaban en curso lo reciben al reiniciarse.",
  "Optional. Agents on": "Opcional. Los agentes en",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "no pueden leer perfiles de Chrome o Safari, Mail, Mensajes, Notas ni datos de otras apps.",
  "What this allows": "Qué permite esto",
  "Open System Settings": "Abrir Ajustes del Sistema",
  "Open SpecWithCode on": "Abre SpecWithCode en",
  "to allow it there.": "para permitirlo allí.",
  "Full Disk Access for agents (optional)": "Acceso total al disco para agentes (opcional)",
  "Already allowed on this Mac.": "Ya permitido en este Mac.",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "Puedes saltarte esto. También está en Ajustes › Máquinas, y los agentes preguntan cuando una tarea lo necesita.",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "Usa claude, codex y specweave también en Terminal. Añade un bloque marcado a tu archivo de inicio del shell; desactívalo cuando quieras en Ajustes > General.",
  "Your Connect sign-in ends at {time}": "Tu sesión de Connect termina a las {time}",
  "Sign in again to keep reaching {machines} from this window.":
    "Vuelve a iniciar sesión para seguir accediendo a {machines} desde esta ventana.",
  "Sign in again now": "Volver a iniciar sesión ahora",
  "SpecWithCode Connect did not accept this sign-in":
    "SpecWithCode Connect no aceptó este inicio de sesión",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "Vuelve a iniciar sesión para acceder a tus máquinas a través de SpecWithCode Connect.",
  "Sign in again": "Volver a iniciar sesión",
  first: "primero",
  "None of the ready agents runs a model on this list.":
    "Ninguno de los agentes listos usa un modelo de esta lista.",
  "No reviewer yet.": "Aún no hay revisor.",
  "A review needs a model from a second family, such as {first} or {second}.":
    "Una revisión necesita un modelo de otra familia, como {first} o {second}.",
  "Add one": "Añadir uno",
  "+{n} more": "+{n} más",
  "Ready once an agent is signed in.": "Listo cuando un agente inicie sesión.",
  // 1398: the first feature guide and its offer.
  "Your first feature": "Tu primera función",
  "Turn SpecWeave on": "Activa SpecWeave",
  "Ask for it whole": "Pídela entera",
  "Read the review": "Lee la revisión",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "Este proyecto aún no tiene planes ni tablero. Activa SpecWeave.",
  "Show me": "Muéstramelo",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "Pide la función entera en una sola solicitud. Tus agentes la planifican, la construyen, la revisan y la cierran.",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "Pide la función entera en una sola solicitud. Tus agentes la planifican, la construyen y la cierran.",
  "Write it for me": "Escríbela por mí",
  "Open the thread": "Abrir el hilo",
  Planning: "Planificando",
  "Working: {done} of {total} tasks": "Trabajando: {done} de {total} tareas",
  "In review": "En revisión",
  "Fixing what the review found": "Corrigiendo lo que encontró la revisión",
  "When the card is in Done, open it and read what the review found.":
    "Cuando la tarjeta esté en Hecho, ábrela y lee lo que encontró la revisión.",
  "Open the review": "Abrir la revisión",
  Ship: "Lista para publicar",
  "Fix first": "Corregir antes",
  "No verdict": "Sin veredicto",
  "A reviewer": "Un revisor",
  "Reviewed by {model}, the same family that built it.":
    "Revisada por {model}, de la misma familia que la construyó.",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "No se hizo ninguna revisión. Una revisión necesita un modelo de una segunda familia, como {codex} o {muse}.",
  "No review is recorded for this feature.":
    "No hay ninguna revisión registrada para esta función.",
  "Skip this step": "Saltar este paso",
  "Leave the guide": "Salir de la guía",
  "Waiting on this step. The Board tab says what went wrong.":
    "Este paso está en espera. La pestaña Tablero dice qué falló.",
  "Waiting on this step. The coordinator's last message says why.":
    "Este paso está en espera. El último mensaje del coordinador dice por qué.",
  "That is the loop: plan, board, work, review, done.":
    "Ese es el ciclo: plan, tablero, trabajo, revisión, hecho.",
  "Review finished features in all projects on this Mac":
    "Revisar las funciones terminadas en todos los proyectos de este Mac",
  "Each review uses the reviewer's plan.": "Cada revisión usa el plan del revisor.",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "Activado para todos los proyectos de este Mac. Cada revisión usa el plan del revisor.",
  "Remove the sample project": "Quitar el proyecto de ejemplo",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "¿Quitar {name} de SpecWithCode? Su carpeta y sus archivos se quedan en el disco.",
  "Build a first feature": "Crea una primera función",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "Tus agentes planifican y construyen una función pequeña y otro modelo la revisa, con tus propios planes.",
  "Try a first feature": "Probar una primera función",
  "Sign in an agent first": "Primero inicia sesión en un agente",
  "Continue your first feature": "Continúa tu primera función",
  "Your sample project is where you left it.": "Tu proyecto de ejemplo está donde lo dejaste.",
  "Open it": "Abrirlo",
  "Dismiss Build a first feature": "Descartar Crea una primera función",
  "First feature guide": "Guía de la primera función",
  "Automatic review is still on for the sample":
    "La revisión automática sigue activada en el ejemplo",
  done: "hecho",
  skipped: "omitido",
  Reviews: "Revisiones",
  "Removed {name}": "Se quitó {name}",
  "Its folder and files stay on disk.": "Su carpeta y sus archivos se quedan en el disco.",
  "The guide could not be updated. Try again.":
    "No se pudo actualizar la guía. Inténtalo de nuevo.",
  "The setting was not saved. Try again.": "El ajuste no se guardó. Inténtalo de nuevo.",
  "The sample project was not removed. Try again.":
    "El proyecto de ejemplo no se quitó. Inténtalo de nuevo.",
  "Could not make the sample project": "No se pudo crear el proyecto de ejemplo",
  "The sample project has no first commit": "El proyecto de ejemplo no tiene un primer commit",
  "The sample project is ready": "El proyecto de ejemplo está listo",
  "It appears in the sidebar once this window catches up.":
    "Aparecerá en la barra lateral cuando esta ventana se actualice.",
  "This connection cannot change the settings of this Mac.":
    "Esta conexión no puede cambiar los ajustes de este Mac.",
  "How much longer work takes with {setting}": "Cuánto más tarda el trabajo con «{setting}»",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "Puede hacer que el trabajo tarde mucho más en terminar: en las mediciones, el trabajo revisado tardó una mediana de 2,6 veces el tiempo del mismo trabajo antes de la revisión (la mitad de las ejecuciones, de 1,6 a 3,6 veces), porque cada ronda de revisión y sus correcciones añaden tiempo.",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "Puede hacer que el trabajo tarde más: cada consulta añade unos 2 minutos. En las mediciones, los hilos que consultaron tardaron unas 1,1 veces el tiempo normal, y 1 de cada 10 tardó 1,4 veces o más.",
  "{count} not done": "{count} sin terminar",
  "Project folder is {count} commit behind {branch}":
    "La carpeta del proyecto está {count} commit por detrás de {branch}",
  "Project folder is {count} commits behind {branch}":
    "La carpeta del proyecto está {count} commits por detrás de {branch}",
  "Last fetched just now.": "Última descarga: ahora mismo.",
  "Last fetched {age} ago.": "Última descarga: hace {age}.",
  "From worktree {name}": "Del worktree {name}",
  "From {branch}": "De {branch}",
  "From {branch}, fetched just now": "De {branch}, descargado ahora mismo",
  "From {branch}, fetched {age} ago": "De {branch}, descargado hace {age}",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "Esta es la copia más reciente del incremento. La copia de la carpeta del proyecto es más antigua o no existe.",
  "This copy's files could not be read on this machine.":
    "No se pudieron leer los archivos de esta copia en esta máquina.",
  "Review stays here: no permitted reviewer on {machine}":
    "La revisión se queda aquí: no hay revisor permitido en {machine}",
  "Review stays here: update SpecWithCode on {machine}":
    "La revisión se queda aquí: actualiza SpecWithCode en {machine}",
  "Close. The code stays in Settings > Machines.": "Cerrar. El código sigue en Ajustes > Máquinas.",
  "Waiting for {machine}": "Esperando a {machine}",
  "Waiting for machines to allow this device":
    "Esperando a que las máquinas permitan este dispositivo",
  "Waiting to join": "Esperando para unirse",
  "Sign in or switch account": "Iniciar sesión o cambiar de cuenta",
  "Reinstall or update": "Reinstalar o actualizar",
  "Pick command": "Elegir comando",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "El inicio de sesión parece caducado o ausente. Vuelve a iniciar sesión, con esta cuenta u otra.",
  "The install looks broken. Reinstall or update it, then check again.":
    "La instalación parece dañada. Reinstala o actualiza y vuelve a comprobar.",
  "The command could not be started. Pick the command to run, or reinstall.":
    "No se pudo iniciar el comando. Elige el comando que se ejecuta o reinstala.",
  "Checked at {time}. Still not working.": "Comprobado a las {time}. Sigue sin funcionar.",
  "Checked at {time}.": "Comprobado a las {time}.",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "Esta carpeta pertenece a una sesión de terminal y desaparece al cerrarla. La app vuelve a buscar el comando en la próxima comprobación.",
  Pending: "Pendiente",
  "Held on {machine}": "Retenido en {machine}",
  "Waiting for confirmation": "Esperando confirmación",
  Resumed: "Reanudado",
  "Resumed on {machine}": "Reanudado en {machine}",
  "Ready on {machine}": "Listo en {machine}",
  Stayed: "Se quedó",
  "Not held yet": "Aún no retenido",
  "Paused on {machine}, not sent yet": "En pausa en {machine}, aún no enviado",
  "{machine} has not answered yet": "{machine} aún no ha respondido",
  "Sent at {time}. {machine} has not answered yet":
    "Enviado a las {time}. {machine} aún no ha respondido",
  "Its interrupted run continues there": "Su ejecución interrumpida continúa allí",
  "Idle. Installed on {machine}; nothing started":
    "Inactivo. Instalado en {machine}; no se inició nada",
  "It stays on {machine}": "Se queda en {machine}",
  "{target} did not accept it. It runs on {source} again":
    "{target} no lo aceptó. Vuelve a ejecutarse en {source}",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "Las máquinas con la misma cuenta o con uso desconocido nunca se eligen automáticamente, y no se usa ninguna otra pista.",
  "{track} track is out on every machine": "La pista {track} está agotada en todas las máquinas",
  "1 thread stays on {machine}. Nothing moves.": "1 hilo se queda en {machine}. No se mueve nada.",
  "{n} threads stay on {machine}. Nothing moves.":
    "{n} hilos se quedan en {machine}. No se mueve nada.",
  "Next reset: {machine} at {time}": "Próximo reinicio: {machine} a las {time}",
  "Checked again then.": "Se vuelve a comprobar entonces.",
  "Reset unknown": "Reinicio desconocido",
  "No eligible sign-in reports when it resets.":
    "Ningún inicio de sesión apto indica cuándo se reinicia.",
  "Threads finished": "Hilos terminados",
  Wait: "Esperar",
  "Open on {machine}": "Abrir en {machine}",
  "Resume here": "Reanudar aquí",
  "It is being sent now, so it was not released. Nothing changed.":
    "Se está enviando ahora, así que no se liberó. No cambió nada.",
  "Hand off progress": "Progreso del traspaso",
  "This machine keeps no record of that hand off any more.":
    "Esta máquina ya no conserva ningún registro de ese traspaso.",
  "All {n} on {machine}": "Los {n} en {machine}",
  "{f} of {n} finished": "{f} de {n} terminados",
  "{f} of {n} finished: {counts}": "{f} de {n} terminados: {counts}",
  "{track} track out of tokens on {machine}": "La pista {track} se quedó sin tokens en {machine}",
  "Out of tokens on {machine}": "Sin tokens en {machine}",
  "You asked to hand off": "Pediste el traspaso",
  "You asked to continue on {machine}": "Pediste continuar en {machine}",
  "You asked to hand off to {machine}": "Pediste el traspaso a {machine}",
  "Hand off “{project}”": "Traspasar «{project}»",
  "Hand off “{project}” to {machine}": "Traspasar «{project}» a {machine}",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "Esperar no es fallar. {source} no ejecuta ninguno de estos hilos mientras {target} no haya respondido.",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "Listo significa instalado e inactivo: nada se inicia en {machine} hasta que escribas.",
  "{n} resumed": "{n} reanudados",
  "{n} ready": "{n} listos",
  "{n} stayed": "{n} se quedaron",
  "{n} failed": "{n} fallidos",
  "Hand off work from {machine}": "Traspasar trabajo desde {machine}",
  "Scope: {project}": "Alcance: {project}",
  "Scope: every project on {machine}": "Alcance: todos los proyectos de {machine}",
  "Handing off…": "Traspasando…",
  "Nothing can go": "Nada puede irse",
  "Hand off to {machine}": "Traspasar a {machine}",
  "Hand off": "Traspasar",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "Marca lo que se va. Continúa en la máquina que elijas. Lo que no puede irse se queda aquí, intacto, con su motivo.",
  "Hand off to": "Traspasar a",
  "Running ({n})": "En ejecución ({n})",
  "Running threads": "Hilos en ejecución",
  Goes: "Se va",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} termina este traspaso por sí sola. Puedes cerrar esto.",
  "This machine can't hand threads off yet.": "Esta máquina aún no puede traspasar hilos.",
  "Hand off work to another machine": "Traspasar trabajo a otra máquina",
  "Hand off every project on this machine": "Traspasar todos los proyectos de esta máquina",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} ya no conserva todos los hilos de este traspaso, así que esta lista no está completa.",
  "Show hand off progress": "Ver el progreso del traspaso",
  "Nothing in {project} on {machine} can go.": "Nada en {project} en {machine} puede irse.",
  "Nothing here can go.": "Nada de aquí puede irse.",
  "Waiting for your next message ({n})": "Esperando tu próximo mensaje ({n})",
  "Waiting for your next message": "Esperando tu próximo mensaje",
  "Stays ({n})": "Se queda ({n})",
  "Stays here": "Se queda aquí",
  "Answer it first": "Respóndelo primero",
  "The personal assistant stays on this machine.":
    "El asistente personal se queda en esta máquina.",
  "Its queued messages do not travel in a hand off by hand yet.":
    "Sus mensajes en cola aún no viajan en un traspaso manual.",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "Hasta {n} hilos van en un traspaso. Traspasa el resto después.",
  "{provider} sign-in expired on {machine}": "La sesión de {provider} en {machine} caducó",
  "{provider} sign-in expired": "La sesión de {provider} caducó",
  "{from} can start work on {to}": "{from} puede empezar trabajo en {to}",
  "{from} can't start work on {to}": "{from} no puede empezar trabajo en {to}",
  "Allow it on {there} in Settings > Machines": "Permítelo en {there} en Ajustes > Máquinas",
  "Set up {here} to start work on {there}": "Configurar {here} para empezar trabajo en {there}",
  "Change what {here} may do on {there}": "Cambiar lo que {here} puede hacer en {there}",
  "Only on {machine}": "Solo en {machine}",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} puede empezar trabajo en {here}: los agentes de {there} pueden iniciar hilos en los proyectos de {here}. Detener rechaza el trabajo nuevo al instante; los hilos que ya ejecuta se detienen 2 minutos después. {here} puede empezar trabajo en {there}: los agentes de {here} pueden iniciar hilos allí, hasta el acceso que {there} permita.",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "Solo {machineLabel} puede permitirlo. En {machineLabel}, abre Ajustes > Máquinas y busca la tarjeta de {hereLabel}: si ofrece Conectar, conéctala primero y luego elige Permitir… allí.",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "Aún sin configurar. Paso 1: añade {machineLabel} para que el servidor de {hereLabel} pueda llegar a él. Paso 2: Permitir.",
  "Its app": "Su app",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "Cuando la app de ese equipo abra este, pedirá un código una vez: el código aparece allí y lo escribes aquí.",
  Column: "Columnas",
  "Runs as administrator on {host}": "Se ejecuta como administrador en {host}",
  "Changes system settings: {items}": "Cambia ajustes del sistema: {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "Un diálogo local de contraseña en {host} autenticará sudo. La app, el servidor y los registros de SpecWithCode nunca la ven.",
  "Open in Terminal": "Abrir en Terminal",
  "Waiting for your password on {host}": "Esperando tu contraseña en {host}",
  "Enter the password on {host}'s screen": "Escribe la contraseña en la pantalla de {host}",
  "Password not given. Nothing has run.": "No se dio la contraseña. No se ha ejecutado nada.",
  "Nobody answered on {host}. Nothing has run.":
    "Nadie respondió en {host}. No se ha ejecutado nada.",
  "Password not accepted. Nothing has run.": "Contraseña no aceptada. No se ha ejecutado nada.",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "Esto necesita una contraseña de administrador. Ejecútalo en un terminal en {host}.",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "Abierto en Terminal en {host}. La salida se queda allí. Terminal tiene su propio interruptor de Acceso total al disco, aparte del de SpecWithCode.",
  "This command is asking for an administrator password.":
    "Este comando pide una contraseña de administrador.",
  "Run again with the Mac's prompt": "Ejecutar de nuevo con el aviso del Mac",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "macOS bloqueó un archivo protegido. {app} no tiene Acceso total al disco en {host}. Activarlo quizá no desbloquee este archivo.",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "macOS bloqueó este archivo incluso para un administrador. Algunos archivos del sistema los protege el propio macOS.",
  "macOS blocked a protected file.": "macOS bloqueó un archivo protegido.",
  "Computer use": "Uso del ordenador",
  "In-app browser": "Navegador integrado",
  Simulators: "Simuladores",
  "Agents use your signed-in Chrome, through the extension.":
    "Los agentes usan tu Chrome con sesión iniciada, a través de la extensión.",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "Los agentes ven la pantalla, hacen clic y escriben en apps de Mac. Solo en Mac.",
  "A browser inside the app for testing sites and screenshots.":
    "Un navegador dentro de la app para probar sitios y hacer capturas.",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "Simulador de iOS y emulador de Android. Necesitan Xcode o Android Studio.",
  "Chrome settings": "Ajustes de Chrome",
  Paired: "Vinculado",
  "Needs setup": "Falta configurar",
  "Mac only": "Solo Mac",
  "Built into SpecWithCode": "Integrado en SpecWithCode",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "Forman parte de la app. Nunca se añaden como servidores MCP, por eso no están en la lista de abajo.",
  "Web address": "Dirección web",
  "Program on this machine": "Programa en este equipo",
  "Web address (SSE)": "Dirección web (SSE)",
  "Unknown kind": "Tipo desconocido",
  "{tool}: from the {plugin} plugin": "{tool}: del plugin {plugin}",
  "{tool}: only in the folder {folder}": "{tool}: solo en la carpeta {folder}",
  "{tool}: from this project's folder": "{tool}: de la carpeta de este proyecto",
  "No MCP servers on {machine} yet": "Aún no hay servidores MCP en {machine}",
  "Turn it on in {tool}.": "Actívalo en {tool}.",
  "Search servers": "Buscar servidores",
  "No server matches the search.": "Ningún servidor coincide con la búsqueda.",
  "AI tools that have it": "Herramientas de IA que lo tienen",
  "{tool}, off": "{tool}, desactivado",
  "{tool}, broken entry": "{tool}, entrada defectuosa",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "Los servidores MCP dan a tus agentes herramientas extra, como Higgsfield para vídeo o Linear para incidencias.",
  "Your servers on {machine}": "Tus servidores en {machine}",
  "Compare by AI tool": "Comparar por herramienta de IA",
  "Enter details by hand": "Introducir los datos a mano",
  Undone: "Deshecho",
  "Turned off": "Desactivado",
  "Turned on": "Activado",
  Removed: "Eliminado",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "No se pudieron leer algunos archivos de configuración, así que la lista puede estar incompleta. «Comparar por herramienta de IA» muestra cuáles.",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "SpecWithCode lee los archivos de configuración de cada herramienta en {machine}. No puede saber si un servidor tiene la sesión iniciada o está en marcha.",
  "Scanned {when}.": "Analizado: {when}.",
  "No MCP servers yet.": "Aún no hay servidores MCP.",
  "Where is the code?": "¿Dónde está el código?",
  "Open SpecWithCode on {device}.": "Abre SpecWithCode en {device}.",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "El código para {machine} está en la parte superior de la pantalla, bajo «Allow this phone».",
  "Check that it also shows ID {id}.": "Comprueba que también muestre ID {id}.",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "En {device}, abre un chat de {machine} en SpecWithCode. El código está ahí.",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "¿No hay código? Actualiza SpecWithCode en {device} y vuelve a abrirlo.",
  "Open SpecWithCode on the device that is asking.":
    "Abre SpecWithCode en el dispositivo que pide acceso.",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "En el dispositivo que pide acceso, abre un chat de {machine} en SpecWithCode. El código está ahí.",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "¿No hay código? Actualiza SpecWithCode en ese dispositivo y vuelve a abrirlo.",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "El código para {machine} está en una tarjeta de la app y en Ajustes > Máquinas, en «Esperando para unirse».",
  "The code is shown where it lists {machine} as waiting for approval.":
    "El código aparece donde {machine} figura como en espera de aprobación.",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "Cada dispositivo muestra su código donde {machine} figura como en espera de aprobación. En un iPhone, mira en la parte superior de la pantalla o en un chat de {machine}.",
  "Later hides it in every window of this machine.":
    "«Más tarde» lo oculta en todas las ventanas de esta máquina.",
  // Quick guides on Overview.
  "Plan an increment": "Planifica un incremento",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "Abre el tablero del proyecto y configura SpecWeave si hace falta. Pide al coordinador que planifique una función. El incremento recoge el objetivo, los criterios y las tareas.",
  "Follow it on the Board": "Sigue el avance en el tablero",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "Abre la tarjeta para ver la especificación y el avance. Consulta los criterios de aceptación para saber qué se ha verificado.",
  "Read the evidence": "Revisa las pruebas",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "Antes de publicar, abre la tarjeta terminada y lee los resultados de las pruebas y los comentarios de revisión.",
  Artifacts: "Artefactos",
  "Create an artifact": "Crea un artefacto",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "Los artefactos son resultados del proyecto, como informes, hojas de cálculo, documentos y pizarras. Pídeselo a un agente o usa Nuevo en Artefactos.",
  "Open it from Artifacts": "Ábrelo desde Artefactos",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "Selecciona el archivo en Artefactos del proyecto o ábrelo desde la tarjeta que comparte el agente en un hilo.",
  "Edit where supported": "Edita cuando sea posible",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "Edita hojas, documentos y pizarras en sus editores. Pulsa Guardar si aparece. Si solo hay vista previa, cambia el archivo fuente o pide al agente que lo revise.",
  "Multiple machines": "Varios equipos",
  "Join a machine": "Vincula un equipo",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "En el equipo nuevo, inicia sesión en Connect y elige a qué equipo unirte. Introduce allí el código que muestra el nuevo. En el nuevo, revisa el acceso y pulsa Permitir.",
  "Sync project files": "Sincroniza los archivos",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "En el menú de equipos del proyecto, usa {sync} para actualizar copias o {add} si falta el proyecto en el destino. Revisa los cambios antes de confirmar.",
  "Hand off unfinished work": "Transfiere el trabajo pendiente",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "En el equipo de origen, abre la transferencia con /away. Elige el destino y revisa los hilos antes de confirmar. Sigue su progreso en la ventana de transferencia.",
  "Quick guides": "Guías rápidas",
};
