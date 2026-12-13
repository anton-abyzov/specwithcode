import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackDe: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.":
    "Eine Client ID besteht aus zwei Zahlen, getrennt durch einen Punkt.",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "Eine Nachricht wird erst in deinem Namen gepostet, wenn du auf einer Karte mit ihrem genauen Text auf Senden drückst (chat.postMessage).",
  "Address Slack sent you to": "Adresse, zu der Slack dich geschickt hat",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "Agents finden einen privaten Kanal, in dem du bist, über seinen #Namen (conversations.list).",
  "Agents find a public channel by its #name (conversations.list).":
    "Agents finden einen öffentlichen Kanal über seinen #Namen (conversations.list).",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "Agents lesen private Kanäle, in denen du bist, und ihre Threads (conversations.history).",
  "Agents read public channels and their threads (conversations.history).":
    "Agents lesen öffentliche Kanäle und ihre Threads (conversations.history).",
  "Agents search the messages you can see (search.messages).":
    "Agents durchsuchen die Nachrichten, die du sehen kannst (search.messages).",
  "Connect Slack": "Slack verbinden",
  "Could not change project access": "Projektzugriff konnte nicht geändert werden",
  "Could not disconnect Slack": "Slack konnte nicht getrennt werden",
  "Could not finish Slack sign-in": "Slack-Anmeldung konnte nicht abgeschlossen werden",
  "Could not remove Slack": "Slack konnte nicht entfernt werden",
  "Could not save the Client ID": "Die Client ID konnte nicht gespeichert werden",
  "Could not start Slack sign-in": "Slack-Anmeldung konnte nicht gestartet werden",
  "Create your Slack app": "Eigene Slack-App erstellen",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "Trennen vergisst die Anmeldung und behält die Client ID und den Zugriff jedes Projekts.",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "Jede Berechtigung, die deine Slack-App erteilt, und warum Persi sie braucht.",
  "Find private channels": "Private Kanäle finden",
  "Find public channels": "Öffentliche Kanäle finden",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "Schließe im {a} ab. Diese Seite aktualisiert sich, wenn Slack dich zurückschickt.",
  Granted: "Erteilt",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "Öffne in deiner neuen App „Basic Information“ und kopiere die Client ID. Sie ist nicht geheim, und ein Client Secret wird nicht gebraucht.",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "Lass Agents die Slack-Kanäle durchsuchen und lesen, die du sehen kannst. Sie posten in deinem Namen erst, wenn du auf einer Karte mit der genauen Nachricht auf Senden drückst.",
  "Messages show who wrote them by name (users.info).":
    "Nachrichten zeigen den Namen ihres Absenders (users.info).",
  "No access": "Kein Zugriff",
  "No projects yet. Add one to let its agents use Slack.":
    "Noch keine Projekte. Füge eines hinzu, damit seine Agents Slack nutzen können.",
  "Not granted": "Nicht erteilt",
  "Paste the Client ID": "Client ID einfügen",
  Personal: "Persönlich",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "Persönliche Projekte dürfen von Anfang an suchen und lesen. Andere Projekte starten ohne Zugriff; schalte nur ein, was ihre Agents brauchen.",
  "Projects on this machine": "Projekte auf diesem Rechner",
  "Read private channels": "Private Kanäle lesen",
  "Read public channels": "Öffentliche Kanäle lesen",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "Entfernen vergisst die Anmeldung, die Client ID und den Slack-Zugriff aller Projekte auf diesem Rechner.",
  "Search and read": "Suchen und lesen",
  "Search messages": "Nachrichten durchsuchen",
  "Search, read and send with approval": "Suchen, lesen und mit Freigabe senden",
  "Send as you, after you approve": "In deinem Namen senden, nachdem du freigibst",
  "Send with approval": "Mit Freigabe senden",
  "Send with approval only": "Nur mit Freigabe senden",
  "Set up Slack": "Slack einrichten",
  "Show names": "Namen anzeigen",
  "Signed in as {name}": "Angemeldet als {name}",
  "Signing in": "Anmeldung läuft",
  Slack: "Slack",
  "Slack app Client ID": "Client ID der Slack-App",
  "Slack asks you to allow the permissions, then sends you back here.":
    "Slack bittet dich, die Berechtigungen zu erlauben, und schickt dich dann hierher zurück.",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "Slack hat nicht jede Berechtigung erteilt. Prüfe die „User Token Scopes“ der App und melde dich dann erneut an.",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "Slack akzeptiert diese Anmeldung nicht mehr. Melde dich erneut an; der Zugriff jedes Projekts bleibt erhalten.",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "Slack öffnet sich mit dem Namen der App, der Rückkehradresse und den sieben Berechtigungen unten bereits ausgefüllt. Wähle deinen Workspace und erstelle die App.",
  "Slack permissions": "Slack-Berechtigungen",
  "Slack project access": "Slack-Projektzugriff",
  "Slack returns to {redirectUrl}.": "Slack kehrt zu {redirectUrl} zurück.",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Slack kehrt zu {redirectUrl} zurück. Läuft Persi auf einem anderen Rechner, lädt diese Seite nicht: Kopiere die Adresse aus dem Browser und füge sie hier ein.",
  "Slack search and read for {title}": "Slack suchen und lesen für {title}",
  "Slack send with approval for {title}": "Slack mit Freigabe senden für {title}",
  "Slack sign-in tab": "Slack-Anmeldetab",
  "Slack workspace": "Slack-Workspace",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "Der Persi-Dienst, mit dem diese App verbunden ist (Version {serverVersion}), ist älter als die Slack-Unterstützung. Aktualisiere diesen Dienst, um sie zu nutzen.",
  "What Persi may do in Slack": "Was Persi in Slack darf",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "Du meldest dich mit einer eigenen Slack-App an, daher wird nichts mit Persi geteilt. Die Anmeldung bleibt auf diesem Rechner.",
};
