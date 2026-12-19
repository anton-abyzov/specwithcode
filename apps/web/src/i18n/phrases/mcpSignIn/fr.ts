import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInFr: PhraseCatalog = {
  "Preparing link…": "Préparation du lien…",
  "Approval link ready": "Lien d’autorisation prêt",
  "Back to server list": "Retour à la liste des serveurs",
  "The sign-in stopped on {machine}. Start again.":
    "La connexion s’est arrêtée sur {machine}. Recommencez.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} ne répond plus. Vérifiez à nouveau la connexion quand il sera de retour.",
  "Address the browser showed after approving":
    "Adresse affichée par le navigateur après l’approbation",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "Après l’approbation, la page revient vers {machine}. Si elle ne se charge pas, copiez son adresse depuis la barre d’adresse et collez-la ici.",
  "Checked at {time}": "Vérifié à {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "La vérification de la connexion nécessite l’autorisation de modifier les réglages sur {machine}.",
  "Checking sign-in…": "Vérification de la connexion…",
  "Checking the sign-in on {machine}…": "Vérification de la connexion sur {machine}…",
  "Could not check": "Vérification impossible",
  "Could not open the link. Copy it into your browser.":
    "Impossible d’ouvrir le lien. Copiez-le dans votre navigateur.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "Chaque outil d’IA se connecte seul à un serveur à adresse web. La vérification interroge Claude Code et Codex sur {machine} ; chaque connexion reste dans cet outil.",
  "No sign-in needed": "Aucune connexion requise",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "Dans un terminal sur {machine}, lancez copilot, puis /mcp auth {name}. Gardez le terminal ouvert jusqu’à ce que le navigateur confirme la connexion.",
  "Sign-in did not finish": "Connexion inachevée",
  "Try again": "Réessayer",
  "Not checked. Sign in from the tool: {command}":
    "Non vérifié. Connectez-vous depuis l’outil : {command}",
  "Open link": "Ouvrir le lien",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "Ouvrez cette page et approuvez. La connexion est enregistrée uniquement dans {tool} sur {machine}.",
  "Starting {tool}'s sign-in on {machine}…": "Démarrage de la connexion de {tool} sur {machine}…",
  "The server does not ask this tool to sign in.":
    "Le serveur ne demande pas à cet outil de se connecter.",
  "The tool could not be asked. See the reason.":
    "Impossible d’interroger l’outil. Voir la raison.",
  "The tool did not report a sign-in for this server.":
    "L’outil n’a signalé aucune connexion pour ce serveur.",
  "The tool has no sign-in for this server yet.":
    "L’outil n’a pas encore de connexion pour ce serveur.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "L’outil détient une connexion pour ce serveur. Si le serveur la refuse, reconnectez-vous.",
  "The tool sends a key from its config instead of signing in.":
    "L’outil envoie une clé de sa configuration au lieu de se connecter.",
  "This address may imitate another site. Check {host} before you sign in.":
    "Cette adresse peut imiter un autre site. Vérifiez {host} avant de vous connecter.",
  "Update Persi on {machine} to check sign-in from here.":
    "Mettez à jour Persi sur {machine} pour vérifier la connexion d’ici.",
  "Uses a key": "Utilise une clé",
  "{tool} on {machine} is signed in to {name}.": "{tool} sur {machine} est connecté à {name}.",
  "{tool} sign-in to {name}": "Connexion de {tool} à {name}",
};
