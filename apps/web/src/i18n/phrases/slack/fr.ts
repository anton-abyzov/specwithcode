import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackFr: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.":
    "Un Client ID est composé de deux nombres séparés par un point.",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "Un message n'est publié en votre nom qu'après que vous avez appuyé sur Envoyer sur une carte contenant son texte exact (chat.postMessage).",
  "Address Slack sent you to": "Adresse vers laquelle Slack vous a renvoyé",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "Les agents trouvent un canal privé dont vous êtes membre par son #nom (conversations.list).",
  "Agents find a public channel by its #name (conversations.list).":
    "Les agents trouvent un canal public par son #nom (conversations.list).",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "Les agents lisent les canaux privés dont vous êtes membre, et leurs fils (conversations.history).",
  "Agents read public channels and their threads (conversations.history).":
    "Les agents lisent les canaux publics et leurs fils (conversations.history).",
  "Agents search the messages you can see (search.messages).":
    "Les agents recherchent dans les messages que vous pouvez voir (search.messages).",
  "Connect Slack": "Connecter Slack",
  "Could not change project access": "Impossible de modifier l'accès du projet",
  "Could not disconnect Slack": "Impossible de déconnecter Slack",
  "Could not finish Slack sign-in": "Impossible de terminer la connexion à Slack",
  "Could not remove Slack": "Impossible de retirer Slack",
  "Could not save the Client ID": "Impossible d'enregistrer le Client ID",
  "Could not start Slack sign-in": "Impossible de démarrer la connexion à Slack",
  "Create your Slack app": "Créer votre app Slack",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "Déconnecter oublie la connexion et conserve le Client ID et l'accès de chaque projet.",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "Chaque autorisation accordée par votre app Slack, et pourquoi Persi la demande.",
  "Find private channels": "Trouver les canaux privés",
  "Find public channels": "Trouver les canaux publics",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "Terminez dans l'{a}. Cette page se met à jour quand Slack vous renvoie.",
  Granted: "Accordée",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "Dans votre nouvelle app, ouvrez Basic Information et copiez le Client ID. Ce n'est pas un secret, et aucun client secret n'est nécessaire.",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "Laissez les agents rechercher et lire les canaux Slack que vous voyez. Ils ne publient en votre nom qu'après que vous avez appuyé sur Envoyer sur une carte contenant le message exact.",
  "Messages show who wrote them by name (users.info).":
    "Les messages indiquent le nom de leur auteur (users.info).",
  "No access": "Aucun accès",
  "No projects yet. Add one to let its agents use Slack.":
    "Aucun projet pour l'instant. Ajoutez-en un pour que ses agents utilisent Slack.",
  "Not granted": "Non accordée",
  "Paste the Client ID": "Collez le Client ID",
  Personal: "Personnel",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "Les projets personnels peuvent rechercher et lire dès le départ. Les autres projets commencent sans accès ; activez seulement ce dont leurs agents ont besoin.",
  "Projects on this machine": "Projets sur cette machine",
  "Read private channels": "Lire les canaux privés",
  "Read public channels": "Lire les canaux publics",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "Retirer oublie la connexion, le Client ID et l'accès à Slack de chaque projet sur cette machine.",
  "Search and read": "Rechercher et lire",
  "Search messages": "Rechercher des messages",
  "Search, read and send with approval": "Rechercher, lire et envoyer avec approbation",
  "Send as you, after you approve": "Envoyer en votre nom, après votre approbation",
  "Send with approval": "Envoyer avec approbation",
  "Send with approval only": "Envoi avec approbation uniquement",
  "Set up Slack": "Configurer Slack",
  "Show names": "Afficher les noms",
  "Signed in as {name}": "Connecté en tant que {name}",
  "Signing in": "Connexion en cours",
  Slack: "Slack",
  "Slack app Client ID": "Client ID de l'app Slack",
  "Slack asks you to allow the permissions, then sends you back here.":
    "Slack vous demande d'autoriser les permissions, puis vous renvoie ici.",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "Slack n'a pas accordé toutes les autorisations. Vérifiez les User Token Scopes de l'app, puis reconnectez-vous.",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "Slack n'accepte plus cette connexion. Reconnectez-vous ; l'accès de chaque projet est conservé.",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "Slack s'ouvre avec le nom de l'app, l'adresse de retour et les sept autorisations ci-dessous déjà remplis. Choisissez votre espace de travail, puis créez l'app.",
  "Slack permissions": "Autorisations Slack",
  "Slack project access": "Accès des projets à Slack",
  "Slack returns to {redirectUrl}.": "Slack revient à {redirectUrl}.",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Slack revient à {redirectUrl}. Si Persi fonctionne sur une autre machine, cette page ne se chargera pas : copiez l'adresse depuis le navigateur et collez-la ici.",
  "Slack search and read for {title}": "Recherche et lecture Slack pour {title}",
  "Slack send with approval for {title}": "Envoi Slack avec approbation pour {title}",
  "Slack sign-in tab": "onglet de connexion Slack",
  "Slack workspace": "Espace de travail Slack",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "Le service Persi auquel cette app est connectée (version {serverVersion}) est antérieur à la prise en charge de Slack. Mettez ce service à jour pour l'utiliser.",
  "What Persi may do in Slack": "Ce que Persi peut faire dans Slack",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "Vous vous connectez avec votre propre app Slack, donc rien n'est partagé avec Persi. La connexion reste sur cette machine.",
};
