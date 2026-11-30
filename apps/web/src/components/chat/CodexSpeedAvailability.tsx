import type { ProviderOptionDescriptor } from "@specweave-studio/contracts";
import { supportsCodexUltrafast } from "@specweave-studio/shared/codexSpeed";
import { useTx } from "../../i18n";

export function CodexSpeedAvailability({
  descriptors,
  className,
}: {
  descriptors?: ReadonlyArray<ProviderOptionDescriptor>;
  className?: string;
}) {
  const tx = useTx();
  if (supportsCodexUltrafast(descriptors)) return null;
  return (
    <div className={className}>{tx("Ultrafast is unavailable for this model or sign-in.")}</div>
  );
}
