import type { PhraseCatalog } from "../../phrases";

/** Settings' five areas and the pages that took General's rows (1685). */
export const settingsAreasFr: PhraseCatalog = {
  "{area} pages": "Pages de {area}",
  "Open Keybindings": "Ouvrir les raccourcis",
  Voice: "Voix",
  Photos: "Photos",
  Diffs: "Diffs",
  "Thread behavior": "Comportement des fils",
  "Power and background work": "Alimentation et travail en arrière-plan",
  Tools: "Outils",
  Composer: "Zone de saisie",
  "Photo approval": "Approbation des photos",
  "Whether photos you send Persi need your approval will be set here.":
    "C’est ici que vous choisirez si les photos envoyées à Persi demandent votre approbation.",
  "Live voice with OpenAI": "Voix en direct avec OpenAI",
  "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.":
    "La voix intégrée est activée par défaut. Elle est sans frais de voix et ne nécessite aucune clé API. Les réponses de Persi passent par votre compte d’agent.",
  "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.":
    "Si vous activez GPT-Live, le son est envoyé à OpenAI. OpenAI facture votre compte API séparément de votre abonnement à ChatGPT ou à votre agent de programmation.",
  "Dictation keyboard shortcut": "Raccourci clavier de dictée",
  "Set with the other shortcuts on the Keybindings page.":
    "Se règle avec les autres raccourcis sur la page Keybindings.",
  "On for {on} of {total} machines": "Activé sur {on} machines sur {total}",
  "On for {on} of {total} copies": "Activé dans {on} copies sur {total}",
  "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "Vos machines diffèrent : activé sur {onNames}, désactivé sur {offNames}. Basculer l’active sur toutes les machines.",
  "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy.":
    "Les copies de ce projet diffèrent : activé sur {onNames}, désactivé sur {offNames}. Basculer l’active dans toutes les copies.",
  Differs: "Varie",
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.":
    "Les machines ou copies modifiées par cette page ont des valeurs différentes. Basculer leur donne à toutes la même valeur.",
  Tracks: "Pistes",
  "Sign in needed": "Connexion requise",
  "Sign-in not checked yet": "Connexion pas encore vérifiée",
  "Not ready": "Pas prêt",
  "Not on this machine": "Absent de cette machine",
  "{percent}% used": "{percent} % utilisé",
  "Open full usage": "Ouvrir toute l’utilisation",
  "{name} is now number {position}": "{name} est maintenant en position {position}",
  "Move to top": "Placer en haut",
  "Move {name}": "Déplacer {name}",
  "Reorder {name}, position {position}. Option and an arrow key moves it.":
    "Réordonner {name}, position {position}. Option et une flèche le déplacent.",
  "Show the {count} other sources for {name}": "Afficher les {count} autres sources de {name}",
  "Only the first source is kept for a model; the others follow the Sources order below.":
    "Seule la première source d’un modèle est enregistrée ; les autres suivent l’ordre des Sources ci-dessous.",
  "Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.":
    "Ordre par défaut. Faites glisser, ou utilisez ⌥↑ et ⌥↓, pour le personnaliser.",
  "This source never runs first by itself here: it is billed per use, its billing is unknown, or this track does not run on it.":
    "Cette source ne passe jamais d’elle-même en premier ici : elle est facturée à l’usage, sa facturation est inconnue, ou cette piste ne l’utilise pas.",
  AI: "IA",
  Instructions: "Instructions",
  Defaults: "Par défaut",
  "Manage providers": "Gérer les fournisseurs",
  "Built-in choice": "Choix intégré",
  "{model} on {source}": "{model} sur {source}",
  "{title} is the same on every machine": "{title} est désormais identique sur chaque machine",
  "Your machines use different models here.": "Vos machines utilisent des modèles différents ici.",
  "(other settings)": "(autres réglages)",
  "Use this on all machines": "Utiliser sur toutes les machines",
  "Not connected, so not updated: {machines}.":
    "Non connectées, donc non mises à jour : {machines}.",
  "Shows {machine} alone, so a change stays there.":
    "Affiche {machine} seule, pour qu’un changement y reste.",
  "{count} more off or not installed.": "{count} autres désactivés ou non installés.",
  "Settings, with AI on its own": "Réglages, avec l’IA à part",
  "{percy}, {machines}, {projects} and {app} list their pages beside them, AI holds {models}, {providers}, {instructions}, integrations, skills and mods, and each page says This project, This machine or This device.":
    "{percy}, {machines}, {projects} et {app} listent leurs pages à côté, IA regroupe {models}, {providers}, {instructions}, les intégrations, les skills et les mods, et chaque page indique Ce projet, Cette machine ou Cet appareil.",
  "{title} is the same on every connected machine":
    "{title} est désormais identique sur chaque machine connectée",
  "Not available on {machines}": "Indisponible sur {machines}",
};
