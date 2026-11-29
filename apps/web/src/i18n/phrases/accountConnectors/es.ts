import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsEs: PhraseCatalog = {
  "From your claude.ai account ({machine})": "De tu cuenta de claude.ai ({machine})",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them at claude.ai > Settings > Connectors. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "Claude Code en {machine} los recibe de la cuenta de claude.ai en la que ha iniciado sesión. Añádelos o quítalos en claude.ai > Configuración > Conectores. Solo los hilos de Claude Code en {machine} los usan; otro equipo puede tener la sesión iniciada en otra cuenta.",
  "Not responding": "No responde",
  "Checking {machine}…": "Comprobando {machine}…",
  "Claude Code on {machine} did not answer.": "Claude Code en {machine} no respondió.",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "Claude Code en {machine} no ha iniciado sesión en claude.ai.",
  "Update SpecWithCode on {machine} to see its claude.ai connectors.":
    "Actualiza SpecWithCode en {machine} para ver sus conectores de claude.ai.",
  "This claude.ai account has no connectors.": "Esta cuenta de claude.ai no tiene conectores.",
  "As reported by Claude Code on {machine}, {time}": "Según Claude Code en {machine}, {time}",
  "Sign in once": "Inicia sesión una vez",
  "Run it in a terminal on {machine}": "Ejecútalo en un terminal en {machine}",
  "Sign in from Claude Code on {machine}: /mcp":
    "Inicia sesión desde Claude Code en {machine}: /mcp",
  "Copy command: {name}": "Copiar comando: {name}",
  "Your sign-in cannot read the tools on {machine}.":
    "Tu inicio de sesión no puede leer las herramientas de {machine}.",
  "Connectors: {count}. Need sign-in: {waiting}.":
    "Conectores: {count}. Requieren inicio de sesión: {waiting}.",
  "Check connectors": "Comprobar conectores",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "Al comprobar se pregunta a Claude Code en {machine}, que contacta con cada uno de sus servidores.",
};
