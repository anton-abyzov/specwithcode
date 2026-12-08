import type { ReactNode } from "react";

export function ConnectAdminUsage() {
  return null;
}

export function SettingsPageContainer({ children }: { readonly children: ReactNode }) {
  return <div className="space-y-6">{children}</div>;
}

export function SettingsSection({
  title,
  headerAction,
  children,
}: {
  readonly title: string;
  readonly headerAction?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {headerAction}
      </div>
      <div className="divide-y divide-border/60 rounded-xl border bg-card">{children}</div>
    </section>
  );
}
