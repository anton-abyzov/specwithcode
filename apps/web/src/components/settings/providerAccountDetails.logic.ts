import type { ProviderAccountRefusal, ServerProvider } from "@specweave-studio/contracts";

/**
 * What the account row says about the credential behind a provider, and which
 * sign-out it may offer. Every line comes from what the provider's machine
 * reported; nothing here guesses a project, a method or a sign-out.
 */
export interface ProviderAccountDetails {
  /** The sign-in method in use, by its advertised name. */
  readonly method: string | null;
  /** "project / location" Vertex AI requests go to, with "not set" for a missing value. */
  readonly vertexTarget: string | null;
  /** True when either Vertex AI value comes from the machine, not the instance. */
  readonly vertexTargetFromMachine: boolean;
  /** The shared application-default credentials' quota project, never the Vertex AI target. */
  readonly quotaProject: string | null;
}

const VERTEX = /vertex/iu;

export function providerAccountDetails(input: {
  readonly provider: ServerProvider;
  readonly signedIn: boolean;
  readonly activeMethod: { readonly id: string; readonly name: string } | undefined;
  readonly refusal: ProviderAccountRefusal | null;
}): ProviderAccountDetails {
  const { auth } = input.provider;
  const method = input.signedIn ? (input.activeMethod?.name ?? auth.label?.trim() ?? null) : null;
  // The target matters while Vertex AI signs this instance in, or refuses its project.
  const usesVertex =
    input.refusal === "project_suspended" ||
    (input.signedIn &&
      (input.activeMethod?.id === "vertex-ai" ||
        VERTEX.test(input.activeMethod?.name ?? "") ||
        VERTEX.test(auth.label ?? "")));
  const target = usesVertex ? auth.vertexTarget : undefined;
  return {
    method: method && method.length > 0 ? method : null,
    vertexTarget: target
      ? `${target.project ?? "not set"} / ${target.location ?? "not set"}`
      : null,
    vertexTargetFromMachine:
      target !== undefined &&
      (target.projectSource === "machine" || target.locationSource === "machine"),
    quotaProject: usesVertex ? (auth.quotaProject ?? null) : null,
  };
}

/** What the row offers for sign-out: the button, a sentence saying where to do it, or nothing. */
export type ProviderSignOutOffer =
  | { readonly kind: "button" }
  | { readonly kind: "external" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "none" };

export function providerSignOutOffer(input: {
  readonly provider: ServerProvider;
  readonly signedIn: boolean;
  readonly refusal: ProviderAccountRefusal | null;
}): ProviderSignOutOffer {
  const { auth, setup } = input.provider;
  // A suspended project is still the instance's sign-in, and signing out is one way out of it.
  const hasSignIn = input.signedIn || input.refusal === "project_suspended";
  if (!hasSignIn) return { kind: "none" };
  switch (auth.signOut) {
    case "app":
      return { kind: "button" };
    case "external":
      return input.signedIn ? { kind: "external" } : { kind: "none" };
    case "unsupported":
      return input.signedIn ? { kind: "unsupported" } : { kind: "none" };
    default:
      // A machine on an older release says nothing about sign-out: keep its old rule.
      return input.signedIn && (auth.canLogout ?? setup?.canAuthenticate)
        ? { kind: "button" }
        : { kind: "none" };
  }
}

/**
 * Change account starts a fresh credential choice only where the provider says
 * it can; picking another method is a switch, not a fresh sign-in.
 */
export function startsFreshSignIn(input: {
  readonly provider: ServerProvider;
  readonly signedIn: boolean;
  readonly pickedMethodId: string | undefined;
  readonly activeMethodId: string | undefined;
}): boolean {
  return (
    input.signedIn &&
    input.provider.auth.freshSignIn === true &&
    (input.pickedMethodId === undefined || input.pickedMethodId === input.activeMethodId)
  );
}

/**
 * Gemini CLI asks before clearing its shared Google login on sign-out, and signs
 * out of the instance alone otherwise. Other providers' warnings describe a
 * sign-out that is shared either way, so they are said in the one confirmation.
 */
export function sharedSignOutIsOptional(provider: ServerProvider): boolean {
  return provider.driver === "acpRegistry" && provider.auth.sharedCredentialWarning !== undefined;
}
