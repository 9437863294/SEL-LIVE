"use client";

import Link from "next/link";
import { useInsideLink } from "@/components/shared/data-list";

/**
 * An order's number in a list, as a link for the keyboard and for a new tab. Plain text where the
 * whole phone card is a link already.
 */
export function PoOrderLink({ href, children }: { href: string; children: string }) {
  const insideLink = useInsideLink();
  if (insideLink) return <>{children}</>;
  return (
    <Link
      href={href}
      // The row does something on a click as well; one click must not do both.
      onClick={(event) => event.stopPropagation()}
      className="rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </Link>
  );
}
