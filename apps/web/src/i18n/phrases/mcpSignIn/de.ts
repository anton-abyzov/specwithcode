import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInDe: PhraseCatalog = {
  "Preparing link…": "Link wird vorbereitet…",
  "Approval link ready": "Link zur Freigabe bereit",
  "Back to server list": "Zurück zur Serverliste",
  "The sign-in stopped on {machine}. Start again.":
    "Die Anmeldung auf {machine} wurde beendet. Starten Sie neu.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} antwortet nicht mehr. Prüfen Sie die Anmeldung erneut, sobald es wieder erreichbar ist.",
  "Address the browser showed after approving":
    "Adresse, die der Browser nach dem Bestätigen zeigte",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "Nach dem Bestätigen kehrt die Seite zu {machine} zurück. Lädt sie dort nicht, kopiere ihre Adresse aus der Adressleiste und füge sie hier ein.",
  "Checked at {time}": "Geprüft um {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "Zum Prüfen der Anmeldung brauchst du die Berechtigung, Einstellungen auf {machine} zu ändern.",
  "Checking sign-in…": "Anmeldung wird geprüft…",
  "Checking the sign-in on {machine}…": "Anmeldung auf {machine} wird geprüft…",
  "Could not check": "Prüfung nicht möglich",
  "Could not open the link. Copy it into your browser.":
    "Der Link ließ sich nicht öffnen. Kopiere ihn in deinen Browser.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "Jedes KI-Tool meldet sich selbst bei einem Server mit Webadresse an. Die Prüfung fragt Claude Code und Codex auf {machine}; jede Anmeldung bleibt in diesem Tool.",
  "No sign-in needed": "Keine Anmeldung nötig",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "Führen Sie in einem Terminal auf {machine} copilot und dann /mcp auth {name} aus. Lassen Sie es geöffnet, bis der Browser die Anmeldung bestätigt.",
  "Sign-in did not finish": "Anmeldung nicht abgeschlossen",
  "Try again": "Erneut versuchen",
  "Not checked. Sign in from the tool: {command}":
    "Nicht geprüft. Melde dich im Tool an: {command}",
  "Open link": "Link öffnen",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "Öffne diese Seite und bestätige. Die Anmeldung wird nur in {tool} auf {machine} gespeichert.",
  "Starting {tool}'s sign-in on {machine}…": "Anmeldung von {tool} auf {machine} wird gestartet…",
  "The server does not ask this tool to sign in.":
    "Der Server verlangt von diesem Tool keine Anmeldung.",
  "The tool could not be asked. See the reason.":
    "Das Tool konnte nicht gefragt werden. Sieh dir den Grund an.",
  "The tool did not report a sign-in for this server.":
    "Das Tool meldete keine Anmeldung für diesen Server.",
  "The tool has no sign-in for this server yet.":
    "Das Tool hat noch keine Anmeldung für diesen Server.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "Das Tool hat eine Anmeldung für diesen Server. Lehnt der Server sie ab, melde dich erneut an.",
  "The tool sends a key from its config instead of signing in.":
    "Das Tool sendet einen Schlüssel aus seiner Konfiguration, statt sich anzumelden.",
  "This address may imitate another site. Check {host} before you sign in.":
    "Diese Adresse könnte eine andere Website nachahmen. Prüfe {host}, bevor du dich anmeldest.",
  "Update Persi on {machine} to check sign-in from here.":
    "Aktualisiere Persi auf {machine}, um die Anmeldung von hier zu prüfen.",
  "Uses a key": "Nutzt einen Schlüssel",
  "{tool} on {machine} is signed in to {name}.": "{tool} auf {machine} ist bei {name} angemeldet.",
  "{tool} sign-in to {name}": "Anmeldung von {tool} bei {name}",
};
