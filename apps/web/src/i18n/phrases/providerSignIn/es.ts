import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInEs: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}":
    "Otros inicios de sesión de GitHub en {environmentLabel}",
  "These are not Copilot CLI's own sign-in.": "No son el inicio de sesión propio de Copilot CLI.",
  "Installed on {environmentLabel}. Not signed in yet.":
    "Instalado en {environmentLabel}. Aún sin iniciar sesión.",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "Instalado en {environmentLabel}. Inicio de sesión aún sin verificar.",
  "Not installed on {environmentLabel} yet.": "Aún no está instalado en {environmentLabel}.",
  "Could not read the sign-in state on {environmentLabel}.":
    "No se pudo leer el estado de inicio de sesión en {environmentLabel}.",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "Esperando a que {environmentLabel} informe de este proveedor. Aún no se conoce su estado de inicio de sesión.",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "Omitir deja este proveedor en {environmentLabel} sin iniciar sesión. No podrá ejecutar hilos allí hasta que inicies sesión en Ajustes > Proveedores.",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "Instalado en {environmentLabel}. Google rechazó esta cuenta para Gemini CLI.",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Google aceptó el inicio de sesión, pero Gemini CLI ya no admite cuentas personales de Google (gratuitas, Google AI Pro o Ultra). Inicia sesión con una clave de API de Gemini, Vertex AI o una licencia de Gemini Code Assist Standard o Enterprise.",
  "Use an API key": "Usar una clave de API",
  "The check did not finish. Try again in a moment.":
    "La comprobación no terminó. Inténtalo de nuevo en un momento.",
  "Check status": "Comprobar estado",
  "Could not check the sign-in. Try again.":
    "No se pudo comprobar el inicio de sesión. Inténtalo de nuevo.",
  "Checked: signed in.": "Comprobado: sesión iniciada.",
  "Checked: sign-in failed.": "Comprobado: el inicio de sesión falló.",
  "Checked: sign-in could not be verified.":
    "Comprobado: no se pudo verificar el inicio de sesión.",
  "Checked: not signed in yet.": "Comprobado: aún sin iniciar sesión.",
  "Check {account} sign-in": "Comprobar inicio de sesión de {account}",
  "Check sign-in": "Comprobar inicio de sesión",
  "Checking your {account} sign-in on {environmentLabel}…":
    "Comprobando tu inicio de sesión de {account} en {environmentLabel}…",
  "Checking the sign-in on {environmentLabel}…":
    "Comprobando el inicio de sesión en {environmentLabel}…",
};
