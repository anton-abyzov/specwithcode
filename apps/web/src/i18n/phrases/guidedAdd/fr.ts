import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddFr: PhraseCatalog = {
  "The machine did not confirm the change.": "La machine n’a pas confirmé la modification.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "Utilisez un nom qui commence par une lettre : lettres, chiffres, - et _.",
  "Tick at least one tool.": "Cochez au moins un outil.",
  "Fill in {key} first.": "Renseignez d’abord {key}.",
  "The machine did not show the change.": "La machine n’a pas affiché la modification.",
  "Add a server": "Ajouter un serveur",
  "Add {server}": "Ajouter {server}",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "Collez ce que fournit la page d’installation du serveur : une adresse web, une commande ou un bloc de paramètres.",
  "Web address, command or settings block": "Adresse web, commande ou bloc de paramètres",
  "Popular servers": "Serveurs populaires",
  "What will be added": "Ce qui sera ajouté",
  Kind: "Type",
  Address: "Adresse",
  "In each tool, if the server asks for it.": "Dans chaque outil, si le serveur le demande.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "C’est un programme. Il s’exécutera sur chaque machine que vous cochez, avec les droits de votre compte.",
  "Which AI tools get it": "Quels outils d’IA le reçoivent",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode ne peut pas ajouter d’adresses web à {tool}",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "Chaque outil tient sa propre liste. Un fil voit ce serveur quand l’outil sur lequel il tourne est coché. Les fils Grok Build lisent la liste de Claude Code.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Les autres outils d’IA, comme Cursor ou Gemini CLI, apparaissent ici une fois installés sur {machine}.",
  Where: "Où",
  "Also add on": "Ajouter aussi sur",
  "This overlaps with something built in": "Cela recoupe une fonction intégrée",
  "Open {page}: {tool}": "Ouvrir {page} : {tool}",
  "Add anyway": "Ajouter quand même",
  "Checking {machine}…": "Vérification de {machine}…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "Rien n’est écrit tant que vous n’enregistrez pas. Une sauvegarde est conservée, vous pouvez donc annuler.",
  "Cannot be added on {machine}": "Ajout impossible sur {machine}",
  "Not added": "Non ajouté",
  "Where it was added": "Où il a été ajouté",
  "One step left: sign in once in each tool":
    "Plus qu’une étape : connectez-vous une fois dans chaque outil",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "Si {server} demande une connexion, faites-le une fois dans chaque outil. SpecWithCode ne peut pas voir si vous êtes connecté, il ne le devine donc pas.",
  "In a terminal on {machine}, run": "Dans un terminal sur {machine}, exécutez",
  "Tools pick the change up when they next start.":
    "Les outils prennent en compte la modification à leur prochain démarrage.",
  "This sign-in cannot change files on {machine}":
    "Cette connexion ne peut pas modifier les fichiers sur {machine}",
  "Update SpecWithCode on {machine} to add servers from here.":
    "Mettez à jour SpecWithCode sur {machine} pour ajouter des serveurs depuis ici.",
  "None of the ticked AI tools is installed on {machine}.":
    "Aucun des outils d’IA cochés n’est installé sur {machine}.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "Un outil sur {machine} a déjà un serveur nommé {name}. {machine} sera ignorée. Renommez celui-ci ou supprimez l’autre pour inclure cette machine.",
  "Agents here already browse and click in your signed-in Chrome.":
    "Ici, les agents naviguent et cliquent déjà dans votre Chrome connecté.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "Ce serveur ajoute les outils de développement de Chrome, comme les traces de performance et les journaux réseau.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "Ici, les agents ouvrent déjà des pages, cliquent et font des captures d’écran dans le navigateur intégré.",
  "This server adds a separate browser that it starts itself.":
    "Ce serveur ajoute un navigateur distinct qu’il lance lui-même.",
  "Agents here already see the screen, click and type in Mac apps.":
    "Ici, les agents voient déjà l’écran, cliquent et saisissent du texte dans les apps Mac.",
  "This server adds its own way of controlling the screen.":
    "Ce serveur ajoute sa propre façon de contrôler l’écran.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "Ici, les agents ouvrent déjà l’iOS Simulator et l’Android Emulator.",
  "This server adds its own simulator commands.":
    "Ce serveur ajoute ses propres commandes de simulateur.",
  "On {machine} only.": "Sur {machine} uniquement.",
  "Save on {machines}": "Enregistrer sur {machines}",
  "This is not a web address, a command or a settings block.":
    "Ce n’est ni une adresse web, ni une commande, ni un bloc de paramètres.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "C’est un serveur SSE. SpecWithCode ajoute les adresses web qui utilisent streamable HTTP ; demandez cette adresse à l’éditeur.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "Le chemin du programme {command} est relatif, il ne désignerait donc pas le même fichier pour chaque outil. Utilisez le chemin complet.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode ne peut pas reporter l’option {flag} de {cli} vers les autres outils. Supprimez-la ou utilisez « Saisir les détails à la main ».",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Cette commande utilise {feature}, ce qu’un fichier de paramètres ne peut pas contenir. Collez la commande simple qui lance le serveur.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode lit les lignes « {cli} mcp add … ». Celle-ci est « {cli} mcp {verb} ».",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "Le paramètre « {key} » ne fonctionne que dans l’outil pour lequel ce bloc a été écrit, SpecWithCode ne peut donc pas l’ajouter aux autres. Supprimez-le ou utilisez « Saisir les détails à la main ».",
  "This block has {count} servers. Paste one at a time.":
    "Ce bloc contient {count} serveurs. Collez-en un à la fois.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "Images et vidéo. Connexion dans le navigateur, utilise vos crédits Higgsfield.",
  "In the browser, after you add it. No key to paste.":
    "Dans le navigateur, après l’ajout. Aucune clé à coller.",
  "Generations use your Higgsfield credits at the standard rates.":
    "Les générations utilisent vos crédits Higgsfield aux tarifs standard.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Tickets, pull requests, recherche de code. Nécessite un jeton d’accès personnel.",
  "With a GitHub personal access token, pasted below.":
    "Avec un jeton d’accès personnel GitHub, collé ci-dessous.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "Les guides de GitHub pour Claude Code et Codex utilisent un jeton d’accès personnel.",
  "GitHub personal access token": "Jeton d’accès personnel GitHub",
  "Issues and projects. Browser sign-in.": "Tickets et projets. Connexion dans le navigateur.",
  "Pages and databases. Browser sign-in.":
    "Pages et bases de données. Connexion dans le navigateur.",
  "Only members of a workspace can connect; guests are refused.":
    "Seuls les membres d’un espace de travail peuvent se connecter ; les invités sont refusés.",
  "Errors and traces. Browser sign-in.": "Erreurs et traces. Connexion dans le navigateur.",
  "Current library docs. No sign-in.": "Documentation à jour des bibliothèques. Sans connexion.",
  "None needed. An API key from Context7 raises the limits.":
    "Aucune requise. Une clé API de Context7 relève les limites.",
  "Designs and components. Browser sign-in.":
    "Designs et composants. Connexion dans le navigateur.",
  "How many calls you get depends on your Figma plan and seat.":
    "Le nombre d’appels dont vous disposez dépend de votre forfait et de votre siège Figma.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma n’admet que les outils d’IA de sa propre liste, comme Claude Code et Cursor.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine} exécute une version qui ne peut pas vous montrer une modification avant qu’elle soit écrite. Après la mise à jour, cette page affiche la zone d’ajout.",
  "Pick one below, or paste what the server's setup page gives you.":
    "Choisissez-en un ci-dessous ou collez ce que fournit la page d’installation du serveur.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} ouvre une fenêtre de navigateur pour la connexion. SpecWithCode ne peut pas voir si vous êtes connecté, il ne le devine donc pas.",
  "{machine} did not answer": "{machine} n’a pas répondu",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "Connexion",
  "a server": "un serveur",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "Le chemin {path} est relatif, donc chaque outil le chercherait dans un dossier différent. Utilisez le chemin complet.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "L’argument {argument} utilise une variable du shell, qu’un fichier de réglages ne peut pas contenir. Mettez la vraie valeur à sa place.",
  "This block turns the server off. Remove “{key}” to add it.":
    "Ce bloc désactive le serveur. Retirez « {key} » pour l’ajouter.",
  "This command has a quote that is never closed. Paste the whole command.":
    "Cette commande contient un guillemet qui n’est jamais fermé. Collez la commande entière.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Cette commande en exécute une autre à l’intérieur, ce qu’un fichier de réglages ne peut pas contenir. Collez la commande simple qui démarre le serveur.",
};
