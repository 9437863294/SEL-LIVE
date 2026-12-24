import { Skeleton } from "@/components/ui/skeleton";

/** A register that is still loading: its strip of figures, its filters, its rows. The header is already on the page. */
export function RegisterSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-28 rounded-2xl sm:h-16" />
      <Skeleton className="h-10 w-full sm:max-w-2xl" />
      <div className="space-y-2.5 sm:space-y-px">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-32 rounded-xl sm:h-11 sm:rounded-none" />
        ))}
      </div>
    </div>
  );
}
