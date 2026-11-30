import type { ModelSelection, ServerProvider } from "@specweave-studio/contracts";
import { codexSpeedDescriptor } from "@specweave-studio/shared/codexSpeed";
import {
  getModelSelectionStringOptionValue,
  getProviderOptionCurrentValue,
} from "@specweave-studio/shared/model";
import { useTx } from "../../i18n";
import { CodexSpeedAvailability } from "../chat/CodexSpeedAvailability";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function TrackCodexSpeed({
  selection,
  providers,
  sources,
  name,
  disabled,
  onChange,
}: {
  selection: ModelSelection | null;
  providers: ReadonlyArray<ServerProvider>;
  sources: ReadonlyArray<{ provider: ServerProvider; slug: string }>;
  name: string;
  disabled: boolean;
  onChange: (selection: ModelSelection) => void;
}) {
  const tx = useTx();
  if (selection === null) return null;
  const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
  if (provider?.driver !== "codex") return null;
  const served = sources.find((source) => source.provider.instanceId === selection.instanceId);
  const model = provider.models.find(({ slug }) => slug === (served?.slug ?? selection.model));
  const descriptors = model?.capabilities?.optionDescriptors;
  const speed = codexSpeedDescriptor(descriptors);
  const saved = getModelSelectionStringOptionValue(selection, "serviceTier");
  const value = speed?.options.some(({ id }) => id === saved)
    ? saved
    : getProviderOptionCurrentValue(speed);
  if (!speed || typeof value !== "string") {
    const unavailable = model?.capabilities?.unavailableSpeed;
    if (unavailable)
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className="text-xs text-muted-foreground"
                aria-label={`${tx("Speed for")} ${name}: ${tx("Standard")}. ${tx(unavailable.reason)}`}
              />
            }
          >
            {tx("Standard")}
          </TooltipTrigger>
          <TooltipPopup side="top" className="max-w-72">
            {tx(unavailable.reason)} {tx(unavailable.fix)}
          </TooltipPopup>
        </Tooltip>
      );
    return <CodexSpeedAvailability className="max-w-32 text-xs text-muted-foreground" />;
  }
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next !== "string" || !speed.options.some(({ id }) => id === next)) return;
        const others = (selection.options ?? []).filter(({ id }) => id !== speed.id);
        onChange({ ...selection, options: [...others, { id: speed.id, value: next }] });
      }}
    >
      <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={`${tx("Speed for")} ${name}`}>
        <SelectValue>{speed.options.find(({ id }) => id === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <CodexSpeedAvailability
          descriptors={descriptors}
          className="px-2 py-1 text-xs text-muted-foreground"
        />
        {speed.options.map((choice) => (
          <SelectItem key={choice.id} value={choice.id}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
