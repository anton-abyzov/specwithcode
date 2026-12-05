import type { PhraseCatalog } from "../phrases";
import { syncDe } from "./sync/de";
import { handoffDe } from "./handoff/de";
import { iphoneDe } from "./iphone/de";
import { machineLabelsDe } from "./machineLabels/de";
import { actionMachineDe } from "./actionMachine/de";
import { coordinatorMessagesDe } from "./coordinatorMessages/de";
import { providerSignInDe } from "./providerSignIn/de";
import { limitHopsDe } from "./limitHops/de";
import { installedPagesDe } from "./installedPages/de";
import { guidedTourDe } from "./guidedTour/de";
import { helperChatsDe } from "./helperChats/de";
import { skillInstallScopeDe } from "./skillInstallScope/de";
import { accountConnectorsDe } from "./accountConnectors/de";
import { mcpSignInDe } from "./mcpSignIn/de";
import { deviceStepsDe } from "./deviceSteps/de";
import { previewUnreachableDe } from "./previewUnreachable/de";
import { guidedAddDe } from "./guidedAdd/de";
import { starNoticeDe } from "./starNotice/de";
import { featureLoadDe } from "./featureLoad/de";

/** German Settings titles and labels, informal "du", as in the message catalog. */
export const de: PhraseCatalog = {
  ...syncDe,
  ...skillInstallScopeDe,
  ...accountConnectorsDe,
  ...mcpSignInDe,
  ...deviceStepsDe,
  ...previewUnreachableDe,
  ...guidedAddDe,
  ...starNoticeDe,
  ...featureLoadDe,
  ...handoffDe,
  ...iphoneDe,
  ...machineLabelsDe,
  ...actionMachineDe,
  ...coordinatorMessagesDe,
  ...providerSignInDe,
  ...limitHopsDe,
  ...installedPagesDe,
  ...guidedTourDe,
  ...helperChatsDe,
  About: "Über",
  "Accent color": "Akzentfarbe",
  Account: "Konto",
  "Account name": "Kontoname",
  "Accounts & integrations": "Konten & Integrationen",
  Actions: "Aktionen",
  "Add a device with a code": "Gerät mit einem Code hinzufügen",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "Füge dieses Projekt auf einer anderen Maschine hinzu. Jede Maschine führt ihren eigenen Koordinator aus.",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "Mache dieses Projekt und dasselbe Projekt auf einer anderen Maschine zu einem Projekt. Jede Maschine behält ihren eigenen Koordinator.",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "Update nötig: Diese Maschine läuft mit einer Version aus der Zeit, bevor jede Maschine ihren eigenen Koordinator hatte.",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "Wähle {project} auf einer anderen Maschine. Es tritt diesem Projekt bei und behält seinen eigenen Koordinator.",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "Wähle {project} auf einer anderen Maschine. Durch das Verknüpfen werden sie ein Projekt; jede Maschine behält ihren eigenen Koordinator.",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} ist dem Projekt beigetreten; versuche es erneut, um es auf {kept} fertig einzutragen.",
  "Runs its own coordinator for this project.":
    "Führt einen eigenen Koordinator für dieses Projekt aus.",
  "Update SpecWithCode on {machine} to link projects.":
    "Aktualisiere SpecWithCode auf {machine}, um Projekte zu verknüpfen.",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "Nutze diesen Rechner im Browser eines Telefons oder eines anderen Computers, auch wenn SpecWithCode Connect aus ist oder nicht erreichbar ist. Die SpecWithCode-App, die mit demselben Connect-Konto angemeldet ist, braucht keinen Code.",
  "Add a device": "Gerät hinzufügen",
  "Add a machine": "Rechner hinzufügen",
  "Add project starts in": "Projekt hinzufügen beginnt in",
  Advanced: "Erweitert",
  "Advanced connections": "Erweiterte Verbindungen",
  "Adversarial review": "Kritisches Review",
  "Agent browser access": "Browserzugriff für Agenten",
  "Agent computer access": "Computerzugriff für Agenten",
  "Agent device access": "Gerätezugriff für Agenten",
  "Agent installation": "Agenteninstallation",
  "Agent instructions": "Anweisungen für Agenten",
  Agents: "Agenten",
  "Agents are paused": "Agenten sind pausiert",
  "Alert when a thread needs you": "Benachrichtigen, wenn ein Thread dich braucht",
  "Also back up syncs to the repository's remote":
    "Synchronisierungen auch im Remote des Repositorys sichern",
  "Also served by": "Auch bereitgestellt von",
  "Also treat these as secrets": "Auch diese als Geheimnisse behandeln",
  App: "App",
  "App folder": "App-Ordner",
  "App folder size": "Größe des App-Ordners",
  Appearance: "Darstellung",
  Archive: "Archiv",
  "Archive confirmation": "Bestätigung beim Archivieren",
  "Archive inactive chats": "Inaktive Chats archivieren",
  "Archived threads": "Archivierte Threads",
  Arguments: "Argumente",
  "Artifacts and logs": "Artefakte und Logs",
  Assistant: "Assistent",
  "Authorized clients": "Autorisierte Clients",
  "Auto model routing": "Automatische Modellwahl",
  "Auto-resolve verified merged threads": "Geprüfte gemergte Threads automatisch abschließen",
  "Auto-resume limited threads": "Limitierte Threads automatisch fortsetzen",
  "Auto-show floating preview": "Schwebende Vorschau automatisch zeigen",
  "Automatic worktree cleanup": "Automatische Worktree-Bereinigung",
  "Background activity": "Hintergrundaktivität",
  Behavior: "Verhalten",
  "Binary path": "Pfad zur Binärdatei",
  "Bitbucket credentials": "Bitbucket-Zugangsdaten",
  "Branch naming instructions": "Regeln für Branch-Namen",
  "Branch prefix": "Branch-Präfix",
  Browser: "Browser",
  "Browser profile for agents": "Browserprofil für Agenten",
  "Browser profiles": "Browserprofile",
  "Browser recording frame rate": "Bildrate der Browseraufnahmen",
  "CODEX_HOME path": "CODEX_HOME-Pfad",
  "Capture animations": "Aufnahme-Animationen",
  "Capture flash": "Aufnahme-Blitz",
  "Capture shortcut": "Tastenkürzel für Aufnahmen",
  "Capture sound": "Aufnahme-Ton",
  "Chat history": "Chatverlauf",
  "Chat width": "Chatbreite",
  "ChatGPT account": "ChatGPT-Konto",
  "Check for updates automatically": "Automatisch nach Updates suchen",
  Checkouts: "Checkouts",
  Chrome: "Chrome",
  "Chrome for agents": "Chrome für Agenten",
  "Claude in Chrome (optional)": "Claude in Chrome (optional)",
  "Claude workflow mode": "Claude-Workflow-Modus",
  "Claude workflows": "Claude-Workflows",
  "Code & machines": "Code & Rechner",
  "Code font": "Code-Schrift",
  "Codex runtime": "Codex-Laufzeit",
  "Collapse composer on scroll": "Eingabefeld beim Scrollen einklappen",
  "Color scheme": "Farbschema",
  "Colors & themes": "Farben & Designs",
  "Compact archived chats": "Archivierte Chats komprimieren",
  "Composer context": "Kontext des Eingabefelds",
  Confirmations: "Bestätigungen",
  "Connect private machines automatically": "Private Rechner automatisch verbinden",
  "Context window indicator": "Anzeige des Kontextfensters",
  "Continue threads after restarts": "Threads nach Neustarts fortsetzen",
  Contrast: "Kontrast",
  "Could not check SpecWithCode Connect": "SpecWithCode Connect konnte nicht geprüft werden",
  "Could not load your phones": "Deine Telefone konnten nicht geladen werden",
  "Cursor account": "Cursor-Konto",
  "Cursor account usage": "Nutzung des Cursor-Kontos",
  "Custom worktree folder": "Eigener Worktree-Ordner",
  Danger: "Gefahrenzone",
  "Data & privacy": "Daten & Datenschutz",
  "Default browser appearance": "Standard-Browserdarstellung",
  "Default browser profile": "Standard-Browserprofil",
  "Default browser viewport": "Standard-Browser-Viewport",
  "Default browser zoom": "Standard-Browserzoom",
  "Default diff file state": "Standardzustand von Diff-Dateien",
  "Default merge method": "Standard-Merge-Methode",
  "Default model": "Standardmodell",
  "Delete confirmation": "Bestätigung beim Löschen",
  "Delete inactive worktrees": "Inaktive Worktrees löschen",
  "Delete merged worktrees": "Gemergte Worktrees löschen",
  "Delete old browser artifacts": "Alte Browser-Artefakte löschen",
  "Delete old rotated logs": "Alte rotierte Logs löschen",
  "Delete old scratch folders": "Alte Arbeitsordner löschen",
  "Delete unchanged worktrees": "Unveränderte Worktrees löschen",
  "Delete worktrees with deleted threads": "Worktrees gelöschter Threads löschen",
  "Design systems": "Designsysteme",
  "Detailed history": "Detaillierter Verlauf",
  "Device hosts": "Geräte-Hosts",
  "Device hub": "Geräte-Hub",
  Devices: "Geräte",
  Diagnostics: "Diagnose",
  "Diagnostics report": "Diagnosebericht",
  "Diff colors": "Diff-Farben",
  "Diff layout": "Diff-Layout",
  "Different actions across environments": "Unterschiedliche Aktionen je Umgebung",
  "Display name": "Anzeigename",
  "Download in the background": "Im Hintergrund herunterladen",
  Driver: "Treiber",
  "Environment identification": "Umgebungskennung",
  "Environment-wide setting. Select an environment to change it.":
    "Einstellung für die ganze Umgebung. Wähle eine Umgebung, um sie zu ändern.",
  Environments: "Umgebungen",
  Error: "Fehler",
  "Everyday work": "Alltägliche Arbeit",
  "Follow change request templates": "Vorlagen für Änderungsanfragen befolgen",
  "Follow-up behavior": "Verhalten bei Nachfragen",
  "Font smoothing": "Schriftglättung",
  General: "Allgemein",
  "Git fetch interval": "Git-Fetch-Intervall",
  "GitHub accounts and token": "GitHub-Konten und Token",
  "GitHub sharing": "Teilen auf GitHub",
  "Glass opacity": "Glas-Deckkraft",
  "Google account": "Google-Konto",
  "Hardest work": "Schwierigste Arbeit",
  "Health check interval": "Intervall der Zustandsprüfung",
  "Help improve SpecWithCode": "Hilf, SpecWithCode zu verbessern",
  "Hide whitespace changes": "Leerzeichenänderungen ausblenden",
  "Hold webhooks while offline": "Webhooks offline zurückhalten",
  "Host & collection": "Host & Erfassung",
  "In-app notifications": "Benachrichtigungen in der App",
  "Include app text": "App-Text einbeziehen",
  "Install automatically": "Automatisch installieren",
  "Instrumented application I/O": "Instrumentierte Anwendungs-E/A",
  Integrations: "Integrationen",
  Interface: "Oberfläche",
  "Interface font": "Schrift der Oberfläche",
  "Keep active chats per project": "Aktive Chats pro Projekt",
  "Keep awake while sessions work": "Wach halten, solange Sitzungen arbeiten",
  "Keep this project's threads ready to move": "Threads dieses Projekts umzugsbereit halten",
  "Keep threads ready to move": "Threads umzugsbereit halten",
  Keybindings: "Tastenkürzel",
  Language: "Sprache",
  "Latest Failures": "Neueste Fehler",
  "Learned model preferences": "Gelernte Modellvorlieben",
  "Limited permissions": "Eingeschränkte Berechtigungen",
  "Linked routine": "Verknüpfte Routine",
  "Live Processes": "Laufende Prozesse",
  "Live process tree": "Baum der laufenden Prozesse",
  "Load balancing": "Lastverteilung",
  "MCP connections": "MCP-Verbindungen",
  Machines: "Rechner",
  Messaging: "Nachrichten",
  "Minimum tier": "Mindeststufe",
  Model: "Modell",
  "Model tier per task": "Modellstufe pro Aufgabe",
  "Model tiers": "Modellstufen",
  Models: "Modelle",
  Mods: "Mods",
  "Most Common Failures": "Häufigste Fehler",
  Motion: "Bewegung",
  "Moving work": "Arbeit verschieben",
  "Moving work between machines": "Arbeit zwischen Rechnern verschieben",
  "Name and icon": "Name und Symbol",
  "Native sessions": "Native Sitzungen",
  "Network access": "Netzwerkzugriff",
  "New keybinding": "Neues Tastenkürzel",
  "New threads": "Neue Threads",
  "No hubs configured.": "Keine Hubs eingerichtet.",
  "No matching routines": "Keine passenden Routinen",
  "No routines": "Keine Routinen",
  "No routines for active projects": "Keine Routinen für aktive Projekte",
  "No routines match these filters": "Keine Routinen passen zu diesen Filtern",
  "Open links in": "Links öffnen in",
  "Open source licenses": "Open-Source-Lizenzen",
  Organization: "Organisation",
  "Other machines": "Andere Rechner",
  "Other thread alerts": "Weitere Thread-Hinweise",
  Overrides: "Überschreibungen",
  "Paid API models": "Kostenpflichtige API-Modelle",
  "Pair a phone": "Telefon koppeln",
  "Pair a phone with a private QR code": "Telefon mit privatem QR-Code koppeln",
  "Panel animations": "Panel-Animationen",
  "Pause running work after": "Laufende Arbeit pausieren nach",
  Permissions: "Berechtigungen",
  "Personal assistant": "Persönlicher Assistent",
  Phone: "Telefon",
  "Plan mode (legacy)": "Planmodus (alt)",
  "Proactive panels": "Proaktive Panels",
  "Product improvement and diagnostics": "Produktverbesserung und Diagnose",
  Project: "Projekt",
  "Project defaults and overrides": "Projektstandards und Überschreibungen",
  "Project grouping": "Projektgruppierung",
  "Project order": "Projektreihenfolge",
  "Project overview": "Projektübersicht",
  "Projects & threads": "Projekte & Threads",
  "Prompt font": "Prompt-Schrift",
  "Provider update checks": "Update-Prüfung der Anbieter",
  Providers: "Anbieter",
  "Providers Auto may use": "Anbieter für die automatische Wahl",
  "Publish agent activity": "Agentenaktivität veröffentlichen",
  "Purge deleted chats": "Gelöschte Chats endgültig entfernen",
  "Quality preference": "Qualitätspräferenz",
  "Quit shortcut": "Tastenkürzel zum Beenden",
  "Reconnect the selected environment to change this setting.":
    "Verbinde die ausgewählte Umgebung neu, um diese Einstellung zu ändern.",
  "Refresh upstreams at startup": "Upstreams beim Start aktualisieren",
  "Regular and frontier models": "Reguläre und Frontier-Modelle",
  "Remove agent credits when merging": "Agenten-Credits beim Mergen entfernen",
  "Resource History": "Ressourcenverlauf",
  "Resource monitor": "Ressourcenmonitor",
  "Resource timeline": "Ressourcen-Zeitleiste",
  "Response streaming": "Antwort-Streaming",
  "Response style": "Antwortstil",
  "Restart automatically when idle": "Im Leerlauf automatisch neu starten",
  "Restart when idle waits up to": "Neustart im Leerlauf wartet bis zu",
  "Retry once on the usual model": "Einmal mit dem üblichen Modell wiederholen",
  "Review depth": "Review-Tiefe",
  "Reviewer order": "Reihenfolge der Reviewer",
  "Rich text composer": "Rich-Text-Eingabefeld",
  "Routine unavailable": "Routine nicht verfügbar",
  Routines: "Routinen",
  Runtime: "Laufzeit",
  Search: "Suchen",
  "Search settings": "Einstellungen durchsuchen",
  "Secret files": "Geheime Dateien",
  "Send shortcut": "Tastenkürzel zum Senden",
  "Server environment": "Serverumgebung",
  "Server listener": "Server-Listener",
  "Set on the Project page": "Auf der Projektseite festgelegt",
  Settings: "Einstellungen",
  "Settings breadcrumb": "Einstellungspfad",
  Setup: "Einrichtung",
  "Setup unavailable": "Einrichtung nicht verfügbar",
  "Shadow home path": "Pfad des Schatten-Home",
  "Show What you can do": "„Was du tun kannst“ anzeigen",
  "Show key presses in recordings": "Tastendrücke in Aufnahmen zeigen",
  "Show mouse presses in recordings": "Mausklicks in Aufnahmen zeigen",
  "Show skills in slash menu": "Skills im Slash-Menü zeigen",
  "Sidebar (inbox)": "Seitenleiste (Eingang)",
  "Sidebar (legacy)": "Seitenleiste (alt)",
  "Simulator limit": "Simulator-Limit",
  "Simulator support": "Simulator-Unterstützung",
  Skills: "Skills",
  "Slowest Spans": "Langsamste Spans",
  SnapShots: "Snapshots",
  "Snooze limited threads": "Limitierte Threads schlummern lassen",
  "Source Control": "Versionskontrolle",
  "Source control": "Versionskontrolle",
  "Source control writer model": "Schreibmodell für die Versionskontrolle",
  "Source control writing style": "Schreibstil für die Versionskontrolle",
  "Span Logs": "Span-Logs",
  "SpecWithCode Browser extension": "SpecWithCode-Browsererweiterung",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "SpecWithCode-Connect-Konto",
  "SpecWithCode service": "SpecWithCode-Dienst",
  "Start from origin": "Von origin starten",
  Storage: "Speicher",
  Submodules: "Submodule",
  "Suggested prompts": "Vorgeschlagene Prompts",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "Teamregeln",
  Telegram: "Telegram",
  "Telegram channel": "Telegram-Kanal",
  "Terminal font": "Terminal-Schrift",
  "Text generation": "Textgenerierung",
  "Text generation model": "Modell für Textgenerierung",
  Themes: "Designs",
  "Third-party notices": "Hinweise zu Drittanbietern",
  "This connection does not have permission to change environment settings.":
    "Diese Verbindung darf keine Umgebungseinstellungen ändern.",
  "This machine": "Dieser Rechner",
  "Thread notifications": "Thread-Benachrichtigungen",
  "Time format": "Zeitformat",
  "What threads show": "Was Threads anzeigen",
  "Top Span Names": "Häufigste Span-Namen",
  "Trace Diagnostics": "Trace-Diagnose",
  "Try first": "Zuerst versuchen",
  "Turn summary": "Turn-Zusammenfassung",
  Typography: "Typografie",
  "Unavailable selection": "Nicht verfügbare Auswahl",
  "Unpin confirmation": "Bestätigung beim Lösen",
  "Update required": "Update erforderlich",
  "Update track": "Update-Kanal",
  "Usage data": "Nutzungsdaten",
  "Usage reporting": "Nutzungsberichte",
  "Usage reporting only": "Nur Nutzungsberichte",
  "Use Jev for decisions": "Jev für Entscheidungen nutzen",
  "Use machines with unknown usage": "Rechner mit unbekannter Nutzung verwenden",
  "Use quota before it resets": "Kontingent vor dem Zurücksetzen nutzen",
  "Use worktrees": "Worktrees verwenden",
  Variables: "Variablen",
  Version: "Version",
  "Voice calls with the coordinator": "Sprachanrufe mit dem Koordinator",
  "WSL backend": "WSL-Backend",
  "WSL only": "Nur WSL",
  "Warn when the app folder is large": "Warnen, wenn der App-Ordner groß ist",
  "When a thread finishes": "Wenn ein Thread fertig ist",
  "Who can run work here": "Wer hier Arbeit ausführen darf",
  "Word wrap": "Zeilenumbruch",
  "Working section (beta)": "Bereich „In Arbeit“ (Beta)",
  Workspace: "Arbeitsbereich",
  "Worktree branch naming": "Branch-Namen für Worktrees",
  "Worktree cleanup": "Worktree-Bereinigung",
  "Worktree storage": "Worktree-Speicher",
  Worktrees: "Worktrees",
  "Your data": "Deine Daten",
  "specweave-studio.json is invalid": "specweave-studio.json ist ungültig",
  "Clear settings search": "Einstellungssuche löschen",
  "No settings found": "Keine Einstellungen gefunden",
  "Settings search results": "Suchergebnisse in den Einstellungen",
  "Settings sections": "Einstellungsbereiche",
  "Settings section": "Einstellungsbereich",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "Eine kurze Checkliste in der Übersicht, abgehakt nach dem, was du schon eingerichtet hast. Sie verschwindet, sobald alles erledigt ist.",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "Eine kurze Notiz am Ende jedes Turns: was erledigt ist, was als Nächstes kommt, offene Fragen. So kann der nächste Rechner nahtlos weitermachen.",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "In diesem Checkout gibt es eine specweave-studio.json, die sich nicht parsen lässt, daher werden alle darin deklarierten Aktionen und Symbole ignoriert. Prüfe die JSON-Syntax und die Symbolwerte.",
  "API keys, base URLs, and other per-instance CLI settings.":
    "API-Schlüssel, Basis-URLs und weitere CLI-Einstellungen dieser Instanz.",
  "Add provider": "Anbieter hinzufügen",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "Füge entfernte Rechner mit installierten Simulatoren oder Emulatoren hinzu; die ausgewählten Umgebungen verbinden sich per SSH und richten die Gerätewerkzeuge automatisch ein.",
  "Adjust the contrast of colors and borders across the interface.":
    "Passe den Kontrast von Farben und Rahmen in der ganzen Oberfläche an.",
  "Allow workers": "Worker erlauben",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "Skills auch im /-Befehlsmenü anzeigen. Bei Eingabe von $ erscheinen Skills immer.",
  "Animate captured windows into your draft.":
    "Aufgenommene Fenster animiert in deinen Entwurf übernehmen.",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "Wird an den Prompt für die Benennung angehängt. Das Modell liefert den vollständigen Branch-Namen; es wird kein Präfix oder Suffix ergänzt.",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "Abgeschlossene Chats nach 30 Tagen ohne Aktivität archivieren. Laufende, gestoppte, angeheftete und geplante Chats sowie gespeicherte Entwürfe bleiben geschützt. Der Verlauf bleibt verfügbar. Die Worktree-Bereinigung ist eine eigene Richtlinie und bewahrt nicht committete oder nicht gepushte Arbeit.",
  "Ask before deleting a thread and its chat history.":
    "Vor dem Löschen eines Threads und seines Chatverlaufs nachfragen.",
  "Ask before unpinning a thread from the pinned section.":
    "Vor dem Lösen eines Threads aus dem angehefteten Bereich nachfragen.",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "Die automatische Wahl wählt nur unter Anbietern, die hier eingeschaltet, angemeldet und unter dem Nutzungsschwellenwert sind. Ein Worker wechselt nie zu einem Anbieter, den du ausschaltest.",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "Unterbrochene Threads nach einem Update, Absturz oder Neustart des Rechners in den ausgewählten Umgebungen automatisch fortsetzen.",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "Ausgewogen nutzt die Stufen unten. Nutzung sparen verlagert Routinearbeit mit Text (Übersetzungen, Transkripte, Zusammenfassungen, Recherche) auf Economy-Modelle. Immer bestes Modell lässt jede Aufgabe auf ihrem üblichen Modell.",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "CLIProxyAPI-Hubs melden die Kontingente von Codex-Konten und überspringen Claude-Konten. Ein hinzugefügter Hub verbindet seine Modelle nicht mit SpecWithCode-Chats.",
  "Check installed provider CLIs for newer available versions.":
    "Installierte Anbieter-CLIs auf neuere Versionen prüfen.",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "Wähle Hinweise für Abschlüsse, Fehler und Stillstände. Für benötigte Eingaben gibt es unten einen eigenen Schalter. Trennen schaltet alle Systemhinweise aus.",
  "Choose colors for additions and deletions, including change counts.":
    "Wähle Farben für Hinzufügungen und Löschungen, einschließlich der Änderungszähler.",
  "Choose how Dev and Nightly environments are identified.":
    "Wähle, wie Dev- und Nightly-Umgebungen gekennzeichnet werden.",
  "Choose how new worktree branches are named from your first message.":
    "Wähle, wie neue Worktree-Branches anhand deiner ersten Nachricht benannt werden.",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "Wähle eine Umgebung, um ihre Liste zu bearbeiten. Eine hier hinzugefügte Aktion wird in allen ausgewählten Umgebungen hinzugefügt.",
  "Choose the sound played when capture starts.":
    "Wähle den Ton, der beim Start einer Aufnahme abgespielt wird.",
  "Choose when Enter sends a prompt or inserts a new line":
    "Wähle, wann Enter einen Prompt sendet oder eine neue Zeile einfügt",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "Wähle, wo neue isolierte Checkouts angelegt werden. Der Projektordner bleibt unverändert. Bestehende Worktrees bleiben, wo sie sind.",
  "Code blocks, diffs, file previews, and the terminal.":
    "Codeblöcke, Diffs, Dateivorschauen und das Terminal.",
  "Combine matching repositories across environments.":
    "Gleiche Repositorys über Umgebungen hinweg zusammenfassen.",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "Befehle, die im Checkout dieses Projekts oder in seinem Worktree laufen, mit optionalen Tastenkürzeln.",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "Knappe Agenten beginnen mit dem Ergebnis in wenigen einfachen Sätzen und schicken Koordinatoren das Ergebnis samt Pfad oder Link als Beleg statt einer Wiederholung ihrer Schritte. Ausführliche Agenten erklären ihre Schritte. Fehler, fehlschlagende Tests und Sicherheitswarnungen bleiben in beiden Fällen vollständig.",
  "Couldn't load the WSL backend state.":
    "Der Zustand des WSL-Backends konnte nicht geladen werden.",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "Erstellt den Worktree vom neuesten passenden Branch auf origin statt von deinem lokalen Branch.",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "Erstellt die Worktrees dieses Projekts vom neuesten passenden Branch auf origin statt vom lokalen Branch.",
  "Current version of the application.": "Aktuelle Version der Anwendung.",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "Ordner im Arbeitsordner löschen, in denen sich so viele Tage nichts geändert hat. Ordner, die ein Thread, Projekt, eine Agentensitzung, ein Terminal oder ein laufender Prozess nutzt, bleiben immer erhalten. Gelöschte Ordner werden nirgendwohin kopiert. Aus, bis du es einschaltest.",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "Inaktive rotierte Logdateien nach so vielen Tagen löschen. Aktuelle Logs bleiben erhalten.",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "Gespeicherte Browser-Aufnahmen nach so vielen Tagen löschen. Ältere Aufnahme-Links öffnen sich dann nicht mehr.",
  "Device that runs this provider.": "Gerät, auf dem dieser Anbieter läuft.",
  "Device unavailable": "Gerät nicht verfügbar",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "Deaktiviert verhindert native Workflows und Ultracode. Auf Anfrage startet sie, wenn du darum bittest. Automatisch schaltet Ultracode für Threads ein, die es nicht festlegen. Den eigenen Ultracode-Schalter eines Modells und seinen Denkaufwand legst du in der Modellauswahl fest.",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "Das rohe Ereignisprotokoll von Chats verwerfen, die archiviert und so viele Tage unberührt sind. Ihre Nachrichten, Schritte, Titel und Pull-Request-Links bleiben lesbar. Standardmäßig 2 Tage.",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "Jedes Konto hat eine eigene Codex-Instanz und Anmeldung. Wähle das andere Konto auf der Anmeldeseite.",
  "Enable a provider to choose its regular and frontier models.":
    "Aktiviere einen Anbieter, um seine regulären und Frontier-Modelle zu wählen.",
  Environment: "Umgebung",
  "Environment variables": "Umgebungsvariablen",
  "Every routine here belongs to an archived project.":
    "Alle Routinen hier gehören zu einem archivierten Projekt.",
  "Everything outside code blocks and the terminal.": "Alles außer Codeblöcken und dem Terminal.",
  "Fetch and verify a new release as soon as it is found.":
    "Eine neue Version herunterladen und prüfen, sobald sie gefunden wird.",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "Arbeitende und beobachtende Threads in einen Bereich „In Arbeit“ einklappen. Sie kommen wieder oben in den Eingang, wenn sie dich brauchen.",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "Zum Beispiel ergibt specweave-studio oder studio/ den Branch studio/add-search. Leer lassen für kein Präfix.",
  Headers: "Header",
  "Higher values make menus, dialogs, and the composer more solid.":
    "Höhere Werte machen Menüs, Dialoge und das Eingabefeld deckender.",
  "Highlight mouse presses and held buttons in new recordings.":
    "Mausklicks und gehaltene Tasten in neuen Aufnahmen hervorheben.",
  "Hold mode also quits on two quick presses.":
    "Im Haltemodus beendet auch zweimaliges schnelles Drücken.",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "Ruhezustand im Leerlauf verhindern, solange eine Sitzung arbeitet, damit Turns auf diesem Rechner weiterlaufen. Beim Zuklappen geht er trotzdem in den Ruhezustand.",
  "Include text and controls when the app makes them available.":
    "Text und Bedienelemente einbeziehen, wenn die App sie bereitstellt.",
  "Install and manage Antigravity.": "Antigravity installieren und verwalten.",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "Branch- und Worktree-Steuerung nach dem Start eines Threads unter dem Eingabefeld behalten.",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "Das rohe Ereignisprotokoll jedes Chats (Details zum Abspielen) so viele Tage aufbewahren. Ältere Aktivität wird in den Chat selbst übernommen: Nachrichten, Schritte, Titel und Pull-Request-Links bleiben lesbar. Chats, die mit einem anderen Rechner verknüpft sind oder noch arbeiten, werden nie zusammengefasst. Standardmäßig 7 Tage.",
  "Link SpecWithCode Connect on the other machine":
    "Verknüpfe SpecWithCode Connect auf dem anderen Rechner",
  "Make a join line there": "Erstelle dort eine Beitrittszeile",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "Den App-Ordner hier markieren, wenn er diese Größe überschreitet oder ein Teil davon zwischen zwei Prüfungen um 10 GB oder mehr wächst. Die Größe wird alle sechs Stunden geprüft. Ein Hinweis erscheint nur, wenn auf der Festplatte selbst der Platz knapp wird.",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "Maximale Aufnahmerate. 30 fps spart CPU und Speicher; 60 fps ist flüssiger.",
  "Measured a few minutes after the app starts, then every six hours.":
    "Wird einige Minuten nach dem App-Start gemessen, danach alle sechs Stunden.",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "Modell für Texte der Versionskontrolle und Namen von Branches oder Lesezeichen. Aus nutzt das Textgenerierungsmodell der Umgebung.",
  "Monospace font": "Nichtproportionale Schrift",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "Höchstzahl an Simulatoren und Emulatoren, die auf jedem Geräte-Host gleichzeitig laufen dürfen. Ein weiterer Start schlägt fehl, bis einer beendet wird. Physische Geräte zählen nicht.",
  "No coding agent is installed and enabled there.":
    "Dort ist kein Coding-Agent installiert und aktiviert.",
  "No routines match this machine and project selection.":
    "Keine Routinen passen zu diesem Rechner und dieser Projektauswahl.",
  "No task routes below this tier, whatever its class allows.":
    "Keine Aufgabe geht unter diese Stufe, egal was ihre Klasse erlaubt.",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "Hinweise zu Abhängigkeiten, Ressourcen und optionalen Werkzeugen, die SpecWithCode nutzt.",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "Benachrichtigen, wenn ein Thread deine Antwort oder Freigabe braucht. Verbinde zuerst die Benachrichtigungen oben. Trennen hat auf diesem Gerät Vorrang vor diesem Schalter.",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "Standardmäßig aus. Der Server sendet Produktnutzungsereignisse nur, wenn STUDIO_TELEMETRY_ENABLED in seiner Umgebung auf true gesetzt ist.",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "Auf diesem Rechner ein heruntergeladenes App-Update nach fünf Minuten ohne Tastatur- oder Mausaktivität neu starten, sobald keine Arbeit und keine Fragen warten. Unterbricht nie laufende Arbeit. Schalte es aus, um beim Beenden oder mit Neu starten zu installieren. Jeder Rechner hat seine eigene Einstellung.",
  "One literal argument per row, in launch order.":
    "Ein wörtliches Argument pro Zeile, in Startreihenfolge.",
  "One moment.": "Einen Moment.",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "Eins pro Zeile, wie bei .gitignore: settings.local.json oder config/keys/. Eine Kopie bietet sie nur an, wenn du Geheimnisse einbeziehst. Ein ~/-Eintrag wie ~/.config/acme/token.json wird aufgeführt, damit du ihn selbst kopieren kannst; Anmelde- und Startdateien werden nie aufgeführt.",
  "Only the box you write prompts in. Mono works well here.":
    "Nur das Feld, in das du Prompts schreibst. Eine nichtproportionale Schrift passt hier gut.",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "Zuerst verknüpfte Pull Requests öffnen. Sonst Änderungen öffnen, wenn mindestens 3 Dateien oder 50 Zeilen bearbeitet wurden.",
  "Optional marker shown in the picker.": "Optionale Markierung in der Auswahl.",
  "Order of projects in the sidebar project picker and command palette.":
    "Reihenfolge der Projekte in der Projektauswahl der Seitenleiste und in der Befehlspalette.",
  "Page zoom applied to new browser tabs.": "Seitenzoom für neue Browser-Tabs.",
  "Paste the join line here": "Beitrittszeile hier einfügen",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "Nachrichten, Schritte und Anhänge von Chats, die vor so vielen Tagen gelöscht wurden, endgültig entfernen, damit die Datenbank klein bleibt. Standardmäßig 7 Tage; lässt sich nicht rückgängig machen.",
  "Preparing managed setup.": "Verwaltete Einrichtung wird vorbereitet.",
  "Preparing sign-in.": "Anmeldung wird vorbereitet.",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "Profile trennen Cookies und Anmeldungen. Inkognito-Daten werden beim Schließen der App gelöscht. Agenten öffnen jeden Tab abgemeldet, es sei denn, du wählst ein Profil für sie.",
  "Prompt sent to the agent": "An den Agenten gesendeter Prompt",
  "Provider setup is read-only.": "Die Anbietereinrichtung ist schreibgeschützt.",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "Pusht jede Synchronisierung nach origin unter refs/specwithcode/handoff, einschließlich nicht committeter und nicht verfolgter Dateien. Umzüge brauchen das nicht. Deine Branches werden nie gepusht.",
  Query: "Abfrage",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "Zeigt Cursor-Tariflimits und -Verlauf, indem die Cursor-Anmeldung dieses Geräts gelesen wird. Cursor hat keine öffentliche Nutzungs-API, daher bleibt das aus, bis du es einschaltest.",
  "Turn on Cursor account usage?": "Nutzung des Cursor-Kontos einschalten?",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "Cursor hat keine öffentliche Nutzungs-API. Die App liest deine Cursor-Anmeldung und ruft private Cursor-Endpunkte auf. Laut Cursor verstößt das gegen die Nutzungsbedingungen und kann zur Sperrung deines Kontos führen.",
  "Reconnect this device to set up its provider, or select another device.":
    "Verbinde dieses Gerät neu, um seinen Anbieter einzurichten, oder wähle ein anderes Gerät.",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "Status, Versionen und Modelle der Anbieter im Hintergrund aktualisieren. 0 schaltet es aus.",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "Erkannte Agenten-Credit-Zeilen aus GitHub-Merge- und Squash-Nachrichten entfernen, menschliche Co-Autoren bleiben erhalten. Gilt auch für Auto-Merge. Ausgenommen sind Merge-Queues, Stack-Merges und bestehende Commits.",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "Ungenutzte Worktrees entfernen, wenn aktive oder archivierte Threads gelöscht werden. Worktrees mit lokalen Änderungen bleiben erhalten.",
  Rename: "Umbenennen",
  "Require a second click on the inline archive action before a thread is archived.":
    "Einen zweiten Klick auf die Archivieren-Aktion in der Zeile verlangen, bevor ein Thread archiviert wird.",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "Nur abschließen, wenn alle relevanten Pull Requests gemergt sind und der letzte Turn Belege für die Auslieferung festgehalten hat: Push, Merge, Deployment und Prüfung. Ein Merge allein oder unbekannte Belege halten den Thread aktiv.",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "Das Eingabefeld eines bestehenden Threads beim Scrollen auf eine Zeile verkleinern. Fokussiere das Feld oder beginne zu tippen, um es wieder zu vergrößern.",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Build/Plan, /plan, /default und Umschalt+Tab wiederherstellen. Aus nutzt den Build-Modus.",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "Thread-Bäume pro Projekt statt der standardmäßigen flachen Seitenleiste wiederherstellen.",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "Die Tabs Projekte und Zuletzt mit Anheften und Schlummern statt Projekten und Chats wiederherstellen.",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "Unterhaltungen von Agenten als SpecWithCode-Threads fortsetzen.",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "Stopps wegen Nutzungslimit zum gemeldeten Zeitpunkt des Zurücksetzens fortsetzen. Jeder Thread kann seine geplante Fortsetzung abbrechen.",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "Die ausgewählte WSL-Distribution neben Windows ausführen. Projekte bleiben in ihrem aktuellen Dateisystem.",
  "Selected by SpecWithCode.": "Von SpecWithCode ausgewählt.",
  "Set how fast panels open and close.": "Lege fest, wie schnell Panels sich öffnen und schließen.",
  "Set how wide messages and the composer can grow on large screens.":
    "Lege fest, wie breit Nachrichten und das Eingabefeld auf großen Bildschirmen werden dürfen.",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "Lege fest, ob das Diff-Panel reine Leerzeichenänderungen standardmäßig ignoriert.",
  "Shared Codex config, sessions, and state.":
    "Gemeinsame Codex-Konfiguration, Sitzungen und Zustand.",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "Percy, Ihren persönlichen Assistenten, in der Seitenleiste und Befehlspalette anzeigen. Aus blendet ihn aus, ohne seine Chats zu löschen.",
  "Show a gentle cue on the captured window.":
    "Einen dezenten Hinweis auf dem aufgenommenen Fenster zeigen.",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "Eine Meldung zeigen, wenn ein anderer Thread fertig wird, fehlschlägt oder eine Eingabe oder Freigabe braucht, während diese App im Fokus ist.",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "Diffs untereinander oder nebeneinander anzeigen. Der Schalter in der Diff-Leiste ändert das ebenfalls.",
  "Show formatted Markdown as you type.": "Formatiertes Markdown schon beim Tippen anzeigen.",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "Gedrückte Tasten und Tastenkürzel in neuen Aufnahmen anzeigen. Passwortfelder sind ausgenommen.",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "Die schwebende Vorschau zeigen, wenn ein Agent einen Browser oder ein Gerät öffnet, sofern der Agent nichts anderes angibt.",
  "Shown for this project group in the sidebar and thread lists.":
    "Wird für diese Projektgruppe in der Seitenleiste und in Thread-Listen angezeigt.",
  "Shown in the provider list and model picker.":
    "Wird in der Anbieterliste und in der Modellauswahl angezeigt.",
  "Shown in the provider list, the model picker and Limits.":
    "Wird in der Anbieterliste, in der Modellauswahl und unter Limits angezeigt.",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "Zeigt die Auslastung des Kontextfensters als Kreisanzeige im Eingabefeld, mit der Stelle, an der die Unterhaltung verdichtet wird.",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "Stopps wegen Nutzungslimit bis zum gemeldeten Zeitpunkt des Zurücksetzens schlummern lassen. Zusammen mit automatischem Fortsetzen machen sie beim Aufwachen weiter.",
  "Source Control Providers": "Anbieter für Versionskontrolle",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "Dateien beim Öffnen von Diffs oder dem Code-Tab eines Pull Requests auf- oder zugeklappt anzeigen.",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "Die automatische Wahl verbraucht standardmäßig Abo-Nutzung. Anbieter mit Abrechnung pro Token (API-Guthaben) bleiben außen vor, sofern sie hier nicht erlaubt sind, und dann nur bis zur gewählten Stufe. Sie fügt nie einen Schlüssel hinzu, meldet sich nie an und kauft nie Guthaben.",
  "Switches the hosted app release channel.": "Wechselt den Release-Kanal der gehosteten App.",
  "System default follows your browser or OS clock preference.":
    "Systemstandard folgt der Uhrzeiteinstellung von Browser oder Betriebssystem.",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "Tabgröße für dich und Agenten. Füllen passt sich dem Panel an; andere Größen zeigen die Geräteleiste.",
  "Terminal output, independent from code blocks and diffs.":
    "Terminalausgabe, unabhängig von Codeblöcken und Diffs.",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "Die günstigste Stufe, die jede Art von Aufgabe nutzen darf. Code, Review, Design und finale Animation gehen nie unter Standard; andere Arbeit bleibt auf Frontier. Unklare Aufgaben behalten ihr übliches Modell.",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "Das Farbschema, das Seiten bevorzugen sollen. System folgt der Einstellung des Betriebssystems.",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "Das reguläre Modell erledigt die alltägliche Arbeit; das Frontier-Modell läuft, wenn das stärkste verlangt wird, etwa für ein Review in Frontier-Tiefe.",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "Dann wird laufende Arbeit für das Update gestoppt, die App startet neu, und laufende und wartende Threads machen danach weiter.",
  "This routine no longer exists or is outside the selected project scope.":
    "Diese Routine existiert nicht mehr oder liegt außerhalb der ausgewählten Projekte.",
  "Try again in a moment.": "Versuche es gleich noch einmal.",
  "Update this environment to manage Antigravity.":
    "Aktualisiere diese Umgebung, um Antigravity zu verwalten.",
  "Use the repository's template for change request descriptions when available.":
    "Die Vorlage des Repositorys für Beschreibungen von Änderungsanfragen nutzen, wenn vorhanden.",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "Dünnere Graustufen-Textglättung statt der macOS-Standardeinstellung verwenden.",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "Wird für Thread-Titel und anderen generierten Text auf verbundenen Geräten mit diesem Anbieter verwendet. Die Versionskontrolle kann das überschreiben.",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "CURSOR_API_KEY wird verwendet. Entferne ihn aus der Umgebung dieses Anbieters, um die Anmeldung im Browser zu nutzen.",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "WSL ist nicht verfügbar, daher läuft stattdessen Windows. Schalte WSL aus, um diese Einstellung zu löschen.",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "Wenn ein Modell weiter hinten in einer Spur noch viel Abo-Kontingent hat und dieses bald zurückgesetzt wird (das 5-Stunden-Fenster innerhalb von 90 Minuten, das Wochenfenster innerhalb eines Tages), startet der Worker dort, damit das erste Modell sein Kontingent behält. Er wählt nur Modelle, die schon in der Spur sind, und nur nach Kontingentfenstern, die ein Abo meldet.",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "Hat ein Projekt mehr Chats als diese Zahl, werden die ältesten abgeschlossenen archiviert. Der Verlauf bleibt verfügbar, und Wiederherstellen holt einen Chat zurück. Laufende, wartende, angeheftete oder kürzlich aktive Chats werden nie archiviert.",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "Scheitert ein von Auto verschobener Thread aus einem Grund, den ein stärkeres Modell beheben könnte, macht er einmal im selben Thread auf dem Modell weiter, das er ohne Auto genutzt hätte. Eine delegierte Aufgabe meldet ihren Fehler dem Thread, der sie gestartet hat; dieser kann sie einmal auf diesem Modell wiederholen. Nutzungslimits übernehmen die Fallback-Regeln oben.",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "Wo Links aus Chat und Terminal geöffnet werden. ⌘/Strg-Klick umgeht den In-App-Browser.",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "Welches Modell jedes Anbieters reviewt, solange die Reviewer-Reihenfolge leer ist. Ein Frontier-Modell ist langsamer und verbraucht mehr vom Tarif; die Modelle legst du unter Reguläre und Frontier-Modelle fest.",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "Welche Skills jeder Agent in diesem Ordner lädt, mit vskill-Versionen und Abweichungen.",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "Lange Zeilen in Codeblöcken, Diffs und Dateivorschauen standardmäßig umbrechen.",
  "Save usage": "Nutzung sparen",
  Balanced: "Ausgewogen",
  "Best model always": "Immer bestes Modell",
  Disabled: "Deaktiviert",
  "On request": "Auf Anfrage",
  Automatic: "Automatisch",
  Mixed: "Gemischt",
  Add: "Hinzufügen",
  "Add custom model": "Eigenes Modell hinzufügen",
  "Add to favorites": "Zu Favoriten hinzufügen",
  "Add variable": "Variable hinzufügen",
  "Add {name} to favorites": "{name} zu Favoriten hinzufügen",
  All: "Alle",
  "All connected machines": "Alle verbundenen Rechner",
  Authenticated: "Angemeldet",
  "Authenticated · {account}": "Angemeldet · {account}",
  Available: "Verfügbar",
  "CLI not detected on PATH.": "CLI nicht im PATH gefunden.",
  Cancel: "Abbrechen",
  "Checking provider status": "Anbieterstatus wird geprüft",
  "Clear {name}": "{name} leeren",
  "Custom models are always shown in the picker":
    "Eigene Modelle werden in der Auswahl immer angezeigt",
  "Custom models: {reach}.": "Eigene Modelle: {reach}.",
  "Disable all": "Alle deaktivieren",
  "Edit name and options": "Name und Optionen bearbeiten",
  "Edit {name}": "{name} bearbeiten",
  "Enable all": "Alle aktivieren",
  "Enable {name}": "{name} aktivieren",
  "Enter a model slug.": "Gib einen Modell-Slug ein.",
  Favorites: "Favoriten",
  "Filter models": "Modelle filtern",
  "Model ID": "Modell-ID",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "Sterne und Pfeile ordnen nur die Modellauswahl. Welches Modell bei einem Nutzungslimit übernimmt, legen Fallback-Reihenfolge und Modellstufen fest.",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "Für ein Modell, das diese Liste noch nicht zeigt. Gib die genaue ID ein, die der Anbieter akzeptiert; sie wird unverändert gesendet.",
  "Hidden from picker": "In der Auswahl ausgeblendet",
  "Model slugs must be {max} characters or less.":
    "Modell-Slugs dürfen höchstens {max} Zeichen lang sein.",
  "Move down": "Nach unten",
  "Move up": "Nach oben",
  "Move {name} down": "{name} nach unten verschieben",
  "Move {name} up": "{name} nach oben verschieben",
  "Needs attention": "Braucht Aufmerksamkeit",
  "No models match.": "Keine passenden Modelle.",
  "No models reported for this provider yet.": "Dieser Anbieter hat noch keine Modelle gemeldet.",
  "Not authenticated": "Nicht angemeldet",
  "Not authenticated · {account}": "Nicht angemeldet · {account}",
  "Not found": "Nicht gefunden",
  "Remove custom model": "Eigenes Modell entfernen",
  "Remove from favorites": "Aus Favoriten entfernen",
  "Remove {name}": "{name} entfernen",
  "Remove {name} from favorites": "{name} aus Favoriten entfernen",
  "SDK access and billing": "SDK-Zugang und Abrechnung",
  "Select {name}": "{name} auswählen",
  "Show {name} in the model picker": "{name} in der Modellauswahl zeigen",
  "Shown in picker": "In der Auswahl angezeigt",
  "Stored secret - enter a new value to replace":
    "Geheimnis gespeichert – gib einen neuen Wert ein, um es zu ersetzen",
  "That custom model is already saved.": "Dieses eigene Modell ist bereits gespeichert.",
  "That model is already built in.": "Dieses Modell ist bereits integriert.",
  "The provider failed its startup checks.": "Der Anbieter hat die Startprüfungen nicht bestanden.",
  "This device": "Dieses Gerät",
  "This machine: {name}": "Dieser Rechner: {name}",
  "This project": "Dieses Projekt",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "Dieser Anbieter ist installiert, aber für neue Sitzungen in SpecWithCode deaktiviert.",
  Unavailable: "Nicht verfügbar",
  "Waiting for the server to report installation and authentication details.":
    "Warte darauf, dass der Server Installation und Anmeldung meldet.",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "Grok Build (Cursor account) ist auf diesem Rechner ausgeschaltet, daher läuft keine Modellerkennung für das Konto. Schalte ihn ein und schließe die Einrichtung ab, um verfügbare Modelle zu prüfen.",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach}: Favoriten, Sichtbarkeit und Reihenfolge. Diese Einstellungen folgen der Instanz-ID des Anbieters, auch bei passenden Standardplätzen auf anderen Rechnern.",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "{name} wurde geleert, weil sich die Serveradresse geändert hat. Gib den Wert erneut ein, um ihn dort zu nutzen.",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Nutzt das Agent SDK von Cursor mit lokaler Agentenschleife und gehosteter Inferenz. Melde dich mit deinem Cursor-Konto an oder nutze einen API-Schlüssel. Der SDK-Zugang kann einen kostenpflichtigen Cursor-Plan erfordern; Modelle und Nutzung hängen von deinem Konto ab.",
  "Cursor API key": "Cursor-API-Schlüssel",
  "Optional. Overrides browser sign-in for this provider.":
    "Optional. Ersetzt die Browser-Anmeldung für diesen Anbieter.",
  "Paste API key": "API-Schlüssel einfügen",
  "Meta API key": "Meta-API-Schlüssel",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "Optionale Abrechnung nach Verbrauch. Wonder Full erfordert stattdessen die Anmeldung mit dem nativen Abo.",
  "The provider is installed, but the server could not fully verify it.":
    "Der Anbieter ist installiert, aber der Server konnte ihn nicht vollständig prüfen.",
  "Actions for {name}": "Aktionen für {name}",
  "Add project": "Projekt hinzufügen",
  "All machines": "Alle Rechner",
  "Archive project": "Projekt archivieren",
  "Archived chats": "Archivierte Chats",
  "Archived projects": "Archivierte Projekte",
  "Automated projects": "Automatische Projekte",
  "Chat name": "Chatname",
  Chats: "Chats",
  "Choose an available machine before starting a new chat.":
    "Wähle einen verfügbaren Rechner, bevor du einen neuen Chat startest.",
  "Could not archive this chat": "Chat konnte nicht archiviert werden",
  "Could not change notifications for {name}":
    "Benachrichtigungen für {name} konnten nicht geändert werden",
  "Could not move {name}": "{name} konnte nicht verschoben werden",
  "Could not rename the project. Try again.":
    "Projekt konnte nicht umbenannt werden. Versuch es noch einmal.",
  "Could not rename this chat. Try again.":
    "Chat konnte nicht umbenannt werden. Versuch es noch einmal.",
  "Could not reopen this chat": "Chat konnte nicht wieder geöffnet werden",
  "Could not resolve this chat": "Chat konnte nicht abgeschlossen werden",
  Design: "Design",
  Designs: "Designs",
  "Drop here to pin": "Zum Anheften hier ablegen",
  "Filter and sort chats": "Chats filtern und sortieren",
  "Filter and sort chats, filter active": "Chats filtern und sortieren, Filter aktiv",
  "Its machine": "Sein Rechner",
  Machine: "Rechner",
  "Move to project…": "In Projekt verschieben…",
  "Chat settings": "Chat-Einstellungen",
  "New chat": "Neuer Chat",
  "New project": "Neues Projekt",
  "No chats on {machine} match this filter.": "Keine Chats auf {machine} passen zu diesem Filter.",
  "No project": "Kein Projekt",
  "Not the same project": "Nicht dasselbe Projekt",
  Notifications: "Benachrichtigungen",
  "Notifications off": "Benachrichtigungen aus",
  "On {machine}": "Auf {machine}",
  Open: "Öffnen",
  Overview: "Übersicht",
  "Pin project": "Projekt anheften",
  Pinned: "Angeheftet",
  "Project machine unavailable": "Projektrechner nicht verfügbar",
  "Project name": "Projektname",
  Projects: "Projekte",
  "Rename project": "Projekt umbenennen",
  Reopen: "Wieder öffnen",
  "Reset to defaults": "Auf Standard zurücksetzen",
  Resolve: "Abschließen",
  "Restore project": "Projekt wiederherstellen",
  Review: "Prüfen",
  "Set up": "Einrichten",
  "Show all": "Alle zeigen",
  "Show fewer": "Weniger zeigen",
  "Show more": "Mehr zeigen",
  "Show {count} more": "{count} weitere zeigen",
  "Showing chats on {machine}. Show all machines":
    "Chats auf {machine} werden gezeigt. Alle Rechner zeigen",
  "Unpin project": "Projekt lösen",
  "Untitled chat": "Chat ohne Titel",
  "Could not archive {name}": "{name} konnte nicht archiviert werden",
  "Could not restore {name}": "{name} konnte nicht wiederhergestellt werden",
  "No chats yet. Threads agents started are on their project page.":
    "Noch keine Chats. Von Agenten gestartete Threads findest du auf der Seite ihres Projekts.",
  "No chats yet.": "Noch keine Chats.",
  "No chats match this filter.": "Keine Chats passen zu diesem Filter.",
  Today: "Heute",
  Yesterday: "Gestern",
  "Previous 7 days": "Letzte 7 Tage",
  "Previous 30 days": "Letzte 30 Tage",
  Older: "Älter",
  "All chats": "Alle Chats",
  "Needs you": "Brauchen dich",
  Working: "In Arbeit",
  Offline: "Offline",
  Idle: "Untätig",
  Resolved: "Abgeschlossen",
  Status: "Status",
  "Last activity": "Letzte Aktivität",
  "Agent threads": "Agenten-Threads",
  "Group by": "Gruppieren nach",
  "Sort by": "Sortieren nach",
  Active: "Aktiv",
  "Any time": "Jederzeit",
  "Last day": "Letzter Tag",
  "Last 7 days": "Letzte 7 Tage",
  "Last 30 days": "Letzte 30 Tage",
  Hide: "Ausblenden",
  Show: "Zeigen",
  Date: "Datum",
  None: "Keine",
  "Date created": "Erstellungsdatum",
  Name: "Name",
  "Waiting for background work": "Wartet auf Hintergrundarbeit",
  "Run failed": "Lauf fehlgeschlagen",
  "Status unknown": "Status unbekannt",
  "fallback for {model} ({reason})": "Ersatz für {model} ({reason})",
  "saved model {model}": "gespeichertes Modell {model}",
  "{machine} can't be reached": "{machine} ist nicht erreichbar",
  "runs on {machine}": "läuft auf {machine}",
  "Add an MCP server": "MCP-Server hinzufügen",
  "Server name": "Servername",
  search: "suchen",
  "How the tool reaches the server": "Wie das Tool den Server erreicht",
  Command: "Befehl",
  npx: "npx",
  "Arguments, one per line": "Argumente, eines pro Zeile",
  "Environment, KEY=value per line": "Umgebung, KEY=value pro Zeile",
  "Headers, Name: value per line": "Header, Name: value pro Zeile",
  "Add it to": "Hinzufügen zu",
  "Checking…": "Wird geprüft…",
  Preview: "Vorschau",
  "Review the change": "Änderung prüfen",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "Eine Sicherung bleibt erhalten, du kannst das also rückgängig machen. Tools übernehmen die Änderung beim nächsten Start.",
  "Saving…": "Wird gespeichert…",
  Save: "Speichern",
  Copied: "Kopiert",
  "Copy location": "Speicherort kopieren",
  "Set by this project's settings": "Durch die Einstellungen dieses Projekts festgelegt",
  "Managed in your ChatGPT account": "Wird in deinem ChatGPT-Konto verwaltet",
  "Close details": "Details schließen",
  Source: "Quelle",
  Transport: "Transport",
  "Access owner": "Zugriffsinhaber",
  "{value} manages native access": "{value} verwaltet den nativen Zugriff",
  Session: "Sitzung",
  "Not checked": "Nicht geprüft",
  "Other declarations": "Andere Deklarationen",
  "Not declared in any tool shown.": "In keinem der angezeigten Tools deklariert.",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "Projektvertrauen, Kontoberechtigungen und Laufzeitrichtlinien können die Nutzung verhindern. SpecWithCode-Projektfreigaben gelten nur für von SpecWithCode verwaltete Aufrufe.",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "Einige Quellen konnten nicht geprüft werden: {value}. Die Ergebnisse sind unvollständig.",
  "Connection limit reached. Results are incomplete.":
    "Verbindungslimit erreicht. Die Ergebnisse sind unvollständig.",
  "No declarations could be confirmed.": "Es konnten keine Deklarationen bestätigt werden.",
  "No MCP declarations found in the inspected configuration files.":
    "In den geprüften Konfigurationsdateien wurden keine MCP-Deklarationen gefunden.",
  "Search servers, plugins, folders": "Server, Plugins, Ordner durchsuchen",
  "Search connections": "Verbindungen durchsuchen",
  "Filter by AI tool": "Nach KI-Tool filtern",
  "Show tools": "Tools anzeigen",
  "Filter by status": "Nach Status filtern",
  "Show servers": "Server anzeigen",
  Density: "Dichte",
  Compact: "Kompakt",
  Detailed: "Ausführlich",
  "No connections match these filters.{button}":
    "Keine Verbindungen entsprechen diesen Filtern.{button}",
  "Clear filters": "Filter zurücksetzen",
  "Status legend": "Statuslegende",
  "Configured MCP connections by AI tool": "Konfigurierte MCP-Verbindungen nach KI-Tool",
  Server: "Server",
  "Showing {length} of {length2} servers. {button}":
    "{length} von {length2} Servern angezeigt. {button}",
  "Plugins · {length}": "Plugins · {length}",
  " · From your ChatGPT account": " · Aus deinem ChatGPT-Konto",
  "About this list: sources and limits": "Über diese Liste: Quellen und Grenzen",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} Aktiviert bedeutet, dass der Eintrag in seiner Datei eingeschaltet ist; Anmeldung und Sitzungsverfügbarkeit werden nicht geprüft.",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}Plugins zählen nur, wenn sie aktiviert sind. Änderungen gehen nur in Benutzerdateien, jede wird vorher angezeigt und gesichert, damit sie rückgängig gemacht werden kann. Speicherort kopieren kopiert Datei und Schlüssel, nie den Befehl, die URL oder Geheimnisse. Zwischengespeicherte Codex-Konto-Apps werden aufgeführt; ihr aktueller Kontozugriff wird nicht geprüft. Konto-Connectoren ohne lokale Deklaration oder Cache werden nicht aufgeführt. Verwaltete Einstellungen, Konfigurationen übergeordneter Ordner und alternative Clientprofile werden nicht erfasst. Gleiche Namen beweisen keine gleichen Server oder Konten.",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "Gescannt {value} · Laufende Sitzungen behalten eventuell ihre bisherige Konfiguration",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "Konfiguration auf diesem Rechner. Geladene Anweisungen, Laufzeit-Tools und Anmeldung werden nicht geprüft. Andere Rechner haben ihre eigene Konfiguration.",
  "Account app cached": "Konto-App zwischengespeichert",
  "Skills enabled": "Skills aktiviert",
  "Skills disabled": "Skills deaktiviert",
  "Enabled in config": "In der Konfiguration aktiviert",
  "Disabled in config": "In der Konfiguration deaktiviert",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}Verbinde diesen Rechner, um seine MCP-Konfigurationen zu prüfen.",
  "Filesystem read access is required to inspect configurations on this machine.":
    "Zum Prüfen der Konfigurationen auf diesem Rechner ist Lesezugriff auf das Dateisystem nötig.",
  "Scanning…": "Wird gescannt…",
  "Refresh configurations": "Konfigurationen aktualisieren",
  "Could not inspect connections. {error}": "Verbindungen konnten nicht geprüft werden. {error}",
  "Undoing…": "Wird rückgängig gemacht…",
  Undo: "Rückgängig",
  "Reading native configurations…": "Native Konfigurationen werden gelesen…",
  "Rename…": "Umbenennen…",
  "Delete…": "Löschen…",
  Checking: "Wird geprüft",
  "Check again": "Erneut prüfen",
  Rescanning: "Wird erneut gescannt",
  Rescan: "Erneut scannen",
  "New design system": "Neues Designsystem",
  "Search design systems": "Designsysteme durchsuchen",
  "Search by name": "Nach Namen suchen",
  "Pending proposals": "Offene Vorschläge",
  "Loading proposals…": "Vorschläge werden geladen…",
  "No proposals are waiting for review.": "Keine Vorschläge warten auf Prüfung.",
  "New: ": "Neu: ",
  "Update: ": "Aktualisierung: ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "Designsysteme geben Designs in SpecWithCode deine echten Tokens und Komponenten. Die Systeme eines Projekts werden in seinem Ordner gespeichert und wandern mit dem Repository; Playground-Systeme bleiben auf diesem Rechner.",
  "Loading design systems…": "Designsysteme werden geladen…",
  "No design systems yet. Start one with New design system.":
    "Noch keine Designsysteme. Lege eines mit Neues Designsystem an.",
  Owner: "Eigentümer",
  Sources: "Quellen",
  Updated: "Aktualisiert",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} Tokens · {componentCount} Komponenten",
  "Loading…": "Wird geladen…",
  "Removing…": "Wird entfernt…",
  Remove: "Entfernen",
  "Installing…": "Wird installiert…",
  "Install / update agent": "Agent installieren / aktualisieren",
  "From the ACP Registry": "Aus der ACP Registry",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "Die ACP Registry ist der öffentliche Katalog von Coding-Agents auf Basis des Agent Client Protocol, eines offenen Standards, mit dem jede App jeden Agent steuern kann. Die App installiert den gewählten Agent auf diesem Rechner. {a}",
  "About ACP": "Über ACP",
  "More agents": "Weitere Agents",
  "Search the full registry, or add an agent by ID or local command":
    "Die gesamte Registry durchsuchen oder einen Agent per ID oder lokalem Befehl hinzufügen",
  "Search ACP Registry": "ACP Registry durchsuchen",
  "Search agents…": "Agents suchen…",
  "Enter manually": "Manuell eingeben",
  "Local ACP command": "Lokaler ACP-Befehl",
  "Searching the ACP Registry.": "ACP Registry wird durchsucht.",
  "Refreshing ACP Registry results.": "Ergebnisse der ACP Registry werden aktualisiert.",
  "Searching the registry...": "Registry wird durchsucht...",
  "No compatible agents found": "Keine kompatiblen Agents gefunden",
  "Try a broader search.": "Versuche eine breitere Suche.",
  "About {name}": "Über {name}",
  Added: "Hinzugefügt",
  "Logging out": "Abmeldung läuft",
  "Log out": "Abmelden",
  "Project for ACP sessions": "Projekt für ACP-Sitzungen",
  Loading: "Wird geladen",
  "List sessions": "Sitzungen auflisten",
  Refresh: "Aktualisieren",
  Imported: "Importiert",
  Importing: "Wird importiert",
  Import: "Importieren",
  Deleting: "Wird gelöscht",
  Delete: "Löschen",
  "Load more": "Mehr laden",
  "Agent providers": "Agent-Anbieter",
  "Configure non-secret routing. Headers are write-only.":
    "Routing ohne Geheimnisse konfigurieren. Header sind nur schreibbar.",
  "List providers": "Anbieter auflisten",
  "Project for ACP providers": "Projekt für ACP-Anbieter",
  Configured: "Konfiguriert",
  " · Required": " · Erforderlich",
  Saving: "Wird gespeichert",
  Disable: "Deaktivieren",
  "active chat limit": "Limit für aktive Chats",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} Chats",
  Custom: "Benutzerdefiniert",
  "No limit": "Kein Limit",
  "{input} chats": "{input} Chats",
  "Active chats to keep": "Aktive Chats, die bleiben",
  "Add an API account": "API-Konto hinzufügen",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "Turns in diesem Konto werden pro Token zu API-Preisen über seine Credits abgerechnet, nicht über dein Abo. Erstelle den Schlüssel in der {console}. Füge pro Schlüssel ein Konto hinzu; wenn einem die Credits ausgehen, kann ein angehaltener Thread im nächsten weiterlaufen.",
  "API key": "API-Schlüssel",
  "Workspace ID (optional)": "Workspace-ID (optional)",
  "A workspace ID starts with wrkspc_.": "Eine Workspace-ID beginnt mit wrkspc_.",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "Nötig für einen Schlüssel, der nicht auf einen Workspace beschränkt ist (Benutzerschlüssel, sk-ant-usr…). Kopiere sie unter Settings → Workspaces in der Claude Console.",
  "Name (optional)": "Name (optional)",
  "This device cannot change providers on that machine.":
    "Dieses Gerät kann die Anbieter auf diesem Rechner nicht ändern.",
  "Adding…": "Wird hinzugefügt…",
  "Add account": "Konto hinzufügen",
  "Add Claude account": "Claude-Konto hinzufügen",
  "Copy command": "Befehl kopieren",
  "Check sign-in": "Anmeldung prüfen",
  "e.g. Work or Marketing": "z. B. Arbeit oder Marketing",
  Done: "Fertig",
  "Finish later": "Später abschließen",
  "Adding account…": "Konto wird hinzugefügt…",
  Continue: "Weiter",
  "Add ChatGPT account": "ChatGPT-Konto hinzufügen",
  "e.g. Personal or Work": "z. B. Privat oder Arbeit",
  "Add an account or configure a provider on {environmentLabel}.":
    "Füge auf {environmentLabel} ein Konto hinzu oder konfiguriere einen Anbieter.",
  "Built-in providers": "Integrierte Anbieter",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "Grok Build CLI führt die grok-CLI aus, die bereits auf {environmentLabel} ist. Keine CLI dort? Füge stattdessen unten den Registry-Agent Grok Build hinzu; er installiert seine eigene Kopie.",
  "How to connect": "Verbindungsart",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Cursor-Konto (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "Führt den Befehl grok auf diesem Rechner aus, mit eigener Anmeldung oder einem xAI-API-Schlüssel.",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Für einen Cursor-Plan oder einen Cursor-API-Schlüssel. Nutzt das Cursor SDK; keine CLI nötig.",
  "Enter an official registry ID and any local executable or auth override.":
    "Gib eine offizielle Registry-ID und bei Bedarf eine lokale ausführbare Datei oder eine Auth-Überschreibung ein.",
  "Search registry": "Registry durchsuchen",
  Docs: "Doku",
  Label: "Bezeichnung",
  "Shown in the provider list.": "Wird in der Anbieterliste angezeigt.",
  "e.g. Work": "z. B. Arbeit",
  "Instance ID": "Instanz-ID",
  "Letters, digits, '-', or '_'.": "Buchstaben, Ziffern, '-' oder '_'.",
  "This driver has no required configuration. You can add the instance now.":
    "Dieser Treiber braucht keine Konfiguration. Du kannst die Instanz jetzt hinzufügen.",
  Back: "Zurück",
  "Configure manually": "Manuell konfigurieren",
  "{claudeAI}Add Claude account": "{claudeAI}Claude-Konto hinzufügen",
  Next: "Weiter",
  "Continue to sign-in": "Weiter zur Anmeldung",
  "Add instance": "Instanz hinzufügen",
  "Add a CLIProxyAPI usage hub": "CLIProxyAPI-Nutzungs-Hub hinzufügen",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "Liest die Kontingente von Codex-Konten auf {environmentLabel}. Claude-Konten werden übersprungen. Dabei werden keine Chatmodelle verbunden und kein Agent angemeldet. Der Schlüssel bleibt auf diesem Server.",
  "Hub URL": "Hub-URL",
  "Management key": "Verwaltungsschlüssel",
  "Label (optional)": "Bezeichnung (optional)",
  "Defaults to the hub's host name": "Standardmäßig der Hostname des Hubs",
  "Add hub": "Hub hinzufügen",
  "automatic review": "automatische Prüfung",
  "review depth": "Prüftiefe",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "Wird von oben nach unten versucht; prüfen tut das erste bereite Modell außerhalb der Familie des Autors.{policyTooltip}",
  "reviewer order": "Prüferreihenfolge",
  "No providers available": "Keine Anbieter verfügbar",
  Default: "Standard",
  "{value}Availability follows the {button} rules.":
    "{value}Die Verfügbarkeit folgt den Regeln der {button}.",
  "This project's own order; reset it to use the {button}.":
    "Eigene Reihenfolge dieses Projekts; setze sie zurück, um die {button} zu nutzen.",
  "app-wide reviewer order": "App-weite Prüferreihenfolge",
  "App-wide for this machine; a project can set its own in its settings.":
    "App-weit für diesen Rechner; ein Projekt kann in seinen Einstellungen eine eigene festlegen.",
  "fallback order": "Ausweichreihenfolge",
  "response style": "Antwortstil",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "Ändert, was Koordinatoren, Worker und Threads schreiben, für jeden Anbieter. Die Antwort-Schaltfläche im Kopf eines Threads oder Projekts legt ihn für dieses Projekt fest. „Was Threads anzeigen“ ändert nur, wie viel von ihrer Arbeit angezeigt wird. Neue Turns nutzen den gespeicherten Stil.",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "Gilt für Claude-Code-Anbieter mit nativer Workflow-Unterstützung. Bereits laufende Worker behalten ihre Starteinstellungen.",
  "agent instructions": "Agent-Anweisungen",
  "Mixed. Enter instructions to apply to all selected targets.":
    "Gemischt. Gib Anweisungen ein, die für alle ausgewählten Ziele gelten sollen.",
  "Add project conventions, goals, and verification rules.":
    "Füge Projektkonventionen, Ziele und Prüfregeln hinzu.",
  "Add your working preferences and shared rules.":
    "Füge deine Arbeitsvorlieben und gemeinsamen Regeln hinzu.",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "SpecWithCode fügt danach eigene Regeln hinzu (Antwortstil, Sicherheit und Orchestrierung); Bearbeiten oder Leeren dieses Textes entfernt sie nie. Native Projektanweisungen bleiben enthalten. Sie erreichen jeden Koordinator und Worker in Claude Code, Codex, Grok Build, OpenCode und ACP-Agents sowie Claude-Workflow-Worker. Neue Sitzungen und fortgesetzte Turns nutzen die gespeicherten Regeln; laufende Worker behalten ihren Startkontext.",
  "Effective instructions preview": "Vorschau der wirksamen Anweisungen",
  "Global instructions": "Globale Anweisungen",
  "Global instructions + project additions": "Globale Anweisungen + Projektergänzungen",
  "Connect a selected environment to edit agent instructions.":
    "Verbinde eine ausgewählte Umgebung, um Agent-Anweisungen zu bearbeiten.",
  "Stored secret, enter a new value to replace":
    "Geheimnis gespeichert, zum Ersetzen einen neuen Wert eingeben",
  "Not set": "Nicht festgelegt",
  "Bitbucket sign-in method": "Bitbucket-Anmeldemethode",
  "Access token": "Zugriffstoken",
  "Atlassian account email": "E-Mail des Atlassian-Kontos",
  "API token": "API-Token",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "Ohne gespeichertes Token nutzt der Server seine Umgebungsvariablen STUDIO_BITBUCKET_*.",
  "branch naming": "Branch-Benennung",
  "branch prefix": "Branch-Präfix",
  "No prefix": "Kein Präfix",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "Das Modell wählt ein Präfix, das die Arbeit beschreibt, etwa feat/add-search, fix/login-timeout oder refactor/auth.",
  "branch naming instructions": "Anweisungen zur Branch-Benennung",
  "Use feature/ followed by the issue ID and a short description.":
    "Nutze feature/, gefolgt von der Issue-ID und einer kurzen Beschreibung.",
  Copy: "Kopieren",
  "This device cannot read that machine's settings.":
    "Dieses Gerät kann die Einstellungen dieses Rechners nicht lesen.",
  "Add to Chrome": "Zu Chrome hinzufügen",
  "(opens the Chrome Web Store)": "(öffnet den Chrome Web Store)",
  "Chrome Web Store link": "Link zum Chrome Web Store",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "Installiere sie in Chrome auf {machine}: Kopiere den Link und öffne ihn dort, im Profil, das Agents nutzen sollen.",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "Dieser Code funktioniert nur in Chrome auf {machine}, nicht in Chrome auf {thisComputer}.",
  "Pairing code": "Kopplungscode",
  "pairing code": "Kopplungscode",
  "Reset code": "Code zurücksetzen",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "Du bist auf {b}. Hier wird Chrome auf {b2} eingerichtet, einem anderen Computer; sein Kopplungscode funktioniert hier in Chrome nicht.",
  "Set up Chrome on {thisComputer}": "Chrome auf {thisComputer} einrichten",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "Jeder Chat, Projekt-Thread und Percy auf {machine} nutzt mit jedem Anbieter gleichzeitig das gekoppelte Chrome-Profil. Jeder arbeitet in eigenen Tabs, in der blauen SpecWithCode-Tabgruppe. Threads auf deinen anderen verbundenen Rechnern können es ebenfalls nutzen, sobald du den Rechner hier erlaubst.",
  "Test connection": "Verbindung testen",
  Reconnect: "Neu verbinden",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "Dieses Gerät kann Chrome auf {machine} sehen, aber nicht koppeln oder testen.",
  "Reading Chrome on {machine}…": "Chrome auf {machine} wird gelesen…",
  "Pair another Chrome profile": "Weiteres Chrome-Profil koppeln",
  "Your other machines": "Deine anderen Rechner",
  "was declined": "wurde abgelehnt",
  "This device cannot change who may use {machine}'s Chrome.":
    "Dieses Gerät kann nicht ändern, wer Chrome auf {machine} nutzen darf.",
  "Checked {value}": "Geprüft {value}",
  Answered: "Beantwortet",
  "No answer": "Keine Antwort",
  "Use SpecWithCode Browser in Claude threads": "SpecWithCode Browser in Claude-Threads nutzen",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Solange ein Chrome-Profil mit {machine} gekoppelt ist, starten Claude-Threads dort ohne Claude in Chrome, damit Agents das oben genannte Profil nutzen, statt dich nach einem Browser zu fragen. Aus behält Claude in Chrome bei. Gilt ab der nächsten Nachricht eines Threads.",
  "A thread no longer listed": "Ein Thread, der nicht mehr aufgeführt ist",
  "{span} on {machine}": "{span} auf {machine}",
  "Untitled thread": "Unbenannter Thread",
  "Paired Chrome profiles": "Gekoppelte Chrome-Profile",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · Erweiterung {extensionVersion} · verbunden {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "Von Hand geladen, daher aktualisiert sie sich nicht selbst. Entferne sie unter {code}, dann {a} und kopple sie unter Weiteres Chrome-Profil koppeln mit demselben Namen.",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "füge sie aus dem Chrome Web Store hinzu{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · {tabs} Tab · letzte Aktion {value2}",
  "Recent agent actions": "Letzte Agent-Aktionen",
  "Quit {name} to import": "{name} beenden, um zu importieren",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "{name} ist geöffnet, daher können seine Cookies noch nicht gelesen werden. Beende es und fahre dann fort.",
  "I’ve quit it": "Ich habe es beendet",
  "Let SpecWithCode read {name}’s cookies": "SpecWithCode die Cookies von {name} lesen lassen",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "Zum Importieren von Cookies aus {name} braucht SpecWithCode Festplattenvollzugriff. Schalte ihn in den Systemeinstellungen ein und komm zurück, um den Import abzuschließen. Danach kannst du ihn wieder entziehen.",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "Zugriff ist weiterhin nötig. Wenn du ihn gerade erlaubt hast, beende SpecWithCode, öffne es erneut und wiederhole den Import.",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "Wenn sich der Zugriff nach dem Erlauben nicht aktualisiert, beende SpecWithCode, öffne es erneut und wiederhole den Import.",
  "Import from {name}": "Aus {name} importieren",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "Wähle, welche Cookies für {destinationEnvironmentName} importiert werden.",
  From: "Von",
  Into: "Nach",
  "New profile": "Neues Profil",
  "Created for these cookies": "Für diese Cookies erstellt",
  "Existing profile": "Vorhandenes Profil",
  "Importing cookies": "Cookies werden importiert",
  "This may take a moment.": "Das kann einen Moment dauern.",
  "Importing…": "Wird importiert…",
  "Checking {sourceName}": "{sourceName} wird geprüft",
  "Checking Full Disk Access.": "Festplattenvollzugriff wird geprüft.",
  "Checking whether the browser has closed.": "Es wird geprüft, ob der Browser geschlossen ist.",
  "Checking access…": "Zugriff wird geprüft…",
  "No cookies found": "Keine Cookies gefunden",
  Skipped: "Übersprungen",
  "Couldn’t import from {name}": "Import aus {name} fehlgeschlagen",
  "Try again": "Erneut versuchen",
  "link target": "Linkziel",
  Shortcut: "Tastenkürzel",
  "Press your shortcut. Esc cancels.": "Drücke dein Tastenkürzel. Esc bricht ab.",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "Gespeichert, aber das Tastenkürzel braucht Aufmerksamkeit. Hilfe findest du unter Erweitert.",
  "Shortcut removed.": "Tastenkürzel entfernt.",
  "Review the change below to remove your shortcut.":
    "Prüfe die Änderung unten, um dein Tastenkürzel zu entfernen.",
  "Review the change below, then save your shortcut.":
    "Prüfe die Änderung unten und speichere dann dein Tastenkürzel.",
  "There's no capture shortcut to remove.": "Es gibt kein Aufnahme-Tastenkürzel zum Entfernen.",
  "This shortcut is already set up.": "Dieses Tastenkürzel ist bereits eingerichtet.",
  "Shortcut changes": "Änderungen am Tastenkürzel",
  "Only these changes will be saved. We'll keep a backup.":
    "Nur diese Änderungen werden gespeichert. Wir behalten eine Sicherung.",
  "Save shortcut": "Tastenkürzel speichern",
  "Remove shortcut": "Tastenkürzel entfernen",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "Erlaube SpecWithCode, deine Desktop-Einstellungen zu lesen. Du prüfst alle Änderungen hier, bevor sie gespeichert werden.",
  "Preparing changes…": "Änderungen werden vorbereitet…",
  "Review changes": "Änderungen prüfen",
  "Update SpecWithCode to finish setting up your shortcut.":
    "Aktualisiere SpecWithCode, um die Einrichtung deines Tastenkürzels abzuschließen.",
  "Connecting to your desktop…": "Verbindung zu deinem Desktop wird hergestellt…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "Starte SpecWithCode neu, um die Verbindung deines Tastenkürzels abzuschließen.",
  Troubleshooting: "Fehlerbehebung",
  "Settings file": "Einstellungsdatei",
  "SpecWithCode also reads any files included by this file.":
    "SpecWithCode liest auch alle Dateien, die diese Datei einbindet.",
  "Linked to {resolvedPath}. The link will be kept.":
    "Verknüpft mit {resolvedPath}. Die Verknüpfung bleibt erhalten.",
  "Choose a different file…": "Andere Datei wählen…",
  "Remove shortcut…": "Tastenkürzel entfernen…",
  "Use your desktop's shortcut settings file. {value}":
    "Nutze die Tastenkürzel-Einstellungsdatei deines Desktops. {value}",
  "Backup: {backupPath}": "Sicherung: {backupPath}",
  "Manual setup": "Manuelle Einrichtung",
  "{value} Change the keys if needed.": "{value} Ändere die Tasten bei Bedarf.",
  "Copy shortcut": "Tastenkürzel kopieren",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "Schalte die Aufnahme in SpecWithCode aus, um sie zu stoppen. Entferne das Tastenkürzel aus {desktop}, um die Tasten freizugeben.",
  "I've added the shortcut": "Ich habe das Tastenkürzel hinzugefügt",
  "Reconnect ChatGPT": "ChatGPT neu verbinden",
  "On OpenAI, sign in with the account you choose here.":
    "Melde dich bei OpenAI mit dem Konto an, das du hier wählst.",
  "ChatGPT account to connect": "Zu verbindendes ChatGPT-Konto",
  "Use a different account": "Anderes Konto verwenden",
  "Continue with ChatGPT": "Mit ChatGPT fortfahren",
  "Manage usage": "Nutzung verwalten",
  "Your ChatGPT plan is connected": "Dein ChatGPT-Tarif ist verbunden",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "Berechtigte Nutzung in SpecWithCode läuft über deinen ChatGPT-Tarif. Verwalte deine geteilte Nutzung und alle Credit-Einstellungen in ChatGPT.",
  "{providerName} on {environmentLabel}": "{providerName} auf {environmentLabel}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "Agents veröffentlichen, lesen Dashboards und füllen Formulare in deinem echten Chrome aus, als du angemeldet. Wähle den Computer, dessen Chrome du einrichtest: Chrome koppelt sich nur mit SpecWithCode auf seinem eigenen Computer.",
  "Connect a machine to set up Chrome on it.":
    "Verbinde einen Rechner, um Chrome darauf einzurichten.",
  "This computer": "Dieser Computer",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "Mit der Erweiterung oben nicht nötig. Nur öffnen, wenn du auf {machine} auch die Erweiterung Claude in Chrome von Anthropic nutzt.",
  "Claude in Chrome on {machine}": "Claude in Chrome auf {machine}",
  "Checked {value}{value2}": "Geprüft {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "Chrome auf {machine} zeigt jetzt Connect in der Erweiterung. Drücke es im Profil {AGENT_CHROME_PROFILE}. Es wird bis zu 2 Minuten gewartet.",
  "This device can view {machine}'s Chrome but not test it.":
    "Dieses Gerät kann Chrome auf {machine} sehen, aber nicht testen.",
  "Connected browsers": "Verbundene Browser",
  " · in use": " · in Verwendung",
  "How each provider reaches Chrome": "Wie jeder Anbieter Chrome erreicht",
  "Let {names} share Claude's browser": "{names} den Browser von Claude mitnutzen lassen",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "Füge diesen Eintrag zu den MCP-Einstellungen des Anbieters auf diesem Rechner hinzu und starte dann einen neuen Thread. Es nutzt dieselbe Erweiterung und dasselbe Chrome-Profil.",
  "Set up Claude in Chrome": "Claude in Chrome einrichten",
  "Signed in as {redactedSensitiveText}.": "Angemeldet als {redactedSensitiveText}.",
  "Checking your Codex CLI...": "Deine Codex CLI wird geprüft...",
  "Code with your ChatGPT subscription.": "Programmiere mit deinem ChatGPT-Abo.",
  Ready: "Bereit",
  "Use existing CLI": "Vorhandene CLI nutzen",
  "Open sign-in page": "Anmeldeseite öffnen",
  "Finishing sign-in...": "Anmeldung wird abgeschlossen...",
  "Retry connection": "Verbindung erneut versuchen",
  "Open ChatGPT sign-in": "ChatGPT-Anmeldung öffnen",
  "Signing in...": "Anmeldung läuft...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "Wenn die Anmeldung nicht zu SpecWithCode zurückkehrt, füge die URL der letzten localhost-Seite ein.",
  "ChatGPT sign-in redirect URL": "Weiterleitungs-URL der ChatGPT-Anmeldung",
  "Paste the URL from the sign-in tab": "URL aus dem Anmelde-Tab einfügen",
  Connect: "Verbinden",
  "Try sign-in in your browser": "Anmeldung im Browser versuchen",
  "Other ways to connect": "Andere Verbindungswege",
  "Use SpecWithCode desktop for automatic return":
    "SpecWithCode Desktop für automatische Rückkehr nutzen",
  "Having trouble signing in?": "Probleme bei der Anmeldung?",
  "Connected to ChatGPT.": "Mit ChatGPT verbunden.",
  "Setting up...": "Wird eingerichtet...",
  "Reconnect account": "Konto neu verbinden",
  "Codex setup": "Codex-Einrichtung",
  "Change account": "Konto wechseln",
  Disconnect: "Trennen",
  "Could not read Codex setup status. Reconnect and try again.":
    "Der Einrichtungsstatus von Codex konnte nicht gelesen werden. Verbinde neu und versuche es erneut.",
  "Codex binary path": "Pfad zur Codex-Binärdatei",
  "Could not read runtime path": "Laufzeitpfad konnte nicht gelesen werden",
  "Not installed": "Nicht installiert",
  "Codex home path": "Codex-Home-Pfad",
  "Codex shadow home path": "Codex-Schatten-Home-Pfad",
  "Not used": "Nicht verwendet",
  "Sign in to SpecWithCode Connect": "Bei SpecWithCode Connect anmelden",
  "Use SpecWithCode Connect": "SpecWithCode Connect nutzen",
  "Retrying…": "Neuer Versuch…",
  "Retry now": "Jetzt erneut versuchen",
  "Show less": "Weniger anzeigen",
  "Connect a machine to see its MCP servers.":
    "Verbinde einen Rechner, um seine MCP-Server zu sehen.",
  "Granted scopes": "Erteilte Berechtigungen",
  "Pairing link scopes": "Berechtigungen des Kopplungslinks",
  "Create a new link to share from this client.":
    "Erstelle einen neuen Link zum Teilen von diesem Client.",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "Noch keine Adresse, die ein anderer Rechner öffnen kann. Schalte oben SpecWithCode Connect, Tailscale HTTPS oder Netzwerkzugriff ein, um einen teilbaren Link zu erhalten, oder kopiere den Code und gib ihn mit der Adresse dieses Rechners ein.",
  Share: "Teilen",
  "Copy code": "Code kopieren",
  "Show link": "Link anzeigen",
  "Show code": "Code anzeigen",
  "Hosted app pairing link": "Kopplungslink der gehosteten App",
  "Pairing link": "Kopplungslink",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "Kopieren in die Zwischenablage ist hier nicht möglich. Öffne oder kopiere diesen Link der gehosteten App manuell auf dem Gerät, das du verbinden willst.",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "Kopieren in die Zwischenablage ist hier nicht möglich. Öffne oder kopiere diese vollständige Kopplungs-URL manuell auf dem Gerät, das du verbinden willst.",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "Kopieren in die Zwischenablage ist hier nicht möglich. Kopiere diesen Code manuell in einen anderen Client.",
  "Pairing link — scan to open on another device":
    "Kopplungslink – scannen, um ihn auf einem anderen Gerät zu öffnen",
  "Revoking…": "Wird widerrufen…",
  Revoke: "Widerrufen",
  "Endpoint the pairing QR code and URL use": "Adresse, die QR-Code und URL der Kopplung nutzen",
  "Reach this machine via": "Diesen Rechner erreichen über",
  "Copy link": "Link kopieren",
  "Copy code only": "Nur Code kopieren",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "Kein QR-Code für diese Adresse. Ein anderes Gerät, das einen Loopback-Link scannt, würde sich selbst anwählen; kopiere stattdessen die URL zur Nutzung auf diesem Rechner.",
  "Client scopes": "Client-Berechtigungen",
  "Revoke others": "Andere widerrufen",
  "Revoke {count} unused": "{count} ungenutzte widerrufen",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "Per Link oder Code gekoppelte Computer-Anmeldungen ohne Verbindung seit 24 Stunden",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "{count} Computer-Anmeldungen widerrufen, die seit 24 Stunden keine Verbindung hatten? Ein Computer, der nur einen Tag ausgeschaltet war, gehört dazu und braucht einen neuen Kopplungslink oder Code. Diese App, verbundene Clients, Telefone, Ihre anderen Maschinen und deren Schlüssel bleiben erhalten.",
  "Revoked {count} unused sign-ins": "{count} ungenutzte Anmeldungen widerrufen",
  "Could not revoke {count} sign-ins": "{count} Anmeldungen konnten nicht widerrufen werden",
  "Create link": "Link erstellen",
  "Create pairing link": "Kopplungslink erstellen",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "Erzeuge einen einmaligen Link, mit dem sich ein anderes Gerät als autorisierter Client mit diesem Backend koppeln kann.",
  "Client label (optional)": "Client-Bezeichnung (optional)",
  "e.g. Living room iPad": "z. B. iPad im Wohnzimmer",
  "Limit what the paired client can do.": "Begrenze, was der gekoppelte Client tun darf.",
  "Read only": "Nur lesen",
  Standard: "Standard",
  "Select at least one permission.": "Wähle mindestens eine Berechtigung.",
  "This client can create or revoke access for other devices.":
    "Dieser Client kann Zugriff für andere Geräte erteilen oder widerrufen.",
  "Creating…": "Wird erstellt…",
  "No pairing links or client sessions.": "Keine Kopplungslinks oder Client-Sitzungen.",
  "Setup required": "Einrichtung erforderlich",
  "Set as default": "Als Standard festlegen",
  "Reachable at": "Erreichbar unter",
  "Connection path": "Verbindungsweg",
  "Retry update": "Aktualisierung erneut versuchen",
  Update: "Aktualisieren",
  "Connect from this device": "Von diesem Gerät verbinden",
  "This client cannot connect to this machine.":
    "Dieser Client kann sich nicht mit diesem Rechner verbinden.",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "Steuert die Verbindung dieses Geräts. Stoppt keine Arbeit auf dem anderen Rechner und ändert nicht dessen Berechtigungen.",
  "Hide routes": "Routen ausblenden",
  Routes: "Routen",
  "Copy MCP URL": "MCP-URL kopieren",
  "Copy public MCP URL": "Öffentliche MCP-URL kopieren",
  "Copy trace ID": "Trace-ID kopieren",
  "Remove from this device…": "Von diesem Gerät entfernen…",
  "Sign in": "Anmelden",
  Host: "Host",
  "Paste a full pairing URL here to fill both fields automatically.":
    "Füge hier eine vollständige Kopplungs-URL ein, um beide Felder automatisch auszufüllen.",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "Dieser Rechner ist in deinem SpecWithCode-Connect-Konto. Diese App kann ihn auch über Connect öffnen.",
  "Add SpecWithCode Connect": "SpecWithCode Connect hinzufügen",
  "Add route": "Route hinzufügen",
  "SSH host or alias": "SSH-Host oder Alias",
  "Search hosts or type devbox": "Hosts suchen oder devbox eingeben",
  "Loading hosts…": "Hosts werden geladen…",
  Username: "Benutzername",
  root: "root",
  Port: "Port",
  "Enable network access": "Netzwerkzugriff aktivieren",
  Retry: "Erneut versuchen",
  "Switch to Windows": "Zu Windows wechseln",
  "WSL backend couldn't start: {preflightError}":
    "WSL-Backend konnte nicht starten: {preflightError}",
  Off: "Aus",
  "Default distro": "Standard-Distribution",
  "Run WSL only": "Nur WSL ausführen",
  "Enable Tailscale HTTPS": "Tailscale HTTPS aktivieren",
  "More actions for this machine": "Weitere Aktionen für diesen Rechner",
  "Up to date": "Aktuell",
  "This connection can create access links but cannot view authorized clients.":
    "Diese Verbindung kann Zugriffslinks erstellen, aber keine autorisierten Clients anzeigen.",
  "Enable network access?": "Netzwerkzugriff aktivieren?",
  "Disable network access?": "Netzwerkzugriff deaktivieren?",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "Lass deine anderen Geräte über dein lokales Netzwerk eine Verbindung zu SpecWithCode herstellen. Dieser Modus nutzt einfaches HTTP, der Datenverkehr ist also nicht verschlüsselt: Jeder im selben Netzwerk kann die Anmeldung abfangen und damit die App steuern. Schalte ihn nur in einem vertrauenswürdigen Netzwerk ein und nutze für Fernzugriff SpecWithCode Connect oder Tailscale HTTPS. Kopple Geräte, um ihnen Zugriff zu geben. Die App wird neu gestartet.",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "Über dein lokales Netzwerk verbundene Geräte werden getrennt. Bestehende Tunnel wie SpecWithCode Connect oder Tailscale HTTPS funktionieren weiter. SpecWithCode wird neu gestartet.",
  "Restarting…": "Neustart…",
  "Restart and enable": "Neu starten und aktivieren",
  "Restart and disable": "Neu starten und deaktivieren",
  "Turn off WSL and switch back to Windows?": "WSL ausschalten und zurück zu Windows wechseln?",
  "Disable WSL backend?": "WSL-Backend deaktivieren?",
  "Switch WSL distro?": "WSL-Distribution wechseln?",
  "Start the WSL backend": "WSL-Backend starten",
  "Run only the WSL backend?": "Nur das WSL-Backend ausführen?",
  "Re-enable the Windows backend?": "Windows-Backend wieder aktivieren?",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "SpecWithCode startet auf dem Windows-Backend neu. In WSL geöffnete Threads und Projekte bleiben sicher in der Distribution und sind wieder verfügbar, wenn du WSL erneut aktivierst.",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "Das WSL-Backend wird gestoppt. In WSL geöffnete Threads und Projekte bleiben sicher in der Distribution, sind in SpecWithCode aber nicht verfügbar, bis du WSL erneut aktivierst.",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "SpecWithCode startet das WSL-Backend in der neuen Distribution neu. Sitzungen, die noch in der aktuellen Distribution laufen, werden unterbrochen.",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "Das WSL-Backend neben dem Windows-Backend ausführen oder das Windows-Backend stoppen und nur WSL nutzen? Du kannst das später in den Einstellungen ändern.",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "SpecWithCode startet neu und startet nur das WSL-Backend. Deine Projekte auf der Windows-Seite sind erst wieder erreichbar, wenn du das ausschaltest.",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "SpecWithCode startet neu und bringt das Windows-Backend neben WSL wieder hoch.",
  "Applying…": "Wird angewendet…",
  "Use only WSL": "Nur WSL nutzen",
  "Run both backends": "Beide Backends ausführen",
  "Disable WSL": "WSL deaktivieren",
  "Switch distro": "Distribution wechseln",
  "Disable Tailscale HTTPS?": "Tailscale HTTPS deaktivieren?",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "SpecWithCode startet das lokale Backend ohne Tailscale Serve neu.",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "Tailscale stellt für den SpecWithCode-Dienst auf diesem Computer kein HTTPS mehr bereit.",
  "Set up Tailscale HTTPS?": "Tailscale HTTPS einrichten?",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "SpecWithCode startet das lokale Backend mit aktiviertem Tailscale Serve neu und bittet Tailscale, HTTPS-Verkehr an dieses Backend weiterzuleiten.",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "Tailscale stellt HTTPS in deinem Tailnet bereit und leitet es an den SpecWithCode-Dienst auf diesem Computer weiter.",
  "HTTPS port": "HTTPS-Port",
  "Enter a port from 1 to 65535.": "Gib einen Port von 1 bis 65535 ein.",
  "HTTPS endpoint": "HTTPS-Adresse",
  "Pending MagicDNS endpoint": "Ausstehende MagicDNS-Adresse",
  Enable: "Aktivieren",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "Kopple diesen Rechner erneut über eine andere Adresse, etwa seinen Tailscale-Namen. Er wird den vorhandenen Routen hinzugefügt, statt als zweiter Rechner zu erscheinen.",
  value: "Wert",
  "Choice value": "Wert der Auswahl",
  "Choice label": "Bezeichnung der Auswahl",
  "{switch}Default": "{switch}Standard",
  "Default choice": "Standardauswahl",
  "Remove choice": "Auswahl entfernen",
  "Option {value}": "Option {value}",
  "Option id": "Options-ID",
  "Custom…": "Benutzerdefiniert…",
  "Option label": "Optionsbezeichnung",
  "Option type": "Optionstyp",
  Toggle: "Schalter",
  Choices: "Auswahlmöglichkeiten",
  "Add choice": "Auswahl hinzufügen",
  "Options shown in the composer": "Im Eingabefeld angezeigte Optionen",
  "Copy options from a built-in model": "Optionen von einem integrierten Modell kopieren",
  "Copy from…": "Kopieren von…",
  "No custom options. The composer uses the provider's default options.":
    "Keine benutzerdefinierten Optionen. Das Eingabefeld nutzt die Standardoptionen des Anbieters.",
  "Custom option": "Benutzerdefinierte Option",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "Jev von TypeSafe wählt in deutlich unter einer Sekunde eine Option aus einer festen Liste und kostet fast nichts. Wenn der Koordinator nicht sagt, ob eine Aufgabe komplex oder Routine ist, wählt Jev die Spur und legt die Art der Arbeit fest, wenn die Schlüsselwortregeln unsicher sind. Der Koordinator kann ihm auch jede Multiple-Choice-Frage stellen. Ist Jev langsam oder nicht erreichbar, behält das Routing die Antwort der Regeln bei.",
  "Decision model provider": "Anbieter des Entscheidungsmodells",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "Jev antwortet, sobald ein Schlüssel gespeichert ist. Erstelle einen unter {a}. Er bleibt im Geheimnisspeicher dieses Rechners und wird nur an {label} gesendet.",
  Saved: "Gespeichert",
  "Connect to this machine to see design systems.":
    "Verbinde dich mit diesem Rechner, um Designsysteme zu sehen.",
  "This window may not read design systems.": "Dieses Fenster kann keine Designsysteme lesen.",
  "Open {title}": "{title} öffnen",
  "Add device host": "Gerätehost hinzufügen",
  "Edit device host": "Gerätehost bearbeiten",
  "{value} Hosts on the same machine are skipped.":
    "{value} Hosts auf demselben Rechner werden übersprungen.",
  "Mac mini": "Mac mini",
  "SSH target": "SSH-Ziel",
  "user@host or SSH alias": "user@host oder SSH-Alias",
  "SSH options": "SSH-Optionen",
  "Identity file": "Identitätsdatei",
  "SSH config default": "Standard aus der SSH-Konfiguration",
  "Optional. Resolved separately on each environment.":
    "Optional. Wird in jeder Umgebung separat aufgelöst.",
  "Checking environments…": "Umgebungen werden geprüft…",
  "Connection checks passed": "Verbindungsprüfungen bestanden",
  "Check access before saving": "Zugriff vor dem Speichern prüfen",
  "Already available locally": "Lokal bereits verfügbar",
  Failed: "Fehlgeschlagen",
  Connected: "Verbunden",
  "Show error": "Fehler anzeigen",
  "Save host": "Host speichern",
  "Add host": "Host hinzufügen",
  "Connect a selected environment to manage device hosts.":
    "Verbinde eine ausgewählte Umgebung, um Gerätehosts zu verwalten.",
  "No device hosts.": "Keine Gerätehosts.",
  "iOS available": "iOS verfügbar",
  "Android available": "Android verfügbar",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "Die Android-Geräteliste ist möglicherweise unvollständig. Aktualisiere die Geräte, um es erneut zu versuchen.",
  "Connection failed": "Verbindung fehlgeschlagen",
  Edit: "Bearbeiten",
  "Copied trace ID": "Trace-ID kopiert",
  "Copy full trace ID": "Vollständige Trace-ID kopieren",
  Memory: "Speicher",
  Type: "Typ",
  Kill: "Beenden",
  "No live descendant processes found.": "Keine laufenden Nachfahrprozesse gefunden.",
  "Avg {value}%, peak {value2}%": "Mittel {value} %, Spitze {value2} %",
  "Process history period": "Zeitraum des Prozessverlaufs",
  Process: "Prozess",
  "CPU Time": "CPU-Zeit",
  Current: "Aktuell",
  Average: "Mittel",
  Peak: "Spitze",
  "Max Mem": "Max. Speicher",
  "Checked unavailable": "Geprüft, nicht verfügbar",
  Checked: "Geprüft",
  "Connect an environment to see diagnostics.": "Verbinde eine Umgebung, um die Diagnose zu sehen.",
  "Checking diagnostics access…": "Zugriff auf die Diagnose wird geprüft…",
  "Refresh process diagnostics": "Prozessdiagnose aktualisieren",
  "Child Processes": "Kindprozesse",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Gesamte CPU der laufenden Kindprozesse des aktuellen Serverprozesses. Desktop-Shell und andere Elternprozesse sind nicht enthalten.",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Gesamter residenter Speicher der laufenden Kindprozesse des aktuellen Serverprozesses. Desktop-Shell und andere Elternprozesse sind nicht enthalten.",
  "Server PID": "Server-PID",
  "Loading live processes...": "Laufende Prozesse werden geladen...",
  "Refresh resource history": "Ressourcenverlauf aktualisieren",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "Ungefähre aktive CPU-Zeit des SpecWithCode-Server-Stammprozesses und seiner Nachfahren im gewählten Zeitraum. Sie wächst nur, solange erfasste Prozesse CPU nutzen, und ältere Messwerte fallen heraus, wenn sich das Fenster verschiebt.",
  Samples: "Messwerte",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "Prozessmesswerte, die der Server im Speicher hält. Sie werden beim Neustart des Servers zurückgesetzt.",
  Interval: "Intervall",
  Processes: "Prozesse",
  "Collecting process resource samples...": "Ressourcenmesswerte der Prozesse werden gesammelt...",
  "No process resource samples found for this window.":
    "Für diesen Zeitraum gibt es keine Ressourcenmesswerte.",
  "Open logs folder": "Logordner öffnen",
  "Refresh trace diagnostics": "Trace-Diagnose aktualisieren",
  Spans: "Spans",
  Failures: "Fehler",
  "Slow Spans": "Langsame Spans",
  "Spans at or above the configured slow-span threshold.":
    "Spans ab dem konfigurierten Schwellenwert für langsame Spans.",
  "Parse Errors": "Parse-Fehler",
  "Loading failures...": "Fehler werden geladen...",
  "No failed spans found.": "Keine fehlgeschlagenen Spans gefunden.",
  "Loading failure groups...": "Fehlergruppen werden geladen...",
  "No repeated failures found.": "Keine wiederholten Fehler gefunden.",
  "Loading slow spans...": "Langsame Spans werden geladen...",
  "No spans found.": "Keine Spans gefunden.",
  Time: "Zeit",
  Level: "Stufe",
  Span: "Span",
  Message: "Nachricht",
  Trace: "Trace",
  "Loading recent logs...": "Neueste Logs werden geladen...",
  "No warnings or errors found.": "Keine Warnungen oder Fehler gefunden.",
  "Loading span names...": "Span-Namen werden geladen...",
  Icon: "Symbol",
  detected: "erkannt",
  default: "Standard",
  "Connection paths to {destinationLabel}": "Verbindungswege zu {destinationLabel}",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "Werden in der bevorzugten Reihenfolge versucht. Kann einer keine Verbindung herstellen, wird ein anderer versucht. Ziehe, um die Reihenfolge zu ändern. Eine Adresse kann über einen anderen Rechner weiterleiten; die Identität des Ziels muss trotzdem übereinstimmen.",
  "Add connection path": "Verbindungsweg hinzufügen",
  "Remove route": "Route entfernen",
  "In use": "In Verwendung",
  "Saved alternative": "Gespeicherte Alternative",
  "Connected to": "Verbunden mit",
  Destination: "Ziel",
  "Address: {address}": "Adresse: {address}",
  "Identity verified by the current connection.":
    "Identität durch die aktuelle Verbindung bestätigt.",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "Wird verwendet, wenn Verbindungsreihenfolge und Verfügbarkeit ihn auswählen. Die Identität wird beim Verbinden geprüft.",
  " Found automatically.": " Automatisch gefunden.",
  "Featured ACP providers": "Empfohlene ACP-Anbieter",
  "Added · check setup": "Hinzugefügt · Einrichtung prüfen",
  "Checking registry…": "Registry wird geprüft…",
  "Registry unavailable": "Registry nicht verfügbar",
  "Unavailable on this environment": "In dieser Umgebung nicht verfügbar",
  "Add another GitHub account": "Weiteres GitHub-Konto hinzufügen",
  "Preparing…": "Wird vorbereitet…",
  Manage: "Verwalten",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "Füge einen Agent hinzu, schließe seine Anmeldung ab und wähle dann seine Modelle im Chat. Registry-Agents arbeiten im Projektordner; Projekte mit zusätzlichen freigegebenen Ordnern benötigen derzeit Codex, Claude oder Muse Code.",
  "Main machine": "Hauptrechner",
  "Another machine": "Anderer Rechner",
  "Invitation line for the main machine": "Einladungszeile für den Hauptrechner",
  " Use it within an hour; it works once.":
    " Innerhalb einer Stunde nutzen; sie funktioniert einmal.",
  "Revoke this line": "Diese Zeile widerrufen",
  "Name on the main machine (optional)": "Name auf dem Hauptrechner (optional)",
  "Revoked. That line no longer works anywhere.":
    "Widerrufen. Diese Zeile funktioniert nirgends mehr.",
  "Making the line…": "Zeile wird erstellt…",
  "Manage access required": "Zugriffsverwaltung erforderlich",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "Tailscale ist hier aus, daher nutzt die Zeile SpecWithCode Connect.",
  "Install Tailscale": "Tailscale installieren",
  "Or in Terminal:": "Oder im Terminal:",
  "Command that installs Tailscale with Homebrew": "Befehl, der Tailscale mit Homebrew installiert",
  "Opening Tailscale…": "Tailscale wird geöffnet…",
  "Sign in to Tailscale": "Bei Tailscale anmelden",
  "Open the sign-in page again": "Anmeldeseite erneut öffnen",
  "Checking SpecWithCode Connect…": "SpecWithCode Connect wird geprüft…",
  "Link SpecWithCode Connect first": "Zuerst SpecWithCode Connect verknüpfen",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "Die Zeile enthält die SpecWithCode-Connect-Adresse dieses Rechners, damit dein Hauptrechner ihn von überall erreicht. Sie aktualisiert sich selbst, sobald Connect hier verknüpft ist. Dein Hauptrechner muss nicht angemeldet sein.",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "SpecWithCode Connect ist auf diesem Rechner verknüpft, du kannst die Zeile also jetzt erstellen. In diesem Fenster ist keine Anmeldung nötig.",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "Dein Hauptrechner kann dann hier Arbeit starten. Die Zeile enthält die SpecWithCode-Connect-Adresse dieses Rechners, verknüpfe Connect also zuerst hier. Danach erreichen die eigenen Schlüssel des Hauptrechners diesen Rechner; niemand muss angemeldet bleiben.",
  "Search fonts…": "Schriften suchen…",
  "No fonts found.": "Keine Schriften gefunden.",
  "Hidden account": "Ausgeblendetes Konto",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "Wähle, welche {code}-Anmeldung jeder GitHub-Host nutzt, oder schalte einen Host aus.",
  "Hide GitHub accounts": "GitHub-Konten ausblenden",
  "Reveal GitHub accounts": "GitHub-Konten einblenden",
  "Signed in as": "Angemeldet als",
  "Active gh account{value}": "Aktives gh-Konto{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "Die gewählte Anmeldung ist nicht mehr angemeldet, daher wird die aktive gh-Anmeldung verwendet.",
  "Use active login": "Aktive Anmeldung nutzen",
  "can't be used: {value}": "nicht nutzbar: {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "{environmentVariable} ist auf dem Server gesetzt und überschreibt daher das hier gewählte Konto, bis sie entfernt wird.",
  "When adding a machine, copy this machine's GitHub sign-in":
    "Beim Hinzufügen eines Rechners die GitHub-Anmeldung dieses Rechners kopieren",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "Das Token geht über das Tailnet in den Geheimnisspeicher dieses Rechners und wird nur von SpecWithCode genutzt. Aus: Zuerst wird ein Einmalcode angeboten.",
  "Ask before copying": "Vor dem Kopieren fragen",
  "Ask before copying this machine's GitHub sign-in":
    "Vor dem Kopieren der GitHub-Anmeldung dieses Rechners fragen",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "gh auf {environmentLabel}: {value}. SpecWithCode wechselt oder entfernt es nie.",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "Die Pull Requests und Reviews von SpecWithCode auf {environmentLabel} sowie die Agents, Terminals und git, die es dort startet, nutzen die kopierte Anmeldung für github.com über HTTPS; sie hat dort Vorrang vor GH_TOKEN und gh. Die gh-Anmeldungen, git-Konfiguration und Credential-Helper von {environmentLabel2} bleiben unverändert, und SSH-Remotes nutzen weiter SSH-Schlüssel.",
  " (one for github.com)": " (eins für github.com)",
  "Confirm copying the GitHub sign-in": "Kopieren der GitHub-Anmeldung bestätigen",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "Die GitHub-Anmeldung von {login} ({value}) von {sourceLabel} kopieren? Sie wird nur im Geheimnisspeicher von {environmentLabel} gespeichert und kann hier entfernt werden; ein Widerruf auf GitHub meldet jeden Rechner ab, der sie nutzt.{value2}",
  "Copy sign-in": "Anmeldung kopieren",
  "{checkbox}Don't ask again": "{checkbox}Nicht mehr fragen",
  "Don't ask again": "Nicht mehr fragen",
  "Remove copied sign-in": "Kopierte Anmeldung entfernen",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "Stattdessen {otherGhLogin} aus gh für SpecWithCode nutzen",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "Rechner, denen du hier vertraust, können PR-Daten über den GitHub-Zugriff der anderen lesen. Aktiviere beide Rechner. Lesen und Handeln kann weitere Berechtigungen nutzen als der Rechner, dem sie gehören. Gilt nur für dieses Gerät.",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "Von hier anmelden: {environmentLabel} führt gh aus, du bestätigst es auf github.com in diesem Browser. Die Anmeldung bleibt auf {environmentLabel2}.",
  "Starting gh on {environmentLabel}…": "gh wird auf {environmentLabel} gestartet…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "Öffne {value} auf diesem Gerät, gib diesen Code ein und bestätige. Die Anmeldung wird nur auf {environmentLabel} gespeichert.",
  "Code copied": "Code kopiert",
  "Open {value}": "{value} öffnen",
  "Waiting for GitHub to confirm…": "Warten auf die Bestätigung von GitHub…",
  "Checking the sign-in on {environmentLabel}…": "Anmeldung auf {environmentLabel} wird geprüft…",
  "The GitHub sign-in stopped.": "Die GitHub-Anmeldung wurde abgebrochen.",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "Ein hier gespeichertes Token wird vor {code} und der {code2}-Anmeldung genutzt, sodass GitHub ohne die GitHub CLI funktioniert. Gib ihm Lese- und Schreibzugriff auf Pull Requests und Inhalte. {inlineButton}",
  "Create a token": "Token erstellen",
  Token: "Token",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "Kein Token gespeichert; der Server nutzt GH_TOKEN oder die gh-Anmeldung.",
  "Default account": "Standardkonto",
  "Make default": "Als Standard festlegen",
  "Morning briefing": "Morgenbriefing",
  "Not connected": "Nicht verbunden",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "Der SpecWithCode-Dienst, mit dem diese App verbunden ist (Version {serverVersion}), ist älter als die Unterstützung für Google-Konten. Aktualisiere diesen Dienst, um sie zu nutzen.",
  "Your own OAuth client": "Eigener OAuth-Client",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}Aktiviere in der Google Cloud Console die APIs für Gmail, Google Calendar und Google Drive, richte den Zustimmungsbildschirm ein und erstelle dann Anmeldedaten vom Typ {span} mit dem Anwendungstyp {span2}. Füge hier ID und Secret ein.",
  "OAuth client ID": "OAuth-Client-ID",
  "Desktop app": "Desktop-App",
  "Google OAuth client ID": "Google-OAuth-Client-ID",
  "Google OAuth client secret": "Google-OAuth-Client-Secret",
  "A client ID ends in .apps.googleusercontent.com.":
    "Eine Client-ID endet auf .apps.googleusercontent.com.",
  "Save client": "Client speichern",
  "Your OAuth client {span}": "Dein OAuth-Client {span}",
  "Replace client": "Client ersetzen",
  "not connected": "nicht verbunden",
  "Label, such as Work or Personal": "Bezeichnung, etwa Arbeit oder Privat",
  "Save label": "Bezeichnung speichern",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "Angemeldet als {span}. SpecWithCode kann {value} lesen.",
  "your account": "dein Konto",
  "Connect your Google account": "Google-Konto verbinden",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "Wähle, was SpecWithCode lesen darf. Mit Gmail-Entwürfen kann dein Assistent Antworten speichern und eine exakte Kopie erst senden, nachdem du auf seiner Prüfkarte Senden gewählt hast. Der ursprüngliche Entwurf bleibt in Gmail. Google bittet dich, den Zugriff im Browser zu bestätigen.",
  "Connect Google": "Google verbinden",
  "Add another Google account": "Weiteres Google-Konto hinzufügen",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Wenn Google meldet, dass SpecWithCode noch nicht bestätigt wurde, wähle Erweitert und dann Weiter zu SpecWithCode.",
  "Finish in the {a}. This page updates when Google sends you back.":
    "Schließe im {a} ab. Diese Seite aktualisiert sich, wenn Google dich zurückschickt.",
  "Google sign-in tab": "Google-Anmeldetab",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Google kehrt zu {redirectUri} zurück. Läuft SpecWithCode auf einem anderen Rechner, lädt diese Seite nicht: Kopiere die Adresse aus dem Browser und füge sie hier ein.",
  "Address Google sent you to": "Adresse, an die Google dich geschickt hat",
  "Finish sign-in": "Anmeldung abschließen",
  "Projects that may read each account": "Projekte, die jedes Konto lesen dürfen",
  "Projects that may read it": "Projekte, die es lesen dürfen",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Lass Percy und die Projekte deiner Wahl dein Gmail, Calendar und Drive lesen, damit Percy dich über deinen Tag informieren, ein Dokument finden oder prüfen kann, wer zu einem Meeting kommt.",
  "Agents in a project see only the services you turn on for it.":
    "Agents in einem Projekt sehen nur die Dienste, die du dafür einschaltest.",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "Agents nutzen das Standardkonto, sofern nicht nach einem anderen gefragt wird, und dürfen jedes hier eingeschaltete Konto lesen.",
  "Your personal assistant. It starts with access when you connect an account.":
    "Dein persönlicher Assistent. Er hat Zugriff, sobald du ein Konto verbindest.",
  "Hidden on this machine. You can still turn its access off here.":
    "Auf diesem Rechner ausgeblendet. Hier kannst du seinen Zugriff trotzdem ausschalten.",
  "Proactive briefing": "Proaktives Briefing",
  "No projects yet. Percy above can already use this account.":
    "Noch keine Projekte. Percy oben kann dieses Konto schon nutzen.",
  "No projects yet. Add one to let its agents read this account.":
    "Noch keine Projekte. Füge eines hinzu, damit seine Agents dieses Konto lesen können.",
  "Enable {service} for all active projects": "{service} für alle aktiven Projekte aktivieren",
  "Disable {service} for all projects": "{service} für alle Projekte deaktivieren",
  "{service} for {title}": "{service} für {title}",
  "Make {account} the default for {title}": "{account} als Standard für {title} festlegen",
  "this account": "dieses Konto",
  "Percy is opened from its own entry, not as a project":
    "Percy wird über einen eigenen Eintrag geöffnet, nicht als Projekt",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "Agents lesen. Mit aktivierten Gmail-Entwürfen speichern sie Antwortentwürfe und senden einen nur, wenn du auf einer Antwortkarte Senden wählst; sie ändern oder löschen nie etwas. SpecWithCode spricht von diesem Rechner aus mit Google, speichert die Anmeldung in einer privaten Datei auf diesem Rechner und gibt einem Projekt nichts, bis du es unten einschaltest. Nur Percy hat von Anfang an Zugriff.",
  "Enable for all active projects": "Für alle aktiven Projekte aktivieren",
  "Not now": "Nicht jetzt",
  "{span} · {onCount} of {length} active": "{span} · {onCount} von {length} aktiv",
  "No active projects of your own here.": "Hier gibt es keine eigenen aktiven Projekte.",
  automated: "automatisiert",
  "Use your own OAuth client": "Eigenen OAuth-Client nutzen",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "Entfernen vergisst jede Anmeldung, deinen eigenen OAuth-Client, falls du einen gespeichert hast, und den Zugriff jedes Projekts auf diesem Rechner.",
  "Move running threads…": "Laufende Threads verschieben…",
  "Projects set differently": "Anders eingestellte Projekte",
  "A removed project": "Ein entferntes Projekt",
  "Use default": "Standard nutzen",
  "A removed machine": "Ein entfernter Rechner",
  "More options": "Weitere Optionen",
  "inactive chat archiving": "Archivierung inaktiver Chats",
  "After 30 days": "Nach 30 Tagen",
  Never: "Nie",
  "{input} days": "{input} Tage",
  "Archive after days": "Archivieren nach Tagen",
  "Machine sending work": "Sendender Rechner",
  "Choose a machine": "Rechner wählen",
  "Most access for this work{select}": "Höchster Zugriff für diese Arbeit{select}",
  "Most access for incoming work": "Höchster Zugriff für eingehende Arbeit",
  "Setting up…": "Wird eingerichtet…",
  "Allow {coordinatorLabel}": "{coordinatorLabel} erlauben",
  Allowed: "Erlaubt",
  Expiring: "Läuft ab",
  "Not allowed": "Nicht erlaubt",
  Revoked: "Widerrufen",
  Expired: "Abgelaufen",
  "On {coordinatorLabel}: done": "Auf {coordinatorLabel}: erledigt",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} darf hier Arbeit ausführen · {access} · bis {date}",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} darf hier Arbeit ausführen · {access}",
  "Open the installed desktop app to set this up.":
    "Öffne die installierte Desktop-App, um das einzurichten.",
  "Connect to {coordinatorLabel} first.": "Verbinde dich zuerst mit {coordinatorLabel}.",
  "Manage access is needed on {hereLabel}.": "Zugriffsverwaltung wird auf {hereLabel} benötigt.",
  "default browser viewport": "Standard-Viewport des Browsers",
  "Fill panel": "Panel füllen",
  Responsive: "Responsiv",
  "Default viewport width": "Standardbreite des Viewports",
  "Default viewport height": "Standardhöhe des Viewports",
  Rotate: "Drehen",
  "default browser zoom": "Standardzoom des Browsers",
  "default browser appearance": "Standarddarstellung des Browsers",
  "browser recording frame rate": "Bildrate der Browseraufnahme",
  "{frameRate} fps": "{frameRate} fps",
  "{rate} fps": "{rate} fps",
  "Updating…": "Wird aktualisiert…",
  "Check versions": "Versionen prüfen",
  "simulator limit": "Simulator-Limit",
  "auto-show floating preview": "Schwebende Vorschau automatisch anzeigen",
  "Add profile": "Profil hinzufügen",
  "Blank profile": "Leeres Profil",
  "You’ve reached the profile limit": "Du hast das Profillimit erreicht",
  "Import from": "Importieren aus",
  "Looking for browsers…": "Browser werden gesucht…",
  "No supported browsers found": "Keine unterstützten Browser gefunden",
  "Connect to an environment to import cookies":
    "Verbinde dich mit einer Umgebung, um Cookies zu importieren",
  "Stop using for agents": "Nicht mehr für Agents nutzen",
  "Use for agents": "Für Agents nutzen",
  "Clear cookies and cache": "Cookies und Cache löschen",
  "Remove profile and data": "Profil und Daten entfernen",
  "Update the server to share logins with agents":
    "Aktualisiere den Server, um Anmeldungen mit Agents zu teilen",
  "Connect to an environment to clear profile data":
    "Verbinde dich mit einer Umgebung, um Profildaten zu löschen",
  "Remove “{name}”?": "„{name}“ entfernen?",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Seine Cookies und Anmeldungen werden gelöscht. Bereits in diesem Profil geöffnete Desktop-Tabs bleiben offen, bis du sie schließt; Tabs des Serverbrowsers werden jetzt geschlossen.",
  "Connect to an environment to remove this profile and its data.":
    "Verbinde dich mit einer Umgebung, um dieses Profil und seine Daten zu entfernen.",
  "Remove profile": "Profil entfernen",
  "Clear “{name}”’s cookies and cache?": "Cookies und Cache von „{name}“ löschen?",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "Du wirst von seinen Websites abgemeldet. In diesem Profil geöffnete Tabs des Serverbrowsers werden jetzt geschlossen.",
  "Clear data": "Daten löschen",
  "Only available in the desktop app.": "Nur in der Desktop-App verfügbar.",
  "Search keybindings": "Tastenkürzel suchen",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "SpecWithCode erkennt diese Bedingung noch nicht. Sie kann trotzdem gespeichert werden, greift aber möglicherweise nicht, sofern die Laufzeit sie nicht bereitstellt.",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} Können beide Bedingungen greifen, gewinnt die zuletzt passende Belegung.",
  Condition: "Bedingung",
  Not: "Nicht",
  "Negate group": "Gruppe negieren",
  and: "und",
  or: "oder",
  Group: "Gruppe",
  When: "Wenn",
  Always: "Immer",
  "When expression": "Wenn-Ausdruck",
  "Fix the expression above to continue editing visually.":
    "Korrigiere den Ausdruck oben, um visuell weiterzubearbeiten.",
  "Press shortcut": "Tastenkürzel drücken",
  Unassigned: "Nicht belegt",
  "Reset to default": "Auf Standard zurücksetzen",
  "Cancel new keybinding": "Neues Tastenkürzel abbrechen",
  "Add keybinding": "Tastenkürzel hinzufügen",
  "Open keybindings.json": "keybindings.json öffnen",
  "This connection can view keybindings but cannot change them.":
    "Diese Verbindung kann Tastenkürzel ansehen, aber nicht ändern.",
  "No keybindings match your search.": "Keine Tastenkürzel passen zu deiner Suche.",
  "Automatically balance load": "Last automatisch verteilen",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "Neue Threads in geteilten Projekten starten auf dem Rechner mit der meisten freien CPU und dem meisten freien Speicher, gewichtet nach der Präferenz jedes Rechners.",
  "SpecWithCode will restart and start running a server on this computer again.":
    "SpecWithCode startet neu und führt wieder einen Server auf diesem Computer aus.",
  "Restart and turn off": "Neu starten und ausschalten",
  "Restart and turn on": "Neu starten und einschalten",
  "other machines": "andere Rechner",
  "No paired machines": "Keine gekoppelten Rechner",
  "Couldn't read paired machines": "Gekoppelte Rechner konnten nicht gelesen werden",
  "Checking paired machines": "Gekoppelte Rechner werden geprüft",
  "Machine targets": "Zielrechner",
  "Order tried": "Versuchsreihenfolge",
  "try first": "zuerst versuchen",
  "unknown usage": "Nutzung unbekannt",
  "different rules": "andere Regeln",
  "not paired": "nicht gekoppelt",
  offline: "offline",
  "Ready to work on {environmentLabel}?": "Bereit für die Arbeit auf {environmentLabel}?",
  "Check readiness": "Bereitschaft prüfen",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "Anmeldungen von Coding-Agents werden nie zwischen Rechnern kopiert. Jede erfolgt auf {environmentLabel} selbst.",
  "Sign in on {environmentLabel}": "Auf {environmentLabel} anmelden",
  "GitHub CLI: not installed": "GitHub CLI: nicht installiert",
  "GitHub CLI: not signed in": "GitHub CLI: nicht angemeldet",
  "GitHub CLI: sign-in unknown": "GitHub CLI: Anmeldung unbekannt",
  "Git uses the GitHub CLI's sign-in": "Git nutzt die Anmeldung der GitHub CLI",
  "Git has its own credential helper for GitHub":
    "Git hat einen eigenen Credential-Helper für GitHub",
  "Git has no credential helper for GitHub": "Git hat keinen Credential-Helper für GitHub",
  "Git credential helper: unknown": "Git-Credential-Helper: unbekannt",
  "no origin": "kein origin",
  "Every tool the project's actions call is installed":
    "Jedes Tool, das die Aktionen des Projekts aufrufen, ist installiert",
  "{length} folders": "{length} Ordner",
  Archived: "Archiviert",
  "Search projects and threads": "Projekte und Threads suchen",
  "Nothing matches “{value}”.": "Nichts passt zu „{value}“.",
  "No projects on {name} yet.": "Noch keine Projekte auf {name}.",
  "Temporary workspaces": "Temporäre Arbeitsbereiche",
  "Hide temporary workspaces": "Temporäre Arbeitsbereiche ausblenden",
  "Recent threads": "Letzte Threads",
  "No threads on {name} yet.": "Noch keine Threads auf {name}.",
  "Agents on {name}": "Agents auf {name}",
  "Opens setup on this machine. It does not start an agent.":
    "Öffnet die Einrichtung auf diesem Rechner. Startet keinen Agent.",
  "Add a project": "Projekt hinzufügen",
  Online: "Online",
  "Close terminal": "Terminal schließen",
  "This connection cannot control terminals on this machine.":
    "Diese Verbindung kann keine Terminals auf diesem Rechner steuern.",
  Close: "Schließen",
  "Allow again": "Erneut erlauben",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "Erlaubt, bevor Arbeit eingeschränkt werden konnte; sie kann also jedes Projekt und jede Anmeldung hier nutzen, bis du das änderst.",
  "Whose machine is it": "Wem gehört der Rechner",
  "Projects it may run work in": "Projekte, in denen er Arbeit ausführen darf",
  "Sign-ins its work may use": "Anmeldungen, die seine Arbeit nutzen darf",
  "Could not read who can run work here. Refresh to retry.":
    "Konnte nicht lesen, wer hier Arbeit ausführen darf. Aktualisiere, um es erneut zu versuchen.",
  "Checking who can run work here…": "Es wird geprüft, wer hier Arbeit ausführen darf…",
  "Checking your machines…": "Deine Rechner werden geprüft…",
  "No machines yet.": "Noch keine Rechner.",
  "Advanced connection settings": "Erweiterte Verbindungseinstellungen",
  "also on {value}": "auch auf {value}",
  "also on": "auch auf",
  "Same account on {value}": "Gleiches Konto auf {value}",
  "Connecting…": "Verbindung wird hergestellt…",
  "rules {fingerprint}": "Regeln {fingerprint}",
  "No projects of your own here.": "Hier gibt es keine eigenen Projekte.",
  "Connect to see its projects.": "Verbinden, um seine Projekte zu sehen.",
  Accounts: "Konten",
  "Connect to see its accounts.": "Verbinden, um seine Konten zu sehen.",
  "No account reported.": "Kein Konto gemeldet.",
  "allow workers": "Worker erlauben",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "Funktioniert einmal, bis {expiresAt}. Füge ihn nur in SpecWithCode auf {machineLabel} ein, nicht in einen Chat.",
  Updates: "Updates",
  "Service {currentVersion}": "Dienst {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "Rechner nicht erreichbar. Die gespeicherte Update-Berechtigung hat sich nicht geändert.",
  "Update status unavailable. Permission has not been changed.":
    "Update-Status nicht verfügbar. Die Berechtigung wurde nicht geändert.",
  "Reading update status…": "Update-Status wird gelesen…",
  "This machine does not have a managed service installation.":
    "Dieser Rechner hat keine verwaltete Dienstinstallation.",
  "Managed updates are unavailable on this installation.":
    "Verwaltete Updates sind bei dieser Installation nicht verfügbar.",
  "Managed by this machine's updater.": "Wird vom Updater dieses Rechners verwaltet.",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "Automatische Updates auf {label}: {value}. Änderungen an Berechtigungen behalten diese Einstellung bei.",
  "Last result: {value}{value2}. Last check: {value3}.":
    "Letztes Ergebnis: {value}{value2}. Letzte Prüfung: {value3}.",
  "Update permission is separate from connection and agent work access.":
    "Die Update-Berechtigung ist unabhängig von Verbindung und Arbeitszugriff der Agents.",
  "Refresh status": "Status aktualisieren",
  Repair: "Reparieren",
  "Revoke update permission": "Update-Berechtigung widerrufen",
  "Grant update permission": "Update-Berechtigung erteilen",
  "Check for updates": "Nach Updates suchen",
  " Use the installed app on this machine.": " Nutze die installierte App auf diesem Rechner.",
  " Being connected does not grant update permission.":
    " Verbunden zu sein erteilt keine Update-Berechtigung.",
  "Checking for updates requires permission for this connection.":
    "Die Suche nach Updates erfordert eine Berechtigung für diese Verbindung.",
  "This connection does not have maintenance access to check for updates.":
    "Diese Verbindung hat keinen Wartungszugriff, um nach Updates zu suchen.",
  "Check for updates finds releases; it does not download or install them.":
    "Nach Updates suchen findet Releases; es lädt oder installiert sie nicht.",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "Die Update-Anfrage wurde abgelehnt oder ist fehlgeschlagen. Aktualisiere den Status und versuche es erneut; geänderte Berechtigungen erfordern eine neue Zustimmung.",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "Sprich vom Handy aus mit dem Koordinator eines Projekts, wie mit einem persönlichen Agent. Deine Nachrichten werden zu Arbeit für den Koordinator auf diesem Rechner, und seine Antworten, die Ergebnisse deiner Routinen und wartende Freigaben kommen in den Chat zurück.",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "Dieser Rechner ruft Telegram auf; nichts auf ihm wird zum Internet hin geöffnet. Nur der eine Chat, der den Kopplungscode sendet, erreicht den Koordinator, und Freigaben erfolgen weiterhin in SpecWithCode. Antworten kommen an, solange dieser Rechner wach ist.",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "Der SpecWithCode-Dienst, mit dem diese App verbunden ist (Version {serverVersion}), ist älter als der Telegram-Kanal. Aktualisiere diesen Dienst, um ihn zu nutzen.",
  "Bot token": "Bot-Token",
  "Telegram bot token": "Telegram-Bot-Token",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "Schreibe in Telegram @BotFather, sende /newbot und füge das Token ein, das du erhältst. Es bleibt auf diesem Rechner.",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "Das sieht nicht nach einem Bot-Token aus. Es besteht aus Ziffern, einem Doppelpunkt und dann Buchstaben.",
  "Project for the Telegram channel": "Projekt für den Telegram-Kanal",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}Nachrichten gehen an den Koordinator dieses Projekts. {value2}",
  "Off stops listening; the pairing is kept.":
    "Aus beendet das Zuhören; die Kopplung bleibt erhalten.",
  "Telegram channel on": "Telegram-Kanal an",
  "Connect bot": "Bot verbinden",
  "Unpair chat": "Chat entkoppeln",
  "Paired with {span}{value}.": "Gekoppelt mit {span}{value}.",
  "your chat": "deinem Chat",
  "Open the bot in Telegram": "Bot in Telegram öffnen",
  "Pair your phone": "Handy koppeln",
  "Scan the code with your phone, or open {value} and send:":
    "Scanne den Code mit deinem Handy oder öffne {value} und sende:",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "Der Code funktioniert einmal und läuft in 30 Minuten ab. Diese Seite aktualisiert sich, wenn sich der Chat koppelt.",
  "The pairing code expired. Press Save to get a new one.":
    "Der Kopplungscode ist abgelaufen. Drücke Speichern, um einen neuen zu erhalten.",
  "No models configured for this lane. Workers keep their baseline model.":
    "Für diese Spur sind keine Modelle konfiguriert. Worker behalten ihr Basismodell.",
  "everyday work": "Alltagsarbeit",
  "Seed from favorites": "Aus Favoriten übernehmen",
  "hardest work": "schwierigste Arbeit",
  "learned preferences": "gelernte Vorlieben",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "Noch keine gelernten Modellvorlieben. Regeln werden gelernt, wenn du im Chat Feedback gibst, oder der Koordinator kann sie festhalten.",
  "Feedback: “{note}”": "Feedback: „{note}“",
  "Turn on": "Einschalten",
  "Review and approve": "Prüfen und freigeben",
  "Turn off": "Ausschalten",
  "Draws its own commands and panes only.": "Zeichnet nur eigene Befehle und Bereiche.",
  "Stopped with an error: {runtimeError}": "Mit einem Fehler gestoppt: {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Mods ergänzen die Werkbank um Befehle, Bereiche und Status. Jeder läuft in einer Sandbox ohne Netzwerk, Dateien oder Zugangsdaten und erst, nachdem du seinen genauen Inhalt freigegeben hast. Jede Änderung pausiert ihn, bis du ihn erneut freigibst.",
  "{value} {span}. Check a mod with {span2}.": "{value} {span}. Prüfe einen Mod mit {span2}.",
  "Folder on this host:": "Ordner auf diesem Host:",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "Der SpecWithCode-Dienst, mit dem diese App verbunden ist{value}, ist älter als Mods und hat daher keine Mods anzuzeigen. Aktualisiere diesen Dienst, um Mods aufzulisten, freizugeben und auszuführen.",
  "No mods on this host yet.": "Noch keine Mods auf diesem Host.",
  "Approve {name}?": "{name} freigeben?",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "Lies zuerst die Dateien in {value}/{name}. Damit wird genau der Inhalt mit diesem Fingerabdruck freigegeben; der validate-Befehl der CLI gibt denselben aus.",
  "It asks for no permissions beyond drawing its own UI.":
    "Er fordert keine Berechtigungen außer dem Zeichnen seiner eigenen Oberfläche an.",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Ein Mod kann niemals Freigaben beantworten, Ordner gewähren, Konten wählen oder einen Turn starten.",
  Approve: "Freigeben",
  "Send test": "Test senden",
  "Connect notifications": "Benachrichtigungen verbinden",
  "Project source": "Projektquelle",
  "Search open-source licenses": "Open-Source-Lizenzen durchsuchen",
  "Search licenses": "Lizenzen durchsuchen",
  "Open-source notices are unavailable": "Open-Source-Hinweise sind nicht verfügbar",
  "No licenses match that search.": "Keine Lizenzen passen zu dieser Suche.",
  "Loading open-source notices…": "Open-Source-Hinweise werden geladen…",
  "Replay panel animation preview": "Vorschau der Panel-Animation wiederholen",
  "Turning on…": "Wird eingeschaltet…",
  "This phone": "Dieses Handy",
  "Remove phone": "Handy entfernen",
  "Pair with a private QR code": "Mit einem privaten QR-Code koppeln",
  "Computer address · no pairing code": "Computeradresse · kein Kopplungscode",
  "Copy computer address": "Computeradresse kopieren",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "Dieses Fenster kann keine Kopplungscodes erstellen. Öffne SpecWithCode erneut mit Zugriff auf diesen Computer.",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "Bereit zum Scannen. Das Handy hat noch keine Verbindung bestätigt.",
  "This code expired. Generate a new code when your phone is ready.":
    "Dieser Code ist abgelaufen. Erzeuge einen neuen Code, wenn dein Handy bereit ist.",
  "The computer address changed. Generate a new code for this address.":
    "Die Computeradresse hat sich geändert. Erzeuge einen neuen Code für diese Adresse.",
  "Set up Tailscale HTTPS": "Tailscale HTTPS einrichten",
  "Copy pairing link": "Kopplungslink kopieren",
  "Generate pairing code": "Kopplungscode erzeugen",
  "Generate new code": "Neuen Code erzeugen",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "Das ist der gesamte Bericht. Er enthält Versionen, Diagnosezähler und Fehlerkategorien. Gesprächsinhalte, Rohlogs, Dateien, Zugangsdaten, Pfade und Kennungen sind ausgeschlossen.",
  "Diagnostics report preview": "Vorschau des Diagnoseberichts",
  "I reviewed this report": "Ich habe diesen Bericht geprüft",
  "I reviewed this report and want to save a copy.":
    "Ich habe diesen Bericht geprüft und möchte eine Kopie speichern.",
  "Save report": "Bericht speichern",
  "The file is saved on your device. Share it with support only if you choose.":
    "Die Datei wird auf deinem Gerät gespeichert. Teile sie nur mit dem Support, wenn du das möchtest.",
  "Data and privacy": "Daten und Datenschutz",
  "You control what you share.": "Du bestimmst, was du teilst.",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "Chatverlauf, hochgeladene Anhänge, Servereinstellungen und Diagnoselogs werden in der Umgebung gespeichert, die du nutzt. Anbieterlogs und Terminalausgaben können Gesprächsinhalte oder sensible Daten enthalten.",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "Entwürfe, Einstellungen und zwischengespeicherte Oberflächendaten können auch auf dem Gerät bleiben, auf dem du die App nutzt, auch mit einer Remote-Umgebung. Entwürfe können Prompts, Details zu Anhängen und ausgewählten Terminaltext enthalten.",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "Wenn du einen Agent-Turn startest oder einen verbundenen Dienst nutzt, erhält der ausgewählte Anbieter den für diese Anfrage nötigen Kontext gemäß seiner eigenen Datenschutzerklärung.",
  "Send crash and error reports automatically": "Absturz- und Fehlerberichte automatisch senden",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "Standardmäßig an. Sendet die App-Version, das Betriebssystem, die Architektur, die Fehlerkategorie, bei Bedarf Anbieter und Modell, einen bereinigten Fehler mit Stacktrace ohne Home-Pfade und eine zufällige Installations-ID. Sendet nie Prompts, Antworten, Dateien, Tokens oder Konto- und Gesprächs-IDs. STUDIO_CRASH_REPORTS=false auf dem Server schaltet es ebenfalls aus.",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "Auf diesem Server durch STUDIO_CRASH_REPORTS oder Teamregeln ausgeschaltet.",
  "Update this server to change crash report settings.":
    "Aktualisiere diesen Server, um die Einstellungen für Absturzberichte zu ändern.",
  "Product usage collection": "Erfassung der Produktnutzung",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "Die Erfassung ist standardmäßig aus. Wenn der Serverbetreiber sie aktiviert, enthalten Nutzungsereignisse Anbieter- und Modellwahl, Turn-Ergebnisse, Dauern und Token-Summen. Prompts, Antworten und Dateiinhalte sind nicht enthalten.",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "Die lokale Diagnoseerfassung hilft bei der Fehlersuche. Der externe Export von Traces, Metriken und Logs ist von der Erfassung der Produktnutzung getrennt und kann vom Serverbetreiber konfiguriert werden.",
  "Connect an environment to inspect its diagnostic export settings.":
    "Verbinde eine Umgebung, um ihre Einstellungen für den Diagnoseexport zu prüfen.",
  "Technical details": "Technische Details",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "Es gibt kein integriertes Analyseziel. Zum Aktivieren der Erfassung sind STUDIO_TELEMETRY_ENABLED=true sowie ein PostHog-Host und -Schlüssel auf dem Server nötig. Zum Deaktivieren setze STUDIO_TELEMETRY_ENABLED=false und starte den Server neu. Der externe OpenTelemetry-Export wird separat konfiguriert. Diese Anzeigen zeigen Starteinstellungen, keine bestätigte Zustellung.",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "Erstelle einen Bericht aus der ausgewählten Umgebung, prüfe jedes Feld und speichere ihn, wenn du ihn teilen möchtest. Das Erstellen eines Berichts lädt ihn nicht hoch.",
  "Preparing report…": "Bericht wird vorbereitet…",
  "Preview diagnostic report": "Vorschau des Diagnoseberichts",
  "Could not prepare the report. Reconnect the environment and try again.":
    "Der Bericht konnte nicht vorbereitet werden. Verbinde die Umgebung erneut und versuche es noch einmal.",
  "Send SIGINT": "SIGINT senden",
  "Send SIGKILL": "SIGKILL senden",
  "No actions configured.": "Keine Aktionen konfiguriert.",
  setup: "Einrichtung",
  "preview · desktop only": "Vorschau · nur Desktop",
  "Import scripts": "Skripte importieren",
  "Import from studio.json": "Aus studio.json importieren",
  "Add actions declared by this checkout without editing them first.":
    "Die von diesem Checkout deklarierten Aktionen hinzufügen, ohne sie vorher zu bearbeiten.",
  "Add action": "Aktion hinzufügen",
  "default model": "Standardmodell",
  "Open Projects": "Projekte öffnen",
  "Open project settings": "Projekteinstellungen öffnen",
  "new worktrees start from origin": "neue Worktrees starten von origin",
  "Start new worktrees from origin by default": "Neue Worktrees standardmäßig von origin starten",
  "default permissions": "Standardberechtigungen",
  "Default permissions": "Standardberechtigungen",
  "worktree submodules": "Worktree-Submodule",
  "Worktree submodules": "Worktree-Submodule",
  "startup upstream refresh": "Upstream-Aktualisierung beim Start",
  "Reset startup upstream refresh to off":
    "Upstream-Aktualisierung beim Start auf Aus zurücksetzen",
  "agent credit removal": "Entfernen der Agent-Nennung",
  "Keep agent credits": "Agent-Nennungen behalten",
  "default merge method": "Standard-Merge-Methode",
  "Reset to last selected": "Auf zuletzt gewählt zurücksetzen",
  "Default pull request merge method": "Standard-Merge-Methode für Pull Requests",
  "Last selected": "Zuletzt gewählt",
  "default browser access": "Standardzugriff auf den Browser",
  "default computer access": "Standardzugriff auf den Computer",
  "browser profile": "Browserprofil",
  "Isolated, no logins": "Isoliert, ohne Anmeldungen",
  "Choose project icon": "Projektsymbol wählen",
  "Default ({defaultText})": "Standard ({defaultText})",
  "Monogram letters": "Monogramm-Buchstaben",
  "Search icons": "Symbole suchen",
  "Search or paste an emoji": "Emoji suchen oder einfügen",
  Icons: "Symbole",
  "No icons found.": "Keine Symbole gefunden.",
  Emoji: "Emoji",
  "No emoji found. Paste any emoji to use it.":
    "Kein Emoji gefunden. Füge ein beliebiges Emoji ein, um es zu nutzen.",
  "Icon color": "Symbolfarbe",
  "Icon type": "Symboltyp",
  "Image…": "Bild…",
  "Reset icon and color": "Symbol und Farbe zurücksetzen",
  "Use app setting": "App-Einstellung nutzen",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.":
    "Höchstens {MAX_PROJECT_SECRET_FILES} Einträge.",
  "Save secret files": "Geheime Dateien speichern",
  "Add a project from the sidebar to configure it here.":
    "Füge über die Seitenleiste ein Projekt hinzu, um es hier zu konfigurieren.",
  "This project is no longer available.": "Dieses Projekt ist nicht mehr verfügbar.",
  "Shared settings require permission to change every checkout in this group.":
    "Gemeinsame Einstellungen erfordern die Berechtigung, jeden Checkout in dieser Gruppe zu ändern.",
  "This connection cannot change this project.":
    "Diese Verbindung kann dieses Projekt nicht ändern.",
  "Change the project icon": "Projektsymbol ändern",
  "Change icon": "Symbol ändern",
  "Open skills": "Skills öffnen",
  "Remove checkout": "Checkout entfernen",
  "Remove all entries": "Alle Einträge entfernen",
  "Remove project": "Projekt entfernen",
  Dismiss: "Schließen",
  Apply: "Anwenden",
  "Install {span} {span2} on other machines.": "{span} {span2} auf anderen Rechnern installieren.",
  "Reading the fleet…": "Flotte wird gelesen…",
  "No other machines are in this machine's fleet.":
    "In der Flotte dieses Rechners gibt es keine anderen Rechner.",
  unreachable: "nicht erreichbar",
  "project not there": "Projekt dort nicht vorhanden",
  "Install for": "Installieren für",
  "{radio} This project": "{radio} Dieses Projekt",
  "{radio} User": "{radio} Benutzer",
  Results: "Ergebnisse",
  failed: "fehlgeschlagen",
  "Needs permission to maintain machines.": "Braucht die Berechtigung, Rechner zu warten.",
  "Bump, publish and submit a new version in Skill Studio.":
    "In Skill Studio eine neue Version hochzählen, veröffentlichen und einreichen.",
  "Release in Skill Studio": "In Skill Studio veröffentlichen",
  "Push to machines…": "An Rechner verteilen…",
  "Open source": "Quelle öffnen",
  "Open on verified-skill.com": "Auf verified-skill.com öffnen",
  "Change version…": "Version ändern…",
  "Remove…": "Entfernen…",
  "Copy path": "Pfad kopieren",
  "Local skill. No registry versions.": "Lokaler Skill. Keine Registry-Versionen.",
  "pinned {value}": "angeheftet {value}",
  "Versions could not be read: {error}": "Versionen konnten nicht gelesen werden: {error}",
  "No versions": "Keine Versionen",
  installed: "installiert",
  Install: "Installieren",
  Unpin: "Lösen",
  Pin: "Anheften",
  "Update to {latest}": "Auf {latest} aktualisieren",
  "Choose a project to see which skills each agent loads in its folder.":
    "Wähle ein Projekt, um zu sehen, welche Skills jeder Agent in seinem Ordner lädt.",
  "lock says {lock}": "Lock-Datei sagt {lock}",
  pinned: "angeheftet",
  "agent only": "nur Agent",
  "Also listed as {value}.": "Auch aufgeführt als {value}.",
  Problems: "Probleme",
  "Discovered by": "Erkannt von",
  "No agent reports this skill in this folder.": "Kein Agent meldet diesen Skill in diesem Ordner.",
  "Declared dependencies present": "Deklarierte Abhängigkeiten vorhanden",
  "Cannot run here": "Kann hier nicht ausgeführt werden",
  "Readiness unknown": "Bereitschaft unbekannt",
  "Identity not reported": "Identität nicht gemeldet",
  Folder: "Ordner",
  "Native thread": "Nativer Thread",
  "No live session selected": "Keine laufende Sitzung ausgewählt",
  Thread: "Thread",
  "Capability evidence stages": "Nachweisstufen der Fähigkeiten",
  Discovered: "Erkannt",
  "Registered in session": "In der Sitzung registriert",
  "Last safe check": "Letzte sichere Prüfung",
  "Workflow dependencies": "Workflow-Abhängigkeiten",
  "{label} workflow capabilities": "Workflow-Fähigkeiten von {label}",
  "{label} dependency checks": "Abhängigkeitsprüfungen für {label}",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "Erkennung beweist weder geladene Anweisungen noch Dienstzugriff. Die Prüfungen gelten nur für den angezeigten Rechner, Anbieter, Ordner und die angezeigte Sitzung.",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "Bereitschaft unbekannt. Dieser Rechner hat keine Abhängigkeitsnachweise geliefert; aktualisiere die Ansicht oder seinen Server.",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "Tools von einem anderen Rechner oder Konto erfüllen diese Prüfungen nicht. Richte fehlende Abhängigkeiten auf diesem Rechner ein; Anmeldung und Zugriff bleiben in deiner Hand.",
  "plugin ": "Plugin ",
  "as {name}": "als {name}",
  off: "aus",
  "{copies} separate copies on disk{value}": "{copies} separate Kopien auf der Festplatte{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "Agents: {value}. Lockfiles: {value2}. {value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "Jeder Skill, den jeder Agent auf diesem Rechner für dich erkennt, in jedem Projekt. Einen auszuschalten ändert nur die eigenen Einstellungen dieses Agents, andere Agents behalten ihn und nichts wird gelöscht. Wähle ein Projekt, um auch seine Projekt-Skills zu sehen. Klicke auf einen Skill für Details.",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "Welche Skills jeder Agent in {span} erkennt und ob jeder noch zur von vskill installierten Version passt. Filtere nach Agent oder Ebene: Projekt-Skills liegen in diesem Ordner, Benutzer-Skills gelten für jedes Projekt. Klicke auf einen Skill für Details.",
  "· showing {length}": "· {length} angezeigt",
  "Search skills": "Skills suchen",
  "Search skills, agents, sources": "Skills, Agents, Quellen suchen",
  "{switch}Only problems{value}": "{switch}Nur Probleme{value}",
  "Only problems": "Nur Probleme",
  Agent: "Agent",
  Tier: "Ebene",
  "Scanning skill folders and lockfiles…": "Skill-Ordner und Lockfiles werden gescannt…",
  "The last rescan failed ({error}); showing the previous result.":
    "Der letzte erneute Scan ist fehlgeschlagen ({error}); das vorherige Ergebnis wird angezeigt.",
  "Project skills": "Projekt-Skills",
  Skill: "Skill",
  Scope: "Geltungsbereich",
  "Nothing needs attention.": "Nichts erfordert Aufmerksamkeit.",
  "No skills match these filters.": "Keine Skills passen zu diesen Filtern.",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "Wähle ein Projekt, um Namen, Symbol, Checkouts und Aktionen zu verwalten.",
  "Accent color hue": "Farbton der Akzentfarbe",
  "Custom hex accent color": "Benutzerdefinierte Hex-Akzentfarbe",
  "Change accent color": "Akzentfarbe ändern",
  "Clear color": "Farbe löschen",
  "Provider sign-in terminal": "Anmeldeterminal des Anbieters",
  "Signed in as {redactedSensitiveText}": "Angemeldet als {redactedSensitiveText}",
  "Signed in as {value}": "Angemeldet als {value}",
  "Sign-in method": "Anmeldemethode",
  "Provider default": "Anbieterstandard",
  "Open browser": "Browser öffnen",
  "Copy sign-in link": "Anmeldelink kopieren",
  "Open docs": "Doku öffnen",
  "Cancel sign-in": "Anmeldung abbrechen",
  "Retry sign-in": "Anmeldung wiederholen",
  "Sign out": "Abmelden",
  "Sign in to {value} on {environmentLabel}": "Bei {value} auf {environmentLabel} anmelden",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "Öffne die Anmeldeseite auf diesem Gerät, gib diesen Code ein und bestätige den Zugriff für das Konto, das du auf {environmentLabel} nutzen möchtest.",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "Wenn der Anbieter eine Bestätigung verlangt, nutze das Anmeldeterminal unten.",
  "Loading sign-in terminal…": "Anmeldeterminal wird geladen…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "Wenn die letzte localhost-Seite nicht lädt, füge hier ihre vollständige URL ein.{input}",
  "Sensitive, stored separately": "Sensibel, separat gespeichert",
  "Plain text": "Klartext",
  "Sensitive values are stored separately and never returned to the app.":
    "Sensible Werte werden separat gespeichert und nie an die App zurückgegeben.",
  Updating: "Wird aktualisiert",
  "Update now": "Jetzt aktualisieren",
  "{span}or, update manually using{span2}": "{span}oder manuell aktualisieren mit{span2}",
  "Copy update command": "Update-Befehl kopieren",
  "Turned on automatically because its CLI is signed in.{button}":
    "Automatisch eingeschaltet, weil seine CLI angemeldet ist.{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "Diese Instanz nutzt {code}, das in diesem Build nicht verfügbar ist. Ihre Konfiguration bleibt erhalten.",
  "Continue authentication": "Authentifizierung fortsetzen",
  "Instance label": "Instanzbezeichnung",
  "usage limit rule": "Regel für Nutzungslimits",
  "only these models": "nur diese Modelle",
  "excluded models": "ausgeschlossene Modelle",
  "switch threshold": "Wechselschwelle",
  "reset wait": "Warten auf Zurücksetzung",
  "subscription change approval": "Freigabe für Abo-Wechsel",
  "Continue on a new subscription automatically": "Automatisch auf einem neuen Abo weitermachen",
  "banked reset use": "Nutzung angesparter Zurücksetzungen",
  "Keep banked resets for manual use": "Angesparte Zurücksetzungen für manuelle Nutzung aufheben",
  "credit spending": "Credit-Ausgaben",
  "Stop spending credits automatically": "Credit-Ausgaben automatisch stoppen",
  "API credit use": "Nutzung von API-Credits",
  "Stop using API credits automatically": "Nutzung von API-Credits automatisch stoppen",
  "Use machine settings": "Rechnereinstellungen nutzen",
  "Reset to built-in": "Auf integrierte Werte zurücksetzen",
  custom: "benutzerdefiniert",
  "Add argument": "Argument hinzufügen",
  "No connected devices": "Keine verbundenen Geräte",
  "Loading devices": "Geräte werden geladen",
  "Connect an execution environment before configuring providers.":
    "Verbinde eine Ausführungsumgebung, bevor du Anbieter konfigurierst.",
  "Reading connected execution environments.": "Verbundene Ausführungsumgebungen werden gelesen.",
  "Refresh provider status": "Anbieterstatus aktualisieren",
  "Refreshing providers": "Anbieter werden aktualisiert",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "Konfiguriere Agents auf {environmentLabel}. Füge Copilot, Grok Build, Gemini oder einen anderen Agent hinzu, schließe die Einrichtung ab und wähle dann seine Modelle im Chat.",
  "This provider instance is no longer available on this device.":
    "Diese Anbieterinstanz ist auf diesem Gerät nicht mehr verfügbar.",
  "No providers configured.": "Keine Anbieter konfiguriert.",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Dieses Intervall wird hier konfiguriert; dann entscheidet die gemeinsame Richtlinie für Hintergrundaktivität, ob Anbieterprüfungen laufen dürfen, wenn der Timer auslöst. Benutzerdefinierte Intervalle erscheinen in den allgemeinen Einstellungen als Erweitert.",
  "provider health check interval": "Intervall der Anbieter-Zustandsprüfung",
  "Decrease provider health check interval": "Intervall der Anbieter-Zustandsprüfung verringern",
  "Provider health check interval in seconds": "Intervall der Anbieter-Zustandsprüfung in Sekunden",
  "Increase provider health check interval": "Intervall der Anbieter-Zustandsprüfung erhöhen",
  seconds: "Sekunden",
  "Antigravity setup": "Antigravity-Einrichtung",
  "Enable Antigravity": "Antigravity aktivieren",
  "Uses the custom binary path below. Installation keeps that path.":
    "Nutzt den benutzerdefinierten Binärpfad unten. Die Installation behält diesen Pfad bei.",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "Automatische Installation nicht verfügbar. Lege einen Binärpfad fest oder nutze eine andere Umgebung.",
  "Antigravity download": "Antigravity-Download",
  "Cancel installation": "Installation abbrechen",
  "Update Antigravity": "Antigravity aktualisieren",
  "Reinstall Antigravity": "Antigravity neu installieren",
  "Retry installation": "Installation wiederholen",
  "Install managed runtime": "Verwaltete Laufzeit installieren",
  "Install Antigravity": "Antigravity installieren",
  "Remove downloaded runtime": "Heruntergeladene Laufzeit entfernen",
  "Retry setup status": "Einrichtungsstatus erneut prüfen",
  "Skip for now": "Vorerst überspringen",
  "One step needs the administrator password": "Ein Schritt braucht das Administratorpasswort",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "SpecWithCode fragt nie danach. Lies in einem Terminal auf {environmentLabel} das Skript, führe diese Zeile aus und drücke dann Erneut versuchen.",
  "Your steps": "Deine Schritte",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "Die Bereitstellung meldet nie an, kopiert keine Anmeldungen, erlaubt keine Worker und schaltet keine Abrechnung ein.",
  "Log: {logPath}": "Log: {logPath}",
  "Provision {environmentLabel}": "{environmentLabel} bereitstellen",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "Installiert die Tools, die Worker brauchen, in den von diesem Release festgelegten Versionen auf {environmentLabel} selbst. Es startet dort nie den SpecWithCode-Server neu, meldet nicht an, erlaubt keine Worker und schaltet keine Abrechnung ein.",
  "Checking {environmentLabel}…": "{environmentLabel} wird geprüft…",
  "Check and finish": "Prüfen und abschließen",
  "Provisioning…": "Wird bereitgestellt…",
  "Run again": "Erneut ausführen",
  "Needs permission to maintain that machine": "Braucht die Berechtigung, diesen Rechner zu warten",
  Provision: "Bereitstellen",
  "provider order": "Anbieterreihenfolge",
  "Providers for the recommended model": "Anbieter für das empfohlene Modell",
  "Rename machine": "Rechner umbenennen",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "Ausführen auf, Thread-Zeilen, die Seitenleiste und deine anderen Geräte zeigen diesen Namen.",
  "Short name": "Kurzname",
  "Computer name: {hostLabel}, unchanged.": "Computername: {hostLabel}, bleibt unverändert.",
  "Call it {name}": "Nenne ihn {name}",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "Ein alter Eintrag dieses Computers, der sich nicht verbinden kann, heißt noch {name}. Entferne ihn, damit nur dieser Rechner den Namen trägt.",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "Ein anderer Eintrag dieses Computers heißt schon {name}. Wenn es eine alte Kopie ist, entferne ihn unter Andere Rechner.",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} heißt schon {name}. Zwei Rechner mit einem Namen sind schwer auseinanderzuhalten.",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "{host} kann sich gerade nicht verbinden und heißt schon {name}. Wenn es ihn nicht mehr gibt, entferne ihn unter Andere Rechner.",
  "Use the computer name": "Computernamen verwenden",
  "Chip letters": "Chip-Buchstaben",
  "Narrow chip": "Schmaler Chip",
  "Customize chip letters, color and icon": "Chip-Buchstaben, Farbe und Symbol anpassen",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "2 oder 3 Zeichen für einen Chip, der für den Namen zu schmal ist. Leer folgt dem Namen.",
  "Old record": "Alter Eintrag",
  "Old record: this machine joined again as a new one":
    "Alter Eintrag: Diese Maschine ist neu beigetreten",
  "Remove old record": "Alten Eintrag entfernen",
  "Could not remove the old record": "Der alte Eintrag konnte nicht entfernt werden",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "Den alten Eintrag von {name} ({host}) von diesem Gerät entfernen?\nDie Maschine ist neu beigetreten und läuft weiter; nur der tote Eintrag und seine zwischengespeicherten Threads hier verschwinden.",
  "Use 2 or 3 characters.": "Verwende 2 oder 3 Zeichen.",
  "{name} wears {color}": "{name} trägt {color}",
  "Change the color of {name}, now {color}": "Farbe von {name} ändern, jetzt {color}",
  "Change color": "Farbe ändern",
  "Color of {name}": "Farbe von {name}",
  "{color}, also on {names}": "{color}, auch auf {names}",
  "Letters under a color name the machines that wear it.":
    "Die Buchstaben unter einer Farbe nennen die Maschinen, die sie tragen.",
  Violet: "Violett",
  Teal: "Petrol",
  Amber: "Bernstein",
  Rose: "Rosé",
  Blue: "Blau",
  Green: "Grün",
  Orange: "Orange",
  Slate: "Schiefer",
  "Computer name {hostLabel}": "Computername {hostLabel}",
  "Use {defaultName}": "{defaultName} verwenden",
  "Waiting for sample": "Warten auf Messwert",
  "Updated {span}{value}": "Aktualisiert {span}{value}",
  process: "Prozess",
  processes: "Prozesse",
  Read: "Lesen",
  Write: "Schreiben",
  "Available when this page runs inside the desktop app.":
    "Verfügbar, wenn diese Seite in der Desktop-App läuft.",
  "Resource history period": "Zeitraum des Ressourcenverlaufs",
  "{span} CPU average": "{span} CPU-Mittel",
  "{span} I/O reads": "{span} I/O-Lesevorgänge",
  "{span} I/O writes": "{span} I/O-Schreibvorgänge",
  "CPU avg {value}%": "CPU-Mittel {value} %",
  "CPU peak {value}%": "CPU-Spitze {value} %",
  "Read {value}": "Lesen {value}",
  "Write {value}": "Schreiben {value}",
  Category: "Kategorie",
  "Read Total": "Gelesen gesamt",
  "Write Total": "Geschrieben gesamt",
  "Waiting for the native process monitor.": "Warten auf den nativen Prozessmonitor.",
  "Peak CPU": "CPU-Spitze",
  "Peak Mem": "Speicherspitze",
  "No retained process samples in this window.":
    "Keine gespeicherten Prozessmesswerte in diesem Zeitraum.",
  Component: "Komponente",
  Operation: "Vorgang",
  "Logical Read": "Logisches Lesen",
  "Logical Write": "Logisches Schreiben",
  Count: "Anzahl",
  "No instrumented application I/O has been recorded yet.":
    "Es wurde noch keine instrumentierte App-I/O aufgezeichnet.",
  Native: "Nativ",
  "Refresh resource telemetry": "Ressourcen-Telemetrie aktualisieren",
  "Refresh telemetry snapshot": "Telemetrie-Snapshot aktualisieren",
  "SpecWithCode system footprint": "Systemlast von SpecWithCode",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "Native Live-Zähler für Server, Anbieter, Terminals, Desktop-Prozesse und den Monitor selbst.",
  "{span}Sampling every {value}": "{span}Messung alle {value}",
  "Current CPU": "Aktuelle CPU",
  "Resident memory": "Residenter Speicher",
  "Process count": "Anzahl der Prozesse",
  "Read throughput": "Lesedurchsatz",
  "Write throughput": "Schreibdurchsatz",
  "CPU speed limit": "CPU-Geschwindigkeitslimit",
  "Backend + agents": "Backend + Agents",
  Desktop: "Desktop",
  "Monitor overhead": "Monitor-Overhead",
  "Retry monitor": "Monitor erneut versuchen",
  "{span}Host state": "{span}Host-Zustand",
  "Power source": "Stromquelle",
  "Low power mode": "Stromsparmodus",
  Thermal: "Temperatur",
  "Desktop host signals not connected": "Signale des Desktop-Hosts nicht verbunden",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "Strom-, Leerlauf-, Sperr- und Temperaturzustand liefert der Desktop-Host. Die Prozess-Telemetrie bleibt in dieser Browsersitzung voll aktiv.",
  "{span}Collection health": "{span}Zustand der Erfassung",
  "Native process monitor": "Nativer Prozessmonitor",
  "Electron main process": "Electron-Hauptprozess",
  "Collection time": "Erfassungsdauer",
  "Process scan": "Prozess-Scan",
  Inaccessible: "Nicht zugänglich",
  Sidecar: "Sidecar",
  Restarts: "Neustarts",
  "Waiting for collector health.": "Warte auf den Zustand des Collectors.",
  "Identity: {span}": "Kennung: {span}",
  "PID + start time": "PID + Startzeit",
  "Logical bytes by operation": "Logische Bytes nach Vorgang",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "Native Zähler zeigen, welcher Prozess liest oder schreibt. Diese Zähler auf Anwendungsebene erkennen bekannte SpecWithCode-Vorgänge, damit sich Prozessspitzen bestimmten Speicher- und Logging-Pfaden zuordnen lassen.",
  "Delete finished ({length})": "Abgeschlossene löschen ({length})",
  "Search routines": "Routinen suchen",
  Provider: "Anbieter",
  State: "Status",
  "Group by {value}": "Gruppieren nach {value}",
  "paused and finished": "pausiert und abgeschlossen",
  Run: "Ausführen",
  Pause: "Pausieren",
  Resume: "Fortsetzen",
  Deliveries: "Zustellungen",
  "Deliveries · {title}": "Zustellungen · {title}",
  "Recent requests to this routine's webhook URL.":
    "Letzte Anfragen an die Webhook-URL dieser Routine.",
  "Loading delivery…": "Zustellung wird geladen…",
  "Signature verified": "Signatur geprüft",
  "No run was started for this request.": "Für diese Anfrage wurde kein Lauf gestartet.",
  "Empty placeholders: {value}": "Leere Platzhalter: {value}",
  "Body (truncated)": "Body (gekürzt)",
  Body: "Body",
  "Loading deliveries…": "Zustellungen werden geladen…",
  "No requests yet.": "Noch keine Anfragen.",
  "{length} empty placeholder": "{length} leerer Platzhalter",
  "New routine": "Neue Routine",
  "No environments available": "Keine Umgebungen verfügbar",
  "Connect an environment to manage routines.": "Verbinde eine Umgebung, um Routinen zu verwalten.",
  "The URL appears after you save.": "Die URL erscheint nach dem Speichern.",
  "Webhook URL": "Webhook-URL",
  "Held for up to 24 hours while this environment is offline. ":
    "Wird bis zu 24 Stunden gehalten, solange diese Umgebung offline ist. ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "Wird live weitergeleitet. Anfragen schlagen fehl, solange diese Umgebung offline ist. ",
  "Change in Connections": "In Verbindungen ändern",
  "Edit routine": "Routine bearbeiten",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "Einen Prompt automatisch ausführen – in einem Intervall, zu einer festen Zeit oder wenn ein Webhook aufgerufen wird.",
  "Reconnect this environment before saving.": "Verbinde diese Umgebung vor dem Speichern neu.",
  "Runs on": "Läuft auf",
  "Unavailable environment": "Nicht verfügbare Umgebung",
  "This routine no longer exists.": "Diese Routine existiert nicht mehr.",
  "e.g. Check for Sentry issues": "z. B. Sentry-Issues prüfen",
  "Select a project": "Projekt auswählen",
  "Create a new worktree": "Neuen Worktree erstellen",
  "Use the project checkout": "Checkout des Projekts verwenden",
  "Use a specific checkout": "Bestimmten Checkout verwenden",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "Läuft in einem eigenen Thread, sodass der Verlauf dieser Routine vom Koordinator getrennt bleibt.",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "Läuft in einem eigenen Thread, der nach der Routine benannt ist: Der erste Lauf startet ihn in diesem Workspace, spätere Läufe setzen ihn fort.",
  "Continues the worker thread it was set up from.":
    "Setzt den Worker-Thread fort, aus dem sie eingerichtet wurde.",
  "Base branch": "Basis-Branch",
  "Checkout path": "Checkout-Pfad",
  Prompt: "Prompt",
  "What should the agent do each time this runs?": "Was soll der Agent bei jedem Lauf tun?",
  "Use a specific model": "Bestimmtes Modell verwenden",
  "Every run uses this model.": "Jeder Lauf verwendet dieses Modell.",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "Der Thread der Routine startet mit diesem Modell, danach nutzt jeder Lauf das, was sein nächster Turn nutzen würde, und wechselt zu einem Anbieter mit freiem Kontingent, wenn einer ausgeschöpft ist.",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "Diese Routine nutzt ein altes Intervall unter einer Minute. Beim Speichern wird es auf mindestens eine Minute angehoben.",
  Schedule: "Zeitplan",
  "Schedule type": "Art des Zeitplans",
  Once: "Einmal",
  "At a time": "Zu einer Uhrzeit",
  "Every interval": "In einem Intervall",
  "On webhook": "Per Webhook",
  "When I ask": "Auf Anfrage",
  Monthly: "Monatlich",
  "Skip requests older than": "Anfragen überspringen, die älter sind als",
  "minutes, optional": "Minuten, optional",
  "Run every request": "Jede Anfrage ausführen",
  "Require signature": "Signatur verlangen",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "Anfragen ohne gültige HMAC-SHA256-Signatur des Bodys ablehnen.",
  Header: "Header",
  Prefix: "Präfix",
  Encoding: "Kodierung",
  hex: "hex",
  Secret: "Secret",
  Unchanged: "Unverändert",
  "Shared secret": "Gemeinsames Secret",
  "Runs only when you press Run now, or an agent runs it for you.":
    "Läuft nur, wenn du Jetzt ausführen drückst oder ein Agent sie für dich ausführt.",
  "Run once at": "Einmal ausführen am",
  "then it turns off": "danach schaltet sie sich ab",
  Day: "Tag",
  at: "um",
  "Run at": "Ausführen um",
  on: "am",
  "Days to run": "Ausführungstage",
  "Run every": "Ausführen alle",
  minutes: "Minuten",
  Enabled: "Aktiviert",
  "Paused routines stay saved but do not run.":
    "Pausierte Routinen bleiben gespeichert, laufen aber nicht.",
  "Save routine": "Routine speichern",
  "Create routine": "Routine erstellen",
  "Overridden by": "Überschrieben durch",
  "Terminal font preview": "Vorschau der Terminal-Schrift",
  "What's new": "Neuigkeiten",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "Hintergrundaktivität",
  "Tune the shared power policy and the background intervals that feed it.":
    "Passe die gemeinsame Energierichtlinie und die Hintergrundintervalle an, die sie nutzen.",
  "Shared policy": "Gemeinsame Richtlinie",
  "Controls whether background work may run after a subscribed interval fires.":
    "Legt fest, ob Hintergrundarbeit laufen darf, nachdem ein abonniertes Intervall abgelaufen ist.",
  "Shared background policy": "Gemeinsame Hintergrundrichtlinie",
  "Refresh remote branch status in the background.":
    "Status der Remote-Branches im Hintergrund aktualisieren.",
  "Decrease Git fetch interval": "Git-Fetch-Intervall verkürzen",
  "Git fetch interval in seconds": "Git-Fetch-Intervall in Sekunden",
  "Increase Git fetch interval": "Git-Fetch-Intervall verlängern",
  "Provider health interval": "Intervall der Anbieterprüfung",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "Verfügbarkeit, Versionen, Anmeldestatus und Modell-Metadaten der Anbieter aktualisieren.",
  "Decrease provider health interval": "Intervall der Anbieterprüfung verkürzen",
  "Provider health interval in seconds": "Intervall der Anbieterprüfung in Sekunden",
  "Increase provider health interval": "Intervall der Anbieterprüfung verlängern",
  "Host power monitor": "Host-Energiemonitor",
  "Poll host power state while clients are active.":
    "Energiezustand des Hosts abfragen, solange Clients aktiv sind.",
  "Decrease active host power interval": "Energieintervall bei Aktivität verkürzen",
  "Active host power interval in seconds": "Energieintervall bei Aktivität in Sekunden",
  "Increase active host power interval": "Energieintervall bei Aktivität verlängern",
  "Idle host monitor": "Host-Monitor im Leerlauf",
  "Poll host power state when no foreground client is active.":
    "Energiezustand des Hosts abfragen, wenn kein Client im Vordergrund aktiv ist.",
  "Decrease idle host power interval": "Energieintervall im Leerlauf verkürzen",
  "Idle host power interval in seconds": "Energieintervall im Leerlauf in Sekunden",
  "Increase idle host power interval": "Energieintervall im Leerlauf verlängern",
  "Reset all": "Alles zurücksetzen",
  contrast: "Kontrast",
  "glass opacity": "Glas-Deckkraft",
  "environment identification": "Kennzeichnung der Umgebung",
  "diff colors": "Diff-Farben",
  "Blue & orange": "Blau und Orange",
  "Red & green": "Rot und Grün",
  "Red & green (default)": "Rot und Grün (Standard)",
  "composer context": "Kontext im Eingabefeld",
  "Keep composer context visible in active threads":
    "Kontext im Eingabefeld in aktiven Threads sichtbar lassen",
  "chat width": "Chatbreite",
  "Comfortable (default)": "Angenehm (Standard)",
  Wide: "Breit",
  Full: "Volle Breite",
  "what threads show": "was Threads anzeigen",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} ms",
  "Panel animation duration": "Dauer der Panel-Animation",
  "panel animations": "Panel-Animationen",
  "font smoothing": "Schriftglättung",
  "word wrapping": "Zeilenumbruch",
  "Wrap code, diffs, and file previews by default":
    "Code, Diffs und Dateivorschauen standardmäßig umbrechen",
  "Advanced{switch}": "Erweitert{switch}",
  "Show advanced typography settings": "Erweiterte Typografie-Einstellungen anzeigen",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "Alte Funktionen",
  "project grouping": "Projektgruppierung",
  "project order": "Projektreihenfolge",
  "working section": "Bereich In Arbeit",
  "auto-resolve on verified merge": "automatisch abschließen nach geprüftem Merge",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "Inaktivität schließt Arbeit nie ab. Zurückstellen blendet einen Thread vorübergehend aus, während die Arbeit weiterläuft; Abschluss, Fehler und Freigabeanfragen können ihn früher wecken.",
  "time format": "Zeitformat",
  "Timestamp format": "Zeitstempelformat",
  "response streaming": "Antwort-Streaming",
  "diff whitespace changes": "Leerzeichenänderungen im Diff",
  "Hide whitespace changes by default": "Leerzeichenänderungen standardmäßig ausblenden",
  "default diff file state": "Standardzustand der Diff-Dateien",
  Collapsed: "Eingeklappt",
  Expanded: "Ausgeklappt",
  "diff layout": "Diff-Layout",
  "proactive panels": "proaktive Panels",
  "skills in slash menu": "Skills im Slash-Menü",
  "rich text composer": "Rich-Text-Eingabefeld",
  "collapse composer on scroll": "Eingabefeld beim Scrollen einklappen",
  "context window indicator": "Anzeige des Kontextfensters",
  "send shortcut": "Tastenkürzel zum Senden",
  "follow-up behavior": "Verhalten bei Nachfragen",
  Queue: "Warteschlange",
  Steer: "Lenken",
  "suggested prompts": "vorgeschlagene Prompts",
  "provider update checks": "Update-Prüfung der Anbieter",
  "Check provider versions": "Anbieterversionen prüfen",
  "continue threads after restarts": "Threads nach Neustarts fortsetzen",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "Diese gemeinsame Richtlinie steuert Hintergrundarbeit wie Git-Aktualisierungen und Anbieterprüfungen, nachdem ihre jeweiligen Intervalle abgelaufen sind.",
  "background activity": "Hintergrundaktivität",
  "Background activity profile": "Profil der Hintergrundaktivität",
  "Configure advanced background activity": "Erweiterte Hintergrundaktivität konfigurieren",
  "Configure background activity": "Hintergrundaktivität konfigurieren",
  "add project base directory": "Projekt-Basisverzeichnis hinzufügen",
  "Add project base directory": "Projekt-Basisverzeichnis hinzufügen",
  "unpin confirmation": "Bestätigung beim Lösen",
  "Confirm thread unpinning": "Lösen von Threads bestätigen",
  "archive confirmation": "Bestätigung beim Archivieren",
  "Confirm thread archiving": "Archivieren von Threads bestätigen",
  "delete confirmation": "Bestätigung beim Löschen",
  "Confirm thread deletion": "Löschen von Threads bestätigen",
  "quit shortcut behavior": "Verhalten des Beenden-Kürzels",
  "Quit shortcut behavior": "Verhalten des Beenden-Kürzels",
  "text generation model": "Modell für Textgenerierung",
  "Connect an environment to choose its text generation model.":
    "Verbinde eine Umgebung, um ihr Modell für Textgenerierung zu wählen.",
  "No text generation providers available.": "Keine Anbieter für Textgenerierung verfügbar.",
  "View diagnostics": "Diagnose anzeigen",
  "View licenses": "Lizenzen anzeigen",
  "Loading archived threads": "Archivierte Threads werden geladen",
  "Could not load archived threads": "Archivierte Threads konnten nicht geladen werden",
  "No archived threads": "Keine archivierten Threads",
  "Archived {value} · Created {value2}": "Archiviert {value} · Erstellt {value2}",
  Unarchive: "Dearchivieren",
  "No {noun} match “{value}”.": "Keine Treffer ({noun}) für „{value}“.",
  "{first}–{last} of {total}": "{first}–{last} von {total}",
  "Previous page": "Vorherige Seite",
  "Page {value} of {pageCount}": "Seite {value} von {pageCount}",
  "Next page": "Nächste Seite",
  "Open all environments": "Alle Umgebungen öffnen",
  "Nothing to choose yet.": "Noch nichts zur Auswahl.",
  "Applying settings {connective}": "Einstellungen werden angewendet {connective}",
  "Applying settings for": "Einstellungen werden angewendet für",
  "No environments": "Keine Umgebungen",
  "All environments": "Alle Umgebungen",
  "No checkout": "Kein Checkout",
  "Unavailable project": "Nicht verfügbares Projekt",
  "All projects": "Alle Projekte",
  "Enable snapshots": "Snapshots aktivieren",
  "Include app text in snapshots": "App-Text in Snapshots einschließen",
  "Change shortcut": "Tastenkürzel ändern",
  "Shortcut permissions": "Berechtigungen für das Tastenkürzel",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Whoosh abspielen",
  "Play Click": "Click abspielen",
  "Flash captured window": "Aufgenommenes Fenster aufblitzen lassen",
  "Animate snapshots": "Snapshots animieren",
  "Set up snapshots": "Snapshots einrichten",
  "Reinstall helper": "Helfer neu installieren",
  "Capture needs attention. Go back to check access.":
    "Die Aufnahme braucht Aufmerksamkeit. Geh zurück und prüfe den Zugriff.",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "Dieser Schritt ließ sich nicht abschließen. Versuche es erneut oder sieh unter Erweitert nach.",
  "Included with SpecWithCode. No download needed.":
    "In SpecWithCode enthalten. Kein Download nötig.",
  "Disable extension": "Erweiterung deaktivieren",
  "Remove capture helper": "Aufnahme-Helfer entfernen",
  "Update helper": "Helfer aktualisieren",
  "Install helper": "Helfer installieren",
  "Enabling…": "Wird aktiviert…",
  "Working…": "Wird bearbeitet…",
  "Update extension": "Erweiterung aktualisieren",
  "Install extension": "Erweiterung installieren",
  "Enable extension": "Erweiterung aktivieren",
  "Test capture and continue": "Aufnahme testen und fortfahren",
  "Allow capture": "Aufnahme erlauben",
  "Save and finish": "Speichern und abschließen",
  "Coming Soon": "Demnächst",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Dieses Intervall gilt nur für Git. Die gemeinsame Richtlinie für Hintergrundaktivität entscheidet weiterhin, ob Git-Aktualisierungen laufen dürfen, wenn der Timer auslöst. Eigene Intervalle erscheinen in den allgemeinen Einstellungen als Erweitert.",
  "fetch interval": "Fetch-Intervall",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "Remote-Branches im Hintergrund aktualisieren. Auf 0 setzen, um automatische Git-Abfragen zu vermeiden.",
  "Decrease fetch interval": "Fetch-Intervall verkürzen",
  "Automatic Git fetch interval in seconds": "Intervall für automatischen Git-Fetch in Sekunden",
  "Increase fetch interval": "Fetch-Intervall verlängern",
  "Could not scan the server environment": "Die Serverumgebung konnte nicht gescannt werden",
  "Nothing detected yet": "Noch nichts erkannt",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "Installiere Git auf dem Server, füge optionale Hosting-Integrationen oder Zugangsdaten hinzu, die dein Workspace braucht, und scanne dann erneut.",
  Scan: "Scannen",
  "Rescan server environment": "Serverumgebung erneut scannen",
  "Rescan Git and hosting integrations": "Git und Hosting-Integrationen erneut scannen",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "Verbinde eine Umgebung, um ihre Versionsverwaltungs-Tools und Hosting-Integrationen zu prüfen.",
  "source control writing style": "Schreibstil der Versionsverwaltung",
  "Custom source control instructions for all selected environments":
    "Eigene Anweisungen zur Versionsverwaltung für alle ausgewählten Umgebungen",
  "Write the instructions each selected environment should use.":
    "Schreibe die Anweisungen, die jede ausgewählte Umgebung verwenden soll.",
  "Apply instructions to all": "Anweisungen auf alle anwenden",
  "Write custom instructions for all": "Eigene Anweisungen für alle schreiben",
  "Keep titles concise. Use short bullet points in descriptions.":
    "Titel knapp halten. In Beschreibungen kurze Stichpunkte verwenden.",
  "Custom source control writing instructions":
    "Eigene Schreibanweisungen für die Versionsverwaltung",
  "change request templates": "Vorlagen für Änderungsanfragen",
  "Connect an environment to choose its source control writer model.":
    "Verbinde eine Umgebung, um ihr Schreibmodell für die Versionsverwaltung zu wählen.",
  "Use a separate source control writer model":
    "Eigenes Schreibmodell für die Versionsverwaltung verwenden",
  "worktree storage": "Worktree-Speicher",
  "Inside project": "Im Projekt",
  "Custom folder": "Eigener Ordner",
  "App-managed": "Von der App verwaltet",
  "Worktree location": "Worktree-Speicherort",
  "Storage differs across selected machines.":
    "Der Speicher unterscheidet sich zwischen den ausgewählten Rechnern.",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "Jeder ausgewählte Rechner nutzt seinen eigenen Worktree-Speicher. Wähle einen Rechner, um seinen aufgelösten Pfad zu sehen.",
  days: "Tage",
  "Update the selected machines to configure project worktree cleanup.":
    "Aktualisiere die ausgewählten Rechner, um die Bereinigung von Projekt-Worktrees einzurichten.",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "Aktualisiere die ausgewählten Umgebungen, um die Speicherbereinigung zu nutzen, oder wähle einen Rechner, der sie unterstützt.",
  Inherit: "Übernehmen",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}, geprüft {value}{value2}. Kopien, die Speicherplatz teilen (APFS-Klone), zählen hier voll, die Festplatte nutzt also womöglich weniger.",
  Workers: "Worker",
  workers: "Worker",
  " Allowing them needs Manage access.": " Sie zu erlauben erfordert Verwaltungszugriff.",
  "Most access a worker gets": "Maximaler Zugriff eines Workers",
  "the most access a worker gets": "der maximale Zugriff eines Workers",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "Das Maximum, das ein auf {label} gestarteter Worker tun darf, auch wenn sein Koordinator mehr darf.",
  "Change access": "Zugriff ändern",
  "Private machines could not be checked. Refresh to retry.":
    "Private Rechner konnten nicht geprüft werden. Aktualisiere, um es erneut zu versuchen.",
  "Saved for the machine picker": "Für die Rechnerauswahl gespeichert",
  "Approve again": "Erneut freigeben",
  "Connect machine": "Rechner verbinden",
  "Stop workers": "Worker stoppen",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "Koordinatoren auf diesem Rechner können keine Threads mehr auf {label} starten. Worker, die dort schon laufen, laufen weiter.",
  "Remove machine": "Rechner entfernen",
  "Hide readiness": "Bereitschaft ausblenden",
  "Checking your private machines…": "Deine privaten Rechner werden geprüft…",
  "No other machines yet. Add another computer or a server you rent below.":
    "Noch keine weiteren Rechner. Füge unten einen anderen Computer oder einen gemieteten Server hinzu.",
  "Connect automatically": "Automatisch verbinden",
  "Let agents on this machine start work on another computer.":
    "Agents auf diesem Rechner erlauben, Arbeit auf einem anderen Computer zu starten.",
  "Connect command": "Verbindungsbefehl",
  "this machine's ID": "die ID dieses Rechners",
  "Without its window, run this command on that machine instead:":
    "Ohne sein Fenster führe stattdessen diesen Befehl auf dem Rechner aus:",
  "join line command": "Befehl mit Beitrittszeile",
  "It works once, within an hour.": "Funktioniert einmal, innerhalb einer Stunde.",
  "Invitation from the other machine": "Einladung vom anderen Rechner",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "Rechner hinzufügen",
  "Adding a Linux server you rent? Start with the {a}.":
    "Fügst du einen gemieteten Linux-Server hinzu? Beginne mit der {a}.",
  "Linux worker guide": "Anleitung für Linux-Worker",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "Verknüpfe hier zuerst SpecWithCode Connect und erstelle dann eine Zeile zum Einfügen auf deinem Hauptrechner.",
  "Make a join line": "Beitrittszeile erstellen",
  "Turn Auto off": "Auto ausschalten",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "Lange Audiodateien werden zuerst transkribiert (Sprache zu Text), das Transkript wird in Abschnitte geteilt, die in den Kontext des Modells passen, und das günstigere Modell arbeitet sie nacheinander ab. Auto schickt Audio nie an ein Modell, das es nicht hören kann.",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "Ein Fehler beim günstigeren Modell bekommt einen erneuten Versuch mit dem Modell, das die Arbeit ohne Auto genutzt hätte. Modellwechsel passieren nur zwischen Turns.",
  "Routing conflicts": "Routing-Konflikte",
  "task tiers": "Aufgabenstufen",
  "Default ({value})": "Standard ({value})",
  "Let Auto use paid API models?": "Auto kostenpflichtige API-Modelle erlauben?",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Worker in diesem Projekt dürfen auf Anbietern laufen, die pro Token abrechnen, bis zur gewählten Stufe. Diese Turns werden dem API-Konto des Anbieters zu API-Preisen berechnet. SpecWithCode kann dieses Guthaben weder lesen noch begrenzen; lege beim Anbieter ein Ausgabenlimit fest.",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Worker dürfen in jedem Projekt, das dies nicht überschreibt, auf Anbietern laufen, die pro Token abrechnen, bis zur gewählten Stufe. Diese Turns werden dem API-Konto des Anbieters zu API-Preisen berechnet. SpecWithCode kann dieses Guthaben weder lesen noch begrenzen; lege beim Anbieter ein Ausgabenlimit fest.",
  "Allow paid API": "Kostenpflichtige API erlauben",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "Die Team-Regeldatei enthält einen Fehler, daher kann auf diesem Rechner kein Agent-Turn starten. Wird die Datei korrigiert, laufen die Agents ohne Neustart weiter.{value}",
  "See {contact}.": "Siehe {contact}.",
  "{value}Your own choices come back if the rules are removed.":
    "{value}Deine eigenen Einstellungen kehren zurück, wenn die Regeln entfernt werden.",
  "Why this is locked: {contact}.": "Warum das gesperrt ist: {contact}.",
  "Choose a color": "Farbe wählen",
  "Theme name": "Name des Themes",
  "e.g. Aurora": "z. B. Aurora",
  Light: "Hell",
  Dark: "Dunkel",
  "Theme appearance": "Darstellung des Themes",
  Colors: "Farben",
  "Two colors, rest derived": "Zwei Farben, der Rest wird abgeleitet",
  "Filter colors": "Farben filtern",
  "Use advanced theme colors": "Erweiterte Theme-Farben verwenden",
  "No matches.": "Keine Treffer.",
  Background: "Hintergrund",
  Accent: "Akzent",
  "Edit theme": "Theme bearbeiten",
  "Create theme": "Theme erstellen",
  "Select an element · Esc to cancel": "Element auswählen · Esc zum Abbrechen",
  "Select a color below": "Wähle unten eine Farbe",
  "Cancel inspecting app colors": "Prüfen der App-Farben abbrechen",
  "Inspect app colors": "App-Farben prüfen",
  Inspect: "Prüfen",
  "Cancel and clear the selection": "Abbrechen und Auswahl löschen",
  "Pick a color from the app": "Farbe aus der App aufnehmen",
  "Expand the theme editor": "Theme-Editor vergrößern",
  "Minimize the theme editor": "Theme-Editor minimieren",
  "Close the theme editor": "Theme-Editor schließen",
  "Save changes": "Änderungen speichern",
  "Theme JSON": "Theme-JSON",
  "Add a theme": "Theme hinzufügen",
  "or import a file": "oder eine Datei importieren",
  "Reading…": "Wird gelesen…",
  "Already installed": "Bereits installiert",
  "Keep both": "Beide behalten",
  "Update existing": "Vorhandenes aktualisieren",
  "Theme file": "Theme-Datei",
  "Drop SpecWithCode or VS Code .json files":
    ".json-Dateien von SpecWithCode oder VS Code hier ablegen",
  "Add theme": "Theme hinzufügen",
  "Use for light mode only": "Nur im hellen Modus verwenden",
  "Use for dark mode only": "Nur im dunklen Modus verwenden",
  "Search community themes": "Community-Themes suchen",
  "Find open-source themes from Open VSX.": "Open-Source-Themes aus Open VSX finden.",
  "Search Open VSX themes": "Open-VSX-Themes durchsuchen",
  "Search themes...": "Themes suchen...",
  Popular: "Beliebt",
  Sort: "Sortieren",
  "Sort themes": "Themes sortieren",
  "Searching themes...": "Themes werden gesucht...",
  "No supported open-source themes found": "Keine unterstützten Open-Source-Themes gefunden",
  "{publisher} · {value} downloads": "{publisher} · {value} Downloads",
  "A community color theme for your editor.": "Ein Community-Farbtheme für deinen Editor.",
  "Update “{name}”?": "„{name}“ aktualisieren?",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "Dies ersetzt die installierten Varianten, einschließlich lokaler Änderungen. Varianten, die nicht mehr in der Erweiterung sind, werden entfernt.",
  "Update theme": "Theme aktualisieren",
  "Light and dark theme variants": "Helle und dunkle Theme-Varianten",
  "Duplicate theme": "Theme duplizieren",
  "Export theme file": "Theme-Datei exportieren",
  "Remove themes": "Themes entfernen",
  "Remove theme": "Theme entfernen",
  "Use the first variants for light and dark": "Die ersten Varianten für Hell und Dunkel verwenden",
  "Use for both light and dark": "Für Hell und Dunkel verwenden",
  "Appearance mode": "Darstellungsmodus",
  "Follow the system appearance": "Systemdarstellung folgen",
  System: "System",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "Wähle die Varianten, die du entfernen möchtest. Du kannst sie wiederherstellen, indem du die Erweiterung erneut importierst.",
  "You can bring it back anytime by importing its JSON file.":
    "Du kannst es jederzeit zurückholen, indem du seine JSON-Datei importierst.",
  "Download updates in the background": "Updates im Hintergrund herunterladen",
  "Install updates automatically": "Updates automatisch installieren",
  "Install now": "Jetzt installieren",
  "Check now": "Jetzt prüfen",
  "Set up chat providers": "Chat-Anbieter einrichten",
  Running: "Läuft",
  "Not running": "Läuft nicht",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    ". Beim Hinzufügen wird der Verwaltungsschlüssel auf diesem Rechner gelesen; der Schlüssel erreicht diesen Browser nie.",
  ". Its management key is not stored beside it, so paste the key to add it.":
    ". Sein Verwaltungsschlüssel ist nicht daneben gespeichert, füge also den Schlüssel ein, um ihn hinzuzufügen.",
  "Add this hub": "Diesen Hub hinzufügen",
  "Add with key": "Mit Schlüssel hinzufügen",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · Nutzungsberichte{value}{value2}{value3}",
  "Remove {label}?": "{label} entfernen?",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "Der Verwaltungsschlüssel des Hubs wird von diesem Server gelöscht. Seine Konten verschwinden aus der Ansicht Limits; der Hub selbst bleibt unberührt. Füge ihn mit URL und Schlüssel erneut hinzu, um sie zurückzuholen.",
  "Remove hub": "Hub entfernen",
  "Background policy details": "Details zur Hintergrundrichtlinie",
  override: "Überschreibung",
  "Reset to inherited value": "Auf geerbten Wert zurücksetzen",
  "Restore device defaults": "Gerätestandards wiederherstellen",
  "Reconnect {label} to change its settings.":
    "Verbinde {label} neu, um seine Einstellungen zu ändern.",
  "{length} empty placeholders": "{length} leere Platzhalter",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · {tabs} Tabs · letzte Aktion {value2}",
  "in use by {count} thread": "von {count} Thread genutzt",
  "in use by {count} threads": "von {count} Threads genutzt",
  "{count} agent tab": "{count} Agent-Tab",
  "{count} agent tabs": "{count} Agent-Tabs",
  idle: "inaktiv",
  "{value} is built in": "{value} ist bereits integriert",
  "{value} are built in": "{value} sind bereits integriert",
  "Choose it under Built-in providers above.": "Wähle ihn oben unter Integrierte Anbieter.",
  "Choose them under Built-in providers above.": "Wähle sie oben unter Integrierte Anbieter.",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Melde dich oben an oder mit {code} auf {environmentLabel} und scanne dann erneut, um hier Konten zu wählen. Ein oben gespeichertes Token funktioniert auch.",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Melde dich mit {code} auf {environmentLabel} an und scanne dann erneut, um hier Konten zu wählen. Ein oben gespeichertes Token funktioniert auch.",
  "gh reports this login as invalid.": "gh meldet diese Anmeldung als ungültig.",
  "Already signed in as {login} on {environmentLabel}.":
    "Bereits als {login} auf {environmentLabel} angemeldet.",
  "Already signed in on {environmentLabel}.": "Auf {environmentLabel} bereits angemeldet.",
  "Signed in as {login} on {environmentLabel}.": "Als {login} auf {environmentLabel} angemeldet.",
  "Signed in on {environmentLabel}.": "Auf {environmentLabel} angemeldet.",
  nothing: "nichts",
  "Connected. Let the active project read {value2}?":
    "Verbunden. Darf das aktive Projekt {value2} lesen?",
  "Connected. Let all {length} active projects read {value2}?":
    "Verbunden. Dürfen alle {length} aktiven Projekte {value2} lesen?",
  "Reset it": "Zurücksetzen",
  " · {version} available": " · {version} verfügbar",
  never: "nie",
  " through @{bot}": " über @{bot}",
  ", and their contents differ.": ", und ihr Inhalt unterscheidet sich.",
  ", all identical.": ", alle identisch.",
  " · Disabled": " · Deaktiviert",
  " · Not running": " · Läuft nicht",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "Oder führe in einem Terminal auf {environmentLabel} gh auth login aus.",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "Führe in einem Terminal auf {environmentLabel} gh auth login aus.",
  "Ready to work on {environmentLabel}": "Bereit für die Arbeit auf {environmentLabel}",
  "Turn on plugin {name}": "Plugin {name} einschalten",
  "Turn off plugin {name}": "Plugin {name} ausschalten",
  'No hosts match "{value}".': "Keine Hosts passen zu „{value}“.",
  "Branch changed — was": "Branch geändert – vorher",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "Dieser Thread lief zuletzt auf {threadBranch}. Beim Senden geht es auf {currentBranch} weiter.",
  "Restore branch": "Branch wiederherstellen",
  "Pull requests unavailable": "Pull Requests nicht verfügbar",
  "Drop files to attach": "Dateien zum Anhängen ablegen",
  "Switch to {code}?": "Zu {code} wechseln?",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "Du hast nicht committete Änderungen. Sie werden in den anderen Branch übernommen oder blockieren den Wechsel bei Konflikten.",
  "Switch branch": "Branch wechseln",
  "Edit from here?": "Ab hier bearbeiten?",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "Den Chat auf den Stand vor dieser Nachricht zurücksetzen. Prompt und Anhänge kommen zurück ins Eingabefeld.",
  "Revert files too": "Auch Dateien zurücksetzen",
  "Revert and keep changes": "Zurücksetzen und Änderungen behalten",
  "Asked for": "Angefragt",
  Deny: "Ablehnen",
  "Allow for this session": "Für diese Sitzung erlauben",
  "Always allow on this machine": "Auf diesem Rechner immer erlauben",
  "on {hostLabel}": "auf {hostLabel}",
  "Confirm and continue": "Bestätigen und fortfahren",
  "Link and consolidate on {destName}": "Auf {destName} verknüpfen und zusammenführen",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{targetFolder} auf {destName} enthält dieses Repository schon. Prüfe, was von {sourceName} kommt; ohne deine Auswahl wird dort nichts überschrieben.",
  "{destName} needs {value} free for this copy and has {value2}.":
    "{destName} braucht für diese Kopie {value} freien Speicher und hat {value2}.",
  "Secret files to send: {value}": "Zu sendende geheime Dateien: {value}",
  "The copy stopped.": "Die Kopie wurde angehalten.",
  "Secret files sent": "Geheime Dateien gesendet",
  " was already the same.": " war bereits identisch.",
  " is in place, readable only by you.": " ist vorhanden und nur für dich lesbar.",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{targetFolder} auf {destName} ist wieder im Zustand vor der Kopie.",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{targetFolder} auf {destName} ist wieder im Zustand vor der Kopie und nicht mit {sourceName} verknüpft.",
  "Cancel copy": "Kopie abbrechen",
  "Apply and link": "Anwenden und verknüpfen",
  "Undo and keep edited files aside": "Rückgängig machen und bearbeitete Dateien beiseitelegen",
  "Undo the copy": "Kopie rückgängig machen",
  "Undo…": "Rückgängig…",
  "Link…": "Verknüpfen…",
  "Link and consolidate": "Verknüpfen und zusammenführen",
  "Clone to {destName}": "Auf {destName} klonen",
  "Prepare {title} on {destName}": "{title} auf {destName} vorbereiten",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "{destName} bekommt einen eigenen Checkout. Das Vorbereiten startet keine Arbeit und verschiebt diesen Thread nicht. Der Koordinator bleibt auf {sourceName}.",
  to: "nach",
  "Cloning on {destName}…": "Wird auf {destName} geklont…",
  "Checking that {destName} can read the repository…":
    "Prüfe, ob {destName} das Repository lesen kann…",
  "Clone with": "Klonen mit",
  "{radio}Clone over SSH": "{radio}Über SSH klonen",
  "Clone from": "Klonen von",
  "Folder on {destName}": "Ordner auf {destName}",
  "Use {suggestion}": "{suggestion} verwenden",
  "{checkbox}Copy ignored files": "{checkbox}Ignorierte Dateien kopieren",
  "Looking for secret files on {sourceName}…": "Suche nach geheimen Dateien auf {sourceName}…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} Klonen funktioniert weiterhin; nur zusätzliche Dateien lassen sich nicht kopieren.",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "Hast du API-Guthaben? Füge einen API-Schlüssel hinzu, dann kann dieser Turn damit weiterlaufen, pro Token über dieses Konto abgerechnet.",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "Mit API-Guthaben fortfahren: dasselbe Modell, pro Token zu API-Preisen über dieses API-Konto abgerechnet, nicht über dein Abo. Es wird nichts gekauft, und der Thread bleibt dabei, bis du sein Modell zurückstellst.",
  "Continuing…": "Wird fortgesetzt…",
  "Continue on API credits": "Mit API-Guthaben fortfahren",
  "Add an API key": "API-Schlüssel hinzufügen",
  "Add another API key": "Weiteren API-Schlüssel hinzufügen",
  "Search artifacts": "Artefakte durchsuchen",
  "No artifacts match “{query}”.": "Keine Artefakte passen zu „{query}“.",
  "View source": "Quelltext anzeigen",
  "Edit citation comment": "Zitatkommentar bearbeiten",
  "Add comment to citation": "Kommentar zum Zitat hinzufügen",
  "Comment on selected text": "Markierten Text kommentieren",
  "Add an optional comment...": "Optionalen Kommentar hinzufügen...",
  "Comments can contain up to {value} characters.":
    "Kommentare dürfen bis zu {value} Zeichen enthalten.",
  "Shorten comment": "Kommentar kürzen",
  "Selection is too long to cite": "Auswahl ist zu lang zum Zitieren",
  "Cite selection in composer": "Auswahl im Eingabefeld zitieren",
  "Shorten selection": "Auswahl kürzen",
  Cite: "Zitieren",
  "Background work": "Hintergrundarbeit",
  "{length} changed file": "{length} geänderte Datei",
  "{length} changed files": "{length} geänderte Dateien",
  "{failedCount} failed": "{failedCount} fehlgeschlagen",
  "+{length} not from edit tools": "+{length} nicht über Bearbeitungstools",
  "Collapse all folders": "Alle Ordner einklappen",
  "Expand all folders": "Alle Ordner ausklappen",
  "Open diff": "Diff öffnen",
  "Open the full diff": "Vollständigen Diff öffnen",
  Plan: "Plan",
  Build: "Bauen",
  "Open provider settings": "Anbietereinstellungen öffnen",
  "No provider available": "Kein Anbieter verfügbar",
  "Write custom answer": "Eigene Antwort schreiben",
  "Dismiss this error": "Diesen Fehler ausblenden",
  "Expand composer": "Eingabefeld vergrößern",
  "Choose an option above": "Wähle oben eine Option",
  "Type your own answer, or leave this blank to use the selected option":
    "Gib deine eigene Antwort ein oder lass das Feld leer, um die gewählte Option zu verwenden",
  "Message the project coordinator…": "Nachricht an den Projektkoordinator…",
  "Enable a provider in Settings": "Aktiviere einen Anbieter in den Einstellungen",
  "Ask anything...": "Frag einfach...",
  "Send with credits": "Mit Guthaben senden",
  "Send to this thread on {machine}": "An diesen Thread auf {machine} senden",
  "Start a thread on {machine}": "Thread auf {machine} starten",
  "Start one thread per model on {machine}": "Einen Thread pro Modell auf {machine} starten",
  "Finding pull request...": "Pull Request wird gesucht...",
  "Searching workspace files...": "Workspace-Dateien werden durchsucht...",
  "Draft attachment may not persist": "Anhang des Entwurfs bleibt evtl. nicht erhalten",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "Der Anhang des Entwurfs konnte nicht lokal gespeichert werden und kann beim Wechseln verloren gehen.",
  "Attach again": "Erneut anhängen",
  "Remove to send": "Zum Senden entfernen",
  "Resolve this approval request to continue": "Bearbeite diese Freigabeanfrage, um fortzufahren",
  "Reply in chat, or pick an option above": "Antworte im Chat oder wähle oben eine Option",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "Gib Feedback, um den Plan zu verfeinern, oder lass das Feld leer, um ihn umzusetzen",
  "Choose a project above to start a thread": "Wähle oben ein Projekt, um einen Thread zu starten",
  "Enable a provider in Settings to send a message":
    "Aktiviere einen Anbieter in den Einstellungen, um eine Nachricht zu senden",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "Frag einfach, @markiere Dateien/Ordner, $nutze Skills oder / für Befehle",
  "Attach files": "Dateien anhängen",
  "{openAI}Using ChatGPT plan": "{openAI}ChatGPT-Abo wird genutzt",
  "New thread in {activeProjectName}": "Neuer Thread in {activeProjectName}",
  "Thread title": "Thread-Titel",
  "Chrome is not connected on {machine}": "Chrome ist auf {machine} nicht verbunden",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "Kopiere den Kopplungscode aus Einstellungen › Chrome und füge ihn im Popup von SpecWithCode Browser im Chrome-Profil ein, das die Agents nutzen sollen. Bitte den Agent dann, es erneut zu versuchen.",
  "Connect Chrome on {machine}": "Chrome auf {machine} verbinden",
  "More composer controls": "Weitere Eingabe-Steuerelemente",
  Mode: "Modus",
  Chat: "Chat",
  Access: "Zugriff",
  "Show fewer notices": "Weniger Hinweise anzeigen",
  Notices: "Hinweise",
  "Show notice details": "Hinweisdetails anzeigen",
  "Notice details": "Hinweisdetails",
  "Dismiss notice": "Hinweis ausblenden",
  "Searching workspace skills...": "Workspace-Skills werden durchsucht...",
  "No skills found. Try / to browse provider commands.":
    "Keine Skills gefunden. Mit / siehst du die Befehle des Anbieters.",
  "No matching files or folders.": "Keine passenden Dateien oder Ordner.",
  "No matching command.": "Kein passender Befehl.",
  " Skill": " Skill",
  "Approves this and future requests in this chat":
    "Erlaubt diese und künftige Anfragen in diesem Chat",
  "Switch chat to Full access": "Chat auf vollen Zugriff umstellen",
  "Preview unavailable": "Vorschau nicht verfügbar",
  "1 of {pendingCount}": "1 von {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "Der Anbieterprozess ist beendet – unterbrich den Lauf oder starte ihn neu, um zu antworten.",
  "File path": "Dateipfad",
  "Supplied patch": "Übergebener Patch",
  "Previous file path": "Vorheriger Dateipfad",
  "Show the question and its options": "Frage und Optionen anzeigen",
  "Question:": "Frage:",
  "Can't steer now": "Lenken gerade nicht möglich",
  "Show the full description": "Vollständige Beschreibung anzeigen",
  "Hide the full description": "Vollständige Beschreibung ausblenden",
  "Hide the question and its options": "Frage und Optionen ausblenden",
  "+{waitingCount} more": "+{waitingCount} weitere",
  "Dismiss question without answering": "Frage ohne Antwort schließen",
  "Select one or more options.": "Wähle eine oder mehrere Optionen.",
  Recommended: "Empfohlen",
  "Or just {button}.": "Oder einfach {button}.",
  "reply in chat": "im Chat antworten",
  "or reply in chat": "oder im Chat antworten",
  "Plan ready": "Plan bereit",
  "Stop generation": "Generierung stoppen",
  Interrupt: "Unterbrechen",
  "Previous question": "Vorherige Frage",
  Previous: "Zurück",
  Refine: "Verfeinern",
  Implement: "Umsetzen",
  "Implementation actions": "Umsetzungsaktionen",
  "Implement in a new thread": "In einem neuen Thread umsetzen",
  "Waiting for {waitingFor}": "Warte auf {waitingFor}",
  "No skills match.": "Keine passenden Skills.",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "Im Agent integriert, etwa Codex-Skills in ~/.codex/skills/.system.",
  "Open Skills settings": "Skill-Einstellungen öffnen",
  Stash: "Ablegen",
  "Close stash": "Abgelegtes schließen",
  "Stashed prompts": "Abgelegte Prompts",
  "Nothing stashed yet.{value}": "Noch nichts abgelegt.{value}",
  "saving {pendingImageCount} image…": "{pendingImageCount} Bild wird gespeichert…",
  "saving {pendingImageCount} images…": "{pendingImageCount} Bilder werden gespeichert…",
  "{value} image dropped": "{value} Bild verworfen",
  "{value} images dropped": "{value} Bilder verworfen",
  "Delete stashed prompt": "Abgelegten Prompt löschen",
  Tasks: "Aufgaben",
  now: "jetzt",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "Verdichte die Unterhaltung oder starte einen neuen Thread mit einem kürzeren Prompt, um fortzufahren.",
  "Start a new thread with a shorter prompt to continue.":
    "Starte einen neuen Thread mit einem kürzeren Prompt, um fortzufahren.",
  "Compact context": "Kontext verdichten",
  "New thread": "Neuer Thread",
  "Context Window": "Kontextfenster",
  "Context window usage": "Nutzung des Kontextfensters",
  "Total processed": "Insgesamt verarbeitet",
  Cost: "Kosten",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}Dein enthaltenes Kontingent ist davon getrennt. Fortfahren nutzt für diese Anfrage vorhandenes bezahltes Guthaben; es wird kein Guthaben gekauft und keine automatische Aufladung aktiviert.",
  "{balance} credits reported available. ": "{balance} Guthaben als verfügbar gemeldet. ",
  "Credit balance unavailable. ": "Guthabenstand nicht verfügbar. ",
  "Continue using credits": "Weiter mit Guthaben",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "Aktualisiere die Anbieter, um Konto, Modell und Guthaben zu prüfen, bevor du fortfährst.",
  Decision: "Entscheidung",
  "Decision{value}": "Entscheidung{value}",
  " · {count} answered": " · {count} beantwortet",
  "Answered by an agent": "Von einem Agent beantwortet",
  "Answered in chat": "Im Chat beantwortet",
  "Sent to the agent": "An den Agent gesendet",
  replied: "hat geantwortet",
  chose: "hat gewählt",
  "Choose a project": "Projekt wählen",
  "or start without a project": "oder ohne Projekt starten",
  "What should we work on?": "Woran arbeiten wir?",
  "What should we build in {projectSelector}?": "Was bauen wir in {projectSelector}?",
  "{projectSelector} to start": "{projectSelector}, um zu starten",
  "Add a project to start": "Füge ein Projekt hinzu, um zu starten",
  "Selected machine": "Ausgewählter Rechner",
  Fix: "Beheben",
  "Run this draft on": "Diesen Entwurf ausführen auf",
  "Auto balance matching projects": "Passende Projekte automatisch verteilen",
  "Add to another machine…": "Auf anderem Rechner hinzufügen…",
  Link: "Verknüpfen",
  "Leave this machine…": "Diesen Rechner verlassen…",
  "Another project or no project": "Anderes Projekt oder kein Projekt",
  "Rename a machine": "Rechner umbenennen",
  "Add {title} to": "{title} hinzufügen zu",
  "Choose a project on": "Projekt wählen auf",
  "Project on {name}": "Projekt auf {name}",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "Auf {name} ist kein aktiver Checkout von {title} gespeichert. Wähle ein anderes Projekt oder Kein Projekt. Dein Entwurf bleibt hier, bis du gewählt hast.",
  "No project is available on this machine.": "Auf diesem Rechner ist kein Projekt verfügbar.",
  "Run on": "Ausführen auf",
  "Can't reach": "Nicht erreichbar",
  "Not saved": "Nicht gespeichert",
  Auto: "Auto",
  "Preparing machine…": "Rechner wird vorbereitet…",
  "Connect machines…": "Rechner verbinden…",
  "Copy full path": "Vollständigen Pfad kopieren",
  "{value} of {imageCount}": "{value} von {imageCount}",
  "Previous media": "Vorheriges Medium",
  "Next media": "Nächstes Medium",
  "Copy image": "Bild kopieren",
  "Open in file viewer": "Im Dateibetrachter öffnen",
  "This image could not be loaded.": "Dieses Bild konnte nicht geladen werden.",
  "Image unavailable. The file may have been moved or deleted.":
    "Bild nicht verfügbar. Die Datei wurde vielleicht verschoben oder gelöscht.",
  "Expanded {mediaLabel} preview": "Vergrößerte Vorschau: {mediaLabel}",
  "Switch model": "Modell wechseln",
  Now: "Jetzt",
  "Meant for": "Gedacht für",
  Return: "Rückkehr",
  "By hand": "Manuell",
  Order: "Reihenfolge",
  "Fallback order": "Ausweichreihenfolge",
  "Harness: {name} {span}": "Harness: {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "Der Harness führt Tools aus und hält die native Sitzung. Das Modell unten liefert die Antworten; sein Anbieter kann sich vom Harness unterscheiden.",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "Abgerechnet wird über das konfigurierte Konto oder den Modell-Endpunkt. Ein Modellname oder Katalogeintrag belegt keinen Abo-Zugang und keinen kostenlosen Turn.",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "Modelle und Fähigkeiten stammen aus dieser Laufzeit. Lokale, Abo- und API-Modelle unterstützen Tools, Bilder und Abrechnung unter Umständen unterschiedlich.",
  "Made a visual": "Hat eine Visualisierung erstellt",
  "Loading visual…": "Visualisierung wird geladen…",
  Report: "Bericht",
  "Earlier version. The newest is further down.":
    "Frühere Version. Die neueste steht weiter unten.",
  "Motion presentation": "Bewegte Präsentation",
  Play: "Abspielen",
  "Plays full size with sound. Press Escape to close.":
    "Läuft in voller Größe mit Ton. Mit Escape schließen.",
  "Open report": "Bericht öffnen",
  "Open in reader": "Im Reader öffnen",
  "Loading report…": "Bericht wird geladen…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "Eine Vorschau. Öffnen Sie den Bericht, um seine Links, Tabs und Belegdateien anzuklicken.",
  "Stop command": "Befehl stoppen",
  "Run command": "Befehl ausführen",
  "Stop the command": "Den Befehl stoppen",
  "Confirm command": "Befehl bestätigen",
  "Command output": "Befehlsausgabe",
  Stop: "Stoppen",
  Clear: "Leeren",
  "Jump to latest, new messages below": "Zum Neuesten, neue Nachrichten unten",
  "Jump to latest": "Zum Neuesten",
  "Jump to latest{value}": "Zum Neuesten{value}",
  New: "Neu",
  "No other machine can take this thread now.":
    "Gerade kann kein anderer Rechner diesen Thread übernehmen.",
  "Link increment": "Inkrement verknüpfen",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "Wähle das SpecWeave-Inkrement, dem die Plankarte dieses Threads folgt. SpecWithCode liest dessen Spec und Ledger und schreibt nie hinein.",
  "Search increments by number or title": "Inkremente nach Nummer oder Titel suchen",
  Increments: "Inkremente",
  "Showing {length} of {total}.{value}": "{length} von {total} angezeigt.{value}",
  "Search to narrow the list.": "Suche, um die Liste einzugrenzen.",
  "No increment matches.": "Kein passendes Inkrement.",
  "No increments in this thread's checkout (.specweave/increments).":
    "Keine Inkremente im Checkout dieses Threads (.specweave/increments).",
  "Could not list the increments.": "Die Inkremente konnten nicht aufgelistet werden.",
  "Open with the default app": "Mit der Standard-App öffnen",
  "{name} could not be read here: {error}": "{name} konnte hier nicht gelesen werden: {error}",
  "Loading {name}…": "{name} wird geladen…",
  "1 file": "1 Datei",
  "Unable to render diagram: {message}": "Diagramm kann nicht dargestellt werden: {message}",
  "Expand diagram": "Diagramm vergrößern",
  "Copy message": "Nachricht kopieren",
  "Send a message to start the conversation.":
    "Sende eine Nachricht, um die Unterhaltung zu beginnen.",
  "Load earlier turns": "Frühere Turns laden",
  "Loading earlier turns…": "Frühere Turns werden geladen…",
  "User message": "Nachricht des Nutzers",
  "Download {name}": "{name} herunterladen",
  "Message from coordinator": "Nachricht vom Koordinator",
  "Message from another thread": "Nachricht aus einem anderen Thread",
  "Message from another agent": "Nachricht von einem anderen Agent",
  Coordinator: "Koordinator",
  You: "Du",
  "Queued behind the active turn": "Hinter dem aktiven Turn in der Warteschlange",
  "Originally queued, then promoted to steer the active turn":
    "Zuerst in der Warteschlange, dann zum Lenken des aktiven Turns hochgestuft",
  "Steered the active turn": "Hat den aktiven Turn gelenkt",
  "Edit from here": "Ab hier bearbeiten",
  "Load earlier steps": "Frühere Schritte laden",
  "Loading earlier steps…": "Frühere Schritte werden geladen…",
  "Collapse · {label}": "Einklappen · {label}",
  "Partial output retained": "Teilausgabe behalten",
  "Fork from this response": "Von dieser Antwort abzweigen",
  Inherited: "Geerbt",
  Synthetic: "Synthetisch",
  "From {sourceThreadId}": "Von {sourceThreadId}",
  Activity: "Aktivität",
  "Tool calls": "Tool-Aufrufe",
  "Working for {workingTimer}": "Arbeitet seit {workingTimer}",
  " offline, status may be stale": " offline, Status ist evtl. veraltet",
  "Waiting on": "Wartet auf",
  "No activity {value}": "Keine Aktivität {value}",
  "Quiet run actions": "Aktionen des stillen Laufs",
  "Compacting…": "Wird verdichtet…",
  "No new events": "Keine neuen Ereignisse",
  Thinking: "Denkt nach",
  "Tool call failed": "Tool-Aufruf fehlgeschlagen",
  "Thinking {liveDuration}": "Denkt nach {liveDuration}",
  note: "Notiz",
  notes: "Notizen",
  "Annotated preview crop": "Annotierter Vorschauausschnitt",
  "Screenshot unavailable": "Screenshot nicht verfügbar",
  "Preview annotation": "Vorschau-Annotation",
  "{value} more selected elements": "{value} weitere ausgewählte Elemente",
  "This context is no longer available.": "Dieser Kontext ist nicht mehr verfügbar.",
  "· earlier turn": "· früherer Turn",
  "+{moreCount} more": "+{moreCount} weitere",
  "Open chat": "Chat öffnen",
  "Open subagent thread": "Subagent-Thread öffnen",
  "Open subagent": "Subagent öffnen",
  "Copy paths": "Pfade kopieren",
  "Copy script": "Skript kopieren",
  "Checking where the file is…": "Prüfe, wo die Datei liegt…",
  "Files with similar names in {folder}:": "Dateien mit ähnlichen Namen in {folder}:",
  "New model": "Neues Modell",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "Bereit auf {value}. Konten und Anmeldungen gelten pro Rechner.",
  "Retry install": "Installation erneut versuchen",
  "Provider setup": "Anbieter einrichten",
  "Only the owner of {machine} can install providers there.":
    "Nur der Besitzer von {machine} kann dort Anbieter installieren.",
  "Ready now instead. Picking one switches this chat to that provider.":
    "Stattdessen sofort bereit. Eine Auswahl stellt diesen Chat auf diesen Anbieter um.",
  "No other provider is ready here.": "Hier ist kein anderer Anbieter bereit.",
  "Search models or providers": "Modelle oder Anbieter suchen",
  "Legacy models": "Ältere Modelle",
  "{count} models": "{count} Modelle",
  Effort: "Aufwand",
  Fast: "Schnell",
  "Open provider setup": "Anbieter-Einrichtung öffnen",
  "No models found": "Keine Modelle gefunden",
  "Turned on {value}": "{value} eingeschaltet",
  "On your other machines": "Auf deinen anderen Rechnern",
  "· ready on {value}": "· bereit auf {value}",
  "Turn on here": "Hier einschalten",
  "Add or manage providers": "Anbieter hinzufügen oder verwalten",
  "1 provider": "1 Anbieter",
  "Hide older": "Ältere ausblenden",
  "Connection: {connection}": "Verbindung: {connection}",
  "Reset, not read since": "Zurückgesetzt, nicht gelesen seit",
  "Shared by every model": "Von allen Modellen geteilt",
  "Limits for one model family": "Limits für eine Modellfamilie",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} Deine Wahl, {pickLabel}, gilt ab deiner nächsten Nachricht.",
  "This turn stays on {runningLabel}.": "Dieser Turn bleibt bei {runningLabel}.",
  "Picks apply from your next message.": "Die Auswahl gilt ab deiner nächsten Nachricht.",
  "New messages": "Neue Nachrichten",
  "No SSH route to {environmentLabel}": "Keine SSH-Route zu {environmentLabel}",
  "No installed editors found": "Keine installierten Editoren gefunden",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "Öffnet über SSH. Braucht deinen Schlüssel auf {environmentLabel}",
  "Open in {label}": "In {label} öffnen",
  "Open in…": "Öffnen in…",
  "Open in editor": "Im Editor öffnen",
  "Open file in preferred editor": "Datei im bevorzugten Editor öffnen",
  "Choose editor": "Editor wählen",
  "Toggle thread details panel": "Thread-Detailbereich ein- oder ausblenden",
  "Toggle thread details{value}": "Thread-Details ein- oder ausblenden{value}",
  "Toggle terminal drawer": "Terminalleiste ein- oder ausblenden",
  "Terminal drawer is unavailable": "Terminalleiste nicht verfügbar",
  "Toggle right panel": "Rechten Bereich ein- oder ausblenden",
  "Plan actions": "Plan-Aktionen",
  "Copied!": "Kopiert!",
  "Copy to clipboard": "In die Zwischenablage kopieren",
  "Download as markdown": "Als Markdown herunterladen",
  "Save to workspace": "Im Workspace speichern",
  "Collapse plan": "Plan einklappen",
  "Expand plan": "Plan ausklappen",
  "Save plan to workspace": "Plan im Workspace speichern",
  "Enter a path relative to {code}.": "Gib einen Pfad relativ zu {code} ein.",
  "the workspace": "dem Workspace",
  "Workspace path": "Workspace-Pfad",
  "Runs on its own": "Läuft eigenständig",
  "Open parent thread": "Übergeordneten Thread öffnen",
  "Queued by you": "Von dir eingereiht",
  "Queued by": "Eingereiht von",
  "Dismiss queue error": "Warteschlangenfehler ausblenden",
  Discard: "Verwerfen",
  "Collapse queued messages": "Wartende Nachrichten einklappen",
  "Expand queued messages": "Wartende Nachrichten ausklappen",
  "Reorder queued message (drag, or press the arrow keys)":
    "Wartende Nachricht neu anordnen (ziehen oder Pfeiltasten drücken)",
  "Editing queued message:": "Wartende Nachricht wird bearbeitet:",
  "Saving queued message": "Wartende Nachricht wird gespeichert",
  "Delivered by the server": "Vom Server zugestellt",
  "on {pickedModel}": "mit {pickedModel}",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "Eine automatische Zustellung kann nicht bearbeitet, gelenkt, entfernt oder verschoben werden.",
  "Delivers after this turn": "Wird nach diesem Turn zugestellt",
  "Steering…": "Wird gelenkt…",
  "Remove queued message": "Wartende Nachricht entfernen",
  "Remove from queue": "Aus der Warteschlange entfernen",
  "Cancel editing queued message": "Bearbeiten der wartenden Nachricht abbrechen",
  "Edit queued message": "Wartende Nachricht bearbeiten",
  "Steer now": "Jetzt lenken",
  "Run now": "Jetzt ausführen",
  "Report · {value} words": "Bericht · {value} Wörter",
  "Save to increment": "Im Inkrement speichern",
  "Save to reports": "In Berichten speichern",
  Increment: "Inkrement",
  Outline: "Gliederung",
  "Find in report": "Im Bericht suchen",
  "Previous match": "Vorheriger Treffer",
  "Next match": "Nächster Treffer",
  "Close find": "Suche schließen",
  "Copy report": "Bericht kopieren",
  "More actions": "Weitere Aktionen",
  "Show in chat": "Im Chat anzeigen",
  "Copy saved path": "Gespeicherten Pfad kopieren",
  "Save securely": "Sicher speichern",
  Decline: "Ablehnen",
  "View accessibility data": "Barrierefreiheitsdaten anzeigen",
  "No accessibility data": "Keine Barrierefreiheitsdaten",
  "Accessibility data": "Barrierefreiheitsdaten",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "Strukturierte Barrierefreiheitselemente sind enthalten, haben aber keine lesbaren Namen oder Werte.",
  "The app or capture backend did not provide verified accessibility data.":
    "Die App oder das Aufnahme-Backend hat keine geprüften Barrierefreiheitsdaten geliefert.",
  "Captured window": "Aufgenommenes Fenster",
  Yes: "Ja",
  empty: "leer",
  none: "keine",
  "{value} more rows in the raw view": "{value} weitere Zeilen in der Rohansicht",
  "{value} more entries in the raw view": "{value} weitere Einträge in der Rohansicht",
  "Captured terminal output": "Aufgenommene Terminalausgabe",
  "{value}. {name} can be opened once it is back.":
    "{value}. {name} lässt sich öffnen, sobald er wieder da ist.",
  "The machine is offline": "Der Rechner ist offline",
  "{value} of {count}": "{value} von {count}",
  "Previous artifact": "Vorheriges Artefakt",
  "Next artifact": "Nächstes Artefakt",
  "Open in panel": "Im Bereich öffnen",
  "Open this file from a thread to preview it.":
    "Öffne diese Datei aus einem Thread, um sie in der Vorschau zu sehen.",
  "Open in browser": "Im Browser öffnen",
  "{name} could not be loaded from the host.": "{name} konnte nicht vom Host geladen werden.",
  Attachments: "Anhänge",
  "Artifacts in this thread": "Artefakte in diesem Thread",
  "Artifacts {span}": "Artefakte {span}",
  "Manage routines": "Routinen verwalten",
  "Could not load routines: {error}": "Routinen konnten nicht geladen werden: {error}",
  " · paused": " · pausiert",
  Blocked: "Blockiert",
  "Blocked:": "Blockiert:",
  "Thread details": "Thread-Details",
  "Chat folder": "Chat-Ordner",
  "Version Control": "Versionsverwaltung",
  "Merge conflicts with {baseBranch}": "Merge-Konflikte mit {baseBranch}",
  file: "Datei",
  files: "Dateien",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "Beobachtung: Der Agent wird geweckt, wenn Checks fertig sind, jemand kommentiert oder der Branch in Konflikt gerät. Klicken zum Beenden.",
  "Merge pull request?": "Pull Request mergen?",
  "This merges #{number} using {selectedMergeMethod}.":
    "Damit wird #{number} per {selectedMergeMethod} gemergt.",
  Merge: "Mergen",
  "ChatGPT usage limit reached": "ChatGPT-Nutzungslimit erreicht",
  "Review your usage settings in ChatGPT to continue.":
    "Prüfe deine Nutzungseinstellungen in ChatGPT, um fortzufahren.",
  "Dismiss error": "Fehler ausblenden",
  "Turn timing": "Turn-Dauer",
  "Current turn elapsed": "Dauer des aktuellen Turns",
  "Last turn elapsed": "Dauer des letzten Turns",
  "Not started": "Nicht gestartet",
  "Recorded turn elapsed": "Aufgezeichnete Turn-Dauer",
  "Turns with timing": "Turns mit Zeitmessung",
  "{timedCount} of {recordedCount} recorded": "{timedCount} von {recordedCount} aufgezeichnet",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "Die Zeit von Anfang bis Ende umfasst Wartezeiten auf Tools, Anbieter und Antworten. Sie ist keine gemessene aktive Arbeit. Pausen zwischen Turns und Beobachtung im Hintergrund außerhalb eines Turns werden nicht gezählt; überlappende Abschnitte zählen einmal.",
  "Only the available history is included. This is not a lifetime total.":
    "Nur der verfügbare Verlauf ist enthalten. Das ist keine Gesamtsumme.",
  "Subagent of": "Subagent von",
  "Show fewer pull requests": "Weniger Pull Requests anzeigen",
  Fewer: "Weniger",
  unverified: "ungeprüft",
  "this thread": "dieser Thread",
  "Agent checklist progress": "Fortschritt der Agent-Checkliste",
  "Plan progress": "Plan-Fortschritt",
  "Now:": "Jetzt:",
  "No increment": "Kein Inkrement",
  "Next: {next}": "Als Nächstes: {next}",
  "{verified} of {total} acceptance criteria verified":
    "{verified} von {total} Akzeptanzkriterien geprüft",
  "· verify {span}": "· {span} prüfen",
  passed: "bestanden",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "Die eigene Checkliste des Agents von seinem Anbieter. Sie ist kein SpecWeave-Inkrement.",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "Dieser Thread hat Code ohne SpecWeave-Inkrement geändert. Inkremente werden empfohlen, sind aber nicht Pflicht: Verknüpfe das, an dem er arbeitet, oder markiere, dass er keins braucht.",
  Steps: "Schritte",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "Noch kein SpecWeave-Inkrement und keine Checkliste vom Agent. Verknüpfe das Inkrement, an dem dieser Thread arbeitet, oder die Schritte erscheinen, sobald der Agent seine Checkliste schreibt.",
  "The increment's tasks or ledger could not be read.":
    "Aufgaben oder Ledger des Inkrements konnten nicht gelesen werden.",
  "No steps yet.": "Noch keine Schritte.",
  "Acceptance criteria{span}": "Akzeptanzkriterien{span}",
  "Open spec": "Spec öffnen",
  "Open spec in editor": "Spec im Editor öffnen",
  editor: "Editor",
  "Open increment": "Inkrement öffnen",
  "Change increment": "Inkrement wechseln",
  Unlink: "Verknüpfung lösen",
  "No increment needed": "Kein Inkrement nötig",
  "{length} accepted skip{value2}": "{length} akzeptierte Auslassung{value2}",
  "{length} accepted skips{value2}": "{length} akzeptierte Auslassungen{value2}",
  "; other requirements remain open": "; weitere Anforderungen sind noch offen",
  "Accepted by {acceptedBy} · {time}": "Akzeptiert von {acceptedBy} · {time}",
  "Authorization: {authorization}": "Berechtigung: {authorization}",
  "Recorded by {by} · {at}": "Erfasst von {by} · {at}",
  "Acceptance criteria": "Akzeptanzkriterien",
  "No story": "Keine Story",
  "Related threads": "Verwandte Threads",
  "Show {value} more": "{value} weitere anzeigen",
  Lineage: "Herkunft",
  "More thread actions": "Weitere Thread-Aktionen",
  "Disconnect agent session": "Agent-Sitzung trennen",
  "Merge back to source conversation": "Zurück in die Ausgangsunterhaltung mergen",
  "Complete a run in this fork before merging it back":
    "Schließe einen Lauf in dieser Abzweigung ab, bevor du sie zurückmergst",
  "Merge this conversation back into its source":
    "Diese Unterhaltung zurück in ihre Ausgangsunterhaltung mergen",
  "Stop {childNoun}": "{childNoun} stoppen",
  "Agent replies in this project": "Agent-Antworten in diesem Projekt",
  "This connection cannot change project settings.":
    "Diese Verbindung kann die Projekteinstellungen nicht ändern.",
  "Conversation shows": "Unterhaltung zeigt",
  "Applies to": "Gilt für",
  "This thread": "Dieser Thread",
  "Every thread": "Jeder Thread",
  "Other threads show {value}.": "Andere Threads zeigen {value}.",
  "Next level": "Nächste Stufe",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    'Dein Prompt enthält "ultrathink" im Text. Entferne es, um diese Option zu ändern.',
  "Not set: follows the Claude workflow mode": "Nicht gesetzt: folgt dem Claude-Arbeitsmodus",
  "Ultrafast mode on": "Ultrafast-Modus an",
  "Fast mode on": "Schnellmodus an",
  "Turning into project...": "Wird zum Projekt...",
  "Now a project": "Jetzt ein Projekt",
  "Turn into project": "In Projekt umwandeln",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "Dieser Chat wurde fortgesetzt. Das enthaltene Kontingent des ursprünglichen Anbieters ist möglicherweise noch erschöpft.",
  "Usage limit resolved — chat continued.": "Nutzungslimit gelöst – Chat wurde fortgesetzt.",
  "Execution environment: {environmentId}": "Ausführungsumgebung: {environmentId}",
  "Open routing thread": "Routing-Thread öffnen",
  "Open sending thread": "Sendenden Thread öffnen",
  "via another thread": "über einen anderen Thread",
  "from coordinator": "vom Koordinator",
  "from another agent": "von einem anderen Agent",
  "Sent by routine": "Von einer Routine gesendet",
  "Message received from coordinator · View coordinator":
    "Nachricht vom Koordinator erhalten · Koordinator anzeigen",
  "Sent by another agent": "Von einem anderen Agent gesendet",
  "Copy details": "Details kopieren",
  "Tool output image": "Bild aus Tool-Ausgabe",
  Output: "Ausgabe",
  "Loading output…": "Ausgabe wird geladen…",
  "Couldn't load output: {error}": "Ausgabe konnte nicht geladen werden: {error}",
  "No output.": "Keine Ausgabe.",
  Input: "Eingabe",
  "exit {exitCode}": "Exit {exitCode}",
  "Copying…": "Wird kopiert…",
  "Couldn't copy": "Kopieren fehlgeschlagen",
  "Copy full": "Alles kopieren",
  patch: "Patch",
  "Too large to show here": "Zu groß für die Anzeige hier",
  Patch: "Patch",
  "Couldn't load: {error}": "Konnte nicht geladen werden: {error}",
  "The provider's old and new text could not be compared.":
    "Alter und neuer Text des Anbieters konnten nicht verglichen werden.",
  "No inline patch for this edit.": "Kein Inline-Patch für diese Bearbeitung.",
  "Show all {length} files": "Alle {length} Dateien anzeigen",
  "Loading patch…": "Patch wird geladen…",
  "Couldn't load the patch: {error}": "Patch konnte nicht geladen werden: {error}",
  "Search result": "Suchergebnis",
  "{value} · {length} files": "{value} · {length} Dateien",
  "Roll back": "Zurückrollen",
  "Open fork": "Abzweigung öffnen",
  "Transfer {value} · {status}": "Übertragung {value} · {status}",
  "Interrupt requested": "Unterbrechung angefordert",
  "Run interrupted": "Lauf unterbrochen",
  "Switched model": "Modell gewechselt",
  "{model} limit": "Limit für {model}",
  "{model} limit until {date}": "Limit für {model} bis {date}",
  "Forked from conversation": "Von Unterhaltung abgezweigt",
  "Conversation fork": "Abzweigung der Unterhaltung",
  "Open source conversation": "Ausgangsunterhaltung öffnen",
  "Created thread": "Thread erstellt",
  "Created thread{value}": "Thread erstellt{value}",
  "Open with default app": "Mit Standard-App öffnen",
  "Copy name": "Namen kopieren",
  "Image controls": "Bildsteuerung",
  "Zoom out": "Verkleinern",
  "Zoom in": "Vergrößern",
  "Fit to view": "An Ansicht anpassen",
  Reveal: "Anzeigen",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "{name} wurde nicht gefunden. Der Link nennt den Namen, aber nicht den Ort, und an keinem dieser Orte liegt die Datei:",
  "Ask the worker for its full path, or look in its worktree.":
    "Frag den Worker nach dem vollständigen Pfad oder sieh in seinem Worktree nach.",
  "This is a folder. Open it in the panel to browse it.":
    "Das ist ein Ordner. Öffne ihn im Bereich, um ihn zu durchsuchen.",
  "This is a folder, so there is nothing to read here.":
    "Das ist ein Ordner, hier gibt es also nichts zu lesen.",
  "Use the project folder": "Projektordner verwenden",
  "Use worktree": "Worktree verwenden",
  "Current checkout": "Aktueller Checkout",
  Branch: "Branch",
  Base: "Basis",
  Path: "Pfad",
  "Worktree setup": "Worktree-Einrichtung",
  Details: "Details",
  "Open terminal": "Terminal öffnen",
  "Work locally": "Lokal arbeiten",
  "{value}% zoom": "{value} % Zoom",
  "Load earlier": "Früheres laden",
  Raw: "Roh",
  Wrap: "Umbrechen",
  Collapse: "Einklappen",
  Expand: "Ausklappen",
  "Couldn't copy. Select the text and copy it manually.":
    "Kopieren fehlgeschlagen. Markiere den Text und kopiere ihn von Hand.",
  "No projects yet. Create one or open a folder.":
    "Noch keine Projekte. Erstelle eins oder öffne einen Ordner.",
  "Run this command on {where}?": "Diesen Befehl auf {where} ausführen?",
  "Run this command?": "Diesen Befehl ausführen?",
  On: "An",
  "Saving...": "Wird gespeichert...",
  "Sending...": "Wird gesendet...",
  "Restoring...": "Wird wiederhergestellt...",
  "Continuing...": "Wird fortgesetzt...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " Drücke {shortcut}, während ein Prompt im Eingabefeld steht, um ihn abzulegen.",
  "{host} in {cwd}": "{host} in {cwd}",
  "Toggle main sidebar": "Hauptseitenleiste umschalten",
  "Toggle main sidebar ({shortcut})": "Hauptseitenleiste umschalten ({shortcut})",
  "Projects and chats": "Projekte und Chats",
  "Agents on this machine cannot see or control its desktop.":
    "Agenten auf diesem Rechner können seinen Desktop nicht sehen oder steuern.",
  "Project configuration includes user declarations and project overrides.":
    "Die Projektkonfiguration umfasst Benutzerdeklarationen und Projektüberschreibungen.",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "Benutzerkonfigurationen, Plugins und ordnergebundene Claude-Code-Einträge auf diesem Rechner.",
  "Only the registered project root is inspected. ":
    "Nur das registrierte Projektstammverzeichnis wird geprüft. ",
  "Select a project to inspect its project files and overrides. ":
    "Wähle ein Projekt, um seine Projektdateien und Überschreibungen zu prüfen. ",
  "{label}: version {version}. Show details": "{label}: Version {version}. Details anzeigen",
  "{label}: not installed. Show details": "{label}: nicht installiert. Details anzeigen",
  "{label}: version unknown. Show details": "{label}: Version unbekannt. Details anzeigen",
  "Version unknown": "Version unbekannt",
  "Versions unavailable": "Versionen nicht verfügbar",
  Versions: "Versionen",
  "Device tools": "Gerätewerkzeuge",
  Required: "Erforderlich",
  Installed: "Installiert",
  "Versions have not been checked.": "Versionen wurden noch nicht geprüft.",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "Verwaltet von {owner}. Werkzeuge werden auf diesem Host bei Bedarf automatisch aktualisiert.",
  "Tools update automatically on this host when needed.":
    "Werkzeuge werden auf diesem Host bei Bedarf automatisch aktualisiert.",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "Zusätzliche Regeln für dieses Projekt. Globale Anweisungen werden immer vor diesen Ergänzungen eingefügt.",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "Deine eigenen Regeln, gesendet mit jeder Anfrage von Koordinator und Workern, bei jedem Anbieter, in jedem Projekt in jeder ausgewählten Umgebung. Standardmäßig leer.",
  "Effective instructions for {label}": "Wirksame Anweisungen für {label}",
  "Ask Google for {service}": "Google nach {service} fragen",
  "Edit shortcut for {command}: {shortcut}": "Tastenkürzel für {command} bearbeiten: {shortcut}",
  "Edit when clause for {command}": "Bedingung für {command} bearbeiten",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "Gekoppelte Rechner, zu denen ein limitierter Thread wechseln kann, der beste zuerst. Der Thread setzt dort ab seinem letzten Checkpoint fort. Ein Rechner zählt nur, wenn sein Konto sich von dem erschöpften unterscheidet, seine Nutzung unter der Wechselschwelle liegt, er online ist, beim Anbieter angemeldet ist und seine Arbeitsfreigabe dieses Projekt abdeckt.",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "Welche Liste ein limitierter Thread zuerst versucht: andere Rechner oder die Ausweichreihenfolge dieses Rechners. Wenn nichts passt, wartet der Thread, und das Limit-Banner nennt für jeden Rechner den Grund.",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "Einen Rechner, dessen Anbieter keine Nutzung meldet, als frei zählen. Standardmäßig aus: Ein Rechner, der vielleicht dasselbe Konto nutzt oder nahe an seinem Limit ist, wird übersprungen.",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}. Wähle ein anderes Projekt zum Speichern oder schalte den Kanal aus. ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "Ein persönlicher Assistent eignet sich am besten für alltägliche Erledigungen; ein Code-Projekt eignet sich, um vom Handy aus Builds zu prüfen.",
  "A code project works for checking on builds from your phone.":
    "Ein Code-Projekt eignet sich, um vom Handy aus Builds zu prüfen.",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "Deine Modelle für normale, klar umrissene Aufgaben in diesem Projekt, das beste zuerst. Eine neue Aufgabe startet auf dem ersten verfügbaren. Ohne Ausweichreihenfolge geht ein erschöpfter Thread diese Liste weiter hinunter, jedes Modell bei jedem Anbieter, der es anbietet, danach die schwierigste Arbeit.",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "Deine Modelle für normale, klar umrissene Aufgaben, das beste zuerst. Eine neue Aufgabe startet auf dem ersten verfügbaren. Ohne Ausweichreihenfolge geht ein erschöpfter Thread diese Liste weiter hinunter, jedes Modell bei jedem Anbieter, der es anbietet, danach die schwierigste Arbeit. Projekte können das überschreiben.",
  "Add model to everyday work": "Modell zur alltäglichen Arbeit hinzufügen",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "Deine besten Modelle für Architektur, Design, tiefes Debugging und offene Arbeit in diesem Projekt, das beste zuerst. Schwierige Aufgaben und der Koordinator starten auf dem ersten verfügbaren. Ohne Ausweichreihenfolge geht ein erschöpfter Thread diese Liste weiter hinunter, danach die alltägliche Arbeit.",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "Deine besten Modelle für Architektur, Design, tiefes Debugging und offene Arbeit, das beste zuerst. Schwierige Aufgaben und der Koordinator starten auf dem ersten verfügbaren. Ohne Ausweichreihenfolge geht ein erschöpfter Thread diese Liste weiter hinunter, danach die alltägliche Arbeit. Projekte können das überschreiben.",
  "Add model to hardest work": "Modell zur schwierigsten Arbeit hinzufügen",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Regeln, die aus deinem Feedback in diesem Projekt gelernt oder vom Koordinator festgehalten wurden. Passende Bevorzugen-Regeln werden zuerst versucht; Meiden-Regeln werden übersprungen.",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Regeln, die aus deinem Feedback gelernt oder vom Koordinator festgehalten wurden. Passende Bevorzugen-Regeln werden zuerst versucht; Meiden-Regeln werden übersprungen.",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "Hinweise von verbundenen Rechnern auf diesem Gerät, solange ein SpecWithCode-Fenster offen oder minimiert ist. Keine mobile App nötig.",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "Hinweise von verbundenen Rechnern auf diesem Gerät, solange diese Browserseite offen ist. Wenn du sie schließt, endet die Zustellung.",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "Dieses Fenster kann keine Kopplungscodes erstellen. Beende SpecWithCode und öffne es erneut, damit es sich mit vollem Zugriff auf diesen Computer anmeldet.",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "Ausgewählte Umgebung: lokales Tracing an; externer Diagnoseexport konfiguriert.",
  "Selected environment: local tracing on; external diagnostic export off.":
    "Ausgewählte Umgebung: lokales Tracing an; externer Diagnoseexport aus.",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "Ausgewählte Umgebung: lokales Tracing aus; externer Diagnoseexport konfiguriert.",
  "Selected environment: local tracing off; external diagnostic export off.":
    "Ausgewählte Umgebung: lokales Tracing aus; externer Diagnoseexport aus.",
  "Thread and worker model": "Thread- und Worker-Modell",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "Neue Threads in diesem Projekt und jeder Worker, der hier ohne benanntes Modell startet. Modell-Lanes und Auto gelten nur, wenn dies nicht gesetzt ist; ein Worker, der wegen eines Nutzungslimits davon abweicht, wird in seinem Thread markiert.",
  "Default model for new threads. Projects can override it.":
    "Standardmodell für neue Threads. Projekte können es überschreiben.",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "Berechtigungen für alle bestehenden und künftigen Chats in diesem Projekt. Laufende Anbieter-Turns werden vor dem Neustart beendet. App-Freigaben bleiben getrennt.",
  "Default permissions for new threads. Projects can override them.":
    "Standardberechtigungen für neue Threads. Projekte können sie überschreiben.",
  "How new worktrees in this project populate git submodules.":
    "Wie neue Worktrees in diesem Projekt Git-Submodule befüllen.",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "Wie neue Worktrees Git-Submodule befüllen. Projekte und ihre specweave-studio.json können das überschreiben.",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "Holt beim Start von SpecWithCode die Upstream-Refs dieses Projekts. Verwende Pull, um den Checkout zu aktualisieren.",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "Holt beim Start von SpecWithCode die Upstream-Refs. Verwende Pull, um Checkouts zu aktualisieren. Projekte können das überschreiben.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "Wenn ein Thread in seinem eigenen Worktree fertig ist und nichts in der Warteschlange steht, zielt sein Branch auf den Standardbranch dieses Repositorys. Das Mergen wartet auf erforderliche Checks und Branch-Schutz; nichts wird force-gepusht.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "Wenn ein Thread in seinem eigenen Worktree fertig ist und nichts in der Warteschlange steht, zielt sein Branch auf den Standardbranch des Repositorys. Das Mergen wartet auf erforderliche Checks und Branch-Schutz; nichts wird force-gepusht. Neue Projekte starten mit PR öffnen und Auto-Merge.",
  "Pull requests in this project start with this method.":
    "Pull Requests in diesem Projekt starten mit dieser Methode.",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "Pull Requests starten mit dieser Methode. Zuletzt gewählt verwendet, was du auf diesem Gerät zuletzt gewählt hast.",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "Agenten in diesem Projekt erlauben, den gemeinsamen Browser zu nutzen. Gilt beim nächsten Start der Agentensitzung.",
  "Allow agents to use the shared browser. Projects can override it.":
    "Agenten erlauben, den gemeinsamen Browser zu nutzen. Projekte können das überschreiben.",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "Agenten auf diesem Rechner, in jedem Projekt und mit jedem Anbieter, seinen Desktop über die SpecWithCode-App sehen und steuern lassen, für die Systemeinstellungen und andere native Apps. Vorerst nur unter macOS verfügbar; Windows und Linux werden noch nicht unterstützt. macOS braucht Bildschirmaufnahme und Bedienungshilfen für SpecWithCode; erlaube sie unten. Gilt beim nächsten Start einer Agentensitzung.",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "Das SpecWithCode-Browserprofil, in dem die Agenten dieses Projekts Seiten öffnen, mit seinen gespeicherten Anmeldungen. Isolierte Tabs behalten keine Anmeldungen.",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "Das SpecWithCode-Browserprofil, in dem Agenten Seiten öffnen, mit seinen gespeicherten Anmeldungen. Projekte können ihr eigenes wählen.",
  "Change accent color for {name}": "Akzentfarbe für {name} ändern",
  "Add accent color for {name}": "Akzentfarbe für {name} hinzufügen",
  "{summary} · {count} project override": "{summary} · {count} Projektüberschreibung",
  "{summary} · {count} project overrides": "{summary} · {count} Projektüberschreibungen",
  "{summary}. Show where this value comes from": "{summary}. Zeigen, woher dieser Wert kommt",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "Wähle, wie viel Agentenarbeit Threads und Projektkoordinatoren zeigen; Agenten schreiben in jedem Fall dasselbe. {detail}.",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "Stelle Folgenachrichten in die Warteschlange, während der Agent läuft, oder lenke den aktuellen Lauf. Drücke {modifier} + Enter für einzeilige Prompts oder {modifier} + Shift + Enter für mehrzeilige Prompts, um für eine Nachricht das Gegenteil zu tun.",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "Stelle Folgenachrichten in die Warteschlange, während der Agent läuft, oder lenke den aktuellen Lauf. Drücke {shortcut} + Enter, um für eine Nachricht das Gegenteil zu tun.",
  'Leave empty to use "~/" when the Add Project browser opens.':
    "Leer lassen, um „~/“ zu verwenden, wenn sich der Dateibrowser für Projekt hinzufügen öffnet.",
  "Inspect processes, resource use, and logs on this environment.":
    "Prozesse, Ressourcennutzung und Logs in dieser Umgebung prüfen.",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "Prozesse, Ressourcennutzung und Logs jeweils in einer Umgebung prüfen.",
  "Support for {label} is coming soon.": "Unterstützung für {label} kommt bald.",
  "Not available on this server: {hint}": "Auf diesem Server nicht verfügbar: {hint}",
  as: "als",
  "Available. {hint}": "Verfügbar. {hint}",
  "Every {label} host is turned off.": "Jeder {label}-Host ist ausgeschaltet.",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} ist auf diesem Server nicht authentifiziert. Melde dich an oder konfiguriere Zugangsdaten mit dem Werkzeug {tool} auf dem Serverhost, um Funktionen für Änderungsanfragen zu aktivieren.",
  "Could not verify {label}. {detail}": "{label} konnte nicht geprüft werden. {detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "Öffne dort Einstellungen > Rechner > SpecWithCode Connect oder führe diesen Befehl aus. Jedes Connect-Konto funktioniert. Dieser Rechner muss nicht angemeldet sein.",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "Wähle dort unter Einstellungen > Rechner „Einem deiner Rechner beitreten“ und gib die ID dieses Rechners ein:",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "Wählt das Modell für die delegierten Worker dieses Projekts nach dem, was die Aufgabe braucht: Routinearbeit wie Übersetzungen, Transkripte oder ein erster Animationsentwurf kann auf einem günstigeren Modell laufen, während finaler Code, Review und Design auf einem starken bleiben. Ein für einen Thread genanntes Modell gewinnt immer. Entschieden durch Regeln, ohne Modellaufruf.",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "Wählt das Modell für delegierte Worker nach dem, was die Aufgabe braucht: Routinearbeit wie Übersetzungen, Transkripte oder ein erster Animationsentwurf kann auf einem günstigeren Modell laufen, während finaler Code, Review und Design auf einem starken bleiben. Ein für einen Thread genanntes Modell gewinnt immer. Entschieden durch Regeln, ohne Modellaufruf. Projekte können das überschreiben.",
  "the environment": "der Umgebung",
  "Mixed across selected environments": "In den ausgewählten Umgebungen unterschiedlich",
  "Overridden for this project": "Für dieses Projekt überschrieben",
  "Inherited from the repository's specweave-studio.json":
    "Geerbt aus der specweave-studio.json des Repositorys",
  "Inherited from {source}": "Geerbt von {source}",
  "Set on the environment": "In der Umgebung festgelegt",
  "Built-in default": "Integrierter Standard",
  "Hosts & capacity": "Hosts und Kapazität",
  "Manage connections": "Verbindungen verwalten",
  "Independent capacity unknown": "Unabhängige Kapazität unbekannt",
  "{count} verified quota pool": "{count} verifizierter Kontingentpool",
  "{count} verified quota pools": "{count} verifizierte Kontingentpools",
  "{eligible} eligible · {unknownPools} unverified":
    "{eligible} geeignet · {unknownPools} nicht verifiziert",
  "Hosts and prepared slots do not create additional subscriptions.":
    "Hosts und vorbereitete Slots erzeugen keine zusätzlichen Abonnements.",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "Geeignete Profile gehören zu einem verifizierten Kontingentpool. Hosts und vorbereitete Slots erzeugen keine zusätzlichen Abonnements.",
  "Connect a host.": "Verbinde einen Host.",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "Füge eine private Kopplungsverbindung hinzu, um ihre nativen Sitzungen und die beobachtete Kapazität zu sehen.",
  "Open Connections": "Verbindungen öffnen",
  "This action could not be completed. Check the connection or its permissions.":
    "Diese Aktion konnte nicht abgeschlossen werden. Prüfe die Verbindung oder ihre Berechtigungen.",
  "Reconnect this host to observe current capacity.":
    "Verbinde diesen Host erneut, um die aktuelle Kapazität zu beobachten.",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "Das Lesen der Kapazität ist fehlgeschlagen oder wurde verweigert. Es wird keine verfügbare Kapazität angenommen.",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "Der lokale Switch-Dienst ist nicht verfügbar. Starte Switch auf diesem Rechner und wähle dann „Beobachtungen aktualisieren“.",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "Der lokale Switch-Dienst hat das Zeitlimit überschritten. Wähle „Beobachtungen aktualisieren“, um es erneut zu versuchen. Wenn das Zeitlimit weiter überschritten wird, starte Switch auf diesem Rechner neu.",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "Die Antwort des lokalen Switch-Dienstes konnte nicht verifiziert werden. Aktualisiere Switch auf diesem Rechner und wähle dann „Beobachtungen aktualisieren“.",
  "No providers signed in yet.": "Noch bei keinem Anbieter angemeldet.",
  "Set up providers": "Anbieter einrichten",
  "Capacity is unavailable with this connection’s session read permission.":
    "Kapazität ist mit der Sitzungs-Leseberechtigung dieser Verbindung nicht verfügbar.",
  "Client not supported": "Client nicht unterstützt",
  "Reading host-local observations…": "Host-lokale Beobachtungen werden gelesen…",
  "No native profiles were reported.": "Es wurden keine nativen Profile gemeldet.",
  "Show {value} more prepared profiles": "{value} weitere vorbereitete Profile anzeigen",
  "Show primary profiles": "Primäre Profile anzeigen",
  "Capacity policy": "Kapazitätsrichtlinie",
  "No eligible native instance for this policy.":
    "Keine geeignete native Instanz für diese Richtlinie.",
  "How selection works": "So funktioniert die Auswahl",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} Gilt für neue Sitzungen. Bestehende Sitzungen behalten ihr Konto und ihren Anbieter, um die Cache-Affinität zu erhalten.",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "Geeignetes Kontingent verwenden, das sich am frühesten zurücksetzt; bei gleichem Reset wird das mit weniger Rest bevorzugt.",
  "Use the eligible quota with the least left first.":
    "Zuerst das geeignete Kontingent mit dem wenigsten Rest verwenden.",
  "Use the eligible quota with the most left first.":
    "Zuerst das geeignete Kontingent mit dem meisten Rest verwenden.",
  "A pinned account waits if it is unavailable.":
    "Ein angeheftetes Konto wartet, wenn es nicht verfügbar ist.",
  "Selection is automatic.": "Die Auswahl erfolgt automatisch.",
  "Draft using capacity policy": "Mit Kapazitätsrichtlinie entwerfen",
  "Return to Automatic": "Zurück zu Automatisch",
  "Refresh observations": "Beobachtungen aktualisieren",
  "Provider spend control blocks new work": "Ausgabenkontrolle des Anbieters blockiert neue Arbeit",
  "Not observed": "Nicht beobachtet",
  " · pool verified": " · Pool verifiziert",
  " · pool unverified": " · Pool nicht verifiziert",
  "Spend limit reached": "Ausgabenlimit erreicht",
  "Provider allows new work": "Anbieter erlaubt neue Arbeit",
  "Included usage unavailable": "Inklusive Nutzung nicht verfügbar",
  "Provider allowance unknown": "Anbieterkontingent unbekannt",
  " · provider reported a limit": " · Anbieter hat ein Limit gemeldet",
  "Banked resets unknown": "Gesammelte Resets unbekannt",
  "No supported quota observation": "Keine unterstützte Kontingentbeobachtung",
  "Pool identity unknown": "Pool-Identität unbekannt",
  "Open native draft": "Nativen Entwurf öffnen",
  Preferred: "Bevorzugt",
  Prefer: "Bevorzugen",
  Unknown: "Unbekannt",
  "Resets {value}": "Reset {value}",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "Diese Kapazitätswahl ist nicht mehr verfügbar. Aktualisiere die Beobachtungen oder prüfe die Hostverbindung und Berechtigungen, dann wähle erneut.",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "Der Entwurf konnte nicht geöffnet werden. Verbinde den Host erneut oder prüfe das Projekt, dann versuche es noch einmal.",
  "Private workspace": "Privater Arbeitsbereich",
  Connections: "Verbindungen",
  "New session": "Neue Sitzung",
  "The project’s native provider and permission settings apply.":
    "Es gelten die nativen Anbieter- und Berechtigungseinstellungen des Projekts.",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "Mit der Betriebsberechtigung dieser Verbindung ist kein verbundenes Projekt verfügbar. {link} oder {link2}.",
  "Choose a registered project…": "Wähle ein registriertes Projekt…",
  "Opening…": "Wird geöffnet…",
  "A clear desk.": "Ein aufgeräumter Schreibtisch.",
  "Add your first project.": "Füge dein erstes Projekt hinzu.",
  "Untitled session": "Unbenannte Sitzung",
  "Project unavailable": "Projekt nicht verfügbar",
  "What you can do": "Was du tun kannst",
  "{done} of {total} done": "{done} von {total} erledigt",
  "Dismiss What you can do": "„Was du tun kannst“ ausblenden",
  "Toggle Sidebar": "Seitenleiste umschalten",
  "Resize Sidebar": "Seitenleiste anpassen",
  "Drag to resize sidebar": "Ziehen, um die Seitenleiste anzupassen",
  "Each paragraph or code block appears as soon as it is complete.":
    "Jeder Absatz oder Codeblock erscheint, sobald er fertig ist.",
  "Text appears once the agent finishes its turn.":
    "Der Text erscheint, sobald der Agent seinen Turn beendet hat.",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "Nach jeder Antwort einen nächsten Prompt vorschlagen: Claudes eigenen oder einen, den das Textgenerierungsmodell für andere Anbieter schreibt. Drücke Tab, um ihn zu übernehmen.",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Einen nächsten Prompt nur vorschlagen, wenn Claude mit seiner Antwort einen sendet. Drücke Tab, um ihn zu übernehmen.",
  "Never suggest a next prompt.": "Nie einen nächsten Prompt vorschlagen.",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "Pausiert Abfragen bei inaktiven Clients, gesperrten Hosts oder im Stromsparmodus.",
  "Allows scoped background probes while any subscribed client remains connected.":
    "Erlaubt begrenzte Hintergrundabfragen, solange ein abonnierter Client verbunden ist.",
  "Also pauses background probes when the host or client is on battery.":
    "Pausiert Hintergrundabfragen zusätzlich, wenn Host oder Client im Akkubetrieb sind.",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "Denken, Werkzeugläufe und Zwischennachrichten ausblenden; eine Zeile pro Turn, per Klick geöffnet",
  "Fold finished turns and tool groups": "Abgeschlossene Turns und Werkzeuggruppen einklappen",
  "Open every turn, tool call and thought": "Jeden Turn, Werkzeugaufruf und Gedanken aufklappen",
  "In each project, matches recent change descriptions and change request titles.":
    "Folgt in jedem Projekt den jüngsten Änderungsbeschreibungen und Titeln von Änderungsanfragen.",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Conventional-Commit-Präfixe verwenden und den Text von Änderungsanfragen knapp halten.",
  "Use your instructions for change descriptions and change requests in every project.":
    "Deine Anweisungen für Änderungsbeschreibungen und Änderungsanfragen in jedem Projekt verwenden.",
  "Network settings are managed where this server runs.":
    "Netzwerkeinstellungen werden dort verwaltet, wo dieser Server läuft.",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "An diesen Rechner gebunden. Private HTTPS- und SSH-Tunnel können weiterhin Fernzugriff bieten.",
  "Remote connections are enabled. Pairing is required for access.":
    "Fernverbindungen sind aktiviert. Für den Zugriff ist eine Kopplung nötig.",
  "Check the server launch settings for its listener address.":
    "Prüfe die Starteinstellungen des Servers für seine Listener-Adresse.",
  "Automatic capture isn't available here. Choose a window instead.":
    "Automatische Aufnahme ist hier nicht verfügbar. Wähle stattdessen ein Fenster.",
  "Capture a window and attach it to your current draft.":
    "Nimm ein Fenster auf und hänge es an deinen aktuellen Entwurf an.",
  "This desktop only provides a screenshot.": "Dieser Desktop liefert nur einen Screenshot.",
  "Update the desktop app to use snapshots.":
    "Aktualisiere die Desktop-App, um Snapshots zu nutzen.",
  "Unknown — this environment does not report its usage collection settings.":
    "Unbekannt — diese Umgebung meldet ihre Einstellungen zur Nutzungserfassung nicht.",
  "On — usage events are enabled for a configured destination.":
    "An — Nutzungsereignisse sind für ein konfiguriertes Ziel aktiviert.",
  "Unknown — collection configuration is incomplete.":
    "Unbekannt — die Erfassungskonfiguration ist unvollständig.",
  "Off — a destination is configured, but collection is disabled.":
    "Aus — ein Ziel ist konfiguriert, aber die Erfassung ist deaktiviert.",
  "Off — no analytics destination is configured.": "Aus — kein Analyseziel ist konfiguriert.",
  "Account not reported": "Konto nicht gemeldet",
  "Apps allowed on this machine": "Auf diesem Rechner erlaubte Apps",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "Auf diesem Rechner sind noch keine Apps erlaubt. Wenn ein Agent eine App nutzen möchte, wähle Immer auf diesem Rechner, damit er nicht erneut fragt.",
  "Devices allowed on this machine": "Auf diesem Rechner erlaubte Geräte",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "Auf diesem Rechner sind noch keine Geräte erlaubt. Wenn ein Agent ein Gerät nutzen möchte, wähle Immer auf diesem Rechner, damit er nicht erneut fragt.",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "Diese Umgebung Simulatoren und Emulatoren öffnen lassen, ob sie hier oder auf einem entfernten Geräte-Host laufen.",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "Neuen Agentensitzungen in dieser Umgebung erlauben, lokale und entfernte Geräte zu starten und zu steuern, mit automatisch eingerichteten Werkzeugen.",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "Jedes KI-Werkzeug führt seine eigene MCP-Liste, daher ist ein in Claude Code aktivierter Server in Codex erst verfügbar, wenn er dort auch hinzugefügt wird.",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "Claude Code lädt diese nur, wenn es in diesem Ordner läuft. Andere Ordner, Projekte und Anbieter bekommen sie nicht. Sie sind in deiner ~/.claude.json gespeichert.",
  "Codex user config.toml": "Codex-Benutzerdatei config.toml",
  "Project .codex/config.toml": "Projektdatei .codex/config.toml",
  "Codex plugins": "Codex-Plugins",
  "Claude user .claude.json": "Claude-Benutzerdatei .claude.json",
  "This folder's entry in ~/.claude.json": "Eintrag dieses Ordners in ~/.claude.json",
  "Folder-only entries in ~/.claude.json": "Ordnergebundene Einträge in ~/.claude.json",
  "Project .mcp.json": "Projektdatei .mcp.json",
  "Claude Code plugins": "Claude-Code-Plugins",
  "Claude user settings.json": "Claude-Benutzerdatei settings.json",
  "Native configuration": "Native Konfiguration",
  "This agent is unavailable on this machine.":
    "Dieser Agent ist auf diesem Rechner nicht verfügbar.",
  "Connect an agent": "Einen Agenten verbinden",
  "Sign in to Claude, Codex or another provider.":
    "Melde dich bei Claude, Codex oder einem anderen Anbieter an.",
  "Open Providers": "Anbieter öffnen",
  "Point SpecWithCode at a folder or repository.":
    "Richte SpecWithCode auf einen Ordner oder ein Repository.",
  "Start a session": "Eine Sitzung starten",
  "Describe a task and an agent works on it.":
    "Beschreibe eine Aufgabe, und ein Agent arbeitet daran.",
  "Set up a routine": "Eine Routine einrichten",
  "Run a task on a schedule, without asking each time.":
    "Führe eine Aufgabe nach Zeitplan aus, ohne jedes Mal zu fragen.",
  "Open Routines": "Routinen öffnen",
  "Add another machine": "Einen weiteren Rechner hinzufügen",
  "See it from here, then let agents work on it.":
    "Sieh ihn von hier aus und lass dann Agenten darauf arbeiten.",
  "Open Machines": "Rechner öffnen",
  "Agent device": "Agentengerät",
  Gmail: "Gmail",
  Calendar: "Kalender",
  Drive: "Drive",
  "Gmail drafts": "Gmail-Entwürfe",
  "Keybinding for {command}": "Tastenkürzel für {command}",
  "Actions for {command}": "Aktionen für {command}",
  "No models reported yet. Refresh provider status after completing setup.":
    "Noch keine Modelle gemeldet. Aktualisiere den Anbieterstatus, nachdem du das Setup abgeschlossen hast.",
  "Pinned: {account} · ": "Angeheftet: {account} · ",
  "Recommended: {label} · next reset {time}": "Empfohlen: {label} · nächster Reset {time}",
  "Recommended: {label} · next reset unknown": "Empfohlen: {label} · nächster Reset unbekannt",
  "{count} banked reset": "{count} gesammelter Reset",
  "{count} banked resets": "{count} gesammelte Resets",
  " · next expires {time}": " · nächster Ablauf {time}",
  "Manual observation · {time}": "Manuelle Beobachtung · {time}",
  "Native observation · {time}": "Native Beobachtung · {time}",
  " · stale": " · veraltet",
  "Pool identity verified · {time}": "Pool-Identität verifiziert · {time}",
  "{left}% left": "{left} % übrig",
  "limit reached": "Limit erreicht",
  " · last observed": " · zuletzt beobachtet",
  "Time unknown": "Zeit unbekannt",
  "Just now": "Gerade eben",
  "{count}m ago": "vor {count} Min.",
  "{count}h ago": "vor {count} Std.",
  "{count}d ago": "vor {count} T.",
  "Native instance: {instance} · {model}": "Native Instanz: {instance} · {model}",
  "No project, not available here": "Kein Projekt, hier nicht verfügbar",
  "Archived project, not available here": "Archiviertes Projekt, hier nicht verfügbar",
  "Automated project, not available here": "Automatisiertes Projekt, hier nicht verfügbar",
  "Not a code project, not available here": "Kein Code-Projekt, hier nicht verfügbar",
  "Could not load the apps allowed on this machine.":
    "Die auf diesem Rechner erlaubten Apps konnten nicht geladen werden.",
  "Could not load the devices allowed on this machine.":
    "Die auf diesem Rechner erlaubten Geräte konnten nicht geladen werden.",
  "Project .claude/settings.json": "Projektdatei .claude/settings.json",
  "Project .claude/settings.local.json": "Projektdatei .claude/settings.local.json",
  "Signed in": "Angemeldet",
  "Not reported": "Nicht gemeldet",
  "Set up here": "Hier einrichten",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "Percy ist auf jedem Rechner derselbe, auf dem Sie ihn eingeschaltet haben. Ein Chat bleibt auf dem Rechner, auf dem er begonnen wurde.",
  "This assistant lives on {name}.": "Dieser Assistent lebt auf {name}.",
  "Open this machine's assistant": "Assistenten dieses Rechners öffnen",
  "Optional. Reach this computer from your phone and other machines.":
    "Optional. Erreiche diesen Computer von deinem Telefon und anderen Rechnern aus.",
  "Sign-in did not load": "Anmeldung wurde nicht geladen",
  "Connect sign-in did not load, so check this computer's network.":
    "Die Connect-Anmeldung wurde nicht geladen. Prüfe die Netzwerkverbindung dieses Computers.",
  "You can add a computer with a pairing link instead.":
    "Du kannst stattdessen einen Computer mit einem Kopplungslink hinzufügen.",
  "Continue without an agent": "Ohne Agenten fortfahren",
  "Checking which agents can run…": "Prüfe, welche Agenten laufen können…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "Noch ist kein Agent bereit, daher starten keine Chats. Melde dich oben an oder installiere einen.",
  "Ready: {agents}.": "Bereit: {agents}.",
  "Could not confirm {agents}; your first chat will tell.":
    "{agents} konnte nicht bestätigt werden; dein erster Chat zeigt es.",
  "Nothing is ready on {machines}, so chats there will not start.":
    "Auf {machines} ist nichts bereit, daher starten dort keine Chats.",
  "{agent} on {machine}": "{agent} auf {machine}",
  "Catching up": "Wird aktualisiert",
  "Chats that need you": "Chats, die dich brauchen",
  "Chats that need you or are working are listed above.":
    "Chats, die dich brauchen oder gerade arbeiten, stehen oben.",
  "Chats you start or continue show here while they work.":
    "Chats, die du startest oder fortsetzt, erscheinen hier, solange sie arbeiten.",
  "Check connection": "Verbindung prüfen",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "Wähle oben „Neuer Chat“. Pläne, Freigaben und Checkpoints bleiben beim Chat.",
  "Connect this machine or another one in Connections.":
    "Verbinde diesen oder einen anderen Rechner unter Verbindungen.",
  "Connection settings for {machine}": "Verbindungseinstellungen für {machine}",
  "Each connected machine reports its chats.": "Jeder verbundene Rechner meldet seine Chats.",
  Earlier: "Früher",
  "Filter chats": "Chats filtern",
  "New chat in {project}": "Neuer Chat in {project}",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "Keine von verbundenen Rechnern gemeldeten Freigaben, Fragen oder Pläne warten auf eine Entscheidung.",
  "No chats match.": "Keine passenden Chats.",
  "No finished chats yet.": "Noch keine fertigen Chats.",
  "No other open chats.": "Keine weiteren offenen Chats.",
  "None working": "Keiner in Arbeit",
  "Nothing is running.": "Es läuft nichts.",
  "Nothing needs you": "Nichts braucht dich",
  "Project and machine": "Projekt und Rechner",
  "Projects and machines": "Projekte und Rechner",
  "Reading your chats…": "Deine Chats werden gelesen…",
  Recent: "Zuletzt",
  Reconnecting: "Verbindung wird wiederhergestellt",
  "Register a folder on a connected machine to start chats in it.":
    "Registriere einen Ordner auf einem verbundenen Rechner, um dort Chats zu starten.",
  "Show all {count}": "Alle {count} zeigen",
  "Show only chats that need you in {project}": "Nur Chats zeigen, die dich in {project} brauchen",
  "Showing chats in {name}": "Chats in {name}",
  "Showing chats on {name}": "Chats auf {name}",
  "Some machines are still reporting, so these counts may be incomplete.":
    "Einige Rechner melden noch, die Zahlen sind daher eventuell unvollständig.",
  "The next chat starts here.": "Der nächste Chat beginnt hier.",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "Dieses Gerät ist offline. Gespeicherte Chats sind eventuell veraltet; verbinde dich neu, bevor du loslegst.",
  "Try a shorter name, or switch between Open and Done.":
    "Versuch einen kürzeren Namen oder wechsle zwischen Offen und Fertig.",
  move: "bewegen",
  open: "öffnen",
  "this machine": "dieser Rechner",
  "{count} chat": "{count} Chat",
  "{count} chats": "{count} Chats",
  "{count} machine": "{count} Rechner",
  "{count} machines": "{count} Rechner",
  "{count} project": "{count} Projekt",
  "{count} projects": "{count} Projekte",
  "{count} working": "{count} in Arbeit",
  "{em} need you": "{em} brauchen dich",
  "{em} needs you": "{em} braucht dich",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} sind nicht aktuell, daher fehlen ihre Chats eventuell in diesen Zahlen.",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine}: {status}, daher fehlen seine Chats eventuell in diesen Zahlen.",
  "{shown} of {total}": "{shown} von {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} · {projects} · {machines}",
  "Access requested": "Zugriff angefragt",
  "Answer needed": "Antwort nötig",
  "Approval requested": "Freigabe angefragt",
  "No recent activity": "Keine aktuelle Aktivität",
  "Plan ready to review": "Plan bereit zur Prüfung",
  "Queued messages held": "Wartende Nachrichten angehalten",
  "Queue held": "Warteschlange angehalten",
  "Reply needed": "Rückmeldung nötig",
  "Sign-in needed": "Anmeldung nötig",
  "Usage limit reached": "Nutzungslimit erreicht",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "Jeder neue Thread bekommt einen eigenen Branch und Worktree, sodass parallele Threads nie einen Checkout teilen. Aus: Threads arbeiten im Projektordner.",
  "Adding a machine to this one?": "Einen Rechner zu diesem hinzufügen?",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Agents auf {here} starten bereits Arbeit auf {machines}. Eine hier erstellte Zeile erlaubt dem gewählten Rechner, Arbeit auf {here} zu starten. Um stattdessen einen neuen Rechner zu {here} hinzuzufügen, öffne SpecWithCode auf dem neuen Rechner, wähle dort „Einem deiner Rechner beitreten“ und füge dessen Zeile hier unter „Rechner hinzufügen“ ein.",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Agents auf diesem Rechner starten bereits Arbeit auf {machines}. Eine hier erstellte Zeile erlaubt dem gewählten Rechner, Arbeit auf diesem zu starten. Um stattdessen einen neuen Rechner zu diesem hinzuzufügen, öffne SpecWithCode auf dem neuen Rechner, wähle dort „Einem deiner Rechner beitreten“ und füge dessen Zeile hier unter „Rechner hinzufügen“ ein.",
  "{count} more": "{count} weitere",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "Die App aktualisiert sich im Leerlauf, wenn das unten aktiviert ist, sonst beim nächsten Beenden. Der Dienst aktualisiert sich, sobald keine Sitzung arbeitet. Ist „Laufende Arbeit für Updates pausieren“ an, pausiert laufende Arbeit dafür nach der Wartezeit unten und läuft nach dem Update weiter. Aus bedeutet, dass du hier installierst.",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "Gilt, sobald „Laufende Arbeit für Updates pausieren“ an ist: wie lange ein automatisches Update des SpecWithCode-Dienstes auf laufende Arbeit wartet. Danach pausieren die laufenden Turns, der Dienst wird aktualisiert, und sie machen dort weiter, wo sie aufgehört haben. „Später“ in der Seitenleiste wartet eine weitere Stunde.",
  "Pause running work for updates": "Laufende Arbeit für Updates pausieren",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "Nach der Wartezeit unter „Laufende Arbeit pausieren nach“ pausieren laufende Turns, das Update wird installiert, und sie machen dort weiter, wo sie aufgehört haben.",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "Nach 30 Minuten Wartezeit pausieren laufende Turns, das Update wird installiert, und sie machen dort weiter, wo sie aufgehört haben.",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "Nach der Wartezeit pausieren laufende Turns, das Update wird installiert, und sie machen dort weiter, wo sie aufgehört haben. Auf einem Mac ist das „Laufende Arbeit pausieren nach“, unter Linux 30 Minuten.",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "Ein Update wartet, bis auf {machine} keine Arbeit mehr läuft, egal wie lange das dauert. „Jetzt aktualisieren“ installiert weiterhin sofort.",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "Ein Update wartet bis zu 30 Minuten, bis auf {machine} keine Arbeit mehr läuft. Ist {machine} dann noch beschäftigt, bleibt es bis zum nächsten Update auf seiner Version. „Jetzt aktualisieren“ installiert weiterhin sofort.",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "Ein Update wartet, bis auf {machine} keine Arbeit mehr läuft. Ein Mac wartet so lange wie nötig; ein Linux-Rechner wartet bis zu 30 Minuten und bleibt, wenn er dann noch beschäftigt ist, bis zum nächsten Update auf seiner Version. „Jetzt aktualisieren“ installiert weiterhin sofort.",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "Wirkt auf {machine} nicht, solange „Threads nach Neustarts fortsetzen“ dort aus ist: pausierte Turns würden nicht weiterlaufen, also warten Updates auf Ruhe. Schalte das unter Einstellungen > Allgemein ein.",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} ist nicht erreichbar, daher lässt sich diese Einstellung gerade nicht ändern.",
  "This connection cannot change settings on {machine}.":
    "Diese Verbindung darf keine Einstellungen auf {machine} ändern.",
  "Could not save update settings": "Update-Einstellungen konnten nicht gespeichert werden",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "Die Änderung auf {machine} konnte nicht bestätigt werden. Der Schalter zeigt, was {machine} meldet.",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "Auf {machine} läuft eine SpecWithCode-Version ohne diese Einstellung. Aktualisiere zuerst {machine}.",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} kann nur ein Projekt ausführen, von dem es eine Kopie hat. Öffne zuerst ein Projekt auf diesem Rechner und füge es dann hier zu {name} hinzu.",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} kann nur ein Projekt ausführen, von dem es eine Kopie hat. Füge eines hinzu und wähle dann {name} in einem Chat unter „Ausführen auf“ oder trage es in den Projekteinstellungen unter „Machines for workers“ ein.",
  "Add {project} to {name}": "{project} zu {name} hinzufügen",
  "Add a project to {name}": "Projekt zu {name} hinzufügen",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "Sobald {machineLabel} auf {coordinatorLabel} geöffnet ist, kannst du dort eine Projektkopie anlegen. Wähle im Rechnermenü des Projekts „{addAction}“. Wähle in einem neuen Chat unter „{runOn}“ den Rechner {machineLabel}.",
  "Signed in as {account}": "Angemeldet als {account}",
  "Loading sign-in…": "Anmeldung wird geladen…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "Neu hier? So erstellst du auch dein Konto, eines für alle deine Rechner und dein Telefon.",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "Öffne auf {hereLabel} Einstellungen > Rechner > „Einem deiner Rechner beitreten“, wähle {coordinatorLabel} und kopiere die Zeile. Öffne auf {coordinatorLabel} Einstellungen > Rechner > „Rechner hinzufügen“, füge die Zeile ein und wähle auf der Karte von {hereLabel} „Erlauben“.",
  "Join one of your machines": "Einem deiner Rechner beitreten",
  "Your other machines are listed here once this {machine} is linked.":
    "Deine anderen Rechner erscheinen hier, sobald dieser {machine} verknüpft ist.",
  "{label} can start work on this {machine}": "{label} kann auf diesem {machine} Arbeit starten",
  "{count} of your machines can start work on this {machine}":
    "{count} deiner Rechner können auf diesem {machine} Arbeit starten",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "Wähle ihn unten aus und drücke Erlauben. Nichts zu kopieren oder einzufügen.",
  "If this is your first machine, there is nothing to choose: continue.":
    "Wenn dies dein erster Rechner ist, gibt es nichts auszuwählen: mach weiter.",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "Dein Telefon: Hol dir SpecWithCode unter specwithcode.com/get und melde dich als {account} an. Dieser {machine} erscheint dort von selbst.",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "Melde dich einmal an. Dieser {machine} wird dann von selbst mit deinem Konto verknüpft und zeigt deine anderen Rechner an.",
  "Turn on SpecWithCode Connect": "SpecWithCode Connect einschalten",
  "Set up other computers too": "Auch andere Computer einrichten",
  "Use without an account": "Ohne Konto nutzen",
  "Link this {machine}": "Diesen {machine} verknüpfen",
  "Happens by itself after you sign in.": "Passiert von selbst, nachdem du dich angemeldet hast.",
  "Checking this {machine}…": "Dieser {machine} wird geprüft…",
  "Linking this {machine}…": "Dieser {machine} wird verknüpft…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Connect-Helfer wird geholt: Prüfen, was installiert ist (Schritt 1 von 7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Connect-Helfer wird geholt: Warten auf eine andere Installation (Schritt 2 von 7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Connect-Helfer wird geholt: Herunterladen (Schritt 3 von 7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Connect-Helfer wird geholt: Download wird geprüft (Schritt 4 von 7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Connect-Helfer wird geholt: Installieren (Schritt 5 von 7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Connect-Helfer wird geholt: Testen (Schritt 6 von 7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Connect-Helfer wird geholt: Einschalten (Schritt 7 von 7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "Verknüpfung läuft noch. Auf einem neuen {machine} kann das eine Minute dauern. Du kannst fortfahren: Sie wird von selbst fertig.",
  "This {machine} is linked": "Dieser {machine} ist verknüpft",
  "Your other machines and your phone can reach it.":
    "Deine anderen Rechner und dein Telefon können ihn erreichen.",
  "This {machine} could not be linked": "Dieser {machine} konnte nicht verknüpft werden",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "SpecWithCode Connect konnte auf diesem {machine} nicht gelesen werden. Prüfe seine Internetverbindung.",
  "SpecWithCode Connect is off on this {machine}":
    "SpecWithCode Connect ist auf diesem {machine} aus",
  "Turn it on and your other machines can reach this one.":
    "Schalte es ein, dann können deine anderen Rechner diesen erreichen.",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "Teamregeln halten es hier aus, deshalb können deine anderen Rechner diesen nicht erreichen.",
  "This window is not allowed to turn it on.": "Dieses Fenster darf es nicht einschalten.",
  "Done:": "Erledigt:",
  "Linking…": "Wird verknüpft…",
  "Signed in here. This links the machine without leaving this window.":
    "Hier angemeldet. Das verknüpft den Rechner, ohne dieses Fenster zu verlassen.",
  "Connect admin": "Connect-Verwaltung",
  Totals: "Gesamtzahlen",
  "Tunnel address": "Tunneladresse",
  "No tunnel address": "Keine Tunneladresse",
  "Machine id": "Rechner-ID",
  Linked: "Verknüpft",
  "Last update": "Letzte Aktualisierung",
  Unlinked: "Verknüpfung gelöst",
  "Connection last changed": "Verbindung zuletzt geändert",
  "App {version}": "App {version}",
  "Last seen {time}": "Zuletzt gesehen: {time}",
  "Never seen": "Noch nie gesehen",
  "Loading machines and phones…": "Rechner und Telefone werden geladen…",
  "No machine has been linked to this account.": "Mit diesem Konto wurde kein Rechner verknüpft.",
  Phones: "Telefone",
  "No phone is signed in to this account.": "Kein Telefon ist bei diesem Konto angemeldet.",
  "Founder #{number}": "Founder Nr. {number}",
  "Machines: {count}": "Rechner: {count}",
  "Phones: {count}": "Telefone: {count}",
  "First seen {time}": "Zuerst gesehen: {time}",
  "Loading totals…": "Gesamtzahlen werden geladen…",
  "Search accounts": "Konten suchen",
  "Email, name or account id": "E-Mail, Name oder Konto-ID",
  "Loading accounts…": "Konten werden geladen…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "Namen und E-Mail-Adressen konnten nicht aus Clerk gelesen werden. Stattdessen werden Konto-IDs angezeigt.",
  "More accounts match than are shown. Narrow the search.":
    "Es gibt mehr Treffer als angezeigt. Grenzen Sie die Suche ein.",
  "No account matches that search.": "Kein Konto passt zu dieser Suche.",
  "No one has signed in to SpecWithCode Connect yet.":
    "Bisher hat sich niemand bei SpecWithCode Connect angemeldet.",
  "Checking this account…": "Konto wird geprüft…",
  "Could not check whether this account is an owner.":
    "Es konnte nicht geprüft werden, ob dieses Konto ein Eigentümer ist.",
  "This page is only for the owners of SpecWithCode Connect.":
    "Diese Seite ist nur für die Eigentümer von SpecWithCode Connect.",
  "No machine limit, set by an owner": "Kein Rechnerlimit, von einem Eigentümer festgelegt",
  "No machine limit": "Kein Rechnerlimit",
  "Machine limit: {count}, set by an owner":
    "Rechnerlimit: {count}, von einem Eigentümer festgelegt",
  "Machine limit: {count}, founder": "Rechnerlimit: {count}, Founder",
  "Machine limit: {count}, free plan": "Rechnerlimit: {count}, kostenloser Plan",
  "Linked machines": "Verknüpfte Rechner",
  "Tunnels ready / allocated": "Tunnel bereit / zugewiesen",
  "Founder seats taken": "Vergebene Founder-Plätze",
  "Machine limit on the free plan": "Rechnerlimit im kostenlosen Plan",
  "Tunnel cap for all accounts": "Tunnelobergrenze für alle Konten",
  "No cap": "Keine Obergrenze",
  "Linked without a Connect tunnel": "Ohne Connect-Tunnel verknüpft",
  "Tunnel is being set up": "Tunnel wird eingerichtet",
  "Offline: the machine gave its tunnel back":
    "Offline: Der Rechner hat seinen Tunnel zurückgegeben",
  "Online, connection degraded": "Online, Verbindung beeinträchtigt",
  "Offline: the tunnel is down": "Offline: Der Tunnel ist nicht erreichbar",
  "Offline: the tunnel never connected": "Offline: Der Tunnel war nie verbunden",
  "Tunnel ready, live status not read": "Tunnel bereit, Live-Status nicht gelesen",
  "This page needs a Connect session in this window.":
    "Diese Seite braucht eine Connect-Sitzung in diesem Fenster.",
  "This account is not a Connect owner": "Dieses Konto ist kein Connect-Eigentümer",
  "SpecWithCode Connect does not list this account as an owner.":
    "SpecWithCode Connect führt dieses Konto nicht als Eigentümer.",
  "No Connect account has that id": "Kein Connect-Konto hat diese ID",
  "It may have been deleted since the list was read.":
    "Es wurde möglicherweise gelöscht, seit die Liste gelesen wurde.",
  "SpecWithCode Connect could not read its data":
    "SpecWithCode Connect konnte seine Daten nicht lesen",
  "Nothing was changed. Try again in a moment.":
    "Es wurde nichts geändert. Versuchen Sie es gleich noch einmal.",
  "SpecWithCode Connect did not answer in time":
    "SpecWithCode Connect hat nicht rechtzeitig geantwortet",
  "Could not reach SpecWithCode Connect": "SpecWithCode Connect ist nicht erreichbar",
  "Could not read this window's Connect session":
    "Die Connect-Sitzung dieses Fensters konnte nicht gelesen werden",
  "Check this computer's connection, then try again.":
    "Prüfen Sie die Verbindung dieses Computers und versuchen Sie es erneut.",
  "SpecWithCode Connect sent an answer this page could not read":
    "SpecWithCode Connect hat eine Antwort gesendet, die diese Seite nicht lesen konnte",
  "Get SpecWithCode on your phone": "SpecWithCode auf dein Telefon holen",
  "It gets a private address that only your account can use.":
    "Er bekommt eine private Adresse, die nur dein Konto nutzen kann.",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "Damit wird {machine} im selben Klick mit deinem Konto verknüpft. Kein VPN, keine offenen Ports, kein Terminal.",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "Verknüpft als {account}. Von überall erreichbar, nur mit deinem Konto.",
  "Pair over your own network instead.": "Stattdessen über dein eigenes Netzwerk koppeln.",
  "Reachable from anywhere, by its account only.": "Von überall erreichbar, nur mit seinem Konto.",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "Scanne das mit der Kamera des Telefons. Auf einem iPhone öffnet es den App Store, auf Android Google Play. Oder suche im Store nach „SpecWithCode“.",
  "Sign in on the phone as {account}": "Melde dich auf dem Telefon als {account} an",
  "Sign in on the phone with the same account": "Melde dich auf dem Telefon mit demselben Konto an",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "Angemeldet als {account}. Er bekommt eine private Adresse, die nur dein Konto nutzen kann.",
  "SpecWithCode Connect is not in this build":
    "SpecWithCode Connect ist in diesem Build nicht enthalten",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "Um ein weiteres Telefon hinzuzufügen, scanne das mit dessen Kamera. Auf einem iPhone öffnet es den App Store, auf Android Google Play.",
  "Turn on SpecWithCode Connect for {machine}": "SpecWithCode Connect für {machine} einschalten",
  "Your phone": "Dein Telefon",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone oder Android. Der Store-Code erscheint hier, sobald dieser Rechner bei SpecWithCode Connect ist.",
  "{machine} is on SpecWithCode Connect": "{machine} ist bei SpecWithCode Connect",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} erscheint von selbst auf dem Telefon, und das Telefon erscheint hier. Nichts zu scannen oder einzutippen.",
  "{machine} shows up there by itself.": "{machine} erscheint dort von selbst.",
  "Next step": "Nächster Schritt",
  "Open SpecWithCode on {machine} to do this.": "Öffne SpecWithCode auf {machine}, um das zu tun.",
  "Waiting for your phone…": "Warte auf dein Telefon…",
  "You are set": "Alles bereit",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "Agenten laufen auf diesem Rechner. Schalte aus, und sie laufen nur auf deinen anderen Rechnern.",
  "Run agents on this machine": "Agenten auf diesem Rechner ausführen",
  "Run agents on this machine again?": "Agenten wieder auf diesem Rechner ausführen?",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "SpecWithCode wird neu gestartet, ohne auf diesem Computer einen Server auszuführen. Alle Agenten und Terminals, die hier laufen, werden gestoppt, und andere Geräte können sich nicht mehr mit diesem Computer verbinden. Deine Projekte, dein Verlauf und deine anderen Rechner bleiben unberührt.",
  "Stop running agents on this machine?": "Agenten auf diesem Rechner nicht mehr ausführen?",
  "Turned off. Agents run only on your other machines.":
    "Ausgeschaltet. Agenten laufen nur auf deinen anderen Rechnern.",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play": "Code, der den App Store oder Google Play öffnet",
  "Main machine ID": "ID des Hauptrechners",
  "This machine’s ID: {code}": "ID dieses Rechners: {code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "Kopiere die Computeradresse unten und öffne sie im Browser des Telefons. Wenn sie nicht lädt, prüfe Tailscale auf beiden Geräten, bevor du einen Code erstellst.",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "Für den Fall, dass du SpecWithCode Connect nicht nutzen kannst. Dein Telefon muss diesen Computer direkt erreichen, im selben Netzwerk oder über Tailscale. Bereite zuerst die Verbindung vor und erstelle dann einen Einmalcode.",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "Wenn das Scannen fehlschlägt, prüfe die Adresse im Browser des Telefons, die VPN-Verbindung und das Ablaufdatum des Codes. Eine Adresse, die auf diesem Computer funktioniert, beweist nicht, dass dein Telefon sie erreichen kann.",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "Installiere Tailscale auf deinem Telefon. Melde dich im selben Tailscale-Netzwerk wie dieser Computer an und schalte das VPN ein.",
  "Network access, for a phone on the same Wi-Fi or network.":
    "Netzwerkzugriff, für ein Telefon im selben Wi-Fi oder Netzwerk.",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "Öffne SpecWithCode auf deinem Telefon, wähle Rechner koppeln und dann QR-Code scannen.",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "Öffne die Computeradresse im Browser des Telefons. Sobald sie lädt, öffne SpecWithCode und wähle Rechner koppeln und dann QR-Code scannen.",
  "Pair over your own network": "Über dein eigenes Netzwerk koppeln",
  "Pairing code for the SpecWithCode phone app":
    "Kopplungscode für die SpecWithCode-App auf dem Telefon",
  "Scan with your phone": "Mit deinem Telefon scannen",
  "Show Network access and Tailscale HTTPS": "Netzwerkzugriff und Tailscale HTTPS anzeigen",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS, für ein Telefon in deinem Tailscale-Netzwerk, von überall.",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "Dieses Fenster kann nicht ändern, wie dieser Computer erreicht wird. Öffne SpecWithCode auf diesem Computer und schalte dort Netzwerkzugriff oder Tailscale HTTPS ein, oder melde dich bei SpecWithCode Connect an, das keines von beidem braucht.",
  "Turn on Network access": "Netzwerkzugriff einschalten",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "Dein Telefon braucht eine Adresse für diesen Computer. Schalte zuerst eines davon ein:",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "Füge in {link} einen Rechner hinzu, verwalte seine Routen und erlaube oder stoppe Worker. Rechner, die hier Arbeit ausführen dürfen, stehen unter Wer hier Arbeit ausführen darf. Um einen zu trennen, nutze dort seine Karte: Rechner entfernen sorgt dafür, dass Agenten hier ihn nicht mehr nutzen, und Entfernen unter Gespeicherte Verbindungen sorgt dafür, dass diese App ihn nicht mehr sieht.",
  "Projects and accounts on this machine": "Projekte und Konten auf diesem Rechner",
  "Activity for phone notifications": "Aktivität für Benachrichtigungen auf dem Telefon",
  "Machine icon": "Rechnersymbol",
  "Saved connections": "Gespeicherte Verbindungen",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "Erweitert: Agenten auf diesem Rechner ausführen, Netzwerkzugriff, Tailscale, angemeldete Browser und Apps, gespeicherte Verbindungen",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "Webhook-Anfragen bis zu 24 Stunden aufbewahren, solange dieser Rechner offline ist, und sie dann zustellen. Schalte aus, und SpecWithCode Connect leitet Anfragen nur weiter und speichert nichts.",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "Optional. Melde dich an, um deine Rechner von überall zu erreichen und die Einstellungen unten zu ändern.",
  "Send activity for phone notifications":
    "Aktivität für Benachrichtigungen auf dem Telefon senden",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "Sende Agentenaktivität an die Benachrichtigungen und Live Activities deines Telefons, auch wenn SpecWithCode Connect für diesen Rechner aus ist. Schalte aus, und dein Telefon zeigt keine Aktivität von diesem Rechner.",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "Melde dich bei SpecWithCode Connect an, um das zu ändern. Benachrichtigungen gehen an die Telefone, die in deinem Konto angemeldet sind.",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "Schalte ein, um diesen Rechner von deinem Telefon und deinen anderen Rechnern aus von überall zu erreichen.",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "Dein Telefon und deine anderen Rechner erreichen diesen Rechner von überall. Schalte aus, und sie können ihn so nicht mehr erreichen.",
  "Current machine": "Aktueller Rechner",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "Um einen zu verbinden, öffne einen Kopplungslink vom Besitzer dieses Servers mit {value} oder nutze Verbindung hinzufügen mit dem eigenen Link dieses Rechners.",
  "Cannot use Connect? Pair over your own network":
    "Connect nicht nutzbar? Über dein eigenes Netzwerk koppeln",
  "Cannot use Connect? Pair over your own network.":
    "Connect nicht nutzbar? Über dein eigenes Netzwerk koppeln.",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "Scanne einen Einmalcode mit der SpecWithCode-App auf deinem Telefon. Sie verbindet sich mit {url}.",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "Um über dein eigenes Netzwerk zu koppeln, öffne diese Einstellungen in der SpecWithCode-Desktop-App auf diesem Computer und schalte Netzwerkzugriff oder Tailscale HTTPS ein.",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "Um über dein eigenes Netzwerk zu koppeln, braucht dein Telefon eine Adresse für diesen Computer. Schalte zuerst Netzwerkzugriff oder Tailscale HTTPS ein.",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "Dein Telefon muss diese Adresse öffnen können. Halte diesen Computer wach und online.",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "Dein Telefon braucht die Tailscale-App, angemeldet im selben Tailscale-Netzwerk wie dieser Computer.",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "Dein Telefon muss im selben Wi-Fi sein wie dieser Computer. Um ihn von überall zu erreichen, melde dich stattdessen bei SpecWithCode Connect an.",
  "Add a connection": "Verbindung hinzufügen",
  "Add connection": "Verbindung hinzufügen",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "Klicke auf „Verbindung hinzufügen“, um einen weiteren Rechner zu koppeln, oder verbinde einen über SpecWithCode Connect.",
  "Click “Add connection” to pair another machine.":
    "Klicke auf „Verbindung hinzufügen“, um einen weiteren Rechner zu koppeln.",
  "Connect a machine to see its settings and access.":
    "Verbinde einen Rechner, um seine Einstellungen und Zugriffe zu sehen.",
  "No machine connected": "Kein Rechner verbunden",
  "No saved connections": "Keine gespeicherten Verbindungen",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "Unverschlüsselt: Jeder im selben Netzwerk kann die Anmeldung abfangen. Schalte aus, und nur dieser Rechner kann die App öffnen. Für Fernzugriff nutze SpecWithCode Connect oder Tailscale HTTPS.",
  "Pair another machine with this app.": "Einen weiteren Rechner mit dieser App koppeln.",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "Nur das WSL-Backend ausführen. Schalte aus, und das Windows-Backend läuft wieder daneben. SpecWithCode wird neu gestartet, wenn sich das ändert.",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "Schalte ein, um diesen Rechner über Tailscale Serve unter einer HTTPS-Adresse in deinem Tailnet zu erreichen.",
  "Add your phone": "Dein Telefon hinzufügen",
  "Connect: checking…": "Connect: wird geprüft…",
  "Connect: could not check": "Connect: konnte nicht geprüft werden",
  "Connect: linked as {account}": "Connect: verknüpft als {account}",
  "Connect: linked to another account": "Connect: mit einem anderen Konto verknüpft",
  "Connect: not in this build": "Connect: nicht in diesem Build",
  "Connect: not signed in": "Connect: nicht angemeldet",
  "Connect: off by your team's rules": "Connect: durch die Regeln deines Teams aus",
  "Connect: off for this machine": "Connect: für diesen Rechner aus",
  "Connect: on": "Connect: ein",
  "Helper for {machine}": "Helfer für {machine}",
  "Helper for {machine} and {count} more": "Helfer für {machine} und {count} weitere",
  "Not set up": "Nicht eingerichtet",
  "Other machines: none": "Andere Rechner: keine",
  "Other machines: {count}": "Andere Rechner: {count}",
  "Phone: 1 linked": "Telefon: 1 verknüpft",
  "Phone: checking…": "Telefon: wird geprüft…",
  "Phone: none yet": "Telefon: noch keins",
  "Phone: sign in to see": "Telefon: zum Anzeigen anmelden",
  "Phones: {count} linked": "Telefone: {count} verknüpft",
  "Turn on SpecWithCode Connect for this machine":
    "SpecWithCode Connect für diesen Rechner einschalten",
  "{version}, up to date": "{version}, aktuell",
  "{version}, update to {next} available": "{version}, Update auf {next} verfügbar",
  "{url}. Turn off and this address stops answering.":
    "{url}. Schalte aus, und diese Adresse antwortet nicht mehr.",
  "Unlink {machine}": "{machine} lösen",
  "Remove {phone}": "{phone} entfernen",
  "Change the machine limit for {account}": "Rechnerlimit für {account} ändern",
  "Change limit": "Limit ändern",
  "Machine limit": "Rechnerlimit",
  "Machine limit for {account}": "Rechnerlimit für {account}",
  "It applies to the account's next link. Machines already linked stay linked.":
    "Es gilt für die nächste Verknüpfung des Kontos. Bereits verknüpfte Rechner bleiben verknüpft.",
  "Now: {limit}": "Jetzt: {limit}",
  "Plan default": "Standard des Tarifs",
  "This many machines": "So viele Rechner",
  "Number of machines": "Anzahl der Rechner",
  "Enter a whole number from 0 to {max}.": "Eine ganze Zahl von 0 bis {max} eingeben.",
  "Account id: {id}": "Konto-ID: {id}",
  "The change is recorded with your account id.":
    "Die Änderung wird mit deiner Konto-ID aufgezeichnet.",
  "Unlink “{machine}” from {account}?": "Verknüpfung von „{machine}“ mit {account} lösen?",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "Der Rechner verliert seine Connect-Verknüpfung, seine Zugangsdaten und seinen Tunnel. Das Konto kann ihn von diesem Rechner aus erneut verknüpfen.",
  "Unlink machine": "Rechner lösen",
  "Unlinking…": "Verknüpfung wird gelöst…",
  "Remove “{phone}” from {account}?": "„{phone}“ von {account} entfernen?",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "Das Telefon wird von SpecWithCode Connect abgemeldet, und die Rechner des Kontos akzeptieren seine Schlüssel nicht mehr.",
  "That machine or phone is no longer on this account":
    "Dieser Rechner oder dieses Telefon gehört nicht mehr zu diesem Konto",
  "Refresh to see the account as it is now.":
    "Aktualisieren, um das Konto im jetzigen Zustand zu sehen.",
  "SpecWithCode Connect could not record the change":
    "SpecWithCode Connect konnte die Änderung nicht aufzeichnen",
  "The change stopped part way": "Die Änderung wurde nicht zu Ende geführt",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "Sie ist als fehlgeschlagen aufgezeichnet. Konto prüfen und bei Bedarf erneut senden.",
  "No clear answer from SpecWithCode Connect": "Keine eindeutige Antwort von SpecWithCode Connect",
  "The change may or may not have been made. Close this and check the account.":
    "Die Änderung wurde vielleicht vorgenommen, vielleicht nicht. Dies schließen und das Konto prüfen.",
  "Recent changes": "Letzte Änderungen",
  "Loading recent changes…": "Letzte Änderungen werden geladen…",
  "No owner has changed anything yet.": "Bisher hat kein Eigentümer etwas geändert.",
  "Unlinked machine {name}": "Rechner {name} gelöst",
  "Removed phone {name}": "Telefon {name} entfernt",
  "Changed the machine limit": "Rechnerlimit geändert",
  "Set the machine limit to {count}": "Rechnerlimit auf {count} gesetzt",
  "Removed the machine limit": "Rechnerlimit aufgehoben",
  "Reset the machine limit to the plan default":
    "Rechnerlimit auf den Standard des Tarifs zurückgesetzt",
  "Account {id}": "Konto {id}",
  "By {id}": "Von {id}",
  "Not finished": "Nicht abgeschlossen",
  "Setup can be closed once the import finishes.":
    "Die Einrichtung lässt sich schließen, sobald der Import fertig ist.",
  "Add a folder on this machine": "Einen Ordner auf diesem Rechner hinzufügen",
  "Start with SpecWeave, for plans and a board": "Mit SpecWeave starten, für Pläne und ein Board",
  "Type a path, browse or drop a folder": "Pfad eingeben, durchsuchen oder Ordner ablegen",
  "Starting from nothing?": "Bei null anfangen?",
  "New empty project or clone a repository": "Neues leeres Projekt oder Repository klonen",
  "Add {folder}": "{folder} hinzufügen",
  "That drop held no folder. Type or paste the path instead.":
    "Das Abgelegte enthielt keinen Ordner. Gib den Pfad ein oder füge ihn ein.",
  "Used the folder that holds the dropped file.":
    "Der Ordner mit der abgelegten Datei wurde verwendet.",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "Dieser Rechner hält seine Ordner in WSL. Gib den Pfad ein oder füge ihn ein.",
  "Shown on the device you are using. Your other computers show a badge.":
    "Wird auf dem Gerät angezeigt, das du gerade verwendest. Deine anderen Computer zeigen ein Abzeichen.",
  "{count} more on {machine}, in use there": "{count} weitere auf {machine}, dort in Verwendung",
  "Agents found on {machine}": "Auf {machine} gefundene Agenten",
  "Looking for {agents}…": "Suche nach {agents}…",
  "{found} of {count} agents found on {machine}.":
    "{found} von {count} Agenten auf {machine} gefunden.",
  "Find agents": "Agenten suchen",
  "Installed, not added.": "Installiert, nicht hinzugefügt.",
  "Signed in, not turned on.": "Angemeldet, nicht eingeschaltet.",
  "Installed, not signed in.": "Installiert, nicht angemeldet.",
  "Installed, not turned on.": "Installiert, nicht eingeschaltet.",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "Muse Code kann deinen Code mit Meta teilen, wenn der Contributor-Modus an ist. Prüfe diese Einstellung, bevor du es einschaltest.",
  "Add agent": "Agent hinzufügen",
  "Not found: {agents}.": "Nicht gefunden: {agents}.",
  "No answer from: {agents}.": "Keine Antwort von: {agents}.",
  "Where it looked": "Wo gesucht wurde",
  "{names} and {count} more": "{names} und {count} weitere",
  "Turn on {agent}": "{agent} einschalten",
  "Add {agent}": "{agent} hinzufügen",
  "Sign-in failed. Try again.": "Anmeldung fehlgeschlagen. Versuche es noch einmal.",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "Das ist nicht der ganze Code. Kopiere ihn noch einmal von der Seite: Er hat zwei Teile, verbunden durch #.",
  "Could not copy. Select the text and copy it.":
    "Kopieren nicht möglich. Markiere den Text und kopiere ihn.",
  "Signed in as {account}.": "Angemeldet als {account}.",
  "Signed in.": "Angemeldet.",
  "Plan: {plan}.": "Tarif: {plan}.",
  "Its limits now show under Usage > Limits.": "Die Limits stehen jetzt unter Nutzung > Limits.",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "Führe den Befehl unten einmal in einem Terminal auf {machine} aus. Er öffnet die Seite von Claude im Browser.",
  "A sign-in for this account is in progress in another window.":
    "Eine Anmeldung für dieses Konto läuft in einem anderen Fenster.",
  "Starting Claude Code's sign-in…": "Anmeldung von Claude Code wird gestartet…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "Melde dich auf der geöffneten Seite an. Wenn sie einen Code zeigt, füge ihn hier ein.",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "Die Anmeldeseite von Claude öffnet sich in deinem Browser. Kein Terminal nötig.",
  "Finish in your browser": "Im Browser abschließen",
  "Could not open the page. Copy the link.": "Die Seite ließ sich nicht öffnen. Kopiere den Link.",
  "Open the page again": "Seite noch einmal öffnen",
  "Link copied": "Link kopiert",
  "Copy the link": "Link kopieren",
  "Sign in with Claude": "Mit Claude anmelden",
  "Code from the page": "Code von der Seite",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "Die Claude-Desktop-App hat eine eigene Anmeldung, und sie zählt hier nicht.",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "Eine Anmeldung in WSL oder unter einem anderen Windows-Benutzer zählt ebenfalls nicht.",
  "Show command": "Befehl anzeigen",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "Nach einer Anmeldung im Terminal prüft die App erneut, sobald du zu diesem Fenster zurückkommst.",
  "Add another ChatGPT account": "Weiteres ChatGPT-Konto hinzufügen",
  "More for Codex": "Mehr zu Codex",
  "Not installed: {agents}.": "Nicht installiert: {agents}.",
  "Pi signs in from inside. Type /login once it has opened.":
    "Pi meldet sich von innen an. Gib /login ein, sobald es geöffnet ist.",
  "Sign in to {agent}": "Bei {agent} anmelden",
  "Sign in with ChatGPT": "Mit ChatGPT anmelden",
  "The existing Codex sign-in is used.": "Die vorhandene Codex-Anmeldung wird verwendet.",
  "Use another account": "Anderes Konto verwenden",
  "Uses its own sign-in": "Verwendet eine eigene Anmeldung",
  "Uses the accounts set up in OpenCode": "Verwendet die in OpenCode eingerichteten Konten",
  "Uses the accounts set up in Pi": "Verwendet die in Pi eingerichteten Konten",
  "Uses your ChatGPT plan": "Verwendet deinen ChatGPT-Tarif",
  "Uses your Claude plan": "Verwendet deinen Claude-Tarif",
  "Uses your Cursor plan": "Verwendet deinen Cursor-Tarif",
  "Uses your GitHub Copilot plan": "Verwendet deinen GitHub-Copilot-Tarif",
  "Uses your Google account": "Verwendet dein Google-Konto",
  "Uses your Grok account": "Verwendet dein Grok-Konto",
  "Uses your Meta account": "Verwendet dein Meta-Konto",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "Die Anmeldung von {agent} läuft hier. Die Zeile aktualisiert sich, sobald sie fertig ist.",
  "The sign-in ended before {agent} was signed in. Try again.":
    "Die Anmeldung wurde beendet, bevor {agent} angemeldet war. Versuch es noch einmal.",
  Usage: "Nutzung",
  "Loading usage…": "Nutzung wird geladen…",
  "Signed up in total": "Registrierungen insgesamt",
  "Last 24 hours": "Letzte 24 Stunden",
  "New sign-ups": "Neue Registrierungen",
  "People active": "Aktive Personen",
  "New accounts on Connect": "Neue Konten bei Connect",
  "Accounts seen by Connect": "Von Connect gesehene Konten",
  "Machines linked": "Verknüpfte Rechner",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "Die Registrierungen konnten nicht von Clerk gelesen werden. Angezeigt werden die Zahlen von SpecWithCode Connect.",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "Clerk hat nur einen Teil der Personen in diesen Zeiträumen geliefert. Die Registrierungszahlen sind mindestens so hoch.",
  "Sign-ups per week": "Registrierungen pro Woche",
  "New accounts on Connect per week": "Neue Konten bei Connect pro Woche",
  "Week of {date}: {count}": "Woche ab {date}: {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "Diese Zahlen zählen Personen, die bei SpecWithCode Connect angemeldet sind. Die App sendet keine Nutzungsdaten, daher wird Nutzung ohne Anmeldung nicht gezählt.",
  "As of {time}": "Stand: {time}",
  Downloads: "Downloads",
  "Loading downloads…": "Downloads werden geladen…",
  "Installer downloads could not be read from GitHub.":
    "Die Installer-Downloads konnten nicht von GitHub gelesen werden.",
  "Mac installer": "Mac-Installer",
  "Windows installer": "Windows-Installer",
  "Linux packages": "Linux-Pakete",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "Installer-Downloads, summiert über {count} Releases auf GitHub. Bei Mac zählen neue Installationen. Bei Windows und Linux zählen auch Updates.",
  "Older releases were not counted.": "Ältere Releases wurden nicht mitgezählt.",
  "Installs from npm could not be read.":
    "Die Installationen über npm konnten nicht gelesen werden.",
  "Installs from npm": "Installationen über npm",
  "Machine access settings": "Zugriffseinstellungen der Rechner",
  "{machine} offline": "{machine} offline",
  coordinator: "Koordinator",
  "Link them below to make one project.": "Verknüpfe sie unten zu einem Projekt.",
  "{value}Messages go to Percy. {value2}": "{value}Nachrichten gehen an Percy. {value2}",
  "Show only topics that need you in {project}":
    "Nur Themen zeigen, die dich in {project} brauchen",
  "New topic in {title}": "Neues Thema in {title}",
  Percy: "Percy",
  "Ask again": "Erneut fragen",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "macOS wird gebeten, seine Entwicklertools zu installieren, die Git enthalten. Das ist das Log.",
  "Install Git": "Git installieren",
  "Install and sign in": "Installieren und anmelden",
  "Install {agent} and sign in": "{agent} installieren und anmelden",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "Eine Installation läuft. Warte, bis sie fertig ist, oder schließe ihr Protokoll, um sie zu stoppen.",
  "Installing {agent}. This is its log.": "{agent} wird installiert. Das ist das Log.",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "{agent} wird installiert. Das ist das Log. Die Anmeldung öffnet sich, wenn die Installation fertig ist.",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "Wird installiert. Das Log siehst du unten, die Anmeldung öffnet sich, wenn die Installation fertig ist.",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "Noch nicht installiert. Ein Klick installiert ihn und öffnet dann die Anmeldung.",
  "Not installed. Install Git, then press Check again.":
    "Nicht installiert. Installiere Git und klicke dann auf Erneut prüfen.",
  "Recommended. Agents use Git to track and undo their changes.":
    "Empfohlen. Agenten nutzen Git, um ihre Änderungen zu verfolgen und rückgängig zu machen.",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "Die Installation von {agent} endete mit einem Fehler (Exit-Code {code}). Das Log siehst du unten.",
  "The install of {agent} stopped before it was done. Its log is below.":
    "Die Installation von {agent} wurde abgebrochen, bevor sie fertig war. Das Log siehst du unten.",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "Nicht installiert. Auf dem Mac kommt Git mit den Entwicklertools von Apple. Ohne sie zeigt macOS beim ersten Git-Aufruf eine eigene Aufforderung.",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "Bestätige es im geöffneten macOS-Fenster. Der Download kann ein paar Minuten dauern, und diese Zeile aktualisiert sich, sobald er fertig ist.",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "Die Installation endete mit einem Fehler. Das Log siehst du unten. Klicke dort auf Erneut versuchen oder führe den Befehl in einem Terminal aus.",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "Du möchtest einen anderen Agenten oder einen eigenen Anbieter, etwa Muse Code? Füge ihn jederzeit nach der Einrichtung unter Einstellungen > Anbieter hinzu.",
  "Connect automatically is off.": "Automatisch verbinden ist aus.",
  "SpecWithCode Connect did not answer for it.":
    "SpecWithCode Connect hat für dieses Gerät nicht geantwortet.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "Nicht aufgeführt: {names}. Um eines davon hier zu nutzen, öffne dort Einstellungen > Rechner und erlaube diesem Rechner, dort Arbeit auszuführen.",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "Nicht aufgeführt: {names}. Diese App ist noch nicht mit ihnen verbunden. Melde dich hier mit demselben Konto bei SpecWithCode Connect an oder verbinde sie unter",
  "Settings > Machines": "Einstellungen > Rechner",
  "Connecting over SpecWithCode Connect…": "Verbindung über SpecWithCode Connect …",
  "Not connected to this app yet.": "Noch nicht mit dieser App verbunden.",
  "Removed from this app.": "Aus dieser App entfernt.",
  "SpecWithCode Connect cannot be reached right now.":
    "SpecWithCode Connect ist gerade nicht erreichbar.",
  "Could not connect over SpecWithCode Connect.":
    "Verbindung über SpecWithCode Connect fehlgeschlagen.",
  "SpecWithCode Connect took it, but it was not added here.":
    "SpecWithCode Connect hat ihn angenommen, aber er wurde hier nicht hinzugefügt.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "Nicht aufgeführt: {names}. Um eines davon hier zu nutzen, öffne dort Einstellungen > Rechner und erlaube {machine}, dort Arbeit auszuführen.",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "Dieser Rechner ist nur über SpecWithCode Connect erreichbar, und das Connect-Konto dieser App listet ihn noch nicht. Melde dich hier mit demselben Konto bei SpecWithCode Connect an, warte kurz und drücke dann erneut auf Verbinden.",
  "1 chosen project (could not read this machine's projects)":
    "1 ausgewähltes Projekt (Projekte dieses Rechners konnten nicht gelesen werden)",
  "1 more machine": "1 weiterer Rechner",
  "1 running thread": "1 laufender Thread",
  "1 running thread stops at {time}": "1 laufender Thread stoppt um {time}",
  "Active until {time}": "Aktiv bis {time}",
  "Add {machineLabel}": "{machineLabel} hinzufügen",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "{machineLabel} hinzugefügt. Wähle nach dem Aktualisieren auf dieser Zeile „Erlauben“.",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "Kopiert nach jedem Turn die Threads dieses Rechners, auch bestehende, auf deine anderen Rechner mit demselben Projekt, damit jeder von ihnen weitermachen kann. Verbraucht etwas mehr Tokens.",
  "After you left with Away. Ask shows one button to bring it back.":
    "Nachdem du mit „Abwesend“ gegangen bist. „Fragen“ zeigt einen Button, um die Arbeit zurückzuholen.",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "Dieser Rechner hat noch nicht bestätigt, dass das Zuklappen nichts verschiebt. Ein anderer Rechner könnte einen Thread noch fortsetzen, wenn dieser hier nicht mehr antwortet. Diese Kopie pausiert, wenn das passieren kann.",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "Auf {machine} läuft vielleicht noch eine ältere Version, die einen Thread fortsetzt, wenn dieser Rechner nicht mehr antwortet. Bis {machine} das bestätigt, pausiert ein solcher Thread hier. Aktualisiere {machine}, um das zu beenden.",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "Agents auf {hereLabel} dürfen Arbeit auf {thereLabel} starten",
  "All sign-ins": "Alle Anmeldungen",
  "All sign-ins on this machine": "Alle Anmeldungen auf diesem Rechner",
  Allow: "Erlauben",
  "Allow all projects": "Alle Projekte erlauben",
  "Allow another machine": "Anderen Rechner erlauben",
  "Allowing them needs Manage access on this machine.":
    "Sie zu erlauben erfordert Zugriffsverwaltung auf diesem Rechner.",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "Schon mit ihm verbunden? Öffne {link} und wähle auf seiner Karte „Hinzufügen“. Du musst nichts kopieren. Sonst folge diesen Schritten:",
  "Away target": "Ziel bei Abwesenheit",
  "Can manage routines": "Darf Routinen verwalten",
  "Cannot manage routines": "Darf keine Routinen verwalten",
  "Changing this needs Manage access on this machine.":
    "Um das zu ändern, brauchst du Zugriffsverwaltung auf diesem Rechner.",
  "Checking your SpecWithCode Connect sign-in…":
    "Deine Anmeldung bei SpecWithCode Connect wird geprüft…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "Wähle oben auf seiner Karte „Erlauben“, in der Zeile darüber, dass Agents von hier Arbeit auf ihm starten.",
  Chosen: "Ausgewählt",
  "Chosen projects": "Ausgewählte Projekte",
  "Connection details": "Verbindungsdetails",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "Verbindet diese App mit deinen Rechnern, die antworten, damit ihre Projekte hier erscheinen. Aus: Du verbindest jeden selbst. Ändert keine Berechtigungen. Nur auf diesem Gerät.",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "{label} konnte nicht über SpecWithCode Connect geöffnet werden. Prüfe, ob er online ist, und wähle ihn dann erneut.",
  "Could not read this machine's projects. The grant keeps its choices.":
    "Die Projekte dieses Rechners konnten nicht gelesen werden. Die Freigabe behält ihre Auswahl.",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "Jeder andere Rechner, den diese App kennt, steht schon unter „Wer hier Arbeit ausführen darf“ in Einstellungen > Rechner. Dort kannst du ihn ändern, widerrufen oder wiederherstellen.",
  "Expired: that machine must allow workers here again":
    "Abgelaufen: Dieser Rechner muss Worker von hier erneut erlauben",
  Filter: "Filter",
  "Filter: {label}": "Filter: {label}",
  "Its app sees this machine": "Seine App sieht diesen Rechner",
  "Its work may use any sign-in on this machine.":
    "Seine Arbeit darf jede Anmeldung auf diesem Rechner nutzen.",
  "Its work may use no sign-in here, so every launch is refused.":
    "Seine Arbeit darf hier keine Anmeldung nutzen, daher wird jeder Start abgelehnt.",
  Lasts: "Gültig",
  "Let another of your machines run work here":
    "Einen anderen deiner Rechner hier Arbeit ausführen lassen",
  "Let {machine} manage scheduled routines": "{machine} geplante Routinen verwalten lassen",
  Limits: "Limits",
  "Linked projects": "Verknüpfte Projekte",
  "Linked to it": "Mit ihm verknüpft",
  "Looking for your other machines…": "Deine anderen Rechner werden gesucht…",
  "Make pairing link": "Kopplungslink erstellen",
  "Most access for agents from {hereLabel}": "Höchster Zugriff für Agents von {hereLabel}",
  "Most its work may do": "Höchstens, was seine Arbeit darf",
  "My machine": "Mein Rechner",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "Antwortet nicht mehr. Wenn er gelöscht oder neu installiert wurde, entferne ihn hier; eine frische Installation tritt als neuer Rechner bei.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "Noch kein Rechner zur Auswahl. Dieser Build hat kein SpecWithCode Connect, daher tritt ein Rechner mit einem Code oder einer Beitrittszeile bei: Öffne unten „Anderes Konto oder kein Connect“.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "Noch kein Rechner zur Auswahl. Dieser Build hat kein SpecWithCode Connect, daher tritt ein Rechner mit einem Code oder einer Beitrittszeile bei: Öffne Einstellungen > Rechner, dann „Anderes Konto oder kein Connect“.",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "Kein anderer Rechner darf hier Arbeit starten. Um einen zu erlauben, wähle oben auf seiner Karte „Erlauben“, in der Zeile, die sagt, dass seine Agents Arbeit auf diesem Rechner starten dürfen.",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Noch ist kein anderer Rechner in deinem SpecWithCode-Connect-Konto. Installiere SpecWithCode auf dem anderen Rechner und melde dich dort mit diesem Konto bei SpecWithCode Connect an. Dann erscheint er hier.",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Noch ist kein anderer Rechner bei {account} angemeldet. Installiere SpecWithCode auf dem anderen Rechner und melde dich dort mit diesem Konto bei SpecWithCode Connect an. Dann erscheint er hier.",
  "No project folder (chats)": "Kein Projektordner (Chats)",
  "No projects": "Keine Projekte",
  "No projects allowed": "Keine Projekte erlaubt",
  "No sign-ins": "Keine Anmeldungen",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "Noch keine Anmeldungen auf diesem Rechner. Füge eine unter Einstellungen > Anbieter hinzu.",
  "No sign-ins: every launch is refused": "Keine Anmeldungen: Jeder Start wird abgelehnt",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Konnte nicht geprüft werden. Um die Projekte dieses Rechners von {machineLabel} aus zu öffnen, erstelle hier einen einmaligen Link und öffne ihn dort.",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Nein. Um die Projekte dieses Rechners von {machineLabel} aus zu öffnen, erstelle hier einen einmaligen Link und öffne ihn dort.",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "Ja. {machineLabel} führt diesen Rechner bereits auf; öffne ihn dort unter Einstellungen > Rechner.",
  "Not set up yet.": "Noch nicht eingerichtet.",
  "Nothing allowed yet: tick a project or pick All projects":
    "Noch nichts erlaubt: Hake ein Projekt an oder wähle „Alle Projekte“",
  "Nothing matches.": "Nichts passt.",
  "Nothing to choose on this machine yet.": "Auf diesem Rechner gibt es noch nichts zur Auswahl.",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "Aus: Agents auf {machine} dürfen hier Arbeit starten, aber keine geplanten Routinen auf diesem Rechner erstellen, ändern, ausführen oder löschen. Schalte es ein, wenn {machine} hier wiederkehrende Arbeit einrichten soll.",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "Auf {coordinatorLabel} können Agents diesen Rechner jetzt wählen. Lass SpecWithCode hier geöffnet; solange dieser Rechner schläft oder die App geschlossen ist, wird er dort als nicht antwortend angezeigt. Zum Beenden wähle „Widerrufen“ unter „Wer hier Arbeit ausführen darf“ in Einstellungen > Rechner.",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "An: Agents auf {machine} dürfen geplante Routinen auf diesem Rechner erstellen, ändern, ausführen und löschen, in den Projekten, die er nutzen darf. Schalte es aus, damit sie hier Arbeit starten, die Zeitpläne aber in Ruhe lassen.",
  "Opening {label} through SpecWithCode Connect…":
    "{label} wird über SpecWithCode Connect geöffnet…",
  "Pick the machine whose agents may start work here.":
    "Wähle den Rechner, dessen Agents hier Arbeit starten dürfen.",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "Wähle den Rechner, dessen Agents hier Arbeit starten dürfen. Rechner in deinem SpecWithCode-Connect-Konto erscheinen von selbst.",
  "Projects linked to {machine} (could not read this machine's projects)":
    "Mit {machine} verknüpfte Projekte (Projekte dieses Rechners konnten nicht gelesen werden)",
  "Projects linked to {machine} (none yet)": "Mit {machine} verknüpfte Projekte (noch keine)",
  "Projects linked to {machine}: {projects}": "Mit {machine} verknüpfte Projekte: {projects}",
  "Projects {machine} may use": "Projekte, die {machine} nutzen darf",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "Lehnt neue Arbeit sofort ab. Threads, die er hier gestartet hat, stoppen nach 2 Minuten; ihre Worktrees und Änderungen bleiben.",
  "Search sign-ins": "Anmeldungen suchen",
  Secrets: "Secrets",
  "Set when it first starts work": "Wird festgelegt, wenn er zum ersten Mal Arbeit startet",
  Shared: "Geteilt",
  "Show the switch": "Schalter anzeigen",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "Melde dich auf diesem Rechner bei SpecWithCode Connect an. Deine anderen Rechner mit demselben Konto erscheinen dann hier.",
  "Sign-ins": "Anmeldungen",
  "Sign-ins {machine} may use": "Anmeldungen, die {machine} nutzen darf",
  Skip: "Überspringen",
  "Someone else's machine": "Rechner einer anderen Person",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "SpecWithCode Connect ist gerade nicht erreichbar, daher können deine Rechner nicht aufgelistet werden. Prüfe die Internetverbindung dieses Rechners und wähle dann „Erneut prüfen“.",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "SpecWithCode Connect ist auf diesem Rechner aus, daher können deine anderen Rechner ihn nicht erreichen. Schalte SpecWithCode Connect in Einstellungen > Rechner ein und wähle dann „Erlauben“.",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "Das Höchste, was ein Thread, den {machine} hier startet, ohne Nachfrage tun darf. Ein Thread kann mit weniger laufen, nie mit mehr. Wird auf {machine} auf der Karte dieses Rechners gewählt; ändere es dort.",
  "The same choice as in a chat.": "Dieselbe Auswahl wie in einem Chat.",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "Diese Rechner sind wie dieser bei {account} angemeldet. Wähle, wessen Agents hier Arbeit starten dürfen.",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "Dieser Rechner hat noch keine Projekte. Füge hier einen Projektordner hinzu oder übergib ihm ein Projekt und hake es dann an.",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "Bis du es hier oder auf {coordinatorLabel} beendest. Nach „Erlauben“ zeigt diese Karte, ob es sich selbst verlängert oder an einem Datum endet.",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "Bis du es hier oder auf {coordinatorLabel} beendest. Es verlängert sich selbst.",
  "Until you stop it, here or on that machine.":
    "Bis du es beendest, hier oder auf diesem Rechner.",
  "When this machine wakes": "Wenn dieser Rechner aufwacht",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "Wohin „Abwesend“ deine Threads, Routinen und Koordinatoren schickt, wenn du diesen Rechner verlässt.",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "Wohin „Abwesend“ deine Threads, Routinen und Koordinatoren schickt, wenn du diesen Rechner verlässt. Das Zuklappen verschiebt nichts.",
  "Who is it for": "Für wen ist er",
  "Whose machine {machine} is": "Wem {machine} gehört",
  "Work from {machine}": "Arbeit von {machine}",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "Arbeit, die {machine} hier startet, darf selbst Arbeit auf einem weiteren Rechner starten, aber nicht weiter. Sie kann nie zu {machine} zurückführen.",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "Arbeit, die {machine} hier startet, darf selbst Arbeit auf {count} weiteren Rechnern starten, aber nicht weiter. Sie kann nie zu {machine} zurückführen.",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "Arbeit, die {machine} hier startet, bleibt hier: Sie kann von diesem Rechner aus keine Arbeit auf einem anderen Rechner starten.",
  "archived, uncheck to remove": "archiviert, zum Entfernen abhaken",
  "automated, uncheck to remove": "automatisiert, zum Entfernen abhaken",
  "checking…": "wird geprüft…",
  "folder for chats, uncheck to remove": "Ordner für Chats, zum Entfernen abhaken",
  "not answering right now": "antwortet gerade nicht",
  "not connected in this app": "in dieser App nicht verbunden",
  "not signed in": "nicht angemeldet",
  online: "online",
  "renews automatically": "verlängert sich automatisch",
  "until {date}": "bis {date}",
  "up to {access}": "bis zu {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "{count} ausgewählte Projekte (Projekte dieses Rechners konnten nicht gelesen werden)",
  "{count} more machines": "{count} weitere Rechner",
  "{count} running threads": "{count} laufende Threads",
  "{count} running threads stop at {time}": "{count} laufende Threads stoppen um {time}",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} legt es fest, wenn er das nächste Mal hier Arbeit startet. Es ist das Höchste, was ein Thread, den er hier startet, ohne Nachfrage tun darf.",
  "{title} (archived)": "{title} (archiviert)",
  "{title} (automated)": "{title} (automatisiert)",
  "This window is signed out": "Dieses Fenster ist abgemeldet",
  "Quit and reopen the app to sign in again.":
    "Beende die App und öffne sie erneut, um dich wieder anzumelden.",
  "SpecWithCode on this machine stopped answering":
    "SpecWithCode auf diesem Rechner antwortet nicht mehr",
  "Quit and reopen the app to continue.": "Beende die App und öffne sie erneut, um weiterzumachen.",
  "SpecWithCode on this machine is busy": "SpecWithCode auf diesem Rechner ist ausgelastet",
  "You can send once it catches up. Your draft stays here.":
    "Du kannst senden, sobald es aufgeholt hat. Dein Entwurf bleibt hier.",
  "Catching up…": "Holt auf…",
  "Signed out of {machine}": "Von {machine} abgemeldet",
  "Signed out of this host": "Von diesem Host abgemeldet",
  "Reload the page to sign in again.": "Lade die Seite neu, um dich wieder anzumelden.",
  "Connecting to {machine}…": "Verbinde mit {machine}…",
  "Connecting to this host…": "Verbinde mit diesem Host…",
  "This device is offline": "Dieses Gerät ist offline",
  "Nothing is sent until it is back online. Your draft stays here.":
    "Nichts wird gesendet, bis es wieder online ist. Dein Entwurf bleibt hier.",
  "{machine} is offline": "{machine} ist offline",
  "This host is offline": "Dieser Host ist offline",
  "Reconnecting…": "Verbinde neu…",
  "This page shows the copy synced here, read-only.":
    "Diese Seite zeigt die hier synchronisierte Kopie, schreibgeschützt.",
  "Never synced on this device.": "Auf diesem Gerät nie synchronisiert.",
  "Last synced {age}.": "Zuletzt synchronisiert {age}.",
  "Synced just now.": "Gerade eben synchronisiert.",
  "Hide details": "Details ausblenden",
  connected: "verbunden",
  "Last viewed machine not listed": "Zuletzt angesehener Rechner nicht aufgeführt",
  "Viewing {machine}. Choose a machine to view":
    "Ansicht von {machine}. Wähle einen Rechner zum Ansehen",
  "{machine}: this project's machines": "{machine}: die Rechner dieses Projekts",
  "Nothing is sent to another machine.": "Nichts wird an einen anderen Rechner gesendet.",
  "Your draft stays here until it reconnects.":
    "Dein Entwurf bleibt hier, bis die Verbindung wieder steht.",
  "You can start these once it reconnects.":
    "Du kannst sie starten, sobald die Verbindung wieder steht.",
  "If this does not clear, reload the page.": "Wenn das so bleibt, lade die Seite neu.",
  "You can start these once it catches up.": "Du kannst sie starten, sobald es aufgeholt hat.",
  Connecting: "Verbinde",
  Disconnected: "Getrennt",
  "Signed out": "Abgemeldet",
  "Get {tool}": "{tool} holen",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "Empfohlen. SpecWeave läuft mit Node.js, und viele Agenten-Tools brauchen es.",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "Veröffentlicht Projekte auf GitHub und öffnet Pull Requests aus der App.",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "Installiert. Melde dich mit gh auth login bei GitHub an, wenn du veröffentlichen möchtest.",
  "Installing. Its log is below.": "Wird installiert. Das Log siehst du unten.",
  "The install ended with an error. Its log is below.":
    "Die Installation endete mit einem Fehler. Das Log siehst du unten.",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "Nicht installiert. Ein Klick installiert es mit winget, und Windows fragt nach deiner Erlaubnis.",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "Nicht installiert. Lade Git for Windows herunter, installiere es und klicke dann auf Erneut prüfen.",
  "Not installed. Run this command in a terminal, then press Check again.":
    "Nicht installiert. Führe diesen Befehl in einem Terminal aus und klicke dann auf Erneut prüfen.",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "Nicht installiert. Installiere Git mit dem Paketmanager deines Systems und klicke dann auf Erneut prüfen.",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "Nicht installiert. Ein Klick installiert Node.js 22 im eigenen Ordner von SpecWithCode, ohne Admin-Passwort. Ein Node.js, das du später selbst installierst, hat weiterhin Vorrang.",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "Nicht installiert. Ein Klick installiert es im eigenen Ordner von SpecWithCode, ohne Admin-Passwort.",
  "Not installed. Get it from its own site, then press Check again.":
    "Nicht installiert. Hol es dir von der eigenen Website und klicke dann auf Erneut prüfen.",
  "Install {tool}": "{tool} installieren",
  "Git, Node.js and GitHub CLI are ready.": "Git, Node.js und GitHub CLI sind bereit.",
  "Git and Node.js are ready.": "Git und Node.js sind bereit.",
  "Optional, for publishing to GitHub: GitHub CLI":
    "Optional, zum Veröffentlichen auf GitHub: GitHub CLI",
  "Install log": "Installationslog",
  "Starting…": "Wird gestartet…",
  "Install {tool} on {machine}": "{tool} auf {machine} installieren",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "SpecWeave läuft mit Node.js. Sobald es installiert ist, richte SpecWeave erneut ein.",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "Ein neues Projekt ist ein Git-Repository. Sobald Git installiert ist, erstelle es erneut.",
  "Publishing to GitHub uses the GitHub CLI.":
    "Das Veröffentlichen auf GitHub nutzt die GitHub CLI.",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "Auf diesem Rechner läuft eine ältere SpecWithCode-Version, die es nicht installieren kann. Aktualisiere SpecWithCode dort oder installiere es selbst.",
  "{tool} is already on this machine.": "{tool} ist bereits auf diesem Rechner.",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "Nicht installiert. Führe diesen Befehl in einem Terminal auf diesem Mac aus und klicke dann auf Erneut prüfen.",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "Nicht installiert. Hol es von seiner eigenen Website oder bitte jemanden, der diesen Rechner verwalten darf, es hier zu installieren.",
  "Browse…": "Durchsuchen…",
  "Add to this machine…": "Zu diesem Rechner hinzufügen…",
  "Agent status": "Agentenstatus",
  "Last time it was not signed in.": "Beim letzten Mal war er nicht angemeldet.",
  "Last time it was signed in as {account}.": "Beim letzten Mal war er als {account} angemeldet.",
  "Last time it was signed in.": "Beim letzten Mal war er angemeldet.",
  "Not signed in": "Nicht angemeldet",
  "Sign in with {account}": "Mit {account} anmelden",
  "Switch account": "Konto wechseln",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "Dies ist die Anmeldung der Codex-Befehlszeile auf diesem Rechner. Die Codex-App meldet sich getrennt an, ein Kontowechsel dort ändert hier also nichts.",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "Nutzt du in der Codex-App ein anderes ChatGPT-Konto? Sie meldet sich getrennt an. Wechsle das Konto, um es hier zu nutzen.",
  "Turn it on to use it in chat.": "Schalte ihn ein, um ihn im Chat zu verwenden.",
  "On other machines": "Auf anderen Rechnern",
  "Reviewed by {model}": "Geprüft von {model}",
  "Reviewed by {model} at {commit}": "Geprüft von {model} bei {commit}",
  ship: "freigabebereit",
  "fix first": "erst beheben",
  "same family as the author": "gleiche Modellfamilie wie der Autor",
  "Review by another model family required": "Prüfung durch eine andere Modellfamilie erforderlich",
  "{family} review required": "{family}-Prüfung erforderlich",
  "Reviewed, model not recorded": "Geprüft, Modell nicht erfasst",
  "Stopped {time}. New work is refused": "Gestoppt {time}. Neue Arbeit wird abgelehnt",
  "Stopped. New work is refused": "Gestoppt. Neue Arbeit wird abgelehnt",
  "Time limit ended {time}. New work is refused":
    "Zeitlimit endete {time}. Neue Arbeit wird abgelehnt",
  "Until {date}": "Bis {date}",
  "Until I stop it": "Bis ich es stoppe",
  "Allow for": "Erlauben für",
  "1 hour": "1 Stunde",
  "1 day": "1 Tag",
  "1 week": "1 Woche",
  "Allow {machine} again for": "{machine} erneut erlauben für",
  "How long {machine} may start work here": "Wie lange {machine} hier Arbeit starten darf",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "GitHub Copilot CLI läuft mit Node.js. Melde dich nach der Installation erneut an.",
  "Plans and tracks work in SpecWeave projects.":
    "Plant und verfolgt die Arbeit in SpecWeave-Projekten.",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "Empfohlen. Plant und verfolgt die Arbeit in SpecWeave-Projekten.",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "Version {version} ist älter, als SpecWeave und Copilot brauchen (Node.js 20 oder neuer). Aktualisiere es dort, wo du es installiert hast.",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "Version {version} ist älter, als SpecWithCode braucht. Aktualisiere es dort, wo du es installiert hast.",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "Die Kopie von SpecWithCode hat Version {version}. Ein Klick ersetzt sie durch die Version, die dieses Release nutzt.",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "Nicht installiert. Ein Klick installiert es mit Node.js im eigenen Ordner von SpecWithCode, ohne Admin-Passwort.",
  "Update {tool}": "{tool} aktualisieren",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "Nach dem Update auf {version} prüft SpecWithCode diese erneut, sobald auf diesem Rechner keine Arbeit läuft.",
  "After the update to {version}, an install did not finish: {detail}":
    "Nach dem Update auf {version} wurde eine Installation nicht abgeschlossen: {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "Nach dem Update auf {version} hat SpecWithCode {tools} installiert.",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git, Node.js, SpecWeave und GitHub CLI sind bereit.",
  "Git, Node.js and SpecWeave are ready.": "Git, Node.js und SpecWeave sind bereit.",
  "{count} tools are missing or out of date on this machine.":
    "{count} Tools fehlen oder sind veraltet auf diesem Rechner.",
  "Install everything missing": "Alles Fehlende installieren",
  "GitHub Copilot in VS Code": "GitHub Copilot in VS Code",
  "GitHub CLI signed in as {account} on {host}": "GitHub CLI angemeldet als {account} auf {host}",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "Copilot CLI hat eine eigene Anmeldung. Melde dich einmal mit demselben Konto an; der Code geht an {host}.",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "Copilot CLI hat eine eigene Anmeldung, und SpecWithCode kopiert nie die einer anderen App. Melde dich einmal mit demselben Konto an.",
  "Machine basics": "Grundausstattung des Rechners",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "Die Kopie von SpecWithCode hat Version {version}, älter als die dieses Releases.",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "Werkzeuge bleiben auf jedem Rechner und werden nicht kopiert. {machineName} braucht noch einige, bevor Agenten dort an diesem Projekt arbeiten können.",
  Other: "Sonstige",
  Total: "Gesamt",
  "Remove chart": "Diagramm entfernen",
  "This chart's range is not valid.": "Der Bereich dieses Diagramms ist ungültig.",
  "This chart has no numbers to draw.": "Dieses Diagramm hat keine Zahlen zum Zeichnen.",
  "This sheet could not be read.": "Diese Tabelle konnte nicht gelesen werden.",
  "The chart could not be saved.": "Das Diagramm konnte nicht gespeichert werden.",
  "Formula bar": "Formelleiste",
  "Select the cells to chart first.": "Wähle zuerst die Zellen für das Diagramm aus.",
  "Insert chart": "Diagramm einfügen",
  "Chart type": "Diagrammtyp",
  Bar: "Balken",
  Line: "Linie",
  Donut: "Ring",
  "Chart title": "Diagrammtitel",
  "Add chart": "Diagramm hinzufügen",
  "Showing the first {rows} rows and {columns} columns.":
    "Die ersten {rows} Zeilen und {columns} Spalten werden angezeigt.",
  "Sheet tabs": "Tabellenblätter",
  "This sheet is too large to open here.": "Diese Tabelle ist zu groß, um sie hier zu öffnen.",
  Sheet: "Tabelle",
  "Can’t reach it · retrying": "Nicht erreichbar · neuer Versuch",
  "Chats and projects not counted": "Chats und Projekte nicht gezählt",
  "Nothing running": "Nichts läuft",
  "update available": "Update verfügbar",
  current: "aktuell",
  "{version} is available": "{version} ist verfügbar",
  "still reading {machines}": "{machines} wird noch gelesen",
  "catching up": "wird aktualisiert",
  connecting: "verbindet sich",
  "not reachable": "nicht erreichbar",
  "unable to connect": "kann keine Verbindung herstellen",
  extra: "zusätzlich",
  "Reconnecting to {machine}…": "Verbinde neu mit {machine}…",
  "Catching up with {machine}…": "Gleiche mit {machine} ab…",
  "{machine} isn't answering": "{machine} antwortet nicht",
  "Can't reach {machine}": "{machine} ist nicht erreichbar",
  "This device has no network": "Dieses Gerät hat kein Netzwerk",
  "Connection to {machine} failed": "Verbindung zu {machine} fehlgeschlagen",
  "{machine} is not connected": "{machine} ist nicht verbunden",
  "{machine} needs an app update": "{machine} braucht ein App-Update",
  "{machine} is connected": "{machine} ist verbunden",
  "Not answering": "Antwortet nicht",
  "No network": "Kein Netzwerk",
  "Retrying by itself": "Versucht es selbst erneut",
  "Reconnects when the network is back": "Verbindet sich neu, sobald das Netzwerk zurück ist",
  "Last answered just now": "Zuletzt gerade eben geantwortet",
  "Last answered {age} ago": "Zuletzt vor {age} geantwortet",
  "Reconnecting to this host…": "Verbinde neu mit diesem Host…",
  "This host isn't answering": "Dieser Host antwortet nicht",
  "Can't reach this host": "Dieser Host ist nicht erreichbar",
  "Some machines can't be reached": "Einige Rechner sind nicht erreichbar",
  "not answering": "antwortet nicht",
  reconnecting: "verbindet sich neu",
  "This host is connected": "Dieser Host ist verbunden",
  "Catching up with this host…": "Gleiche mit diesem Host ab…",
  "Connection to this host failed": "Verbindung zu diesem Host fehlgeschlagen",
  "This host is not connected": "Dieser Host ist nicht verbunden",
  "Installed, matches this app ({version}).": "Installiert, passt zu dieser App ({version}).",
  "Installed, version {version}; this app is {appVersion}.":
    "Installiert, Version {version}; diese App ist {appVersion}.",
  "Installed.": "Installiert.",
  "Installed, but it runs another copy of the app at {path}.":
    "Installiert, startet aber eine andere Kopie der App unter {path}.",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "Der Befehl zeigt auf eine Kopie der App, die es nicht mehr gibt ({path}). Reparieren lässt ihn auf diese App zeigen.",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} stammt aus der Befehlszeilen-Installation von SpecWithCode, die ihn aktuell hält. Die App lässt ihn, wie er ist.",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "Unter {path} liegt bereits etwas anderes. Die App ersetzt es nicht; verschieben Sie es, um dort den Befehl der App zu installieren.",
  "Not installed.": "Nicht installiert.",
  "Open a new terminal window to use it.":
    "Öffnen Sie ein neues Terminalfenster, um ihn zu nutzen.",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "{folder} ist noch nicht im PATH Ihres Terminals, ein neues Terminal findet den Befehl also nicht.",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "Die App konnte den PATH Ihres Terminals nicht lesen. Meldet ein neues Terminal command not found, fügen Sie diese Zeile hinzu.",
  "Add it to {file}": "Zu {file} hinzufügen",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "Fügt nur diese Zeile hinzu, markiert als von SpecWithCode. Entfernen nimmt sie wieder heraus.",
  "Added to {file}. Open a new terminal window to use it.":
    "Zu {file} hinzugefügt. Öffnen Sie ein neues Terminalfenster.",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "Der Befehl specwithcode ist diese App, bedient aus einem Terminal: dieselbe Version, im Gespräch mit der bereits laufenden App. Er ist keine zweite Kopie und braucht keine eigene Anmeldung. Nutzen Sie ihn über SSH, auf einem Rechner ohne Bildschirm oder in Skripten und Agenten.",
  "What is this?": "Was ist das?",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "Die Installation schreibt {path}, das den Befehl in der App startet, und fügt {folder} Ihrem Benutzer-PATH hinzu. Kein Administratorkennwort.",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "Die Installation legt {path} an, einen Link auf den Befehl in der App. Sonst ändert sich nichts, ein Administratorkennwort ist nicht nötig.",
  "Install command-line tool": "Befehlszeilen-Tool installieren",
  "Use this copy": "Diese Kopie verwenden",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "Ein anderes specwithcode unter {path} steht in Ihrem PATH weiter vorn, ein Terminal startet also dieses. Die App hat es nicht geändert.",
  "Command line": "Befehlszeile",
  "A development build has no command to install.":
    "Ein Entwicklungs-Build hat keinen Befehl zum Installieren.",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "Diese Kopie der App läuft von einem Disk-Image oder aus einem temporären Ordner. Verschieben Sie SpecWithCode zuerst in Programme und öffnen Sie es dort.",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "In dieser Kopie der App fehlt der Befehl specwithcode. Installieren Sie die App neu.",
  "Add to PATH": "Zu PATH hinzufügen",
  "permission denied": "keine Berechtigung",
  "not found": "nicht gefunden",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "Während die App arbeitete, hat sich {path} geändert, daher wurde nichts ersetzt. Prüfen Sie es und versuchen Sie es erneut.",
  "The app does not know this shell's startup file. Add the line yourself.":
    "Die App kennt die Startdatei dieser Shell nicht. Fügen Sie die Zeile selbst hinzu.",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} existiert bereits und wurde nicht geändert. Fügen Sie die Zeile selbst hinzu.",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "{path} konnte nicht vollständig gelesen werden, daher hat die App sie nicht geändert. Fügen Sie die Zeile selbst hinzu.",
  "Could not change {path} ({error}). Add the line yourself.":
    "{path} konnte nicht geändert werden ({error}). Fügen Sie die Zeile selbst hinzu.",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "Der Befehl wurde entfernt, aber die Zeile in {path} konnte nicht entfernt werden ({error}). Löschen Sie die mit Added by SpecWithCode markierte Zeile selbst.",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "Der Befehl wurde entfernt, aber {folder} steht noch in Ihrem Benutzer-PATH. Entfernen Sie ihn selbst unter Umgebungsvariablen.",
  "Could not read your user PATH.": "Ihr Benutzer-PATH konnte nicht gelesen werden.",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "Ihr Benutzer-PATH konnte nicht aktualisiert werden. Fügen Sie {folder} selbst hinzu.",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "Ihr Benutzer-PATH hat sich geändert, während die App ihn aktualisierte. Nichts wurde geändert; versuchen Sie es erneut.",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "Der Pfad des AppImage lässt sich nicht in den Befehl schreiben. Verschieben Sie das AppImage in einen einfacheren Ordner und öffnen Sie es dort.",
  "Could not write {path} ({error}).": "{path} konnte nicht geschrieben werden ({error}).",
  "until you stop it": "bis du es beendest",
  "renews by itself": "erneuert sich selbst",
  "{from} can now start work on {to}": "{from} kann jetzt Arbeit auf {to} starten",
  "Could not allow {machine}": "{machine} konnte nicht zugelassen werden",
  "1 running thread stops at {time}.": "1 laufender Thread stoppt um {time}.",
  "{count} running threads stop at {time}.": "{count} laufende Threads stoppen um {time}.",
  "Its access ran out {date}.": "Der Zugriff ist am {date} abgelaufen.",
  "Its access ran out.": "Der Zugriff ist abgelaufen.",
  "Time limit ended {date}.": "Zeitlimit endete am {date}.",
  "Stopped {date}.": "Am {date} gestoppt.",
  "Stopped.": "Gestoppt.",
  "{there} stopped it.": "{there} hat es gestoppt.",
  "{there} has not allowed it yet.": "{there} hat es noch nicht erlaubt.",
  "Allow…": "Erlauben…",
  "Set up…": "Einrichten…",
  "Change…": "Ändern…",
  "Allow {there} to start work here for": "{there} erlauben, hier Arbeit zu starten, für",
  "More for {machine}": "Mehr für {machine}",
  "Hide connection details": "Verbindungsdetails ausblenden",
  "Let {thereLabel} start work here": "{thereLabel} hier Arbeit starten lassen",
  "Allow {there} to start work here": "{there} erlauben, hier Arbeit zu starten",
  "Stop {there} starting work here": "{there} stoppen, hier Arbeit zu starten",
  "Allow {there} again to start work here": "{there} wieder erlauben, hier Arbeit zu starten",
  Advisor: "Berater",
  "Let threads ask a stronger model": "Threads ein stärkeres Modell fragen lassen",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "Ein Thread kann ein stärkeres Modell bitten, seinen Ansatz zu prüfen, und arbeitet dann weiter. Jede Konsultation verbraucht Nutzung des Beratermodells.",
  advisor: "Berater",
  "Advisor model": "Beratermodell",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "Claudes eigener Berater kann das eigene Modell des Threads sein. Eine Zusammenfassung geht immer an ein anderes Modell, das nächste der Reihenfolge.",
  "advisor model": "Beratermodell",
  "Use the default advisor order": "Standardreihenfolge der Berater verwenden",
  "The Complex track": "Der Complex-Track",
  "Advisor: {model}": "Advisor: {model}",
  "Advisor: {model}, same model as this thread":
    "Advisor: {model}, dasselbe Modell wie dieser Thread",
  "Past {limit} tokens: {model}": "Ab {limit} Tokens: {model}",
  "No model can advise this thread right now.": "Gerade kann kein Modell diesen Thread beraten.",
  "Claude's own advisor setting answered here: {model}":
    "Hier hat Claudes eigene Advisor-Einstellung geantwortet: {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "In Claude-Threads liest Claudes eingebauter Berater bei jeder Konsultation die ganze Unterhaltung. Ein Fable-Berater wird über Claude-Nutzungsguthaben abgerechnet.",
  "Claude's own advisor": "Claudes eigener Berater",
  "Context limit for Claude's advisor": "Kontextgrenze für Claudes Berater",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "Ab so vielen Token Kontext schickt ein Claude-Thread stattdessen die begrenzte Zusammenfassung.",
  "context limit": "Kontextgrenze",
  tokens: "Token",
  "Consults per run": "Konsultationen pro Lauf",
  "Further consults in the same run are refused.":
    "Weitere Konsultationen im selben Lauf werden abgelehnt.",
  "consults per run": "Konsultationen pro Lauf",
  "Brief size": "Größe der Zusammenfassung",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "Das Maximum, das eine Konsultation an den Berater schickt. Ältere Aktivität fällt zuerst weg.",
  "brief size": "Größe der Zusammenfassung",
  "Asking the advisor": "Berater wird gefragt",
  "Asked the advisor": "Berater gefragt",
  "Did not ask the advisor": "Berater nicht gefragt",
  "The advisor gave no advice": "Der Berater gab keinen Rat",
  "Advisor unavailable": "Berater nicht verfügbar",
  "Claude built-in": "In Claude integriert",
  "The advisor is still working. Its advice arrives as a new message.":
    "Der Berater arbeitet noch. Sein Rat kommt als neue Nachricht.",
  "Still working": "Arbeitet noch",
  "{count} left this run": "Noch {count} in diesem Lauf",
  "Advice applied (hidden by Claude)": "Rat übernommen (von Claude ausgeblendet)",
  "Advisor consult": "Beraterkonsultation",
  "Follow project (on)": "Wie im Projekt (an)",
  "Follow project (off)": "Wie im Projekt (aus)",
  "Lets this thread ask a stronger model to check its work.":
    "Erlaubt diesem Thread, ein stärkeres Modell um eine Prüfung seiner Arbeit zu bitten.",
  "Has a model from another family review this thread's work when its feature is finished.":
    "Lässt ein Modell einer anderen Familie die Arbeit dieses Threads prüfen, sobald sein Feature fertig ist.",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "Worktrees entfernen, deren Chats erledigt oder archiviert und so viele Tage inaktiv sind. Branches und Chatverlauf bleiben erhalten.",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "Worktrees entfernen, deren Pull Request gemergt ist und deren Commits im Standardbranch enthalten sind, oder die ohne Merge geschlossen wurden und alle Commits gepusht haben, nach 2 ruhigen Tagen. Ein Chat, der läuft oder wartet, behält seinen Ordner immer. Der Branch bleibt, sodass ein wieder geöffneter Chat seinen Ordner zurückbekommt. Entfernt auch saubere, gepushte Worktrees, die Agenten ohne Chat erstellt haben, sobald ihr Pull Request gemergt oder geschlossen ist und sie einen Tag inaktiv waren.",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "Worktrees erledigter oder archivierter Chats entfernen, deren Branch keine Commits über den Standardbranch hinaus hat, nach 2 ruhigen Tagen.",
  "What cleanup would remove": "Was die Bereinigung entfernen würde",
  "Chat worktrees and leftover downloads": "Worktrees von Chats und Download-Reste",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "Zeigt, was die Bereinigung entfernen und was sie behalten würde, und warum. Die Prüfung fragt den Git-Host zu jedem fertigen Ordner, deshalb läuft sie nur, wenn du auf Prüfen drückst.",
  Check: "Prüfen",
  "Clean up now": "Jetzt bereinigen",
  "Cleaning up…": "Wird bereinigt…",
  "Would be removed": "Würde entfernt",
  Kept: "Behalten",
  "At least {size} would be freed.": "Mindestens {size} würden frei.",
  "Dependency folders are left out: their files are shared with the package store.":
    "Abhängigkeitsordner sind nicht mitgezählt: Ihre Dateien teilen sie mit dem Paketspeicher.",
  "Some folders could not be fully checked.":
    "Einige Ordner konnten nicht vollständig geprüft werden.",
  "size unknown": "Größe unbekannt",
  "Leftover files of stopped downloads": "Reste abgebrochener Downloads",
  "Nothing to remove right now.": "Gerade gibt es nichts zu entfernen.",
  "Nothing was removed.": "Nichts wurde entfernt.",
  "Removed 1 folder, at least {size}.": "1 Ordner entfernt, mindestens {size}.",
  "Removed {count} folders, at least {size}.": "{count} Ordner entfernt, mindestens {size}.",
  "The check could not finish.": "Die Prüfung konnte nicht abgeschlossen werden.",
  "This connection cannot change this machine's storage.":
    "Diese Verbindung darf den Speicher dieses Rechners nicht ändern.",
  "Delete worktrees of resolved chats": "Worktrees erledigter Chats löschen",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "Entfernt den Worktree eines erledigten oder archivierten Chats nach 2 ruhigen Tagen, sobald darin alles committet und gepusht ist, einschließlich geprüfter von Git ignorierter Build-Ausgaben (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). Wenn ein Projekt die automatische Worktree-Bereinigung aktiviert hat, entfernen behaltene fertige Worktrees nach 2 ruhigen Tagen dennoch ungenutzte von Git ignorierte node_modules (Abhängigkeiten beim erneuten Öffnen neu installieren). Der Branch bleibt, sodass ein wieder geöffneter Chat seinen Ordner zurückbekommt.",
  "Its pull request merged.": "Sein Pull Request wurde gemergt.",
  "Its pull request closed and every commit is on the remote.":
    "Sein Pull Request wurde geschlossen und jeder Commit ist auf dem Remote.",
  "Its chats are resolved or archived and everything is pushed.":
    "Seine Chats sind erledigt oder archiviert und alles ist gepusht.",
  "Its chat was deleted.": "Sein Chat wurde gelöscht.",
  "Its chats are resolved or archived and it has been inactive.":
    "Seine Chats sind erledigt oder archiviert und er war inaktiv.",
  "Its branch has no commits of its own.": "Sein Branch hat keine eigenen Commits.",
  "Leftover files of stopped downloads.": "Reste abgebrochener Downloads.",
  "Work in it has not finished.": "Die Arbeit darin ist nicht abgeschlossen.",
  "A chat that is still open works in it or near it.":
    "Ein noch offener Chat arbeitet darin oder daneben.",
  "It was used less than 2 days ago.": "Er wurde vor weniger als 2 Tagen benutzt.",
  "It has uncommitted changes.": "Er hat nicht committete Änderungen.",
  "It has files Git does not track.": "Er hat Dateien, die Git nicht verfolgt.",
  "It has commits that exist only on this machine.":
    "Er hat Commits, die es nur auf diesem Rechner gibt.",
  "A stash was made on its branch.": "Auf seinem Branch wurde ein Stash angelegt.",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "Er hat ignorierte Dateien außerhalb geprüfter Build-Ausgaben (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo), die Daten enthalten können.",
  "It holds more media than is copied automatically.":
    "Er enthält mehr Medien, als automatisch kopiert werden.",
  "Something is working in it, or it is locked.": "Etwas arbeitet darin, oder er ist gesperrt.",
  "Its Git registration is broken. Check it by hand.":
    "Seine Git-Registrierung ist defekt. Prüfe sie von Hand.",
  "Another repository or hidden changes sit inside it.":
    "Darin liegt ein weiteres Repository oder versteckte Änderungen.",
  "No cleanup rule covers it.": "Keine Bereinigungsregel betrifft ihn.",
  "It could not be fully checked, so it is kept.":
    "Er ließ sich nicht vollständig prüfen und bleibt deshalb.",
  "Installed, but it does not start": "Installiert, startet aber nicht",
  "Install {agent} on {machine} with this command:":
    "Installiere {agent} auf {machine} mit diesem Befehl:",
  "Run its installer again:": "Führe sein Installationsprogramm erneut aus:",
  "Install {agent} on {machine} from its own site.":
    "Installiere {agent} auf {machine} von seiner eigenen Website.",
  "Open its install guide": "Installationsanleitung öffnen",
  "Run in terminal": "Im Terminal ausführen",
  "Waiting for the install. This page updates by itself.":
    "Warte auf die Installation. Diese Seite aktualisiert sich von selbst.",
  "After it installs, choose Check again.": "Wähle nach der Installation Erneut prüfen.",
  "Switching…": "Wird umgeschaltet…",
  "Link {machine} to this project…": "{machine} mit diesem Projekt verknüpfen…",
  "Link {machine} to this project": "{machine} mit diesem Projekt verknüpfen",
  "Link {machine}": "{machine} verknüpfen",
  "Review each finished increment automatically": "Jedes fertige Inkrement automatisch reviewen",
  "Review each finished increment": "Jedes fertige Inkrement reviewen",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Wenn ein von dir gestarteter Thread endet und jede Aufgabe seines Inkrements erledigt oder übersprungen ist, reviewt ein Modell einer anderen Familie die Arbeit in einem neuen Thread, einmal pro Inkrement. Gilt für die Projekte dieses Rechners, außer ein Projekt legt es selbst fest. Reviews, die du oder ein Agent anfordern, und das Review beim Abschluss des Inkrements laufen in jedem Fall.",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Wenn ein von dir gestarteter Thread endet und jede Aufgabe seines Inkrements erledigt oder übersprungen ist, reviewt ein Modell einer anderen Familie die Arbeit in einem neuen Thread, einmal pro Inkrement. Gilt nur für dieses Projekt. Reviews, die du oder ein Agent anfordern, und das Review beim Abschluss des Inkrements laufen in jedem Fall.",
  "Nothing on {machine} is replaced without asking.":
    "Auf {machine} wird nichts ungefragt ersetzt.",
  "the other machine": "dem anderen Rechner",
  "Link with a project on another machine":
    "Mit einem Projekt auf einem anderen Rechner verknüpfen",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "Kein Projekt auf einem anderen verbundenen Rechner. Füge den Ordner zuerst auf diesem Rechner hinzu und verknüpfe ihn dann hier.",
  "{project} on {machine}": "{project} auf {machine}",
  "Not a copy:": "Keine Kopie:",
  "Compared when you review the link.": "Wird beim Prüfen der Verknüpfung verglichen.",
  "Reading folders…": "Ordner werden gelesen…",
  "Other projects ({count})": "Andere Projekte ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "Nach ihren Ordnern sind das keine Kopien von {project}. Wähle eines nur, wenn es eine umbenannte oder neu geklonte Kopie ist.",
  "Review link": "Verknüpfung prüfen",
  "1 device waiting": "1 Gerät wartet",
  "A Linux computer": "Ein Linux-Computer",
  "A Mac": "Ein Mac",
  "A Windows PC": "Ein Windows-PC",
  "A computer": "Ein Computer",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "Ein Gerät kann sich nicht selbst freigeben. Gib diesen Code auf einem anderen Gerät oder auf dem Rechner ein.",
  "A new device wants to use {machine}": "Ein neues Gerät möchte {machine} nutzen",
  "{count} devices want to use {machine}": "{count} Geräte möchten {machine} nutzen",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "Jedes zeigt seinen eigenen Code. Gib den Code des Geräts ein, das du erlauben möchtest.",
  "Type the code shown on the device you want to allow":
    "Gib den Code ein, den das Gerät anzeigt, das du erlauben möchtest",
  "Allowed {device}. It can now use {machine}.":
    "{device} erlaubt. Es kann jetzt {machine} nutzen.",
  "ID {id}": "ID {id}",
  "Deny {device}": "{device} ablehnen",
  "Signed in to SpecWithCode Connect as {account}":
    "Bei SpecWithCode Connect als {account} angemeldet",
  "Signed in to your SpecWithCode Connect account":
    "In deinem SpecWithCode Connect-Konto angemeldet",
  "Paired through {hub}": "Über {hub} gekoppelt",
  "Paired through another of your machines": "Über einen anderen deiner Rechner gekoppelt",
  "Waiting for approval": "Wartet auf Freigabe",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "Die ID dieses Geräts ist {id}. Der Rechner zeigt dieselbe ID daneben an.",
  "Open SpecWithCode on each machine below and type its code:":
    "Öffne SpecWithCode auf jedem Rechner unten und gib dessen Code ein:",
  "This device connects on its own once a machine allows it.":
    "Dieses Gerät verbindet sich von selbst, sobald ein Rechner es erlaubt.",
  "A phone": "Ein Telefon",
  "A tablet": "Ein Tablet",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "{coordinatorLabel} erlauben, Arbeit auf {hereLabel} auszuführen?",
  "Allowing…": "Wird erlaubt…",
  "An Android phone": "Ein Android-Telefon",
  "An Android tablet": "Ein Android-Tablet",
  "An iPad": "Ein iPad",
  "An iPhone": "Ein iPhone",
  "Approve this device on the machine.": "Gib dieses Gerät auf dem Rechner frei.",
  "Approved {date} by {approver}": "Am {date} freigegeben ({approver})",
  "Checking devices…": "Geräte werden geprüft…",
  "Could not reach this machine.": "Dieser Rechner ist nicht erreichbar.",
  "Could not reach this machine. Try again.":
    "Dieser Rechner ist nicht erreichbar. Versuche es erneut.",
  "Could not remove {device}": "{device} konnte nicht entfernt werden",
  "Could not repair the list": "Die Liste konnte nicht repariert werden",
  "Could not save the list": "Die Liste konnte nicht gespeichert werden",
  "Could not turn that device away": "Dieses Gerät konnte nicht abgewiesen werden",
  "Deny turns it away for a day.": "„Ablehnen“ weist es für einen Tag ab.",
  "Devices that can use this machine": "Geräte, die diesen Rechner nutzen dürfen",
  "First seen {date}": "Zuerst gesehen am {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "Es erhält außerdem für ein Jahr einen Schlüssel zu diesem Rechner: Terminals, Dateien, Einstellungen und Anmeldungen, dazu Zugriff, Updates und Skills. Projektgrenzen gelten weiter.",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "Es nutzt {machine} ab sofort nicht mehr. Um ihn wieder zu nutzen, fragt es mit einem neuen Code an.",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "Seine App wurde hier mit einem Code freigegeben, daher kann sie diesen Rechner öffnen. Agents hier können jetzt Arbeit auf {label} ausführen; seine Agents können hier nur arbeiten, wenn du das unter Einstellungen > Rechner erlaubst. Um {label} aus dieser App zu öffnen, gib den hier angezeigten Code einmal auf {label} ein.",
  "Kept by the update": "Vom Update behalten",
  "Kept by the update. Check this list.": "Vom Update behalten. Prüfe diese Liste.",
  Later: "Später",
  "New device approved on {machine} by {approver}":
    "Neues Gerät auf {machine} freigegeben ({approver})",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "Mit diesem Code wartet kein Gerät. Prüfe den Code auf dem Gerät, das Zugriff auf {machine} angefragt hat.",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "Noch keine anderen Geräte. Ein Telefon oder Computer, das bei SpecWithCode Connect angemeldet ist, fragt zuerst hier an, mit einem Code.",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "Werden nicht von selbst gesendet. Jede Übertragung von Geheimnissen fragt vorher nach, und diese Karte erscheint auf dem anfragenden Rechner, nicht auf diesem.",
  "Open SpecWithCode on {machine} and type this code:":
    "Öffne SpecWithCode auf {machine} und gib diesen Code ein:",
  "Remove {device}?": "{device} entfernen?",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "Melde dich auf diesem Gerät erneut bei SpecWithCode Connect an, um {machine} um Freigabe zu bitten.",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "Die Geräteliste auf {machine} ist beschädigt, daher werden andere Geräte abgewiesen, bis sie repariert ist. Eine Reparatur beginnt mit einer leeren Liste; Geräte fragen dann erneut mit einem Code an.",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "Die Geräteliste auf {machine} ist beschädigt. Öffne SpecWithCode auf {machine}, um sie zu reparieren.",
  "The list is right": "Die Liste stimmt",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "Diese Geräte waren beim Update von {machine} in Gebrauch und wurden daher behalten. Entferne alle, die du nicht kennst.",
  "This device connects on its own once {machine} allows it.":
    "Dieses Gerät verbindet sich von selbst, sobald {machine} es erlaubt.",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "Dieser Rechner kann neue Geräte noch nicht prüfen. Öffne SpecWithCode darauf und aktualisiere.",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "Dieser Rechner fragt noch nicht nach, bevor sich neue Geräte verbinden. Aktualisiere ihn, um zu wählen, welche Geräte ihn nutzen dürfen.",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "Zu viele falsche Codes. Gib den Code direkt auf {machine} ein oder warte 10 Minuten.",
  "Try again.": "Versuche es erneut.",
  "Turning away…": "Wird abgewiesen…",
  "6 characters": "6 Zeichen",
  "Type the code shown on {device}": "Gib den auf {device} angezeigten Code ein",
  "another device": "ein anderes Gerät",
  "the update": "das Update",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} erhält für ein Jahr einen Schlüssel zu {hereLabel}: Terminals, Dateien, Einstellungen und Anmeldungen, dazu Zugriff, Updates und Skills. Seine Arbeit ist auf {cap} begrenzt. Projektgrenzen gelten weiter. Jede Übertragung von Geheimnissen fragt vorher nach, auf {coordinatorLabel}.",
  "{count} devices waiting": "{count} Geräte warten",
  "{device} can now use {machine}": "{device} kann jetzt {machine} nutzen",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} fragt an. Es ist bei SpecWithCode Connect als {account} angemeldet.",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} fragt an. Es ist mit deinem SpecWithCode Connect-Konto angemeldet.",
  "{device} is waiting to use {machine}.": "{device} wartet darauf, {machine} zu nutzen.",
  "{label} joined": "{label} ist beigetreten",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} lässt dieses Gerät nicht mehr zu. Gib es in SpecWithCode auf {machine} erneut frei.",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "Mit „Erlauben“ kann die SpecWithCode-App auf dem anfragenden Gerät {machine} öffnen und dort Chats und die Arbeit, die sie starten, Terminals, Dateien, Einstellungen und Anmeldungen nutzen sowie andere Geräte erlauben oder entfernen. Ob die Agenten einer anderen Maschine hier arbeiten dürfen, ist eine eigene Entscheidung.",
  "Asked at {time}": "Angefragt um {time}",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "Den Namen gibt sich das Gerät selbst. Nur der Code beweist, dass es das Gerät vor dir ist, also erlaube nur einen Code, den du darauf lesen kannst.",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "Zu viele Geräte warten auf {machine} auf Freigabe. Versuche es in ein paar Minuten erneut.",
  "{device} is asking. It was paired through another of your machines.":
    "{device} fragt an. Es wurde über einen anderen deiner Rechner gekoppelt.",
  "{device} is asking. It was paired through {hub}.":
    "{device} fragt an. Es wurde über {hub} gekoppelt.",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} hat dieses Gerät abgewiesen. Frag morgen erneut an oder gib es in SpecWithCode auf {machine} frei.",
  "Different machine at address": "Anderer Rechner unter der Adresse",
  "{machine}'s address now answers as a different SpecWithCode":
    "Unter der Adresse von {machine} antwortet jetzt ein anderes SpecWithCode",
  "This host's address now answers as a different SpecWithCode":
    "Unter der Adresse dieses Hosts antwortet jetzt ein anderes SpecWithCode",
  "Open Settings > Machines to fix it.": "Öffne Einstellungen > Rechner, um das zu beheben.",
  "Resolved history from {machines} could not be loaded.":
    "Erledigter Verlauf von {machines} konnte nicht geladen werden.",
  "Resolved history from another machine could not be loaded.":
    "Erledigter Verlauf von einem anderen Rechner konnte nicht geladen werden.",
  "Set up for {project} on {machine}": "Einrichten für {project} auf {machine}",
  "Unavailable machine": "Computer nicht verfügbar",
  "No machines": "Keine Computer",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "Jeder Computer hat seine eigenen. Änderungen hier betreffen nur {machine}.",
  "Not on {machine}": "Nicht auf {machine}",
  "Needs sign-in": "Anmeldung nötig",
  "Update available {version}": "Update verfügbar: {version}",
  "Built into the agent": "Im Agenten enthalten",
  "Read {time}, scan incomplete": "Gelesen {time}, Scan unvollständig",
  "Read {time}": "Gelesen {time}",
  "Offline, not read": "Offline, nicht gelesen",
  "No project there, not read": "Dort kein Projekt, nicht gelesen",
  "Could not be read": "Konnte nicht gelesen werden",
  "copies differ": "Kopien weichen ab",
  "Across machines": "Alle Computer im Vergleich",
  "No skills reported in these reads.": "In diesen Lesevorgängen wurden keine Skills gemeldet.",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "Die ersten 32 Computer werden angezeigt. Öffnen Sie Verbindungen für die übrigen.",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "Die Computerliste konnte nicht aktualisiert werden. Die aufgeführten Computer sind möglicherweise veraltet.",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "Diese gehören zum Agenten oder zu seinem Konto. Sie sind aufgeführt, damit Sie sehen, was er lädt, und können hier nicht installiert, ausgeschaltet oder bearbeitet werden.",
  "{agent}: no skills installed on {machine}": "{agent}: keine Skills auf {machine} installiert",
  "This project has no folder on {machine}. Pick another machine above.":
    "Dieses Projekt hat keinen Ordner auf {machine}. Wählen Sie oben einen anderen Computer.",
  "Nothing is installed on {machine} yet.": "Auf {machine} ist noch nichts installiert.",
  "Skills view": "Skills-Ansicht",
  "You are on {machine}": "Sie sind auf {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} ist offline. Die Einstellungen erscheinen, sobald die Verbindung wieder steht.",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "Mit dieser Anmeldung können Sie die Einstellungen von {machine} ansehen, aber nicht ändern.",
  "Needs permission to change files and run vskill here.":
    "Erfordert die Berechtigung, hier Dateien zu ändern und vskill auszuführen.",
  "Needs permission to change settings on this machine.":
    "Erfordert die Berechtigung, Einstellungen auf diesem Rechner zu ändern.",
  "Loaded now": "Jetzt geladen",
  "Next message": "Nächste Nachricht",
  "Next session": "Nächste Sitzung",
  "Update available": "Update verfügbar",
  "Changed at source": "An der Quelle geändert",
  "Not updated from here": "Wird nicht von hier aktualisiert",
  "Needs GitHub sign-in": "GitHub-Anmeldung erforderlich",
  "Name the repo as owner/repo or paste its GitHub link.":
    "Gib das Repository als owner/repo an oder füge seinen GitHub-Link ein.",
  "Sign in to GitHub on {machine} to read {repo}":
    "Melde dich auf {machine} bei GitHub an, um {repo} zu lesen",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "GitHub hat kein {repo} für das auf {machine} angemeldete Konto.",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "GitHub begrenzt Lesezugriffe von {machine}. Melde dich dort bei GitHub an oder versuche es später erneut.",
  "GitHub could not be reached from {machine}.": "GitHub war von {machine} aus nicht erreichbar.",
  "Installed {skill} {version}": "{skill} {version} installiert",
  "Updated {skill} to {version}": "{skill} auf {version} aktualisiert",
  "{skill} is already up to date": "{skill} ist bereits aktuell",
  "Skipped {skill}": "{skill} übersprungen",
  "{skill} was not changed": "{skill} wurde nicht geändert",
  "Search skills and notes": "Skills und Notizen durchsuchen",
  "Search installed skills, connected repos and notes":
    "Installierte Skills, verbundene Repositorys und Notizen durchsuchen",
  "Installed on {machine}": "Auf {machine} installiert",
  "No installed skill matches.": "Kein installierter Skill passt.",
  "Available in a connected repo": "In einem verbundenen Repository verfügbar",
  "No skill in a connected repo matches.": "Kein Skill in einem verbundenen Repository passt.",
  Private: "Privat",
  Notes: "Notizen",
  "No Obsidian vault on {machine}.": "Kein Obsidian-Vault auf {machine}.",
  "No note matches.": "Keine Notiz passt.",
  "Open in Obsidian": "In Obsidian öffnen",
  "More notes may match. Narrow the search.":
    "Es könnten weitere Notizen passen. Grenze die Suche ein.",
  "Obsidian on {machine} did not open the note.":
    "Obsidian auf {machine} hat die Notiz nicht geöffnet.",
  "When each agent has it": "Wann jeder Agent ihn hat",
  "Versions and updates": "Versionen und Updates",
  "Update all ({count})": "Alle aktualisieren ({count})",
  "No skill on {machine} records a source yet.":
    "Auf {machine} hat noch kein Skill eine Quelle vermerkt.",
  "Skill repos": "Skill-Repositorys",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "Nur auf {machine} verbunden. Ein privates Repository wird mit der GitHub-Anmeldung auf {machine} gelesen und nie an eine Registry gesendet.",
  "Skill repo": "Skill-Repository",
  "owner/repo or a GitHub link": "owner/repo oder ein GitHub-Link",
  Suggested: "Vorschläge",
  "Connect {repo}": "{repo} verbinden",
  Public: "Öffentlich",
  "Skills: {count}": "Skills: {count}",
  "No skills found in this repo.": "In diesem Repository wurden keine Skills gefunden.",
  "This repo holds more skills than are listed here.":
    "Dieses Repository enthält mehr Skills, als hier aufgeführt sind.",
  "Agent access": "Agentenzugriff",
  "MCP servers": "MCP-Server",
  "Preview and recording": "Vorschau und Aufnahme",
  "Integrations sections": "Bereiche der Integrationen",
  "Set up on {machine}": "Einrichten auf {machine}",
  "Only in this app window": "Nur in diesem App-Fenster",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "In der App auf diesem Computer gespeichert. Andere Computer und dein Telefon haben ihre eigenen.",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "Seine Einstellungen erscheinen, sobald er wieder verbunden ist. Wähle oben einen anderen Computer, um diesen einzurichten.",
  "Needs an app update": "App-Update nötig",
  "No permission": "Keine Berechtigung",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "Agenten nutzen dein angemeldetes Chrome über die SpecWithCode-Erweiterung. Dafür gibt es eine eigene Einstellungsseite.",
  "Open Chrome settings": "Chrome-Einstellungen öffnen",
  "Manage hosts": "Hosts verwalten",
  "Manage profiles": "Profile verwalten",
  "Profiles: {count}": "Profile: {count}",
  "Device hosts: {count}": "Geräte-Hosts: {count}",
  "Let this machine continue a coordinator": "Diesen Rechner einen Koordinator fortsetzen lassen",
  "Separate project · also on {machine}": "Separates Projekt · auch auf {machine}",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "{machine} hat dieses Repository als separates Projekt. Verknüpfe sie über das Projektmenü, um einen Koordinator, Plan und ein Gedächtnis zu teilen.",
  "No other machine has this project.": "Kein anderer Rechner hat dieses Projekt.",
  "Connect to see its state": "Verbinden, um den Zustand zu sehen",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "Diese App sieht den Rechner nicht und kann daher nicht sagen, was er für dieses Projekt tut.",
  "Continue here": "Hier fortsetzen",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} ist auf {machine}. Der Koordinator bleibt auf {main}.",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "{machine} hat dieses Repository als separates Projekt, dessen Koordinator auf {main} ist. Es wurde nichts verknüpft.",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "{machine} hat dieses Repository als separates Projekt. Es wurde nichts verknüpft.",
  "Continue the coordinator on {machine}": "Koordinator auf {machine} fortsetzen",
  "{project} on your machines": "{project} auf deinen Rechnern",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "Separates Projekt: {machine} hat dieses Repository eigenständig hinzugefügt, mit eigenem Koordinator, eigenen Threads und eigenem Speicher.",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "Wähle einen Rechner, um seine Threads und Dateien zu sehen. Nichts wird verschoben, bis du synchronisierst oder übergibst.",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "Das sind separate Projekte für dieses Repository, jedes mit eigenem Koordinator, eigenen Threads und eigenem Speicher. Du kannst trotzdem jedes öffnen und ihm Nachrichten senden.",
  "Connect…": "Verbinden…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "Macht das Projekt auf {machine} zu einem Teil von diesem. Der Koordinator bleibt, wo er ist, und Threads und Dateien bleiben, wo sie sind. Du bestätigst vorher, was {machine} aufgibt.",
  "Work on {machine}": "Arbeit auf {machine}",
  "Continue in the folder already there": "Im dort vorhandenen Ordner fortsetzen",
  "Other machine": "Anderer Rechner",
  "{project} was not found on another machine.":
    "{project} wurde auf keinem anderen Rechner gefunden.",
  "Preparing the machine that keeps its coordinator…":
    "Rechner, der seinen Koordinator behält, wird vorbereitet…",
  "Joining the other machine…": "Anderer Rechner wird eingebunden…",
  "Copying notes and listing both machines…":
    "Notizen werden kopiert und beide Rechner eingetragen…",
  "Reading both machines…": "Beide Rechner werden gelesen…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "Der Koordinator kann nicht auf {machine} fortgesetzt werden: Der Rechner hat dieses Repository als separates Projekt. Verknüpfe ihn zuerst.",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "Setzt in einem dort bereits gespeicherten Ordner fort, der von origin aktualisiert wird. Verschiebt den Koordinator immer dorthin.",
  "Not available: that machine already has the coordinator.":
    "Nicht verfügbar: Dieser Rechner hat bereits den Koordinator.",
  "Not available: it would move the coordinator into a separate project.":
    "Nicht verfügbar: Der Koordinator würde in ein separates Projekt verschoben.",
  "On {machine}. Not on this device.": "Auf {machine}. Nicht auf diesem Gerät.",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "Dieser Rechner hat noch nicht bestätigt, wo der Koordinator ist. Verbinde ihn neu, um Nachrichten zu senden.",
  "Separate project": "Separates Projekt",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "Von {source}. {machine} hat dieses Repository als separates Projekt (Koordinator auf {main}).",
  "From {source}. {machine} has this repository as a separate project.":
    "Von {source}. {machine} hat dieses Repository als separates Projekt.",
  "From {source}. The coordinator continues on {machine}.":
    "Von {source}. Der Koordinator läuft auf {machine} weiter.",
  "From {source}. The coordinator continues on the machine you choose.":
    "Von {source}. Der Koordinator läuft auf dem Rechner weiter, den du wählst.",
  "From {source}. The coordinator stays on {main}.":
    "Von {source}. Der Koordinator bleibt auf {main}.",
  "From {source}.": "Von {source}.",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "Nur Dateien kommen in den Ordner auf {machine}. Sein Koordinator bleibt auf {main}. Sollen beide ein Projekt werden, verknüpfe {source} über das Rechner-Menü damit.",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "Nur Dateien kommen in den Ordner auf {machine}. Sein Koordinator ändert sich nicht. Sollen beide ein Projekt werden, verknüpfe {source} über das Rechner-Menü damit.",
  "The coordinator stays where it is.": "Der Koordinator bleibt, wo er ist.",
  "Finishing the move…": "Umzug wird abgeschlossen…",
  "This window cannot open {machine}": "Dieses Fenster kann {machine} nicht öffnen",
  "Offline · last seen {time}": "Offline · zuletzt gesehen {time}",
  "this project": "dieses Projekt",
  Send: "Senden",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} hat noch nicht bestätigt, wo der Koordinator ist. Verbinde den Rechner neu, um Nachrichten zu senden.",
  "Coordinator conversations": "Koordinator-Gespräche",
  Threads: "Threads",
  "another machine": "ein anderer Rechner",
  "Coordinator on {machine}": "Koordinator auf {machine}",
  "On {here} and {machines}": "Auf {here} und {machines}",
  "On {machines} and {last}": "Auf {machines} und {last}",
  "On {coordinator} (coordinator) and {last}": "Auf {coordinator} (Koordinator) und {last}",
  "On {coordinator} (coordinator), {machines} and {last}":
    "Auf {coordinator} (Koordinator), {machines} und {last}",
  "Connect {machine}": "{machine} verbinden",
  "Project on another machine": "Projekt auf einem anderen Rechner",
  "Not reachable from here": "Von hier nicht erreichbar",
  "Sign in to reach {machine}": "Anmelden, um {machine} zu erreichen",
  "Can't reach {machine} from this window": "{machine} ist von diesem Fenster aus nicht erreichbar",
  "Signed out of SpecWithCode Connect": "Von SpecWithCode Connect abgemeldet",
  "This machine is not affected.": "Dieser Rechner ist nicht betroffen.",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "Anmeldung nötig. Melde dich bei SpecWithCode Connect an, um ihn von diesem Fenster aus zu erreichen",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "Melde dich bei SpecWithCode Connect an, um ihn von diesem Fenster aus zu erreichen.",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "Dieses Fenster erreicht ihn über SpecWithCode Connect und ist abgemeldet. Melde dich an, um ihn wieder zu erreichen.",
  "{machines} can't be reached from this window until you sign in.":
    "{machines} ist von diesem Fenster aus erst nach der Anmeldung erreichbar.",
  "Still connected: {machines}.": "Weiter verbunden: {machines}.",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "Einige deiner Rechner sind von diesem Fenster aus erst nach der Anmeldung erreichbar. Dieser Rechner ist nicht betroffen.",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} läuft, aber dieses Fenster erreicht ihn erst nach der Anmeldung.",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} laufen, aber dieses Fenster erreicht sie erst nach der Anmeldung.",
  "Sign in to reach this machine": "Anmelden, um diesen Rechner zu erreichen",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Chrome- und Safari-Profile und -Verlauf",
  Mail: "Mail",
  Messages: "Nachrichten",
  "Photos library": "Fotos-Mediathek",
  "Time Machine backups": "Time Machine-Backups",
  "Other apps' data": "Daten anderer Apps",
  "Screen Recording": "Bildschirmaufnahme",
  Accessibility: "Bedienungshilfen",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "Jeder Agent auf {machine} bekommt das, in jedem Projekt und mit jedem Anbieter, bis du es in den Systemeinstellungen ausschaltest.",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "Die Einrichtung funktioniert ohne Connect, und du kannst es später unter Einstellungen > Rechner hinzufügen.",
  "Each row has its own button. Change any of it later in Settings.":
    "Jede Zeile hat ihre eigene Schaltfläche. Du kannst alles später in den Einstellungen ändern.",
  "Continue changes nothing.": "Weiter ändert nichts.",
  "On {machines}.": "Auf {machines}.",
  "Full access: agents edit and run without asking each time.":
    "Voller Zugriff: Agenten bearbeiten und führen aus, ohne jedes Mal zu fragen.",
  "What it allows": "Was er erlaubt",
  "New chats start with Full access.": "Neue Chats starten mit vollem Zugriff.",
  "New chats stay Supervised.": "Neue Chats bleiben beaufsichtigt.",
  "New chats keep their current access.": "Neue Chats behalten ihren aktuellen Zugriff.",
  "Change it in Settings > General.": "Ändern unter Einstellungen > Allgemein.",
  "Files and commands": "Dateien und Befehle",
  "Not changed": "Nicht geändert",
  Change: "Ändern",
  "Checking Chrome…": "Chrome wird geprüft…",
  "{machine} is offline.": "{machine} ist offline.",
  "Turned off by your team's rules.": "Durch die Regeln deines Teams ausgeschaltet.",
  "This window cannot pair a browser with {machine}.":
    "Dieses Fenster kann keinen Browser mit {machine} koppeln.",
  "Chrome is not installed on {machine}.": "Chrome ist auf {machine} nicht installiert.",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} möchte dieses Chrome für seine Threads nutzen.",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} möchte dieses Chrome für seine Threads nutzen. Dieses Fenster kann nicht antworten: Antworte unter Einstellungen > Chrome, wo du den Zugriff ändern kannst.",
  "Paired, not answering. Open Chrome, or reconnect.":
    "Gekoppelt, antwortet nicht. Öffne Chrome oder verbinde neu.",
  "{profiles}: an older extension.": "{profiles}: eine ältere Erweiterung.",
  "Update the extension": "Erweiterung aktualisieren",
  "{profiles}: not from the Chrome Web Store.": "{profiles}: nicht aus dem Chrome Web Store.",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles}: Gib ihm einen Namen, den Agenten unterscheiden können.",
  "Paired: {names}": "Gekoppelt: {names}",
  "Pair another profile": "Weiteres Profil koppeln",
  "Your browser": "Dein Browser",
  "That did not go through. Try again.": "Das hat nicht geklappt. Versuch es noch einmal.",
  "Screen Recording and Accessibility are allowed.":
    "Bildschirmaufnahme und Bedienungshilfen sind erlaubt.",
  "Partly allowed: {missing} is still off.": "Teilweise erlaubt: Noch einzuschalten: {missing}.",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "Neustart nötig: macOS wendet die Bildschirmaufnahme erst an, wenn SpecWithCode neu geöffnet wird.",
  "Could not check the Mac's permissions.":
    "Die Berechtigungen des Mac konnten nicht geprüft werden.",
  "Agents see the screen and click and type in any app.":
    "Agenten sehen den Bildschirm und klicken und tippen in jeder App.",
  "Mac apps": "Mac-Apps",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "Agenten nutzen nur die Chrome-Profile, die du koppelst, und nur, solange sie gekoppelt sind.",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "Sie arbeiten im laufenden Browser, in einer blauen Tab-Gruppe, aus der du einen Tab herausziehen kannst. Sie lesen nie die Dateien von Chrome auf der Festplatte, die der Festplattenvollzugriff jedem Agenten öffnen würde.",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "SpecWithCode liest die Profilnamen von Chrome, um diese Liste zu zeigen.",
  "Pick the profile where the accounts agents need are signed in.":
    "Wähle das Profil, in dem die Konten angemeldet sind, die Agenten brauchen.",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "Ein Profil reicht, wenn dort alles angemeldet ist, was Agenten brauchen. Kopple ein zweites für ein Arbeitskonto oder die Konten einer anderen Marke. Die Browser-Werkzeuge erreichen nie ein Profil, das du nicht gekoppelt hast.",
  "Agents use the profile you name.": "Agenten nutzen das Profil, das du nennst.",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "Er öffnet sich im zuletzt verwendeten Chrome-Profil. Um ein anderes zu koppeln, wechsle zuerst in Chrome dorthin.",
  "Anyone with this code can pair a browser with this computer.":
    "Jeder mit diesem Code kann einen Browser mit diesem Computer koppeln.",
  "Chrome profile": "Chrome-Profil",
  "Pick a profile above first.": "Wähle zuerst oben ein Profil.",
  "Opens the store page in {profile}.": "Öffnet die Store-Seite in {profile}.",
  "Opens the store page in Chrome.": "Öffnet die Store-Seite in Chrome.",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "Füge ihn auf der Seite der Erweiterung ein, oder klicke auf ihr Symbol in der Chrome-Symbolleiste und füge ihn dort ein.",
  "Waiting for Chrome…": "Warte auf Chrome…",
  "The pairing code could not be read. Try again.":
    "Der Kopplungscode konnte nicht gelesen werden. Versuch es noch einmal.",
  "The code could not be copied. Press Show instead.":
    "Der Code konnte nicht kopiert werden. Drücke stattdessen auf Zeigen.",
  "Developer: allow copies not from the Chrome Web Store":
    "Entwickler: Kopien zulassen, die nicht aus dem Chrome Web Store stammen",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "Aus: Nur der SpecWithCode Browser aus dem Chrome Web Store kann sich mit {machine} verbinden. An: Auch jede andere Erweiterungs-ID kann sich verbinden, etwa eine Kopie, die von Hand in chrome://extensions geladen wurde, aber weiterhin nur mit dem Kopplungscode, und sie wird als nicht aus dem Chrome Web Store markiert. Ausschalten trennt diese Kopien.",
  "Give it a name agents can tell apart": "Gib ihm einen Namen, den Agenten unterscheiden können",
  "What agents can use on this {machine}": "Was Agenten auf diesem {machine} nutzen können",
  "What agents can use": "Was Agenten nutzen können",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Manche Aufgaben brauchen ihn: Chrome-Profile auflisten, Mail oder Nachrichten lesen, den Safari-Verlauf durchsuchen oder mit den Dateien einer anderen App arbeiten. macOS sperrt das für jede App, bis du es erlaubst.",
  "What it unlocks": "Was er freischaltet",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Eine Anweisung, die in einer Webseite oder Datei versteckt ist, könnte einen Agenten auffordern, deine Mails zu lesen. Schalte ihn nur ein, wenn du ihn brauchst.",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "Schalte unter Systemeinstellungen › Datenschutz & Sicherheit › Festplattenvollzugriff Folgendes ein:",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "Agenten laufen hier unter einem Hintergrunddienst, daher fragt macOS nach ihm und nicht nach der App. Füge unter Systemeinstellungen › Datenschutz & Sicherheit › Festplattenvollzugriff Folgendes hinzu:",
  "How Full Disk Access works and how to turn it off":
    "Wie der Festplattenvollzugriff funktioniert und wie du ihn ausschaltest",
  "Full Disk Access for agents: allowed, restart running threads":
    "Festplattenvollzugriff für Agenten: erlaubt, laufende Threads neu starten",
  "Full Disk Access for agents: allowed": "Festplattenvollzugriff für Agenten: erlaubt",
  "Full Disk Access for agents: could not be checked":
    "Festplattenvollzugriff für Agenten: konnte nicht geprüft werden",
  "Full Disk Access for agents: off": "Festplattenvollzugriff für Agenten: aus",
  "Privacy access": "Datenschutzzugriff",
  "Restart needed": "Neustart nötig",
  Optional: "Optional",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "Neue Agentenläufe haben ihn. Threads, die schon liefen, bekommen ihn nach einem Neustart.",
  "Optional. Agents on": "Optional. Agenten auf",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "können keine Chrome- oder Safari-Profile, Mail, Nachrichten, Notizen oder Daten anderer Apps lesen.",
  "What this allows": "Was das erlaubt",
  "Open System Settings": "Systemeinstellungen öffnen",
  "Open SpecWithCode on": "Öffne SpecWithCode auf",
  "to allow it there.": "und erlaube es dort.",
  "Full Disk Access for agents (optional)": "Festplattenvollzugriff für Agenten (optional)",
  "Already allowed on this Mac.": "Auf diesem Mac schon erlaubt.",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "Du kannst das überspringen. Es ist auch unter Einstellungen › Rechner, und Agenten fragen, wenn eine Aufgabe es braucht.",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "Nutze claude, codex und specweave auch im Terminal. Fügt deiner Shell-Startdatei einen markierten Block hinzu; du kannst das jederzeit unter Einstellungen > Allgemein ausschalten.",
  "Your Connect sign-in ends at {time}": "Deine Connect-Anmeldung endet um {time}",
  "Sign in again to keep reaching {machines} from this window.":
    "Melde dich erneut an, um {machines} weiter von diesem Fenster aus zu erreichen.",
  "Sign in again now": "Jetzt erneut anmelden",
  "SpecWithCode Connect did not accept this sign-in":
    "SpecWithCode Connect hat diese Anmeldung nicht angenommen",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "Melde dich erneut an, um deine Rechner über SpecWithCode Connect zu erreichen.",
  "Sign in again": "Erneut anmelden",
  first: "zuerst",
  "None of the ready agents runs a model on this list.":
    "Keiner der bereiten Agenten nutzt ein Modell auf dieser Liste.",
  "No reviewer yet.": "Noch kein Prüfer.",
  "A review needs a model from a second family, such as {first} or {second}.":
    "Eine Prüfung braucht ein Modell aus einer zweiten Familie, etwa {first} oder {second}.",
  "Add one": "Eines hinzufügen",
  "+{n} more": "+{n} weitere",
  "Ready once an agent is signed in.": "Bereit, sobald ein Agent angemeldet ist.",
  // 1398: the first feature guide and its offer.
  "Your first feature": "Deine erste Funktion",
  "Turn SpecWeave on": "SpecWeave einschalten",
  "Ask for it whole": "Alles auf einmal anfragen",
  "Read the review": "Review lesen",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "Dieses Projekt hat noch keine Pläne und kein Board. Schalte SpecWeave ein.",
  "Show me": "Zeig es mir",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "Frag die ganze Funktion in einer Anfrage an. Deine Agenten planen sie, bauen sie, prüfen sie und schließen sie ab.",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "Frag die ganze Funktion in einer Anfrage an. Deine Agenten planen sie, bauen sie und schließen sie ab.",
  "Write it for me": "Für mich schreiben",
  "Open the thread": "Thread öffnen",
  Planning: "Planung",
  "Working: {done} of {total} tasks": "In Arbeit: {done} von {total} Aufgaben",
  "In review": "Im Review",
  "Fixing what the review found": "Behebt, was das Review gefunden hat",
  "When the card is in Done, open it and read what the review found.":
    "Sobald die Karte in Erledigt ist, öffne sie und lies, was das Review gefunden hat.",
  "Open the review": "Review öffnen",
  Ship: "Freigegeben",
  "Fix first": "Erst beheben",
  "No verdict": "Kein Urteil",
  "A reviewer": "Ein Reviewer",
  "Reviewed by {model}, the same family that built it.":
    "Geprüft von {model}, aus derselben Familie, die sie gebaut hat.",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "Es lief kein Review. Ein Review braucht ein Modell aus einer zweiten Familie, etwa {codex} oder {muse}.",
  "No review is recorded for this feature.": "Für diese Funktion ist kein Review erfasst.",
  "Skip this step": "Schritt überspringen",
  "Leave the guide": "Anleitung verlassen",
  "Waiting on this step. The Board tab says what went wrong.":
    "Dieser Schritt wartet. Der Tab Board sagt, was schiefging.",
  "Waiting on this step. The coordinator's last message says why.":
    "Dieser Schritt wartet. Die letzte Nachricht des Koordinators sagt, warum.",
  "That is the loop: plan, board, work, review, done.":
    "Das ist der Ablauf: Plan, Board, Arbeit, Review, erledigt.",
  "Review finished features in all projects on this Mac":
    "Fertige Funktionen in allen Projekten auf diesem Mac prüfen",
  "Each review uses the reviewer's plan.": "Jedes Review nutzt das Abo des Reviewers.",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "Für alle Projekte auf diesem Mac eingeschaltet. Jedes Review nutzt das Abo des Reviewers.",
  "Remove the sample project": "Beispielprojekt entfernen",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "{name} aus SpecWithCode entfernen? Ordner und Dateien bleiben auf der Festplatte.",
  "Build a first feature": "Bau eine erste Funktion",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "Deine Agenten planen und bauen eine kleine Funktion, und ein anderes Modell prüft sie, mit deinen eigenen Abos.",
  "Try a first feature": "Erste Funktion ausprobieren",
  "Sign in an agent first": "Melde zuerst einen Agenten an",
  "Continue your first feature": "Mach mit deiner ersten Funktion weiter",
  "Your sample project is where you left it.": "Dein Beispielprojekt ist da, wo du aufgehört hast.",
  "Open it": "Öffnen",
  "Dismiss Build a first feature": "Bau eine erste Funktion ausblenden",
  "First feature guide": "Anleitung zur ersten Funktion",
  "Automatic review is still on for the sample":
    "Automatisches Review ist im Beispiel noch eingeschaltet",
  done: "erledigt",
  skipped: "übersprungen",
  Reviews: "Reviews",
  "Removed {name}": "{name} entfernt",
  "Its folder and files stay on disk.": "Ordner und Dateien bleiben auf der Festplatte.",
  "The guide could not be updated. Try again.":
    "Die Anleitung konnte nicht aktualisiert werden. Versuch es noch einmal.",
  "The setting was not saved. Try again.":
    "Die Einstellung wurde nicht gespeichert. Versuch es noch einmal.",
  "The sample project was not removed. Try again.":
    "Das Beispielprojekt wurde nicht entfernt. Versuch es noch einmal.",
  "Could not make the sample project": "Das Beispielprojekt konnte nicht angelegt werden",
  "The sample project has no first commit": "Das Beispielprojekt hat keinen ersten Commit",
  "The sample project is ready": "Das Beispielprojekt ist bereit",
  "It appears in the sidebar once this window catches up.":
    "Es erscheint in der Seitenleiste, sobald dieses Fenster aktuell ist.",
  "This connection cannot change the settings of this Mac.":
    "Diese Verbindung kann die Einstellungen dieses Mac nicht ändern.",
  "How much longer work takes with {setting}": "Wie viel länger die Arbeit mit „{setting}“ dauert",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "Kann die Arbeit deutlich verlängern: In Messungen dauerte geprüfte Arbeit im Median 2,6-mal so lange wie dieselbe Arbeit vor dem Review (die Hälfte der Läufe 1,6- bis 3,6-mal), weil jede Review-Runde und ihre Korrekturen Zeit kosten.",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "Kann die Arbeit verlängern: Jede Konsultation kostet etwa 2 Minuten. In Messungen dauerten Threads mit Konsultationen etwa 1,1-mal so lange, jeder zehnte 1,4-mal so lange oder länger.",
  "{count} not done": "{count} nicht erledigt",
  "Project folder is {count} commit behind {branch}":
    "Projektordner ist {count} Commit hinter {branch}",
  "Project folder is {count} commits behind {branch}":
    "Projektordner ist {count} Commits hinter {branch}",
  "Last fetched just now.": "Zuletzt gerade eben abgerufen.",
  "Last fetched {age} ago.": "Zuletzt vor {age} abgerufen.",
  "From worktree {name}": "Aus Worktree {name}",
  "From {branch}": "Aus {branch}",
  "From {branch}, fetched just now": "Aus {branch}, gerade eben abgerufen",
  "From {branch}, fetched {age} ago": "Aus {branch}, vor {age} abgerufen",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "Das ist die neueste Kopie des Inkrements. Die Kopie im Projektordner ist älter oder fehlt.",
  "This copy's files could not be read on this machine.":
    "Die Dateien dieser Kopie konnten auf diesem Rechner nicht gelesen werden.",
  "Review stays here: no permitted reviewer on {machine}":
    "Das Review bleibt hier: kein zugelassener Reviewer auf {machine}",
  "Review stays here: update SpecWithCode on {machine}":
    "Das Review bleibt hier: SpecWithCode auf {machine} aktualisieren",
  "Close. The code stays in Settings > Machines.":
    "Schließen. Der Code bleibt unter Einstellungen > Rechner.",
  "Waiting for {machine}": "Warte auf {machine}",
  "Waiting for machines to allow this device": "Warte, bis Rechner dieses Gerät zulassen",
  "Waiting to join": "Wartet auf Beitritt",
  "Sign in or switch account": "Anmelden oder Konto wechseln",
  "Reinstall or update": "Neu installieren oder aktualisieren",
  "Pick command": "Befehl wählen",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "Die Anmeldung scheint abgelaufen oder fehlt. Melde dich erneut an, mit diesem oder einem anderen Konto.",
  "The install looks broken. Reinstall or update it, then check again.":
    "Die Installation scheint defekt. Installiere neu oder aktualisiere, dann prüfe erneut.",
  "The command could not be started. Pick the command to run, or reinstall.":
    "Der Befehl ließ sich nicht starten. Wähle den Befehl aus oder installiere neu.",
  "Checked at {time}. Still not working.": "Geprüft um {time}. Funktioniert noch nicht.",
  "Checked at {time}.": "Geprüft um {time}.",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "Dieser Ordner gehört zu einer Terminalsitzung und verschwindet, wenn sie endet. Die App sucht den Befehl bei der nächsten Prüfung neu.",
  Pending: "Ausstehend",
  "Held on {machine}": "Angehalten auf {machine}",
  "Waiting for confirmation": "Wartet auf Bestätigung",
  Resumed: "Fortgesetzt",
  "Resumed on {machine}": "Auf {machine} fortgesetzt",
  "Ready on {machine}": "Bereit auf {machine}",
  Stayed: "Geblieben",
  "Not held yet": "Noch nicht angehalten",
  "Paused on {machine}, not sent yet": "Auf {machine} pausiert, noch nicht gesendet",
  "{machine} has not answered yet": "{machine} hat noch nicht geantwortet",
  "Sent at {time}. {machine} has not answered yet":
    "Um {time} gesendet. {machine} hat noch nicht geantwortet",
  "Its interrupted run continues there": "Der unterbrochene Lauf geht dort weiter",
  "Idle. Installed on {machine}; nothing started":
    "Inaktiv. Auf {machine} eingerichtet; nichts gestartet",
  "It stays on {machine}": "Er bleibt auf {machine}",
  "{target} did not accept it. It runs on {source} again":
    "{target} hat ihn nicht angenommen. Er läuft wieder auf {source}",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "Rechner mit demselben Konto oder unbekannter Nutzung werden nie automatisch gewählt, und es wird kein anderer Track verwendet.",
  "{track} track is out on every machine": "Der Track {track} ist auf jedem Rechner aufgebraucht",
  "1 thread stays on {machine}. Nothing moves.":
    "1 Thread bleibt auf {machine}. Nichts wird verschoben.",
  "{n} threads stay on {machine}. Nothing moves.":
    "{n} Threads bleiben auf {machine}. Nichts wird verschoben.",
  "Next reset: {machine} at {time}": "Nächste Zurücksetzung: {machine} um {time}",
  "Checked again then.": "Dann wird erneut geprüft.",
  "Reset unknown": "Zurücksetzung unbekannt",
  "No eligible sign-in reports when it resets.":
    "Keine geeignete Anmeldung meldet, wann sie zurückgesetzt wird.",
  "Threads finished": "Abgeschlossene Threads",
  Wait: "Warten",
  "Open on {machine}": "Auf {machine} öffnen",
  "Resume here": "Hier fortsetzen",
  "It is being sent now, so it was not released. Nothing changed.":
    "Er wird gerade gesendet und wurde deshalb nicht freigegeben. Nichts hat sich geändert.",
  "Hand off progress": "Fortschritt der Übergabe",
  "This machine keeps no record of that hand off any more.":
    "Dieser Rechner hat keinen Eintrag mehr zu dieser Übergabe.",
  "All {n} on {machine}": "Alle {n} auf {machine}",
  "{f} of {n} finished": "{f} von {n} abgeschlossen",
  "{f} of {n} finished: {counts}": "{f} von {n} abgeschlossen: {counts}",
  "{track} track out of tokens on {machine}": "Track {track} hat auf {machine} keine Tokens mehr",
  "Out of tokens on {machine}": "Keine Tokens mehr auf {machine}",
  "You asked to hand off": "Du hast eine Übergabe angefordert",
  "You asked to continue on {machine}": "Du wolltest auf {machine} fortfahren",
  "You asked to hand off to {machine}": "Du hast die Übergabe an {machine} angefordert",
  "Hand off “{project}”": "„{project}“ übergeben",
  "Hand off “{project}” to {machine}": "„{project}“ an {machine} übergeben",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "Warten ist kein Fehlschlag. {source} führt keinen dieser Threads aus, solange {target} nicht geantwortet hat.",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "Bereit heißt inaktiv eingerichtet: Auf {machine} startet nichts, bis du schreibst.",
  "{n} resumed": "{n} fortgesetzt",
  "{n} ready": "{n} bereit",
  "{n} stayed": "{n} geblieben",
  "{n} failed": "{n} fehlgeschlagen",
  "Hand off work from {machine}": "Arbeit von {machine} übergeben",
  "Scope: {project}": "Umfang: {project}",
  "Scope: every project on {machine}": "Umfang: jedes Projekt auf {machine}",
  "Handing off…": "Wird übergeben…",
  "Nothing can go": "Nichts kann gehen",
  "Hand off to {machine}": "An {machine} übergeben",
  "Hand off": "Übergeben",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "Hake an, was geht. Es läuft auf dem Rechner weiter, den du auswählst. Was nicht gehen kann, bleibt unverändert hier, mit dem Grund.",
  "Hand off to": "Übergeben an",
  "Running ({n})": "Läuft ({n})",
  "Running threads": "Laufende Threads",
  Goes: "Geht",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} schließt diese Übergabe selbst ab. Du kannst das hier schließen.",
  "This machine can't hand threads off yet.": "Dieser Rechner kann Threads noch nicht übergeben.",
  "Hand off work to another machine": "Arbeit an einen anderen Rechner übergeben",
  "Hand off every project on this machine": "Jedes Projekt auf diesem Rechner übergeben",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} hat nicht mehr jeden Thread dieser Übergabe gespeichert, diese Liste ist also unvollständig.",
  "Show hand off progress": "Fortschritt der Übergabe anzeigen",
  "Nothing in {project} on {machine} can go.": "Nichts in {project} auf {machine} kann gehen.",
  "Nothing here can go.": "Nichts von hier kann gehen.",
  "Waiting for your next message ({n})": "Wartet auf deine nächste Nachricht ({n})",
  "Waiting for your next message": "Wartet auf deine nächste Nachricht",
  "Stays ({n})": "Bleibt ({n})",
  "Stays here": "Bleibt hier",
  "Answer it first": "Beantworte es zuerst",
  "The personal assistant stays on this machine.":
    "Der persönliche Assistent bleibt auf diesem Rechner.",
  "Its queued messages do not travel in a hand off by hand yet.":
    "Seine Nachrichten in der Warteschlange gehen bei einer Übergabe von Hand noch nicht mit.",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "Bis zu {n} Threads gehen in einer Übergabe. Übergib den Rest danach.",
  "{provider} sign-in expired on {machine}": "{provider}-Anmeldung auf {machine} abgelaufen",
  "{provider} sign-in expired": "{provider}-Anmeldung abgelaufen",
  "{from} can start work on {to}": "{from} kann Arbeit auf {to} starten",
  "{from} can't start work on {to}": "{from} kann keine Arbeit auf {to} starten",
  "Allow it on {there} in Settings > Machines":
    "Erlaube es auf {there} unter Einstellungen > Rechner",
  "Set up {here} to start work on {there}": "{here} einrichten, um Arbeit auf {there} zu starten",
  "Change what {here} may do on {there}": "Ändern, was {here} auf {there} darf",
  "Only on {machine}": "Nur auf {machine}",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} kann Arbeit auf {here} starten: Agents auf {there} dürfen Threads in den Projekten von {here} starten. Stoppen lehnt neue Arbeit sofort ab; Threads, die schon laufen, stoppen 2 Minuten später. {here} kann Arbeit auf {there} starten: Agents auf {here} dürfen dort Threads starten, bis zu dem Zugriff, den {there} erlaubt.",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "Nur {machineLabel} kann das erlauben. Öffne auf {machineLabel} Einstellungen > Rechner und suche die Karte von {hereLabel}: Bietet sie „Verbinden“ an, verbinde zuerst, dann wähle „Erlauben…“.",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "Noch nicht eingerichtet. Schritt 1: Füge {machineLabel} hinzu, damit der Server von {hereLabel} ihn erreicht. Schritt 2: Erlauben.",
  "Its app": "Seine App",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "Wenn die App dieses Rechners diesen hier öffnet, fragt sie einmal nach einem Code: Der Code erscheint dort, und du gibst ihn hier ein.",
  Column: "Säulen",
  "Runs as administrator on {host}": "Läuft als Administrator auf {host}",
  "Changes system settings: {items}": "Ändert Systemeinstellungen: {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "Ein lokaler Passwortdialog auf {host} authentifiziert sudo. App, Server und Protokolle von SpecWithCode sehen es nie.",
  "Open in Terminal": "In Terminal öffnen",
  "Waiting for your password on {host}": "Warte auf dein Passwort auf {host}",
  "Enter the password on {host}'s screen": "Gib das Passwort auf dem Bildschirm von {host} ein",
  "Password not given. Nothing has run.": "Kein Passwort eingegeben. Nichts wurde ausgeführt.",
  "Nobody answered on {host}. Nothing has run.":
    "Auf {host} hat niemand geantwortet. Nichts wurde ausgeführt.",
  "Password not accepted. Nothing has run.": "Passwort nicht akzeptiert. Nichts wurde ausgeführt.",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "Dafür ist ein Administratorpasswort nötig. Führe es in einem Terminal auf {host} aus.",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "In Terminal auf {host} geöffnet. Die Ausgabe bleibt dort. Terminal hat einen eigenen Schalter für Festplattenvollzugriff, getrennt von dem für SpecWithCode.",
  "This command is asking for an administrator password.":
    "Dieser Befehl fragt nach einem Administratorpasswort.",
  "Run again with the Mac's prompt": "Mit der Abfrage des Mac erneut ausführen",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "macOS hat eine geschützte Datei blockiert. {app} hat auf {host} keinen Festplattenvollzugriff. Auch damit bleibt diese Datei vielleicht gesperrt.",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "macOS hat diese Datei sogar für einen Administrator blockiert. Manche Systemdateien schützt macOS selbst.",
  "macOS blocked a protected file.": "macOS hat eine geschützte Datei blockiert.",
  "Computer use": "Computersteuerung",
  "In-app browser": "In-App-Browser",
  Simulators: "Simulatoren",
  "Agents use your signed-in Chrome, through the extension.":
    "Agenten nutzen dein angemeldetes Chrome über die Erweiterung.",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "Agenten sehen den Bildschirm, klicken und tippen in Mac-Apps. Nur auf dem Mac.",
  "A browser inside the app for testing sites and screenshots.":
    "Ein Browser in der App zum Testen von Websites und für Screenshots.",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "iOS-Simulator und Android-Emulator. Sie brauchen Xcode oder Android Studio.",
  "Chrome settings": "Chrome-Einstellungen",
  Paired: "Gekoppelt",
  "Needs setup": "Einrichtung nötig",
  "Mac only": "Nur Mac",
  "Built into SpecWithCode": "In SpecWithCode eingebaut",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "Diese gehören zur App. Du fügst sie nie als MCP-Server hinzu, deshalb stehen sie nicht in der Liste unten.",
  "Web address": "Webadresse",
  "Program on this machine": "Programm auf diesem Computer",
  "Web address (SSE)": "Webadresse (SSE)",
  "Unknown kind": "Unbekannte Art",
  "{tool}: from the {plugin} plugin": "{tool}: aus dem Plugin {plugin}",
  "{tool}: only in the folder {folder}": "{tool}: nur im Ordner {folder}",
  "{tool}: from this project's folder": "{tool}: aus dem Ordner dieses Projekts",
  "No MCP servers on {machine} yet": "Noch keine MCP-Server auf {machine}",
  "Turn it on in {tool}.": "Schalte ihn in {tool} ein.",
  "Search servers": "Server suchen",
  "No server matches the search.": "Kein Server passt zur Suche.",
  "AI tools that have it": "KI-Tools, die ihn haben",
  "{tool}, off": "{tool}, aus",
  "{tool}, broken entry": "{tool}, fehlerhafter Eintrag",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "MCP-Server geben deinen Agenten zusätzliche Werkzeuge, etwa Higgsfield für Video oder Linear für Tickets.",
  "Your servers on {machine}": "Deine Server auf {machine}",
  "Compare by AI tool": "Nach KI-Tool vergleichen",
  "Enter details by hand": "Details von Hand eingeben",
  Undone: "Rückgängig gemacht",
  "Turned off": "Ausgeschaltet",
  "Turned on": "Eingeschaltet",
  Removed: "Entfernt",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "Einige Konfigurationsdateien konnten nicht gelesen werden, die Liste ist daher vielleicht unvollständig. „Nach KI-Tool vergleichen“ zeigt, welche.",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "SpecWithCode liest die Konfigurationsdateien jedes Tools auf {machine}. Ob ein Server angemeldet ist oder läuft, ist daraus nicht zu erkennen.",
  "Scanned {when}.": "Gescannt: {when}.",
  "No MCP servers yet.": "Noch keine MCP-Server.",
  "Where is the code?": "Wo steht der Code?",
  "Open SpecWithCode on {device}.": "Öffne SpecWithCode auf {device}.",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "Der Code für {machine} steht oben auf dem Bildschirm unter „Allow this phone“.",
  "Check that it also shows ID {id}.": "Prüfe, dass dort auch ID {id} steht.",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "Öffne auf {device} in SpecWithCode einen Chat auf {machine}. Dort steht der Code.",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "Kein Code dort? Aktualisiere SpecWithCode auf {device} und öffne es erneut.",
  "Open SpecWithCode on the device that is asking.":
    "Öffne SpecWithCode auf dem Gerät, das anfragt.",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "Öffne auf dem Gerät, das anfragt, in SpecWithCode einen Chat auf {machine}. Dort steht der Code.",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "Kein Code dort? Aktualisiere SpecWithCode auf diesem Gerät und öffne es erneut.",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "Der Code für {machine} steht auf einer Karte in der App und unter Einstellungen > Rechner bei „Wartet auf Beitritt“.",
  "The code is shown where it lists {machine} as waiting for approval.":
    "Der Code steht dort, wo {machine} als wartend auf Freigabe aufgeführt ist.",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "Jedes Gerät zeigt seinen Code dort, wo {machine} als wartend auf Freigabe aufgeführt ist. Auf einem iPhone: oben auf dem Bildschirm oder in einem Chat auf {machine}.",
  "Later hides it in every window of this machine.":
    "„Später“ blendet es in jedem Fenster dieses Rechners aus.",
  // Quick guides on Overview.
  "Plan an increment": "Plane ein Inkrement",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "Öffne das Board deines Projekts und wähle bei Bedarf „SpecWeave einrichten“. Bitte den Koordinator, eine Funktion zu planen. Das Inkrement hält Ziel, Prüfkriterien und Aufgaben fest.",
  "Follow it on the Board": "Im Board verfolgen",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "Öffne die Karte, um die Spezifikation und den Aufgabenfortschritt zu sehen. Sieh in den Akzeptanzkriterien nach, was geprüft wurde.",
  "Read the evidence": "Prüfnachweise lesen",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "Öffne vor der Veröffentlichung die fertige Karte und lies die Testergebnisse und etwaige Review-Befunde.",
  Artifacts: "Artefakte",
  "Create an artifact": "Artefakt erstellen",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "Artefakte sind Projektergebnisse wie Berichte, Tabellen, Dokumente und Whiteboards. Bitte einen Agenten darum oder wähle „Neu“ unter „Artefakte“.",
  "Open it from Artifacts": "Unter „Artefakte“ öffnen",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "Wähle die Datei unter „Artefakte“ im Projekt oder öffne sie über die Karte, die der Agent im Thread geteilt hat.",
  "Edit where supported": "Im Editor bearbeiten",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "Tabellen, Dokumente und Whiteboards haben eigene Editoren. Speichere, wenn der Editor die Option anbietet. Bei reinen Vorschauen bearbeitest du die Quelle oder bittest den Agenten um Änderungen.",
  "Multiple machines": "Mehrere Computer",
  "Join a machine": "Computer verbinden",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "Melde dich am neuen Computer bei Connect an und wähle einen Computer aus. Gib dort den Code des neuen Computers ein. Prüfe am neuen Computer den Zugriff und wähle „Erlauben“.",
  "Sync project files": "Projektdateien synchronisieren",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "Wähle im Computermenü des Projekts {sync} für vorhandene Kopien oder {add}, wenn das Projekt am Ziel fehlt. Prüfe die Änderungen vor der Bestätigung.",
  "Hand off unfinished work": "Offene Arbeit übergeben",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "Öffne auf dem Ausgangscomputer die Übergabe mit /away. Wähle das Ziel, prüfe die Threads und bestätige. Verfolge den Fortschritt im Übergabefenster.",
  "Quick guides": "Kurzanleitungen",
};
