import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInEs: PhraseCatalog = {
  "Preparing link…": "Preparando el enlace…",
  "Approval link ready": "Enlace de autorización listo",
  "Back to server list": "Volver a la lista de servidores",
  "The sign-in stopped on {machine}. Start again.":
    "El inicio de sesión se detuvo en {machine}. Vuelve a empezar.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} dejó de responder. Vuelve a comprobar el inicio de sesión cuando esté disponible.",
  "Address the browser showed after approving": "Dirección que mostró el navegador tras aprobar",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "Tras aprobar, la página vuelve a {machine}. Si no carga, copia su dirección de la barra de direcciones y pégala aquí.",
  "Checked at {time}": "Comprobado a las {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "Para comprobar el inicio de sesión hace falta permiso para cambiar la configuración en {machine}.",
  "Checking sign-in…": "Comprobando el inicio de sesión…",
  "Checking the sign-in on {machine}…": "Comprobando el inicio de sesión en {machine}…",
  "Could not check": "No se pudo comprobar",
  "Could not open the link. Copy it into your browser.":
    "No se pudo abrir el enlace. Cópialo en tu navegador.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "Cada herramienta de IA inicia sesión por su cuenta en un servidor con dirección web. La comprobación pregunta a Claude Code y Codex en {machine}; cada inicio de sesión queda en esa herramienta.",
  "No sign-in needed": "No requiere inicio de sesión",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "En un terminal de {machine}, ejecuta copilot y luego /mcp auth {name}. Déjalo abierto hasta que el navegador confirme el inicio de sesión.",
  "Sign-in did not finish": "No se completó el inicio de sesión",
  "Try again": "Volver a intentar",
  "Not checked. Sign in from the tool: {command}":
    "Sin comprobar. Inicia sesión desde la herramienta: {command}",
  "Open link": "Abrir enlace",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "Abre esta página y aprueba. El inicio de sesión se guarda solo en {tool} en {machine}.",
  "Starting {tool}'s sign-in on {machine}…":
    "Iniciando el inicio de sesión de {tool} en {machine}…",
  "The server does not ask this tool to sign in.":
    "El servidor no pide a esta herramienta que inicie sesión.",
  "The tool could not be asked. See the reason.":
    "No se pudo consultar a la herramienta. Mira el motivo.",
  "The tool did not report a sign-in for this server.":
    "La herramienta no informó de un inicio de sesión para este servidor.",
  "The tool has no sign-in for this server yet.":
    "La herramienta aún no ha iniciado sesión en este servidor.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "La herramienta tiene un inicio de sesión para este servidor. Si el servidor lo rechaza, vuelve a iniciar sesión.",
  "The tool sends a key from its config instead of signing in.":
    "La herramienta envía una clave de su configuración en lugar de iniciar sesión.",
  "This address may imitate another site. Check {host} before you sign in.":
    "Esta dirección podría imitar otro sitio. Comprueba {host} antes de iniciar sesión.",
  "Update Persi on {machine} to check sign-in from here.":
    "Actualiza Persi en {machine} para comprobar el inicio de sesión desde aquí.",
  "Uses a key": "Usa una clave",
  "{tool} on {machine} is signed in to {name}.":
    "{tool} en {machine} ha iniciado sesión en {name}.",
  "{tool} sign-in to {name}": "Inicio de sesión de {tool} en {name}",
};
