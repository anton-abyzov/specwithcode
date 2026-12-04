import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddEs: PhraseCatalog = {
  "The machine did not confirm the change.": "El equipo no confirmó el cambio.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "Usa un nombre que empiece por una letra: letras, dígitos, - y _.",
  "Tick at least one tool.": "Marca al menos una herramienta.",
  "Fill in {key} first.": "Rellena {key} primero.",
  "The machine did not show the change.": "El equipo no mostró el cambio.",
  "Add a server": "Añadir un servidor",
  "Add {server}": "Añadir {server}",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "Pega lo que te da la página de instalación del servidor: una dirección web, un comando o un bloque de configuración.",
  "Web address, command or settings block": "Dirección web, comando o bloque de configuración",
  "Popular servers": "Servidores populares",
  "What will be added": "Qué se añadirá",
  Kind: "Tipo",
  Address: "Dirección",
  "In each tool, if the server asks for it.": "En cada herramienta, si el servidor lo pide.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "Esto es un programa. Se ejecutará en cada equipo que marques, con los permisos de tu cuenta.",
  "Which AI tools get it": "Qué herramientas de IA lo reciben",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode no puede añadir direcciones web a {tool}",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "Cada herramienta mantiene su propia lista. Un hilo ve este servidor cuando la herramienta en la que se ejecuta está marcada. Los hilos de Grok Build leen la lista de Claude Code.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Otras herramientas de IA, como Cursor o Gemini CLI, aparecen aquí una vez instaladas en {machine}.",
  Where: "Dónde",
  "Also add on": "Añadir también en",
  "This overlaps with something built in": "Esto se solapa con algo integrado",
  "Open {page}: {tool}": "Abrir {page}: {tool}",
  "Add anyway": "Añadir de todos modos",
  "Checking {machine}…": "Comprobando {machine}…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "No se escribe nada hasta que guardes. Se guarda una copia de seguridad, así que puedes deshacerlo.",
  "Cannot be added on {machine}": "No se puede añadir en {machine}",
  "Not added": "No añadido",
  "Where it was added": "Dónde se añadió",
  "One step left: sign in once in each tool":
    "Falta un paso: inicia sesión una vez en cada herramienta",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "Si {server} pide iniciar sesión, hazlo una vez en cada herramienta. SpecWithCode no puede ver si has iniciado sesión, así que no lo supone.",
  "In a terminal on {machine}, run": "En una terminal de {machine}, ejecuta",
  "Tools pick the change up when they next start.":
    "Las herramientas aplican el cambio la próxima vez que se inicien.",
  "This sign-in cannot change files on {machine}":
    "Este inicio de sesión no puede cambiar archivos en {machine}",
  "Update SpecWithCode on {machine} to add servers from here.":
    "Actualiza SpecWithCode en {machine} para añadir servidores desde aquí.",
  "None of the ticked AI tools is installed on {machine}.":
    "Ninguna de las herramientas de IA marcadas está instalada en {machine}.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "Una herramienta de {machine} ya tiene un servidor llamado {name}. Se omitirá {machine}. Cambia el nombre de este o quita aquel para incluir ese equipo.",
  "Agents here already browse and click in your signed-in Chrome.":
    "Aquí los agentes ya navegan y hacen clic en tu Chrome con la sesión iniciada.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "Este servidor añade las herramientas para desarrolladores de Chrome, como las trazas de rendimiento y los registros de red.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "Aquí los agentes ya abren páginas, hacen clic y toman capturas de pantalla en el navegador integrado.",
  "This server adds a separate browser that it starts itself.":
    "Este servidor añade un navegador aparte que él mismo inicia.",
  "Agents here already see the screen, click and type in Mac apps.":
    "Aquí los agentes ya ven la pantalla, hacen clic y escriben en las apps de Mac.",
  "This server adds its own way of controlling the screen.":
    "Este servidor añade su propia forma de controlar la pantalla.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "Aquí los agentes ya abren el iOS Simulator y el Android Emulator.",
  "This server adds its own simulator commands.":
    "Este servidor añade sus propios comandos de simulador.",
  "On {machine} only.": "Solo en {machine}.",
  "Save on {machines}": "Guardar en {machines}",
  "This is not a web address, a command or a settings block.":
    "Esto no es una dirección web, un comando ni un bloque de configuración.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "Este es un servidor SSE. SpecWithCode añade direcciones web que usan streamable HTTP; pide esa dirección al proveedor.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "La ruta del programa {command} es relativa, así que no sería el mismo archivo para todas las herramientas. Usa la ruta completa.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode no puede trasladar la opción {flag} de {cli} a otras herramientas. Quítala o usa «Introducir los datos a mano».",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Este comando usa {feature}, algo que un archivo de configuración no puede contener. Pega el comando simple que inicia el servidor.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode lee líneas «{cli} mcp add …». Esta es «{cli} mcp {verb}».",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "El ajuste «{key}» solo funciona en la herramienta para la que se escribió este bloque, así que SpecWithCode no puede añadirlo a las demás. Quítalo o usa «Introducir los datos a mano».",
  "This block has {count} servers. Paste one at a time.":
    "Este bloque tiene {count} servidores. Pégalos de uno en uno.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "Imágenes y vídeo. Inicio de sesión en el navegador; usa tus créditos de Higgsfield.",
  "In the browser, after you add it. No key to paste.":
    "En el navegador, después de añadirlo. No hay que pegar ninguna clave.",
  "Generations use your Higgsfield credits at the standard rates.":
    "Las generaciones usan tus créditos de Higgsfield a las tarifas estándar.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Incidencias, pull requests y búsqueda de código. Requiere un token de acceso personal.",
  "With a GitHub personal access token, pasted below.":
    "Con un token de acceso personal de GitHub, pegado abajo.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "Las guías del propio GitHub para Claude Code y Codex usan un token de acceso personal.",
  "GitHub personal access token": "Token de acceso personal de GitHub",
  "Issues and projects. Browser sign-in.":
    "Incidencias y proyectos. Inicio de sesión en el navegador.",
  "Pages and databases. Browser sign-in.":
    "Páginas y bases de datos. Inicio de sesión en el navegador.",
  "Only members of a workspace can connect; guests are refused.":
    "Solo los miembros de un workspace pueden conectarse; a los invitados se les deniega.",
  "Errors and traces. Browser sign-in.": "Errores y trazas. Inicio de sesión en el navegador.",
  "Current library docs. No sign-in.": "Documentación actual de bibliotecas. Sin inicio de sesión.",
  "None needed. An API key from Context7 raises the limits.":
    "No hace falta. Una clave de API de Context7 aumenta los límites.",
  "Designs and components. Browser sign-in.":
    "Diseños y componentes. Inicio de sesión en el navegador.",
  "How many calls you get depends on your Figma plan and seat.":
    "El número de llamadas que tienes depende de tu plan y tu puesto de Figma.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma solo admite las herramientas de IA de su propia lista, como Claude Code y Cursor.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine} ejecuta una versión que no puede mostrarte un cambio antes de escribirlo. Tras la actualización, esta página muestra el cuadro para añadir.",
  "Pick one below, or paste what the server's setup page gives you.":
    "Elige uno abajo o pega lo que te da la página de instalación del servidor.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} abre una ventana del navegador para iniciar sesión. SpecWithCode no puede ver si has iniciado sesión, así que no lo supone.",
  "{machine} did not answer": "{machine} no respondió",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "Inicio de sesión",
  "a server": "un servidor",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "La ruta {path} es relativa, así que cada herramienta la buscaría en una carpeta distinta. Usa la ruta completa.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "El argumento {argument} usa una variable del shell, que un archivo de configuración no puede contener. Pon el valor real en su lugar.",
  "This block turns the server off. Remove “{key}” to add it.":
    "Este bloque desactiva el servidor. Quita «{key}» para añadirlo.",
  "This command has a quote that is never closed. Paste the whole command.":
    "Este comando tiene una comilla que nunca se cierra. Pega el comando completo.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Este comando ejecuta otro comando dentro de él, algo que un archivo de ajustes no puede guardar. Pega el comando simple que inicia el servidor.",
};
