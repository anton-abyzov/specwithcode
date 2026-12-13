import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInFr: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}": "Autres connexions GitHub sur {environmentLabel}",
  "These are not Copilot CLI's own sign-in.": "Ce ne sont pas la connexion propre à Copilot CLI.",
  "Installed on {environmentLabel}. Not signed in yet.":
    "Installé sur {environmentLabel}. Pas encore connecté.",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "Installé sur {environmentLabel}. Connexion pas encore vérifiée.",
  "Not installed on {environmentLabel} yet.": "Pas encore installé sur {environmentLabel}.",
  "Could not read the sign-in state on {environmentLabel}.":
    "Impossible de lire l'état de connexion sur {environmentLabel}.",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "En attente que {environmentLabel} signale ce fournisseur. Son état de connexion n'est pas encore connu.",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "Ignorer laisse ce fournisseur sur {environmentLabel} sans connexion. Il ne pourra pas y exécuter de fils tant que vous ne vous connectez pas dans Réglages > Fournisseurs.",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "Installé sur {environmentLabel}. Google a refusé ce compte pour Gemini CLI.",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Google a accepté la connexion, mais Gemini CLI ne prend plus en charge les comptes Google personnels (gratuits, Google AI Pro ou Ultra). Connectez-vous avec une clé API Gemini, Vertex AI ou une licence Gemini Code Assist Standard ou Enterprise.",
  "Use an API key": "Utiliser une clé API",
  "The check did not finish. Try again in a moment.":
    "La vérification ne s'est pas terminée. Réessayez dans un instant.",
  "Check status": "Vérifier l'état",
  "Could not check the sign-in. Try again.": "Impossible de vérifier la connexion. Réessayez.",
  "Checked: signed in.": "Vérifié : connecté.",
  "Checked: sign-in failed.": "Vérifié : la connexion a échoué.",
  "Checked: sign-in could not be verified.": "Vérifié : la connexion n'a pas pu être confirmée.",
  "Checked: not signed in yet.": "Vérifié : pas encore connecté.",
  "Check {account} sign-in": "Vérifier la connexion {account}",
  "Check sign-in": "Vérifier la connexion",
  "Checking your {account} sign-in on {environmentLabel}…":
    "Vérification de votre connexion {account} sur {environmentLabel}…",
  "Checking the sign-in on {environmentLabel}…":
    "Vérification de la connexion sur {environmentLabel}…",
};
