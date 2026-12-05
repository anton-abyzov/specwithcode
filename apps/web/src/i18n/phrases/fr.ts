import type { PhraseCatalog } from "../phrases";
import { syncFr } from "./sync/fr";
import { handoffFr } from "./handoff/fr";
import { iphoneFr } from "./iphone/fr";
import { machineLabelsFr } from "./machineLabels/fr";
import { actionMachineFr } from "./actionMachine/fr";
import { coordinatorMessagesFr } from "./coordinatorMessages/fr";
import { providerSignInFr } from "./providerSignIn/fr";
import { limitHopsFr } from "./limitHops/fr";
import { installedPagesFr } from "./installedPages/fr";
import { guidedTourFr } from "./guidedTour/fr";
import { helperChatsFr } from "./helperChats/fr";
import { skillInstallScopeFr } from "./skillInstallScope/fr";
import { accountConnectorsFr } from "./accountConnectors/fr";
import { mcpSignInFr } from "./mcpSignIn/fr";
import { deviceStepsFr } from "./deviceSteps/fr";
import { previewUnreachableFr } from "./previewUnreachable/fr";
import { guidedAddFr } from "./guidedAdd/fr";
import { starNoticeFr } from "./starNotice/fr";
import { featureLoadFr } from "./featureLoad/fr";

/** French Settings titles and labels. "fil" for thread, as in the message catalog. */
export const fr: PhraseCatalog = {
  ...syncFr,
  ...skillInstallScopeFr,
  ...accountConnectorsFr,
  ...mcpSignInFr,
  ...deviceStepsFr,
  ...previewUnreachableFr,
  ...guidedAddFr,
  ...starNoticeFr,
  ...featureLoadFr,
  ...handoffFr,
  ...iphoneFr,
  ...machineLabelsFr,
  ...actionMachineFr,
  ...coordinatorMessagesFr,
  ...providerSignInFr,
  ...limitHopsFr,
  ...installedPagesFr,
  ...guidedTourFr,
  ...helperChatsFr,
  About: "À propos",
  "Accent color": "Couleur d’accent",
  Account: "Compte",
  "Account name": "Nom du compte",
  "Accounts & integrations": "Comptes et intégrations",
  Actions: "Actions",
  "Add a device with a code": "Ajouter un appareil avec un code",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "Ajoutez ce projet sur une autre machine. Chaque machine exécute son propre coordinateur.",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "Faites de ce projet et du même projet sur une autre machine un seul projet. Chaque machine garde son propre coordinateur.",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "Mise à jour requise : cette machine utilise une version antérieure à celle où chaque machine a eu son propre coordinateur.",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "Choisissez {project} sur une autre machine. Il rejoint ce projet et garde son propre coordinateur.",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "Choisissez {project} sur une autre machine. La liaison en fait un seul projet ; chaque machine garde son propre coordinateur.",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} a rejoint le projet ; réessayez pour finir de l’inscrire sur {kept}.",
  "Runs its own coordinator for this project.": "Exécute son propre coordinateur pour ce projet.",
  "Update SpecWithCode on {machine} to link projects.":
    "Mettez à jour SpecWithCode sur {machine} pour lier des projets.",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "Utilisez cette machine depuis le navigateur d’un téléphone ou d’un autre ordinateur, y compris lorsque SpecWithCode Connect est désactivé ou injoignable. L’app SpecWithCode connectée au même compte Connect n’a besoin d’aucun code.",
  "Add a device": "Ajouter un appareil",
  "Add a machine": "Ajouter une machine",
  "Add project starts in": "Dossier de départ pour ajouter un projet",
  Advanced: "Avancé",
  "Advanced connections": "Connexions avancées",
  "Adversarial review": "Revue contradictoire",
  "Agent browser access": "Accès des agents au navigateur",
  "Agent computer access": "Accès des agents à l’ordinateur",
  "Agent device access": "Accès des agents aux appareils",
  "Agent installation": "Installation des agents",
  "Agent instructions": "Instructions pour les agents",
  Agents: "Agents",
  "Agents are paused": "Les agents sont en pause",
  "Alert when a thread needs you": "Alerter quand un fil a besoin de vous",
  "Also back up syncs to the repository's remote":
    "Sauvegarder aussi les synchronisations sur le dépôt distant",
  "Also served by": "Aussi servi par",
  "Also treat these as secrets": "Traiter aussi ceux-ci comme secrets",
  App: "App",
  "App folder": "Dossier de l’app",
  "App folder size": "Taille du dossier de l’app",
  Appearance: "Apparence",
  Archive: "Archive",
  "Archive confirmation": "Confirmation d’archivage",
  "Archive inactive chats": "Archiver les discussions inactives",
  "Archived threads": "Fils archivés",
  Arguments: "Arguments",
  "Artifacts and logs": "Artefacts et journaux",
  Assistant: "Assistant",
  "Authorized clients": "Clients autorisés",
  "Auto model routing": "Choix automatique du modèle",
  "Auto-resolve verified merged threads": "Résoudre automatiquement les fils fusionnés vérifiés",
  "Auto-resume limited threads": "Reprendre automatiquement les fils limités",
  "Auto-show floating preview": "Afficher automatiquement l’aperçu flottant",
  "Automatic worktree cleanup": "Nettoyage automatique des worktrees",
  "Background activity": "Activité en arrière-plan",
  Behavior: "Comportement",
  "Binary path": "Chemin de l’exécutable",
  "Bitbucket credentials": "Identifiants Bitbucket",
  "Branch naming instructions": "Règles de nommage des branches",
  "Branch prefix": "Préfixe de branche",
  Browser: "Navigateur",
  "Browser profile for agents": "Profil de navigateur pour les agents",
  "Browser profiles": "Profils de navigateur",
  "Browser recording frame rate": "Fréquence d’images des enregistrements",
  "CODEX_HOME path": "Chemin CODEX_HOME",
  "Capture animations": "Animations de capture",
  "Capture flash": "Flash de capture",
  "Capture shortcut": "Raccourci de capture",
  "Capture sound": "Son de capture",
  "Chat history": "Historique des discussions",
  "Chat width": "Largeur de la discussion",
  "ChatGPT account": "Compte ChatGPT",
  "Check for updates automatically": "Rechercher les mises à jour automatiquement",
  Checkouts: "Copies de travail",
  Chrome: "Chrome",
  "Chrome for agents": "Chrome pour les agents",
  "Claude in Chrome (optional)": "Claude dans Chrome (facultatif)",
  "Claude workflow mode": "Mode workflows Claude",
  "Claude workflows": "Workflows Claude",
  "Code & machines": "Code et machines",
  "Code font": "Police du code",
  "Codex runtime": "Environnement d’exécution Codex",
  "Collapse composer on scroll": "Replier la zone de saisie au défilement",
  "Color scheme": "Jeu de couleurs",
  "Colors & themes": "Couleurs et thèmes",
  "Compact archived chats": "Compacter les discussions archivées",
  "Composer context": "Contexte de la zone de saisie",
  Confirmations: "Confirmations",
  "Connect private machines automatically": "Connecter automatiquement les machines privées",
  "Context window indicator": "Indicateur de fenêtre de contexte",
  "Continue threads after restarts": "Reprendre les fils après un redémarrage",
  Contrast: "Contraste",
  "Could not check SpecWithCode Connect": "Impossible de vérifier SpecWithCode Connect",
  "Could not load your phones": "Impossible de charger vos téléphones",
  "Cursor account": "Compte Cursor",
  "Cursor account usage": "Utilisation du compte Cursor",
  "Custom worktree folder": "Dossier de worktrees personnalisé",
  Danger: "Zone de danger",
  "Data & privacy": "Données et confidentialité",
  "Default browser appearance": "Apparence du navigateur par défaut",
  "Default browser profile": "Profil de navigateur par défaut",
  "Default browser viewport": "Fenêtre du navigateur par défaut",
  "Default browser zoom": "Zoom du navigateur par défaut",
  "Default diff file state": "État par défaut des fichiers du diff",
  "Default merge method": "Méthode de fusion par défaut",
  "Default model": "Modèle par défaut",
  "Delete confirmation": "Confirmation de suppression",
  "Delete inactive worktrees": "Supprimer les worktrees inactifs",
  "Delete merged worktrees": "Supprimer les worktrees fusionnés",
  "Delete old browser artifacts": "Supprimer les anciens artefacts du navigateur",
  "Delete old rotated logs": "Supprimer les anciens journaux archivés",
  "Delete old scratch folders": "Supprimer les anciens dossiers temporaires",
  "Delete unchanged worktrees": "Supprimer les worktrees inchangés",
  "Delete worktrees with deleted threads": "Supprimer les worktrees des fils supprimés",
  "Design systems": "Systèmes de design",
  "Detailed history": "Historique détaillé",
  "Device hosts": "Hôtes d’appareils",
  "Device hub": "Hub d’appareils",
  Devices: "Appareils",
  Diagnostics: "Diagnostic",
  "Diagnostics report": "Rapport de diagnostic",
  "Diff colors": "Couleurs du diff",
  "Diff layout": "Disposition du diff",
  "Different actions across environments": "Actions différentes selon l’environnement",
  "Display name": "Nom affiché",
  "Download in the background": "Télécharger en arrière-plan",
  Driver: "Pilote",
  "Environment identification": "Identification de l’environnement",
  "Environment-wide setting. Select an environment to change it.":
    "Réglage de tout l’environnement. Sélectionnez un environnement pour le modifier.",
  Environments: "Environnements",
  Error: "Erreur",
  "Everyday work": "Travail courant",
  "Follow change request templates": "Suivre les modèles de demandes de modification",
  "Follow-up behavior": "Comportement des relances",
  "Font smoothing": "Lissage des polices",
  General: "Général",
  "Git fetch interval": "Intervalle de git fetch",
  "GitHub accounts and token": "Comptes et jeton GitHub",
  "GitHub sharing": "Partage sur GitHub",
  "Glass opacity": "Opacité du verre",
  "Google account": "Compte Google",
  "Hardest work": "Travail le plus difficile",
  "Health check interval": "Intervalle de vérification de santé",
  "Help improve SpecWithCode": "Aider à améliorer SpecWithCode",
  "Hide whitespace changes": "Masquer les changements d’espaces",
  "Hold webhooks while offline": "Retenir les webhooks hors ligne",
  "Host & collection": "Hôte et collecte",
  "In-app notifications": "Notifications dans l’app",
  "Include app text": "Inclure le texte de l’app",
  "Install automatically": "Installer automatiquement",
  "Instrumented application I/O": "E/S instrumentées de l’application",
  Integrations: "Intégrations",
  Interface: "Interface",
  "Interface font": "Police de l’interface",
  "Keep active chats per project": "Discussions actives par projet",
  "Keep awake while sessions work": "Empêcher la veille pendant les sessions",
  "Keep this project's threads ready to move": "Garder les fils de ce projet prêts à être déplacés",
  "Keep threads ready to move": "Garder les fils prêts à être déplacés",
  Keybindings: "Raccourcis clavier",
  Language: "Langue",
  "Latest Failures": "Derniers échecs",
  "Learned model preferences": "Préférences de modèle apprises",
  "Limited permissions": "Autorisations limitées",
  "Linked routine": "Routine liée",
  "Live Processes": "Processus actifs",
  "Live process tree": "Arbre des processus actifs",
  "Load balancing": "Répartition de charge",
  "MCP connections": "Connexions MCP",
  Machines: "Machines",
  Messaging: "Messagerie",
  "Minimum tier": "Niveau minimum",
  Model: "Modèle",
  "Model tier per task": "Niveau de modèle par tâche",
  "Model tiers": "Niveaux de modèles",
  Models: "Modèles",
  Mods: "Mods",
  "Most Common Failures": "Échecs les plus fréquents",
  Motion: "Animations",
  "Moving work": "Déplacer le travail",
  "Moving work between machines": "Déplacer le travail entre machines",
  "Name and icon": "Nom et icône",
  "Native sessions": "Sessions natives",
  "Network access": "Accès réseau",
  "New keybinding": "Nouveau raccourci",
  "New threads": "Nouveaux fils",
  "No hubs configured.": "Aucun hub configuré.",
  "No matching routines": "Aucune routine correspondante",
  "No routines": "Aucune routine",
  "No routines for active projects": "Aucune routine pour les projets actifs",
  "No routines match these filters": "Aucune routine ne correspond à ces filtres",
  "Open links in": "Ouvrir les liens dans",
  "Open source licenses": "Licences open source",
  Organization: "Organisation",
  "Other machines": "Autres machines",
  "Other thread alerts": "Autres alertes de fils",
  Overrides: "Remplacements",
  "Paid API models": "Modèles d’API payants",
  "Pair a phone": "Appairer un téléphone",
  "Pair a phone with a private QR code": "Appairer un téléphone avec un QR code privé",
  "Panel animations": "Animations des panneaux",
  "Pause running work after": "Mettre en pause le travail en cours après",
  Permissions: "Autorisations",
  "Personal assistant": "Assistant personnel",
  Phone: "Téléphone",
  "Plan mode (legacy)": "Mode plan (ancien)",
  "Proactive panels": "Panneaux proactifs",
  "Product improvement and diagnostics": "Amélioration du produit et diagnostic",
  Project: "Projet",
  "Project defaults and overrides": "Valeurs par défaut et remplacements du projet",
  "Project grouping": "Regroupement des projets",
  "Project order": "Ordre des projets",
  "Project overview": "Aperçu du projet",
  "Projects & threads": "Projets et fils",
  "Prompt font": "Police du prompt",
  "Provider update checks": "Vérification des mises à jour des fournisseurs",
  Providers: "Fournisseurs",
  "Providers Auto may use": "Fournisseurs utilisables par Auto",
  "Publish agent activity": "Publier l’activité des agents",
  "Purge deleted chats": "Purger les discussions supprimées",
  "Quality preference": "Préférence de qualité",
  "Quit shortcut": "Raccourci pour quitter",
  "Reconnect the selected environment to change this setting.":
    "Reconnectez l’environnement sélectionné pour modifier ce réglage.",
  "Refresh upstreams at startup": "Actualiser les upstreams au démarrage",
  "Regular and frontier models": "Modèles courants et de pointe",
  "Remove agent credits when merging": "Retirer les mentions d’agents à la fusion",
  "Resource History": "Historique des ressources",
  "Resource monitor": "Moniteur de ressources",
  "Resource timeline": "Chronologie des ressources",
  "Response streaming": "Réponses en streaming",
  "Response style": "Style de réponse",
  "Restart automatically when idle": "Redémarrer automatiquement au repos",
  "Restart when idle waits up to": "Le redémarrage au repos attend jusqu’à",
  "Retry once on the usual model": "Réessayer une fois sur le modèle habituel",
  "Review depth": "Profondeur de la revue",
  "Reviewer order": "Ordre des relecteurs",
  "Rich text composer": "Zone de saisie en texte enrichi",
  "Routine unavailable": "Routine indisponible",
  Routines: "Routines",
  Runtime: "Environnement d’exécution",
  Search: "Rechercher",
  "Search settings": "Rechercher dans les réglages",
  "Secret files": "Fichiers secrets",
  "Send shortcut": "Raccourci d’envoi",
  "Server environment": "Environnement du serveur",
  "Server listener": "Écoute du serveur",
  "Set on the Project page": "Défini sur la page du projet",
  Settings: "Réglages",
  "Settings breadcrumb": "Fil d’Ariane des réglages",
  Setup: "Configuration",
  "Setup unavailable": "Configuration indisponible",
  "Shadow home path": "Chemin du dossier personnel fantôme",
  "Show What you can do": "Afficher « Ce que vous pouvez faire »",
  "Show key presses in recordings": "Afficher les touches dans les enregistrements",
  "Show mouse presses in recordings": "Afficher les clics dans les enregistrements",
  "Show skills in slash menu": "Afficher les compétences dans le menu /",
  "Sidebar (inbox)": "Barre latérale (boîte de réception)",
  "Sidebar (legacy)": "Barre latérale (ancienne)",
  "Simulator limit": "Limite du simulateur",
  "Simulator support": "Prise en charge du simulateur",
  Skills: "Compétences",
  "Slowest Spans": "Spans les plus lents",
  SnapShots: "Instantanés",
  "Snooze limited threads": "Reporter les fils limités",
  "Source Control": "Gestion de versions",
  "Source control": "Gestion de versions",
  "Source control writer model": "Modèle de rédaction pour la gestion de versions",
  "Source control writing style": "Style de rédaction pour la gestion de versions",
  "Span Logs": "Journaux des spans",
  "SpecWithCode Browser extension": "Extension de navigateur SpecWithCode",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "Compte SpecWithCode Connect",
  "SpecWithCode service": "Service SpecWithCode",
  "Start from origin": "Partir d’origin",
  Storage: "Stockage",
  Submodules: "Sous-modules",
  "Suggested prompts": "Prompts suggérés",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "Règles d’équipe",
  Telegram: "Telegram",
  "Telegram channel": "Canal Telegram",
  "Terminal font": "Police du terminal",
  "Text generation": "Génération de texte",
  "Text generation model": "Modèle de génération de texte",
  Themes: "Thèmes",
  "Third-party notices": "Mentions tierces",
  "This connection does not have permission to change environment settings.":
    "Cette connexion n’a pas l’autorisation de modifier les réglages de l’environnement.",
  "This machine": "Cette machine",
  "Thread notifications": "Notifications des fils",
  "Time format": "Format de l’heure",
  "What threads show": "Ce qu’affichent les fils",
  "Top Span Names": "Noms de spans les plus fréquents",
  "Trace Diagnostics": "Diagnostic des traces",
  "Try first": "Essayer d’abord",
  "Turn summary": "Résumé du tour",
  Typography: "Typographie",
  "Unavailable selection": "Sélection indisponible",
  "Unpin confirmation": "Confirmation de désépinglage",
  "Update required": "Mise à jour requise",
  "Update track": "Canal de mise à jour",
  "Usage data": "Données d’utilisation",
  "Usage reporting": "Rapports d’utilisation",
  "Usage reporting only": "Rapports d’utilisation uniquement",
  "Use Jev for decisions": "Utiliser Jev pour les décisions",
  "Use machines with unknown usage": "Utiliser les machines à utilisation inconnue",
  "Use quota before it resets": "Utiliser le quota avant sa réinitialisation",
  "Use worktrees": "Utiliser des worktrees",
  Variables: "Variables",
  Version: "Version",
  "Voice calls with the coordinator": "Appels vocaux avec le coordinateur",
  "WSL backend": "Backend WSL",
  "WSL only": "WSL uniquement",
  "Warn when the app folder is large": "Avertir quand le dossier de l’app est volumineux",
  "When a thread finishes": "Quand un fil se termine",
  "Who can run work here": "Qui peut lancer du travail ici",
  "Word wrap": "Retour à la ligne",
  "Working section (beta)": "Section En cours (bêta)",
  Workspace: "Espace de travail",
  "Worktree branch naming": "Nommage des branches de worktree",
  "Worktree cleanup": "Nettoyage des worktrees",
  "Worktree storage": "Stockage des worktrees",
  Worktrees: "Worktrees",
  "Your data": "Vos données",
  "specweave-studio.json is invalid": "specweave-studio.json n’est pas valide",
  "Clear settings search": "Effacer la recherche dans les réglages",
  "No settings found": "Aucun réglage trouvé",
  "Settings search results": "Résultats de recherche dans les réglages",
  "Settings sections": "Sections des réglages",
  "Settings section": "Section des réglages",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "Une courte liste dans Aperçu, cochée selon ce que vous avez déjà configuré. Elle disparaît une fois tout terminé.",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "Une courte note à la fin de chaque tour : ce qui est fait, la suite, les questions ouvertes. Elle aide la machine suivante à reprendre.",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "Un specweave-studio.json existe dans cette copie de travail mais ne peut pas être analysé, donc toutes les actions et icônes qu’il déclare sont ignorées. Vérifiez la syntaxe JSON et les valeurs des icônes.",
  "API keys, base URLs, and other per-instance CLI settings.":
    "Clés API, URL de base et autres réglages de CLI propres à cette instance.",
  "Add provider": "Ajouter un fournisseur",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "Ajoutez des machines distantes avec des simulateurs ou émulateurs installés : les environnements sélectionnés s’y connecteront en SSH et configureront automatiquement les outils d’appareils.",
  "Adjust the contrast of colors and borders across the interface.":
    "Ajustez le contraste des couleurs et des bordures dans toute l’interface.",
  "Allow workers": "Autoriser les workers",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "Afficher aussi les compétences dans le menu de commandes /. Les compétences apparaissent toujours quand vous tapez $.",
  "Animate captured windows into your draft.":
    "Animer les fenêtres capturées vers votre brouillon.",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "Ajouté au prompt de nommage. Le modèle renvoie le nom de branche complet ; aucun préfixe ni suffixe n’est ajouté.",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "Archiver les discussions terminées après 30 jours sans activité. Les discussions en cours, arrêtées, épinglées ou planifiées et les brouillons enregistrés restent protégés. L’historique reste disponible. Le nettoyage des worktrees est une règle distincte et préserve le travail non commité ou non poussé.",
  "Ask before deleting a thread and its chat history.":
    "Demander avant de supprimer un fil et son historique de discussion.",
  "Ask before unpinning a thread from the pinned section.":
    "Demander avant de désépingler un fil de la section des épinglés.",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "Auto ne choisit que parmi les fournisseurs activés ici, connectés et sous le seuil d’utilisation. Un worker ne passe jamais à un fournisseur que vous désactivez.",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "Reprendre automatiquement les fils interrompus après une mise à jour, un plantage ou un redémarrage de la machine sur les environnements sélectionnés.",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "Équilibré utilise les niveaux ci-dessous. Économiser l’utilisation confie le travail de texte courant (traduction, transcriptions, résumés, recherche) aux modèles Economy. Toujours le meilleur modèle garde chaque tâche sur son modèle habituel.",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "Les hubs CLIProxyAPI signalent les quotas des comptes Codex et ignorent les comptes Claude. Ajouter un hub ne relie pas ses modèles aux discussions SpecWithCode.",
  "Check installed provider CLIs for newer available versions.":
    "Vérifier si des versions plus récentes des CLI de fournisseurs installées sont disponibles.",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "Choisissez les alertes de fin, d’échec et de blocage. Les alertes de saisie requise ont leur propre interrupteur ci-dessous. Déconnecter désactive toutes les alertes système.",
  "Choose colors for additions and deletions, including change counts.":
    "Choisissez les couleurs des ajouts et des suppressions, y compris les compteurs de modifications.",
  "Choose how Dev and Nightly environments are identified.":
    "Choisissez comment les environnements Dev et Nightly sont identifiés.",
  "Choose how new worktree branches are named from your first message.":
    "Choisissez comment les nouvelles branches de worktree sont nommées à partir de votre premier message.",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "Choisissez un environnement pour modifier sa liste. Une action ajoutée ici est ajoutée sur tous les environnements sélectionnés.",
  "Choose the sound played when capture starts.": "Choisissez le son joué au début d’une capture.",
  "Choose when Enter sends a prompt or inserts a new line":
    "Choisissez quand Entrée envoie un prompt ou insère une nouvelle ligne",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "Choisissez où créer les nouvelles copies isolées. Le dossier du projet ne change pas. Les worktrees existants restent où ils sont.",
  "Code blocks, diffs, file previews, and the terminal.":
    "Blocs de code, diffs, aperçus de fichiers et terminal.",
  "Combine matching repositories across environments.":
    "Regrouper les dépôts identiques entre environnements.",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "Commandes exécutées dans la copie de travail de ce projet ou dans son worktree, avec des raccourcis facultatifs.",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "Les agents concis commencent par le résultat en quelques phrases simples et envoient aux coordinateurs le résultat et le chemin ou le lien qui le prouve, plutôt que de rejouer leurs étapes. Les agents détaillés expliquent leurs étapes. Les erreurs, tests en échec et avertissements de sécurité restent complets dans les deux cas.",
  "Couldn't load the WSL backend state.": "Impossible de charger l’état du backend WSL.",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "Crée le worktree à partir de la dernière branche correspondante sur origin plutôt que de votre branche locale.",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "Crée les worktrees de ce projet à partir de la dernière branche correspondante sur origin plutôt que de la branche locale.",
  "Current version of the application.": "Version actuelle de l’application.",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "Supprimer les dossiers du dossier temporaire dans lesquels rien n’a changé depuis ce nombre de jours. Les dossiers utilisés par un fil, un projet, une session d’agent, un terminal ou un processus en cours sont toujours conservés. Les dossiers supprimés ne sont copiés nulle part. Désactivé tant que vous ne l’activez pas.",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "Supprimer les journaux archivés inactifs après ce nombre de jours. Les journaux actuels sont conservés.",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "Supprimer les captures de navigateur enregistrées après ce nombre de jours. Les liens vers les anciennes captures ne s’ouvriront plus.",
  "Device that runs this provider.": "Appareil qui exécute ce fournisseur.",
  "Device unavailable": "Appareil indisponible",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "Désactivé empêche les workflows natifs et Ultracode. Sur demande les lance quand vous le demandez. Automatique active Ultracode pour les fils qui ne le définissent pas. L’interrupteur Ultracode propre à un modèle et son effort de raisonnement se règlent dans le sélecteur de modèle.",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "Supprimer le journal brut des événements des discussions archivées et inchangées depuis ce nombre de jours. Leurs messages, étapes, titres et liens de pull requests restent lisibles. 2 jours par défaut.",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "Chaque compte a sa propre instance Codex et sa propre connexion. Choisissez l’autre compte sur la page de connexion.",
  "Enable a provider to choose its regular and frontier models.":
    "Activez un fournisseur pour choisir ses modèles courants et de pointe.",
  Environment: "Environnement",
  "Environment variables": "Variables d’environnement",
  "Every routine here belongs to an archived project.":
    "Toutes les routines ici appartiennent à un projet archivé.",
  "Everything outside code blocks and the terminal.":
    "Tout ce qui n’est ni bloc de code ni terminal.",
  "Fetch and verify a new release as soon as it is found.":
    "Télécharger et vérifier une nouvelle version dès qu’elle est trouvée.",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "Replier les fils en cours et en surveillance dans une section En cours. Ils reviennent en haut de la boîte de réception quand ils ont besoin de vous.",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "Par exemple, specweave-studio ou studio/ donne studio/add-search. Laissez vide pour ne pas avoir de préfixe.",
  Headers: "En-têtes",
  "Higher values make menus, dialogs, and the composer more solid.":
    "Des valeurs plus élevées rendent les menus, dialogues et la zone de saisie plus opaques.",
  "Highlight mouse presses and held buttons in new recordings.":
    "Mettre en évidence les clics et les boutons maintenus de la souris dans les nouveaux enregistrements.",
  "Hold mode also quits on two quick presses.":
    "En mode maintien, deux appuis rapides quittent aussi.",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "Empêcher la mise en veille d’inactivité pendant qu’une session travaille, pour que les tours sur cette machine continuent. Fermer le capot la met tout de même en veille.",
  "Include text and controls when the app makes them available.":
    "Inclure le texte et les contrôles quand l’app les rend disponibles.",
  "Install and manage Antigravity.": "Installez et gérez Antigravity.",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "Garder les contrôles de branche et de worktree sous la zone de saisie après le début d’un fil.",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "Conserver le journal brut des événements de chaque discussion (détails de relecture) pendant ce nombre de jours. L’activité plus ancienne est intégrée à la discussion elle-même : messages, étapes, titres et liens de pull requests restent lisibles. Les discussions liées à une autre machine ou encore en cours ne sont jamais intégrées. 7 jours par défaut.",
  "Link SpecWithCode Connect on the other machine":
    "Associez SpecWithCode Connect sur l’autre machine",
  "Make a join line there": "Générez-y une ligne de connexion",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "Signaler ici le dossier de l’app quand il dépasse cette taille, ou quand une partie grossit de 10 Go ou plus entre deux vérifications. La taille est vérifiée toutes les six heures. Une notification n’apparaît que si le disque lui-même manque d’espace.",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "Fréquence d’enregistrement maximale. 30 i/s économise le processeur et le stockage ; 60 i/s est plus fluide.",
  "Measured a few minutes after the app starts, then every six hours.":
    "Mesuré quelques minutes après le démarrage de l’app, puis toutes les six heures.",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "Modèle pour les textes de gestion de versions et les noms de branches ou de signets. Désactivé utilise le modèle de génération de texte de l’environnement.",
  "Monospace font": "Police à chasse fixe",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "Nombre maximal de simulateurs et d’émulateurs pouvant tourner en même temps sur chaque hôte d’appareils. En démarrer un autre échoue tant qu’aucun n’est arrêté. Les appareils physiques ne comptent pas.",
  "No coding agent is installed and enabled there.":
    "Aucun agent de code n’y est installé et activé.",
  "No routines match this machine and project selection.":
    "Aucune routine ne correspond à cette machine et à ce projet.",
  "No task routes below this tier, whatever its class allows.":
    "Aucune tâche ne descend sous ce niveau, quoi que sa classe autorise.",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "Mentions relatives aux dépendances, ressources et outils facultatifs utilisés par SpecWithCode.",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "Notifier quand un fil attend votre réponse ou votre approbation. Connectez d’abord les notifications ci-dessus. Déconnecter l’emporte sur cet interrupteur sur cet appareil.",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "Désactivé par défaut. Le serveur n’envoie des événements d’utilisation du produit que si STUDIO_TELEMETRY_ENABLED vaut true dans son environnement.",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "Sur cette machine, redémarrer pour une mise à jour téléchargée après cinq minutes sans activité du clavier ou de la souris, quand aucun travail ni aucune question n’attend. N’arrête jamais le travail en cours. Désactivez pour installer à la fermeture ou avec Redémarrer. Chaque machine garde son propre réglage.",
  "One literal argument per row, in launch order.":
    "Un argument littéral par ligne, dans l’ordre de lancement.",
  "One moment.": "Un instant.",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "Un par ligne, comme dans .gitignore : settings.local.json ou config/keys/. Une copie ne les propose que si vous incluez les secrets. Une entrée en ~/, comme ~/.config/acme/token.json, est listée pour que vous la copiiez vous-même ; les fichiers de connexion et de démarrage ne sont jamais listés.",
  "Only the box you write prompts in. Mono works well here.":
    "Seulement la zone où vous écrivez les prompts. Une police à chasse fixe y convient bien.",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "Ouvrir d’abord les pull requests liées. Sinon, ouvrir Modifications pour les changements touchant au moins 3 fichiers ou 50 lignes.",
  "Optional marker shown in the picker.": "Repère facultatif affiché dans le sélecteur.",
  "Order of projects in the sidebar project picker and command palette.":
    "Ordre des projets dans le sélecteur de projet de la barre latérale et dans la palette de commandes.",
  "Page zoom applied to new browser tabs.": "Zoom appliqué aux nouveaux onglets du navigateur.",
  "Paste the join line here": "Collez la ligne de connexion ici",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "Supprimer définitivement les messages, étapes et pièces jointes des discussions supprimées il y a ce nombre de jours, pour garder la base de données légère. 7 jours par défaut ; irréversible.",
  "Preparing managed setup.": "Préparation de la configuration gérée.",
  "Preparing sign-in.": "Préparation de la connexion.",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "Les profils séparent les cookies et les connexions. Les données de navigation privée sont effacées à la fermeture de l’app. Les agents ouvrent chaque onglet déconnecté, sauf si vous leur choisissez un profil.",
  "Prompt sent to the agent": "Prompt envoyé à l’agent",
  "Provider setup is read-only.": "La configuration du fournisseur est en lecture seule.",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "Pousse chaque synchronisation vers origin sous refs/specwithcode/handoff, y compris les fichiers non commités et non suivis. Les déplacements n’en ont pas besoin. Vos branches ne sont jamais poussées.",
  Query: "Requête",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "Affiche les limites du forfait et l’historique Cursor en lisant la connexion Cursor de cette machine. Cursor n’a pas d’API d’utilisation publique, donc cette option reste désactivée tant que vous ne l’activez pas.",
  "Turn on Cursor account usage?": "Activer l’utilisation du compte Cursor ?",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "Cursor n’a pas d’API d’utilisation publique. L’app lit votre connexion Cursor et appelle des points d’accès privés de Cursor, ce qui, selon Cursor, enfreint ses conditions et peut entraîner le bannissement de votre compte.",
  "Reconnect this device to set up its provider, or select another device.":
    "Reconnectez cet appareil pour configurer son fournisseur, ou sélectionnez un autre appareil.",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "Actualiser en arrière-plan l’état, les versions et les modèles des fournisseurs. 0 désactive.",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "Retirer les lignes de crédit d’agents reconnues des messages de merge et de squash GitHub, en gardant les co-auteurs humains. Inclut l’auto-merge. Exclut les files de merge, les merges de piles et les commits existants.",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "Supprimer les worktrees inutilisés quand des fils actifs ou archivés sont supprimés. Les worktrees avec des modifications locales sont conservés.",
  Rename: "Renommer",
  "Require a second click on the inline archive action before a thread is archived.":
    "Exiger un second clic sur l’action d’archivage en ligne avant d’archiver un fil.",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "Résoudre seulement quand toutes les pull requests concernées sont fusionnées et que le dernier tour a enregistré des preuves de livraison : push, merge, déploiement et vérification. Un merge seul ou des preuves inconnues laissent le fil actif.",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "Réduire la zone de saisie d’un fil existant à une seule ligne quand vous faites défiler la conversation. Cliquez dans la zone ou commencez à taper pour la rouvrir.",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Rétablir Build/Plan, /plan, /default et Maj+Tab. Désactivé utilise le mode build.",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "Rétablir les arborescences de fils par projet au lieu de la barre latérale plate par défaut.",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "Rétablir les onglets Projets et Récents avec épinglage et report au lieu des projets et discussions.",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "Reprendre les conversations des agents sous forme de fils SpecWithCode.",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "Reprendre les arrêts dus à une limite d’utilisation à l’heure de réinitialisation annoncée. Chaque fil peut annuler sa reprise planifiée.",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "Exécuter la distribution WSL sélectionnée à côté de Windows. Les projets restent sur leur système de fichiers actuel.",
  "Selected by SpecWithCode.": "Choisi par SpecWithCode.",
  "Set how fast panels open and close.":
    "Réglez la vitesse d’ouverture et de fermeture des panneaux.",
  "Set how wide messages and the composer can grow on large screens.":
    "Réglez la largeur maximale des messages et de la zone de saisie sur les grands écrans.",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "Choisissez si le panneau de diff ignore par défaut les modifications d’espaces uniquement.",
  "Shared Codex config, sessions, and state.": "Configuration, sessions et état partagés de Codex.",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "Afficher Percy, votre assistant personnel, dans la barre latérale et la palette de commandes. Désactivé le masque sans supprimer ses discussions.",
  "Show a gentle cue on the captured window.": "Afficher un léger signal sur la fenêtre capturée.",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "Afficher une notification quand un autre fil se termine, échoue ou attend une saisie ou une approbation pendant que cette app est au premier plan.",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "Afficher les diffs empilés ou côte à côte. Le bouton de la barre d’outils du diff modifie aussi ce réglage.",
  "Show formatted Markdown as you type.": "Afficher le Markdown mis en forme pendant la saisie.",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "Afficher les touches et raccourcis pressés dans les nouveaux enregistrements. Les champs de mot de passe sont exclus.",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "Afficher l’aperçu flottant quand un agent ouvre un navigateur ou un appareil, sauf indication contraire de l’agent.",
  "Shown for this project group in the sidebar and thread lists.":
    "Affiché pour ce groupe de projets dans la barre latérale et les listes de fils.",
  "Shown in the provider list and model picker.":
    "Affiché dans la liste des fournisseurs et le sélecteur de modèle.",
  "Shown in the provider list, the model picker and Limits.":
    "Affiché dans la liste des fournisseurs, le sélecteur de modèle et Limites.",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "Affiche l’utilisation de la fenêtre de contexte sous forme d’indicateur circulaire dans la zone de saisie, avec le point où la conversation est compactée.",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "Reporter les arrêts dus à une limite d’utilisation jusqu’à l’heure de réinitialisation annoncée. Combiné à la reprise automatique, ils continuent à leur réveil.",
  "Source Control Providers": "Fournisseurs de gestion de versions",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "Ouvrir les fichiers dépliés ou repliés à l’ouverture des diffs ou de l’onglet Code d’une pull request.",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "Par défaut, Auto consomme l’utilisation de l’abonnement. Les fournisseurs facturés au token (crédits API) sont exclus sauf s’ils sont autorisés ici, et seulement jusqu’au niveau choisi. Auto n’ajoute jamais de clé, ne se connecte jamais et n’achète jamais de crédits.",
  "Switches the hosted app release channel.": "Change le canal de publication de l’app hébergée.",
  "System default follows your browser or OS clock preference.":
    "Par défaut du système suit la préférence d’horloge du navigateur ou de l’OS.",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "Taille de l’onglet pour vous et les agents. Ajuster remplit le panneau ; les autres tailles affichent la barre d’appareil.",
  "Terminal output, independent from code blocks and diffs.":
    "Sortie du terminal, indépendante des blocs de code et des diffs.",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "Le niveau le moins cher que chaque type de tâche peut utiliser. Le code, la revue, le design et l’animation finale ne descendent jamais sous Standard ; le reste du travail reste sur Frontier. Les tâches peu claires gardent leur modèle habituel.",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "Le jeu de couleurs que les pages sont invitées à préférer. Système suit le réglage de l’OS.",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "Le modèle courant fait le travail quotidien ; le modèle de pointe intervient quand le plus puissant est demandé, par exemple pour une revue en profondeur de pointe.",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "Ensuite, le travail en cours est arrêté pour la mise à jour, l’app redémarre, et les fils en cours ou en file d’attente reprennent après.",
  "This routine no longer exists or is outside the selected project scope.":
    "Cette routine n’existe plus ou se trouve hors des projets sélectionnés.",
  "Try again in a moment.": "Réessayez dans un instant.",
  "Update this environment to manage Antigravity.":
    "Mettez à jour cet environnement pour gérer Antigravity.",
  "Use the repository's template for change request descriptions when available.":
    "Utiliser le modèle du dépôt pour les descriptions de demandes de modification quand il existe.",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "Utiliser un lissage du texte en niveaux de gris plus fin au lieu du réglage par défaut de macOS.",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "Utilisé pour les titres de fils et les autres textes générés sur les appareils connectés avec ce fournisseur. La gestion de versions peut le remplacer.",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "CURSOR_API_KEY est utilisée. Retirez-la de l’environnement de ce fournisseur pour vous connecter via le navigateur.",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "WSL n’est pas disponible, donc Windows est utilisé à la place. Désactivez WSL pour effacer cette préférence.",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "Quand un modèle plus loin dans une file a encore beaucoup de quota d’abonnement et que ce quota se réinitialise bientôt (la fenêtre de 5 heures dans les 90 minutes, l’hebdomadaire dans la journée), le worker commence par lui pour que le premier modèle garde son propre quota. Il ne choisit que des modèles déjà dans la file, et seulement selon les fenêtres de quota qu’un abonnement signale.",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "Quand un projet compte plus de discussions que ce nombre, les plus anciennes terminées sont archivées. L’historique reste disponible et Désarchiver ramène une discussion. Les discussions en cours, en attente, épinglées ou récemment actives ne sont jamais archivées.",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "Quand un fil déplacé par Auto échoue pour une raison qu’un modèle plus puissant pourrait corriger, il continue une fois, dans le même fil, sur le modèle qu’il aurait utilisé sans Auto. Une tâche déléguée signale son échec au fil qui l’a lancée, qui peut la relancer une fois sur ce modèle. Les limites d’utilisation relèvent des règles de secours ci-dessus.",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "Où s’ouvrent les liens de la discussion et du terminal. ⌘/Ctrl-clic contourne le navigateur intégré.",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "Quel modèle de chaque fournisseur fait la revue tant que l’ordre des relecteurs est vide. Un modèle de pointe est plus lent et consomme davantage du forfait ; réglez les modèles dans Modèles courants et de pointe.",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "Les compétences que chaque agent détecte dans ce dossier, avec les versions vskill et les écarts.",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "Renvoyer à la ligne les longues lignes dans les blocs de code, diffs et aperçus de fichiers par défaut.",
  "Save usage": "Économiser l’utilisation",
  Balanced: "Équilibré",
  "Best model always": "Toujours le meilleur modèle",
  Disabled: "Désactivé",
  "On request": "Sur demande",
  Automatic: "Automatique",
  Mixed: "Mixte",
  Add: "Ajouter",
  "Add custom model": "Ajouter un modèle personnalisé",
  "Add to favorites": "Ajouter aux favoris",
  "Add variable": "Ajouter une variable",
  "Add {name} to favorites": "Ajouter {name} aux favoris",
  All: "Tous",
  "All connected machines": "Toutes les machines connectées",
  Authenticated: "Authentifié",
  "Authenticated · {account}": "Authentifié · {account}",
  Available: "Disponible",
  "CLI not detected on PATH.": "CLI introuvable dans le PATH.",
  Cancel: "Annuler",
  "Checking provider status": "Vérification de l’état du fournisseur",
  "Clear {name}": "Effacer {name}",
  "Custom models are always shown in the picker":
    "Les modèles personnalisés sont toujours affichés dans le sélecteur",
  "Custom models: {reach}.": "Modèles personnalisés : {reach}.",
  "Disable all": "Tout désactiver",
  "Edit name and options": "Modifier le nom et les options",
  "Edit {name}": "Modifier {name}",
  "Enable all": "Tout activer",
  "Enable {name}": "Activer {name}",
  "Enter a model slug.": "Saisissez l’identifiant du modèle.",
  Favorites: "Favoris",
  "Filter models": "Filtrer les modèles",
  "Model ID": "ID du modèle",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "Les étoiles et les flèches ne règlent que l'ordre du sélecteur de modèles. Le modèle qui prend le relais à une limite d'utilisation se règle dans Ordre de secours et Niveaux de modèles.",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "Pour un modèle que cette liste n'affiche pas encore. Saisissez l'ID exact accepté par le fournisseur ; il est envoyé tel quel.",
  "Hidden from picker": "Masqués du sélecteur",
  "Model slugs must be {max} characters or less.":
    "L’identifiant du modèle doit contenir {max} caractères au maximum.",
  "Move down": "Descendre",
  "Move up": "Monter",
  "Move {name} down": "Descendre {name}",
  "Move {name} up": "Monter {name}",
  "Needs attention": "Action requise",
  "No models match.": "Aucun modèle ne correspond.",
  "No models reported for this provider yet.": "Ce fournisseur n’a encore signalé aucun modèle.",
  "Not authenticated": "Non authentifié",
  "Not authenticated · {account}": "Non authentifié · {account}",
  "Not found": "Introuvable",
  "Remove custom model": "Retirer le modèle personnalisé",
  "Remove from favorites": "Retirer des favoris",
  "Remove {name}": "Retirer {name}",
  "Remove {name} from favorites": "Retirer {name} des favoris",
  "SDK access and billing": "Accès au SDK et facturation",
  "Select {name}": "Sélectionner {name}",
  "Show {name} in the model picker": "Afficher {name} dans le sélecteur de modèles",
  "Shown in picker": "Affiché dans le sélecteur",
  "Stored secret - enter a new value to replace":
    "Secret enregistré : saisissez une nouvelle valeur pour le remplacer",
  "That custom model is already saved.": "Ce modèle personnalisé est déjà enregistré.",
  "That model is already built in.": "Ce modèle est déjà intégré.",
  "The provider failed its startup checks.":
    "Le fournisseur a échoué aux vérifications de démarrage.",
  "This device": "Cet appareil",
  "This machine: {name}": "Cette machine : {name}",
  "This project": "Ce projet",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "Ce fournisseur est installé, mais désactivé pour les nouvelles sessions dans SpecWithCode.",
  Unavailable: "Indisponible",
  "Waiting for the server to report installation and authentication details.":
    "En attente des informations d’installation et d’authentification du serveur.",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "Grok Build (Cursor account) est désactivé sur cette machine, donc la découverte des modèles du compte ne tourne pas. Activez-le et terminez la configuration pour voir les modèles disponibles.",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach} : favoris, visibilité et ordre. Ces préférences suivent l’ID de l’instance du fournisseur, y compris les emplacements par défaut correspondants sur d’autres machines.",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "{name} a été effacé parce que l’adresse du serveur a changé. Saisissez-le à nouveau pour l’utiliser là-bas.",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Utilise l’Agent SDK de Cursor avec une boucle d’agent locale et une inférence hébergée. Connectez-vous avec votre compte Cursor ou utilisez une clé API. L’accès au SDK peut nécessiter un forfait Cursor payant ; les modèles et l’utilisation dépendent de votre compte.",
  "Cursor API key": "Clé API Cursor",
  "Optional. Overrides browser sign-in for this provider.":
    "Facultatif. Remplace la connexion par navigateur pour ce fournisseur.",
  "Paste API key": "Collez la clé API",
  "Meta API key": "Clé API Meta",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "Option facultative de paiement à l’usage. Wonder Full nécessite plutôt la connexion avec l’abonnement natif.",
  "The provider is installed, but the server could not fully verify it.":
    "Le fournisseur est installé, mais le serveur n’a pas pu le vérifier entièrement.",
  "Actions for {name}": "Actions pour {name}",
  "Add project": "Ajouter un projet",
  "All machines": "Toutes les machines",
  "Archive project": "Archiver le projet",
  "Archived chats": "Chats archivés",
  "Archived projects": "Projets archivés",
  "Automated projects": "Projets automatiques",
  "Chat name": "Nom du chat",
  Chats: "Chats",
  "Choose an available machine before starting a new chat.":
    "Choisissez une machine disponible avant de démarrer un nouveau chat.",
  "Could not archive this chat": "Impossible d’archiver ce chat",
  "Could not change notifications for {name}": "Impossible de modifier les notifications de {name}",
  "Could not move {name}": "Impossible de déplacer {name}",
  "Could not rename the project. Try again.": "Impossible de renommer le projet. Réessayez.",
  "Could not rename this chat. Try again.": "Impossible de renommer ce chat. Réessayez.",
  "Could not reopen this chat": "Impossible de rouvrir ce chat",
  "Could not resolve this chat": "Impossible de résoudre ce chat",
  Design: "Design",
  Designs: "Designs",
  "Drop here to pin": "Déposez ici pour épingler",
  "Filter and sort chats": "Filtrer et trier les chats",
  "Filter and sort chats, filter active": "Filtrer et trier les chats, filtre actif",
  "Its machine": "Sa machine",
  Machine: "Machine",
  "Move to project…": "Déplacer vers un projet…",
  "Chat settings": "Paramètres de la discussion",
  "New chat": "Nouveau chat",
  "New project": "Nouveau projet",
  "No chats on {machine} match this filter.": "Aucun chat sur {machine} ne correspond à ce filtre.",
  "No project": "Sans projet",
  "Not the same project": "Ce n’est pas le même projet",
  Notifications: "Notifications",
  "Notifications off": "Notifications désactivées",
  "On {machine}": "Sur {machine}",
  Open: "Ouvrir",
  Overview: "Vue d’ensemble",
  "Pin project": "Épingler le projet",
  Pinned: "Épinglé",
  "Project machine unavailable": "Machine du projet indisponible",
  "Project name": "Nom du projet",
  Projects: "Projets",
  "Rename project": "Renommer le projet",
  Reopen: "Rouvrir",
  "Reset to defaults": "Rétablir les valeurs par défaut",
  Resolve: "Résoudre",
  "Restore project": "Restaurer le projet",
  Review: "Examiner",
  "Set up": "Configurer",
  "Show all": "Tout afficher",
  "Show fewer": "Afficher moins",
  "Show more": "Afficher plus",
  "Show {count} more": "Afficher {count} de plus",
  "Showing chats on {machine}. Show all machines":
    "Chats affichés sur {machine}. Afficher toutes les machines",
  "Unpin project": "Désépingler le projet",
  "Untitled chat": "Chat sans titre",
  "Could not archive {name}": "Impossible d’archiver {name}",
  "Could not restore {name}": "Impossible de restaurer {name}",
  "No chats yet. Threads agents started are on their project page.":
    "Aucun chat pour l’instant. Les fils lancés par des agents sont sur la page de leur projet.",
  "No chats yet.": "Aucun chat pour l’instant.",
  "No chats match this filter.": "Aucun chat ne correspond à ce filtre.",
  Today: "Aujourd’hui",
  Yesterday: "Hier",
  "Previous 7 days": "7 derniers jours",
  "Previous 30 days": "30 derniers jours",
  Older: "Plus ancien",
  "All chats": "Tous les chats",
  "Needs you": "Vous attendent",
  Working: "En cours",
  Offline: "Hors ligne",
  Idle: "Inactifs",
  Resolved: "Résolus",
  Status: "Statut",
  "Last activity": "Dernière activité",
  "Agent threads": "Fils des agents",
  "Group by": "Grouper par",
  "Sort by": "Trier par",
  Active: "Actifs",
  "Any time": "N’importe quand",
  "Last day": "Dernier jour",
  "Last 7 days": "7 derniers jours",
  "Last 30 days": "30 derniers jours",
  Hide: "Masquer",
  Show: "Afficher",
  Date: "Date",
  None: "Aucun",
  "Date created": "Date de création",
  Name: "Nom",
  "Waiting for background work": "En attente d’un travail en arrière-plan",
  "Run failed": "Échec de l’exécution",
  "Status unknown": "Statut inconnu",
  "fallback for {model} ({reason})": "remplace {model} ({reason})",
  "saved model {model}": "modèle enregistré {model}",
  "{machine} can't be reached": "{machine} est injoignable",
  "runs on {machine}": "s’exécute sur {machine}",
  "Add an MCP server": "Ajouter un serveur MCP",
  "Server name": "Nom du serveur",
  search: "rechercher",
  "How the tool reaches the server": "Comment l'outil joint le serveur",
  Command: "Commande",
  npx: "npx",
  "Arguments, one per line": "Arguments, un par ligne",
  "Environment, KEY=value per line": "Environnement, KEY=value par ligne",
  "Headers, Name: value per line": "En-têtes, Name: value par ligne",
  "Add it to": "L'ajouter à",
  "Checking…": "Vérification…",
  Preview: "Aperçu",
  "Review the change": "Vérifier la modification",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "Une sauvegarde est conservée, vous pouvez donc annuler. Les outils prennent en compte la modification à leur prochain démarrage.",
  "Saving…": "Enregistrement…",
  Save: "Enregistrer",
  Copied: "Copié",
  "Copy location": "Copier l'emplacement",
  "Set by this project's settings": "Défini par les paramètres de ce projet",
  "Managed in your ChatGPT account": "Géré dans votre compte ChatGPT",
  "Close details": "Fermer les détails",
  Source: "Source",
  Transport: "Transport",
  "Access owner": "Propriétaire de l'accès",
  "{value} manages native access": "{value} gère l'accès natif",
  Session: "Session",
  "Not checked": "Non vérifié",
  "Other declarations": "Autres déclarations",
  "Not declared in any tool shown.": "Déclaré dans aucun des outils affichés.",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "La confiance du projet, les autorisations du compte et la politique d'exécution peuvent empêcher l'utilisation. Les autorisations de projet SpecWithCode ne s'appliquent qu'aux appels gérés par SpecWithCode.",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "Certaines sources n'ont pas pu être inspectées : {value}. Les résultats sont incomplets.",
  "Connection limit reached. Results are incomplete.":
    "Limite de connexions atteinte. Les résultats sont incomplets.",
  "No declarations could be confirmed.": "Aucune déclaration n'a pu être confirmée.",
  "No MCP declarations found in the inspected configuration files.":
    "Aucune déclaration MCP trouvée dans les fichiers de configuration inspectés.",
  "Search servers, plugins, folders": "Rechercher des serveurs, plugins, dossiers",
  "Search connections": "Rechercher des connexions",
  "Filter by AI tool": "Filtrer par outil d'IA",
  "Show tools": "Afficher les outils",
  "Filter by status": "Filtrer par statut",
  "Show servers": "Afficher les serveurs",
  Density: "Densité",
  Compact: "Compacte",
  Detailed: "Détaillée",
  "No connections match these filters.{button}":
    "Aucune connexion ne correspond à ces filtres.{button}",
  "Clear filters": "Effacer les filtres",
  "Status legend": "Légende des statuts",
  "Configured MCP connections by AI tool": "Connexions MCP configurées par outil d'IA",
  Server: "Serveur",
  "Showing {length} of {length2} servers. {button}":
    "{length} serveurs affichés sur {length2}. {button}",
  "Plugins · {length}": "Plugins · {length}",
  " · From your ChatGPT account": " · Depuis votre compte ChatGPT",
  "About this list: sources and limits": "À propos de cette liste : sources et limites",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} Activé signifie que l'entrée est activée dans son fichier ; la connexion et la disponibilité de la session ne sont pas vérifiées.",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}Les plugins ne comptent que s'ils sont activés. Les modifications ne touchent que les fichiers utilisateur, chacune affichée d'abord et sauvegardée pour pouvoir être annulée. Copier l'emplacement copie le fichier et la clé, jamais la commande, l'URL ou les secrets. Les apps de compte Codex en cache sont listées ; leur accès actuel au compte n'est pas vérifié. Les connecteurs de compte sans déclaration locale ni cache ne sont pas listés. Les paramètres gérés, les configurations des dossiers parents et les profils client alternatifs ne sont pas inventoriés. Des noms identiques ne prouvent pas que les serveurs ou les comptes sont identiques.",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "Analysé {value} · Les sessions en cours peuvent garder leur configuration précédente",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "Configuration de cette machine. Les instructions chargées, les outils d'exécution et la connexion ne sont pas vérifiés. Les autres machines gardent leur propre configuration.",
  "Account app cached": "App de compte en cache",
  "Skills enabled": "Skills activés",
  "Skills disabled": "Skills désactivés",
  "Enabled in config": "Activé dans la configuration",
  "Disabled in config": "Désactivé dans la configuration",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}Connectez cette machine pour inspecter ses configurations MCP.",
  "Filesystem read access is required to inspect configurations on this machine.":
    "Un accès en lecture au système de fichiers est nécessaire pour inspecter les configurations de cette machine.",
  "Scanning…": "Analyse…",
  "Refresh configurations": "Actualiser les configurations",
  "Could not inspect connections. {error}": "Impossible d'inspecter les connexions. {error}",
  "Undoing…": "Annulation…",
  Undo: "Annuler",
  "Reading native configurations…": "Lecture des configurations natives…",
  "Rename…": "Renommer…",
  "Delete…": "Supprimer…",
  Checking: "Vérification",
  "Check again": "Vérifier à nouveau",
  Rescanning: "Nouvelle analyse",
  Rescan: "Analyser à nouveau",
  "New design system": "Nouveau design system",
  "Search design systems": "Rechercher des design systems",
  "Search by name": "Rechercher par nom",
  "Pending proposals": "Propositions en attente",
  "Loading proposals…": "Chargement des propositions…",
  "No proposals are waiting for review.": "Aucune proposition n'attend de revue.",
  "New: ": "Nouveau : ",
  "Update: ": "Mise à jour : ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "Les design systems donnent aux designs de SpecWithCode vos vrais tokens et composants. Les systèmes d'un projet sont enregistrés dans son dossier et suivent le dépôt ; les systèmes Playground restent sur cette machine.",
  "Loading design systems…": "Chargement des design systems…",
  "No design systems yet. Start one with New design system.":
    "Aucun design system pour l'instant. Créez-en un avec Nouveau design system.",
  Owner: "Propriétaire",
  Sources: "Sources",
  Updated: "Mis à jour",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} tokens · {componentCount} composants",
  "Loading…": "Chargement…",
  "Removing…": "Retrait…",
  Remove: "Retirer",
  "Installing…": "Installation…",
  "Install / update agent": "Installer / mettre à jour l'agent",
  "From the ACP Registry": "Depuis l'ACP Registry",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "L'ACP Registry est le catalogue public des agents de code construits sur Agent Client Protocol, un standard ouvert qui permet à n'importe quelle app de piloter n'importe quel agent. L'app installe l'agent choisi sur cette machine. {a}",
  "About ACP": "À propos d'ACP",
  "More agents": "Plus d'agents",
  "Search the full registry, or add an agent by ID or local command":
    "Rechercher dans tout le registre, ou ajouter un agent par ID ou commande locale",
  "Search ACP Registry": "Rechercher dans l'ACP Registry",
  "Search agents…": "Rechercher des agents…",
  "Enter manually": "Saisir manuellement",
  "Local ACP command": "Commande ACP locale",
  "Searching the ACP Registry.": "Recherche dans l'ACP Registry.",
  "Refreshing ACP Registry results.": "Actualisation des résultats de l'ACP Registry.",
  "Searching the registry...": "Recherche dans le registre...",
  "No compatible agents found": "Aucun agent compatible trouvé",
  "Try a broader search.": "Essayez une recherche plus large.",
  "About {name}": "À propos de {name}",
  Added: "Ajouté",
  "Logging out": "Déconnexion",
  "Log out": "Se déconnecter",
  "Project for ACP sessions": "Projet pour les sessions ACP",
  Loading: "Chargement",
  "List sessions": "Lister les sessions",
  Refresh: "Actualiser",
  Imported: "Importé",
  Importing: "Importation",
  Import: "Importer",
  Deleting: "Suppression",
  Delete: "Supprimer",
  "Load more": "Charger plus",
  "Agent providers": "Fournisseurs d'agents",
  "Configure non-secret routing. Headers are write-only.":
    "Configurez le routage sans secrets. Les en-têtes sont en écriture seule.",
  "List providers": "Lister les fournisseurs",
  "Project for ACP providers": "Projet pour les fournisseurs ACP",
  Configured: "Configuré",
  " · Required": " · Obligatoire",
  Saving: "Enregistrement",
  Disable: "Désactiver",
  "active chat limit": "limite de discussions actives",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} discussions",
  Custom: "Personnalisé",
  "No limit": "Aucune limite",
  "{input} chats": "{input} discussions",
  "Active chats to keep": "Discussions actives à conserver",
  "Add an API account": "Ajouter un compte API",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "Les tours sur ce compte sont facturés au token sur ses crédits aux tarifs de l'API, et non sur votre abonnement. Créez la clé dans la {console}. Ajoutez un compte par clé ; quand l'un n'a plus de crédits, un fil arrêté peut continuer sur le suivant.",
  "API key": "Clé API",
  "Workspace ID (optional)": "ID d'espace de travail (facultatif)",
  "A workspace ID starts with wrkspc_.": "Un ID d'espace de travail commence par wrkspc_.",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "Nécessaire pour une clé qui n'est pas limitée à un espace de travail (clés utilisateur, sk-ant-usr…). Copiez-le depuis Settings → Workspaces dans la Claude Console.",
  "Name (optional)": "Nom (facultatif)",
  "This device cannot change providers on that machine.":
    "Cet appareil ne peut pas modifier les fournisseurs sur cette machine.",
  "Adding…": "Ajout…",
  "Add account": "Ajouter le compte",
  "Add Claude account": "Ajouter un compte Claude",
  "Copy command": "Copier la commande",
  "Check sign-in": "Vérifier la connexion",
  "e.g. Work or Marketing": "p. ex. Travail ou Marketing",
  Done: "Terminé",
  "Finish later": "Terminer plus tard",
  "Adding account…": "Ajout du compte…",
  Continue: "Continuer",
  "Add ChatGPT account": "Ajouter un compte ChatGPT",
  "e.g. Personal or Work": "p. ex. Personnel ou Travail",
  "Add an account or configure a provider on {environmentLabel}.":
    "Ajoutez un compte ou configurez un fournisseur sur {environmentLabel}.",
  "Built-in providers": "Fournisseurs intégrés",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "Grok Build CLI exécute la CLI grok déjà présente sur {environmentLabel}. Pas de CLI là-bas ? Ajoutez plutôt l’agent de registre Grok Build ci-dessous ; il installe sa propre copie.",
  "How to connect": "Mode de connexion",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Compte Cursor (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "Exécute la commande grok sur cette machine, avec sa propre connexion ou une clé API xAI.",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Pour un forfait Cursor ou une clé API Cursor. Utilise le SDK Cursor ; aucune CLI requise.",
  "Enter an official registry ID and any local executable or auth override.":
    "Saisissez un ID de registre officiel et, au besoin, un exécutable local ou une surcharge d'authentification.",
  "Search registry": "Rechercher dans le registre",
  Docs: "Docs",
  Label: "Libellé",
  "Shown in the provider list.": "Affiché dans la liste des fournisseurs.",
  "e.g. Work": "p. ex. Travail",
  "Instance ID": "ID d'instance",
  "Letters, digits, '-', or '_'.": "Lettres, chiffres, '-' ou '_'.",
  "This driver has no required configuration. You can add the instance now.":
    "Ce pilote n'a besoin d'aucune configuration. Vous pouvez ajouter l'instance maintenant.",
  Back: "Retour",
  "Configure manually": "Configurer manuellement",
  "{claudeAI}Add Claude account": "{claudeAI}Ajouter un compte Claude",
  Next: "Suivant",
  "Continue to sign-in": "Continuer vers la connexion",
  "Add instance": "Ajouter l'instance",
  "Add a CLIProxyAPI usage hub": "Ajouter un hub d'utilisation CLIProxyAPI",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "Lit les quotas des comptes Codex sur {environmentLabel}. Les comptes Claude sont ignorés. Cela ne connecte pas de modèles de discussion et ne connecte aucun agent. La clé reste sur ce serveur.",
  "Hub URL": "URL du hub",
  "Management key": "Clé de gestion",
  "Label (optional)": "Libellé (facultatif)",
  "Defaults to the hub's host name": "Par défaut, le nom d'hôte du hub",
  "Add hub": "Ajouter le hub",
  "automatic review": "revue automatique",
  "review depth": "profondeur de revue",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "Essayés de haut en bas ; le premier modèle prêt hors de la famille de l'auteur fait la revue.{policyTooltip}",
  "reviewer order": "ordre des relecteurs",
  "No providers available": "Aucun fournisseur disponible",
  Default: "Par défaut",
  "{value}Availability follows the {button} rules.":
    "{value}La disponibilité suit les règles de l'{button}.",
  "This project's own order; reset it to use the {button}.":
    "Ordre propre à ce projet ; réinitialisez-le pour utiliser l'{button}.",
  "app-wide reviewer order": "ordre des relecteurs de toute l'app",
  "App-wide for this machine; a project can set its own in its settings.":
    "Pour toute l'app sur cette machine ; un projet peut définir le sien dans ses paramètres.",
  "fallback order": "ordre de repli",
  "response style": "style de réponse",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "Change ce qu'écrivent les coordinateurs, workers et fils, pour tous les fournisseurs. Le bouton de réponse dans l'en-tête d'un fil ou d'un projet le définit pour ce projet. « Ce qu’affichent les fils » ne change que la part de leur travail affichée. Les nouveaux tours utilisent le style enregistré.",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "S'applique aux fournisseurs Claude Code avec prise en charge native des workflows. Les workers déjà en cours gardent leurs paramètres de lancement.",
  "agent instructions": "instructions de l'agent",
  "Mixed. Enter instructions to apply to all selected targets.":
    "Mixte. Saisissez des instructions à appliquer à toutes les cibles sélectionnées.",
  "Add project conventions, goals, and verification rules.":
    "Ajoutez les conventions, objectifs et règles de vérification du projet.",
  "Add your working preferences and shared rules.":
    "Ajoutez vos préférences de travail et règles partagées.",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "SpecWithCode ajoute ses propres règles (style de réponse, sécurité et orchestration) après celles-ci ; modifier ou effacer ce texte ne les supprime jamais. Les instructions natives du projet restent incluses. Elles atteignent chaque coordinateur et worker dans Claude Code, Codex, Grok Build, OpenCode et les agents ACP, ainsi que les workers de workflow Claude. Les nouvelles sessions et les tours repris utilisent les règles enregistrées ; les workers en cours gardent leur contexte de lancement.",
  "Effective instructions preview": "Aperçu des instructions effectives",
  "Global instructions": "Instructions globales",
  "Global instructions + project additions": "Instructions globales + ajouts du projet",
  "Connect a selected environment to edit agent instructions.":
    "Connectez un environnement sélectionné pour modifier les instructions de l'agent.",
  "Stored secret, enter a new value to replace":
    "Secret enregistré, saisissez une nouvelle valeur pour le remplacer",
  "Not set": "Non défini",
  "Bitbucket sign-in method": "Méthode de connexion Bitbucket",
  "Access token": "Jeton d'accès",
  "Atlassian account email": "E-mail du compte Atlassian",
  "API token": "Jeton API",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "Sans jeton enregistré, le serveur utilise ses variables d'environnement STUDIO_BITBUCKET_*.",
  "branch naming": "nommage des branches",
  "branch prefix": "préfixe de branche",
  "No prefix": "Aucun préfixe",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "Le modèle choisit un préfixe qui décrit le travail, comme feat/add-search, fix/login-timeout ou refactor/auth.",
  "branch naming instructions": "instructions de nommage des branches",
  "Use feature/ followed by the issue ID and a short description.":
    "Utilisez feature/ suivi de l'ID du ticket et d'une courte description.",
  Copy: "Copier",
  "This device cannot read that machine's settings.":
    "Cet appareil ne peut pas lire les paramètres de cette machine.",
  "Add to Chrome": "Ajouter à Chrome",
  "(opens the Chrome Web Store)": "(ouvre le Chrome Web Store)",
  "Chrome Web Store link": "Lien vers le Chrome Web Store",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "Installez-la dans Chrome sur {machine} : copiez le lien et ouvrez-le là-bas, dans le profil que les agents doivent utiliser.",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "Ce code ne fonctionne que dans Chrome sur {machine}, pas dans Chrome sur {thisComputer}.",
  "Pairing code": "Code d'association",
  "pairing code": "code d'association",
  "Reset code": "Réinitialiser le code",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "Vous êtes sur {b}. Ceci configure Chrome sur {b2}, un autre ordinateur ; son code d'association ne fonctionne pas dans le Chrome d'ici.",
  "Set up Chrome on {thisComputer}": "Configurer Chrome sur {thisComputer}",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "Chaque discussion, fil de projet et Percy sur {machine}, avec n'importe quel fournisseur, utilise en même temps le profil Chrome associé. Chacun travaille dans ses propres onglets, dans le groupe d'onglets bleu SpecWithCode. Les fils de vos autres machines connectées peuvent aussi l'utiliser, une fois cette machine autorisée ici.",
  "Test connection": "Tester la connexion",
  Reconnect: "Reconnecter",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "Cet appareil peut voir le Chrome de {machine}, mais pas l'associer ni le tester.",
  "Reading Chrome on {machine}…": "Lecture de Chrome sur {machine}…",
  "Pair another Chrome profile": "Associer un autre profil Chrome",
  "Your other machines": "Vos autres machines",
  "was declined": "a été refusé",
  "This device cannot change who may use {machine}'s Chrome.":
    "Cet appareil ne peut pas modifier qui peut utiliser le Chrome de {machine}.",
  "Checked {value}": "Vérifié {value}",
  Answered: "Répondu",
  "No answer": "Pas de réponse",
  "Use SpecWithCode Browser in Claude threads":
    "Utiliser SpecWithCode Browser dans les fils Claude",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Tant qu'un profil Chrome est associé à {machine}, les fils Claude y démarrent sans Claude in Chrome, pour que les agents utilisent le profil indiqué ci-dessus au lieu de vous demander de choisir un navigateur. Désactivé conserve Claude in Chrome. S'applique à partir du prochain message d'un fil.",
  "A thread no longer listed": "Un fil qui n'est plus listé",
  "{span} on {machine}": "{span} sur {machine}",
  "Untitled thread": "Fil sans titre",
  "Paired Chrome profiles": "Profils Chrome associés",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · extension {extensionVersion} · connecté {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "Chargée à la main, elle ne se met donc pas à jour seule. Retirez-la dans {code}, puis {a} et associez-la sous Associer un autre profil Chrome, avec le même nom.",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "ajoutez-la depuis le Chrome Web Store{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · {tabs} onglet · dernière action {value2}",
  "Recent agent actions": "Actions récentes des agents",
  "Quit {name} to import": "Quittez {name} pour importer",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "{name} est ouvert, ses cookies ne peuvent donc pas encore être lus. Quittez-le, puis continuez.",
  "I’ve quit it": "Je l'ai quitté",
  "Let SpecWithCode read {name}’s cookies": "Autoriser SpecWithCode à lire les cookies de {name}",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "Pour importer les cookies de {name}, SpecWithCode a besoin de l'accès complet au disque. Activez-le dans Réglages Système, puis revenez terminer l'importation ; vous pourrez le révoquer une fois l'importation terminée.",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "L'accès est toujours nécessaire. Si vous venez de l'autoriser, quittez et rouvrez SpecWithCode, puis relancez l'importation.",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "Si l'accès ne se met pas à jour après l'avoir autorisé, quittez et rouvrez SpecWithCode, puis relancez l'importation.",
  "Import from {name}": "Importer depuis {name}",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "Choisissez les cookies à importer pour {destinationEnvironmentName}.",
  From: "De",
  Into: "Vers",
  "New profile": "Nouveau profil",
  "Created for these cookies": "Créé pour ces cookies",
  "Existing profile": "Profil existant",
  "Importing cookies": "Importation des cookies",
  "This may take a moment.": "Cela peut prendre un moment.",
  "Importing…": "Importation…",
  "Checking {sourceName}": "Vérification de {sourceName}",
  "Checking Full Disk Access.": "Vérification de l'accès complet au disque.",
  "Checking whether the browser has closed.": "Vérification de la fermeture du navigateur.",
  "Checking access…": "Vérification de l'accès…",
  "No cookies found": "Aucun cookie trouvé",
  Skipped: "Ignoré",
  "Couldn’t import from {name}": "Impossible d'importer depuis {name}",
  "Try again": "Réessayer",
  "link target": "cible des liens",
  Shortcut: "Raccourci",
  "Press your shortcut. Esc cancels.": "Appuyez sur votre raccourci. Échap annule.",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "Enregistré, mais le raccourci demande votre attention. Consultez Avancé pour de l'aide.",
  "Shortcut removed.": "Raccourci supprimé.",
  "Review the change below to remove your shortcut.":
    "Vérifiez la modification ci-dessous pour supprimer votre raccourci.",
  "Review the change below, then save your shortcut.":
    "Vérifiez la modification ci-dessous, puis enregistrez votre raccourci.",
  "There's no capture shortcut to remove.": "Il n'y a aucun raccourci de capture à supprimer.",
  "This shortcut is already set up.": "Ce raccourci est déjà configuré.",
  "Shortcut changes": "Modifications du raccourci",
  "Only these changes will be saved. We'll keep a backup.":
    "Seules ces modifications seront enregistrées. Nous garderons une sauvegarde.",
  "Save shortcut": "Enregistrer le raccourci",
  "Remove shortcut": "Supprimer le raccourci",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "Autorisez SpecWithCode à lire les paramètres de votre bureau. Vous vérifierez ici toute modification avant de l'enregistrer.",
  "Preparing changes…": "Préparation des modifications…",
  "Review changes": "Vérifier les modifications",
  "Update SpecWithCode to finish setting up your shortcut.":
    "Mettez à jour SpecWithCode pour terminer la configuration de votre raccourci.",
  "Connecting to your desktop…": "Connexion à votre bureau…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "Redémarrez SpecWithCode pour terminer la connexion de votre raccourci.",
  Troubleshooting: "Dépannage",
  "Settings file": "Fichier de paramètres",
  "SpecWithCode also reads any files included by this file.":
    "SpecWithCode lit aussi les fichiers inclus par ce fichier.",
  "Linked to {resolvedPath}. The link will be kept.":
    "Lié à {resolvedPath}. Le lien sera conservé.",
  "Choose a different file…": "Choisir un autre fichier…",
  "Remove shortcut…": "Supprimer le raccourci…",
  "Use your desktop's shortcut settings file. {value}":
    "Utilisez le fichier de paramètres de raccourcis de votre bureau. {value}",
  "Backup: {backupPath}": "Sauvegarde : {backupPath}",
  "Manual setup": "Configuration manuelle",
  "{value} Change the keys if needed.": "{value} Modifiez les touches si nécessaire.",
  "Copy shortcut": "Copier le raccourci",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "Désactivez la capture dans SpecWithCode pour l'arrêter. Retirez le raccourci de {desktop} pour libérer les touches.",
  "I've added the shortcut": "J'ai ajouté le raccourci",
  "Reconnect ChatGPT": "Reconnecter ChatGPT",
  "On OpenAI, sign in with the account you choose here.":
    "Sur OpenAI, connectez-vous avec le compte choisi ici.",
  "ChatGPT account to connect": "Compte ChatGPT à connecter",
  "Use a different account": "Utiliser un autre compte",
  "Continue with ChatGPT": "Continuer avec ChatGPT",
  "Manage usage": "Gérer l'utilisation",
  "Your ChatGPT plan is connected": "Votre forfait ChatGPT est connecté",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "L'utilisation éligible dans SpecWithCode passe par votre forfait ChatGPT. Gérez votre utilisation partagée et vos paramètres de crédits dans ChatGPT.",
  "{providerName} on {environmentLabel}": "{providerName} sur {environmentLabel}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "Les agents publient, lisent des tableaux de bord et remplissent des formulaires dans votre vrai Chrome, connecté en votre nom. Choisissez l'ordinateur dont vous configurez le Chrome : Chrome ne s'associe qu'avec SpecWithCode sur son propre ordinateur.",
  "Connect a machine to set up Chrome on it.": "Connectez une machine pour y configurer Chrome.",
  "This computer": "Cet ordinateur",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "Inutile avec l'extension ci-dessus. N'ouvrez que si vous utilisez aussi l'extension Claude in Chrome d'Anthropic sur {machine}.",
  "Claude in Chrome on {machine}": "Claude in Chrome sur {machine}",
  "Checked {value}{value2}": "Vérifié {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "Chrome sur {machine} affiche maintenant Connect dans l'extension. Appuyez dessus dans le profil {AGENT_CHROME_PROFILE}. Attente jusqu'à 2 minutes.",
  "This device can view {machine}'s Chrome but not test it.":
    "Cet appareil peut voir le Chrome de {machine}, mais pas le tester.",
  "Connected browsers": "Navigateurs connectés",
  " · in use": " · en cours d'utilisation",
  "How each provider reaches Chrome": "Comment chaque fournisseur joint Chrome",
  "Let {names} share Claude's browser": "Permettre à {names} de partager le navigateur de Claude",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "Ajoutez cette entrée aux paramètres MCP du fournisseur sur cette machine, puis démarrez un nouveau fil. Elle utilise la même extension et le même profil Chrome.",
  "Set up Claude in Chrome": "Configurer Claude in Chrome",
  "Signed in as {redactedSensitiveText}.": "Connecté en tant que {redactedSensitiveText}.",
  "Checking your Codex CLI...": "Vérification de votre Codex CLI...",
  "Code with your ChatGPT subscription.": "Codez avec votre abonnement ChatGPT.",
  Ready: "Prêt",
  "Use existing CLI": "Utiliser la CLI existante",
  "Open sign-in page": "Ouvrir la page de connexion",
  "Finishing sign-in...": "Finalisation de la connexion...",
  "Retry connection": "Réessayer la connexion",
  "Open ChatGPT sign-in": "Ouvrir la connexion ChatGPT",
  "Signing in...": "Connexion...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "Si la connexion ne revient pas à SpecWithCode, collez l'URL de la dernière page localhost.",
  "ChatGPT sign-in redirect URL": "URL de redirection de la connexion ChatGPT",
  "Paste the URL from the sign-in tab": "Collez l'URL de l'onglet de connexion",
  Connect: "Connecter",
  "Try sign-in in your browser": "Essayer la connexion dans votre navigateur",
  "Other ways to connect": "Autres façons de se connecter",
  "Use SpecWithCode desktop for automatic return":
    "Utiliser SpecWithCode pour ordinateur pour un retour automatique",
  "Having trouble signing in?": "Un problème pour vous connecter ?",
  "Connected to ChatGPT.": "Connecté à ChatGPT.",
  "Setting up...": "Configuration...",
  "Reconnect account": "Reconnecter le compte",
  "Codex setup": "Configuration de Codex",
  "Change account": "Changer de compte",
  Disconnect: "Déconnecter",
  "Could not read Codex setup status. Reconnect and try again.":
    "Impossible de lire l'état de configuration de Codex. Reconnectez-vous et réessayez.",
  "Codex binary path": "Chemin du binaire Codex",
  "Could not read runtime path": "Impossible de lire le chemin d'exécution",
  "Not installed": "Non installé",
  "Codex home path": "Chemin du dossier personnel de Codex",
  "Codex shadow home path": "Chemin du dossier personnel fantôme de Codex",
  "Not used": "Non utilisé",
  "Sign in to SpecWithCode Connect": "Se connecter à SpecWithCode Connect",
  "Use SpecWithCode Connect": "Utiliser SpecWithCode Connect",
  "Retrying…": "Nouvelle tentative…",
  "Retry now": "Réessayer maintenant",
  "Show less": "Afficher moins",
  "Connect a machine to see its MCP servers.": "Connectez une machine pour voir ses serveurs MCP.",
  "Granted scopes": "Autorisations accordées",
  "Pairing link scopes": "Autorisations du lien d'association",
  "Create a new link to share from this client.":
    "Créez un nouveau lien à partager depuis ce client.",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "Aucune adresse qu'une autre machine puisse ouvrir pour l'instant. Activez SpecWithCode Connect, Tailscale HTTPS ou l'accès réseau ci-dessus pour obtenir un lien partageable, ou copiez le code et saisissez-le avec l'adresse de cette machine.",
  Share: "Partager",
  "Copy code": "Copier le code",
  "Show link": "Afficher le lien",
  "Show code": "Afficher le code",
  "Hosted app pairing link": "Lien d'association de l'app hébergée",
  "Pairing link": "Lien d'association",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "La copie dans le presse-papiers n'est pas disponible ici. Ouvrez ou copiez manuellement ce lien de l'app hébergée sur l'appareil à connecter.",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "La copie dans le presse-papiers n'est pas disponible ici. Ouvrez ou copiez manuellement cette URL d'association complète sur l'appareil à connecter.",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "La copie dans le presse-papiers n'est pas disponible ici. Copiez manuellement ce code dans un autre client.",
  "Pairing link — scan to open on another device":
    "Lien d'association : scannez-le pour l'ouvrir sur un autre appareil",
  "Revoking…": "Révocation…",
  Revoke: "Révoquer",
  "Endpoint the pairing QR code and URL use":
    "Adresse utilisée par le QR code et l'URL d'association",
  "Reach this machine via": "Joindre cette machine via",
  "Copy link": "Copier le lien",
  "Copy code only": "Copier le code seulement",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "Pas de QR code pour cette adresse. Un autre appareil scannant un lien loopback s'appellerait lui-même ; copiez plutôt l'URL pour l'utiliser sur cette machine.",
  "Client scopes": "Autorisations du client",
  "Revoke others": "Révoquer les autres",
  "Revoke {count} unused": "Révoquer {count} connexions inutilisées",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "Connexions d'ordinateurs associées par lien ou par code, sans connexion depuis 24 heures",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "Révoquer {count} connexions d'ordinateurs restées sans connexion depuis 24 heures ? Un ordinateur simplement éteint pendant une journée en fait partie et aura besoin d'un nouveau lien ou code d'association. Cette app, les clients connectés, les téléphones, vos autres machines et leurs clés sont conservés.",
  "Revoked {count} unused sign-ins": "{count} connexions inutilisées révoquées",
  "Could not revoke {count} sign-ins": "Impossible de révoquer {count} connexions",
  "Create link": "Créer le lien",
  "Create pairing link": "Créer un lien d'association",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "Générez un lien à usage unique qu'un autre appareil peut utiliser pour s'associer à ce backend comme client autorisé.",
  "Client label (optional)": "Libellé du client (facultatif)",
  "e.g. Living room iPad": "p. ex. iPad du salon",
  "Limit what the paired client can do.": "Limitez ce que le client associé peut faire.",
  "Read only": "Lecture seule",
  Standard: "Standard",
  "Select at least one permission.": "Sélectionnez au moins une autorisation.",
  "This client can create or revoke access for other devices.":
    "Ce client peut créer ou révoquer l'accès d'autres appareils.",
  "Creating…": "Création…",
  "No pairing links or client sessions.": "Aucun lien d'association ni session client.",
  "Setup required": "Configuration requise",
  "Set as default": "Définir par défaut",
  "Reachable at": "Joignable à",
  "Connection path": "Chemin de connexion",
  "Retry update": "Réessayer la mise à jour",
  Update: "Mettre à jour",
  "Connect from this device": "Se connecter depuis cet appareil",
  "This client cannot connect to this machine.":
    "Ce client ne peut pas se connecter à cette machine.",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "Contrôle la connexion de cet appareil. N'arrête pas le travail sur l'autre machine et ne modifie pas ses autorisations.",
  "Hide routes": "Masquer les routes",
  Routes: "Routes",
  "Copy MCP URL": "Copier l'URL MCP",
  "Copy public MCP URL": "Copier l'URL MCP publique",
  "Copy trace ID": "Copier l'ID de trace",
  "Remove from this device…": "Retirer de cet appareil…",
  "Sign in": "Se connecter",
  Host: "Hôte",
  "Paste a full pairing URL here to fill both fields automatically.":
    "Collez ici une URL d'association complète pour remplir les deux champs automatiquement.",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "Cette machine est dans votre compte SpecWithCode Connect. Cette app peut aussi l'ouvrir via Connect.",
  "Add SpecWithCode Connect": "Ajouter SpecWithCode Connect",
  "Add route": "Ajouter une route",
  "SSH host or alias": "Hôte ou alias SSH",
  "Search hosts or type devbox": "Rechercher des hôtes ou saisir devbox",
  "Loading hosts…": "Chargement des hôtes…",
  Username: "Nom d'utilisateur",
  root: "root",
  Port: "Port",
  "Enable network access": "Activer l'accès réseau",
  Retry: "Réessayer",
  "Switch to Windows": "Passer à Windows",
  "WSL backend couldn't start: {preflightError}":
    "Le backend WSL n'a pas pu démarrer : {preflightError}",
  Off: "Désactivé",
  "Default distro": "Distribution par défaut",
  "Run WSL only": "Exécuter WSL uniquement",
  "Enable Tailscale HTTPS": "Activer Tailscale HTTPS",
  "More actions for this machine": "Plus d'actions pour cette machine",
  "Up to date": "À jour",
  "This connection can create access links but cannot view authorized clients.":
    "Cette connexion peut créer des liens d'accès mais ne peut pas voir les clients autorisés.",
  "Enable network access?": "Activer l'accès réseau ?",
  "Disable network access?": "Désactiver l'accès réseau ?",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "Permettez à vos autres appareils de se connecter à SpecWithCode via votre réseau local. Ce mode utilise du HTTP simple, son trafic n'est donc pas chiffré : toute personne sur le même réseau peut intercepter la connexion et s'en servir pour contrôler l'app. Activez-le seulement sur un réseau de confiance et utilisez SpecWithCode Connect ou Tailscale HTTPS pour l'accès à distance. Associez des appareils pour leur donner accès. L'app va redémarrer.",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "Les appareils connectés via votre réseau local seront déconnectés. Les tunnels existants, comme SpecWithCode Connect ou Tailscale HTTPS, continuent de fonctionner. SpecWithCode va redémarrer.",
  "Restarting…": "Redémarrage…",
  "Restart and enable": "Redémarrer et activer",
  "Restart and disable": "Redémarrer et désactiver",
  "Turn off WSL and switch back to Windows?": "Désactiver WSL et revenir à Windows ?",
  "Disable WSL backend?": "Désactiver le backend WSL ?",
  "Switch WSL distro?": "Changer de distribution WSL ?",
  "Start the WSL backend": "Démarrer le backend WSL",
  "Run only the WSL backend?": "Exécuter uniquement le backend WSL ?",
  "Re-enable the Windows backend?": "Réactiver le backend Windows ?",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "SpecWithCode va redémarrer sur le backend Windows. Les fils et projets ouverts dans WSL restent en sécurité dans la distribution et redeviennent disponibles quand vous réactivez WSL.",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "Le backend WSL va s'arrêter. Les fils et projets ouverts dans WSL restent en sécurité dans la distribution, mais seront indisponibles dans SpecWithCode jusqu'à ce que vous réactiviez WSL.",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "SpecWithCode va redémarrer le backend WSL sur la nouvelle distribution. Les sessions encore en cours sur la distribution actuelle seront interrompues.",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "Exécuter le backend WSL à côté de celui de Windows, ou arrêter le backend Windows et n'utiliser que WSL ? Vous pourrez changer cela plus tard dans les Paramètres.",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "SpecWithCode va redémarrer et ne lancer que le backend WSL. Vos projets côté Windows ne seront pas accessibles tant que vous n'aurez pas désactivé cette option.",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "SpecWithCode va redémarrer et relancer le backend Windows à côté de WSL.",
  "Applying…": "Application…",
  "Use only WSL": "Utiliser uniquement WSL",
  "Run both backends": "Exécuter les deux backends",
  "Disable WSL": "Désactiver WSL",
  "Switch distro": "Changer de distribution",
  "Disable Tailscale HTTPS?": "Désactiver Tailscale HTTPS ?",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "SpecWithCode va redémarrer le backend local sans Tailscale Serve.",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "Tailscale cessera de servir HTTPS pour le service SpecWithCode sur cet ordinateur.",
  "Set up Tailscale HTTPS?": "Configurer Tailscale HTTPS ?",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "SpecWithCode va redémarrer le backend local avec Tailscale Serve activé et demander à Tailscale de relayer le trafic HTTPS vers ce backend.",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "Tailscale servira HTTPS sur votre tailnet et le transmettra au service SpecWithCode sur cet ordinateur.",
  "HTTPS port": "Port HTTPS",
  "Enter a port from 1 to 65535.": "Saisissez un port de 1 à 65535.",
  "HTTPS endpoint": "Adresse HTTPS",
  "Pending MagicDNS endpoint": "Adresse MagicDNS en attente",
  Enable: "Activer",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "Associez à nouveau cette machine via une autre adresse, comme son nom Tailscale. Elle rejoint les routes existantes au lieu d'ajouter une deuxième machine.",
  value: "valeur",
  "Choice value": "Valeur du choix",
  "Choice label": "Libellé du choix",
  "{switch}Default": "{switch}Par défaut",
  "Default choice": "Choix par défaut",
  "Remove choice": "Retirer le choix",
  "Option {value}": "Option {value}",
  "Option id": "ID de l'option",
  "Custom…": "Personnalisé…",
  "Option label": "Libellé de l'option",
  "Option type": "Type d'option",
  Toggle: "Interrupteur",
  Choices: "Choix",
  "Add choice": "Ajouter un choix",
  "Options shown in the composer": "Options affichées dans le compositeur",
  "Copy options from a built-in model": "Copier les options d'un modèle intégré",
  "Copy from…": "Copier depuis…",
  "No custom options. The composer uses the provider's default options.":
    "Aucune option personnalisée. Le compositeur utilise les options par défaut du fournisseur.",
  "Custom option": "Option personnalisée",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "Jev, de TypeSafe, choisit une option dans une liste fixe en bien moins d'une seconde et ne coûte presque rien. Quand le coordinateur ne dit pas si une tâche est complexe ou routinière, Jev choisit la voie, et il tranche le type de travail quand les règles par mots-clés hésitent. Le coordinateur peut aussi lui poser n'importe quelle question à choix multiple. Si Jev est lent ou injoignable, le routage garde la réponse des règles.",
  "Decision model provider": "Fournisseur du modèle de décision",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "Jev répond une fois une clé enregistrée. Créez-en une sur {a}. Elle reste dans le coffre de secrets de cette machine et n'est envoyée qu'à {label}.",
  Saved: "Enregistré",
  "Connect to this machine to see design systems.":
    "Connectez-vous à cette machine pour voir les design systems.",
  "This window may not read design systems.": "Cette fenêtre ne peut pas lire les design systems.",
  "Open {title}": "Ouvrir {title}",
  "Add device host": "Ajouter un hôte d'appareils",
  "Edit device host": "Modifier l'hôte d'appareils",
  "{value} Hosts on the same machine are skipped.":
    "{value} Les hôtes sur la même machine sont ignorés.",
  "Mac mini": "Mac mini",
  "SSH target": "Cible SSH",
  "user@host or SSH alias": "user@host ou alias SSH",
  "SSH options": "Options SSH",
  "Identity file": "Fichier d'identité",
  "SSH config default": "Valeur par défaut de la configuration SSH",
  "Optional. Resolved separately on each environment.":
    "Facultatif. Résolu séparément dans chaque environnement.",
  "Checking environments…": "Vérification des environnements…",
  "Connection checks passed": "Les vérifications de connexion ont réussi",
  "Check access before saving": "Vérifier l'accès avant d'enregistrer",
  "Already available locally": "Déjà disponible localement",
  Failed: "Échec",
  Connected: "Connecté",
  "Show error": "Afficher l'erreur",
  "Save host": "Enregistrer l'hôte",
  "Add host": "Ajouter un hôte",
  "Connect a selected environment to manage device hosts.":
    "Connectez un environnement sélectionné pour gérer les hôtes d'appareils.",
  "No device hosts.": "Aucun hôte d'appareils.",
  "iOS available": "iOS disponible",
  "Android available": "Android disponible",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "La liste des appareils Android est peut-être incomplète. Actualisez les appareils pour réessayer.",
  "Connection failed": "Échec de la connexion",
  Edit: "Modifier",
  "Copied trace ID": "ID de trace copié",
  "Copy full trace ID": "Copier l'ID de trace complet",
  Memory: "Mémoire",
  Type: "Type",
  Kill: "Tuer",
  "No live descendant processes found.": "Aucun processus descendant actif trouvé.",
  "Avg {value}%, peak {value2}%": "Moy. {value} %, pic {value2} %",
  "Process history period": "Période de l'historique des processus",
  Process: "Processus",
  "CPU Time": "Temps CPU",
  Current: "Actuel",
  Average: "Moyenne",
  Peak: "Pic",
  "Max Mem": "Mém. max",
  "Checked unavailable": "Vérifié, indisponible",
  Checked: "Vérifié",
  "Connect an environment to see diagnostics.":
    "Connectez un environnement pour voir les diagnostics.",
  "Checking diagnostics access…": "Vérification de l'accès aux diagnostics…",
  "Refresh process diagnostics": "Actualiser les diagnostics des processus",
  "Child Processes": "Processus enfants",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "CPU totale des processus enfants actifs du processus serveur actuel. Le shell de bureau et les autres processus parents ne sont pas inclus.",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Mémoire résidente totale des processus enfants actifs du processus serveur actuel. Le shell de bureau et les autres processus parents ne sont pas inclus.",
  "Server PID": "PID du serveur",
  "Loading live processes...": "Chargement des processus actifs...",
  "Refresh resource history": "Actualiser l'historique des ressources",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "Temps CPU actif approximatif du processus racine du serveur SpecWithCode et de ses descendants pendant la fenêtre sélectionnée. Il n'augmente que tant que les processus échantillonnés utilisent le CPU, et les échantillons anciens sortent quand la fenêtre avance.",
  Samples: "Échantillons",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "Échantillons de processus conservés en mémoire par le serveur. Réinitialisés au redémarrage du serveur.",
  Interval: "Intervalle",
  Processes: "Processus",
  "Collecting process resource samples...":
    "Collecte des échantillons de ressources des processus...",
  "No process resource samples found for this window.":
    "Aucun échantillon de ressources pour cette fenêtre.",
  "Open logs folder": "Ouvrir le dossier des journaux",
  "Refresh trace diagnostics": "Actualiser les diagnostics de traces",
  Spans: "Spans",
  Failures: "Échecs",
  "Slow Spans": "Spans lents",
  "Spans at or above the configured slow-span threshold.":
    "Spans égaux ou supérieurs au seuil de span lent configuré.",
  "Parse Errors": "Erreurs d'analyse",
  "Loading failures...": "Chargement des échecs...",
  "No failed spans found.": "Aucun span en échec trouvé.",
  "Loading failure groups...": "Chargement des groupes d'échecs...",
  "No repeated failures found.": "Aucun échec répété trouvé.",
  "Loading slow spans...": "Chargement des spans lents...",
  "No spans found.": "Aucun span trouvé.",
  Time: "Heure",
  Level: "Niveau",
  Span: "Span",
  Message: "Message",
  Trace: "Trace",
  "Loading recent logs...": "Chargement des journaux récents...",
  "No warnings or errors found.": "Aucun avertissement ni erreur trouvé.",
  "Loading span names...": "Chargement des noms de spans...",
  Icon: "Icône",
  detected: "détecté",
  default: "par défaut",
  "Connection paths to {destinationLabel}": "Chemins de connexion vers {destinationLabel}",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "Essayés par ordre de préférence. Si l'un ne se connecte pas, un autre est essayé. Faites glisser pour changer l'ordre. Une adresse peut transiter par une autre machine ; l'identité de la destination doit tout de même correspondre.",
  "Add connection path": "Ajouter un chemin de connexion",
  "Remove route": "Retirer la route",
  "In use": "Utilisé",
  "Saved alternative": "Alternative enregistrée",
  "Connected to": "Connecté à",
  Destination: "Destination",
  "Address: {address}": "Adresse : {address}",
  "Identity verified by the current connection.": "Identité vérifiée par la connexion actuelle.",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "Utilisé lorsqu'il est choisi selon l'ordre de connexion et la disponibilité. L'identité est vérifiée à la connexion.",
  " Found automatically.": " Trouvé automatiquement.",
  "Featured ACP providers": "Fournisseurs ACP recommandés",
  "Added · check setup": "Ajouté · vérifiez la configuration",
  "Checking registry…": "Vérification du registre…",
  "Registry unavailable": "Registre indisponible",
  "Unavailable on this environment": "Indisponible dans cet environnement",
  "Add another GitHub account": "Ajouter un autre compte GitHub",
  "Preparing…": "Préparation…",
  Manage: "Gérer",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "Ajoutez un agent, terminez sa connexion, puis choisissez ses modèles dans la discussion. Les agents du registre travaillent dans le dossier du projet ; les projets avec des dossiers approuvés supplémentaires nécessitent pour l'instant Codex, Claude ou Muse Code.",
  "Main machine": "Machine principale",
  "Another machine": "Autre machine",
  "Invitation line for the main machine": "Ligne d'invitation pour la machine principale",
  " Use it within an hour; it works once.":
    " Utilisez-la dans l'heure ; elle ne fonctionne qu'une fois.",
  "Revoke this line": "Révoquer cette ligne",
  "Name on the main machine (optional)": "Nom sur la machine principale (facultatif)",
  "Revoked. That line no longer works anywhere.":
    "Révoquée. Cette ligne ne fonctionne plus nulle part.",
  "Making the line…": "Création de la ligne…",
  "Manage access required": "Gérer l'accès requis",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "Tailscale est désactivé ici, la ligne utilise donc SpecWithCode Connect.",
  "Install Tailscale": "Installer Tailscale",
  "Or in Terminal:": "Ou dans le Terminal :",
  "Command that installs Tailscale with Homebrew": "Commande qui installe Tailscale avec Homebrew",
  "Opening Tailscale…": "Ouverture de Tailscale…",
  "Sign in to Tailscale": "Se connecter à Tailscale",
  "Open the sign-in page again": "Rouvrir la page de connexion",
  "Checking SpecWithCode Connect…": "Vérification de SpecWithCode Connect…",
  "Link SpecWithCode Connect first": "Liez d'abord SpecWithCode Connect",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "La ligne contient l'adresse SpecWithCode Connect de cette machine, pour que votre machine principale puisse la joindre de n'importe où. Elle se met à jour toute seule dès que Connect est lié ici. Votre machine principale n'a pas besoin d'être connectée.",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "SpecWithCode Connect est lié sur cette machine, vous pouvez donc créer la ligne maintenant. Aucune connexion n'est nécessaire dans cette fenêtre.",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "Votre machine principale pourra ensuite lancer du travail ici. La ligne contient l'adresse SpecWithCode Connect de cette machine, alors liez d'abord Connect ici. Ensuite, les propres clés de la machine principale atteignent cette machine ; personne n'a besoin de rester connecté.",
  "Search fonts…": "Rechercher des polices…",
  "No fonts found.": "Aucune police trouvée.",
  "Hidden account": "Compte masqué",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "Choisissez quelle connexion {code} chaque hôte GitHub utilise, ou désactivez un hôte.",
  "Hide GitHub accounts": "Masquer les comptes GitHub",
  "Reveal GitHub accounts": "Afficher les comptes GitHub",
  "Signed in as": "Connecté en tant que",
  "Active gh account{value}": "Compte gh actif{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "La connexion choisie n'est plus active, la connexion gh active est donc utilisée.",
  "Use active login": "Utiliser la connexion active",
  "can't be used: {value}": "inutilisable : {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "{environmentVariable} est définie sur le serveur ; elle remplace donc le compte choisi ici tant qu'elle n'est pas supprimée.",
  "When adding a machine, copy this machine's GitHub sign-in":
    "Lors de l'ajout d'une machine, copier la connexion GitHub de cette machine",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "Le jeton va dans le coffre de secrets de cette machine via le tailnet et n'est utilisé que par SpecWithCode. Désactivé : un code à usage unique est d'abord proposé.",
  "Ask before copying": "Demander avant de copier",
  "Ask before copying this machine's GitHub sign-in":
    "Demander avant de copier la connexion GitHub de cette machine",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "gh sur {environmentLabel} : {value}. SpecWithCode ne le change ni ne le supprime jamais.",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "Les pull requests et revues de SpecWithCode sur {environmentLabel}, ainsi que les agents, terminaux et git qu'il y lance, utilisent la connexion copiée pour github.com via HTTPS ; elle l'emporte sur GH_TOKEN et gh là-bas. Les connexions gh, la configuration git et les assistants d'identifiants de {environmentLabel2} restent inchangés, et les dépôts distants SSH continuent d'utiliser les clés SSH.",
  " (one for github.com)": " (une pour github.com)",
  "Confirm copying the GitHub sign-in": "Confirmer la copie de la connexion GitHub",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "Copier la connexion GitHub de {login} ({value}) depuis {sourceLabel} ? Elle n'est stockée que dans le coffre de secrets de {environmentLabel} et peut être retirée ici ; la révoquer sur GitHub déconnecte toutes les machines qui l'utilisent.{value2}",
  "Copy sign-in": "Copier la connexion",
  "{checkbox}Don't ask again": "{checkbox}Ne plus demander",
  "Don't ask again": "Ne plus demander",
  "Remove copied sign-in": "Retirer la connexion copiée",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "Utiliser plutôt {otherGhLogin} de gh pour SpecWithCode",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "Les machines auxquelles vous faites confiance ici peuvent lire les données de PR via l'accès GitHub des autres. Activez les deux machines. La lecture et les actions peuvent utiliser des autorisations plus larges que celles de la machine propriétaire. Ne s'applique qu'à cet appareil.",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "Connectez-vous d'ici : {environmentLabel} exécute gh, vous approuvez sur github.com dans ce navigateur. La connexion reste sur {environmentLabel2}.",
  "Starting gh on {environmentLabel}…": "Démarrage de gh sur {environmentLabel}…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "Ouvrez {value} sur cet appareil, saisissez ce code et approuvez. La connexion n'est enregistrée que sur {environmentLabel}.",
  "Code copied": "Code copié",
  "Open {value}": "Ouvrir {value}",
  "Waiting for GitHub to confirm…": "En attente de la confirmation de GitHub…",
  "Checking the sign-in on {environmentLabel}…":
    "Vérification de la connexion sur {environmentLabel}…",
  "The GitHub sign-in stopped.": "La connexion GitHub s'est arrêtée.",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "Un jeton enregistré ici est utilisé avant {code} et la connexion {code2}, pour que GitHub fonctionne sans la CLI GitHub. Donnez-lui un accès en lecture et écriture aux pull requests et au contenu. {inlineButton}",
  "Create a token": "Créer un jeton",
  Token: "Jeton",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "Aucun jeton enregistré ; le serveur utilise GH_TOKEN ou la connexion gh.",
  "Default account": "Compte par défaut",
  "Make default": "Définir par défaut",
  "Morning briefing": "Briefing du matin",
  "Not connected": "Non connecté",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "Le service SpecWithCode auquel cette app est connectée (version {serverVersion}) est antérieur à la prise en charge des comptes Google. Mettez ce service à jour pour l'utiliser.",
  "Your own OAuth client": "Votre propre client OAuth",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}Dans Google Cloud Console, activez les API Gmail, Google Calendar et Google Drive, configurez l'écran de consentement, puis créez des identifiants de type {span} avec le type d'application {span2}. Collez ici son ID et son secret.",
  "OAuth client ID": "ID client OAuth",
  "Desktop app": "Application de bureau",
  "Google OAuth client ID": "ID client OAuth Google",
  "Google OAuth client secret": "Secret client OAuth Google",
  "A client ID ends in .apps.googleusercontent.com.":
    "Un ID client se termine par .apps.googleusercontent.com.",
  "Save client": "Enregistrer le client",
  "Your OAuth client {span}": "Votre client OAuth {span}",
  "Replace client": "Remplacer le client",
  "not connected": "non connecté",
  "Label, such as Work or Personal": "Libellé, comme Travail ou Personnel",
  "Save label": "Enregistrer le libellé",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "Connecté en tant que {span}. SpecWithCode peut lire {value}.",
  "your account": "votre compte",
  "Connect your Google account": "Connecter votre compte Google",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "Choisissez ce que SpecWithCode peut lire. Les brouillons Gmail permettent à votre assistant d'enregistrer des réponses et d'en envoyer une copie exacte seulement après que vous avez choisi Envoyer sur sa carte de revue. Le brouillon d'origine reste dans Gmail. Google vous demande de confirmer l'accès dans votre navigateur.",
  "Connect Google": "Connecter Google",
  "Add another Google account": "Ajouter un autre compte Google",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Si Google indique qu'il n'a pas encore validé SpecWithCode, choisissez Paramètres avancés, puis Accéder à SpecWithCode.",
  "Finish in the {a}. This page updates when Google sends you back.":
    "Terminez dans l'{a}. Cette page se met à jour quand Google vous renvoie.",
  "Google sign-in tab": "onglet de connexion Google",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Google revient vers {redirectUri}. Si SpecWithCode tourne sur une autre machine, cette page ne se chargera pas : copiez l'adresse depuis le navigateur et collez-la ici.",
  "Address Google sent you to": "Adresse vers laquelle Google vous a envoyé",
  "Finish sign-in": "Terminer la connexion",
  "Projects that may read each account": "Projets autorisés à lire chaque compte",
  "Projects that may read it": "Projets autorisés à le lire",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Laissez Percy et les projets de votre choix lire votre Gmail, Calendar et Drive, pour que Percy puisse vous résumer la journée, trouver un document ou vérifier qui vient à une réunion.",
  "Agents in a project see only the services you turn on for it.":
    "Les agents d'un projet ne voient que les services que vous activez pour lui.",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "Les agents utilisent le compte par défaut sauf si on leur en demande un autre, et peuvent lire tous les comptes activés ici.",
  "Your personal assistant. It starts with access when you connect an account.":
    "Votre assistant personnel. Il a accès dès que vous connectez un compte.",
  "Hidden on this machine. You can still turn its access off here.":
    "Masqué sur cette machine. Vous pouvez toujours désactiver son accès ici.",
  "Proactive briefing": "Briefing proactif",
  "No projects yet. Percy above can already use this account.":
    "Aucun projet pour l'instant. Percy, ci-dessus, peut déjà utiliser ce compte.",
  "No projects yet. Add one to let its agents read this account.":
    "Aucun projet pour l'instant. Ajoutez-en un pour que ses agents lisent ce compte.",
  "Enable {service} for all active projects": "Activer {service} pour tous les projets actifs",
  "Disable {service} for all projects": "Désactiver {service} pour tous les projets",
  "{service} for {title}": "{service} pour {title}",
  "Make {account} the default for {title}": "Définir {account} par défaut pour {title}",
  "this account": "ce compte",
  "Percy is opened from its own entry, not as a project":
    "Percy s'ouvre depuis sa propre entrée, pas comme un projet",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "Les agents lisent. Avec les brouillons Gmail activés, ils enregistrent des brouillons de réponse et n'en envoient un que lorsque vous choisissez Envoyer sur une carte de réponse ; ils ne modifient ni ne suppriment jamais rien. SpecWithCode parle à Google depuis cette machine, garde la connexion dans un fichier privé sur cette machine et ne donne rien à un projet tant que vous ne l'activez pas ci-dessous. Seul Percy a accès d'emblée.",
  "Enable for all active projects": "Activer pour tous les projets actifs",
  "Not now": "Pas maintenant",
  "{span} · {onCount} of {length} active": "{span} · {onCount} sur {length} actifs",
  "No active projects of your own here.": "Aucun de vos projets actifs ici.",
  automated: "automatisé",
  "Use your own OAuth client": "Utiliser votre propre client OAuth",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "Retirer oublie toutes les connexions, votre propre client OAuth si vous en avez enregistré un, et l'accès de chaque projet sur cette machine.",
  "Move running threads…": "Déplacer les fils en cours…",
  "Projects set differently": "Projets configurés différemment",
  "A removed project": "Un projet supprimé",
  "Use default": "Utiliser la valeur par défaut",
  "A removed machine": "Une machine supprimée",
  "More options": "Plus d'options",
  "inactive chat archiving": "archivage des discussions inactives",
  "After 30 days": "Après 30 jours",
  Never: "Jamais",
  "{input} days": "{input} jours",
  "Archive after days": "Archiver après (jours)",
  "Machine sending work": "Machine qui envoie le travail",
  "Choose a machine": "Choisissez une machine",
  "Most access for this work{select}": "Accès maximal pour ce travail{select}",
  "Most access for incoming work": "Accès maximal pour le travail entrant",
  "Setting up…": "Configuration…",
  "Allow {coordinatorLabel}": "Autoriser {coordinatorLabel}",
  Allowed: "Autorisé",
  Expiring: "Expire bientôt",
  "Not allowed": "Non autorisé",
  Revoked: "Révoqué",
  Expired: "Expiré",
  "On {coordinatorLabel}: done": "Sur {coordinatorLabel} : fait",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} peut exécuter du travail ici · {access} · jusqu'au {date}",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} peut exécuter du travail ici · {access}",
  "Open the installed desktop app to set this up.":
    "Ouvrez l'application de bureau installée pour configurer cela.",
  "Connect to {coordinatorLabel} first.": "Connectez-vous d'abord à {coordinatorLabel}.",
  "Manage access is needed on {hereLabel}.": "La gestion des accès est requise sur {hereLabel}.",
  "default browser viewport": "fenêtre d'affichage par défaut du navigateur",
  "Fill panel": "Remplir le panneau",
  Responsive: "Adaptatif",
  "Default viewport width": "Largeur par défaut de la fenêtre d'affichage",
  "Default viewport height": "Hauteur par défaut de la fenêtre d'affichage",
  Rotate: "Pivoter",
  "default browser zoom": "zoom par défaut du navigateur",
  "default browser appearance": "apparence par défaut du navigateur",
  "browser recording frame rate": "fréquence d'images de l'enregistrement du navigateur",
  "{frameRate} fps": "{frameRate} i/s",
  "{rate} fps": "{rate} i/s",
  "Updating…": "Mise à jour…",
  "Check versions": "Vérifier les versions",
  "simulator limit": "limite de simulateurs",
  "auto-show floating preview": "afficher automatiquement l'aperçu flottant",
  "Add profile": "Ajouter un profil",
  "Blank profile": "Profil vierge",
  "You’ve reached the profile limit": "Vous avez atteint la limite de profils",
  "Import from": "Importer depuis",
  "Looking for browsers…": "Recherche des navigateurs…",
  "No supported browsers found": "Aucun navigateur compatible trouvé",
  "Connect to an environment to import cookies":
    "Connectez-vous à un environnement pour importer des cookies",
  "Stop using for agents": "Ne plus utiliser pour les agents",
  "Use for agents": "Utiliser pour les agents",
  "Clear cookies and cache": "Effacer les cookies et le cache",
  "Remove profile and data": "Retirer le profil et les données",
  "Update the server to share logins with agents":
    "Mettez à jour le serveur pour partager les connexions avec les agents",
  "Connect to an environment to clear profile data":
    "Connectez-vous à un environnement pour effacer les données du profil",
  "Remove “{name}”?": "Retirer « {name} » ?",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Ses cookies et connexions sont supprimés. Les onglets de bureau déjà ouverts dans ce profil restent ouverts jusqu'à ce que vous les fermiez ; les onglets du navigateur serveur se ferment maintenant.",
  "Connect to an environment to remove this profile and its data.":
    "Connectez-vous à un environnement pour retirer ce profil et ses données.",
  "Remove profile": "Retirer le profil",
  "Clear “{name}”’s cookies and cache?": "Effacer les cookies et le cache de « {name} » ?",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "Vous êtes déconnecté de ses sites. Les onglets du navigateur serveur ouverts dans ce profil se ferment maintenant.",
  "Clear data": "Effacer les données",
  "Only available in the desktop app.": "Disponible uniquement dans l'application de bureau.",
  "Search keybindings": "Rechercher des raccourcis clavier",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "SpecWithCode ne reconnaît pas encore cette condition. Elle peut tout de même être enregistrée, mais elle risque de ne pas correspondre si l'environnement d'exécution ne la fournit pas.",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} Le raccourci correspondant le plus récent l'emporte lorsque les deux conditions peuvent s'appliquer.",
  Condition: "Condition",
  Not: "Non",
  "Negate group": "Inverser le groupe",
  and: "et",
  or: "ou",
  Group: "Groupe",
  When: "Quand",
  Always: "Toujours",
  "When expression": "Expression de condition",
  "Fix the expression above to continue editing visually.":
    "Corrigez l'expression ci-dessus pour continuer l'édition visuelle.",
  "Press shortcut": "Appuyez sur le raccourci",
  Unassigned: "Non attribué",
  "Reset to default": "Rétablir la valeur par défaut",
  "Cancel new keybinding": "Annuler le nouveau raccourci",
  "Add keybinding": "Ajouter un raccourci",
  "Open keybindings.json": "Ouvrir keybindings.json",
  "This connection can view keybindings but cannot change them.":
    "Cette connexion peut voir les raccourcis clavier mais pas les modifier.",
  "No keybindings match your search.": "Aucun raccourci ne correspond à votre recherche.",
  "Automatically balance load": "Équilibrer la charge automatiquement",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "Les nouveaux fils des projets partagés démarrent sur la machine qui a le plus de CPU et de mémoire libres, pondéré par la préférence de chaque machine.",
  "SpecWithCode will restart and start running a server on this computer again.":
    "SpecWithCode va redémarrer et exécuter de nouveau un serveur sur cet ordinateur.",
  "Restart and turn off": "Redémarrer et désactiver",
  "Restart and turn on": "Redémarrer et activer",
  "other machines": "autres machines",
  "No paired machines": "Aucune machine associée",
  "Couldn't read paired machines": "Impossible de lire les machines associées",
  "Checking paired machines": "Vérification des machines associées",
  "Machine targets": "Machines cibles",
  "Order tried": "Ordre d'essai",
  "try first": "essayer en premier",
  "unknown usage": "utilisation inconnue",
  "different rules": "règles différentes",
  "not paired": "non associée",
  offline: "hors ligne",
  "Ready to work on {environmentLabel}?": "Prêt à travailler sur {environmentLabel} ?",
  "Check readiness": "Vérifier l'état de préparation",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "Les connexions des agents de code ne sont jamais copiées entre machines. Chacune se fait sur {environmentLabel} lui-même.",
  "Sign in on {environmentLabel}": "Se connecter sur {environmentLabel}",
  "GitHub CLI: not installed": "GitHub CLI : non installée",
  "GitHub CLI: not signed in": "GitHub CLI : non connectée",
  "GitHub CLI: sign-in unknown": "GitHub CLI : connexion inconnue",
  "Git uses the GitHub CLI's sign-in": "Git utilise la connexion de la CLI GitHub",
  "Git has its own credential helper for GitHub":
    "Git a son propre assistant d'identifiants pour GitHub",
  "Git has no credential helper for GitHub": "Git n'a pas d'assistant d'identifiants pour GitHub",
  "Git credential helper: unknown": "Assistant d'identifiants Git : inconnu",
  "no origin": "pas d'origin",
  "Every tool the project's actions call is installed":
    "Tous les outils appelés par les actions du projet sont installés",
  "{length} folders": "{length} dossiers",
  Archived: "Archivé",
  "Search projects and threads": "Rechercher des projets et des fils",
  "Nothing matches “{value}”.": "Rien ne correspond à « {value} ».",
  "No projects on {name} yet.": "Pas encore de projets sur {name}.",
  "Temporary workspaces": "Espaces de travail temporaires",
  "Hide temporary workspaces": "Masquer les espaces de travail temporaires",
  "Recent threads": "Fils récents",
  "No threads on {name} yet.": "Pas encore de fils sur {name}.",
  "Agents on {name}": "Agents sur {name}",
  "Opens setup on this machine. It does not start an agent.":
    "Ouvre la configuration sur cette machine. Ne démarre aucun agent.",
  "Add a project": "Ajouter un projet",
  Online: "En ligne",
  "Close terminal": "Fermer le terminal",
  "This connection cannot control terminals on this machine.":
    "Cette connexion ne peut pas contrôler les terminaux de cette machine.",
  Close: "Fermer",
  "Allow again": "Autoriser à nouveau",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "Autorisé avant que le travail puisse être limité : il peut donc utiliser tous les projets et toutes les connexions ici jusqu’à ce que vous le changiez.",
  "Whose machine is it": "À qui appartient cette machine",
  "Projects it may run work in": "Projets où elle peut exécuter du travail",
  "Sign-ins its work may use": "Connexions que son travail peut utiliser",
  "Could not read who can run work here. Refresh to retry.":
    "Impossible de savoir qui peut exécuter du travail ici. Actualisez pour réessayer.",
  "Checking who can run work here…": "Vérification de qui peut exécuter du travail ici…",
  "Checking your machines…": "Vérification de vos machines…",
  "No machines yet.": "Aucune machine pour l’instant.",
  "Advanced connection settings": "Paramètres de connexion avancés",
  "also on {value}": "aussi sur {value}",
  "also on": "aussi sur",
  "Same account on {value}": "Même compte sur {value}",
  "Connecting…": "Connexion…",
  "rules {fingerprint}": "règles {fingerprint}",
  "No projects of your own here.": "Aucun projet à vous ici.",
  "Connect to see its projects.": "Connectez-vous pour voir ses projets.",
  Accounts: "Comptes",
  "Connect to see its accounts.": "Connectez-vous pour voir ses comptes.",
  "No account reported.": "Aucun compte signalé.",
  "allow workers": "autorisez les workers",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "Fonctionne une fois, jusqu’à {expiresAt}. Collez-le uniquement dans SpecWithCode sur {machineLabel}, pas dans une conversation.",
  Updates: "Mises à jour",
  "Service {currentVersion}": "Service {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "Machine injoignable. L’autorisation de mise à jour enregistrée n’a pas changé.",
  "Update status unavailable. Permission has not been changed.":
    "État des mises à jour indisponible. L’autorisation n’a pas été modifiée.",
  "Reading update status…": "Lecture de l’état des mises à jour…",
  "This machine does not have a managed service installation.":
    "Cette machine n’a pas d’installation de service gérée.",
  "Managed updates are unavailable on this installation.":
    "Les mises à jour gérées ne sont pas disponibles sur cette installation.",
  "Managed by this machine's updater.": "Géré par le programme de mise à jour de cette machine.",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "Mises à jour automatiques sur {label} : {value}. Les changements d’autorisation conservent ce réglage.",
  "Last result: {value}{value2}. Last check: {value3}.":
    "Dernier résultat : {value}{value2}. Dernière vérification : {value3}.",
  "Update permission is separate from connection and agent work access.":
    "L’autorisation de mise à jour est distincte de l’accès à la connexion et au travail des agents.",
  "Refresh status": "Actualiser l’état",
  Repair: "Réparer",
  "Revoke update permission": "Révoquer l’autorisation de mise à jour",
  "Grant update permission": "Accorder l’autorisation de mise à jour",
  "Check for updates": "Rechercher des mises à jour",
  " Use the installed app on this machine.": " Utilisez l’app installée sur cette machine.",
  " Being connected does not grant update permission.":
    " Être connecté n’accorde pas l’autorisation de mise à jour.",
  "Checking for updates requires permission for this connection.":
    "Rechercher des mises à jour nécessite une autorisation pour cette connexion.",
  "This connection does not have maintenance access to check for updates.":
    "Cette connexion n’a pas l’accès de maintenance pour rechercher des mises à jour.",
  "Check for updates finds releases; it does not download or install them.":
    "Rechercher des mises à jour trouve les versions ; cela ne les télécharge ni ne les installe.",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "La demande de mise à jour a été refusée ou a échoué. Actualisez l’état et réessayez ; des autorisations modifiées demandent une nouvelle approbation.",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "Parlez au coordinateur d’un projet depuis votre téléphone, comme à un agent personnel. Vos messages deviennent du travail pour le coordinateur sur cette machine, et ses réponses, les résultats de vos routines et les approbations en attente reviennent dans la conversation.",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "Cette machine appelle Telegram ; rien n’y est ouvert sur Internet. Seule la conversation qui envoie le code d’appairage peut joindre le coordinateur, et les approbations se font toujours dans SpecWithCode. Les réponses arrivent tant que cette machine est éveillée.",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "Le service SpecWithCode auquel l’app est connectée (version {serverVersion}) est plus ancien que le canal Telegram. Mettez ce service à jour pour l’utiliser.",
  "Bot token": "Jeton du bot",
  "Telegram bot token": "Jeton du bot Telegram",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "Dans Telegram, écrivez à @BotFather, envoyez /newbot et collez le jeton qu’il vous donne. Il reste sur cette machine.",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "Cela ne ressemble pas à un jeton de bot. Il contient des chiffres, deux-points, puis des lettres.",
  "Project for the Telegram channel": "Projet du canal Telegram",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}Les messages vont au coordinateur de ce projet. {value2}",
  "Off stops listening; the pairing is kept.":
    "Désactiver arrête l’écoute ; l’appairage est conservé.",
  "Telegram channel on": "Canal Telegram activé",
  "Connect bot": "Connecter le bot",
  "Unpair chat": "Dissocier la conversation",
  "Paired with {span}{value}.": "Associé à {span}{value}.",
  "your chat": "votre conversation",
  "Open the bot in Telegram": "Ouvrir le bot dans Telegram",
  "Pair your phone": "Associer votre téléphone",
  "Scan the code with your phone, or open {value} and send:":
    "Scannez le code avec votre téléphone, ou ouvrez {value} et envoyez :",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "Le code fonctionne une fois et expire dans 30 minutes. Cette page se met à jour quand la conversation est associée.",
  "The pairing code expired. Press Save to get a new one.":
    "Le code d’appairage a expiré. Appuyez sur Enregistrer pour en obtenir un nouveau.",
  "No models configured for this lane. Workers keep their baseline model.":
    "Aucun modèle configuré pour cette voie. Les workers gardent leur modèle de base.",
  "everyday work": "travail courant",
  "Seed from favorites": "Reprendre depuis les favoris",
  "hardest work": "travail le plus difficile",
  "learned preferences": "préférences apprises",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "Aucune préférence de modèle apprise pour l’instant. Les règles s’apprennent quand vous donnez votre avis dans la conversation, ou peuvent être enregistrées par le coordinateur.",
  "Feedback: “{note}”": "Avis : « {note} »",
  "Turn on": "Activer",
  "Review and approve": "Examiner et approuver",
  "Turn off": "Désactiver",
  "Draws its own commands and panes only.": "Dessine uniquement ses propres commandes et panneaux.",
  "Stopped with an error: {runtimeError}": "Arrêté avec une erreur : {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Les mods ajoutent des commandes, des panneaux et un état à l’atelier. Chacun s’exécute dans un bac à sable sans réseau, fichiers ni identifiants, et seulement après que vous avez approuvé son contenu exact. Toute modification le met en pause jusqu’à une nouvelle approbation.",
  "{value} {span}. Check a mod with {span2}.": "{value} {span}. Vérifiez un mod avec {span2}.",
  "Folder on this host:": "Dossier sur cet hôte :",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "Le service SpecWithCode auquel l’app est connectée{value} est plus ancien que les Mods, il n’a donc aucun mod à afficher. Mettez ce service à jour pour lister, approuver et exécuter des mods.",
  "No mods on this host yet.": "Aucun mod sur cet hôte pour l’instant.",
  "Approve {name}?": "Approuver {name} ?",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "Lisez d’abord les fichiers dans {value}/{name}. Cela approuve exactement le contenu ayant cette empreinte ; la commande validate du CLI affiche la même.",
  "It asks for no permissions beyond drawing its own UI.":
    "Il ne demande aucune autorisation au-delà de dessiner sa propre interface.",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Un mod ne peut jamais répondre aux approbations, accorder des dossiers, choisir des comptes ni lancer un tour.",
  Approve: "Approuver",
  "Send test": "Envoyer un test",
  "Connect notifications": "Connecter les notifications",
  "Project source": "Source du projet",
  "Search open-source licenses": "Rechercher des licences open source",
  "Search licenses": "Rechercher des licences",
  "Open-source notices are unavailable": "Les mentions open source sont indisponibles",
  "No licenses match that search.": "Aucune licence ne correspond à cette recherche.",
  "Loading open-source notices…": "Chargement des mentions open source…",
  "Replay panel animation preview": "Rejouer l’aperçu de l’animation du panneau",
  "Turning on…": "Activation…",
  "This phone": "Ce téléphone",
  "Remove phone": "Retirer le téléphone",
  "Pair with a private QR code": "Associer avec un QR code privé",
  "Computer address · no pairing code": "Adresse de l’ordinateur · sans code d’appairage",
  "Copy computer address": "Copier l’adresse de l’ordinateur",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "Cette fenêtre ne peut pas créer de codes d’appairage. Rouvrez SpecWithCode avec un accès à cet ordinateur.",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "Prêt à scanner. Le téléphone n’a pas encore confirmé de connexion.",
  "This code expired. Generate a new code when your phone is ready.":
    "Ce code a expiré. Générez un nouveau code quand votre téléphone est prêt.",
  "The computer address changed. Generate a new code for this address.":
    "L’adresse de l’ordinateur a changé. Générez un nouveau code pour cette adresse.",
  "Set up Tailscale HTTPS": "Configurer Tailscale HTTPS",
  "Copy pairing link": "Copier le lien d’appairage",
  "Generate pairing code": "Générer un code d’appairage",
  "Generate new code": "Générer un nouveau code",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "Voici le rapport complet. Il contient des versions, des compteurs de diagnostic et des catégories d’échec. Le contenu des conversations, les journaux bruts, les fichiers, les identifiants de connexion, les chemins et les identifiants sont exclus.",
  "Diagnostics report preview": "Aperçu du rapport de diagnostic",
  "I reviewed this report": "J’ai examiné ce rapport",
  "I reviewed this report and want to save a copy.":
    "J’ai examiné ce rapport et je veux en enregistrer une copie.",
  "Save report": "Enregistrer le rapport",
  "The file is saved on your device. Share it with support only if you choose.":
    "Le fichier est enregistré sur votre appareil. Partagez-le avec le support seulement si vous le souhaitez.",
  "Data and privacy": "Données et confidentialité",
  "You control what you share.": "Vous contrôlez ce que vous partagez.",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "L’historique des conversations, les pièces jointes, les paramètres du serveur et les journaux de diagnostic sont stockés dans l’environnement que vous utilisez. Les journaux des fournisseurs et la sortie du terminal peuvent contenir le contenu des conversations ou des données sensibles.",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "Les brouillons, les préférences et les données d’interface en cache peuvent aussi rester sur l’appareil où vous utilisez l’app, y compris avec un environnement distant. Les brouillons peuvent contenir des prompts, des détails de pièces jointes et du texte de terminal sélectionné.",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "Quand vous lancez un tour d’agent ou utilisez un service connecté, le fournisseur choisi reçoit le contexte nécessaire à cette demande, selon sa propre politique de confidentialité.",
  "Send crash and error reports automatically":
    "Envoyer automatiquement les rapports de plantage et d'erreur",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "Activé par défaut. Envoie la version de l'app, le système, l'architecture, la catégorie d'échec, le fournisseur et le modèle si utile, une erreur et une pile nettoyées sans chemins personnels, et un identifiant d'installation aléatoire. N'envoie jamais de prompts, réponses, fichiers, jetons ni identifiants de compte ou de conversation. STUDIO_CRASH_REPORTS=false sur le serveur le désactive aussi.",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "Désactivé par STUDIO_CRASH_REPORTS ou les règles d'équipe sur ce serveur.",
  "Update this server to change crash report settings.":
    "Mets à jour ce serveur pour modifier les réglages des rapports de plantage.",
  "Product usage collection": "Collecte d’utilisation du produit",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "La collecte est désactivée par défaut. Si l’opérateur du serveur l’active, les événements d’utilisation incluent les choix de fournisseur et de modèle, les résultats des tours, les durées et les totaux de tokens. Ils excluent les prompts, les réponses et le contenu des fichiers.",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "La collecte de diagnostics locale aide à résoudre les problèmes. L’export externe de traces, métriques et journaux est distinct de la collecte d’utilisation et peut être configuré par l’opérateur du serveur.",
  "Connect an environment to inspect its diagnostic export settings.":
    "Connectez un environnement pour inspecter ses paramètres d’export de diagnostics.",
  "Technical details": "Détails techniques",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "Il n’y a pas de destination d’analyse intégrée. Activer la collecte nécessite STUDIO_TELEMETRY_ENABLED=true ainsi qu’un hôte et une clé PostHog sur le serveur. Pour la désactiver, définissez STUDIO_TELEMETRY_ENABLED=false et redémarrez le serveur. L’export OpenTelemetry externe se configure séparément. Ces indicateurs montrent les paramètres au démarrage, pas une livraison confirmée.",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "Créez un rapport depuis l’environnement choisi, examinez chaque champ, puis enregistrez-le si vous voulez le partager. Créer un rapport ne l’envoie pas.",
  "Preparing report…": "Préparation du rapport…",
  "Preview diagnostic report": "Aperçu du rapport de diagnostic",
  "Could not prepare the report. Reconnect the environment and try again.":
    "Impossible de préparer le rapport. Reconnectez l’environnement et réessayez.",
  "Send SIGINT": "Envoyer SIGINT",
  "Send SIGKILL": "Envoyer SIGKILL",
  "No actions configured.": "Aucune action configurée.",
  setup: "configuration",
  "preview · desktop only": "aperçu · bureau uniquement",
  "Import scripts": "Importer des scripts",
  "Import from studio.json": "Importer depuis studio.json",
  "Add actions declared by this checkout without editing them first.":
    "Ajouter les actions déclarées par ce checkout sans les modifier d’abord.",
  "Add action": "Ajouter une action",
  "default model": "modèle par défaut",
  "Open Projects": "Ouvrir Projets",
  "Open project settings": "Ouvrir les paramètres du projet",
  "new worktrees start from origin": "les nouveaux worktrees partent d’origin",
  "Start new worktrees from origin by default":
    "Démarrer les nouveaux worktrees depuis origin par défaut",
  "default permissions": "autorisations par défaut",
  "Default permissions": "Autorisations par défaut",
  "worktree submodules": "sous-modules des worktrees",
  "Worktree submodules": "Sous-modules des worktrees",
  "startup upstream refresh": "actualisation de l’upstream au démarrage",
  "Reset startup upstream refresh to off":
    "Remettre l’actualisation de l’upstream au démarrage sur désactivé",
  "agent credit removal": "retrait du crédit des agents",
  "Keep agent credits": "Conserver le crédit des agents",
  "default merge method": "méthode de fusion par défaut",
  "Reset to last selected": "Revenir au dernier choix",
  "Default pull request merge method": "Méthode de fusion par défaut des pull requests",
  "Last selected": "Dernier choix",
  "default browser access": "accès au navigateur par défaut",
  "default computer access": "accès à l’ordinateur par défaut",
  "browser profile": "profil de navigateur",
  "Isolated, no logins": "Isolé, sans connexions",
  "Choose project icon": "Choisir l’icône du projet",
  "Default ({defaultText})": "Par défaut ({defaultText})",
  "Monogram letters": "Lettres du monogramme",
  "Search icons": "Rechercher des icônes",
  "Search or paste an emoji": "Rechercher ou coller un emoji",
  Icons: "Icônes",
  "No icons found.": "Aucune icône trouvée.",
  Emoji: "Emoji",
  "No emoji found. Paste any emoji to use it.":
    "Aucun emoji trouvé. Collez n’importe quel emoji pour l’utiliser.",
  "Icon color": "Couleur de l’icône",
  "Icon type": "Type d’icône",
  "Image…": "Image…",
  "Reset icon and color": "Réinitialiser l’icône et la couleur",
  "Use app setting": "Utiliser le réglage de l’app",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.":
    "Limitez-vous à {MAX_PROJECT_SECRET_FILES} entrées.",
  "Save secret files": "Enregistrer les fichiers secrets",
  "Add a project from the sidebar to configure it here.":
    "Ajoutez un projet depuis la barre latérale pour le configurer ici.",
  "This project is no longer available.": "Ce projet n’est plus disponible.",
  "Shared settings require permission to change every checkout in this group.":
    "Les paramètres partagés nécessitent l’autorisation de modifier chaque checkout de ce groupe.",
  "This connection cannot change this project.": "Cette connexion ne peut pas modifier ce projet.",
  "Change the project icon": "Changer l’icône du projet",
  "Change icon": "Changer l’icône",
  "Open skills": "Ouvrir les skills",
  "Remove checkout": "Retirer le checkout",
  "Remove all entries": "Retirer toutes les entrées",
  "Remove project": "Retirer le projet",
  Dismiss: "Ignorer",
  Apply: "Appliquer",
  "Install {span} {span2} on other machines.": "Installer {span} {span2} sur d’autres machines.",
  "Reading the fleet…": "Lecture de la flotte…",
  "No other machines are in this machine's fleet.":
    "Aucune autre machine dans la flotte de cette machine.",
  unreachable: "injoignable",
  "project not there": "projet absent",
  "Install for": "Installer pour",
  "{radio} This project": "{radio} Ce projet",
  "{radio} User": "{radio} Utilisateur",
  Results: "Résultats",
  failed: "échec",
  "Needs permission to maintain machines.": "Nécessite l’autorisation de maintenir les machines.",
  "Bump, publish and submit a new version in Skill Studio.":
    "Incrémentez, publiez et soumettez une nouvelle version dans Skill Studio.",
  "Release in Skill Studio": "Publier dans Skill Studio",
  "Push to machines…": "Envoyer aux machines…",
  "Open source": "Ouvrir la source",
  "Open on verified-skill.com": "Ouvrir sur verified-skill.com",
  "Change version…": "Changer de version…",
  "Remove…": "Retirer…",
  "Copy path": "Copier le chemin",
  "Local skill. No registry versions.": "Skill locale. Aucune version de registre.",
  "pinned {value}": "épinglée {value}",
  "Versions could not be read: {error}": "Impossible de lire les versions : {error}",
  "No versions": "Aucune version",
  installed: "installée",
  Install: "Installer",
  Unpin: "Désépingler",
  Pin: "Épingler",
  "Update to {latest}": "Mettre à jour vers {latest}",
  "Choose a project to see which skills each agent loads in its folder.":
    "Choisissez un projet pour voir quelles skills chaque agent détecte dans son dossier.",
  "lock says {lock}": "le verrou indique {lock}",
  pinned: "épinglée",
  "agent only": "agent uniquement",
  "Also listed as {value}.": "Aussi listée comme {value}.",
  Problems: "Problèmes",
  "Discovered by": "Détectée par",
  "No agent reports this skill in this folder.":
    "Aucun agent ne signale cette skill dans ce dossier.",
  "Declared dependencies present": "Dépendances déclarées présentes",
  "Cannot run here": "Impossible d'exécuter ici",
  "Readiness unknown": "Disponibilité inconnue",
  "Identity not reported": "Identité non signalée",
  Folder: "Dossier",
  "Native thread": "Fil natif",
  "No live session selected": "Aucune session active sélectionnée",
  Thread: "Fil",
  "Capability evidence stages": "Étapes de preuve des capacités",
  Discovered: "Détecté",
  "Registered in session": "Enregistré dans la session",
  "Last safe check": "Dernière vérification sûre",
  "Workflow dependencies": "Dépendances du workflow",
  "{label} workflow capabilities": "Capacités de workflow de {label}",
  "{label} dependency checks": "Vérifications des dépendances de {label}",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "La détection ne prouve ni que les instructions sont chargées ni l'accès au service. Les vérifications ne valent que pour la machine, le fournisseur, le dossier et la session affichés.",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "Disponibilité inconnue. Cette machine n'a fourni aucune preuve de dépendances ; actualisez ou mettez à jour son serveur.",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "Les outils d'une autre machine ou d'un autre compte ne satisfont pas ces vérifications. Configurez les dépendances manquantes sur cette machine ; la connexion et l'accès restent sous votre contrôle.",
  "plugin ": "plugin ",
  "as {name}": "comme {name}",
  off: "désactivée",
  "{copies} separate copies on disk{value}": "{copies} copies séparées sur le disque{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "Agents : {value}. Fichiers de verrouillage : {value2}. {value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "Toutes les skills que chaque agent détecte pour vous sur cette machine, dans tous les projets. En désactiver une ne change que les réglages de cet agent : les autres agents la gardent et rien n’est supprimé. Choisissez un projet pour voir aussi ses skills de projet. Cliquez sur une skill pour les détails.",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "Quelles skills chaque agent charge dans {span}, et si chacune correspond encore à la version installée par vskill. Filtrez par agent ou par niveau : les skills de projet vivent dans ce dossier, les skills utilisateur s’appliquent à tous les projets. Cliquez sur une skill pour les détails.",
  "· showing {length}": "· {length} affichées",
  "Search skills": "Rechercher des skills",
  "Search skills, agents, sources": "Rechercher skills, agents, sources",
  "{switch}Only problems{value}": "{switch}Problèmes uniquement{value}",
  "Only problems": "Problèmes uniquement",
  Agent: "Agent",
  Tier: "Niveau",
  "Scanning skill folders and lockfiles…":
    "Analyse des dossiers de skills et des fichiers de verrouillage…",
  "The last rescan failed ({error}); showing the previous result.":
    "La dernière analyse a échoué ({error}) ; affichage du résultat précédent.",
  "Project skills": "Skills du projet",
  Skill: "Skill",
  Scope: "Portée",
  "Nothing needs attention.": "Rien ne demande d’attention.",
  "No skills match these filters.": "Aucune skill ne correspond à ces filtres.",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "Choisissez un projet pour gérer son nom, son icône, ses checkouts et ses actions.",
  "Accent color hue": "Teinte de la couleur d’accent",
  "Custom hex accent color": "Couleur d’accent hexadécimale personnalisée",
  "Change accent color": "Changer la couleur d’accent",
  "Clear color": "Effacer la couleur",
  "Provider sign-in terminal": "Terminal de connexion du fournisseur",
  "Signed in as {redactedSensitiveText}": "Connecté en tant que {redactedSensitiveText}",
  "Signed in as {value}": "Connecté en tant que {value}",
  "Sign-in method": "Méthode de connexion",
  "Provider default": "Valeur par défaut du fournisseur",
  "Open browser": "Ouvrir le navigateur",
  "Copy sign-in link": "Copier le lien de connexion",
  "Open docs": "Ouvrir la documentation",
  "Cancel sign-in": "Annuler la connexion",
  "Retry sign-in": "Réessayer la connexion",
  "Sign out": "Se déconnecter",
  "Sign in to {value} on {environmentLabel}": "Se connecter à {value} sur {environmentLabel}",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "Ouvrez la page de connexion sur cet appareil, saisissez ce code et approuvez l’accès pour le compte que vous voulez utiliser sur {environmentLabel}.",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "Si le fournisseur demande une confirmation, utilisez le terminal de connexion ci-dessous.",
  "Loading sign-in terminal…": "Chargement du terminal de connexion…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "Si la page localhost finale ne se charge pas, collez son URL complète ici.{input}",
  "Sensitive, stored separately": "Sensible, stocké à part",
  "Plain text": "Texte brut",
  "Sensitive values are stored separately and never returned to the app.":
    "Les valeurs sensibles sont stockées à part et jamais renvoyées à l’app.",
  Updating: "Mise à jour",
  "Update now": "Mettre à jour maintenant",
  "{span}or, update manually using{span2}": "{span}ou mettez à jour manuellement avec{span2}",
  "Copy update command": "Copier la commande de mise à jour",
  "Turned on automatically because its CLI is signed in.{button}":
    "Activé automatiquement car son CLI est connecté.{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "Cette instance utilise {code}, qui n’est pas disponible dans cette version. Sa configuration est conservée.",
  "Continue authentication": "Poursuivre l’authentification",
  "Instance label": "Libellé de l’instance",
  "usage limit rule": "règle de limite d’utilisation",
  "only these models": "uniquement ces modèles",
  "excluded models": "modèles exclus",
  "switch threshold": "seuil de bascule",
  "reset wait": "attente de réinitialisation",
  "subscription change approval": "approbation du changement d’abonnement",
  "Continue on a new subscription automatically":
    "Continuer automatiquement sur un nouvel abonnement",
  "banked reset use": "utilisation des réinitialisations en réserve",
  "Keep banked resets for manual use":
    "Garder les réinitialisations en réserve pour un usage manuel",
  "credit spending": "dépense de crédits",
  "Stop spending credits automatically": "Arrêter automatiquement de dépenser des crédits",
  "API credit use": "utilisation des crédits API",
  "Stop using API credits automatically": "Arrêter automatiquement d’utiliser les crédits API",
  "Use machine settings": "Utiliser les réglages de la machine",
  "Reset to built-in": "Revenir aux valeurs intégrées",
  custom: "personnalisé",
  "Add argument": "Ajouter un argument",
  "No connected devices": "Aucun appareil connecté",
  "Loading devices": "Chargement des appareils",
  "Connect an execution environment before configuring providers.":
    "Connectez un environnement d’exécution avant de configurer des fournisseurs.",
  "Reading connected execution environments.": "Lecture des environnements d’exécution connectés.",
  "Refresh provider status": "Actualiser l’état des fournisseurs",
  "Refreshing providers": "Actualisation des fournisseurs",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "Configurez les agents sur {environmentLabel}. Ajoutez Copilot, Grok Build, Gemini ou un autre agent, terminez la configuration, puis choisissez ses modèles dans la conversation.",
  "This provider instance is no longer available on this device.":
    "Cette instance de fournisseur n’est plus disponible sur cet appareil.",
  "No providers configured.": "Aucun fournisseur configuré.",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Cet intervalle se configure ici, puis la politique partagée d’activité en arrière-plan décide si les sondes des fournisseurs peuvent s’exécuter quand le minuteur se déclenche. Les intervalles personnalisés apparaissent comme Avancé dans les paramètres Général.",
  "provider health check interval": "intervalle de vérification de l’état des fournisseurs",
  "Decrease provider health check interval":
    "Réduire l’intervalle de vérification de l’état des fournisseurs",
  "Provider health check interval in seconds":
    "Intervalle de vérification de l’état des fournisseurs en secondes",
  "Increase provider health check interval":
    "Augmenter l’intervalle de vérification de l’état des fournisseurs",
  seconds: "secondes",
  "Antigravity setup": "Configuration d’Antigravity",
  "Enable Antigravity": "Activer Antigravity",
  "Uses the custom binary path below. Installation keeps that path.":
    "Utilise le chemin du binaire personnalisé ci-dessous. L’installation conserve ce chemin.",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "Installation automatique indisponible. Définissez un chemin de binaire ou utilisez un autre environnement.",
  "Antigravity download": "Téléchargement d’Antigravity",
  "Cancel installation": "Annuler l’installation",
  "Update Antigravity": "Mettre à jour Antigravity",
  "Reinstall Antigravity": "Réinstaller Antigravity",
  "Retry installation": "Réessayer l’installation",
  "Install managed runtime": "Installer le runtime géré",
  "Install Antigravity": "Installer Antigravity",
  "Remove downloaded runtime": "Supprimer le runtime téléchargé",
  "Retry setup status": "Réessayer l’état de configuration",
  "Skip for now": "Passer pour l’instant",
  "One step needs the administrator password": "Une étape nécessite le mot de passe administrateur",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "SpecWithCode ne le demande jamais. Dans un terminal sur {environmentLabel}, lisez le script, exécutez cette ligne, puis appuyez sur Réessayer.",
  "Your steps": "Vos étapes",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "Le provisionnement ne se connecte jamais, ne copie pas de connexions, n’autorise pas de workers et n’active pas la facturation.",
  "Log: {logPath}": "Journal : {logPath}",
  "Provision {environmentLabel}": "Provisionner {environmentLabel}",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "Installe les outils dont les workers ont besoin, aux versions fixées par cette version, sur {environmentLabel} lui-même. Il ne redémarre jamais le serveur SpecWithCode là-bas, ne se connecte pas, n’autorise pas de workers et n’active pas la facturation.",
  "Checking {environmentLabel}…": "Vérification de {environmentLabel}…",
  "Check and finish": "Vérifier et terminer",
  "Provisioning…": "Provisionnement…",
  "Run again": "Relancer",
  "Needs permission to maintain that machine":
    "Nécessite l’autorisation de maintenir cette machine",
  Provision: "Provisionner",
  "provider order": "ordre des fournisseurs",
  "Providers for the recommended model": "Fournisseurs du modèle recommandé",
  "Rename machine": "Renommer la machine",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "Exécuter sur, les lignes de fil, la barre latérale et vos autres appareils affichent ce nom.",
  "Short name": "Nom court",
  "Computer name: {hostLabel}, unchanged.": "Nom de l’ordinateur : {hostLabel}, inchangé.",
  "Call it {name}": "L’appeler {name}",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "Un ancien enregistrement de cet ordinateur, qui ne peut pas se connecter, s’appelle encore {name}. Retirez-le pour que seule cette machine porte ce nom.",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "Un autre enregistrement de cet ordinateur s’appelle déjà {name}. S’il s’agit d’une ancienne copie, retirez-le sous Autres machines.",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} s’appelle déjà {name}. Deux machines du même nom sont difficiles à distinguer.",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "{host}, qui ne peut pas se connecter pour l’instant, s’appelle déjà {name}. Si elle n’existe plus, retirez-la sous Autres machines.",
  "Use the computer name": "Utiliser le nom de l’ordinateur",
  "Chip letters": "Lettres de la puce",
  "Narrow chip": "Puce étroite",
  "Customize chip letters, color and icon": "Personnaliser les lettres, la couleur et l’icône",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "2 ou 3 caractères pour une puce trop étroite pour le nom. Vide suit le nom.",
  "Old record": "Ancien enregistrement",
  "Old record: this machine joined again as a new one":
    "Ancien enregistrement : cette machine a rejoint à nouveau comme une nouvelle",
  "Remove old record": "Supprimer l'ancien enregistrement",
  "Could not remove the old record": "Impossible de supprimer l'ancien enregistrement",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "Supprimer de cet appareil l'ancien enregistrement de {name} ({host}) ?\nLa machine a rejoint à nouveau comme une nouvelle et continue de fonctionner ; seuls l'enregistrement mort et ses fils en cache ici disparaissent.",
  "Use 2 or 3 characters.": "Utilisez 2 ou 3 caractères.",
  "{name} wears {color}": "{name} porte {color}",
  "Change the color of {name}, now {color}": "Changer la couleur de {name}, actuellement {color}",
  "Change color": "Changer la couleur",
  "Color of {name}": "Couleur de {name}",
  "{color}, also on {names}": "{color}, aussi sur {names}",
  "Letters under a color name the machines that wear it.":
    "Les lettres sous une couleur indiquent les machines qui la portent.",
  Violet: "Violet",
  Teal: "Bleu canard",
  Amber: "Ambre",
  Rose: "Rose",
  Blue: "Bleu",
  Green: "Vert",
  Orange: "Orange",
  Slate: "Ardoise",
  "Computer name {hostLabel}": "Nom de l’ordinateur {hostLabel}",
  "Use {defaultName}": "Utiliser {defaultName}",
  "Waiting for sample": "En attente d’un échantillon",
  "Updated {span}{value}": "Mis à jour {span}{value}",
  process: "processus",
  processes: "processus",
  Read: "Lecture",
  Write: "Écriture",
  "Available when this page runs inside the desktop app.":
    "Disponible quand cette page s’exécute dans l’app de bureau.",
  "Resource history period": "Période de l’historique des ressources",
  "{span} CPU average": "{span} CPU moyen",
  "{span} I/O reads": "{span} lectures E/S",
  "{span} I/O writes": "{span} écritures E/S",
  "CPU avg {value}%": "CPU moy. {value} %",
  "CPU peak {value}%": "CPU max. {value} %",
  "Read {value}": "Lecture {value}",
  "Write {value}": "Écriture {value}",
  Category: "Catégorie",
  "Read Total": "Lecture totale",
  "Write Total": "Écriture totale",
  "Waiting for the native process monitor.": "En attente du moniteur de processus natif.",
  "Peak CPU": "CPU max.",
  "Peak Mem": "Mém. max.",
  "No retained process samples in this window.":
    "Aucun échantillon de processus conservé sur cette période.",
  Component: "Composant",
  Operation: "Opération",
  "Logical Read": "Lecture logique",
  "Logical Write": "Écriture logique",
  Count: "Nombre",
  "No instrumented application I/O has been recorded yet.":
    "Aucune E/S applicative instrumentée n’a encore été enregistrée.",
  Native: "Natif",
  "Refresh resource telemetry": "Actualiser la télémétrie des ressources",
  "Refresh telemetry snapshot": "Actualiser l’instantané de télémétrie",
  "SpecWithCode system footprint": "Empreinte système de SpecWithCode",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "Compteurs natifs en direct pour le serveur, les fournisseurs, les terminaux, les processus de bureau et le moniteur lui-même.",
  "{span}Sampling every {value}": "{span}Échantillonnage toutes les {value}",
  "Current CPU": "CPU actuel",
  "Resident memory": "Mémoire résidente",
  "Process count": "Nombre de processus",
  "Read throughput": "Débit de lecture",
  "Write throughput": "Débit d’écriture",
  "CPU speed limit": "Limite de vitesse du CPU",
  "Backend + agents": "Backend + agents",
  Desktop: "Bureau",
  "Monitor overhead": "Surcharge du moniteur",
  "Retry monitor": "Relancer le moniteur",
  "{span}Host state": "{span}État de l’hôte",
  "Power source": "Source d’alimentation",
  "Low power mode": "Mode économie d’énergie",
  Thermal: "Température",
  "Desktop host signals not connected": "Signaux de l’hôte de bureau non connectés",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "L’alimentation, l’inactivité, le verrouillage et l’état thermique sont fournis par l’hôte de bureau. La télémétrie des processus reste entièrement active dans cette session du navigateur.",
  "{span}Collection health": "{span}État de la collecte",
  "Native process monitor": "Moniteur de processus natif",
  "Electron main process": "Processus principal Electron",
  "Collection time": "Durée de collecte",
  "Process scan": "Analyse des processus",
  Inaccessible: "Inaccessible",
  Sidecar: "Sidecar",
  Restarts: "Redémarrages",
  "Waiting for collector health.": "En attente de l’état du collecteur.",
  "Identity: {span}": "Identité : {span}",
  "PID + start time": "PID + heure de démarrage",
  "Logical bytes by operation": "Octets logiques par opération",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "Les compteurs natifs identifient quel processus lit ou écrit. Ces compteurs au niveau de l’application identifient les opérations SpecWithCode connues, afin de relier les pics de processus à des chemins précis de persistance et de journalisation.",
  "Delete finished ({length})": "Supprimer les terminées ({length})",
  "Search routines": "Rechercher des routines",
  Provider: "Fournisseur",
  State: "État",
  "Group by {value}": "Grouper par {value}",
  "paused and finished": "en pause et terminées",
  Run: "Exécuter",
  Pause: "Mettre en pause",
  Resume: "Reprendre",
  Deliveries: "Livraisons",
  "Deliveries · {title}": "Livraisons · {title}",
  "Recent requests to this routine's webhook URL.":
    "Requêtes récentes vers l’URL du webhook de cette routine.",
  "Loading delivery…": "Chargement de la livraison…",
  "Signature verified": "Signature vérifiée",
  "No run was started for this request.": "Aucune exécution n’a été lancée pour cette requête.",
  "Empty placeholders: {value}": "Espaces réservés vides : {value}",
  "Body (truncated)": "Corps (tronqué)",
  Body: "Corps",
  "Loading deliveries…": "Chargement des livraisons…",
  "No requests yet.": "Aucune requête pour l’instant.",
  "{length} empty placeholder": "{length} espace réservé vide",
  "New routine": "Nouvelle routine",
  "No environments available": "Aucun environnement disponible",
  "Connect an environment to manage routines.":
    "Connectez un environnement pour gérer les routines.",
  "The URL appears after you save.": "L’URL apparaît après l’enregistrement.",
  "Webhook URL": "URL du webhook",
  "Held for up to 24 hours while this environment is offline. ":
    "Conservées jusqu’à 24 heures tant que cet environnement est hors ligne. ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "Transmises en direct. Les requêtes échouent tant que cet environnement est hors ligne. ",
  "Change in Connections": "Modifier dans Connexions",
  "Edit routine": "Modifier la routine",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "Exécuter un prompt automatiquement : à intervalle régulier, à heure fixe ou quand un webhook est appelé.",
  "Reconnect this environment before saving.": "Reconnectez cet environnement avant d’enregistrer.",
  "Runs on": "S’exécute sur",
  "Unavailable environment": "Environnement indisponible",
  "This routine no longer exists.": "Cette routine n’existe plus.",
  "e.g. Check for Sentry issues": "ex. : Vérifier les tickets Sentry",
  "Select a project": "Choisir un projet",
  "Create a new worktree": "Créer un nouveau worktree",
  "Use the project checkout": "Utiliser le checkout du projet",
  "Use a specific checkout": "Utiliser un checkout précis",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "S’exécute dans son propre fil, ce qui garde l’historique de cette routine séparé du coordinateur.",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "S’exécute dans un fil à elle, nommé d’après la routine : la première exécution le crée dans cet espace de travail et les suivantes le poursuivent.",
  "Continues the worker thread it was set up from.":
    "Poursuit le fil du worker à partir duquel elle a été configurée.",
  "Base branch": "Branche de base",
  "Checkout path": "Chemin du checkout",
  Prompt: "Prompt",
  "What should the agent do each time this runs?": "Que doit faire l’agent à chaque exécution ?",
  "Use a specific model": "Utiliser un modèle précis",
  "Every run uses this model.": "Chaque exécution utilise ce modèle.",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "Le fil de la routine démarre sur ce modèle, puis chaque exécution utilise ce que son prochain tour utiliserait, en passant à un fournisseur disposant de marge quand l’un est épuisé.",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "Cette routine utilise un ancien intervalle de moins d’une minute. L’enregistrer le porte à au moins une minute.",
  Schedule: "Planification",
  "Schedule type": "Type de planification",
  Once: "Une fois",
  "At a time": "À une heure donnée",
  "Every interval": "À intervalle",
  "On webhook": "Sur webhook",
  "When I ask": "Sur demande",
  Monthly: "Mensuel",
  "Skip requests older than": "Ignorer les requêtes de plus de",
  "minutes, optional": "minutes, facultatif",
  "Run every request": "Exécuter chaque requête",
  "Require signature": "Exiger une signature",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "Refuser les requêtes sans signature HMAC-SHA256 valide du corps.",
  Header: "En-tête",
  Prefix: "Préfixe",
  Encoding: "Encodage",
  hex: "hex",
  Secret: "Secret",
  Unchanged: "Inchangé",
  "Shared secret": "Secret partagé",
  "Runs only when you press Run now, or an agent runs it for you.":
    "S’exécute uniquement quand vous appuyez sur Exécuter maintenant, ou quand un agent la lance pour vous.",
  "Run once at": "Exécuter une fois le",
  "then it turns off": "puis elle se désactive",
  Day: "Jour",
  at: "à",
  "Run at": "Exécuter à",
  on: "le",
  "Days to run": "Jours d’exécution",
  "Run every": "Exécuter toutes les",
  minutes: "minutes",
  Enabled: "Activée",
  "Paused routines stay saved but do not run.":
    "Les routines en pause restent enregistrées mais ne s’exécutent pas.",
  "Save routine": "Enregistrer la routine",
  "Create routine": "Créer la routine",
  "Overridden by": "Remplacé par",
  "Terminal font preview": "Aperçu de la police du terminal",
  "What's new": "Nouveautés",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "Activité en arrière-plan",
  "Tune the shared power policy and the background intervals that feed it.":
    "Ajustez la politique d’énergie partagée et les intervalles en arrière-plan qui l’alimentent.",
  "Shared policy": "Politique partagée",
  "Controls whether background work may run after a subscribed interval fires.":
    "Détermine si le travail en arrière-plan peut s’exécuter après le déclenchement d’un intervalle abonné.",
  "Shared background policy": "Politique d’arrière-plan partagée",
  "Refresh remote branch status in the background.":
    "Actualiser l’état des branches distantes en arrière-plan.",
  "Decrease Git fetch interval": "Réduire l’intervalle de Git fetch",
  "Git fetch interval in seconds": "Intervalle de Git fetch en secondes",
  "Increase Git fetch interval": "Augmenter l’intervalle de Git fetch",
  "Provider health interval": "Intervalle de vérification des fournisseurs",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "Actualiser la disponibilité, les versions, l’état d’authentification et les métadonnées des modèles des fournisseurs.",
  "Decrease provider health interval": "Réduire l’intervalle de vérification des fournisseurs",
  "Provider health interval in seconds": "Intervalle de vérification des fournisseurs en secondes",
  "Increase provider health interval": "Augmenter l’intervalle de vérification des fournisseurs",
  "Host power monitor": "Moniteur d’alimentation de l’hôte",
  "Poll host power state while clients are active.":
    "Interroger l’état d’alimentation de l’hôte tant que des clients sont actifs.",
  "Decrease active host power interval": "Réduire l’intervalle d’alimentation en activité",
  "Active host power interval in seconds": "Intervalle d’alimentation en activité en secondes",
  "Increase active host power interval": "Augmenter l’intervalle d’alimentation en activité",
  "Idle host monitor": "Moniteur de l’hôte inactif",
  "Poll host power state when no foreground client is active.":
    "Interroger l’état d’alimentation de l’hôte quand aucun client n’est actif au premier plan.",
  "Decrease idle host power interval": "Réduire l’intervalle d’alimentation au repos",
  "Idle host power interval in seconds": "Intervalle d’alimentation au repos en secondes",
  "Increase idle host power interval": "Augmenter l’intervalle d’alimentation au repos",
  "Reset all": "Tout réinitialiser",
  contrast: "contraste",
  "glass opacity": "opacité du verre",
  "environment identification": "identification de l’environnement",
  "diff colors": "couleurs du diff",
  "Blue & orange": "Bleu et orange",
  "Red & green": "Rouge et vert",
  "Red & green (default)": "Rouge et vert (par défaut)",
  "composer context": "contexte de la zone de saisie",
  "Keep composer context visible in active threads":
    "Garder le contexte de la zone de saisie visible dans les fils actifs",
  "chat width": "largeur du chat",
  "Comfortable (default)": "Confortable (par défaut)",
  Wide: "Large",
  Full: "Pleine largeur",
  "what threads show": "ce qu’affichent les fils",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} ms",
  "Panel animation duration": "Durée de l’animation des panneaux",
  "panel animations": "animations des panneaux",
  "font smoothing": "lissage des polices",
  "word wrapping": "retour à la ligne",
  "Wrap code, diffs, and file previews by default":
    "Renvoyer à la ligne le code, les diffs et les aperçus de fichiers par défaut",
  "Advanced{switch}": "Avancé{switch}",
  "Show advanced typography settings": "Afficher les réglages typographiques avancés",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "Anciennes fonctions",
  "project grouping": "regroupement des projets",
  "project order": "ordre des projets",
  "working section": "section En cours",
  "auto-resolve on verified merge": "résolution auto après fusion vérifiée",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "L’inactivité ne résout jamais le travail. Reporter masque temporairement un fil tant que le travail reste actif ; la fin, les erreurs et les demandes d’approbation peuvent le réveiller plus tôt.",
  "time format": "format de l’heure",
  "Timestamp format": "Format de l’horodatage",
  "response streaming": "diffusion des réponses",
  "diff whitespace changes": "changements d’espaces dans le diff",
  "Hide whitespace changes by default": "Masquer les changements d’espaces par défaut",
  "default diff file state": "état par défaut des fichiers du diff",
  Collapsed: "Replié",
  Expanded: "Déplié",
  "diff layout": "disposition du diff",
  "proactive panels": "panneaux proactifs",
  "skills in slash menu": "skills dans le menu barre oblique",
  "rich text composer": "zone de saisie en texte enrichi",
  "collapse composer on scroll": "replier la zone de saisie au défilement",
  "context window indicator": "indicateur de fenêtre de contexte",
  "send shortcut": "raccourci d’envoi",
  "follow-up behavior": "comportement des relances",
  Queue: "File d’attente",
  Steer: "Orienter",
  "suggested prompts": "prompts suggérés",
  "provider update checks": "vérification des mises à jour des fournisseurs",
  "Check provider versions": "Vérifier les versions des fournisseurs",
  "continue threads after restarts": "reprendre les fils après redémarrage",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "Cette politique partagée encadre le travail en arrière-plan, comme les actualisations Git et les vérifications des fournisseurs, une fois leurs intervalles écoulés.",
  "background activity": "activité en arrière-plan",
  "Background activity profile": "Profil d’activité en arrière-plan",
  "Configure advanced background activity": "Configurer l’activité en arrière-plan avancée",
  "Configure background activity": "Configurer l’activité en arrière-plan",
  "add project base directory": "ajouter un dossier de base des projets",
  "Add project base directory": "Ajouter un dossier de base des projets",
  "unpin confirmation": "confirmation du désépinglage",
  "Confirm thread unpinning": "Confirmer le désépinglage des fils",
  "archive confirmation": "confirmation de l’archivage",
  "Confirm thread archiving": "Confirmer l’archivage des fils",
  "delete confirmation": "confirmation de la suppression",
  "Confirm thread deletion": "Confirmer la suppression des fils",
  "quit shortcut behavior": "comportement du raccourci Quitter",
  "Quit shortcut behavior": "Comportement du raccourci Quitter",
  "text generation model": "modèle de génération de texte",
  "Connect an environment to choose its text generation model.":
    "Connectez un environnement pour choisir son modèle de génération de texte.",
  "No text generation providers available.": "Aucun fournisseur de génération de texte disponible.",
  "View diagnostics": "Voir les diagnostics",
  "View licenses": "Voir les licences",
  "Loading archived threads": "Chargement des fils archivés",
  "Could not load archived threads": "Impossible de charger les fils archivés",
  "No archived threads": "Aucun fil archivé",
  "Archived {value} · Created {value2}": "Archivé {value} · Créé {value2}",
  Unarchive: "Désarchiver",
  "No {noun} match “{value}”.": "Aucun résultat ({noun}) pour « {value} ».",
  "{first}–{last} of {total}": "{first}–{last} sur {total}",
  "Previous page": "Page précédente",
  "Page {value} of {pageCount}": "Page {value} sur {pageCount}",
  "Next page": "Page suivante",
  "Open all environments": "Ouvrir tous les environnements",
  "Nothing to choose yet.": "Rien à choisir pour l’instant.",
  "Applying settings {connective}": "Application des réglages {connective}",
  "Applying settings for": "Application des réglages pour",
  "No environments": "Aucun environnement",
  "All environments": "Tous les environnements",
  "No checkout": "Aucun checkout",
  "Unavailable project": "Projet indisponible",
  "All projects": "Tous les projets",
  "Enable snapshots": "Activer les captures",
  "Include app text in snapshots": "Inclure le texte de l’app dans les captures",
  "Change shortcut": "Changer le raccourci",
  "Shortcut permissions": "Autorisations du raccourci",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Jouer Whoosh",
  "Play Click": "Jouer Click",
  "Flash captured window": "Faire clignoter la fenêtre capturée",
  "Animate snapshots": "Animer les captures",
  "Set up snapshots": "Configurer les captures",
  "Reinstall helper": "Réinstaller l’assistant",
  "Capture needs attention. Go back to check access.":
    "La capture demande votre attention. Revenez en arrière pour vérifier l’accès.",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "Impossible de terminer cette étape. Réessayez ou consultez Avancé pour de l’aide.",
  "Included with SpecWithCode. No download needed.":
    "Inclus avec SpecWithCode. Aucun téléchargement nécessaire.",
  "Disable extension": "Désactiver l’extension",
  "Remove capture helper": "Retirer l’assistant de capture",
  "Update helper": "Mettre à jour l’assistant",
  "Install helper": "Installer l’assistant",
  "Enabling…": "Activation…",
  "Working…": "Traitement…",
  "Update extension": "Mettre à jour l’extension",
  "Install extension": "Installer l’extension",
  "Enable extension": "Activer l’extension",
  "Test capture and continue": "Tester la capture et continuer",
  "Allow capture": "Autoriser la capture",
  "Save and finish": "Enregistrer et terminer",
  "Coming Soon": "Bientôt disponible",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Cet intervalle ne concerne que Git. La politique partagée d’activité en arrière-plan décide toujours si les actualisations Git peuvent s’exécuter quand le minuteur se déclenche. Les intervalles personnalisés apparaissent comme Avancé dans les paramètres Général.",
  "fetch interval": "intervalle de fetch",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "Actualiser les branches distantes en arrière-plan. Mettez 0 pour éviter les invites Git automatiques.",
  "Decrease fetch interval": "Réduire l’intervalle de fetch",
  "Automatic Git fetch interval in seconds": "Intervalle du Git fetch automatique en secondes",
  "Increase fetch interval": "Augmenter l’intervalle de fetch",
  "Could not scan the server environment": "Impossible d’analyser l’environnement du serveur",
  "Nothing detected yet": "Rien de détecté pour l’instant",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "Installez Git sur le serveur, ajoutez les intégrations d’hébergement ou identifiants facultatifs dont votre espace de travail a besoin, puis relancez l’analyse.",
  Scan: "Analyser",
  "Rescan server environment": "Réanalyser l’environnement du serveur",
  "Rescan Git and hosting integrations": "Réanalyser Git et les intégrations d’hébergement",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "Connectez un environnement pour inspecter ses outils de gestion de versions et ses intégrations d’hébergement.",
  "source control writing style": "style de rédaction de la gestion de versions",
  "Custom source control instructions for all selected environments":
    "Instructions de gestion de versions personnalisées pour tous les environnements choisis",
  "Write the instructions each selected environment should use.":
    "Rédigez les instructions que chaque environnement choisi doit utiliser.",
  "Apply instructions to all": "Appliquer les instructions à tous",
  "Write custom instructions for all": "Rédiger des instructions personnalisées pour tous",
  "Keep titles concise. Use short bullet points in descriptions.":
    "Gardez les titres concis. Utilisez des puces courtes dans les descriptions.",
  "Custom source control writing instructions":
    "Instructions de rédaction personnalisées pour la gestion de versions",
  "change request templates": "modèles de demandes de modification",
  "Connect an environment to choose its source control writer model.":
    "Connectez un environnement pour choisir son modèle de rédaction pour la gestion de versions.",
  "Use a separate source control writer model":
    "Utiliser un modèle distinct pour la rédaction de la gestion de versions",
  "worktree storage": "stockage des worktrees",
  "Inside project": "Dans le projet",
  "Custom folder": "Dossier personnalisé",
  "App-managed": "Géré par l’app",
  "Worktree location": "Emplacement des worktrees",
  "Storage differs across selected machines.": "Le stockage diffère entre les machines choisies.",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "Chaque machine choisie utilise son propre stockage de worktrees. Choisissez une machine pour voir son chemin résolu.",
  days: "jours",
  "Update the selected machines to configure project worktree cleanup.":
    "Mettez à jour les machines choisies pour configurer le nettoyage des worktrees de projet.",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "Mettez à jour les environnements choisis pour utiliser le nettoyage du stockage, ou choisissez une machine qui le prend en charge.",
  Inherit: "Hériter",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}, vérifié {value}{value2}. Les copies qui partagent l’espace disque (clones APFS) comptent en entier ici, le disque peut donc en utiliser moins.",
  Workers: "Workers",
  workers: "workers",
  " Allowing them needs Manage access.": " Les autoriser nécessite l’accès Gérer.",
  "Most access a worker gets": "Accès maximal d’un worker",
  "the most access a worker gets": "l’accès maximal d’un worker",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "Le maximum que peut faire un worker lancé sur {label}, même si son coordinateur a plus de droits.",
  "Change access": "Modifier l’accès",
  "Private machines could not be checked. Refresh to retry.":
    "Impossible de vérifier les machines privées. Actualisez pour réessayer.",
  "Saved for the machine picker": "Enregistré pour le sélecteur de machines",
  "Approve again": "Approuver à nouveau",
  "Connect machine": "Connecter la machine",
  "Stop workers": "Arrêter les workers",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "Les coordinateurs de cette machine ne peuvent plus lancer de fils sur {label}. Les workers déjà en cours là-bas continuent.",
  "Remove machine": "Retirer la machine",
  "Hide readiness": "Masquer l’état de préparation",
  "Checking your private machines…": "Vérification de vos machines privées…",
  "No other machines yet. Add another computer or a server you rent below.":
    "Aucune autre machine pour l’instant. Ajoutez ci-dessous un autre ordinateur ou un serveur que vous louez.",
  "Connect automatically": "Se connecter automatiquement",
  "Let agents on this machine start work on another computer.":
    "Permettre aux agents de cette machine de lancer du travail sur un autre ordinateur.",
  "Connect command": "Commande de connexion",
  "this machine's ID": "l’ID de cette machine",
  "Without its window, run this command on that machine instead:":
    "Sans sa fenêtre, exécutez plutôt cette commande sur cette machine :",
  "join line command": "commande de ligne d’adhésion",
  "It works once, within an hour.": "Fonctionne une fois, dans l’heure.",
  "Invitation from the other machine": "Invitation de l’autre machine",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "Ajouter la machine",
  "Adding a Linux server you rent? Start with the {a}.":
    "Vous ajoutez un serveur Linux loué ? Commencez par le {a}.",
  "Linux worker guide": "guide des workers Linux",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "Liez d’abord SpecWithCode Connect ici, puis créez une ligne à coller sur votre machine principale.",
  "Make a join line": "Créer une ligne d’adhésion",
  "Turn Auto off": "Désactiver Auto",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "Un long audio est d’abord transcrit (parole en texte), la transcription est découpée en morceaux qui tiennent dans le contexte du modèle, et le modèle le moins cher les traite un par un. Auto n’envoie jamais d’audio à un modèle qui ne peut pas l’entendre.",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "Un échec sur le modèle le moins cher donne droit à une nouvelle tentative sur le modèle que le travail aurait utilisé sans Auto. Les changements de modèle n’ont lieu qu’entre les tours.",
  "Routing conflicts": "Conflits de routage",
  "task tiers": "niveaux de tâches",
  "Default ({value})": "Par défaut ({value})",
  "Let Auto use paid API models?": "Autoriser Auto à utiliser des modèles API payants ?",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Les workers de ce projet peuvent s’exécuter sur des fournisseurs facturés au token, jusqu’au niveau choisi. Ces tours sont facturés sur le compte API du fournisseur au tarif API. SpecWithCode ne peut ni lire ni plafonner ce solde ; fixez une limite de dépenses chez le fournisseur.",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Les workers peuvent s’exécuter sur des fournisseurs facturés au token, jusqu’au niveau choisi, dans tous les projets qui ne remplacent pas ce réglage. Ces tours sont facturés sur le compte API du fournisseur au tarif API. SpecWithCode ne peut ni lire ni plafonner ce solde ; fixez une limite de dépenses chez le fournisseur.",
  "Allow paid API": "Autoriser l’API payante",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "Le fichier de règles de l’équipe contient une erreur, donc aucun tour d’agent ne peut démarrer sur cette machine. Corriger le fichier relance les agents sans redémarrage.{value}",
  "See {contact}.": "Voir {contact}.",
  "{value}Your own choices come back if the rules are removed.":
    "{value}Vos propres choix reviennent si les règles sont retirées.",
  "Why this is locked: {contact}.": "Pourquoi c’est verrouillé : {contact}.",
  "Choose a color": "Choisir une couleur",
  "Theme name": "Nom du thème",
  "e.g. Aurora": "ex. : Aurora",
  Light: "Clair",
  Dark: "Sombre",
  "Theme appearance": "Apparence du thème",
  Colors: "Couleurs",
  "Two colors, rest derived": "Deux couleurs, le reste est dérivé",
  "Filter colors": "Filtrer les couleurs",
  "Use advanced theme colors": "Utiliser les couleurs de thème avancées",
  "No matches.": "Aucun résultat.",
  Background: "Arrière-plan",
  Accent: "Accent",
  "Edit theme": "Modifier le thème",
  "Create theme": "Créer un thème",
  "Select an element · Esc to cancel": "Sélectionnez un élément · Échap pour annuler",
  "Select a color below": "Choisissez une couleur ci-dessous",
  "Cancel inspecting app colors": "Annuler l’inspection des couleurs de l’app",
  "Inspect app colors": "Inspecter les couleurs de l’app",
  Inspect: "Inspecter",
  "Cancel and clear the selection": "Annuler et effacer la sélection",
  "Pick a color from the app": "Prélever une couleur dans l’app",
  "Expand the theme editor": "Agrandir l’éditeur de thème",
  "Minimize the theme editor": "Réduire l’éditeur de thème",
  "Close the theme editor": "Fermer l’éditeur de thème",
  "Save changes": "Enregistrer les modifications",
  "Theme JSON": "JSON du thème",
  "Add a theme": "Ajouter un thème",
  "or import a file": "ou importer un fichier",
  "Reading…": "Lecture…",
  "Already installed": "Déjà installé",
  "Keep both": "Garder les deux",
  "Update existing": "Mettre à jour l’existant",
  "Theme file": "Fichier de thème",
  "Drop SpecWithCode or VS Code .json files": "Déposez des fichiers .json SpecWithCode ou VS Code",
  "Add theme": "Ajouter le thème",
  "Use for light mode only": "Utiliser seulement en mode clair",
  "Use for dark mode only": "Utiliser seulement en mode sombre",
  "Search community themes": "Rechercher des thèmes de la communauté",
  "Find open-source themes from Open VSX.": "Trouvez des thèmes open source sur Open VSX.",
  "Search Open VSX themes": "Rechercher des thèmes Open VSX",
  "Search themes...": "Rechercher des thèmes...",
  Popular: "Populaires",
  Sort: "Trier",
  "Sort themes": "Trier les thèmes",
  "Searching themes...": "Recherche de thèmes...",
  "No supported open-source themes found": "Aucun thème open source compatible trouvé",
  "{publisher} · {value} downloads": "{publisher} · {value} téléchargements",
  "A community color theme for your editor.":
    "Un thème de couleurs de la communauté pour votre éditeur.",
  "Update “{name}”?": "Mettre à jour « {name} » ?",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "Cela remplace ses variantes installées, y compris les modifications locales. Les variantes qui ne sont plus dans l’extension seront retirées.",
  "Update theme": "Mettre à jour le thème",
  "Light and dark theme variants": "Variantes claire et sombre du thème",
  "Duplicate theme": "Dupliquer le thème",
  "Export theme file": "Exporter le fichier du thème",
  "Remove themes": "Retirer les thèmes",
  "Remove theme": "Retirer le thème",
  "Use the first variants for light and dark":
    "Utiliser les premières variantes pour le clair et le sombre",
  "Use for both light and dark": "Utiliser pour le clair et le sombre",
  "Appearance mode": "Mode d’apparence",
  "Follow the system appearance": "Suivre l’apparence du système",
  System: "Système",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "Choisissez les variantes à retirer. Vous pourrez les restaurer en important de nouveau l’extension.",
  "You can bring it back anytime by importing its JSON file.":
    "Vous pouvez le récupérer à tout moment en important son fichier JSON.",
  "Download updates in the background": "Télécharger les mises à jour en arrière-plan",
  "Install updates automatically": "Installer les mises à jour automatiquement",
  "Install now": "Installer maintenant",
  "Check now": "Vérifier maintenant",
  "Set up chat providers": "Configurer les fournisseurs de chat",
  Running: "En cours d’exécution",
  "Not running": "Arrêté",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    ". L’ajouter lit la clé de gestion sur cette machine ; la clé n’atteint jamais ce navigateur.",
  ". Its management key is not stored beside it, so paste the key to add it.":
    ". Sa clé de gestion n’est pas stockée à côté, collez donc la clé pour l’ajouter.",
  "Add this hub": "Ajouter ce hub",
  "Add with key": "Ajouter avec une clé",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · Rapport d’utilisation{value}{value2}{value3}",
  "Remove {label}?": "Retirer {label} ?",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "La clé de gestion du hub est supprimée de ce serveur. Ses comptes quittent la vue Limites ; le hub lui-même n’est pas touché. Ajoutez-le de nouveau avec l’URL et la clé pour les récupérer.",
  "Remove hub": "Retirer le hub",
  "Background policy details": "Détails de la politique d’arrière-plan",
  override: "remplacement",
  "Reset to inherited value": "Revenir à la valeur héritée",
  "Restore device defaults": "Restaurer les valeurs par défaut de l’appareil",
  "Reconnect {label} to change its settings.": "Reconnectez {label} pour modifier ses réglages.",
  "{length} empty placeholders": "{length} espaces réservés vides",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · {tabs} onglets · dernière action {value2}",
  "in use by {count} thread": "utilisé par {count} fil",
  "in use by {count} threads": "utilisé par {count} fils",
  "{count} agent tab": "{count} onglet d’agent",
  "{count} agent tabs": "{count} onglets d’agent",
  idle: "inactif",
  "{value} is built in": "{value} est déjà intégré",
  "{value} are built in": "{value} sont déjà intégrés",
  "Choose it under Built-in providers above.":
    "Choisissez-le ci-dessus dans Fournisseurs intégrés.",
  "Choose them under Built-in providers above.":
    "Choisissez-les ci-dessus dans Fournisseurs intégrés.",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Connectez-vous ci-dessus, ou avec {code} sur {environmentLabel}, puis relancez l’analyse pour choisir des comptes ici. Un jeton enregistré ci-dessus fonctionne aussi.",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Connectez-vous avec {code} sur {environmentLabel}, puis relancez l’analyse pour choisir des comptes ici. Un jeton enregistré ci-dessus fonctionne aussi.",
  "gh reports this login as invalid.": "gh signale que cette connexion n’est pas valide.",
  "Already signed in as {login} on {environmentLabel}.":
    "Déjà connecté en tant que {login} sur {environmentLabel}.",
  "Already signed in on {environmentLabel}.": "Déjà connecté sur {environmentLabel}.",
  "Signed in as {login} on {environmentLabel}.":
    "Connecté en tant que {login} sur {environmentLabel}.",
  "Signed in on {environmentLabel}.": "Connecté sur {environmentLabel}.",
  nothing: "rien",
  "Connected. Let the active project read {value2}?":
    "Connecté. Autoriser le projet actif à lire {value2} ?",
  "Connected. Let all {length} active projects read {value2}?":
    "Connecté. Autoriser les {length} projets actifs à lire {value2} ?",
  "Reset it": "Le réinitialiser",
  " · {version} available": " · {version} disponible",
  never: "jamais",
  " through @{bot}": " via @{bot}",
  ", and their contents differ.": ", et leur contenu diffère.",
  ", all identical.": ", toutes identiques.",
  " · Disabled": " · Désactivé",
  " · Not running": " · Arrêté",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "Ou, dans un terminal sur {environmentLabel}, exécutez gh auth login.",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "Dans un terminal sur {environmentLabel}, exécutez gh auth login.",
  "Ready to work on {environmentLabel}": "Prêt à travailler sur {environmentLabel}",
  "Turn on plugin {name}": "Activer le plugin {name}",
  "Turn off plugin {name}": "Désactiver le plugin {name}",
  'No hosts match "{value}".': "Aucun hôte ne correspond à « {value} ».",
  "Branch changed — was": "Branche modifiée — c’était",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "Ce fil a tourné pour la dernière fois sur {threadBranch}. L’envoi continuera sur {currentBranch}.",
  "Restore branch": "Restaurer la branche",
  "Pull requests unavailable": "Pull requests indisponibles",
  "Drop files to attach": "Déposez des fichiers pour les joindre",
  "Switch to {code}?": "Passer à {code} ?",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "Vous avez des modifications non commitées. Elles suivront sur l’autre branche, ou bloqueront le changement en cas de conflit.",
  "Switch branch": "Changer de branche",
  "Edit from here?": "Modifier à partir d’ici ?",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "Revenir avant ce message dans le chat. Votre prompt et vos pièces jointes reviennent dans la zone de saisie.",
  "Revert files too": "Rétablir aussi les fichiers",
  "Revert and keep changes": "Rétablir et garder les modifications",
  "Asked for": "Demandé",
  Deny: "Refuser",
  "Allow for this session": "Autoriser pour cette session",
  "Always allow on this machine": "Toujours autoriser sur cette machine",
  "on {hostLabel}": "sur {hostLabel}",
  "Confirm and continue": "Confirmer et continuer",
  "Link and consolidate on {destName}": "Lier et consolider sur {destName}",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{targetFolder} sur {destName} contient déjà ce dépôt. Vérifiez ce qui arrive de {sourceName} ; rien n’y est écrasé sans votre choix.",
  "{destName} needs {value} free for this copy and has {value2}.":
    "{destName} a besoin de {value} d’espace libre pour cette copie et dispose de {value2}.",
  "Secret files to send: {value}": "Fichiers secrets à envoyer : {value}",
  "The copy stopped.": "La copie s’est arrêtée.",
  "Secret files sent": "Fichiers secrets envoyés",
  " was already the same.": " était déjà identique.",
  " is in place, readable only by you.": " est en place, lisible par vous seul.",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{targetFolder} sur {destName} est revenu à son état d’avant la copie.",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{targetFolder} sur {destName} est revenu à son état d’avant la copie, et n’est pas lié à {sourceName}.",
  "Cancel copy": "Annuler la copie",
  "Apply and link": "Appliquer et lier",
  "Undo and keep edited files aside": "Annuler et mettre de côté les fichiers modifiés",
  "Undo the copy": "Annuler la copie",
  "Undo…": "Annuler…",
  "Link…": "Lier…",
  "Link and consolidate": "Lier et consolider",
  "Clone to {destName}": "Cloner sur {destName}",
  "Prepare {title} on {destName}": "Préparer {title} sur {destName}",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "{destName} reçoit son propre checkout. La préparation ne lance aucun travail et ne déplace pas ce fil. Le coordinateur reste sur {sourceName}.",
  to: "vers",
  "Cloning on {destName}…": "Clonage sur {destName}…",
  "Checking that {destName} can read the repository…":
    "Vérification que {destName} peut lire le dépôt…",
  "Clone with": "Cloner avec",
  "{radio}Clone over SSH": "{radio}Cloner via SSH",
  "Clone from": "Cloner depuis",
  "Folder on {destName}": "Dossier sur {destName}",
  "Use {suggestion}": "Utiliser {suggestion}",
  "{checkbox}Copy ignored files": "{checkbox}Copier les fichiers ignorés",
  "Looking for secret files on {sourceName}…": "Recherche de fichiers secrets sur {sourceName}…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} Le clonage fonctionne toujours ; seuls les fichiers supplémentaires ne peuvent pas être copiés.",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "Vous avez des crédits API ? Ajoutez une clé API et ce tour pourra continuer avec eux, facturé au token sur ce compte.",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "Continuer avec les crédits API : le même modèle, facturé au token sur ce compte API au tarif API, et non sur votre abonnement. Rien n’est acheté, et le fil y reste jusqu’à ce que vous rétablissiez son modèle.",
  "Continuing…": "Poursuite…",
  "Continue on API credits": "Continuer avec les crédits API",
  "Add an API key": "Ajouter une clé API",
  "Add another API key": "Ajouter une autre clé API",
  "Search artifacts": "Rechercher des artefacts",
  "No artifacts match “{query}”.": "Aucun artefact ne correspond à « {query} ».",
  "View source": "Voir la source",
  "Edit citation comment": "Modifier le commentaire de citation",
  "Add comment to citation": "Ajouter un commentaire à la citation",
  "Comment on selected text": "Commenter le texte sélectionné",
  "Add an optional comment...": "Ajoutez un commentaire facultatif...",
  "Comments can contain up to {value} characters.":
    "Les commentaires peuvent contenir jusqu’à {value} caractères.",
  "Shorten comment": "Raccourcir le commentaire",
  "Selection is too long to cite": "La sélection est trop longue pour être citée",
  "Cite selection in composer": "Citer la sélection dans la zone de saisie",
  "Shorten selection": "Raccourcir la sélection",
  Cite: "Citer",
  "Background work": "Travail en arrière-plan",
  "{length} changed file": "{length} fichier modifié",
  "{length} changed files": "{length} fichiers modifiés",
  "{failedCount} failed": "{failedCount} en échec",
  "+{length} not from edit tools": "+{length} hors outils d’édition",
  "Collapse all folders": "Replier tous les dossiers",
  "Expand all folders": "Déplier tous les dossiers",
  "Open diff": "Ouvrir le diff",
  "Open the full diff": "Ouvrir le diff complet",
  Plan: "Plan",
  Build: "Construire",
  "Open provider settings": "Ouvrir les réglages du fournisseur",
  "No provider available": "Aucun fournisseur disponible",
  "Write custom answer": "Écrire une réponse personnalisée",
  "Dismiss this error": "Ignorer cette erreur",
  "Expand composer": "Agrandir la zone de saisie",
  "Choose an option above": "Choisissez une option ci-dessus",
  "Type your own answer, or leave this blank to use the selected option":
    "Saisissez votre propre réponse, ou laissez vide pour utiliser l’option choisie",
  "Message the project coordinator…": "Écrire au coordinateur du projet…",
  "Enable a provider in Settings": "Activez un fournisseur dans les paramètres",
  "Ask anything...": "Demandez n’importe quoi...",
  "Send with credits": "Envoyer avec des crédits",
  "Send to this thread on {machine}": "Envoyer à ce fil sur {machine}",
  "Start a thread on {machine}": "Démarrer un fil sur {machine}",
  "Start one thread per model on {machine}": "Démarrer un fil par modèle sur {machine}",
  "Finding pull request...": "Recherche de la pull request...",
  "Searching workspace files...": "Recherche des fichiers de l’espace de travail...",
  "Draft attachment may not persist":
    "La pièce jointe du brouillon risque de ne pas être conservée",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "La pièce jointe du brouillon n’a pas pu être enregistrée localement et peut être perdue en changeant de page.",
  "Attach again": "Joindre à nouveau",
  "Remove to send": "Retirer pour envoyer",
  "Resolve this approval request to continue": "Traitez cette demande d’approbation pour continuer",
  "Reply in chat, or pick an option above":
    "Répondez dans le chat, ou choisissez une option ci-dessus",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "Ajoutez un retour pour affiner le plan, ou laissez vide pour le mettre en œuvre",
  "Choose a project above to start a thread": "Choisissez un projet ci-dessus pour démarrer un fil",
  "Enable a provider in Settings to send a message":
    "Activez un fournisseur dans les paramètres pour envoyer un message",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "Demandez n’importe quoi, @ciblez fichiers/dossiers, $utilisez des skills, ou / pour les commandes",
  "Attach files": "Joindre des fichiers",
  "{openAI}Using ChatGPT plan": "{openAI}Forfait ChatGPT utilisé",
  "New thread in {activeProjectName}": "Nouveau fil dans {activeProjectName}",
  "Thread title": "Titre du fil",
  "Chrome is not connected on {machine}": "Chrome n’est pas connecté sur {machine}",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "Copiez le code d’appairage depuis Paramètres › Chrome et collez-le dans la fenêtre SpecWithCode Browser du profil Chrome que les agents doivent utiliser, puis demandez à l’agent de réessayer.",
  "Connect Chrome on {machine}": "Connecter Chrome sur {machine}",
  "More composer controls": "Autres commandes de la zone de saisie",
  Mode: "Mode",
  Chat: "Chat",
  Access: "Accès",
  "Show fewer notices": "Afficher moins de notifications",
  Notices: "Notifications",
  "Show notice details": "Afficher le détail de la notification",
  "Notice details": "Détail de la notification",
  "Dismiss notice": "Ignorer la notification",
  "Searching workspace skills...": "Recherche des skills de l’espace de travail...",
  "No skills found. Try / to browse provider commands.":
    "Aucun skill trouvé. Tapez / pour parcourir les commandes du fournisseur.",
  "No matching files or folders.": "Aucun fichier ni dossier correspondant.",
  "No matching command.": "Aucune commande correspondante.",
  " Skill": " Skill",
  "Approves this and future requests in this chat":
    "Approuve cette demande et les suivantes dans ce chat",
  "Switch chat to Full access": "Passer le chat en accès complet",
  "Preview unavailable": "Aperçu indisponible",
  "1 of {pendingCount}": "1 sur {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "Le processus du fournisseur a disparu — interrompez ou relancez l’exécution pour répondre.",
  "File path": "Chemin du fichier",
  "Supplied patch": "Patch fourni",
  "Previous file path": "Ancien chemin du fichier",
  "Show the question and its options": "Afficher la question et ses options",
  "Question:": "Question :",
  "Can't steer now": "Impossible d'orienter maintenant",
  "Show the full description": "Afficher la description complète",
  "Hide the full description": "Masquer la description complète",
  "Hide the question and its options": "Masquer la question et ses options",
  "+{waitingCount} more": "+{waitingCount} de plus",
  "Dismiss question without answering": "Fermer la question sans répondre",
  "Select one or more options.": "Choisissez une ou plusieurs options.",
  Recommended: "Recommandé",
  "Or just {button}.": "Ou simplement {button}.",
  "reply in chat": "répondez dans le chat",
  "or reply in chat": "ou répondez dans le chat",
  "Plan ready": "Plan prêt",
  "Stop generation": "Arrêter la génération",
  Interrupt: "Interrompre",
  "Previous question": "Question précédente",
  Previous: "Précédent",
  Refine: "Affiner",
  Implement: "Mettre en œuvre",
  "Implementation actions": "Actions de mise en œuvre",
  "Implement in a new thread": "Mettre en œuvre dans un nouveau fil",
  "Waiting for {waitingFor}": "En attente de {waitingFor}",
  "No skills match.": "Aucun skill ne correspond.",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "Intégrés à l’agent, comme les skills Codex dans ~/.codex/skills/.system.",
  "Open Skills settings": "Ouvrir les réglages des skills",
  Stash: "Mettre de côté",
  "Close stash": "Fermer les éléments de côté",
  "Stashed prompts": "Prompts mis de côté",
  "Nothing stashed yet.{value}": "Rien de mis de côté pour l’instant.{value}",
  "saving {pendingImageCount} image…": "enregistrement de {pendingImageCount} image…",
  "saving {pendingImageCount} images…": "enregistrement de {pendingImageCount} images…",
  "{value} image dropped": "{value} image abandonnée",
  "{value} images dropped": "{value} images abandonnées",
  "Delete stashed prompt": "Supprimer le prompt mis de côté",
  Tasks: "Tâches",
  now: "maintenant",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "Compactez la conversation ou lancez un nouveau fil avec un prompt plus court pour continuer.",
  "Start a new thread with a shorter prompt to continue.":
    "Lancez un nouveau fil avec un prompt plus court pour continuer.",
  "Compact context": "Compacter le contexte",
  "New thread": "Nouveau fil",
  "Context Window": "Fenêtre de contexte",
  "Context window usage": "Utilisation de la fenêtre de contexte",
  "Total processed": "Total traité",
  Cost: "Coût",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}Votre quota inclus est distinct. Continuer utilise des crédits payants existants pour cette demande ; cela n’achète pas de crédits et n’active pas la recharge automatique.",
  "{balance} credits reported available. ": "{balance} crédits signalés disponibles. ",
  "Credit balance unavailable. ": "Solde de crédits indisponible. ",
  "Continue using credits": "Continuer avec les crédits",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "Actualisez Fournisseurs pour vérifier ce compte, ce modèle et le solde de crédits avant de continuer.",
  Decision: "Décision",
  "Decision{value}": "Décision{value}",
  " · {count} answered": " · {count} répondues",
  "Answered by an agent": "Répondue par un agent",
  "Answered in chat": "Répondue dans le chat",
  "Sent to the agent": "Envoyée à l’agent",
  replied: "a répondu",
  chose: "a choisi",
  "Choose a project": "Choisir un projet",
  "or start without a project": "ou commencer sans projet",
  "What should we work on?": "Sur quoi travaille-t-on ?",
  "What should we build in {projectSelector}?": "Que construit-on dans {projectSelector} ?",
  "{projectSelector} to start": "{projectSelector} pour commencer",
  "Add a project to start": "Ajoutez un projet pour commencer",
  "Selected machine": "Machine choisie",
  Fix: "Corriger",
  "Run this draft on": "Exécuter ce brouillon sur",
  "Auto balance matching projects": "Répartir automatiquement les projets correspondants",
  "Add to another machine…": "Ajouter à une autre machine…",
  Link: "Lier",
  "Leave this machine…": "Quitter cette machine…",
  "Another project or no project": "Un autre projet ou aucun projet",
  "Rename a machine": "Renommer une machine",
  "Add {title} to": "Ajouter {title} à",
  "Choose a project on": "Choisir un projet sur",
  "Project on {name}": "Projet sur {name}",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "Aucun checkout actif de {title} n’est enregistré sur {name}. Choisissez un autre projet ou Aucun projet. Votre brouillon reste ici jusqu’à votre choix.",
  "No project is available on this machine.": "Aucun projet n’est disponible sur cette machine.",
  "Run on": "Exécuter sur",
  "Can't reach": "Injoignable",
  "Not saved": "Non enregistré",
  Auto: "Auto",
  "Preparing machine…": "Préparation de la machine…",
  "Connect machines…": "Connecter des machines…",
  "Copy full path": "Copier le chemin complet",
  "{value} of {imageCount}": "{value} sur {imageCount}",
  "Previous media": "Média précédent",
  "Next media": "Média suivant",
  "Copy image": "Copier l’image",
  "Open in file viewer": "Ouvrir dans la visionneuse de fichiers",
  "This image could not be loaded.": "Impossible de charger cette image.",
  "Image unavailable. The file may have been moved or deleted.":
    "Image indisponible. Le fichier a peut-être été déplacé ou supprimé.",
  "Expanded {mediaLabel} preview": "Aperçu agrandi : {mediaLabel}",
  "Switch model": "Changer de modèle",
  Now: "Maintenant",
  "Meant for": "Prévu pour",
  Return: "Retour",
  "By hand": "À la main",
  Order: "Ordre",
  "Fallback order": "Ordre de repli",
  "Harness: {name} {span}": "Harness : {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "Le harness exécute les outils et conserve la session native. Le modèle ci-dessous fournit les réponses ; son éditeur peut différer de celui du harness.",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "La facturation provient du compte ou du point d’accès du modèle configuré. Un nom de modèle ou une entrée de catalogue ne prouvent ni un accès par abonnement ni un tour gratuit.",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "Les modèles et leurs capacités viennent de ce runtime. Les modèles locaux, par abonnement et API peuvent prendre en charge différemment les outils, les images et la facturation.",
  "Made a visual": "A créé un visuel",
  "Loading visual…": "Chargement du visuel…",
  Report: "Rapport",
  "Earlier version. The newest is further down.":
    "Version précédente. La plus récente est plus bas.",
  "Motion presentation": "Présentation animée",
  Play: "Lire",
  "Plays full size with sound. Press Escape to close.":
    "Se lit en plein format avec le son. Appuyez sur Échap pour fermer.",
  "Open report": "Ouvrir le rapport",
  "Open in reader": "Ouvrir dans le lecteur",
  "Loading report…": "Chargement du rapport…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "Un aperçu. Ouvrez le rapport pour cliquer sur ses liens, onglets et fichiers de preuve.",
  "Stop command": "Arrêter la commande",
  "Run command": "Exécuter la commande",
  "Stop the command": "Arrêter la commande",
  "Confirm command": "Confirmer la commande",
  "Command output": "Sortie de la commande",
  Stop: "Arrêter",
  Clear: "Effacer",
  "Jump to latest, new messages below": "Aller au plus récent, nouveaux messages en dessous",
  "Jump to latest": "Aller au plus récent",
  "Jump to latest{value}": "Aller au plus récent{value}",
  New: "Nouveau",
  "No other machine can take this thread now.":
    "Aucune autre machine ne peut reprendre ce fil pour l’instant.",
  "Link increment": "Lier un incrément",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "Choisissez l’incrément SpecWeave que suit la carte de plan de ce fil. SpecWithCode lit sa spec et son registre et n’y écrit jamais.",
  "Search increments by number or title": "Rechercher des incréments par numéro ou titre",
  Increments: "Incréments",
  "Showing {length} of {total}.{value}": "{length} affichés sur {total}.{value}",
  "Search to narrow the list.": "Recherchez pour affiner la liste.",
  "No increment matches.": "Aucun incrément ne correspond.",
  "No increments in this thread's checkout (.specweave/increments).":
    "Aucun incrément dans le checkout de ce fil (.specweave/increments).",
  "Could not list the increments.": "Impossible de lister les incréments.",
  "Open with the default app": "Ouvrir avec l’app par défaut",
  "{name} could not be read here: {error}": "Impossible de lire {name} ici : {error}",
  "Loading {name}…": "Chargement de {name}…",
  "1 file": "1 fichier",
  "Unable to render diagram: {message}": "Impossible d’afficher le diagramme : {message}",
  "Expand diagram": "Agrandir le diagramme",
  "Copy message": "Copier le message",
  "Send a message to start the conversation.": "Envoyez un message pour commencer la conversation.",
  "Load earlier turns": "Charger les tours précédents",
  "Loading earlier turns…": "Chargement des tours précédents…",
  "User message": "Message de l’utilisateur",
  "Download {name}": "Télécharger {name}",
  "Message from coordinator": "Message du coordinateur",
  "Message from another thread": "Message d’un autre fil",
  "Message from another agent": "Message d’un autre agent",
  Coordinator: "Coordinateur",
  You: "Vous",
  "Queued behind the active turn": "En file derrière le tour actif",
  "Originally queued, then promoted to steer the active turn":
    "D’abord en file, puis promu pour orienter le tour actif",
  "Steered the active turn": "A orienté le tour actif",
  "Edit from here": "Modifier à partir d’ici",
  "Load earlier steps": "Charger les étapes précédentes",
  "Loading earlier steps…": "Chargement des étapes précédentes…",
  "Collapse · {label}": "Replier · {label}",
  "Partial output retained": "Sortie partielle conservée",
  "Fork from this response": "Bifurquer depuis cette réponse",
  Inherited: "Hérité",
  Synthetic: "Synthétique",
  "From {sourceThreadId}": "Depuis {sourceThreadId}",
  Activity: "Activité",
  "Tool calls": "Appels d’outils",
  "Working for {workingTimer}": "Au travail depuis {workingTimer}",
  " offline, status may be stale": " hors ligne, l’état peut être obsolète",
  "Waiting on": "En attente de",
  "No activity {value}": "Aucune activité {value}",
  "Quiet run actions": "Actions d’exécution silencieuse",
  "Compacting…": "Compactage…",
  "No new events": "Aucun nouvel événement",
  Thinking: "Réflexion",
  "Tool call failed": "L’appel d’outil a échoué",
  "Thinking {liveDuration}": "Réflexion {liveDuration}",
  note: "note",
  notes: "notes",
  "Annotated preview crop": "Recadrage annoté de l’aperçu",
  "Screenshot unavailable": "Capture d’écran indisponible",
  "Preview annotation": "Annotation de l’aperçu",
  "{value} more selected elements": "{value} éléments sélectionnés de plus",
  "This context is no longer available.": "Ce contexte n’est plus disponible.",
  "· earlier turn": "· tour précédent",
  "+{moreCount} more": "+{moreCount} de plus",
  "Open chat": "Ouvrir le chat",
  "Open subagent thread": "Ouvrir le fil du sous-agent",
  "Open subagent": "Ouvrir le sous-agent",
  "Copy paths": "Copier les chemins",
  "Copy script": "Copier le script",
  "Checking where the file is…": "Vérification de l’emplacement du fichier…",
  "Files with similar names in {folder}:": "Fichiers aux noms proches dans {folder} :",
  "New model": "Nouveau modèle",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "Prêt sur {value}. Les comptes et connexions sont propres à chaque machine.",
  "Retry install": "Réessayer l’installation",
  "Provider setup": "Configuration du fournisseur",
  "Only the owner of {machine} can install providers there.":
    "Seul le propriétaire de {machine} peut y installer des fournisseurs.",
  "Ready now instead. Picking one switches this chat to that provider.":
    "Prêts dès maintenant. En choisir un bascule ce chat vers ce fournisseur.",
  "No other provider is ready here.": "Aucun autre fournisseur n’est prêt ici.",
  "Search models or providers": "Rechercher des modèles ou des fournisseurs",
  "Legacy models": "Anciens modèles",
  "{count} models": "{count} modèles",
  Effort: "Effort",
  Fast: "Rapide",
  "Open provider setup": "Ouvrir la configuration du fournisseur",
  "No models found": "Aucun modèle trouvé",
  "Turned on {value}": "{value} activé",
  "On your other machines": "Sur vos autres machines",
  "· ready on {value}": "· prêt sur {value}",
  "Turn on here": "Activer ici",
  "Add or manage providers": "Ajouter ou gérer des fournisseurs",
  "1 provider": "1 fournisseur",
  "Hide older": "Masquer les anciens",
  "Connection: {connection}": "Connexion : {connection}",
  "Reset, not read since": "Réinitialisé, non relu depuis",
  "Shared by every model": "Partagé par tous les modèles",
  "Limits for one model family": "Limites pour une famille de modèles",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} Votre choix, {pickLabel}, s’applique à partir de votre prochain message.",
  "This turn stays on {runningLabel}.": "Ce tour reste sur {runningLabel}.",
  "Picks apply from your next message.":
    "Les choix s’appliquent à partir de votre prochain message.",
  "New messages": "Nouveaux messages",
  "No SSH route to {environmentLabel}": "Aucune route SSH vers {environmentLabel}",
  "No installed editors found": "Aucun éditeur installé trouvé",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "S’ouvre via SSH. Nécessite votre clé sur {environmentLabel}",
  "Open in {label}": "Ouvrir dans {label}",
  "Open in…": "Ouvrir dans…",
  "Open in editor": "Ouvrir dans l’éditeur",
  "Open file in preferred editor": "Ouvrir le fichier dans l’éditeur préféré",
  "Choose editor": "Choisir l’éditeur",
  "Toggle thread details panel": "Afficher ou masquer le panneau de détails du fil",
  "Toggle thread details{value}": "Afficher ou masquer les détails du fil{value}",
  "Toggle terminal drawer": "Afficher ou masquer le tiroir du terminal",
  "Terminal drawer is unavailable": "Le tiroir du terminal est indisponible",
  "Toggle right panel": "Afficher ou masquer le panneau de droite",
  "Plan actions": "Actions du plan",
  "Copied!": "Copié !",
  "Copy to clipboard": "Copier dans le presse-papiers",
  "Download as markdown": "Télécharger en markdown",
  "Save to workspace": "Enregistrer dans l’espace de travail",
  "Collapse plan": "Replier le plan",
  "Expand plan": "Déplier le plan",
  "Save plan to workspace": "Enregistrer le plan dans l’espace de travail",
  "Enter a path relative to {code}.": "Saisissez un chemin relatif à {code}.",
  "the workspace": "l’espace de travail",
  "Workspace path": "Chemin dans l’espace de travail",
  "Runs on its own": "S’exécute seul",
  "Open parent thread": "Ouvrir le fil parent",
  "Queued by you": "Mis en file par vous",
  "Queued by": "Mis en file par",
  "Dismiss queue error": "Ignorer l’erreur de file d’attente",
  Discard: "Abandonner",
  "Collapse queued messages": "Replier les messages en attente",
  "Expand queued messages": "Déplier les messages en attente",
  "Reorder queued message (drag, or press the arrow keys)":
    "Réordonner le message en attente (glisser, ou utiliser les flèches)",
  "Editing queued message:": "Modification du message en attente :",
  "Saving queued message": "Enregistrement du message en attente",
  "Delivered by the server": "Livré par le serveur",
  "on {pickedModel}": "avec {pickedModel}",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "Une livraison automatique ne peut pas être modifiée, orientée, retirée ni déplacée.",
  "Delivers after this turn": "Livré après ce tour",
  "Steering…": "Orientation…",
  "Remove queued message": "Retirer le message en attente",
  "Remove from queue": "Retirer de la file",
  "Cancel editing queued message": "Annuler la modification du message en attente",
  "Edit queued message": "Modifier le message en attente",
  "Steer now": "Orienter maintenant",
  "Run now": "Exécuter maintenant",
  "Report · {value} words": "Rapport · {value} mots",
  "Save to increment": "Enregistrer dans l’incrément",
  "Save to reports": "Enregistrer dans les rapports",
  Increment: "Incrément",
  Outline: "Plan du rapport",
  "Find in report": "Rechercher dans le rapport",
  "Previous match": "Résultat précédent",
  "Next match": "Résultat suivant",
  "Close find": "Fermer la recherche",
  "Copy report": "Copier le rapport",
  "More actions": "Plus d’actions",
  "Show in chat": "Afficher dans le chat",
  "Copy saved path": "Copier le chemin enregistré",
  "Save securely": "Enregistrer de façon sécurisée",
  Decline: "Refuser",
  "View accessibility data": "Voir les données d’accessibilité",
  "No accessibility data": "Aucune donnée d’accessibilité",
  "Accessibility data": "Données d’accessibilité",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "Des éléments d’accessibilité structurés sont inclus, mais ils n’ont ni nom ni valeur lisible.",
  "The app or capture backend did not provide verified accessibility data.":
    "L’app ou le moteur de capture n’a pas fourni de données d’accessibilité vérifiées.",
  "Captured window": "Fenêtre capturée",
  Yes: "Oui",
  empty: "vide",
  none: "aucun",
  "{value} more rows in the raw view": "{value} lignes de plus dans la vue brute",
  "{value} more entries in the raw view": "{value} entrées de plus dans la vue brute",
  "Captured terminal output": "Sortie du terminal capturée",
  "{value}. {name} can be opened once it is back.":
    "{value}. {name} pourra être ouvert quand elle sera de retour.",
  "The machine is offline": "La machine est hors ligne",
  "{value} of {count}": "{value} sur {count}",
  "Previous artifact": "Artefact précédent",
  "Next artifact": "Artefact suivant",
  "Open in panel": "Ouvrir dans le panneau",
  "Open this file from a thread to preview it.": "Ouvre ce fichier depuis un fil pour l'afficher.",
  "Open in browser": "Ouvrir dans le navigateur",
  "{name} could not be loaded from the host.": "Impossible de charger {name} depuis l’hôte.",
  Attachments: "Pièces jointes",
  "Artifacts in this thread": "Artefacts de ce fil",
  "Artifacts {span}": "Artefacts {span}",
  "Manage routines": "Gérer les routines",
  "Could not load routines: {error}": "Impossible de charger les routines : {error}",
  " · paused": " · en pause",
  Blocked: "Bloqué",
  "Blocked:": "Bloqué :",
  "Thread details": "Détails du fil",
  "Chat folder": "Dossier du chat",
  "Version Control": "Gestion de versions",
  "Merge conflicts with {baseBranch}": "Conflits de fusion avec {baseBranch}",
  file: "fichier",
  files: "fichiers",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "Surveillance : l’agent se réveille quand les vérifications se terminent, quand quelqu’un commente ou quand la branche est en conflit. Cliquez pour arrêter.",
  "Merge pull request?": "Fusionner la pull request ?",
  "This merges #{number} using {selectedMergeMethod}.":
    "Cela fusionne #{number} avec {selectedMergeMethod}.",
  Merge: "Fusionner",
  "ChatGPT usage limit reached": "Limite d’utilisation de ChatGPT atteinte",
  "Review your usage settings in ChatGPT to continue.":
    "Vérifiez vos réglages d’utilisation dans ChatGPT pour continuer.",
  "Dismiss error": "Ignorer l’erreur",
  "Turn timing": "Durée des tours",
  "Current turn elapsed": "Durée du tour en cours",
  "Last turn elapsed": "Durée du dernier tour",
  "Not started": "Pas commencé",
  "Recorded turn elapsed": "Durée enregistrée du tour",
  "Turns with timing": "Tours chronométrés",
  "{timedCount} of {recordedCount} recorded": "{timedCount} sur {recordedCount} enregistrés",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "La durée du début à la fin inclut les attentes d’outils, du fournisseur et des réponses. Ce n’est pas du travail actif mesuré. Les pauses entre tours et la surveillance en arrière-plan hors tour sont exclues ; les périodes qui se chevauchent comptent une fois.",
  "Only the available history is included. This is not a lifetime total.":
    "Seul l’historique disponible est inclus. Ce n’est pas un total cumulé.",
  "Subagent of": "Sous-agent de",
  "Show fewer pull requests": "Afficher moins de pull requests",
  Fewer: "Moins",
  unverified: "non vérifié",
  "this thread": "ce fil",
  "Agent checklist progress": "Avancement de la checklist de l’agent",
  "Plan progress": "Avancement du plan",
  "Now:": "En cours :",
  "No increment": "Aucun incrément",
  "Next: {next}": "Ensuite : {next}",
  "{verified} of {total} acceptance criteria verified":
    "{verified} critères d’acceptation vérifiés sur {total}",
  "· verify {span}": "· vérifier {span}",
  passed: "réussi",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "La checklist propre à l’agent, issue de son fournisseur. Ce n’est pas un incrément SpecWeave.",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "Ce fil a modifié du code sans incrément SpecWeave. Les incréments sont recommandés, pas obligatoires : liez celui sur lequel il travaille, ou indiquez qu’il n’en a pas besoin.",
  Steps: "Étapes",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "Pas encore d’incrément SpecWeave ni de checklist de l’agent. Liez l’incrément sur lequel travaille ce fil, ou les étapes apparaîtront quand l’agent écrira sa checklist.",
  "The increment's tasks or ledger could not be read.":
    "Impossible de lire les tâches ou le registre de l’incrément.",
  "No steps yet.": "Pas encore d’étapes.",
  "Acceptance criteria{span}": "Critères d’acceptation{span}",
  "Open spec": "Ouvrir la spec",
  "Open spec in editor": "Ouvrir la spec dans l’éditeur",
  editor: "éditeur",
  "Open increment": "Ouvrir l’incrément",
  "Change increment": "Changer d’incrément",
  Unlink: "Délier",
  "No increment needed": "Aucun incrément nécessaire",
  "{length} accepted skip{value2}": "{length} exemption acceptée{value2}",
  "{length} accepted skips{value2}": "{length} exemptions acceptées{value2}",
  "; other requirements remain open": "; d’autres exigences restent ouvertes",
  "Accepted by {acceptedBy} · {time}": "Accepté par {acceptedBy} · {time}",
  "Authorization: {authorization}": "Autorisation : {authorization}",
  "Recorded by {by} · {at}": "Enregistré par {by} · {at}",
  "Acceptance criteria": "Critères d’acceptation",
  "No story": "Aucune story",
  "Related threads": "Fils associés",
  "Show {value} more": "Afficher {value} de plus",
  Lineage: "Filiation",
  "More thread actions": "Plus d’actions sur le fil",
  "Disconnect agent session": "Déconnecter la session de l’agent",
  "Merge back to source conversation": "Fusionner dans la conversation d’origine",
  "Complete a run in this fork before merging it back":
    "Terminez une exécution dans cette bifurcation avant de la fusionner",
  "Merge this conversation back into its source":
    "Fusionner cette conversation dans sa conversation d’origine",
  "Stop {childNoun}": "Arrêter {childNoun}",
  "Agent replies in this project": "Réponses des agents dans ce projet",
  "This connection cannot change project settings.":
    "Cette connexion ne peut pas modifier les paramètres du projet.",
  "Conversation shows": "La conversation affiche",
  "Applies to": "S’applique à",
  "This thread": "Ce fil",
  "Every thread": "Tous les fils",
  "Other threads show {value}.": "Les autres fils affichent {value}.",
  "Next level": "Niveau suivant",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    'Votre prompt contient "ultrathink" dans le texte. Retirez-le pour modifier cette option.',
  "Not set: follows the Claude workflow mode": "Non défini : suit le mode de travail Claude",
  "Ultrafast mode on": "Mode Ultrafast activé",
  "Fast mode on": "Mode rapide activé",
  "Turning into project...": "Transformation en projet...",
  "Now a project": "C’est maintenant un projet",
  "Turn into project": "Transformer en projet",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "Ce chat a continué. Le quota inclus du fournisseur d’origine est peut-être toujours épuisé.",
  "Usage limit resolved — chat continued.": "Limite d’utilisation levée — le chat a continué.",
  "Execution environment: {environmentId}": "Environnement d’exécution : {environmentId}",
  "Open routing thread": "Ouvrir le fil de routage",
  "Open sending thread": "Ouvrir le fil expéditeur",
  "via another thread": "via un autre fil",
  "from coordinator": "du coordinateur",
  "from another agent": "d’un autre agent",
  "Sent by routine": "Envoyé par une routine",
  "Message received from coordinator · View coordinator":
    "Message reçu du coordinateur · Voir le coordinateur",
  "Sent by another agent": "Envoyé par un autre agent",
  "Copy details": "Copier les détails",
  "Tool output image": "Image de sortie d’outil",
  Output: "Sortie",
  "Loading output…": "Chargement de la sortie…",
  "Couldn't load output: {error}": "Impossible de charger la sortie : {error}",
  "No output.": "Aucune sortie.",
  Input: "Entrée",
  "exit {exitCode}": "code {exitCode}",
  "Copying…": "Copie…",
  "Couldn't copy": "Copie impossible",
  "Copy full": "Tout copier",
  patch: "patch",
  "Too large to show here": "Trop volumineux pour être affiché ici",
  Patch: "Patch",
  "Couldn't load: {error}": "Chargement impossible : {error}",
  "The provider's old and new text could not be compared.":
    "Impossible de comparer l’ancien et le nouveau texte du fournisseur.",
  "No inline patch for this edit.": "Aucun patch intégré pour cette modification.",
  "Show all {length} files": "Afficher les {length} fichiers",
  "Loading patch…": "Chargement du patch…",
  "Couldn't load the patch: {error}": "Impossible de charger le patch : {error}",
  "Search result": "Résultat de recherche",
  "{value} · {length} files": "{value} · {length} fichiers",
  "Roll back": "Revenir en arrière",
  "Open fork": "Ouvrir la bifurcation",
  "Transfer {value} · {status}": "Transfert {value} · {status}",
  "Interrupt requested": "Interruption demandée",
  "Run interrupted": "Exécution interrompue",
  "Switched model": "Modèle changé",
  "{model} limit": "Limite de {model}",
  "{model} limit until {date}": "Limite de {model} jusqu’au {date}",
  "Forked from conversation": "Bifurqué depuis la conversation",
  "Conversation fork": "Bifurcation de conversation",
  "Open source conversation": "Ouvrir la conversation d’origine",
  "Created thread": "Fil créé",
  "Created thread{value}": "Fil créé{value}",
  "Open with default app": "Ouvrir avec l’app par défaut",
  "Copy name": "Copier le nom",
  "Image controls": "Commandes de l’image",
  "Zoom out": "Zoom arrière",
  "Zoom in": "Zoom avant",
  "Fit to view": "Ajuster à la vue",
  Reveal: "Afficher",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "{name} est introuvable. Le lien le nomme sans dire où il se trouve, et il n’est dans aucun de ces emplacements :",
  "Ask the worker for its full path, or look in its worktree.":
    "Demandez au worker son chemin complet, ou cherchez dans son worktree.",
  "This is a folder. Open it in the panel to browse it.":
    "C’est un dossier. Ouvrez-le dans le panneau pour le parcourir.",
  "This is a folder, so there is nothing to read here.":
    "C’est un dossier, il n’y a donc rien à lire ici.",
  "Use the project folder": "Utiliser le dossier du projet",
  "Use worktree": "Utiliser le worktree",
  "Current checkout": "Checkout actuel",
  Branch: "Branche",
  Base: "Base",
  Path: "Chemin",
  "Worktree setup": "Configuration du worktree",
  Details: "Détails",
  "Open terminal": "Ouvrir le terminal",
  "Work locally": "Travailler en local",
  "{value}% zoom": "Zoom {value} %",
  "Load earlier": "Charger plus ancien",
  Raw: "Brut",
  Wrap: "Retour à la ligne",
  Collapse: "Replier",
  Expand: "Déplier",
  "Couldn't copy. Select the text and copy it manually.":
    "Copie impossible. Sélectionnez le texte et copiez-le à la main.",
  "No projects yet. Create one or open a folder.":
    "Aucun projet pour l’instant. Créez-en un ou ouvrez un dossier.",
  "Run this command on {where}?": "Exécuter cette commande sur {where} ?",
  "Run this command?": "Exécuter cette commande ?",
  On: "Activé",
  "Saving...": "Enregistrement...",
  "Sending...": "Envoi...",
  "Restoring...": "Restauration...",
  "Continuing...": "Poursuite...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " Appuyez sur {shortcut} avec un prompt dans la zone de saisie pour le mettre de côté.",
  "{host} in {cwd}": "{host} dans {cwd}",
  "Toggle main sidebar": "Afficher ou masquer la barre latérale principale",
  "Toggle main sidebar ({shortcut})":
    "Afficher ou masquer la barre latérale principale ({shortcut})",
  "Projects and chats": "Projets et chats",
  "Agents on this machine cannot see or control its desktop.":
    "Les agents de cette machine ne peuvent ni voir ni contrôler son bureau.",
  "Project configuration includes user declarations and project overrides.":
    "La configuration du projet inclut les déclarations de l’utilisateur et les remplacements du projet.",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "Configurations utilisateur, plugins et entrées Claude Code propres à un dossier sur cette machine.",
  "Only the registered project root is inspected. ":
    "Seule la racine enregistrée du projet est inspectée. ",
  "Select a project to inspect its project files and overrides. ":
    "Sélectionnez un projet pour inspecter ses fichiers et ses remplacements. ",
  "{label}: version {version}. Show details": "{label} : version {version}. Afficher les détails",
  "{label}: not installed. Show details": "{label} : non installé. Afficher les détails",
  "{label}: version unknown. Show details": "{label} : version inconnue. Afficher les détails",
  "Version unknown": "Version inconnue",
  "Versions unavailable": "Versions indisponibles",
  Versions: "Versions",
  "Device tools": "Outils d’appareils",
  Required: "Requise",
  Installed: "Installées",
  "Versions have not been checked.": "Les versions n’ont pas encore été vérifiées.",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "Géré par {owner}. Les outils se mettent à jour automatiquement sur cet hôte si nécessaire.",
  "Tools update automatically on this host when needed.":
    "Les outils se mettent à jour automatiquement sur cet hôte si nécessaire.",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "Règles supplémentaires pour ce projet. Les instructions globales sont toujours incluses avant ces ajouts.",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "Vos propres règles, envoyées avec chaque requête du coordinateur et des workers, chez chaque fournisseur, dans chaque projet de chaque environnement sélectionné. Vide par défaut.",
  "Effective instructions for {label}": "Instructions effectives pour {label}",
  "Ask Google for {service}": "Demander à Google : {service}",
  "Edit shortcut for {command}: {shortcut}": "Modifier le raccourci de {command} : {shortcut}",
  "Edit when clause for {command}": "Modifier la condition de {command}",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "Machines appairées vers lesquelles un fil limité peut passer, la meilleure d’abord. Le fil y reprend depuis son dernier checkpoint. Une machine compte seulement si son compte diffère de celui qui est épuisé, si son usage est sous le seuil de bascule, si elle est en ligne, connectée au fournisseur et si son autorisation de travail couvre ce projet.",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "Quelle liste un fil limité essaie en premier : les autres machines ou l’ordre de secours de cette machine. Quand rien ne convient, le fil attend et la bannière de limite indique la raison pour chaque machine.",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "Considérer comme disponible une machine dont le fournisseur ne signale aucun usage. Désactivé par défaut : une machine qui pourrait être sur le même compte, ou proche de sa limite, est ignorée.",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}. Choisissez un autre projet à enregistrer, ou désactivez le canal. ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "Un assistant personnel convient le mieux aux tâches du quotidien ; un projet de code permet de vérifier les builds depuis votre téléphone.",
  "A code project works for checking on builds from your phone.":
    "Un projet de code permet de vérifier les builds depuis votre téléphone.",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "Vos modèles pour les tâches courantes et bien définies de ce projet, le meilleur d’abord. Une nouvelle tâche démarre sur le premier disponible. Sans ordre de secours, un fil à court de quota continue dans cette liste, chaque modèle chez tout fournisseur qui le propose, puis dans le travail le plus difficile.",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "Vos modèles pour les tâches courantes et bien définies, le meilleur d’abord. Une nouvelle tâche démarre sur le premier disponible. Sans ordre de secours, un fil à court de quota continue dans cette liste, chaque modèle chez tout fournisseur qui le propose, puis dans le travail le plus difficile. Les projets peuvent le remplacer.",
  "Add model to everyday work": "Ajouter un modèle au travail courant",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "Vos meilleurs modèles pour l’architecture, le design, le débogage approfondi et le travail ouvert de ce projet, le meilleur d’abord. Les tâches difficiles et le coordinateur démarrent sur le premier disponible. Sans ordre de secours, un fil à court de quota continue dans cette liste, puis dans le travail courant.",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "Vos meilleurs modèles pour l’architecture, le design, le débogage approfondi et le travail ouvert, le meilleur d’abord. Les tâches difficiles et le coordinateur démarrent sur le premier disponible. Sans ordre de secours, un fil à court de quota continue dans cette liste, puis dans le travail courant. Les projets peuvent le remplacer.",
  "Add model to hardest work": "Ajouter un modèle au travail le plus difficile",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Règles apprises de vos retours dans ce projet, ou consignées par le coordinateur. Les règles « préférer » correspondantes sont essayées en premier ; les règles « éviter » sont ignorées.",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Règles apprises de vos retours, ou consignées par le coordinateur. Les règles « préférer » correspondantes sont essayées en premier ; les règles « éviter » sont ignorées.",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "Alertes des machines connectées sur cet appareil tant qu’une fenêtre SpecWithCode est ouverte ou réduite. Aucune app mobile nécessaire.",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "Alertes des machines connectées sur cet appareil tant que cette page du navigateur est ouverte. La fermer arrête la livraison.",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "Cette fenêtre ne peut pas créer de codes d’appairage. Quittez puis rouvrez SpecWithCode pour qu’il se connecte avec un accès complet à cet ordinateur.",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "Environnement sélectionné : traçage local activé ; export de diagnostic externe configuré.",
  "Selected environment: local tracing on; external diagnostic export off.":
    "Environnement sélectionné : traçage local activé ; export de diagnostic externe désactivé.",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "Environnement sélectionné : traçage local désactivé ; export de diagnostic externe configuré.",
  "Selected environment: local tracing off; external diagnostic export off.":
    "Environnement sélectionné : traçage local désactivé ; export de diagnostic externe désactivé.",
  "Thread and worker model": "Modèle des fils et des workers",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "Nouveaux fils de ce projet et chaque worker lancé ici sans modèle nommé. Les voies de modèle et Auto ne s'appliquent que si ce réglage est vide ; un worker déplacé à cause d'une limite d'utilisation est signalé sur son fil.",
  "Default model for new threads. Projects can override it.":
    "Modèle par défaut pour les nouveaux fils. Les projets peuvent le remplacer.",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "Autorisations pour tous les chats existants et futurs de ce projet. Les tours actifs du fournisseur se terminent avant le redémarrage. Les approbations d’apps restent séparées.",
  "Default permissions for new threads. Projects can override them.":
    "Autorisations par défaut pour les nouveaux fils. Les projets peuvent les remplacer.",
  "How new worktrees in this project populate git submodules.":
    "Comment les nouveaux worktrees de ce projet remplissent les sous-modules git.",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "Comment les nouveaux worktrees remplissent les sous-modules git. Les projets et leur specweave-studio.json peuvent le remplacer.",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "Récupère les références upstream de ce projet au démarrage de SpecWithCode. Utilisez Pull pour mettre à jour la copie de travail.",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "Récupère les références upstream au démarrage de SpecWithCode. Utilisez Pull pour mettre à jour les copies de travail. Les projets peuvent le remplacer.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "Quand un fil dans son propre worktree se termine sans rien en file, sa branche cible la branche par défaut de ce dépôt. La fusion attend les vérifications requises et la protection de branche ; rien n’est poussé de force.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "Quand un fil dans son propre worktree se termine sans rien en file, sa branche cible la branche par défaut du dépôt. La fusion attend les vérifications requises et la protection de branche ; rien n’est poussé de force. Les nouveaux projets démarrent avec Ouvrir une PR et la fusion automatique.",
  "Pull requests in this project start with this method.":
    "Les pull requests de ce projet commencent avec cette méthode.",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "Les pull requests commencent avec cette méthode. Dernière sélection reprend ce que vous avez choisi le plus récemment sur cet appareil.",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "Autoriser les agents de ce projet à utiliser le navigateur partagé. S’applique au prochain démarrage de la session d’agent.",
  "Allow agents to use the shared browser. Projects can override it.":
    "Autoriser les agents à utiliser le navigateur partagé. Les projets peuvent le remplacer.",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "Permettre aux agents de cette machine, dans chaque projet et avec chaque fournisseur, de voir et contrôler son bureau via l’app SpecWithCode, pour les Réglages Système et d’autres apps natives. Disponible uniquement sur macOS pour l’instant ; Windows et Linux ne sont pas encore pris en charge. macOS demande l’Enregistrement de l’écran et l’Accessibilité pour SpecWithCode ; autorisez-les ci-dessous. S’applique au prochain démarrage d’une session d’agent.",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "Le profil de navigateur SpecWithCode dans lequel les agents de ce projet ouvrent des pages, avec ses connexions enregistrées. Les onglets isolés ne conservent aucune connexion.",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "Le profil de navigateur SpecWithCode dans lequel les agents ouvrent des pages, avec ses connexions enregistrées. Les projets peuvent choisir le leur.",
  "Change accent color for {name}": "Modifier la couleur d’accent de {name}",
  "Add accent color for {name}": "Ajouter une couleur d’accent à {name}",
  "{summary} · {count} project override": "{summary} · {count} remplacement dans un projet",
  "{summary} · {count} project overrides": "{summary} · {count} remplacements dans des projets",
  "{summary}. Show where this value comes from": "{summary}. Afficher d’où vient cette valeur",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "Choisissez la quantité de travail des agents affichée par les fils et les coordinateurs de projet ; les agents écrivent la même chose dans tous les cas. {detail}.",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "Mettez les relances en file pendant que l’agent travaille, ou orientez l’exécution en cours. Appuyez sur {modifier} + Entrée pour les prompts d’une ligne ou sur {modifier} + Maj + Entrée pour les prompts multilignes pour faire l’inverse sur un message.",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "Mettez les relances en file pendant que l’agent travaille, ou orientez l’exécution en cours. Appuyez sur {shortcut} + Entrée pour faire l’inverse sur un message.",
  'Leave empty to use "~/" when the Add Project browser opens.':
    "Laissez vide pour utiliser « ~/ » à l’ouverture de l’explorateur Ajouter un projet.",
  "Inspect processes, resource use, and logs on this environment.":
    "Inspecter les processus, l’utilisation des ressources et les journaux de cet environnement.",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "Inspecter les processus, l’utilisation des ressources et les journaux d’un environnement à la fois.",
  "Support for {label} is coming soon.": "La prise en charge de {label} arrive bientôt.",
  "Not available on this server: {hint}": "Indisponible sur ce serveur : {hint}",
  as: "en tant que",
  "Available. {hint}": "Disponible. {hint}",
  "Every {label} host is turned off.": "Tous les hôtes {label} sont désactivés.",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} n’est pas authentifié sur ce serveur. Connectez-vous ou configurez des identifiants avec l’outil {tool} sur l’hôte du serveur pour activer les fonctions de demandes de modification.",
  "Could not verify {label}. {detail}": "Impossible de vérifier {label}. {detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "Là-bas, ouvrez Réglages > Machines > SpecWithCode Connect, ou exécutez cette commande. N’importe quel compte Connect convient. Cette machine n’a pas besoin d’être connectée.",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "Là-bas, choisissez Rejoignez l’une de vos machines dans Réglages > Machines et saisissez l’ID de cette machine :",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "Choisit le modèle des workers délégués de ce projet selon les besoins de la tâche : le travail de routine comme la traduction, les transcriptions ou un premier brouillon d’animation peut tourner sur un modèle moins cher, tandis que le code final, la relecture et le design restent sur un modèle puissant. Un modèle désigné pour un fil l’emporte toujours. Décidé par des règles, sans appel de modèle.",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "Choisit le modèle des workers délégués selon les besoins de la tâche : le travail de routine comme la traduction, les transcriptions ou un premier brouillon d’animation peut tourner sur un modèle moins cher, tandis que le code final, la relecture et le design restent sur un modèle puissant. Un modèle désigné pour un fil l’emporte toujours. Décidé par des règles, sans appel de modèle. Les projets peuvent le remplacer.",
  "the environment": "l’environnement",
  "Mixed across selected environments": "Différent selon les environnements sélectionnés",
  "Overridden for this project": "Remplacé pour ce projet",
  "Inherited from the repository's specweave-studio.json":
    "Hérité du specweave-studio.json du dépôt",
  "Inherited from {source}": "Hérité de : {source}",
  "Set on the environment": "Défini sur l’environnement",
  "Built-in default": "Valeur par défaut intégrée",
  "Hosts & capacity": "Hôtes et capacité",
  "Manage connections": "Gérer les connexions",
  "Independent capacity unknown": "Capacité indépendante inconnue",
  "{count} verified quota pool": "{count} pool de quota vérifié",
  "{count} verified quota pools": "{count} pools de quota vérifiés",
  "{eligible} eligible · {unknownPools} unverified":
    "{eligible} éligibles · {unknownPools} non vérifiés",
  "Hosts and prepared slots do not create additional subscriptions.":
    "Les hôtes et les emplacements préparés ne créent pas d’abonnements supplémentaires.",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "Les profils éligibles correspondent à un pool de quota vérifié. Les hôtes et les emplacements préparés ne créent pas d’abonnements supplémentaires.",
  "Connect a host.": "Connectez un hôte.",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "Ajoutez une connexion d’appairage privée pour voir ses sessions natives et la capacité observée.",
  "Open Connections": "Ouvrir Connexions",
  "This action could not be completed. Check the connection or its permissions.":
    "Cette action n’a pas pu aboutir. Vérifiez la connexion ou ses autorisations.",
  "Reconnect this host to observe current capacity.":
    "Reconnectez cet hôte pour observer la capacité actuelle.",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "La lecture de la capacité a échoué ou a été refusée. Aucune capacité disponible n’est supposée.",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "Le service Switch local est indisponible. Démarrez Switch sur cette machine, puis choisissez « Actualiser les observations ».",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "Le service Switch local a dépassé le délai. Choisissez « Actualiser les observations » pour réessayer. Si le délai est encore dépassé, redémarrez Switch sur cette machine.",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "La réponse du service Switch local n’a pas pu être vérifiée. Mettez Switch à jour sur cette machine, puis choisissez « Actualiser les observations ».",
  "No providers signed in yet.": "Aucun fournisseur connecté pour l’instant.",
  "Set up providers": "Configurer les fournisseurs",
  "Capacity is unavailable with this connection’s session read permission.":
    "La capacité est indisponible avec l’autorisation de lecture des sessions de cette connexion.",
  "Client not supported": "Client non pris en charge",
  "Reading host-local observations…": "Lecture des observations locales de l’hôte…",
  "No native profiles were reported.": "Aucun profil natif n’a été signalé.",
  "Show {value} more prepared profiles": "Afficher {value} profils préparés de plus",
  "Show primary profiles": "Afficher les profils principaux",
  "Capacity policy": "Politique de capacité",
  "No eligible native instance for this policy.":
    "Aucune instance native éligible pour cette politique.",
  "How selection works": "Fonctionnement de la sélection",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} S’applique aux nouvelles sessions. Les sessions existantes gardent leur compte et leur fournisseur pour préserver l’affinité du cache.",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "Utiliser le quota éligible qui se réinitialise le plus tôt ; à réinitialisation égale, celui qui a le moins de reste est préféré.",
  "Use the eligible quota with the least left first.":
    "Utiliser d’abord le quota éligible avec le moins de reste.",
  "Use the eligible quota with the most left first.":
    "Utiliser d’abord le quota éligible avec le plus de reste.",
  "A pinned account waits if it is unavailable.": "Un compte épinglé attend s’il est indisponible.",
  "Selection is automatic.": "La sélection est automatique.",
  "Draft using capacity policy": "Brouillon selon la politique de capacité",
  "Return to Automatic": "Revenir à Automatique",
  "Refresh observations": "Actualiser les observations",
  "Provider spend control blocks new work":
    "Le contrôle des dépenses du fournisseur bloque le nouveau travail",
  "Not observed": "Non observé",
  " · pool verified": " · pool vérifié",
  " · pool unverified": " · pool non vérifié",
  "Spend limit reached": "Limite de dépenses atteinte",
  "Provider allows new work": "Le fournisseur autorise du nouveau travail",
  "Included usage unavailable": "Usage inclus indisponible",
  "Provider allowance unknown": "Allocation du fournisseur inconnue",
  " · provider reported a limit": " · le fournisseur a signalé une limite",
  "Banked resets unknown": "Réinitialisations cumulées inconnues",
  "No supported quota observation": "Aucune observation de quota prise en charge",
  "Pool identity unknown": "Identité du pool inconnue",
  "Open native draft": "Ouvrir le brouillon natif",
  Preferred: "Préféré",
  Prefer: "Préférer",
  Unknown: "Inconnu",
  "Resets {value}": "Réinitialisation {value}",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "Ce choix de capacité n’est plus disponible. Actualisez les observations ou vérifiez la connexion de l’hôte et les autorisations, puis choisissez à nouveau.",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "Le brouillon n’a pas pu s’ouvrir. Reconnectez l’hôte ou vérifiez le projet, puis réessayez.",
  "Private workspace": "Espace de travail privé",
  Connections: "Connexions",
  "New session": "Nouvelle session",
  "The project’s native provider and permission settings apply.":
    "Les réglages natifs du fournisseur et des autorisations du projet s’appliquent.",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "Aucun projet connecté n’est disponible avec l’autorisation d’exploitation de cette connexion. {link} ou {link2}.",
  "Choose a registered project…": "Choisissez un projet enregistré…",
  "Opening…": "Ouverture…",
  "A clear desk.": "Un bureau dégagé.",
  "Add your first project.": "Ajoutez votre premier projet.",
  "Untitled session": "Session sans titre",
  "Project unavailable": "Projet indisponible",
  "What you can do": "Ce que vous pouvez faire",
  "{done} of {total} done": "{done} sur {total} faits",
  "Dismiss What you can do": "Masquer Ce que vous pouvez faire",
  "Toggle Sidebar": "Afficher ou masquer la barre latérale",
  "Resize Sidebar": "Redimensionner la barre latérale",
  "Drag to resize sidebar": "Faites glisser pour redimensionner la barre latérale",
  "Each paragraph or code block appears as soon as it is complete.":
    "Chaque paragraphe ou bloc de code apparaît dès qu’il est complet.",
  "Text appears once the agent finishes its turn.":
    "Le texte apparaît une fois que l’agent a terminé son tour.",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "Suggérer un prochain prompt après chaque réponse : celui de Claude, ou un prompt écrit par le modèle de génération de texte pour les autres fournisseurs. Appuyez sur Tab pour l’utiliser.",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Suggérer un prochain prompt seulement quand Claude en envoie un avec sa réponse. Appuyez sur Tab pour l’utiliser.",
  "Never suggest a next prompt.": "Ne jamais suggérer de prochain prompt.",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "Met en pause les sondages pour les clients inactifs, les hôtes verrouillés ou le mode économie d’énergie.",
  "Allows scoped background probes while any subscribed client remains connected.":
    "Autorise des sondages d’arrière-plan limités tant qu’un client abonné reste connecté.",
  "Also pauses background probes when the host or client is on battery.":
    "Met aussi en pause les sondages d’arrière-plan quand l’hôte ou le client est sur batterie.",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "Masquer la réflexion, les exécutions d’outils et les messages intermédiaires ; une ligne par tour, ouverte au clic",
  "Fold finished turns and tool groups": "Replier les tours terminés et les groupes d’outils",
  "Open every turn, tool call and thought": "Ouvrir chaque tour, appel d’outil et réflexion",
  "In each project, matches recent change descriptions and change request titles.":
    "Dans chaque projet, suit les descriptions de modifications et les titres de demandes de modification récents.",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Utiliser les préfixes Conventional Commits et garder concis le texte des demandes de modification.",
  "Use your instructions for change descriptions and change requests in every project.":
    "Utiliser vos instructions pour les descriptions de modifications et les demandes de modification dans chaque projet.",
  "Network settings are managed where this server runs.":
    "Les réglages réseau sont gérés là où ce serveur s’exécute.",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "Lié à cette machine. Les tunnels HTTPS privés et SSH peuvent toujours fournir un accès à distance.",
  "Remote connections are enabled. Pairing is required for access.":
    "Les connexions à distance sont activées. L’appairage est requis pour l’accès.",
  "Check the server launch settings for its listener address.":
    "Vérifiez les réglages de lancement du serveur pour son adresse d’écoute.",
  "Automatic capture isn't available here. Choose a window instead.":
    "La capture automatique n’est pas disponible ici. Choisissez plutôt une fenêtre.",
  "Capture a window and attach it to your current draft.":
    "Capturez une fenêtre et joignez-la à votre brouillon actuel.",
  "This desktop only provides a screenshot.": "Ce bureau ne fournit qu’une capture d’écran.",
  "Update the desktop app to use snapshots.":
    "Mettez à jour l’app de bureau pour utiliser les captures.",
  "Unknown — this environment does not report its usage collection settings.":
    "Inconnu — cet environnement ne signale pas ses réglages de collecte d’usage.",
  "On — usage events are enabled for a configured destination.":
    "Activé — les événements d’usage sont activés pour une destination configurée.",
  "Unknown — collection configuration is incomplete.":
    "Inconnu — la configuration de collecte est incomplète.",
  "Off — a destination is configured, but collection is disabled.":
    "Désactivé — une destination est configurée, mais la collecte est désactivée.",
  "Off — no analytics destination is configured.":
    "Désactivé — aucune destination d’analyse n’est configurée.",
  "Account not reported": "Compte non signalé",
  "Apps allowed on this machine": "Apps autorisées sur cette machine",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "Aucune app n’est encore autorisée sur cette machine. Quand un agent demande à utiliser une app, choisissez Toujours sur cette machine pour qu’il ne redemande pas.",
  "Devices allowed on this machine": "Appareils autorisés sur cette machine",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "Aucun appareil n’est encore autorisé sur cette machine. Quand un agent demande à utiliser un appareil, choisissez Toujours sur cette machine pour qu’il ne redemande pas.",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "Permettre à cet environnement d’ouvrir des simulateurs et des émulateurs, qu’ils tournent ici ou sur un hôte d’appareils distant.",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "Permettre aux nouvelles sessions d’agent de cet environnement de démarrer et contrôler des appareils locaux et distants, avec les outils nécessaires configurés automatiquement.",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "Chaque outil d’IA garde sa propre liste MCP : un serveur activé dans Claude Code n’est donc pas disponible dans Codex tant qu’il n’y est pas ajouté aussi.",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "Claude Code ne les charge que lorsqu’il s’exécute dans ce dossier. Les autres dossiers, projets et fournisseurs ne les reçoivent pas. Ils sont stockés dans votre ~/.claude.json.",
  "Codex user config.toml": "config.toml utilisateur de Codex",
  "Project .codex/config.toml": ".codex/config.toml du projet",
  "Codex plugins": "Plugins Codex",
  "Claude user .claude.json": ".claude.json utilisateur de Claude",
  "This folder's entry in ~/.claude.json": "Entrée de ce dossier dans ~/.claude.json",
  "Folder-only entries in ~/.claude.json": "Entrées propres à un dossier dans ~/.claude.json",
  "Project .mcp.json": ".mcp.json du projet",
  "Claude Code plugins": "Plugins Claude Code",
  "Claude user settings.json": "settings.json utilisateur de Claude",
  "Native configuration": "Configuration native",
  "This agent is unavailable on this machine.": "Cet agent est indisponible sur cette machine.",
  "Connect an agent": "Connecter un agent",
  "Sign in to Claude, Codex or another provider.":
    "Connectez-vous à Claude, Codex ou un autre fournisseur.",
  "Open Providers": "Ouvrir Fournisseurs",
  "Point SpecWithCode at a folder or repository.":
    "Pointez SpecWithCode vers un dossier ou un dépôt.",
  "Start a session": "Démarrer une session",
  "Describe a task and an agent works on it.": "Décrivez une tâche et un agent s’en occupe.",
  "Set up a routine": "Configurer une routine",
  "Run a task on a schedule, without asking each time.":
    "Exécutez une tâche selon un planning, sans demander à chaque fois.",
  "Open Routines": "Ouvrir Routines",
  "Add another machine": "Ajouter une autre machine",
  "See it from here, then let agents work on it.":
    "Voyez-la d’ici, puis laissez les agents y travailler.",
  "Open Machines": "Ouvrir Machines",
  "Agent device": "Appareil d’agent",
  Gmail: "Gmail",
  Calendar: "Agenda",
  Drive: "Drive",
  "Gmail drafts": "Brouillons Gmail",
  "Keybinding for {command}": "Raccourci de {command}",
  "Actions for {command}": "Actions pour {command}",
  "No models reported yet. Refresh provider status after completing setup.":
    "Aucun modèle signalé pour l’instant. Actualisez l’état du fournisseur après avoir terminé la configuration.",
  "Pinned: {account} · ": "Épinglé : {account} · ",
  "Recommended: {label} · next reset {time}":
    "Recommandé : {label} · prochaine réinitialisation {time}",
  "Recommended: {label} · next reset unknown":
    "Recommandé : {label} · prochaine réinitialisation inconnue",
  "{count} banked reset": "{count} réinitialisation cumulée",
  "{count} banked resets": "{count} réinitialisations cumulées",
  " · next expires {time}": " · prochaine expiration {time}",
  "Manual observation · {time}": "Observation manuelle · {time}",
  "Native observation · {time}": "Observation native · {time}",
  " · stale": " · obsolète",
  "Pool identity verified · {time}": "Identité du pool vérifiée · {time}",
  "{left}% left": "{left} % restant",
  "limit reached": "limite atteinte",
  " · last observed": " · dernière observation",
  "Time unknown": "Heure inconnue",
  "Just now": "À l’instant",
  "{count}m ago": "il y a {count} min",
  "{count}h ago": "il y a {count} h",
  "{count}d ago": "il y a {count} j",
  "Native instance: {instance} · {model}": "Instance native : {instance} · {model}",
  "No project, not available here": "Aucun projet, indisponible ici",
  "Archived project, not available here": "Projet archivé, indisponible ici",
  "Automated project, not available here": "Projet automatisé, indisponible ici",
  "Not a code project, not available here": "Pas un projet de code, indisponible ici",
  "Could not load the apps allowed on this machine.":
    "Impossible de charger les apps autorisées sur cette machine.",
  "Could not load the devices allowed on this machine.":
    "Impossible de charger les appareils autorisés sur cette machine.",
  "Project .claude/settings.json": ".claude/settings.json du projet",
  "Project .claude/settings.local.json": ".claude/settings.local.json du projet",
  "Signed in": "Connecté",
  "Not reported": "Non signalé",
  "Set up here": "Configurer ici",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "Percy est le même sur chaque machine où vous l'avez activé. Une discussion reste sur la machine où elle a commencé.",
  "This assistant lives on {name}.": "Cet assistant se trouve sur {name}.",
  "Open this machine's assistant": "Ouvrir l'assistant de cette machine",
  "Optional. Reach this computer from your phone and other machines.":
    "Facultatif. Accédez à cet ordinateur depuis votre téléphone et d’autres machines.",
  "Sign-in did not load": "La connexion ne s’est pas chargée",
  "Connect sign-in did not load, so check this computer's network.":
    "La connexion Connect ne s’est pas chargée ; vérifiez le réseau de cet ordinateur.",
  "You can add a computer with a pairing link instead.":
    "Vous pouvez plutôt ajouter un ordinateur avec un lien d’appairage.",
  "Continue without an agent": "Continuer sans agent",
  "Checking which agents can run…": "Vérification des agents disponibles…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "Aucun agent n’est encore prêt, les discussions ne démarreront donc pas. Connectez-vous ou installez-en un ci-dessus.",
  "Ready: {agents}.": "Prêt : {agents}.",
  "Could not confirm {agents}; your first chat will tell.":
    "Impossible de confirmer {agents} ; votre première discussion le dira.",
  "Nothing is ready on {machines}, so chats there will not start.":
    "Rien n’est prêt sur {machines}, les discussions n’y démarreront donc pas.",
  "{agent} on {machine}": "{agent} sur {machine}",
  "Catching up": "Mise à jour",
  "Chats that need you": "Chats qui ont besoin de vous",
  "Chats that need you or are working are listed above.":
    "Les chats qui ont besoin de vous ou en cours sont listés plus haut.",
  "Chats you start or continue show here while they work.":
    "Les chats que vous lancez ou reprenez s’affichent ici pendant qu’ils travaillent.",
  "Check connection": "Vérifier la connexion",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "Choisissez Nouveau chat ci-dessus. Plans, approbations et points de contrôle restent avec le chat.",
  "Connect this machine or another one in Connections.":
    "Connectez cette machine ou une autre dans Connexions.",
  "Connection settings for {machine}": "Paramètres de connexion de {machine}",
  "Each connected machine reports its chats.": "Chaque machine connectée signale ses chats.",
  Earlier: "Plus ancien",
  "Filter chats": "Filtrer les chats",
  "New chat in {project}": "Nouveau chat dans {project}",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "Aucune approbation, question ou plan signalé par les machines connectées n’attend de décision.",
  "No chats match.": "Aucun chat ne correspond.",
  "No finished chats yet.": "Aucun chat terminé pour l’instant.",
  "No other open chats.": "Aucun autre chat ouvert.",
  "None working": "Aucun en cours",
  "Nothing is running.": "Rien ne tourne.",
  "Nothing needs you": "Rien ne vous attend",
  "Project and machine": "Projet et machine",
  "Projects and machines": "Projets et machines",
  "Reading your chats…": "Lecture de vos chats…",
  Recent: "Récents",
  Reconnecting: "Reconnexion",
  "Register a folder on a connected machine to start chats in it.":
    "Enregistrez un dossier sur une machine connectée pour y lancer des chats.",
  "Show all {count}": "Tout afficher ({count})",
  "Show only chats that need you in {project}":
    "Afficher seulement les chats qui ont besoin de vous dans {project}",
  "Showing chats in {name}": "Chats dans {name}",
  "Showing chats on {name}": "Chats sur {name}",
  "Some machines are still reporting, so these counts may be incomplete.":
    "Certaines machines n’ont pas fini de signaler, ces chiffres peuvent donc être incomplets.",
  "The next chat starts here.": "Le prochain chat commence ici.",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "Cet appareil est hors ligne. Les chats enregistrés peuvent être obsolètes ; reconnectez-vous avant de commencer.",
  "Try a shorter name, or switch between Open and Done.":
    "Essayez un nom plus court, ou passez de Ouverts à Terminés.",
  move: "déplacer",
  open: "ouvrir",
  "this machine": "cette machine",
  "{count} chat": "{count} chat",
  "{count} chats": "{count} chats",
  "{count} machine": "{count} machine",
  "{count} machines": "{count} machines",
  "{count} project": "{count} projet",
  "{count} projects": "{count} projets",
  "{count} working": "{count} en cours",
  "{em} need you": "{em} ont besoin de vous",
  "{em} needs you": "{em} a besoin de vous",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} ne sont pas à jour, leurs chats peuvent donc manquer dans ces chiffres.",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine} : {status}, ses chats peuvent donc manquer dans ces chiffres.",
  "{shown} of {total}": "{shown} sur {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} dans {projects} sur {machines}",
  "Access requested": "Accès demandé",
  "Answer needed": "Réponse attendue",
  "Approval requested": "Approbation demandée",
  "No recent activity": "Aucune activité récente",
  "Plan ready to review": "Plan prêt à relire",
  "Queued messages held": "Messages en file retenus",
  "Queue held": "File retenue",
  "Reply needed": "Retour attendu",
  "Sign-in needed": "Connexion requise",
  "Usage limit reached": "Limite d’utilisation atteinte",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "Chaque nouveau fil reçoit sa propre branche et son worktree, donc les fils parallèles ne partagent jamais un checkout. Désactivé : les fils travaillent dans le dossier du projet.",
  "Adding a machine to this one?": "Ajouter une machine à celle-ci ?",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Les agents de {here} lancent déjà du travail sur {machines}. Une ligne créée ici permet à la machine choisie de lancer du travail sur {here}. Pour ajouter plutôt une nouvelle machine à {here}, ouvrez SpecWithCode sur la nouvelle machine, choisissez-y « Rejoignez l’une de vos machines » et collez sa ligne ici, sous « Ajouter une machine ».",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Les agents de cette machine lancent déjà du travail sur {machines}. Une ligne créée ici permet à la machine choisie de lancer du travail sur celle-ci. Pour ajouter plutôt une nouvelle machine à celle-ci, ouvrez SpecWithCode sur la nouvelle machine, choisissez-y « Rejoignez l’une de vos machines » et collez sa ligne ici, sous « Ajouter une machine ».",
  "{count} more": "{count} autres",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "L’app se met à jour au repos si c’est activé ci-dessous, sinon à la prochaine fermeture. Le service se met à jour quand aucune session ne travaille. Avec « Mettre en pause le travail pour les mises à jour » activé, le travail en cours se met en pause pour lui après l’attente ci-dessous et reprend après la mise à jour. Désactivé signifie que vous installez d’ici.",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "S’applique une fois « Mettre en pause le travail pour les mises à jour » activé : combien de temps une mise à jour automatique du service SpecWithCode attend le travail en cours. Ensuite, les tours en cours se mettent en pause, le service se met à jour et ils reprennent là où ils s’étaient arrêtés. Plus tard, dans la barre latérale, attend une heure de plus.",
  "Pause running work for updates": "Mettre en pause le travail pour les mises à jour",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "Après l’attente réglée dans « Mettre en pause le travail en cours après », les tours en cours se mettent en pause, la mise à jour s’installe et ils reprennent là où ils s’étaient arrêtés.",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "Après 30 minutes d’attente, les tours en cours se mettent en pause, la mise à jour s’installe et ils reprennent là où ils s’étaient arrêtés.",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "Après l’attente, les tours en cours se mettent en pause, la mise à jour s’installe et ils reprennent là où ils s’étaient arrêtés. Sur un Mac, l’attente est « Mettre en pause le travail en cours après » ; sous Linux, 30 minutes.",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "Une mise à jour attend que {machine} n’ait plus de travail en cours, quel que soit le temps nécessaire. Mettre à jour maintenant installe toujours tout de suite.",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "Une mise à jour attend jusqu’à 30 minutes que {machine} n’ait plus de travail en cours. S’il est encore occupé, {machine} reste sur sa version jusqu’à la prochaine mise à jour. Mettre à jour maintenant installe toujours tout de suite.",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "Une mise à jour attend que {machine} n’ait plus de travail en cours. Un Mac attend aussi longtemps qu’il le faut ; une machine Linux attend jusqu’à 30 minutes et, si elle est encore occupée, reste sur sa version jusqu’à la prochaine mise à jour. Mettre à jour maintenant installe toujours tout de suite.",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "Sans effet sur {machine} tant que « Reprendre les fils après un redémarrage » y est désactivé : les tours mis en pause ne reprendraient pas, donc les mises à jour attendent le calme. Activez-le dans Réglages > Général.",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} est injoignable, ce réglage ne peut donc pas être modifié pour l’instant.",
  "This connection cannot change settings on {machine}.":
    "Cette connexion ne peut pas modifier les réglages de {machine}.",
  "Could not save update settings": "Impossible d’enregistrer les réglages de mise à jour",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "Le changement n’a pas pu être confirmé sur {machine}. L’interrupteur indique ce que {machine} signale.",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "{machine} utilise une version de SpecWithCode sans ce réglage. Mettez d’abord {machine} à jour.",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} ne peut exécuter qu’un projet dont elle a une copie. Ouvrez d’abord un projet sur cette machine, puis ajoutez-le à {name} ici.",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} ne peut exécuter qu’un projet dont elle a une copie. Ajoutez-en un, puis choisissez {name} sous « Exécuter sur » dans une discussion, ou inscrivez-la sous « Machines for workers » dans les réglages du projet.",
  "Add {project} to {name}": "Ajouter {project} à {name}",
  "Add a project to {name}": "Ajouter un projet à {name}",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "Une fois {machineLabel} ouverte sur {coordinatorLabel}, vous pouvez y ajouter une copie du projet. Dans le menu des machines du projet, choisissez « {addAction} ». Dans une nouvelle discussion, sélectionnez {machineLabel} sous « {runOn} ».",
  "Signed in as {account}": "Connecté en tant que {account}",
  "Loading sign-in…": "Chargement de la connexion…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "Nouveau ici ? Cela crée aussi votre compte, un seul pour toutes vos machines et votre téléphone.",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "Sur {hereLabel}, ouvrez Réglages > Machines > « Rejoignez l’une de vos machines », choisissez {coordinatorLabel} et copiez la ligne. Sur {coordinatorLabel}, ouvrez Réglages > Machines > « Ajouter une machine », collez la ligne et choisissez « Autoriser » sur la carte de {hereLabel}.",
  "Join one of your machines": "Rejoignez l’une de vos machines",
  "Your other machines are listed here once this {machine} is linked.":
    "Vos autres machines s’affichent ici une fois ce {machine} lié.",
  "{label} can start work on this {machine}": "{label} peut lancer du travail sur ce {machine}",
  "{count} of your machines can start work on this {machine}":
    "{count} de vos machines peuvent lancer du travail sur ce {machine}",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "Choisissez-la ci-dessous et appuyez sur Autoriser. Rien à copier ni à coller.",
  "If this is your first machine, there is nothing to choose: continue.":
    "Si c’est votre première machine, il n’y a rien à choisir : continuez.",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "Votre téléphone : installez SpecWithCode depuis specwithcode.com/get et connectez-vous en tant que {account}. Ce {machine} y apparaît tout seul.",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "Connectez-vous une fois. Ce {machine} se lie alors à votre compte et affiche vos autres machines de lui-même.",
  "Turn on SpecWithCode Connect": "Activer SpecWithCode Connect",
  "Set up other computers too": "Configurer aussi d’autres ordinateurs",
  "Use without an account": "Utiliser sans compte",
  "Link this {machine}": "Lier ce {machine}",
  "Happens by itself after you sign in.": "Se fait tout seul une fois connecté.",
  "Checking this {machine}…": "Vérification de ce {machine}…",
  "Linking this {machine}…": "Liaison de ce {machine}…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Récupération de l’assistant Connect : vérification de ce qui est installé (étape 1 sur 7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Récupération de l’assistant Connect : attente de la fin d’une autre installation (étape 2 sur 7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Récupération de l’assistant Connect : téléchargement (étape 3 sur 7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Récupération de l’assistant Connect : vérification du téléchargement (étape 4 sur 7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Récupération de l’assistant Connect : installation (étape 5 sur 7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Récupération de l’assistant Connect : test (étape 6 sur 7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Récupération de l’assistant Connect : activation (étape 7 sur 7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "Liaison toujours en cours. Sur un nouveau {machine}, cela peut prendre une minute. Vous pouvez continuer : elle se termine toute seule.",
  "This {machine} is linked": "Ce {machine} est lié",
  "Your other machines and your phone can reach it.":
    "Vos autres machines et votre téléphone peuvent le joindre.",
  "This {machine} could not be linked": "Ce {machine} n’a pas pu être lié",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "SpecWithCode Connect n’a pas pu être lu sur ce {machine}. Vérifiez sa connexion internet.",
  "SpecWithCode Connect is off on this {machine}":
    "SpecWithCode Connect est désactivé sur ce {machine}",
  "Turn it on and your other machines can reach this one.":
    "Activez-le et vos autres machines pourront joindre celle-ci.",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "Les règles d’équipe le maintiennent désactivé ici, donc vos autres machines ne peuvent pas joindre celle-ci.",
  "This window is not allowed to turn it on.": "Cette fenêtre n’est pas autorisée à l’activer.",
  "Done:": "Terminé :",
  "Linking…": "Liaison…",
  "Signed in here. This links the machine without leaving this window.":
    "Connecté ici. Cela lie la machine sans quitter cette fenêtre.",
  "Connect admin": "Administration Connect",
  Totals: "Totaux",
  "Tunnel address": "Adresse du tunnel",
  "No tunnel address": "Pas d'adresse de tunnel",
  "Machine id": "ID de la machine",
  Linked: "Liée",
  "Last update": "Dernière mise à jour",
  Unlinked: "Déliée",
  "Connection last changed": "Dernier changement de connexion",
  "App {version}": "App {version}",
  "Last seen {time}": "Dernière activité : {time}",
  "Never seen": "Jamais vu",
  "Loading machines and phones…": "Chargement des machines et des téléphones…",
  "No machine has been linked to this account.": "Aucune machine n'a été liée à ce compte.",
  Phones: "Téléphones",
  "No phone is signed in to this account.": "Aucun téléphone n'est connecté à ce compte.",
  "Founder #{number}": "Fondateur n° {number}",
  "Machines: {count}": "Machines : {count}",
  "Phones: {count}": "Téléphones : {count}",
  "First seen {time}": "Première activité : {time}",
  "Loading totals…": "Chargement des totaux…",
  "Search accounts": "Rechercher des comptes",
  "Email, name or account id": "E-mail, nom ou ID de compte",
  "Loading accounts…": "Chargement des comptes…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "Les noms et e-mails n'ont pas pu être lus depuis Clerk. Les ID de compte sont affichés à la place.",
  "More accounts match than are shown. Narrow the search.":
    "Il y a plus de résultats que ceux affichés. Affinez la recherche.",
  "No account matches that search.": "Aucun compte ne correspond à cette recherche.",
  "No one has signed in to SpecWithCode Connect yet.":
    "Personne ne s'est encore connecté à SpecWithCode Connect.",
  "Checking this account…": "Vérification de ce compte…",
  "Could not check whether this account is an owner.":
    "Impossible de vérifier si ce compte est propriétaire.",
  "This page is only for the owners of SpecWithCode Connect.":
    "Cette page est réservée aux propriétaires de SpecWithCode Connect.",
  "No machine limit, set by an owner": "Aucune limite de machines, définie par un propriétaire",
  "No machine limit": "Aucune limite de machines",
  "Machine limit: {count}, set by an owner":
    "Limite de machines : {count}, définie par un propriétaire",
  "Machine limit: {count}, founder": "Limite de machines : {count}, fondateur",
  "Machine limit: {count}, free plan": "Limite de machines : {count}, offre gratuite",
  "Linked machines": "Machines liées",
  "Tunnels ready / allocated": "Tunnels prêts / alloués",
  "Founder seats taken": "Places fondateur prises",
  "Machine limit on the free plan": "Limite de machines de l'offre gratuite",
  "Tunnel cap for all accounts": "Plafond de tunnels pour tous les comptes",
  "No cap": "Aucun plafond",
  "Linked without a Connect tunnel": "Liée sans tunnel Connect",
  "Tunnel is being set up": "Tunnel en cours de configuration",
  "Offline: the machine gave its tunnel back": "Hors ligne : la machine a rendu son tunnel",
  "Online, connection degraded": "En ligne, connexion dégradée",
  "Offline: the tunnel is down": "Hors ligne : le tunnel est coupé",
  "Offline: the tunnel never connected": "Hors ligne : le tunnel ne s'est jamais connecté",
  "Tunnel ready, live status not read": "Tunnel prêt, état en direct non lu",
  "This page needs a Connect session in this window.":
    "Cette page a besoin d'une session Connect dans cette fenêtre.",
  "This account is not a Connect owner": "Ce compte n'est pas propriétaire de Connect",
  "SpecWithCode Connect does not list this account as an owner.":
    "SpecWithCode Connect ne compte pas ce compte parmi les propriétaires.",
  "No Connect account has that id": "Aucun compte Connect n'a cet ID",
  "It may have been deleted since the list was read.":
    "Il a peut-être été supprimé depuis la lecture de la liste.",
  "SpecWithCode Connect could not read its data":
    "SpecWithCode Connect n'a pas pu lire ses données",
  "Nothing was changed. Try again in a moment.": "Rien n'a été modifié. Réessayez dans un instant.",
  "SpecWithCode Connect did not answer in time": "SpecWithCode Connect n'a pas répondu à temps",
  "Could not reach SpecWithCode Connect": "Impossible de joindre SpecWithCode Connect",
  "Could not read this window's Connect session":
    "Impossible de lire la session Connect de cette fenêtre",
  "Check this computer's connection, then try again.":
    "Vérifiez la connexion de cet ordinateur, puis réessayez.",
  "SpecWithCode Connect sent an answer this page could not read":
    "SpecWithCode Connect a envoyé une réponse que cette page n'a pas pu lire",
  "Get SpecWithCode on your phone": "Obtenez SpecWithCode sur votre téléphone",
  "It gets a private address that only your account can use.":
    "Elle obtient une adresse privée que seul votre compte peut utiliser.",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "Cela relie {machine} à votre compte en un seul clic. Pas de VPN, de ports ouverts ni de terminal.",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "Reliée en tant que {account}. Joignable de n’importe où, par votre compte uniquement.",
  "Pair over your own network instead.": "Associez plutôt via votre propre réseau.",
  "Reachable from anywhere, by its account only.":
    "Joignable de n’importe où, par son compte uniquement.",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "Scannez ceci avec l’appareil photo du téléphone. Cela ouvre l’App Store sur un iPhone et Google Play sur Android. Ou cherchez « SpecWithCode » dans la boutique.",
  "Sign in on the phone as {account}": "Connectez-vous sur le téléphone en tant que {account}",
  "Sign in on the phone with the same account":
    "Connectez-vous sur le téléphone avec le même compte",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "Connecté en tant que {account}. Elle obtient une adresse privée que seul votre compte peut utiliser.",
  "SpecWithCode Connect is not in this build":
    "SpecWithCode Connect n’est pas inclus dans cette version",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "Pour ajouter un autre téléphone, scannez ceci avec son appareil photo. Cela ouvre l’App Store sur un iPhone et Google Play sur Android.",
  "Turn on SpecWithCode Connect for {machine}": "Activer SpecWithCode Connect pour {machine}",
  "Your phone": "Votre téléphone",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone ou Android. Le code de la boutique s’affiche ici dès que cette machine est sur SpecWithCode Connect.",
  "{machine} is on SpecWithCode Connect": "{machine} est sur SpecWithCode Connect",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} apparaît tout seul sur le téléphone, et le téléphone apparaît ici. Rien à scanner ni à saisir.",
  "{machine} shows up there by itself.": "{machine} y apparaît tout seul.",
  "Next step": "Étape suivante",
  "Open SpecWithCode on {machine} to do this.":
    "Ouvrez SpecWithCode sur {machine} pour faire cela.",
  "Waiting for your phone…": "En attente de votre téléphone…",
  "You are set": "Tout est prêt",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "Les agents s’exécutent sur cette machine. Désactivez, et ils ne s’exécutent que sur vos autres machines.",
  "Run agents on this machine": "Exécuter les agents sur cette machine",
  "Run agents on this machine again?": "Exécuter à nouveau les agents sur cette machine ?",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "SpecWithCode va redémarrer sans exécuter de serveur sur cet ordinateur. Les agents et terminaux en cours ici seront arrêtés, et les autres appareils ne pourront plus se connecter à cet ordinateur. Vos projets, votre historique et vos autres machines ne sont pas affectés.",
  "Stop running agents on this machine?": "Arrêter d’exécuter les agents sur cette machine ?",
  "Turned off. Agents run only on your other machines.":
    "Désactivé. Les agents ne s’exécutent que sur vos autres machines.",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play": "Code qui ouvre l’App Store ou Google Play",
  "Main machine ID": "ID de la machine principale",
  "This machine’s ID: {code}": "ID de cette machine : {code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "Copiez l’adresse de l’ordinateur ci-dessous et ouvrez-la dans le navigateur du téléphone. Si elle ne se charge pas, vérifiez Tailscale sur les deux appareils avant de créer un code.",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "Pour quand vous ne pouvez pas utiliser SpecWithCode Connect. Votre téléphone doit joindre cet ordinateur directement, sur le même réseau ou via Tailscale. Préparez d’abord la connexion, puis créez un code à usage unique.",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "Si le scan échoue, vérifiez l’adresse dans le navigateur du téléphone, la connexion VPN et l’expiration du code. Une adresse qui fonctionne sur cet ordinateur ne prouve pas que votre téléphone peut la joindre.",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "Installez Tailscale sur votre téléphone. Connectez-vous au même réseau Tailscale que cet ordinateur et activez le VPN.",
  "Network access, for a phone on the same Wi-Fi or network.":
    "Accès réseau, pour un téléphone sur le même Wi-Fi ou réseau.",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "Ouvrez SpecWithCode sur votre téléphone, choisissez Associer une machine, puis Scanner le QR code.",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "Ouvrez l’adresse de l’ordinateur dans le navigateur du téléphone. Une fois chargée, ouvrez SpecWithCode et choisissez Associer une machine, puis Scanner le QR code.",
  "Pair over your own network": "Associer via votre propre réseau",
  "Pairing code for the SpecWithCode phone app":
    "Code d’association pour l’app SpecWithCode du téléphone",
  "Scan with your phone": "Scannez avec votre téléphone",
  "Show Network access and Tailscale HTTPS": "Afficher l’accès réseau et Tailscale HTTPS",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS, pour un téléphone sur votre réseau Tailscale, où que vous soyez.",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "Cette fenêtre ne peut pas modifier la façon dont cet ordinateur est joint. Ouvrez SpecWithCode sur cet ordinateur et activez-y l’accès réseau ou Tailscale HTTPS, ou connectez-vous à SpecWithCode Connect, qui n’en a besoin d’aucun.",
  "Turn on Network access": "Activer l’accès réseau",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "Votre téléphone a besoin d’une adresse pour cet ordinateur. Activez d’abord l’une de ces options :",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "Ajoutez une machine, gérez ses routes et autorisez ou arrêtez les workers dans {link}. Les machines qui peuvent lancer du travail ici sont sous Qui peut lancer du travail ici. Pour en déconnecter une, utilisez sa carte : Retirer la machine empêche les agents d’ici de l’utiliser, et Retirer sous Connexions enregistrées empêche l’app de la voir.",
  "Projects and accounts on this machine": "Projets et comptes sur cette machine",
  "Activity for phone notifications": "Activité pour les notifications du téléphone",
  "Machine icon": "Icône de la machine",
  "Saved connections": "Connexions enregistrées",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "Avancé : exécuter les agents sur cette machine, accès réseau, Tailscale, navigateurs et apps connectés, connexions enregistrées",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "Conserver les requêtes webhook jusqu’à 24 heures pendant que cette machine est hors ligne, puis les remettre. Désactivez, et SpecWithCode Connect ne fait que transmettre les requêtes et ne stocke rien.",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "Facultatif. Connectez-vous pour joindre vos machines de n’importe où et modifier les réglages ci-dessous.",
  "Send activity for phone notifications": "Envoyer l’activité pour les notifications du téléphone",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "Envoyez l’activité des agents vers les notifications et les Live Activities de votre téléphone, même quand SpecWithCode Connect est désactivé pour cette machine. Désactivez, et votre téléphone n’affiche aucune activité de cette machine.",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "Connectez-vous à SpecWithCode Connect pour modifier ceci. Les notifications vont aux téléphones connectés à votre compte.",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "Activez pour joindre cette machine depuis votre téléphone et vos autres machines, de n’importe où.",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "Votre téléphone et vos autres machines joignent cette machine de n’importe où. Désactivez, et ils ne pourront plus la joindre ainsi.",
  "Current machine": "Machine actuelle",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "Pour en connecter une, ouvrez un lien d’association du propriétaire de ce serveur avec {value}, ou utilisez Ajouter une connexion avec le lien propre à cette machine.",
  "Cannot use Connect? Pair over your own network":
    "Connect indisponible ? Associez via votre propre réseau",
  "Cannot use Connect? Pair over your own network.":
    "Connect indisponible ? Associez via votre propre réseau.",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "Scannez un code à usage unique avec l’app SpecWithCode sur votre téléphone. Elle se connecte à {url}.",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "Pour associer via votre propre réseau, ouvrez ces réglages dans l’app de bureau SpecWithCode sur cet ordinateur et activez l’accès réseau ou Tailscale HTTPS.",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "Pour associer via votre propre réseau, votre téléphone a besoin d’une adresse pour cet ordinateur. Activez d’abord l’accès réseau ou Tailscale HTTPS.",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "Votre téléphone doit pouvoir ouvrir cette adresse. Gardez cet ordinateur allumé et en ligne.",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "Votre téléphone a besoin de l’app Tailscale, connectée au même réseau Tailscale que cet ordinateur.",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "Votre téléphone doit être sur le même Wi-Fi que cet ordinateur. Pour le joindre de n’importe où, connectez-vous plutôt à SpecWithCode Connect.",
  "Add a connection": "Ajouter une connexion",
  "Add connection": "Ajouter une connexion",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "Cliquez sur « Ajouter une connexion » pour associer une autre machine, ou connectez-en une depuis SpecWithCode Connect.",
  "Click “Add connection” to pair another machine.":
    "Cliquez sur « Ajouter une connexion » pour associer une autre machine.",
  "Connect a machine to see its settings and access.":
    "Connectez une machine pour voir ses réglages et ses accès.",
  "No machine connected": "Aucune machine connectée",
  "No saved connections": "Aucune connexion enregistrée",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "Non chiffré : toute personne sur le même réseau peut intercepter la connexion. Désactivez, et seule cette machine peut ouvrir l’app. Pour l’accès à distance, utilisez SpecWithCode Connect ou Tailscale HTTPS.",
  "Pair another machine with this app.": "Associer une autre machine avec cette app.",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "Exécuter uniquement le backend WSL. Désactivez, et le backend Windows s’exécute de nouveau à ses côtés. SpecWithCode redémarre quand ce réglage change.",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "Activez pour joindre cette machine à une adresse HTTPS sur votre tailnet, via Tailscale Serve.",
  "Add your phone": "Ajouter votre téléphone",
  "Connect: checking…": "Connect : vérification…",
  "Connect: could not check": "Connect : vérification impossible",
  "Connect: linked as {account}": "Connect : reliée en tant que {account}",
  "Connect: linked to another account": "Connect : reliée à un autre compte",
  "Connect: not in this build": "Connect : absent de cette version",
  "Connect: not signed in": "Connect : non connecté",
  "Connect: off by your team's rules": "Connect : désactivé par les règles de votre équipe",
  "Connect: off for this machine": "Connect : désactivé pour cette machine",
  "Connect: on": "Connect : activé",
  "Helper for {machine}": "Machine auxiliaire de {machine}",
  "Helper for {machine} and {count} more": "Machine auxiliaire de {machine} et de {count} autres",
  "Not set up": "Non configuré",
  "Other machines: none": "Autres machines : aucune",
  "Other machines: {count}": "Autres machines : {count}",
  "Phone: 1 linked": "Téléphone : 1 relié",
  "Phone: checking…": "Téléphone : vérification…",
  "Phone: none yet": "Téléphone : aucun pour l’instant",
  "Phone: sign in to see": "Téléphone : connectez-vous pour voir",
  "Phones: {count} linked": "Téléphones : {count} reliés",
  "Turn on SpecWithCode Connect for this machine":
    "Activer SpecWithCode Connect pour cette machine",
  "{version}, up to date": "{version}, à jour",
  "{version}, update to {next} available": "{version}, mise à jour vers {next} disponible",
  "{url}. Turn off and this address stops answering.":
    "{url}. Désactivez, et cette adresse ne répond plus.",
  "Unlink {machine}": "Délier {machine}",
  "Remove {phone}": "Retirer {phone}",
  "Change the machine limit for {account}": "Modifier la limite de machines pour {account}",
  "Change limit": "Modifier la limite",
  "Machine limit": "Limite de machines",
  "Machine limit for {account}": "Limite de machines pour {account}",
  "It applies to the account's next link. Machines already linked stay linked.":
    "Elle s'applique à la prochaine liaison du compte. Les machines déjà liées le restent.",
  "Now: {limit}": "Actuellement : {limit}",
  "Plan default": "Valeur du forfait",
  "This many machines": "Ce nombre de machines",
  "Number of machines": "Nombre de machines",
  "Enter a whole number from 0 to {max}.": "Saisissez un nombre entier de 0 à {max}.",
  "Account id: {id}": "ID du compte : {id}",
  "The change is recorded with your account id.":
    "La modification est enregistrée avec l'ID de votre compte.",
  "Unlink “{machine}” from {account}?": "Délier « {machine} » de {account} ?",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "La machine perd sa liaison Connect, ses identifiants et son tunnel. Le compte peut la lier à nouveau depuis cette machine.",
  "Unlink machine": "Délier la machine",
  "Unlinking…": "Déliaison…",
  "Remove “{phone}” from {account}?": "Retirer « {phone} » de {account} ?",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "Le téléphone est déconnecté de SpecWithCode Connect et les machines du compte n'acceptent plus ses clés.",
  "That machine or phone is no longer on this account":
    "Cette machine ou ce téléphone n'est plus sur ce compte",
  "Refresh to see the account as it is now.":
    "Actualisez pour voir le compte tel qu'il est maintenant.",
  "SpecWithCode Connect could not record the change":
    "SpecWithCode Connect n'a pas pu enregistrer la modification",
  "The change stopped part way": "La modification s'est arrêtée en cours de route",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "Elle est enregistrée comme échouée. Vérifiez le compte, puis renvoyez-la si nécessaire.",
  "No clear answer from SpecWithCode Connect": "Pas de réponse claire de SpecWithCode Connect",
  "The change may or may not have been made. Close this and check the account.":
    "La modification a peut-être été faite, peut-être pas. Fermez ceci et vérifiez le compte.",
  "Recent changes": "Modifications récentes",
  "Loading recent changes…": "Chargement des modifications récentes…",
  "No owner has changed anything yet.": "Aucun propriétaire n'a encore rien modifié.",
  "Unlinked machine {name}": "Machine {name} déliée",
  "Removed phone {name}": "Téléphone {name} retiré",
  "Changed the machine limit": "Limite de machines modifiée",
  "Set the machine limit to {count}": "Limite de machines fixée à {count}",
  "Removed the machine limit": "Limite de machines supprimée",
  "Reset the machine limit to the plan default": "Limite de machines remise à la valeur du forfait",
  "Account {id}": "Compte {id}",
  "By {id}": "Par {id}",
  "Not finished": "Non terminée",
  "Setup can be closed once the import finishes.":
    "La configuration pourra être fermée une fois l'importation terminée.",
  "Add a folder on this machine": "Ajouter un dossier de cette machine",
  "Start with SpecWeave, for plans and a board":
    "Commencer avec SpecWeave, pour des plans et un tableau",
  "Type a path, browse or drop a folder": "Saisissez un chemin, parcourez ou déposez un dossier",
  "Starting from nothing?": "Vous partez de zéro ?",
  "New empty project or clone a repository": "Nouveau projet vide ou cloner un dépôt",
  "Add {folder}": "Ajouter {folder}",
  "That drop held no folder. Type or paste the path instead.":
    "Ce qui a été déposé ne contenait aucun dossier. Saisissez ou collez le chemin.",
  "Used the folder that holds the dropped file.":
    "Le dossier contenant le fichier déposé a été utilisé.",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "Cette machine garde ses dossiers dans WSL. Saisissez ou collez le chemin.",
  "Shown on the device you are using. Your other computers show a badge.":
    "Affiché sur l’appareil que vous utilisez. Vos autres ordinateurs affichent un badge.",
  "{count} more on {machine}, in use there":
    "{count} de plus sur {machine}, en cours d’utilisation là-bas",
  "Agents found on {machine}": "Agents trouvés sur {machine}",
  "Looking for {agents}…": "Recherche de {agents}…",
  "{found} of {count} agents found on {machine}.":
    "{found} agents sur {count} trouvés sur {machine}.",
  "Find agents": "Rechercher des agents",
  "Installed, not added.": "Installé, pas ajouté.",
  "Signed in, not turned on.": "Connecté, pas activé.",
  "Installed, not signed in.": "Installé, pas connecté.",
  "Installed, not turned on.": "Installé, pas activé.",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "Muse Code peut partager votre code avec Meta quand son mode Contributor est activé. Vérifiez ce réglage avant de l'activer.",
  "Add agent": "Ajouter un agent",
  "Not found: {agents}.": "Introuvables : {agents}.",
  "No answer from: {agents}.": "Pas de réponse de : {agents}.",
  "Where it looked": "Où la recherche a eu lieu",
  "{names} and {count} more": "{names} et {count} de plus",
  "Turn on {agent}": "Activer {agent}",
  "Add {agent}": "Ajouter {agent}",
  "Sign-in failed. Try again.": "La connexion a échoué. Réessayez.",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "Ce n'est pas le code entier. Copiez-le de nouveau depuis la page : il a deux parties reliées par #.",
  "Could not copy. Select the text and copy it.":
    "Copie impossible. Sélectionnez le texte et copiez-le.",
  "Signed in as {account}.": "Connecté en tant que {account}.",
  "Signed in.": "Connecté.",
  "Plan: {plan}.": "Forfait : {plan}.",
  "Its limits now show under Usage > Limits.":
    "Ses limites apparaissent maintenant dans Utilisation > Limites.",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "Exécutez une fois la commande ci-dessous dans un terminal sur {machine}. Elle ouvre la page de Claude dans le navigateur.",
  "A sign-in for this account is in progress in another window.":
    "Une connexion pour ce compte est en cours dans une autre fenêtre.",
  "Starting Claude Code's sign-in…": "Démarrage de la connexion de Claude Code…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "Connectez-vous sur la page qui s'est ouverte. Si elle affiche un code, collez-le ici.",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "La page de connexion de Claude s'ouvre dans votre navigateur. Aucun terminal nécessaire.",
  "Finish in your browser": "Terminez dans votre navigateur",
  "Could not open the page. Copy the link.": "Impossible d'ouvrir la page. Copiez le lien.",
  "Open the page again": "Rouvrir la page",
  "Link copied": "Lien copié",
  "Copy the link": "Copier le lien",
  "Sign in with Claude": "Se connecter avec Claude",
  "Code from the page": "Code de la page",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "L'application de bureau Claude a sa propre connexion, et elle ne compte pas ici.",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "Une connexion dans WSL ou sous un autre utilisateur Windows ne compte pas non plus.",
  "Show command": "Afficher la commande",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "Après une connexion dans un terminal, l'application vérifie de nouveau quand vous revenez à cette fenêtre.",
  "Add another ChatGPT account": "Ajouter un autre compte ChatGPT",
  "More for Codex": "Plus pour Codex",
  "Not installed: {agents}.": "Non installés : {agents}.",
  "Pi signs in from inside. Type /login once it has opened.":
    "Pi se connecte de l'intérieur. Saisissez /login une fois qu'il est ouvert.",
  "Sign in to {agent}": "Se connecter à {agent}",
  "Sign in with ChatGPT": "Se connecter avec ChatGPT",
  "The existing Codex sign-in is used.": "La connexion Codex existante est utilisée.",
  "Use another account": "Utiliser un autre compte",
  "Uses its own sign-in": "Utilise sa propre connexion",
  "Uses the accounts set up in OpenCode": "Utilise les comptes configurés dans OpenCode",
  "Uses the accounts set up in Pi": "Utilise les comptes configurés dans Pi",
  "Uses your ChatGPT plan": "Utilise votre forfait ChatGPT",
  "Uses your Claude plan": "Utilise votre forfait Claude",
  "Uses your Cursor plan": "Utilise votre forfait Cursor",
  "Uses your GitHub Copilot plan": "Utilise votre forfait GitHub Copilot",
  "Uses your Google account": "Utilise votre compte Google",
  "Uses your Grok account": "Utilise votre compte Grok",
  "Uses your Meta account": "Utilise votre compte Meta",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "La connexion de {agent} s'exécute ici. Sa ligne se met à jour une fois terminée.",
  "The sign-in ended before {agent} was signed in. Try again.":
    "La connexion s'est terminée avant que {agent} soit connecté. Réessayez.",
  Usage: "Utilisation",
  "Loading usage…": "Chargement de l’utilisation…",
  "Signed up in total": "Inscriptions au total",
  "Last 24 hours": "Dernières 24 heures",
  "New sign-ups": "Nouvelles inscriptions",
  "People active": "Personnes actives",
  "New accounts on Connect": "Nouveaux comptes sur Connect",
  "Accounts seen by Connect": "Comptes vus par Connect",
  "Machines linked": "Machines associées",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "Les inscriptions n’ont pas pu être lues depuis Clerk. Les chiffres de SpecWithCode Connect sont affichés.",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "Clerk n’a renvoyé qu’une partie des personnes sur ces périodes. Les chiffres d’inscription sont au moins ceux-ci.",
  "Sign-ups per week": "Inscriptions par semaine",
  "New accounts on Connect per week": "Nouveaux comptes sur Connect par semaine",
  "Week of {date}: {count}": "Semaine du {date} : {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "Ces chiffres comptent les personnes connectées à SpecWithCode Connect. L’application n’envoie aucune donnée d’utilisation : l’usage sans connexion n’est donc pas compté.",
  "As of {time}": "Au {time}",
  Downloads: "Téléchargements",
  "Loading downloads…": "Chargement des téléchargements…",
  "Installer downloads could not be read from GitHub.":
    "Les téléchargements de l’installateur n’ont pas pu être lus depuis GitHub.",
  "Mac installer": "Installateur Mac",
  "Windows installer": "Installateur Windows",
  "Linux packages": "Paquets Linux",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "Téléchargements de l’installateur additionnés sur {count} versions GitHub. Sur Mac, ce sont les nouvelles installations. Sur Windows et Linux, les mises à jour comptent aussi.",
  "Older releases were not counted.": "Les versions plus anciennes n’ont pas été comptées.",
  "Installs from npm could not be read.": "Les installations depuis npm n’ont pas pu être lues.",
  "Installs from npm": "Installations depuis npm",
  "Machine access settings": "Réglages d’accès entre machines",
  "{machine} offline": "{machine} hors ligne",
  coordinator: "coordinateur",
  "Link them below to make one project.": "Liez-les ci-dessous pour n'en faire qu'un seul projet.",
  "{value}Messages go to Percy. {value2}": "{value}Les messages vont à Percy. {value2}",
  "Show only topics that need you in {project}":
    "Afficher seulement les sujets qui ont besoin de vous dans {project}",
  "New topic in {title}": "Nouveau sujet dans {title}",
  Percy: "Percy",
  "Ask again": "Redemander",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "Demande à macOS d'installer ses outils de développement, qui incluent Git. Voici son journal.",
  "Install Git": "Installer Git",
  "Install and sign in": "Installer et se connecter",
  "Install {agent} and sign in": "Installer {agent} et se connecter",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "Une installation est en cours. Attendez qu'elle se termine ou fermez son journal pour l'arrêter.",
  "Installing {agent}. This is its log.": "Installation de {agent}. Voici son journal.",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "Installation de {agent}. Voici son journal. La connexion s'ouvre une fois l'installation terminée.",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "Installation en cours. Son journal est ci-dessous, et la connexion s'ouvre une fois l'installation terminée.",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "Pas encore installé. Un clic l'installe, puis ouvre sa connexion.",
  "Not installed. Install Git, then press Check again.":
    "Non installé. Installez Git, puis appuyez sur Vérifier à nouveau.",
  "Recommended. Agents use Git to track and undo their changes.":
    "Recommandé. Les agents utilisent Git pour suivre et annuler leurs modifications.",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "L'installation de {agent} s'est terminée par une erreur (code de sortie {code}). Son journal est ci-dessous.",
  "The install of {agent} stopped before it was done. Its log is below.":
    "L'installation de {agent} s'est arrêtée avant la fin. Son journal est ci-dessous.",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "Non installé. Sur un Mac, Git vient avec les outils de développement d'Apple. Sans eux, macOS affiche sa propre invite la première fois que quelque chose lance Git.",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "Confirmez dans la fenêtre macOS qui s'est ouverte. Le téléchargement peut prendre quelques minutes, et cette ligne se met à jour une fois terminé.",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "L'installation s'est terminée par une erreur. Son journal est ci-dessous. Appuyez sur Réessayer à cet endroit, ou lancez la commande dans un terminal.",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "Vous voulez un autre agent ou un fournisseur personnalisé, comme Muse Code ? Ajoutez-le à tout moment après la configuration dans Réglages > Fournisseurs.",
  "Connect automatically is off.": "La connexion automatique est désactivée.",
  "SpecWithCode Connect did not answer for it.":
    "SpecWithCode Connect n'a pas répondu pour cette machine.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "Non listées : {names}. Pour en utiliser une ici, ouvrez Réglages > Machines sur celle-ci et autorisez cette machine à y exécuter du travail.",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "Non listées : {names}. Cette app n'y est pas encore connectée. Connectez-vous ici à SpecWithCode Connect avec le même compte, ou connectez-les dans",
  "Settings > Machines": "Réglages > Machines",
  "Connecting over SpecWithCode Connect…": "Connexion via SpecWithCode Connect…",
  "Not connected to this app yet.": "Pas encore connectée à cette app.",
  "Removed from this app.": "Retirée de cette app.",
  "SpecWithCode Connect cannot be reached right now.":
    "SpecWithCode Connect est injoignable pour le moment.",
  "Could not connect over SpecWithCode Connect.":
    "Impossible de se connecter via SpecWithCode Connect.",
  "SpecWithCode Connect took it, but it was not added here.":
    "SpecWithCode Connect l’a acceptée, mais elle n’a pas été ajoutée ici.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "Absentes de la liste : {names}. Pour en utiliser une ici, ouvrez Réglages > Machines sur celle-ci et autorisez {machine} à y exécuter du travail.",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "Cette machine n'est joignable que par SpecWithCode Connect, et le compte Connect de cette app ne la liste pas encore. Connectez-vous ici à SpecWithCode Connect avec le même compte, patientez un instant, puis appuyez de nouveau sur Connecter.",
  "1 chosen project (could not read this machine's projects)":
    "1 projet choisi (impossible de lire les projets de cette machine)",
  "1 more machine": "1 machine de plus",
  "1 running thread": "1 fil en cours",
  "1 running thread stops at {time}": "1 fil en cours s’arrête à {time}",
  "Active until {time}": "Actif jusqu’à {time}",
  "Add {machineLabel}": "Ajouter {machineLabel}",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "{machineLabel} ajoutée. Choisissez Autoriser sur cette ligne après Actualiser.",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "Après chaque tour, copie les fils de cette machine, y compris ceux qui existent déjà, vers vos autres machines ayant le même projet, pour que chacune puisse reprendre. Consomme un peu plus de tokens.",
  "After you left with Away. Ask shows one button to bring it back.":
    "Après votre départ avec Absence. Demander affiche un bouton pour faire revenir le travail.",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "Cette machine n’a pas encore confirmé que fermer le capot ne déplace rien. Une autre machine pourrait encore continuer un fil quand celle-ci ne répond plus. Cette copie se met en pause quand cela peut arriver.",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "{machine} exécute peut-être encore une ancienne version qui continue un fil quand cette machine ne répond plus. Tant qu’elle ne l’a pas confirmé, un tel fil se met en pause ici. Mettez à jour {machine} pour que cela cesse.",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "Les agents sur {hereLabel} peuvent lancer du travail sur {thereLabel}",
  "All sign-ins": "Toutes les connexions",
  "All sign-ins on this machine": "Toutes les connexions de cette machine",
  Allow: "Autoriser",
  "Allow all projects": "Autoriser tous les projets",
  "Allow another machine": "Autoriser une autre machine",
  "Allowing them needs Manage access on this machine.":
    "Les autoriser nécessite l’accès Gérer sur cette machine.",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "Déjà connecté à elle ? Ouvrez {link} et choisissez Ajouter sur sa carte. Il n’y a rien à copier. Sinon, suivez ces étapes :",
  "Away target": "Cible d’absence",
  "Can manage routines": "Peut gérer les routines",
  "Cannot manage routines": "Ne peut pas gérer les routines",
  "Changing this needs Manage access on this machine.":
    "Modifier ceci nécessite l’accès Gérer sur cette machine.",
  "Checking your SpecWithCode Connect sign-in…":
    "Vérification de votre connexion à SpecWithCode Connect…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "Choisissez Autoriser sur sa carte ci-dessus, sur la ligne indiquant que les agents d’ici lancent du travail sur elle.",
  Chosen: "Choisis",
  "Chosen projects": "Projets choisis",
  "Connection details": "Détails de la connexion",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "Connecte cette app à vos machines qui répondent, pour que leurs projets s’affichent ici. Désactivé : vous connectez chacune vous-même. Ne modifie aucune autorisation. Cet appareil uniquement.",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "Impossible d’ouvrir {label} via SpecWithCode Connect. Vérifiez qu’elle est en ligne, puis choisissez-la à nouveau.",
  "Could not read this machine's projects. The grant keeps its choices.":
    "Impossible de lire les projets de cette machine. L’autorisation garde ses choix.",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "Toutes les autres machines connues de cette app figurent déjà sous Qui peut lancer du travail ici dans Réglages > Machines. Modifiez, révoquez ou rétablissez-les là.",
  "Expired: that machine must allow workers here again":
    "Expiré : cette machine doit à nouveau autoriser les workers ici",
  Filter: "Filtrer",
  "Filter: {label}": "Filtre : {label}",
  "Its app sees this machine": "Son app voit cette machine",
  "Its work may use any sign-in on this machine.":
    "Son travail peut utiliser n’importe quelle connexion de cette machine.",
  "Its work may use no sign-in here, so every launch is refused.":
    "Son travail ne peut utiliser aucune connexion ici, donc chaque lancement est refusé.",
  Lasts: "Durée",
  "Let another of your machines run work here":
    "Laisser une autre de vos machines lancer du travail ici",
  "Let {machine} manage scheduled routines": "Laisser {machine} gérer les routines planifiées",
  Limits: "Limites",
  "Linked projects": "Projets liés",
  "Linked to it": "Liés à elle",
  "Looking for your other machines…": "Recherche de vos autres machines…",
  "Make pairing link": "Créer un lien d’association",
  "Most access for agents from {hereLabel}": "Accès maximal des agents de {hereLabel}",
  "Most its work may do": "Le maximum que son travail peut faire",
  "My machine": "Ma machine",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "Ne répond plus. Si elle a été effacée ou réinstallée, retirez-la ici ; une nouvelle installation rejoint comme nouvelle machine.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "Aucune machine à choisir pour l’instant. Cette version n’a pas SpecWithCode Connect, donc une machine rejoint avec un code ou une ligne d’adhésion : ouvrez Un autre compte, ou sans Connect ci-dessous.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "Aucune machine à choisir pour l’instant. Cette version n’a pas SpecWithCode Connect, donc une machine rejoint avec un code ou une ligne d’adhésion : ouvrez Réglages > Machines, puis Un autre compte, ou sans Connect.",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "Aucune autre machine ne peut lancer du travail ici. Pour en autoriser une, choisissez Autoriser sur sa carte ci-dessus, sur la ligne indiquant que ses agents peuvent lancer du travail sur cette machine.",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Aucune autre machine n’est encore sur votre compte SpecWithCode Connect. Sur l’autre machine, installez SpecWithCode et connectez-vous à SpecWithCode Connect avec ce compte. Elle apparaît alors ici.",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Aucune autre machine n’est encore connectée à {account}. Sur l’autre machine, installez SpecWithCode et connectez-vous à SpecWithCode Connect avec ce compte. Elle apparaît alors ici.",
  "No project folder (chats)": "Aucun dossier de projet (discussions)",
  "No projects": "Aucun projet",
  "No projects allowed": "Aucun projet autorisé",
  "No sign-ins": "Aucune connexion",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "Aucune connexion sur cette machine pour l’instant. Ajoutez-en une dans Réglages > Fournisseurs.",
  "No sign-ins: every launch is refused": "Aucune connexion : chaque lancement est refusé",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Vérification impossible. Pour ouvrir les projets de cette machine depuis {machineLabel}, créez ici un lien à usage unique et ouvrez-le là-bas.",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Non. Pour ouvrir les projets de cette machine depuis {machineLabel}, créez ici un lien à usage unique et ouvrez-le là-bas.",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "Oui. {machineLabel} liste déjà cette machine ; ouvrez-la là-bas dans Réglages > Machines.",
  "Not set up yet.": "Pas encore configuré.",
  "Nothing allowed yet: tick a project or pick All projects":
    "Rien d’autorisé pour l’instant : cochez un projet ou choisissez Tous les projets",
  "Nothing matches.": "Aucun résultat.",
  "Nothing to choose on this machine yet.": "Rien à choisir sur cette machine pour l’instant.",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "Désactivé : les agents sur {machine} peuvent lancer du travail ici, mais ne peuvent pas créer, modifier, exécuter ni supprimer de routines planifiées sur cette machine. Activez-le si {machine} doit configurer du travail récurrent ici.",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "Sur {coordinatorLabel}, les agents peuvent désormais choisir cette machine. Gardez SpecWithCode ouvert ici ; tant que cette machine est en veille ou que l’app est fermée, elle y apparaît comme ne répondant pas. Pour l’arrêter, choisissez Révoquer sous Qui peut lancer du travail ici dans Réglages > Machines.",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "Activé : les agents sur {machine} peuvent créer, modifier, exécuter et supprimer des routines planifiées sur cette machine, dans les projets qu’elle peut utiliser. Désactivez-le pour les laisser lancer du travail ici sans toucher aux planifications.",
  "Opening {label} through SpecWithCode Connect…": "Ouverture de {label} via SpecWithCode Connect…",
  "Pick the machine whose agents may start work here.":
    "Choisissez la machine dont les agents peuvent lancer du travail ici.",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "Choisissez la machine dont les agents peuvent lancer du travail ici. Les machines de votre compte SpecWithCode Connect apparaissent d’elles-mêmes.",
  "Projects linked to {machine} (could not read this machine's projects)":
    "Projets liés à {machine} (impossible de lire les projets de cette machine)",
  "Projects linked to {machine} (none yet)": "Projets liés à {machine} (aucun pour l’instant)",
  "Projects linked to {machine}: {projects}": "Projets liés à {machine} : {projects}",
  "Projects {machine} may use": "Projets que {machine} peut utiliser",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "Refuse immédiatement tout nouveau travail. Les fils qu’elle a lancés ici s’arrêtent dans 2 minutes ; leurs worktrees et modifications restent.",
  "Search sign-ins": "Rechercher des connexions",
  Secrets: "Secrets",
  "Set when it first starts work": "Défini quand elle lance du travail pour la première fois",
  Shared: "Partagé",
  "Show the switch": "Afficher l’interrupteur",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "Connectez-vous à SpecWithCode Connect sur cette machine. Vos autres machines du même compte apparaissent alors ici.",
  "Sign-ins": "Connexions",
  "Sign-ins {machine} may use": "Connexions que {machine} peut utiliser",
  Skip: "Passer",
  "Someone else's machine": "Machine de quelqu’un d’autre",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "SpecWithCode Connect est injoignable pour le moment, donc vos machines ne peuvent pas être listées. Vérifiez la connexion internet de cette machine, puis choisissez Vérifier à nouveau.",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "SpecWithCode Connect est désactivé sur cette machine, donc vos autres machines ne peuvent pas la joindre. Activez l’interrupteur SpecWithCode Connect dans Réglages > Machines, puis choisissez Autoriser.",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "Le maximum qu’un fil lancé ici par {machine} peut faire sans demander. Un fil peut tourner avec moins, jamais plus. Choisi sur {machine}, sur la carte de cette machine ; modifiez-le là-bas.",
  "The same choice as in a chat.": "Le même choix que dans une discussion.",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "Ces machines sont connectées à {account}, comme celle-ci. Choisissez celle dont les agents peuvent lancer du travail ici.",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "Cette machine n’a pas encore de projet. Ajoutez un dossier de projet ici, ou transférez-lui un projet, puis cochez-le.",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "Jusqu’à ce que vous l’arrêtiez ici ou sur {coordinatorLabel}. Après Autoriser, cette carte indique s’il se renouvelle de lui-même ou prend fin à une date.",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "Jusqu’à ce que vous l’arrêtiez ici ou sur {coordinatorLabel}. Il se renouvelle de lui-même.",
  "Until you stop it, here or on that machine.":
    "Jusqu’à ce que vous l’arrêtiez, ici ou sur cette machine-là.",
  "When this machine wakes": "Au réveil de cette machine",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "Où Absence envoie vos fils, routines et coordinateurs quand vous quittez cette machine.",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "Où Absence envoie vos fils, routines et coordinateurs quand vous quittez cette machine. Fermer le capot ne déplace rien.",
  "Who is it for": "Pour qui",
  "Whose machine {machine} is": "À qui appartient {machine}",
  "Work from {machine}": "Travail venant de {machine}",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "Le travail que {machine} lance ici peut lui-même lancer du travail sur une machine de plus, et pas au-delà. Il ne peut jamais revenir vers {machine}.",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "Le travail que {machine} lance ici peut lui-même lancer du travail sur {count} machines de plus, et pas au-delà. Il ne peut jamais revenir vers {machine}.",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "Le travail que {machine} lance ici reste ici : il ne peut pas lancer de travail sur une autre machine depuis celle-ci.",
  "archived, uncheck to remove": "archivé, décochez pour retirer",
  "automated, uncheck to remove": "automatisé, décochez pour retirer",
  "checking…": "vérification…",
  "folder for chats, uncheck to remove": "dossier des discussions, décochez pour retirer",
  "not answering right now": "ne répond pas pour le moment",
  "not connected in this app": "non connectée dans cette app",
  "not signed in": "non connectée",
  online: "en ligne",
  "renews automatically": "se renouvelle automatiquement",
  "until {date}": "jusqu’au {date}",
  "up to {access}": "jusqu’à {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "{count} projets choisis (impossible de lire les projets de cette machine)",
  "{count} more machines": "{count} machines de plus",
  "{count} running threads": "{count} fils en cours",
  "{count} running threads stop at {time}": "{count} fils en cours s’arrêtent à {time}",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} le définit la prochaine fois qu’elle lance du travail ici. C’est le maximum qu’un fil qu’elle lance ici peut faire sans demander.",
  "{title} (archived)": "{title} (archivé)",
  "{title} (automated)": "{title} (automatisé)",
  "This window is signed out": "Cette fenêtre est déconnectée",
  "Quit and reopen the app to sign in again.": "Quittez puis rouvrez l’app pour vous reconnecter.",
  "SpecWithCode on this machine stopped answering": "SpecWithCode sur cette machine ne répond plus",
  "Quit and reopen the app to continue.": "Quittez puis rouvrez l’app pour continuer.",
  "SpecWithCode on this machine is busy": "SpecWithCode sur cette machine est occupé",
  "You can send once it catches up. Your draft stays here.":
    "Vous pourrez envoyer une fois le retard rattrapé. Votre brouillon reste ici.",
  "Catching up…": "Rattrapage en cours…",
  "Signed out of {machine}": "Déconnecté de {machine}",
  "Signed out of this host": "Déconnecté de cet hôte",
  "Reload the page to sign in again.": "Rechargez la page pour vous reconnecter.",
  "Connecting to {machine}…": "Connexion à {machine}…",
  "Connecting to this host…": "Connexion à cet hôte…",
  "This device is offline": "Cet appareil est hors ligne",
  "Nothing is sent until it is back online. Your draft stays here.":
    "Rien n’est envoyé avant le retour en ligne. Votre brouillon reste ici.",
  "{machine} is offline": "{machine} est hors ligne",
  "This host is offline": "Cet hôte est hors ligne",
  "Reconnecting…": "Reconnexion…",
  "This page shows the copy synced here, read-only.":
    "Cette page affiche la copie synchronisée ici, en lecture seule.",
  "Never synced on this device.": "Jamais synchronisé sur cet appareil.",
  "Last synced {age}.": "Dernière synchronisation {age}.",
  "Synced just now.": "Synchronisé à l’instant.",
  "Hide details": "Masquer les détails",
  connected: "connecté",
  "Last viewed machine not listed": "Dernière machine consultée absente de la liste",
  "Viewing {machine}. Choose a machine to view":
    "Affichage de {machine}. Choisissez une machine à afficher",
  "{machine}: this project's machines": "{machine} : les machines de ce projet",
  "Nothing is sent to another machine.": "Rien n’est envoyé à une autre machine.",
  "Your draft stays here until it reconnects.": "Votre brouillon reste ici jusqu’à la reconnexion.",
  "You can start these once it reconnects.": "Vous pourrez les lancer après la reconnexion.",
  "If this does not clear, reload the page.": "Si cela persiste, rechargez la page.",
  "You can start these once it catches up.": "Vous pourrez les lancer une fois le retard rattrapé.",
  Connecting: "Connexion",
  Disconnected: "Déconnecté",
  "Signed out": "Déconnecté",
  "Get {tool}": "Obtenir {tool}",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "Recommandé. SpecWeave fonctionne avec Node.js, et de nombreux outils d'agents en ont besoin.",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "Publie les projets sur GitHub et ouvre des pull requests depuis l'app.",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "Installé. Connectez-vous à GitHub avec gh auth login quand vous voulez publier.",
  "Installing. Its log is below.": "Installation en cours. Son journal est ci-dessous.",
  "The install ended with an error. Its log is below.":
    "L'installation s'est terminée par une erreur. Son journal est ci-dessous.",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "Non installé. Un clic l'installe avec winget, et Windows vous demande votre autorisation.",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "Non installé. Téléchargez Git for Windows, installez-le, puis appuyez sur Vérifier à nouveau.",
  "Not installed. Run this command in a terminal, then press Check again.":
    "Non installé. Lancez cette commande dans un terminal, puis appuyez sur Vérifier à nouveau.",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "Non installé. Installez Git avec le gestionnaire de paquets de votre système, puis appuyez sur Vérifier à nouveau.",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "Non installé. Un clic installe Node.js 22 dans le dossier propre à SpecWithCode, sans mot de passe administrateur. Un Node.js que vous installez vous-même plus tard reste prioritaire.",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "Non installé. Un clic l'installe dans le dossier propre à SpecWithCode, sans mot de passe administrateur.",
  "Not installed. Get it from its own site, then press Check again.":
    "Non installé. Obtenez-le sur son site officiel, puis appuyez sur Vérifier à nouveau.",
  "Install {tool}": "Installer {tool}",
  "Git, Node.js and GitHub CLI are ready.": "Git, Node.js et GitHub CLI sont prêts.",
  "Git and Node.js are ready.": "Git et Node.js sont prêts.",
  "Optional, for publishing to GitHub: GitHub CLI":
    "Facultatif, pour publier sur GitHub : GitHub CLI",
  "Install log": "Journal d'installation",
  "Starting…": "Démarrage…",
  "Install {tool} on {machine}": "Installer {tool} sur {machine}",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "SpecWeave fonctionne avec Node.js. Une fois Node.js installé, configurez à nouveau SpecWeave.",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "Un nouveau projet est un dépôt Git. Une fois Git installé, créez-le à nouveau.",
  "Publishing to GitHub uses the GitHub CLI.": "La publication sur GitHub utilise GitHub CLI.",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "Cette machine utilise une ancienne version de SpecWithCode qui ne peut pas l'installer. Mettez SpecWithCode à jour sur cette machine, ou installez-le vous-même.",
  "{tool} is already on this machine.": "{tool} est déjà sur cette machine.",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "Non installé. Lance cette commande dans un terminal sur ce Mac, puis appuie sur Vérifier à nouveau.",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "Non installé. Récupère-le sur son propre site, ou demande à une personne qui peut gérer cette machine de l'installer d'ici.",
  "Browse…": "Parcourir…",
  "Add to this machine…": "Ajouter à cette machine…",
  "Agent status": "État de l'agent",
  "Last time it was not signed in.": "La dernière fois, il n'était pas connecté.",
  "Last time it was signed in as {account}.":
    "La dernière fois, il était connecté en tant que {account}.",
  "Last time it was signed in.": "La dernière fois, il était connecté.",
  "Not signed in": "Non connecté",
  "Sign in with {account}": "Se connecter avec {account}",
  "Switch account": "Changer de compte",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "C’est la connexion de la ligne de commande Codex sur cette machine. L’app Codex se connecte séparément, donc y changer de compte ne change rien ici.",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "Vous utilisez un autre compte ChatGPT dans l’app Codex ? Elle se connecte séparément. Changez de compte pour l’utiliser ici.",
  "Turn it on to use it in chat.": "Activez-le pour l'utiliser dans le chat.",
  "On other machines": "Sur d’autres machines",
  "Reviewed by {model}": "Relu par {model}",
  "Reviewed by {model} at {commit}": "Relu par {model} à {commit}",
  ship: "prêt à publier",
  "fix first": "corriger d'abord",
  "same family as the author": "même famille que l'auteur",
  "Review by another model family required": "Relecture par une autre famille de modèles requise",
  "{family} review required": "Relecture {family} requise",
  "Reviewed, model not recorded": "Relu, modèle non enregistré",
  "Stopped {time}. New work is refused": "Arrêté {time}. Les nouveaux travaux sont refusés",
  "Stopped. New work is refused": "Arrêté. Les nouveaux travaux sont refusés",
  "Time limit ended {time}. New work is refused":
    "Limite de temps terminée {time}. Les nouveaux travaux sont refusés",
  "Until {date}": "Jusqu’au {date}",
  "Until I stop it": "Jusqu’à ce que je l’arrête",
  "Allow for": "Autoriser pendant",
  "1 hour": "1 heure",
  "1 day": "1 jour",
  "1 week": "1 semaine",
  "Allow {machine} again for": "Autoriser de nouveau {machine} pendant",
  "How long {machine} may start work here":
    "Pendant combien de temps {machine} peut lancer du travail ici",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "GitHub Copilot CLI fonctionne avec Node.js. Une fois installé, reconnectez-vous.",
  "Plans and tracks work in SpecWeave projects.":
    "Planifie et suit le travail dans les projets SpecWeave.",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "Recommandé. Planifie et suit le travail dans les projets SpecWeave.",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "La version {version} est plus ancienne que ce dont SpecWeave et Copilot ont besoin (Node.js 20 ou plus récent). Mettez-le à jour là où vous l'avez installé.",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "La version {version} est plus ancienne que ce dont SpecWithCode a besoin. Mettez-le à jour là où vous l'avez installé.",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "La copie de SpecWithCode est en version {version}. Un clic la remplace par la version utilisée par cette release.",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "Non installé. Un clic l'installe avec Node.js dans le dossier propre à SpecWithCode, sans mot de passe administrateur.",
  "Update {tool}": "Mettre à jour {tool}",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "Après la mise à jour vers {version}, SpecWithCode les vérifie à nouveau dès qu'aucun travail ne tourne sur cette machine.",
  "After the update to {version}, an install did not finish: {detail}":
    "Après la mise à jour vers {version}, une installation n'a pas abouti : {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "Après la mise à jour vers {version}, SpecWithCode a installé {tools}.",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git, Node.js, SpecWeave et GitHub CLI sont prêts.",
  "Git, Node.js and SpecWeave are ready.": "Git, Node.js et SpecWeave sont prêts.",
  "{count} tools are missing or out of date on this machine.":
    "{count} outils manquent ou sont obsolètes sur cette machine.",
  "Install everything missing": "Installer tout ce qui manque",
  "GitHub Copilot in VS Code": "GitHub Copilot dans VS Code",
  "GitHub CLI signed in as {account} on {host}":
    "GitHub CLI connecté en tant que {account} sur {host}",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "Copilot CLI a sa propre connexion. Connectez-vous une fois avec le même compte ; le code est envoyé à {host}.",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "Copilot CLI a sa propre connexion, et SpecWithCode ne copie jamais celle d'une autre app. Connectez-vous une fois avec le même compte.",
  "Machine basics": "Bases de la machine",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "La copie de SpecWithCode est en version {version}, plus ancienne que celle de cette version.",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "Les outils restent sur chaque machine et ne sont pas copiés. {machineName} en a encore besoin de certains avant que les agents puissent y travailler sur ce projet.",
  Other: "Autres",
  Total: "Total",
  "Remove chart": "Supprimer le graphique",
  "This chart's range is not valid.": "La plage de ce graphique n'est pas valide.",
  "This chart has no numbers to draw.": "Ce graphique n'a aucun nombre à tracer.",
  "This sheet could not be read.": "Impossible de lire cette feuille.",
  "The chart could not be saved.": "Impossible d'enregistrer le graphique.",
  "Formula bar": "Barre de formule",
  "Select the cells to chart first.": "Sélectionnez d'abord les cellules du graphique.",
  "Insert chart": "Insérer un graphique",
  "Chart type": "Type de graphique",
  Bar: "Barres",
  Line: "Courbe",
  Donut: "Anneau",
  "Chart title": "Titre du graphique",
  "Add chart": "Ajouter le graphique",
  "Showing the first {rows} rows and {columns} columns.":
    "Affichage des {rows} premières lignes et {columns} premières colonnes.",
  "Sheet tabs": "Onglets de la feuille",
  "This sheet is too large to open here.": "Cette feuille est trop volumineuse pour s'ouvrir ici.",
  Sheet: "Feuille",
  "Can’t reach it · retrying": "Injoignable · nouvel essai",
  "Chats and projects not counted": "Chats et projets non comptés",
  "Nothing running": "Rien en cours",
  "update available": "mise à jour disponible",
  current: "à jour",
  "{version} is available": "{version} est disponible",
  "still reading {machines}": "lecture de {machines} en cours",
  "catching up": "en cours de mise à jour",
  connecting: "en cours de connexion",
  "not reachable": "injoignable",
  "unable to connect": "dans l’impossibilité de se connecter",
  extra: "en plus",
  "Reconnecting to {machine}…": "Reconnexion à {machine}…",
  "Catching up with {machine}…": "Synchronisation avec {machine}…",
  "{machine} isn't answering": "{machine} ne répond pas",
  "Can't reach {machine}": "Impossible de joindre {machine}",
  "This device has no network": "Cet appareil n'a pas de réseau",
  "Connection to {machine} failed": "La connexion à {machine} a échoué",
  "{machine} is not connected": "{machine} n'est pas connecté",
  "{machine} needs an app update": "{machine} a besoin d'une mise à jour de l'app",
  "{machine} is connected": "{machine} est connecté",
  "Not answering": "Ne répond pas",
  "No network": "Pas de réseau",
  "Retrying by itself": "Nouvel essai automatique",
  "Reconnects when the network is back": "Se reconnecte quand le réseau revient",
  "Last answered just now": "A répondu à l'instant",
  "Last answered {age} ago": "Dernière réponse il y a {age}",
  "Reconnecting to this host…": "Reconnexion à cet hôte…",
  "This host isn't answering": "Cet hôte ne répond pas",
  "Can't reach this host": "Impossible de joindre cet hôte",
  "Some machines can't be reached": "Certaines machines sont injoignables",
  "not answering": "ne répond pas",
  reconnecting: "en reconnexion",
  "This host is connected": "Cet hôte est connecté",
  "Catching up with this host…": "Synchronisation avec cet hôte…",
  "Connection to this host failed": "La connexion à cet hôte a échoué",
  "This host is not connected": "Cet hôte n'est pas connecté",
  "Installed, matches this app ({version}).": "Installée, identique à cette app ({version}).",
  "Installed, version {version}; this app is {appVersion}.":
    "Installée, version {version} ; cette app est en {appVersion}.",
  "Installed.": "Installée.",
  "Installed, but it runs another copy of the app at {path}.":
    "Installée, mais elle lance une autre copie de l'app dans {path}.",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "La commande pointe vers une copie de l'app qui n'existe plus ({path}). Réparer la fait pointer vers cette app.",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} vient de l'installation en ligne de commande de SpecWithCode, qui le tient à jour. L'app n'y touche pas.",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "Il y a déjà autre chose dans {path}. L'app ne le remplace pas ; déplacez-le pour y installer la commande de l'app.",
  "Not installed.": "Non installée.",
  "Open a new terminal window to use it.":
    "Ouvrez une nouvelle fenêtre de terminal pour l'utiliser.",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "{folder} n'est pas encore dans le PATH du terminal, donc un nouveau terminal ne trouvera pas la commande.",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "L'app n'a pas pu lire le PATH du terminal. Si un nouveau terminal affiche command not found, ajoutez cette ligne.",
  "Add it to {file}": "Ajouter à {file}",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "Ajoute seulement cette ligne, marquée comme ajoutée par SpecWithCode. Retirer l'enlève.",
  "Added to {file}. Open a new terminal window to use it.":
    "Ajouté à {file}. Ouvrez une nouvelle fenêtre de terminal.",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "La commande specwithcode, c'est cette app pilotée depuis un terminal : même version, qui parle à l'app déjà ouverte. Ce n'est pas une deuxième copie et aucune connexion séparée n'est nécessaire. Utilisez-la en SSH, sur une machine sans écran ou dans des scripts et des agents.",
  "What is this?": "Qu'est-ce que c'est ?",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "L'installation écrit {path}, qui lance la commande de l'app, et ajoute {folder} au PATH de votre utilisateur. Aucun mot de passe administrateur.",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "L'installation ajoute {path}, un lien vers la commande de l'app. Rien d'autre ne change et aucun mot de passe administrateur n'est requis.",
  "Install command-line tool": "Installer l'outil en ligne de commande",
  "Use this copy": "Utiliser cette copie",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "Un autre specwithcode dans {path} passe avant dans votre PATH, donc le terminal lance celui-là. L'app ne l'a pas modifié.",
  "Command line": "Ligne de commande",
  "A development build has no command to install.":
    "Une version de développement n'a pas de commande à installer.",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "Cette copie de l'app tourne depuis une image disque ou un dossier temporaire. Déplacez d'abord SpecWithCode dans Applications et ouvrez-la depuis là.",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "Cette copie de l'app ne contient pas la commande specwithcode. Réinstallez l'app.",
  "Add to PATH": "Ajouter au PATH",
  "permission denied": "accès refusé",
  "not found": "introuvable",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "{path} a changé pendant que l'app travaillait, rien n'a donc été remplacé. Vérifiez puis réessayez.",
  "The app does not know this shell's startup file. Add the line yourself.":
    "L'app ne connaît pas le fichier de démarrage de ce shell. Ajoutez la ligne vous-même.",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} existe déjà et n'a pas été modifié. Ajoutez la ligne vous-même.",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "{path} n'a pas pu être lu en entier, l'app ne l'a donc pas modifié. Ajoutez la ligne vous-même.",
  "Could not change {path} ({error}). Add the line yourself.":
    "Impossible de modifier {path} ({error}). Ajoutez la ligne vous-même.",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "La commande a été supprimée, mais la ligne de {path} n'a pas pu être retirée ({error}). Supprimez vous-même la ligne marquée Added by SpecWithCode.",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "La commande a été supprimée, mais {folder} est encore dans votre PATH utilisateur. Retirez-le vous-même dans Variables d'environnement.",
  "Could not read your user PATH.": "Impossible de lire votre PATH utilisateur.",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "Impossible de mettre à jour votre PATH utilisateur. Ajoutez-y {folder} vous-même.",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "Votre PATH utilisateur a changé pendant que l'app le mettait à jour. Rien n'a été modifié ; réessayez.",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "Le chemin de l'AppImage ne peut pas être écrit dans la commande. Déplacez l'AppImage dans un dossier plus simple et ouvrez-le depuis là.",
  "Could not write {path} ({error}).": "Impossible d'écrire {path} ({error}).",
  "until you stop it": "jusqu'à ce que tu l'arrêtes",
  "renews by itself": "se renouvelle tout seul",
  "{from} can now start work on {to}": "{from} peut maintenant lancer du travail sur {to}",
  "Could not allow {machine}": "Impossible d’autoriser {machine}",
  "1 running thread stops at {time}.": "1 fil en cours s'arrête à {time}.",
  "{count} running threads stop at {time}.": "{count} fils en cours s'arrêtent à {time}.",
  "Its access ran out {date}.": "Son accès a expiré le {date}.",
  "Its access ran out.": "Son accès a expiré.",
  "Time limit ended {date}.": "La limite de temps a pris fin le {date}.",
  "Stopped {date}.": "Arrêté le {date}.",
  "Stopped.": "Arrêté.",
  "{there} stopped it.": "{there} l'a arrêté.",
  "{there} has not allowed it yet.": "{there} ne l'a pas encore autorisé.",
  "Allow…": "Autoriser…",
  "Set up…": "Configurer…",
  "Change…": "Modifier…",
  "Allow {there} to start work here for": "Autoriser {there} à démarrer du travail ici pendant",
  "More for {machine}": "Plus pour {machine}",
  "Hide connection details": "Masquer les détails de connexion",
  "Let {thereLabel} start work here": "Laisser {thereLabel} démarrer du travail ici",
  "Allow {there} to start work here": "Autoriser {there} à lancer du travail ici",
  "Stop {there} starting work here": "Empêcher {there} de lancer du travail ici",
  "Allow {there} again to start work here": "Autoriser de nouveau {there} à lancer du travail ici",
  Advisor: "Conseiller",
  "Let threads ask a stronger model": "Laisser les fils consulter un modèle plus puissant",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "Un fil peut demander à un modèle plus puissant de relire son approche, puis continuer son travail. Chaque consultation consomme l'usage du modèle conseiller.",
  advisor: "conseiller",
  "Advisor model": "Modèle conseiller",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "Le conseiller propre à Claude peut être le modèle du fil lui-même. Un résumé va toujours à un autre modèle, le suivant dans l'ordre.",
  "advisor model": "modèle conseiller",
  "Use the default advisor order": "Utiliser l'ordre des conseillers par défaut",
  "The Complex track": "La piste Complex",
  "Advisor: {model}": "Advisor : {model}",
  "Advisor: {model}, same model as this thread": "Advisor : {model}, le même modèle que ce fil",
  "Past {limit} tokens: {model}": "Au-delà de {limit} tokens : {model}",
  "No model can advise this thread right now.":
    "Aucun modèle ne peut conseiller ce fil pour le moment.",
  "Claude's own advisor setting answered here: {model}":
    "Ici, le réglage d’advisor propre à Claude a répondu : {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "Dans les fils Claude, le conseiller intégré de Claude relit toute la conversation à chaque consultation. Un conseiller Fable est facturé sur les crédits d'usage Claude.",
  "Claude's own advisor": "conseiller propre à Claude",
  "Context limit for Claude's advisor": "Limite de contexte du conseiller Claude",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "Au-delà de ce nombre de jetons de contexte, un fil Claude envoie plutôt le résumé limité.",
  "context limit": "limite de contexte",
  tokens: "jetons",
  "Consults per run": "Consultations par exécution",
  "Further consults in the same run are refused.":
    "Les consultations suivantes dans la même exécution sont refusées.",
  "consults per run": "consultations par exécution",
  "Brief size": "Taille du résumé",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "Le maximum qu'une consultation envoie au conseiller. L'activité la plus ancienne est omise en premier.",
  "brief size": "taille du résumé",
  "Asking the advisor": "Consultation du conseiller en cours",
  "Asked the advisor": "Conseiller consulté",
  "Did not ask the advisor": "Conseiller non consulté",
  "The advisor gave no advice": "Le conseiller n'a donné aucun conseil",
  "Advisor unavailable": "Conseiller indisponible",
  "Claude built-in": "Intégré à Claude",
  "The advisor is still working. Its advice arrives as a new message.":
    "Le conseiller travaille encore. Son conseil arrivera dans un nouveau message.",
  "Still working": "Travaille encore",
  "{count} left this run": "Encore {count} pour cette exécution",
  "Advice applied (hidden by Claude)": "Conseil appliqué (masqué par Claude)",
  "Advisor consult": "Consultation du conseiller",
  "Follow project (on)": "Comme le projet (activé)",
  "Follow project (off)": "Comme le projet (désactivé)",
  "Lets this thread ask a stronger model to check its work.":
    "Permet à ce fil de demander à un modèle plus puissant de vérifier son travail.",
  "Has a model from another family review this thread's work when its feature is finished.":
    "Fait relire le travail de ce fil par un modèle d'une autre famille une fois sa fonctionnalité terminée.",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "Supprimer les worktrees dont les discussions sont résolues ou archivées et inactives depuis ce nombre de jours. Les branches et l’historique des discussions sont conservés.",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "Supprimer les worktrees dont la pull request est fusionnée et dont les commits sont dans la branche par défaut, ou fermée sans fusion avec tous les commits poussés, après 2 jours sans activité. Une discussion en cours ou en attente garde toujours son dossier. La branche reste, donc une discussion rouverte retrouve son dossier. Supprime aussi les worktrees propres et poussés que des agents ont créés sans discussion, une fois leur pull request fusionnée ou fermée et après un jour d’inactivité.",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "Supprimer les worktrees des discussions résolues ou archivées dont la branche n’a aucun commit au-delà de la branche par défaut, après 2 jours sans activité.",
  "What cleanup would remove": "Ce que le nettoyage supprimerait",
  "Chat worktrees and leftover downloads": "Worktrees des discussions et restes de téléchargements",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "Montre ce que le nettoyage supprimerait, ce qu’il garde, et pourquoi. La vérification interroge l’hôte Git pour chaque dossier terminé, elle ne s’exécute donc que lorsque vous appuyez sur Vérifier.",
  Check: "Vérifier",
  "Clean up now": "Nettoyer maintenant",
  "Cleaning up…": "Nettoyage…",
  "Would be removed": "Serait supprimé",
  Kept: "Conservé",
  "At least {size} would be freed.": "Au moins {size} seraient libérés.",
  "Dependency folders are left out: their files are shared with the package store.":
    "Les dossiers de dépendances ne sont pas comptés : leurs fichiers sont partagés avec le magasin de paquets.",
  "Some folders could not be fully checked.":
    "Certains dossiers n'ont pas pu être entièrement vérifiés.",
  "size unknown": "taille inconnue",
  "Leftover files of stopped downloads": "Restes de téléchargements interrompus",
  "Nothing to remove right now.": "Rien à supprimer pour l’instant.",
  "Nothing was removed.": "Rien n’a été supprimé.",
  "Removed 1 folder, at least {size}.": "1 dossier supprimé, au moins {size}.",
  "Removed {count} folders, at least {size}.": "{count} dossiers supprimés, au moins {size}.",
  "The check could not finish.": "La vérification n’a pas pu aboutir.",
  "This connection cannot change this machine's storage.":
    "Cette connexion ne peut pas modifier le stockage de cette machine.",
  "Delete worktrees of resolved chats": "Supprimer les worktrees des discussions résolues",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "Supprime le worktree d’une discussion résolue ou archivée après 2 jours sans activité dès que tout y est commité et poussé, y compris les sorties de compilation vérifiées ignorées par Git (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). Quand un projet active le nettoyage automatique des worktrees, les worktrees terminés conservés nettoient quand même leurs node_modules inactifs ignorés par Git après 2 jours sans activité (réinstallez les dépendances en cas de réouverture). La branche reste, donc une discussion rouverte retrouve son dossier.",
  "Its pull request merged.": "Sa pull request a été fusionnée.",
  "Its pull request closed and every commit is on the remote.":
    "Sa pull request a été fermée et chaque commit est sur le dépôt distant.",
  "Its chats are resolved or archived and everything is pushed.":
    "Ses discussions sont résolues ou archivées et tout est poussé.",
  "Its chat was deleted.": "Sa discussion a été supprimée.",
  "Its chats are resolved or archived and it has been inactive.":
    "Ses discussions sont résolues ou archivées et il est inactif.",
  "Its branch has no commits of its own.": "Sa branche n’a aucun commit propre.",
  "Leftover files of stopped downloads.": "Restes de téléchargements interrompus.",
  "Work in it has not finished.": "Le travail qui s’y fait n’est pas terminé.",
  "A chat that is still open works in it or near it.":
    "Une discussion encore ouverte y travaille ou travaille à côté.",
  "It was used less than 2 days ago.": "Il a été utilisé il y a moins de 2 jours.",
  "It has uncommitted changes.": "Il contient des modifications non commitées.",
  "It has files Git does not track.": "Il contient des fichiers que Git ne suit pas.",
  "It has commits that exist only on this machine.":
    "Il contient des commits qui n’existent que sur cette machine.",
  "A stash was made on its branch.": "Un stash a été créé sur sa branche.",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "Il contient des fichiers ignorés en dehors des sorties de compilation vérifiées (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) qui peuvent contenir des données.",
  "It holds more media than is copied automatically.":
    "Il contient plus de médias que ce qui est copié automatiquement.",
  "Something is working in it, or it is locked.":
    "Quelque chose y travaille, ou il est verrouillé.",
  "Its Git registration is broken. Check it by hand.":
    "Son enregistrement Git est cassé. Vérifiez-le à la main.",
  "Another repository or hidden changes sit inside it.":
    "Il contient un autre dépôt ou des modifications cachées.",
  "No cleanup rule covers it.": "Aucune règle de nettoyage ne le couvre.",
  "It could not be fully checked, so it is kept.":
    "Il n’a pas pu être entièrement vérifié, il est donc conservé.",
  "Installed, but it does not start": "Installé, mais ne démarre pas",
  "Install {agent} on {machine} with this command:":
    "Installez {agent} sur {machine} avec cette commande :",
  "Run its installer again:": "Relancez son programme d’installation :",
  "Install {agent} on {machine} from its own site.":
    "Installez {agent} sur {machine} depuis son propre site.",
  "Open its install guide": "Ouvrir son guide d’installation",
  "Run in terminal": "Exécuter dans le terminal",
  "Waiting for the install. This page updates by itself.":
    "En attente de l’installation. Cette page se met à jour toute seule.",
  "After it installs, choose Check again.": "Une fois installé, choisissez Vérifier à nouveau.",
  "Switching…": "Changement…",
  "Link {machine} to this project…": "Lier {machine} à ce projet…",
  "Link {machine} to this project": "Lier {machine} à ce projet",
  "Link {machine}": "Lier {machine}",
  "Review each finished increment automatically": "Relire automatiquement chaque incrément terminé",
  "Review each finished increment": "Relire chaque incrément terminé",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Quand un fil que vous avez lancé se termine et que toutes les tâches de son incrément sont faites ou ignorées, un modèle d'une autre famille relit le travail dans un nouveau fil, une fois par incrément. S'applique aux projets de cette machine, sauf si un projet le change. Les relectures que vous ou un agent demandez, et la relecture à la clôture de l'incrément, ont lieu dans tous les cas.",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Quand un fil que vous avez lancé se termine et que toutes les tâches de son incrément sont faites ou ignorées, un modèle d'une autre famille relit le travail dans un nouveau fil, une fois par incrément. S'applique à ce projet uniquement. Les relectures que vous ou un agent demandez, et la relecture à la clôture de l'incrément, ont lieu dans tous les cas.",
  "Nothing on {machine} is replaced without asking.":
    "Rien n’est remplacé sur {machine} sans votre accord.",
  "the other machine": "l’autre machine",
  "Link with a project on another machine": "Lier à un projet sur une autre machine",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "Aucun projet sur une autre machine connectée. Ajoutez d’abord le dossier sur cette machine, puis liez-le ici.",
  "{project} on {machine}": "{project} sur {machine}",
  "Not a copy:": "Pas une copie :",
  "Compared when you review the link.": "Comparé lors de la vérification du lien.",
  "Reading folders…": "Lecture des dossiers…",
  "Other projects ({count})": "Autres projets ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "D’après leurs dossiers, ce ne sont pas des copies de {project}. N’en choisissez un que s’il s’agit d’une copie renommée ou clonée à nouveau.",
  "Review link": "Vérifier le lien",
  "1 device waiting": "1 appareil en attente",
  "A Linux computer": "Un ordinateur Linux",
  "A Mac": "Un Mac",
  "A Windows PC": "Un PC Windows",
  "A computer": "Un ordinateur",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "Un appareil ne peut pas s’approuver lui-même. Saisissez ce code sur un autre appareil ou sur la machine.",
  "A new device wants to use {machine}": "Un nouvel appareil veut utiliser {machine}",
  "{count} devices want to use {machine}": "{count} appareils veulent utiliser {machine}",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "Chacun affiche son propre code. Saisissez le code de l’appareil que vous voulez autoriser.",
  "Type the code shown on the device you want to allow":
    "Saisissez le code affiché sur l’appareil que vous voulez autoriser",
  "Allowed {device}. It can now use {machine}.":
    "{device} autorisé. Il peut maintenant utiliser {machine}.",
  "ID {id}": "ID {id}",
  "Deny {device}": "Refuser {device}",
  "Signed in to SpecWithCode Connect as {account}":
    "Connecté à SpecWithCode Connect en tant que {account}",
  "Signed in to your SpecWithCode Connect account": "Connecté à votre compte SpecWithCode Connect",
  "Paired through {hub}": "Associé via {hub}",
  "Paired through another of your machines": "Associé via une autre de vos machines",
  "Waiting for approval": "En attente d’approbation",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "L’ID de cet appareil est {id}. La machine affiche le même ID à côté de lui.",
  "Open SpecWithCode on each machine below and type its code:":
    "Ouvrez SpecWithCode sur chaque machine ci-dessous et saisissez son code :",
  "This device connects on its own once a machine allows it.":
    "Cet appareil se connecte tout seul dès qu’une machine l’autorise.",
  "A phone": "Un téléphone",
  "A tablet": "Une tablette",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "Autoriser {coordinatorLabel} à exécuter du travail sur {hereLabel} ?",
  "Allowing…": "Autorisation…",
  "An Android phone": "Un téléphone Android",
  "An Android tablet": "Une tablette Android",
  "An iPad": "Un iPad",
  "An iPhone": "Un iPhone",
  "Approve this device on the machine.": "Approuvez cet appareil sur la machine.",
  "Approved {date} by {approver}": "Approuvé le {date} par {approver}",
  "Checking devices…": "Vérification des appareils…",
  "Could not reach this machine.": "Impossible de joindre cette machine.",
  "Could not reach this machine. Try again.": "Impossible de joindre cette machine. Réessayez.",
  "Could not remove {device}": "Impossible de retirer {device}",
  "Could not repair the list": "Impossible de réparer la liste",
  "Could not save the list": "Impossible d’enregistrer la liste",
  "Could not turn that device away": "Impossible de refuser cet appareil",
  "Deny turns it away for a day.": "Refuser le bloque pendant un jour.",
  "Devices that can use this machine": "Appareils qui peuvent utiliser cette machine",
  "First seen {date}": "Vu pour la première fois le {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "Il reçoit aussi une clé de cette machine pour un an : terminaux, fichiers, réglages et connexions, plus l’accès, les mises à jour et les compétences. Les limites du projet restent en vigueur.",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "Il cesse aussitôt d’utiliser {machine}. Pour l’utiliser à nouveau, il demande avec un nouveau code.",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "Son app a été approuvée ici avec un code : elle peut donc ouvrir cette machine. Les agents d’ici peuvent maintenant exécuter du travail sur {label} ; ses agents ne peuvent pas travailler ici sauf si vous l’autorisez dans Réglages > Machines. Pour ouvrir {label} depuis cette app, saisissez une fois sur {label} le code affiché ici.",
  "Kept by the update": "Conservé par la mise à jour",
  "Kept by the update. Check this list.": "Conservé par la mise à jour. Vérifiez cette liste.",
  Later: "Plus tard",
  "New device approved on {machine} by {approver}":
    "Nouvel appareil approuvé sur {machine} par {approver}",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "Aucun appareil n’attend avec ce code. Vérifiez le code affiché sur l’appareil qui a demandé l’accès à {machine}.",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "Aucun autre appareil pour l’instant. Un téléphone ou un ordinateur connecté à SpecWithCode Connect demande d’abord ici, avec un code.",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "Jamais envoyés d’eux-mêmes. Chaque transfert de secret demande d’abord, et cette carte apparaît sur la machine qui demande, pas sur celle-ci.",
  "Open SpecWithCode on {machine} and type this code:":
    "Ouvrez SpecWithCode sur {machine} et saisissez ce code :",
  "Remove {device}?": "Retirer {device} ?",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "Reconnectez-vous à SpecWithCode Connect sur cet appareil pour demander l’approbation de {machine}.",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "La liste des appareils sur {machine} est endommagée : les autres appareils sont donc refusés jusqu’à sa réparation. La réparation démarre une liste vide ; les appareils redemandent ensuite avec un code.",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "La liste des appareils sur {machine} est endommagée. Ouvrez SpecWithCode sur {machine} pour la réparer.",
  "The list is right": "La liste est correcte",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "Ces appareils étaient utilisés lors de la mise à jour de {machine} : ils ont donc été conservés. Retirez ceux que vous ne connaissez pas.",
  "This device connects on its own once {machine} allows it.":
    "Cet appareil se connecte tout seul dès que {machine} l’autorise.",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "Cette machine ne peut pas encore vérifier les nouveaux appareils. Ouvrez-y SpecWithCode et mettez-la à jour.",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "Cette machine ne demande pas encore avant la connexion de nouveaux appareils. Mettez-la à jour pour choisir les appareils qui peuvent l’utiliser.",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "Trop de codes erronés. Saisissez le code directement sur {machine}, ou attendez 10 minutes.",
  "Try again.": "Réessayez.",
  "Turning away…": "Refus…",
  "6 characters": "6 caractères",
  "Type the code shown on {device}": "Saisissez le code affiché sur {device}",
  "another device": "un autre appareil",
  "the update": "la mise à jour",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} reçoit une clé de {hereLabel} pour un an : terminaux, fichiers, réglages et connexions, plus l’accès, les mises à jour et les compétences. Son travail est plafonné à {cap}. Les limites du projet restent en vigueur. Chaque transfert de secret demande d’abord, sur {coordinatorLabel}.",
  "{count} devices waiting": "{count} appareils en attente",
  "{device} can now use {machine}": "{device} peut maintenant utiliser {machine}",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} demande l’accès. Il s’est connecté à SpecWithCode Connect en tant que {account}.",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} demande l’accès. Il s’est connecté à votre compte SpecWithCode Connect.",
  "{device} is waiting to use {machine}.": "{device} attend pour utiliser {machine}.",
  "{label} joined": "{label} a rejoint",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} n’accepte plus cet appareil. Approuvez-le à nouveau dans SpecWithCode sur {machine}.",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "Autoriser permet à l’app SpecWithCode de l’appareil qui demande l’accès d’ouvrir {machine} et d’y utiliser les chats et le travail qu’ils lancent, les terminaux, les fichiers, les réglages et les connexions, et d’approuver ou retirer d’autres appareils. Laisser les agents d’une autre machine travailler ici est un choix à part.",
  "Asked at {time}": "Demandé à {time}",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "Le nom est celui que l’appareil se donne. Seul le code prouve que c’est l’appareil devant vous, alors n’autorisez qu’un code que vous lisez dessus.",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "Trop d’appareils attendent une approbation sur {machine}. Réessayez dans quelques minutes.",
  "{device} is asking. It was paired through another of your machines.":
    "{device} demande l’accès. Il a été associé via une autre de vos machines.",
  "{device} is asking. It was paired through {hub}.":
    "{device} demande l’accès. Il a été associé via {hub}.",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} a refusé cet appareil. Redemandez demain ou approuvez-le dans SpecWithCode sur {machine}.",
  "Different machine at address": "Autre machine à cette adresse",
  "{machine}'s address now answers as a different SpecWithCode":
    "L'adresse de {machine} répond maintenant comme un autre SpecWithCode",
  "This host's address now answers as a different SpecWithCode":
    "L'adresse de cet hôte répond maintenant comme un autre SpecWithCode",
  "Open Settings > Machines to fix it.": "Ouvrez Réglages > Machines pour corriger cela.",
  "Resolved history from {machines} could not be loaded.":
    "L'historique résolu de {machines} n'a pas pu être chargé.",
  "Resolved history from another machine could not be loaded.":
    "L'historique résolu d'une autre machine n'a pas pu être chargé.",
  "Set up for {project} on {machine}": "Configurer pour {project} sur {machine}",
  "Unavailable machine": "Machine indisponible",
  "No machines": "Aucune machine",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "Chaque machine a les siens. Les changements ici ne concernent que {machine}.",
  "Not on {machine}": "Absent de {machine}",
  "Needs sign-in": "Connexion requise",
  "Update available {version}": "Mise à jour disponible : {version}",
  "Built into the agent": "Intégrées à l'agent",
  "Read {time}, scan incomplete": "Lu à {time}, analyse incomplète",
  "Read {time}": "Lu à {time}",
  "Offline, not read": "Hors ligne, non lu",
  "No project there, not read": "Aucun projet là-bas, non lu",
  "Could not be read": "Lecture impossible",
  "copies differ": "les copies diffèrent",
  "Across machines": "Entre machines",
  "No skills reported in these reads.": "Aucun skill signalé dans ces lectures.",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "Les 32 premières machines sont affichées. Ouvrez Connexions pour voir les autres.",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "La liste des machines n'a pas pu être actualisée. Les machines affichées ne sont peut-être plus à jour.",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "Ils sont fournis avec l'agent ou son compte. Ils sont listés pour montrer ce qu'il charge et ne peuvent être ni installés, ni désactivés, ni modifiés ici.",
  "{agent}: no skills installed on {machine}": "{agent} : aucun skill installé sur {machine}",
  "This project has no folder on {machine}. Pick another machine above.":
    "Ce projet n'a pas de dossier sur {machine}. Choisissez une autre machine ci-dessus.",
  "Nothing is installed on {machine} yet.": "Rien n'est encore installé sur {machine}.",
  "Skills view": "Vue des skills",
  "You are on {machine}": "Vous êtes sur {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} est hors ligne. Ses réglages s'afficheront à la reconnexion.",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "Avec cette connexion, vous pouvez consulter les réglages de {machine}, mais pas les modifier.",
  "Needs permission to change files and run vskill here.":
    "Il faut l'autorisation de modifier des fichiers et de lancer vskill ici.",
  "Needs permission to change settings on this machine.":
    "Il faut l'autorisation de modifier les réglages de cette machine.",
  "Loaded now": "Chargé maintenant",
  "Next message": "Prochain message",
  "Next session": "Prochaine session",
  "Update available": "Mise à jour disponible",
  "Changed at source": "Modifié à la source",
  "Not updated from here": "Pas mis à jour d'ici",
  "Needs GitHub sign-in": "Connexion à GitHub requise",
  "Name the repo as owner/repo or paste its GitHub link.":
    "Indiquez le dépôt sous la forme owner/repo ou collez son lien GitHub.",
  "Sign in to GitHub on {machine} to read {repo}":
    "Connectez-vous à GitHub sur {machine} pour lire {repo}",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "GitHub n'a pas de {repo} pour le compte connecté sur {machine}.",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "GitHub limite les lectures depuis {machine}. Connectez-vous à GitHub sur cette machine ou réessayez plus tard.",
  "GitHub could not be reached from {machine}.": "GitHub est injoignable depuis {machine}.",
  "Installed {skill} {version}": "{skill} {version} installé",
  "Updated {skill} to {version}": "{skill} mis à jour vers {version}",
  "{skill} is already up to date": "{skill} est déjà à jour",
  "Skipped {skill}": "{skill} ignoré",
  "{skill} was not changed": "{skill} n'a pas été modifié",
  "Search skills and notes": "Rechercher des skills et des notes",
  "Search installed skills, connected repos and notes":
    "Rechercher dans les skills installés, les dépôts connectés et les notes",
  "Installed on {machine}": "Installés sur {machine}",
  "No installed skill matches.": "Aucun skill installé ne correspond.",
  "Available in a connected repo": "Disponibles dans un dépôt connecté",
  "No skill in a connected repo matches.": "Aucun skill d'un dépôt connecté ne correspond.",
  Private: "Privé",
  Notes: "Notes",
  "No Obsidian vault on {machine}.": "Aucun coffre Obsidian sur {machine}.",
  "No note matches.": "Aucune note ne correspond.",
  "Open in Obsidian": "Ouvrir dans Obsidian",
  "More notes may match. Narrow the search.":
    "D'autres notes peuvent correspondre. Affinez la recherche.",
  "Obsidian on {machine} did not open the note.": "Obsidian sur {machine} n'a pas ouvert la note.",
  "When each agent has it": "Quand chaque agent l'a",
  "Versions and updates": "Versions et mises à jour",
  "Update all ({count})": "Tout mettre à jour ({count})",
  "No skill on {machine} records a source yet.":
    "Aucun skill sur {machine} n'a encore de source enregistrée.",
  "Skill repos": "Dépôts de skills",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "Connectés uniquement sur {machine}. Un dépôt privé est lu avec la connexion GitHub de {machine} et n'est jamais envoyé à un registre.",
  "Skill repo": "Dépôt de skills",
  "owner/repo or a GitHub link": "owner/repo ou un lien GitHub",
  Suggested: "Suggestions",
  "Connect {repo}": "Connecter {repo}",
  Public: "Public",
  "Skills: {count}": "Skills : {count}",
  "No skills found in this repo.": "Aucun skill trouvé dans ce dépôt.",
  "This repo holds more skills than are listed here.":
    "Ce dépôt contient plus de skills que ceux listés ici.",
  "Agent access": "Accès des agents",
  "MCP servers": "Serveurs MCP",
  "Preview and recording": "Aperçu et enregistrement",
  "Integrations sections": "Sections des intégrations",
  "Set up on {machine}": "Configurer sur {machine}",
  "Only in this app window": "Seulement dans cette fenêtre de l'app",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "Enregistré dans l'app sur cet ordinateur. Les autres machines et votre téléphone ont les leurs.",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "Ses réglages s'afficheront quand elle se reconnectera. Choisissez une autre machine ci-dessus pour la configurer.",
  "Needs an app update": "Mise à jour de l'app requise",
  "No permission": "Pas d'autorisation",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "Les agents utilisent votre Chrome connecté via l'extension SpecWithCode. Il a sa propre page de réglages.",
  "Open Chrome settings": "Ouvrir les réglages de Chrome",
  "Manage hosts": "Gérer les hôtes",
  "Manage profiles": "Gérer les profils",
  "Profiles: {count}": "Profils : {count}",
  "Device hosts: {count}": "Hôtes d’appareils : {count}",
  "Let this machine continue a coordinator": "Laisser cette machine poursuivre un coordinateur",
  "Separate project · also on {machine}": "Projet distinct · aussi sur {machine}",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "{machine} a ce dépôt dans un projet distinct. Liez-les depuis le menu du projet pour partager un coordinateur, un plan et une mémoire.",
  "No other machine has this project.": "Aucune autre machine n’a ce projet.",
  "Connect to see its state": "Connectez-vous pour voir son état",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "Cette app ne voit pas cette machine et ne peut donc pas dire ce qu’elle fait pour ce projet.",
  "Continue here": "Continuer ici",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} est sur {machine}. Le coordinateur reste sur {main}.",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "{machine} a ce dépôt dans un projet distinct dont le coordinateur est sur {main}. Rien n’a été lié.",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "{machine} a ce dépôt dans un projet distinct. Rien n’a été lié.",
  "Continue the coordinator on {machine}": "Continuer le coordinateur sur {machine}",
  "{project} on your machines": "{project} sur vos machines",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "Projet distinct : {machine} a ajouté ce dépôt de son côté, avec son propre coordinateur, ses fils et sa mémoire.",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "Choisissez une machine pour voir ses fils et ses fichiers. Rien ne bouge tant que vous ne synchronisez pas ou ne passez pas le relais.",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "Ce sont des projets distincts pour ce dépôt, chacun avec son propre coordinateur, ses fils et sa mémoire. Vous pouvez toujours ouvrir chacun d’eux et lui écrire.",
  "Connect…": "Connecter…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "Fait du projet sur {machine} une partie de celui-ci. Le coordinateur reste où il est, et les fils et les fichiers restent où ils sont. Vous confirmez d’abord ce à quoi {machine} renonce.",
  "Work on {machine}": "Travail sur {machine}",
  "Continue in the folder already there": "Continuer dans le dossier déjà présent",
  "Other machine": "Autre machine",
  "{project} was not found on another machine.":
    "{project} n’a été trouvé sur aucune autre machine.",
  "Preparing the machine that keeps its coordinator…":
    "Préparation de la machine qui garde son coordinateur…",
  "Joining the other machine…": "Jonction avec l’autre machine…",
  "Copying notes and listing both machines…": "Copie des notes et inscription des deux machines…",
  "Reading both machines…": "Lecture des deux machines…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "Le coordinateur ne peut pas continuer sur {machine} : elle a ce dépôt dans un projet distinct. Liez-la d’abord.",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "Continue dans un dossier déjà enregistré sur cette machine, qui se met à jour depuis origin. Y déplace toujours le coordinateur.",
  "Not available: that machine already has the coordinator.":
    "Indisponible : cette machine a déjà le coordinateur.",
  "Not available: it would move the coordinator into a separate project.":
    "Indisponible : cela déplacerait le coordinateur dans un projet distinct.",
  "On {machine}. Not on this device.": "Sur {machine}. Pas sur cet appareil.",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "Cette machine n’a pas encore confirmé où se trouve le coordinateur. Reconnectez-la pour envoyer des messages.",
  "Separate project": "Projet distinct",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "Depuis {source}. {machine} a ce dépôt dans un projet distinct (coordinateur sur {main}).",
  "From {source}. {machine} has this repository as a separate project.":
    "Depuis {source}. {machine} a ce dépôt dans un projet distinct.",
  "From {source}. The coordinator continues on {machine}.":
    "Depuis {source}. Le coordinateur continue sur {machine}.",
  "From {source}. The coordinator continues on the machine you choose.":
    "Depuis {source}. Le coordinateur continue sur la machine que vous choisissez.",
  "From {source}. The coordinator stays on {main}.":
    "Depuis {source}. Le coordinateur reste sur {main}.",
  "From {source}.": "Depuis {source}.",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "Seuls les fichiers vont dans le dossier de {machine}. Son coordinateur reste sur {main}. Pour n’en faire qu’un seul projet, liez {source} depuis le menu des machines.",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "Seuls les fichiers vont dans le dossier de {machine}. Son coordinateur ne change pas. Pour n’en faire qu’un seul projet, liez {source} depuis le menu des machines.",
  "The coordinator stays where it is.": "Le coordinateur reste où il est.",
  "Finishing the move…": "Finalisation du déplacement…",
  "This window cannot open {machine}": "Cette fenêtre ne peut pas ouvrir {machine}",
  "Offline · last seen {time}": "Hors ligne · dernière activité {time}",
  "this project": "ce projet",
  Send: "Envoyer",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} n’a pas encore confirmé où se trouve le coordinateur. Reconnectez cette machine pour envoyer des messages.",
  "Coordinator conversations": "Conversations du coordinateur",
  Threads: "Fils",
  "another machine": "une autre machine",
  "Coordinator on {machine}": "Coordinateur sur {machine}",
  "On {here} and {machines}": "Sur {here} et {machines}",
  "On {machines} and {last}": "Sur {machines} et {last}",
  "On {coordinator} (coordinator) and {last}": "Sur {coordinator} (coordinateur) et {last}",
  "On {coordinator} (coordinator), {machines} and {last}":
    "Sur {coordinator} (coordinateur), {machines} et {last}",
  "Connect {machine}": "Connecter {machine}",
  "Project on another machine": "Projet sur une autre machine",
  "Not reachable from here": "Inaccessible d'ici",
  "Sign in to reach {machine}": "Connectez-vous pour accéder à {machine}",
  "Can't reach {machine} from this window": "{machine} est inaccessible depuis cette fenêtre",
  "Signed out of SpecWithCode Connect": "Déconnecté de SpecWithCode Connect",
  "This machine is not affected.": "Cet ordinateur n'est pas concerné.",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "Connexion requise. Connectez-vous à SpecWithCode Connect pour y accéder depuis cette fenêtre",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "Connectez-vous à SpecWithCode Connect pour y accéder depuis cette fenêtre.",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "Cette fenêtre y accède via SpecWithCode Connect et n'est pas connectée. Connectez-vous pour y accéder à nouveau.",
  "{machines} can't be reached from this window until you sign in.":
    "{machines} : inaccessible depuis cette fenêtre tant que vous n'êtes pas connecté.",
  "Still connected: {machines}.": "Toujours connectés : {machines}.",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "Certains de vos ordinateurs sont inaccessibles depuis cette fenêtre tant que vous n'êtes pas connecté. Cet ordinateur n'est pas concerné.",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} fonctionne, mais cette fenêtre ne peut pas y accéder tant que vous n'êtes pas connecté.",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} fonctionnent, mais cette fenêtre ne peut pas y accéder tant que vous n'êtes pas connecté.",
  "Sign in to reach this machine": "Connectez-vous pour accéder à cet ordinateur",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Profils et historique de Chrome et Safari",
  Mail: "Mail",
  Messages: "Messages",
  "Photos library": "Photothèque de Photos",
  "Time Machine backups": "Sauvegardes Time Machine",
  "Other apps' data": "Données d'autres apps",
  "Screen Recording": "Enregistrement de l'écran",
  Accessibility: "Accessibilité",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "Chaque agent sur {machine}, dans chaque projet et avec chaque fournisseur, l'obtient jusqu'à ce que vous le désactiviez dans Réglages Système.",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "La configuration fonctionne sans Connect, et vous pourrez l'ajouter plus tard dans Réglages > Machines.",
  "Each row has its own button. Change any of it later in Settings.":
    "Chaque ligne a son propre bouton. Vous pourrez tout modifier plus tard dans Réglages.",
  "Continue changes nothing.": "Continuer ne modifie rien.",
  "On {machines}.": "Sur {machines}.",
  "Full access: agents edit and run without asking each time.":
    "Accès complet : les agents modifient et exécutent sans demander à chaque fois.",
  "What it allows": "Ce qu'il permet",
  "New chats start with Full access.": "Les nouvelles discussions démarrent avec l'accès complet.",
  "New chats stay Supervised.": "Les nouvelles discussions restent supervisées.",
  "New chats keep their current access.": "Les nouvelles discussions gardent leur accès actuel.",
  "Change it in Settings > General.": "Modifiable dans Réglages > Général.",
  "Files and commands": "Fichiers et commandes",
  "Not changed": "Inchangé",
  Change: "Modifier",
  "Checking Chrome…": "Vérification de Chrome…",
  "{machine} is offline.": "{machine} est hors ligne.",
  "Turned off by your team's rules.": "Désactivé par les règles de votre équipe.",
  "This window cannot pair a browser with {machine}.":
    "Cette fenêtre ne peut pas associer un navigateur à {machine}.",
  "Chrome is not installed on {machine}.": "Chrome n'est pas installé sur {machine}.",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} demande à utiliser ce Chrome pour ses fils.",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} demande à utiliser ce Chrome pour ses fils. Cette fenêtre ne peut pas répondre : répondez dans Réglages > Chrome, là où vous pouvez modifier l'accès.",
  "Paired, not answering. Open Chrome, or reconnect.":
    "Associé, ne répond pas. Ouvrez Chrome ou reconnectez-le.",
  "{profiles}: an older extension.": "{profiles} : une extension plus ancienne.",
  "Update the extension": "Mettre à jour l'extension",
  "{profiles}: not from the Chrome Web Store.": "{profiles} : hors Chrome Web Store.",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles} : donnez-lui un nom que les agents peuvent distinguer.",
  "Paired: {names}": "Associé : {names}",
  "Pair another profile": "Associer un autre profil",
  "Your browser": "Votre navigateur",
  "That did not go through. Try again.": "Cela n'a pas abouti. Réessayez.",
  "Screen Recording and Accessibility are allowed.":
    "Enregistrement de l'écran et Accessibilité sont autorisés.",
  "Partly allowed: {missing} is still off.":
    "Partiellement autorisé : il reste {missing} à activer.",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "Réouverture nécessaire : macOS applique Enregistrement de l'écran après la réouverture de SpecWithCode.",
  "Could not check the Mac's permissions.": "Impossible de vérifier les autorisations du Mac.",
  "Agents see the screen and click and type in any app.":
    "Les agents voient l'écran, cliquent et tapent dans n'importe quelle app.",
  "Mac apps": "Apps du Mac",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "Les agents n'utilisent que les profils Chrome que vous associez, et seulement tant qu'ils sont associés.",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "Ils travaillent dans le navigateur ouvert, dans un groupe d'onglets bleu dont vous pouvez retirer un onglet. Ils ne lisent jamais les fichiers de Chrome sur le disque, que l'accès complet au disque ouvrirait à tous les agents.",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "SpecWithCode lit les noms des profils Chrome pour afficher cette liste.",
  "Pick the profile where the accounts agents need are signed in.":
    "Choisissez le profil où sont connectés les comptes dont les agents ont besoin.",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "Un profil suffit si tout ce dont les agents ont besoin y est connecté. Associez-en un second pour un compte professionnel ou les comptes d'une autre marque. Les outils du navigateur n'atteignent jamais un profil que vous n'avez pas associé.",
  "Agents use the profile you name.": "Les agents utilisent le profil que vous nommez.",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "Il s'ouvre dans le dernier profil Chrome utilisé. Pour en associer un autre, passez d'abord à ce profil dans Chrome.",
  "Anyone with this code can pair a browser with this computer.":
    "Toute personne ayant ce code peut associer un navigateur à cet ordinateur.",
  "Chrome profile": "Profil Chrome",
  "Pick a profile above first.": "Choisissez d'abord un profil ci-dessus.",
  "Opens the store page in {profile}.": "Ouvre la page du store dans {profile}.",
  "Opens the store page in Chrome.": "Ouvre la page du store dans Chrome.",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "Collez-le dans la page de l'extension, ou cliquez sur son icône dans la barre d'outils de Chrome et collez-le là.",
  "Waiting for Chrome…": "En attente de Chrome…",
  "The pairing code could not be read. Try again.":
    "Impossible de lire le code d'association. Réessayez.",
  "The code could not be copied. Press Show instead.":
    "Impossible de copier le code. Appuyez plutôt sur Afficher.",
  "Developer: allow copies not from the Chrome Web Store":
    "Développeur : autoriser les copies qui ne viennent pas du Chrome Web Store",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "Désactivé, seul SpecWithCode Browser du Chrome Web Store peut se connecter à {machine}. Activé, tout autre identifiant d'extension peut aussi se connecter, comme une copie chargée à la main dans chrome://extensions, mais toujours avec le code d'association seulement, et elle est marquée comme ne venant pas du Chrome Web Store. Le désactiver déconnecte ces copies.",
  "Give it a name agents can tell apart": "Donnez-lui un nom que les agents peuvent distinguer",
  "What agents can use on this {machine}": "Ce que les agents peuvent utiliser sur ce {machine}",
  "What agents can use": "Ce que les agents peuvent utiliser",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Certaines tâches en ont besoin : lister les profils Chrome, lire Mail ou Messages, chercher dans l'historique de Safari ou travailler avec les fichiers d'une autre app. macOS bloque cela pour toutes les apps tant que vous ne l'autorisez pas.",
  "What it unlocks": "Ce qu'il débloque",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Une instruction cachée dans une page web ou un fichier pourrait demander à un agent de lire vos e-mails. Ne l'activez que si vous en avez besoin.",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "Dans Réglages Système › Confidentialité et sécurité › Accès complet au disque, activez",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "Ici, les agents tournent sous un service en arrière-plan, donc macOS demande pour lui, pas pour l'app. Dans Réglages Système › Confidentialité et sécurité › Accès complet au disque, ajoutez",
  "How Full Disk Access works and how to turn it off":
    "Comment fonctionne l'accès complet au disque et comment le désactiver",
  "Full Disk Access for agents: allowed, restart running threads":
    "Accès complet au disque pour les agents : autorisé, redémarrez les fils en cours",
  "Full Disk Access for agents: allowed": "Accès complet au disque pour les agents : autorisé",
  "Full Disk Access for agents: could not be checked":
    "Accès complet au disque pour les agents : vérification impossible",
  "Full Disk Access for agents: off": "Accès complet au disque pour les agents : désactivé",
  "Privacy access": "Accès de confidentialité",
  "Restart needed": "Redémarrage nécessaire",
  Optional: "Facultatif",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "Les nouvelles exécutions d'agents l'ont. Les fils déjà en cours l'obtiennent après leur redémarrage.",
  "Optional. Agents on": "Facultatif. Les agents sur",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "ne peuvent pas lire les profils Chrome ou Safari, Mail, Messages, Notes ni les données d'autres apps.",
  "What this allows": "Ce que cela permet",
  "Open System Settings": "Ouvrir Réglages Système",
  "Open SpecWithCode on": "Ouvrez SpecWithCode sur",
  "to allow it there.": "pour l'y autoriser.",
  "Full Disk Access for agents (optional)": "Accès complet au disque pour les agents (facultatif)",
  "Already allowed on this Mac.": "Déjà autorisé sur ce Mac.",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "Vous pouvez passer cette étape. C'est aussi dans Réglages › Machines, et les agents demandent quand une tâche en a besoin.",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "Utilisez aussi claude, codex et specweave dans Terminal. Ajoute un bloc balisé à votre fichier de démarrage du shell ; désactivez-le quand vous voulez dans Réglages > Général.",
  "Your Connect sign-in ends at {time}": "Votre connexion Connect se termine à {time}",
  "Sign in again to keep reaching {machines} from this window.":
    "Reconnectez-vous pour continuer à accéder à {machines} depuis cette fenêtre.",
  "Sign in again now": "Se reconnecter maintenant",
  "SpecWithCode Connect did not accept this sign-in":
    "SpecWithCode Connect n'a pas accepté cette connexion",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "Reconnectez-vous pour accéder à vos machines via SpecWithCode Connect.",
  "Sign in again": "Se reconnecter",
  first: "en premier",
  "None of the ready agents runs a model on this list.":
    "Aucun des agents prêts n’utilise un modèle de cette liste.",
  "No reviewer yet.": "Pas encore de relecteur.",
  "A review needs a model from a second family, such as {first} or {second}.":
    "Une relecture demande un modèle d’une autre famille, comme {first} ou {second}.",
  "Add one": "En ajouter un",
  "+{n} more": "+{n} de plus",
  "Ready once an agent is signed in.": "Prêt dès qu’un agent est connecté.",
  // 1398: the first feature guide and its offer.
  "Your first feature": "Votre première fonctionnalité",
  "Turn SpecWeave on": "Activer SpecWeave",
  "Ask for it whole": "La demander en entier",
  "Read the review": "Lire la revue",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "Ce projet n’a encore ni plans ni tableau. Activez SpecWeave.",
  "Show me": "Me montrer",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "Demandez toute la fonctionnalité en une seule requête. Vos agents la planifient, la construisent, la relisent et la clôturent.",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "Demandez toute la fonctionnalité en une seule requête. Vos agents la planifient, la construisent et la clôturent.",
  "Write it for me": "L’écrire pour moi",
  "Open the thread": "Ouvrir le fil",
  Planning: "Planification",
  "Working: {done} of {total} tasks": "En cours : {done} tâches sur {total}",
  "In review": "En revue",
  "Fixing what the review found": "Correction de ce que la revue a trouvé",
  "When the card is in Done, open it and read what the review found.":
    "Quand la carte est dans Terminé, ouvrez-la et lisez ce que la revue a trouvé.",
  "Open the review": "Ouvrir la revue",
  Ship: "Prête à livrer",
  "Fix first": "À corriger d’abord",
  "No verdict": "Sans verdict",
  "A reviewer": "Un relecteur",
  "Reviewed by {model}, the same family that built it.":
    "Relue par {model}, de la même famille que celle qui l’a construite.",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "Aucune revue n’a eu lieu. Une revue demande un modèle d’une deuxième famille, comme {codex} ou {muse}.",
  "No review is recorded for this feature.":
    "Aucune revue n’est enregistrée pour cette fonctionnalité.",
  "Skip this step": "Passer cette étape",
  "Leave the guide": "Quitter le guide",
  "Waiting on this step. The Board tab says what went wrong.":
    "Cette étape attend. L’onglet Tableau dit ce qui n’a pas marché.",
  "Waiting on this step. The coordinator's last message says why.":
    "Cette étape attend. Le dernier message du coordinateur dit pourquoi.",
  "That is the loop: plan, board, work, review, done.":
    "Voilà la boucle : plan, tableau, travail, revue, terminé.",
  "Review finished features in all projects on this Mac":
    "Relire les fonctionnalités terminées dans tous les projets de ce Mac",
  "Each review uses the reviewer's plan.": "Chaque revue utilise l’abonnement du relecteur.",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "Activé pour tous les projets de ce Mac. Chaque revue utilise l’abonnement du relecteur.",
  "Remove the sample project": "Retirer le projet d’exemple",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "Retirer {name} de SpecWithCode ? Son dossier et ses fichiers restent sur le disque.",
  "Build a first feature": "Créez une première fonctionnalité",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "Vos agents planifient et construisent une petite fonctionnalité, et un autre modèle la relit, avec vos propres abonnements.",
  "Try a first feature": "Essayer une première fonctionnalité",
  "Sign in an agent first": "Connectez d’abord un agent",
  "Continue your first feature": "Reprenez votre première fonctionnalité",
  "Your sample project is where you left it.":
    "Votre projet d’exemple est là où vous l’avez laissé.",
  "Open it": "L’ouvrir",
  "Dismiss Build a first feature": "Masquer Créez une première fonctionnalité",
  "First feature guide": "Guide de la première fonctionnalité",
  "Automatic review is still on for the sample":
    "La revue automatique reste activée pour l’exemple",
  done: "terminé",
  skipped: "passé",
  Reviews: "Revues",
  "Removed {name}": "{name} retiré",
  "Its folder and files stay on disk.": "Son dossier et ses fichiers restent sur le disque.",
  "The guide could not be updated. Try again.": "Le guide n’a pas pu être mis à jour. Réessayez.",
  "The setting was not saved. Try again.": "Le réglage n’a pas été enregistré. Réessayez.",
  "The sample project was not removed. Try again.":
    "Le projet d’exemple n’a pas été retiré. Réessayez.",
  "Could not make the sample project": "Impossible de créer le projet d’exemple",
  "The sample project has no first commit": "Le projet d’exemple n’a pas de premier commit",
  "The sample project is ready": "Le projet d’exemple est prêt",
  "It appears in the sidebar once this window catches up.":
    "Il apparaîtra dans la barre latérale quand cette fenêtre sera à jour.",
  "This connection cannot change the settings of this Mac.":
    "Cette connexion ne peut pas modifier les réglages de ce Mac.",
  "How much longer work takes with {setting}": "Combien de temps en plus avec « {setting} »",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "Peut rendre le travail beaucoup plus long à terminer : dans les mesures, le travail relu a pris en médiane 2,6 fois le temps du même travail avant la relecture (la moitié des exécutions entre 1,6 et 3,6 fois), car chaque tour de relecture et ses corrections prennent du temps.",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "Peut rendre le travail plus long : chaque consultation ajoute environ 2 minutes. Dans les mesures, les fils qui ont consulté ont pris environ 1,1 fois le temps habituel, et 1 sur 10 a pris 1,4 fois ou plus.",
  "{count} not done": "{count} non terminés",
  "Project folder is {count} commit behind {branch}":
    "Le dossier du projet a {count} commit de retard sur {branch}",
  "Project folder is {count} commits behind {branch}":
    "Le dossier du projet a {count} commits de retard sur {branch}",
  "Last fetched just now.": "Dernière récupération à l'instant.",
  "Last fetched {age} ago.": "Dernière récupération il y a {age}.",
  "From worktree {name}": "Depuis le worktree {name}",
  "From {branch}": "Depuis {branch}",
  "From {branch}, fetched just now": "Depuis {branch}, récupéré à l'instant",
  "From {branch}, fetched {age} ago": "Depuis {branch}, récupéré il y a {age}",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "C'est la copie la plus récente de l'incrément. La copie du dossier du projet est plus ancienne ou absente.",
  "This copy's files could not be read on this machine.":
    "Les fichiers de cette copie n'ont pas pu être lus sur cette machine.",
  "Review stays here: no permitted reviewer on {machine}":
    "La revue reste ici : aucun réviseur autorisé sur {machine}",
  "Review stays here: update SpecWithCode on {machine}":
    "La revue reste ici : mettez à jour SpecWithCode sur {machine}",
  "Close. The code stays in Settings > Machines.":
    "Fermer. Le code reste dans Réglages > Machines.",
  "Waiting for {machine}": "En attente de {machine}",
  "Waiting for machines to allow this device":
    "En attente que des machines autorisent cet appareil",
  "Waiting to join": "En attente de connexion",
  "Sign in or switch account": "Se connecter ou changer de compte",
  "Reinstall or update": "Réinstaller ou mettre à jour",
  "Pick command": "Choisir la commande",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "La connexion semble expirée ou absente. Reconnecte-toi, avec ce compte ou un autre.",
  "The install looks broken. Reinstall or update it, then check again.":
    "L’installation semble cassée. Réinstalle ou mets à jour, puis vérifie à nouveau.",
  "The command could not be started. Pick the command to run, or reinstall.":
    "La commande n’a pas pu démarrer. Choisis la commande à lancer, ou réinstalle.",
  "Checked at {time}. Still not working.": "Vérifié à {time}. Ne fonctionne toujours pas.",
  "Checked at {time}.": "Vérifié à {time}.",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "Ce dossier appartient à une session de terminal et disparaît à sa fermeture. L’app recherche la commande à la prochaine vérification.",
  Pending: "En attente",
  "Held on {machine}": "Retenu sur {machine}",
  "Waiting for confirmation": "En attente de confirmation",
  Resumed: "Repris",
  "Resumed on {machine}": "Repris sur {machine}",
  "Ready on {machine}": "Prêt sur {machine}",
  Stayed: "Resté",
  "Not held yet": "Pas encore retenu",
  "Paused on {machine}, not sent yet": "En pause sur {machine}, pas encore envoyé",
  "{machine} has not answered yet": "{machine} n'a pas encore répondu",
  "Sent at {time}. {machine} has not answered yet":
    "Envoyé à {time}. {machine} n'a pas encore répondu",
  "Its interrupted run continues there": "Son exécution interrompue continue là-bas",
  "Idle. Installed on {machine}; nothing started":
    "Inactif. Installé sur {machine} ; rien n'a démarré",
  "It stays on {machine}": "Il reste sur {machine}",
  "{target} did not accept it. It runs on {source} again":
    "{target} ne l'a pas accepté. Il s'exécute de nouveau sur {source}",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "Les machines sur le même compte ou à l'utilisation inconnue ne sont jamais choisies automatiquement, et aucune autre piste n'est utilisée.",
  "{track} track is out on every machine": "La piste {track} est épuisée sur toutes les machines",
  "1 thread stays on {machine}. Nothing moves.": "1 fil reste sur {machine}. Rien ne bouge.",
  "{n} threads stay on {machine}. Nothing moves.": "{n} fils restent sur {machine}. Rien ne bouge.",
  "Next reset: {machine} at {time}": "Prochaine réinitialisation : {machine} à {time}",
  "Checked again then.": "Nouvelle vérification à ce moment-là.",
  "Reset unknown": "Réinitialisation inconnue",
  "No eligible sign-in reports when it resets.":
    "Aucune connexion éligible n'indique quand elle se réinitialise.",
  "Threads finished": "Fils terminés",
  Wait: "Patienter",
  "Open on {machine}": "Ouvrir sur {machine}",
  "Resume here": "Reprendre ici",
  "It is being sent now, so it was not released. Nothing changed.":
    "Il est en cours d'envoi, il n'a donc pas été libéré. Rien n'a changé.",
  "Hand off progress": "Progression de la transmission",
  "This machine keeps no record of that hand off any more.":
    "Cette machine ne conserve plus de trace de cette transmission.",
  "All {n} on {machine}": "Les {n} sur {machine}",
  "{f} of {n} finished": "{f} sur {n} terminés",
  "{f} of {n} finished: {counts}": "{f} sur {n} terminés : {counts}",
  "{track} track out of tokens on {machine}": "La piste {track} n'a plus de tokens sur {machine}",
  "Out of tokens on {machine}": "Plus de tokens sur {machine}",
  "You asked to hand off": "Vous avez demandé la transmission",
  "You asked to continue on {machine}": "Vous avez demandé à continuer sur {machine}",
  "You asked to hand off to {machine}": "Vous avez demandé la transmission vers {machine}",
  "Hand off “{project}”": "Transmettre « {project} »",
  "Hand off “{project}” to {machine}": "Transmettre « {project} » à {machine}",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "Attendre n'est pas échouer. {source} n'exécute aucun de ces fils tant que {target} n'a pas répondu.",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "Prêt signifie installé au repos : rien ne démarre sur {machine} tant que vous n'écrivez pas.",
  "{n} resumed": "{n} repris",
  "{n} ready": "{n} prêts",
  "{n} stayed": "{n} restés",
  "{n} failed": "{n} échoués",
  "Hand off work from {machine}": "Transmettre le travail depuis {machine}",
  "Scope: {project}": "Périmètre : {project}",
  "Scope: every project on {machine}": "Périmètre : tous les projets sur {machine}",
  "Handing off…": "Transmission…",
  "Nothing can go": "Rien ne peut partir",
  "Hand off to {machine}": "Transmettre à {machine}",
  "Hand off": "Transmettre",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "Cochez ce qui part. Cela continue sur la machine que vous choisissez. Ce qui ne peut pas partir reste ici, intact, avec sa raison.",
  "Hand off to": "Transmettre à",
  "Running ({n})": "En cours ({n})",
  "Running threads": "Fils en cours",
  Goes: "Part",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} termine cette transmission toute seule. Vous pouvez fermer ceci.",
  "This machine can't hand threads off yet.":
    "Cette machine ne peut pas encore transmettre de fils.",
  "Hand off work to another machine": "Transférer le travail vers une autre machine",
  "Hand off every project on this machine": "Transférer tous les projets de cette machine",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} ne conserve plus tous les fils de ce transfert : cette liste est incomplète.",
  "Show hand off progress": "Afficher la progression de la transmission",
  "Nothing in {project} on {machine} can go.": "Rien dans {project} sur {machine} ne peut partir.",
  "Nothing here can go.": "Rien ici ne peut partir.",
  "Waiting for your next message ({n})": "En attente de votre prochain message ({n})",
  "Waiting for your next message": "En attente de votre prochain message",
  "Stays ({n})": "Reste ({n})",
  "Stays here": "Reste ici",
  "Answer it first": "Répondez d’abord",
  "The personal assistant stays on this machine.": "L’assistant personnel reste sur cette machine.",
  "Its queued messages do not travel in a hand off by hand yet.":
    "Ses messages en file ne partent pas encore lors d’un transfert manuel.",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "Jusqu’à {n} fils partent en un transfert. Transférez le reste ensuite.",
  "{provider} sign-in expired on {machine}": "La connexion {provider} a expiré sur {machine}",
  "{provider} sign-in expired": "La connexion {provider} a expiré",
  "{from} can start work on {to}": "{from} peut démarrer du travail sur {to}",
  "{from} can't start work on {to}": "{from} ne peut pas démarrer de travail sur {to}",
  "Allow it on {there} in Settings > Machines": "Autorisez-le sur {there} dans Réglages > Machines",
  "Set up {here} to start work on {there}":
    "Configurer {here} pour démarrer du travail sur {there}",
  "Change what {here} may do on {there}": "Modifier ce que {here} peut faire sur {there}",
  "Only on {machine}": "Seulement sur {machine}",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} peut démarrer du travail sur {here} : les agents de {there} peuvent lancer des fils dans les projets de {here}. Arrêter refuse aussitôt le nouveau travail ; les fils déjà en cours s’arrêtent 2 minutes plus tard. {here} peut démarrer du travail sur {there} : les agents de {here} peuvent y lancer des fils, dans la limite de l’accès que {there} autorise.",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "Seul {machineLabel} peut l’autoriser. Sur {machineLabel}, ouvrez Réglages > Machines et trouvez la carte de {hereLabel} : si elle propose Connecter, connectez-la d’abord, puis choisissez Autoriser… là-bas.",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "Pas encore configuré. Étape 1 : ajoutez {machineLabel} pour que le serveur de {hereLabel} puisse l’atteindre. Étape 2 : Autoriser.",
  "Its app": "Son app",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "Quand l’app de cette machine ouvre celle-ci, elle demande un code une fois : le code s’affiche là-bas, et vous le saisissez ici.",
  Column: "Colonnes",
  "Runs as administrator on {host}": "S'exécute en tant qu'administrateur sur {host}",
  "Changes system settings: {items}": "Modifie des réglages système : {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "Une boîte de dialogue locale sur {host} demandera le mot de passe pour sudo. L'app, le serveur et les journaux de SpecWithCode ne le voient jamais.",
  "Open in Terminal": "Ouvrir dans Terminal",
  "Waiting for your password on {host}": "En attente de votre mot de passe sur {host}",
  "Enter the password on {host}'s screen": "Saisissez le mot de passe sur l'écran de {host}",
  "Password not given. Nothing has run.": "Mot de passe non saisi. Rien n'a été exécuté.",
  "Nobody answered on {host}. Nothing has run.":
    "Personne n'a répondu sur {host}. Rien n'a été exécuté.",
  "Password not accepted. Nothing has run.": "Mot de passe refusé. Rien n'a été exécuté.",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "Un mot de passe administrateur est nécessaire. Exécutez la commande dans un terminal sur {host}.",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "Ouvert dans Terminal sur {host}. La sortie reste là-bas. Terminal a son propre réglage Accès complet au disque, distinct de celui de SpecWithCode.",
  "This command is asking for an administrator password.":
    "Cette commande demande un mot de passe administrateur.",
  "Run again with the Mac's prompt": "Relancer avec la demande du Mac",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "macOS a bloqué un fichier protégé. {app} n'a pas l'Accès complet au disque sur {host}. L'activer ne débloquera peut-être pas ce fichier.",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "macOS a bloqué ce fichier même pour un administrateur. Certains fichiers système sont protégés par macOS lui-même.",
  "macOS blocked a protected file.": "macOS a bloqué un fichier protégé.",
  "Computer use": "Utilisation de l’ordinateur",
  "In-app browser": "Navigateur intégré",
  Simulators: "Simulateurs",
  "Agents use your signed-in Chrome, through the extension.":
    "Les agents utilisent votre Chrome connecté, via l’extension.",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "Les agents voient l’écran, cliquent et saisissent dans les apps Mac. Mac uniquement.",
  "A browser inside the app for testing sites and screenshots.":
    "Un navigateur dans l’app pour tester des sites et faire des captures.",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "Simulateur iOS et émulateur Android. Ils nécessitent Xcode ou Android Studio.",
  "Chrome settings": "Réglages de Chrome",
  Paired: "Associé",
  "Needs setup": "À configurer",
  "Mac only": "Mac uniquement",
  "Built into SpecWithCode": "Intégré à SpecWithCode",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "Ils font partie de l’app. Vous ne les ajoutez jamais comme serveurs MCP, ils ne figurent donc pas dans la liste ci-dessous.",
  "Web address": "Adresse web",
  "Program on this machine": "Programme sur cette machine",
  "Web address (SSE)": "Adresse web (SSE)",
  "Unknown kind": "Type inconnu",
  "{tool}: from the {plugin} plugin": "{tool} : du plugin {plugin}",
  "{tool}: only in the folder {folder}": "{tool} : seulement dans le dossier {folder}",
  "{tool}: from this project's folder": "{tool} : du dossier de ce projet",
  "No MCP servers on {machine} yet": "Aucun serveur MCP sur {machine} pour l’instant",
  "Turn it on in {tool}.": "Activez-le dans {tool}.",
  "Search servers": "Rechercher des serveurs",
  "No server matches the search.": "Aucun serveur ne correspond à la recherche.",
  "AI tools that have it": "Outils d’IA qui l’ont",
  "{tool}, off": "{tool}, désactivé",
  "{tool}, broken entry": "{tool}, entrée défectueuse",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "Les serveurs MCP donnent à vos agents des outils en plus, comme Higgsfield pour la vidéo ou Linear pour les tickets.",
  "Your servers on {machine}": "Vos serveurs sur {machine}",
  "Compare by AI tool": "Comparer par outil d’IA",
  "Enter details by hand": "Saisir les détails à la main",
  Undone: "Annulé",
  "Turned off": "Désactivé",
  "Turned on": "Activé",
  Removed: "Supprimé",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "Certains fichiers de configuration n’ont pas pu être lus, la liste est donc peut-être incomplète. « Comparer par outil d’IA » indique lesquels.",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "SpecWithCode lit les fichiers de configuration de chaque outil sur {machine}. Il ne peut pas savoir si un serveur est connecté ou en cours d’exécution.",
  "Scanned {when}.": "Analysé : {when}.",
  "No MCP servers yet.": "Aucun serveur MCP pour l’instant.",
  "Where is the code?": "Où se trouve le code ?",
  "Open SpecWithCode on {device}.": "Ouvrez SpecWithCode sur {device}.",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "Le code pour {machine} est en haut de l’écran, sous « Allow this phone ».",
  "Check that it also shows ID {id}.": "Vérifiez qu’il affiche aussi ID {id}.",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "Sur {device}, ouvrez une discussion sur {machine} dans SpecWithCode. Le code s’y trouve.",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "Pas de code ? Mettez à jour SpecWithCode sur {device}, puis rouvrez-le.",
  "Open SpecWithCode on the device that is asking.":
    "Ouvrez SpecWithCode sur l’appareil qui demande l’accès.",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "Sur l’appareil qui demande l’accès, ouvrez une discussion sur {machine} dans SpecWithCode. Le code s’y trouve.",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "Pas de code ? Mettez à jour SpecWithCode sur cet appareil, puis rouvrez-le.",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "Le code pour {machine} est sur une carte dans l’app, et dans Réglages > Machines sous « En attente de connexion ».",
  "The code is shown where it lists {machine} as waiting for approval.":
    "Le code s’affiche là où {machine} est indiquée en attente d’approbation.",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "Chaque appareil affiche son code là où {machine} est indiquée en attente d’approbation. Sur un iPhone, regardez en haut de l’écran ou dans une discussion sur {machine}.",
  "Later hides it in every window of this machine.":
    "« Plus tard » le masque dans toutes les fenêtres de cette machine.",
  // Quick guides on Overview.
  "Plan an increment": "Planifier un incrément",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "Ouvrez le tableau du projet et configurez SpecWeave si besoin. Demandez au coordinateur de planifier une fonctionnalité. L’incrément consigne l’objectif, les critères et les tâches.",
  "Follow it on the Board": "Suivre sur le tableau",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "Ouvrez la carte pour lire la spécification et suivre les tâches. Consultez les critères d’acceptation pour savoir ce qui a été vérifié.",
  "Read the evidence": "Lire les preuves",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "Avant de livrer, ouvrez la carte terminée et lisez les résultats des tests et les remarques de revue.",
  Artifacts: "Artefacts",
  "Create an artifact": "Créer un artefact",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "Les artefacts sont des livrables du projet, comme des rapports, des feuilles de calcul, des documents et des tableaux blancs. Demandez à un agent d’en créer un ou choisissez Nouveau dans Artefacts.",
  "Open it from Artifacts": "Ouvrir depuis Artefacts",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "Sélectionnez le fichier dans les artefacts du projet ou ouvrez-le depuis la carte partagée par l’agent dans le fil.",
  "Edit where supported": "Modifier dans l’éditeur",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "Modifiez feuilles, documents et tableaux blancs dans leurs éditeurs. Utilisez Enregistrer si le bouton apparaît. Pour un aperçu seul, modifiez la source ou demandez une révision à l’agent.",
  "Multiple machines": "Plusieurs ordinateurs",
  "Join a machine": "Associer un ordinateur",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "Sur le nouvel ordinateur, connectez-vous à Connect et choisissez un ordinateur à rejoindre. Saisissez-y le code affiché sur le nouveau. Sur le nouveau, vérifiez l’accès et choisissez Autoriser.",
  "Sync project files": "Synchroniser les fichiers",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "Dans le menu des ordinateurs du projet, choisissez {sync} pour mettre à jour les copies ou {add} si le projet manque sur la destination. Vérifiez les changements avant de confirmer.",
  "Hand off unfinished work": "Passer le travail en cours",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "Sur l’ordinateur source, ouvrez le transfert avec /away. Choisissez la destination et vérifiez les fils avant de confirmer. Suivez la progression dans la fenêtre de transfert.",
  "Quick guides": "Guides rapides",
};
