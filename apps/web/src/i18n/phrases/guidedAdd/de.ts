import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddDe: PhraseCatalog = {
  "The machine did not confirm the change.": "Der Computer hat die Änderung nicht bestätigt.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "Verwende einen Namen, der mit einem Buchstaben beginnt: Buchstaben, Ziffern, - und _.",
  "Tick at least one tool.": "Hake mindestens ein Tool an.",
  "Fill in {key} first.": "Fülle zuerst {key} aus.",
  "The machine did not show the change.": "Der Computer hat die Änderung nicht angezeigt.",
  "Add a server": "Server hinzufügen",
  "Add {server}": "{server} hinzufügen",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "Füge ein, was die Einrichtungsseite des Servers dir gibt: eine Webadresse, einen Befehl oder einen Einstellungsblock.",
  "Web address, command or settings block": "Webadresse, Befehl oder Einstellungsblock",
  "Popular servers": "Beliebte Server",
  "What will be added": "Was hinzugefügt wird",
  Kind: "Art",
  Address: "Adresse",
  "In each tool, if the server asks for it.": "In jedem Tool, falls der Server danach fragt.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "Das ist ein Programm. Es läuft auf jedem Computer, den du anhakst, mit den Rechten deines Kontos.",
  "Which AI tools get it": "Welche KI-Tools ihn bekommen",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode kann {tool} keine Webadressen hinzufügen",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "Jedes Tool führt seine eigene Liste. Ein Thread sieht diesen Server, wenn das Tool, auf dem er läuft, angehakt ist. Grok Build-Threads lesen die Liste von Claude Code.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Andere KI-Tools wie Cursor oder Gemini CLI erscheinen hier, sobald sie auf {machine} installiert sind.",
  Where: "Wo",
  "Also add on": "Auch hinzufügen auf",
  "This overlaps with something built in": "Das überschneidet sich mit etwas Eingebautem",
  "Open {page}: {tool}": "{page} öffnen: {tool}",
  "Add anyway": "Trotzdem hinzufügen",
  "Checking {machine}…": "{machine} wird geprüft…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "Nichts wird geschrieben, bis du speicherst. Eine Sicherung bleibt erhalten, du kannst es also rückgängig machen.",
  "Cannot be added on {machine}": "Kann auf {machine} nicht hinzugefügt werden",
  "Not added": "Nicht hinzugefügt",
  "Where it was added": "Wo er hinzugefügt wurde",
  "One step left: sign in once in each tool":
    "Noch ein Schritt: Melde dich einmal in jedem Tool an",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "Falls {server} eine Anmeldung verlangt, erledige sie einmal in jedem Tool. SpecWithCode kann nicht sehen, ob du angemeldet bist, und rät deshalb nicht.",
  "In a terminal on {machine}, run": "In einem Terminal auf {machine} ausführen",
  "Tools pick the change up when they next start.":
    "Tools übernehmen die Änderung beim nächsten Start.",
  "This sign-in cannot change files on {machine}":
    "Diese Anmeldung kann keine Dateien auf {machine} ändern",
  "Update SpecWithCode on {machine} to add servers from here.":
    "Aktualisiere SpecWithCode auf {machine}, um von hier aus Server hinzuzufügen.",
  "None of the ticked AI tools is installed on {machine}.":
    "Keines der angehakten KI-Tools ist auf {machine} installiert.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "Ein Tool auf {machine} hat bereits einen Server namens {name}. {machine} wird übersprungen. Benenne diesen um oder entferne den anderen, um den Computer einzubeziehen.",
  "Agents here already browse and click in your signed-in Chrome.":
    "Agenten hier surfen und klicken bereits in deinem angemeldeten Chrome.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "Dieser Server ergänzt die Entwicklertools von Chrome, etwa Performance-Traces und Netzwerkprotokolle.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "Agenten hier öffnen bereits Seiten, klicken und machen Screenshots im In-App-Browser.",
  "This server adds a separate browser that it starts itself.":
    "Dieser Server ergänzt einen separaten Browser, den er selbst startet.",
  "Agents here already see the screen, click and type in Mac apps.":
    "Agenten hier sehen bereits den Bildschirm, klicken und tippen in Mac-Apps.",
  "This server adds its own way of controlling the screen.":
    "Dieser Server ergänzt seine eigene Art, den Bildschirm zu steuern.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "Agenten hier öffnen bereits den iOS Simulator und den Android Emulator.",
  "This server adds its own simulator commands.":
    "Dieser Server ergänzt seine eigenen Simulator-Befehle.",
  "On {machine} only.": "Nur auf {machine}.",
  "Save on {machines}": "Auf {machines} speichern",
  "This is not a web address, a command or a settings block.":
    "Das ist keine Webadresse, kein Befehl und kein Einstellungsblock.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "Das ist ein SSE-Server. SpecWithCode fügt Webadressen hinzu, die Streamable HTTP verwenden; frag den Anbieter nach dieser Adresse.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "Der Programmpfad {command} ist relativ und wäre daher nicht für jedes Tool dieselbe Datei. Verwende den vollständigen Pfad.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode kann die {cli}-Option {flag} nicht auf andere Tools übertragen. Entferne sie oder nutze „Details von Hand eingeben“.",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Dieser Befehl verwendet {feature}, was eine Einstellungsdatei nicht aufnehmen kann. Füge den einfachen Befehl ein, der den Server startet.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode liest Zeilen der Form „{cli} mcp add …“. Diese hier lautet „{cli} mcp {verb}“.",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "Die Einstellung „{key}“ funktioniert nur in dem Tool, für das dieser Block geschrieben wurde, daher kann SpecWithCode sie den anderen nicht hinzufügen. Entferne sie oder nutze „Details von Hand eingeben“.",
  "This block has {count} servers. Paste one at a time.":
    "Dieser Block enthält {count} Server. Füge sie einzeln ein.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "Bilder und Video. Anmeldung im Browser, verbraucht deine Higgsfield-Credits.",
  "In the browser, after you add it. No key to paste.":
    "Im Browser, nachdem du ihn hinzugefügt hast. Kein Schlüssel zum Einfügen.",
  "Generations use your Higgsfield credits at the standard rates.":
    "Generierungen verbrauchen deine Higgsfield-Credits zu den Standardpreisen.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Issues, Pull Requests, Codesuche. Benötigt ein persönliches Zugriffstoken.",
  "With a GitHub personal access token, pasted below.":
    "Mit einem persönlichen Zugriffstoken von GitHub, unten eingefügt.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "GitHubs eigene Anleitungen für Claude Code und Codex verwenden ein persönliches Zugriffstoken.",
  "GitHub personal access token": "Persönliches Zugriffstoken von GitHub",
  "Issues and projects. Browser sign-in.": "Tickets und Projekte. Anmeldung im Browser.",
  "Pages and databases. Browser sign-in.": "Seiten und Datenbanken. Anmeldung im Browser.",
  "Only members of a workspace can connect; guests are refused.":
    "Nur Mitglieder eines Workspace können sich verbinden; Gäste werden abgewiesen.",
  "Errors and traces. Browser sign-in.": "Fehler und Traces. Anmeldung im Browser.",
  "Current library docs. No sign-in.": "Aktuelle Bibliotheksdokumentation. Keine Anmeldung.",
  "None needed. An API key from Context7 raises the limits.":
    "Keine nötig. Ein API-Schlüssel von Context7 erhöht die Limits.",
  "Designs and components. Browser sign-in.": "Designs und Komponenten. Anmeldung im Browser.",
  "How many calls you get depends on your Figma plan and seat.":
    "Wie viele Aufrufe du bekommst, hängt von deinem Figma-Tarif und deinem Seat ab.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma lässt nur die KI-Tools auf seiner eigenen Liste zu, etwa Claude Code und Cursor.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "Auf {machine} läuft eine Version, die dir eine Änderung nicht zeigen kann, bevor sie geschrieben wird. Nach dem Update zeigt diese Seite das Feld zum Hinzufügen.",
  "Pick one below, or paste what the server's setup page gives you.":
    "Wähle unten einen aus oder füge ein, was die Einrichtungsseite des Servers dir gibt.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} öffnet zur Anmeldung ein Browserfenster. SpecWithCode kann nicht sehen, ob du angemeldet bist, und rät deshalb nicht.",
  "{machine} did not answer": "{machine} hat nicht geantwortet",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "Anmeldung",
  "a server": "einen Server",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "Der Pfad {path} ist relativ, daher würde jedes Tool ihn in einem anderen Ordner suchen. Verwende den vollständigen Pfad.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "Das Argument {argument} verwendet eine Shell-Variable, die eine Einstellungsdatei nicht enthalten kann. Setze den echten Wert ein.",
  "This block turns the server off. Remove “{key}” to add it.":
    "Dieser Block schaltet den Server aus. Entferne „{key}“, um ihn hinzuzufügen.",
  "This command has a quote that is never closed. Paste the whole command.":
    "In diesem Befehl wird ein Anführungszeichen nie geschlossen. Füge den ganzen Befehl ein.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Dieser Befehl führt in sich einen weiteren Befehl aus, was eine Einstellungsdatei nicht speichern kann. Füge den einfachen Befehl ein, der den Server startet.",
};
