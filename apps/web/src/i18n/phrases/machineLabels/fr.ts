import type { PhraseCatalog } from "../../phrases";

/** Which machine the window, the coordinator and its messages are on (1427). */
export const machineLabelsFr: PhraseCatalog = {
  "Window on {machine}": "Fenêtre sur {machine}",
  "This window runs on {machine}": "Cette fenêtre s’exécute sur {machine}",
  "{machine}'s coordinator": "Coordinateur de {machine}",
  "Showing {machine}'s coordinator. This window runs on {window}.":
    "Affiche le coordinateur de {machine}. Cette fenêtre tourne sur {window}.",
  "this window": "cette fenêtre",
  "Coordinator on {machine} · {model}": "Coordinateur sur {machine} · {model}",
  "To {machine}'s coordinator": "Au coordinateur de {machine}",
  "Restart {machine} to update": "Redémarrer {machine} pour mettre à jour",
  "Update {machine} now": "Mettre à jour {machine} maintenant",
  "Retry update on {machine}": "Réessayer la mise à jour sur {machine}",
  "{machine} is not connected. Changes can be made once it reconnects.":
    "{machine} n’est pas connectée. Les modifications seront possibles une fois reconnectée.",
  "{machine} · this window": "{machine} · cette fenêtre",
  "{machine} joins {project}. Each machine keeps its own coordinator: linking moves nothing.":
    "{machine} rejoint {project}. Chaque machine garde son propre coordinateur : la liaison ne déplace rien.",
  "Each machine keeps its own coordinator. To continue {main}'s conversation on {machine}, use Continue here after linking.":
    "Chaque machine garde son propre coordinateur. Pour continuer la conversation de {main} sur {machine}, utilisez Continuer ici après la liaison.",
  "Link {machine} to this project. {machine} gives up its own goal and instructions: it follows this project's from now on. Each machine keeps its own coordinator, and {machine}'s workers keep running. Files are not copied.":
    "Lier {machine} à ce projet. {machine} abandonne son propre objectif et ses instructions : il suit désormais ceux de ce projet. Chaque machine garde son propre coordinateur, et les workers de {machine} continuent de tourner. Les fichiers ne sont pas copiés.",
  "{project} is one project on {main} and {machine}. Each machine keeps its own coordinator.":
    "{project} est un seul projet sur {main} et {machine}. Chaque machine garde son propre coordinateur.",
  "Each machine keeps its own coordinator, and the workers on {machine} keep running. To send {machine} work from {main}, choose Allow on {machine}'s card in Settings > Machines.":
    "Chaque machine garde son propre coordinateur, et les workers de {machine} continuent de tourner. Pour envoyer du travail à {machine} depuis {main}, choisissez Autoriser sur la carte de {machine} dans Réglages > Machines.",
  "Make these one project. Each machine keeps its own coordinator, and the workers on both keep running. Files are not copied.":
    "En faire un seul projet. Chaque machine garde son propre coordinateur, et les workers des deux continuent de tourner. Les fichiers ne sont pas copiés.",
  // Why the machine menu cannot open a machine (1517).
  "Could not connect to {machine}. Choose Connect… to try again.":
    "Impossible de se connecter à {machine}. Choisissez « Connecter… » pour réessayer.",
  "Waiting for approval: type {code} on {machine} or on a device it allows":
    "En attente d’approbation : saisissez {code} sur {machine} ou sur un appareil que {machine} autorise",
  "{machine} is offline on SpecWithCode Connect":
    "{machine} est hors ligne sur SpecWithCode Connect",
  "Choose Connect… to open {machine}": "Choisissez « Connecter… » pour ouvrir {machine}",
  "Sign in to SpecWithCode Connect on this device to open {machine}":
    "Connectez-vous à SpecWithCode Connect sur cet appareil pour ouvrir {machine}",
  "Away from {machine}? Type the code in SpecWithCode on a phone or computer {machine} already allows.":
    "Loin de {machine} ? Saisissez le code dans SpecWithCode sur un téléphone ou un ordinateur que {machine} autorise déjà.",
  "Away from a machine? Type its code in SpecWithCode on a phone or computer that machine already allows.":
    "Loin d’une machine ? Saisissez son code dans SpecWithCode sur un téléphone ou un ordinateur que cette machine autorise déjà.",
  // Machine hardware specs and live load summary (1610).
  "{cores} cores": "{cores} cœurs",
  "{memory} GB RAM": "{memory} Go de RAM",
  Busy: "Occupée",
  "Busy: {reasons}": "Occupée : {reasons}",
  "{count} running · {memory} GB free": "{count} en cours · {memory} Go libres",
  "{count} running": "{count} en cours",
  "Idle · {memory} GB free": "Disponible · {memory} Go libres",
  "No active runs": "Disponible",
  "low disk ({memory} GB free)": "espace disque faible ({memory} Go libres)",
  "low memory ({memory} GB free)": "mémoire faible ({memory} Go libres)",
  "high CPU load ({load}/core)": "charge CPU élevée ({load}/cœur)",
  "{active}/{cap} active runs": "{active}/{cap} exécutions actives",
};
