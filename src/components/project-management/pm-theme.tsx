"use client";

/**
 * The one look of Project Management: every page title on the same violet gradient band.
 *
 * Some screens drew the band themselves, each in its own colour, and the rest used the app's plain
 * page header, so moving through the module looked like changing applications. The module's layout
 * mounts this instead of each page choosing: it draws `PageHeader` as the band, gives every
 * `HeroBand` one colouring, and marks the screens for the module's own layout rules
 * (`[data-pm-theme]` in `styles/module-shell.css`). New pages need nothing — use `PageHeader` as
 * anywhere else.
 *
 * Daily Progress and Erection (with Tower Progress) are left exactly as they are: the user asked for
 * no change there (2026-12-23). To bring one in, take its path out of `UNTHEMED_ROOTS`.
 */

import { useContext, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FolderKanban } from "lucide-react";
import {
  PageHeaderRendererContext,
  isMetaList,
  type PageHeaderProps,
} from "@/components/shared/page-header";
import {
  HeroBand,
  HeroBandColourContext,
  type HeroCrumb,
} from "@/components/project-management/hero-band";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { ReturnFocusContext } from "@/hooks/use-return-focus";
import { cn } from "@/lib/utils";

const UNTHEMED_ROOTS = ["/project-management/dpr", "/project-management/erection"];

function PmPageHeaderBand({
  title,
  icon,
  eyebrow,
  breadcrumbs,
  backHref,
  backLabel = "Back",
  onBackClick,
  badge,
  meta,
  actions,
  sticky = false,
  className,
}: PageHeaderProps) {
  const scope = useContext(PmProjectScopeContext);
  // A page that names no path still says where it is: the module, then the open project.
  const crumbs: HeroCrumb[] = breadcrumbs?.length
    ? breadcrumbs
    : typeof eyebrow === "string"
      ? [{ label: eyebrow }]
      : [
          { label: "Project Management", href: "/project-management" },
          ...(scope?.projectName && scope.mappingId
            ? [
                {
                  label: scope.projectName,
                  href: `/project-management?project=${encodeURIComponent(scope.mappingId)}`,
                },
              ]
            : []),
        ];

  const facts = isMetaList(meta) ? (
    meta.length > 0 ? (
      <dl className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1">
        {meta.map((entry) => (
          <div key={entry.label} className="flex min-w-0 items-baseline gap-1.5">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-violet-200">{entry.label}</dt>
            <dd className="truncate text-xs font-semibold">
              {entry.value}
              {entry.hint ? <span className="ml-1.5 font-normal text-violet-200">{entry.hint}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    ) : null
  ) : meta ? (
    <div className="pm-band-meta mt-1.5 flex flex-wrap items-center gap-2 text-xs text-violet-100">{meta}</div>
  ) : null;

  return (
    <header
      className={cn(
        "page-header",
        sticky ? "sticky top-[var(--app-header-offset,4rem)] z-20" : "mb-4 sm:mb-5",
        className,
      )}
    >
      <HeroBand
        back={backHref ? { href: backHref, label: backLabel, onClick: onBackClick } : undefined}
        icon={icon ?? FolderKanban}
        crumbs={crumbs}
        title={title}
        badge={badge}
        meta={facts}
        actions={actions}
        actionsClassName="pm-band-actions w-full print:hidden sm:ml-auto sm:w-auto sm:max-w-full sm:shrink sm:justify-end"
      />
    </header>
  );
}

const renderPageHeaderBand = (props: PageHeaderProps) => <PmPageHeaderBand {...props} />;

export function PmThemeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const themed = !UNTHEMED_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`));
  return (
    <PageHeaderRendererContext.Provider value={themed ? renderPageHeaderBand : null}>
      <HeroBandColourContext.Provider value={themed ? "violet" : null}>
        <ReturnFocusContext.Provider value={themed}>
          {/* The marker takes no part in the layout. */}
          <div data-pm-theme={themed ? "" : undefined} className="contents">
            {children}
          </div>
        </ReturnFocusContext.Provider>
      </HeroBandColourContext.Provider>
    </PageHeaderRendererContext.Provider>
  );
}
