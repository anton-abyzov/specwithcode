import type { ServerProvider } from "@specweave-studio/contracts";
import { compareSemverVersions } from "@specweave-studio/shared/semver";

/**
 * Marks a prepared registry agent whose registry lists a newer version, so the
 * Install / update agent button can offer "Update to vX" instead of a click
 * that changes nothing. A registry version at or below the install is ignored.
 */
export function withRegistryAvailableVersion(
  inspection:
    | {
        readonly status: string;
        readonly version?: string | null;
        readonly availableVersion?: string;
      }
    | { readonly status: "failed"; readonly message: string },
  provider: ServerProvider,
): ServerProvider {
  if (inspection.status !== "ready" || !("availableVersion" in inspection)) return provider;
  const available = inspection.availableVersion?.trim();
  const installed = inspection.version?.trim();
  if (!available) return provider;
  if (installed && compareSemverVersions(available, installed) <= 0) return provider;
  return { ...provider, registryAvailableVersion: available };
}
