import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsFr: PhraseCatalog = {
  "From your claude.ai account ({machine})": "Depuis votre compte claude.ai ({machine})",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "Claude Code sur {machine} les reçoit du compte claude.ai auquel il est connecté. Ajoutez-les ou supprimez-les dans claude.ai > Paramètres > Connecteurs. Seuls les fils Claude Code sur {machine} les utilisent ; une autre machine peut être connectée à un autre compte.",
  "Not responding": "Ne répond pas",
  "Checking {machine}…": "Vérification de {machine}…",
  "Claude Code on {machine} did not answer.": "Claude Code sur {machine} n'a pas répondu.",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "Claude Code sur {machine} n'est pas connecté à claude.ai.",
  "Update Persi on {machine} to see its claude.ai connectors.":
    "Mettez à jour Persi sur {machine} pour voir ses connecteurs claude.ai.",
  "This claude.ai account has no connectors.": "Ce compte claude.ai n'a aucun connecteur.",
  "As reported by Claude Code on {machine}, {time}": "Selon Claude Code sur {machine}, {time}",
  "Sign in once": "Se connecter une fois",
  "Run it in a terminal on {machine}": "Exécutez-la dans un terminal sur {machine}",
  "Sign in from Claude Code on {machine}: /mcp":
    "Connectez-vous depuis Claude Code sur {machine} : /mcp",
  "Copy command: {name}": "Copier la commande : {name}",
  "Your sign-in cannot read the tools on {machine}.":
    "Votre connexion ne peut pas lire les outils de {machine}.",
  "Connectors: {count}. Need sign-in: {waiting}.":
    "Connecteurs : {count}. Connexion requise : {waiting}.",
  "Check connectors": "Vérifier les connecteurs",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "La vérification interroge Claude Code sur {machine}, qui contacte chacun de ses serveurs.",
  "Claude Code on {machine} also has this from your claude.ai account.":
    "Sur {machine}, Claude Code dispose aussi de ce serveur via votre compte claude.ai.",
  "In Gemini CLI on {machine}, type": "Dans Gemini CLI sur {machine}, saisissez",
  "Copilot asks you to sign in the first time a thread uses it.":
    "Copilot vous demande de vous connecter la première fois qu’un fil utilise ce serveur.",
};
