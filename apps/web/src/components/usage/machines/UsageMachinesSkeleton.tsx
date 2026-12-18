import { Skeleton } from "../../ui/skeleton";

/**
 * Usage > Machines before any machine has answered: the shapes of the account
 * rows and a subscription card, so nothing reads as zero and the page does not
 * jump when the reports land. Still under `prefers-reduced-motion`.
 */
export function UsageMachinesSkeleton({ machines }: { readonly machines: number }) {
  const rows = Math.min(Math.max(machines, 2), 4);
  return (
    <div className="flex flex-col gap-5" data-machines-skeleton aria-hidden>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-3 w-72 max-w-full" />
        <div className="usage-accounts-providers">
          {[0, 1].map((group) => (
            <div key={group} className="usage-accounts-provider rounded-lg border border-border">
              <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
                <Skeleton shape="pill" className="size-4" />
                <Skeleton className="h-3.5 w-24" />
              </div>
              {Array.from({ length: rows }, (_, row) => (
                <div key={row} className="usage-accounts-row">
                  <Skeleton className="h-3 w-24 max-w-full" />
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-3 w-32 max-w-full" />
                    <Skeleton className="h-2.5 w-20" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-3 w-16" />
                    <Skeleton shape="pill" className="h-1.5 w-full" />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {[0, 1].map((card) => (
        <div key={card} className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Skeleton className="h-3.5 w-48 max-w-full" />
            <Skeleton className="h-3.5 w-28" />
          </div>
          <Skeleton className="h-2.5 w-56 max-w-full" />
          <Skeleton className="h-7 w-full" />
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map((line) => (
              <Skeleton key={line} className="h-3 w-full" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
