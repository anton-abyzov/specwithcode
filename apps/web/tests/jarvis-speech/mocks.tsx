// Stand-ins for the live readers behind the settings rows. The row and section keep the real
// markup from settingsLayout.tsx, without scope, inheritance or search targets.
import type { ComponentPropsWithoutRef, ReactNode } from "react";

export const PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE = "Settings are not available.";
// The local speech model's host reads. The fixture passes a stand-in model through the seam, so
// none of these is reached; they only keep the live connection out of the bundle.
export const usePrimaryEnvironmentId = () => "fixture-environment";
export const useServerConfigs = () => new Map();
export const useEnvironmentQuery = () => ({ data: null, refresh: () => {} });
export const serverEnvironment = {
  speechModelStatus: () => null,
  downloadSpeechModel: null,
  cancelSpeechModel: null,
  verifySpeechModel: null,
  removeSpeechModel: null,
};
export const useEnvironmentScope = () => false;
export const useAtomCommand = () => async () => ({ _tag: "Failure" });
export const usePrimarySettingsAvailable = () => true;
export const usePrimarySettings = <T,>(select: (settings: unknown) => T) =>
  select({ decisionModel: { provider: "off", apiKey: "", model: "" } });

export function SettingsSection(props: {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex min-h-7 items-start justify-between gap-4 px-3 sm:px-4">
        <h2 className="flex min-h-7 items-center gap-2 text-sm font-semibold text-foreground">
          {props.icon}
          {props.title}
        </h2>
      </div>
      <div className="relative overflow-visible rounded-xl border border-border/60 bg-card/60 text-foreground [&>*+*]:border-t [&>*+*]:border-border/50 [&>[data-slot=settings-row]]:rounded-none">
        {props.children}
      </div>
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  control,
  children,
  literal: _literal,
  titleInfo,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<"div">, "title"> & {
  readonly title: ReactNode;
  readonly literal?: boolean;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
  readonly titleInfo?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      {...rowProps}
      data-slot="settings-row"
      className={`@container/settings-row min-w-0 [overflow-wrap:anywhere] rounded-xl px-3 sm:px-4 ${children ? "pt-3 pb-1" : "py-3"}`}
    >
      <div className="flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_minmax(10rem,40%)] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="min-w-0 text-sm font-medium text-foreground">{title}</h3>
            {titleInfo ? (
              <span className="inline-flex h-5 shrink-0 items-center">{titleInfo}</span>
            ) : null}
          </div>
          {description ? (
            <div className="max-w-xl text-xs leading-normal text-muted-foreground">
              {description}
            </div>
          ) : null}
        </div>
        {control ? (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 [&>*]:max-w-full @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
