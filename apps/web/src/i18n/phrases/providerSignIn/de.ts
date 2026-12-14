import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInDe: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}": "Andere GitHub-Anmeldungen auf {environmentLabel}",
  "These are not Copilot CLI's own sign-in.": "Das ist nicht die eigene Anmeldung der Copilot CLI.",
  "Installed on {environmentLabel}. Not signed in yet.":
    "Auf {environmentLabel} installiert. Noch nicht angemeldet.",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "Auf {environmentLabel} installiert. Anmeldung noch nicht bestätigt.",
  "Not installed on {environmentLabel} yet.": "Auf {environmentLabel} noch nicht installiert.",
  "Could not read the sign-in state on {environmentLabel}.":
    "Der Anmeldestatus auf {environmentLabel} konnte nicht gelesen werden.",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "Warten, bis {environmentLabel} diesen Anbieter meldet. Sein Anmeldestatus ist noch nicht bekannt.",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "Überspringen lässt diesen Anbieter ohne Anmeldung auf {environmentLabel}. Er kann dort keine Threads ausführen, bis du dich unter Einstellungen > Anbieter anmeldest.",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "Auf {environmentLabel} installiert. Google hat dieses Konto für Gemini CLI abgelehnt.",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Google hat die Anmeldung akzeptiert, unterstützt Gemini CLI aber nicht mehr für private Google-Konten (kostenlos, Google AI Pro oder Ultra). Melde dich mit einem Gemini-API-Schlüssel, Vertex AI oder einer Lizenz für Gemini Code Assist Standard oder Enterprise an.",
  "Use an API key": "API-Schlüssel verwenden",
  "The check did not finish. Try again in a moment.":
    "Die Prüfung wurde nicht abgeschlossen. Versuche es gleich noch einmal.",
  "Check status": "Status prüfen",
  "Could not check the sign-in. Try again.":
    "Anmeldung konnte nicht geprüft werden. Versuche es erneut.",
  "Checked: signed in.": "Geprüft: angemeldet.",
  "Checked: sign-in failed.": "Geprüft: Anmeldung fehlgeschlagen.",
  "Checked: sign-in could not be verified.": "Geprüft: Anmeldung konnte nicht bestätigt werden.",
  "Checked: not signed in yet.": "Geprüft: noch nicht angemeldet.",
  "Check {account} sign-in": "{account}-Anmeldung prüfen",
  "Check sign-in": "Anmeldung prüfen",
  "Checking your {account} sign-in on {environmentLabel}…":
    "Deine {account}-Anmeldung auf {environmentLabel} wird geprüft…",
  "Checking the sign-in on {environmentLabel}…":
    "Die Anmeldung auf {environmentLabel} wird geprüft…",
};
