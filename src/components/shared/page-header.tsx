'use client';

/**
 * The app's standard headers — one look for every module, on a phone and on a desktop.
 *
 * - `PageHeader`: the top of every page. Back, icon, path, title, actions — and no line of
 *   explanation under the title (the user, 2026-11-27); help goes behind an `InfoTip`.
 * - `SectionHeader`: a titled block inside a page ("Line items", "Approval history").
 * - `ModuleMobileHeader`: the module's own card at the top of a phone screen, where the desktop
 *   has the sidebar's brand header.
 *
 * Module-specific header components (`ExpensesPageHeader`, `TravelPageHeader`, `PmTopbar`, …) are
 * thin wrappers over these, so a change here reaches every page. Colours are theme tokens and the
 * user's accent (`--sel-tab-gradient`), so light, dark and every Appearance choice come for free.
 *
 * Actions are rendered once: to the right of the title where there is room, wrapped onto their own
 * full-width row beneath it on a phone. Never twice — a dialog or menu inside an action must mount
 * exactly once.
 */

import Link from 'next/link';
import { createContext, useContext, type MouseEventHandler, type ReactNode } from 'react';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { InfoTip } from './info-tip';

export interface HeaderCrumb {
  label: string;
  href?: string;
}

export interface HeaderMeta {
  label: string;
  value: ReactNode;
  /** A muted qualifier after the value ("net of TDS"). */
  hint?: ReactNode;
}

export function isMetaList(meta: PageHeaderProps['meta']): meta is HeaderMeta[] {
  return Array.isArray(meta) && meta.every((entry) => entry !== null && typeof entry === 'object' && 'label' in entry && 'value' in entry);
}

/** The app header's height, which a sticky page header sits beneath. */
const BELOW_APP_HEADER = 'top-[var(--app-header-offset,4rem)]';

function BackButton({ href, label, onClick }: { href: string; label: string; onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  return (
    <Button asChild variant="outline" size="icon" className="h-9 w-9 shrink-0 rounded-xl">
      <Link href={href} aria-label={label} title={label} onClick={onClick}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      </Link>
    </Button>
  );
}

function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span
      className={cn(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/15 sm:h-10 sm:w-10',
        className,
      )}
      aria-hidden="true"
    >
      <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
    </span>
  );
}

function Crumbs({ items }: { items: HeaderCrumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      {items.map((crumb, index) => (
        <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
          {index > 0 && (
            <span aria-hidden="true" className="text-muted-foreground/50">
              /
            </span>
          )}
          {crumb.href ? (
            <Link href={crumb.href} className="truncate font-medium hover:text-foreground hover:underline">
              {crumb.label}
            </Link>
          ) : (
            <span className="truncate font-medium">{crumb.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  /**
   * Not shown (the user, 2026-11-27: a header is back, icon, path and title — nothing else). Kept
   * so the pages that pass one need no change. A warning a page must show goes in its body.
   */
  description?: ReactNode;
  icon?: LucideIcon;
  /** Recolours the icon tile (a page with its own palette); leave it off to follow the user's accent. */
  iconClassName?: string;
  /** A small line above the title: the module, or where the page sits. `breadcrumbs` wins. */
  eyebrow?: ReactNode;
  /** Ancestors, nearest last; a `href` makes one a link. Shown above the title from `sm` up. */
  breadcrumbs?: HeaderCrumb[];
  /** Adds a back button; leave it off a module's landing page. */
  backHref?: string;
  backLabel?: string;
  /**
   * Runs before the back link navigates. Call `event.preventDefault()` to navigate some other way —
   * `router.back()` when `backHref` is the page this one was opened from. `backHref` stays the link
   * target, so Ctrl- and middle-click still open it in a new tab.
   */
  onBackClick?: MouseEventHandler<HTMLAnchorElement>;
  /** A status chip or count beside the title. */
  badge?: ReactNode;
  /** Short facts under the title — a reference number, a status, a date — or chips of your own. */
  meta?: HeaderMeta[] | ReactNode;
  actions?: ReactNode;
  /**
   * Pinned under the app header on a bar of its own — for registers whose actions must stay in
   * reach. Place it edge to edge (outside the page's padding), as `PmShell`'s content column does.
   */
  sticky?: boolean;
  /** Placement only (e.g. `print:hidden`). Sizes, colours and spacing are the header's own. */
  className?: string;
}

/**
 * A module's own drawing of the page header, set by its layout. Project Management draws every page
 * title on its gradient band this way (`project-management/pm-theme.tsx`), without its pages knowing.
 * `null` — everywhere else — is the standard header below. A function returning an element, not a
 * component, so what React mounts is always a component declared at the top of a file.
 */
export const PageHeaderRendererContext = createContext<((props: PageHeaderProps) => ReactNode) | null>(null);

/** The top of every page. See the file comment for the layout rules. */
export function PageHeader(props: PageHeaderProps) {
  const renderHeader = useContext(PageHeaderRendererContext);
  return renderHeader ? renderHeader(props) : <StandardPageHeader {...props} />;
}

function StandardPageHeader({
  title,
  icon,
  iconClassName,
  eyebrow,
  breadcrumbs,
  backHref,
  backLabel = 'Back',
  onBackClick,
  badge,
  meta,
  actions,
  sticky = false,
  className,
}: PageHeaderProps) {
  const lead = breadcrumbs?.length ? (
    <div className="hidden sm:block">
      <Crumbs items={breadcrumbs} />
    </div>
  ) : eyebrow ? (
    <p className="mb-0.5 truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{eyebrow}</p>
  ) : null;

  return (
    <header
      className={cn(
        // The bottom margin is dropped by globals.css when the parent already spaces its children
        // (`space-y-*`), so no page has to override it.
        'page-header',
        sticky
          ? cn('page-header-sticky sticky z-20 border-b bg-background/90 px-4 py-2.5 backdrop-blur md:px-6', BELOW_APP_HEADER)
          : 'mb-4 sm:mb-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        {/* `basis-[18rem]`: the title claims the first line, so on a phone the actions wrap beneath
            it instead of squeezing it to "Ind…". */}
        <div className="flex min-w-0 flex-1 basis-[18rem] items-start gap-3">
          {backHref && <BackButton href={backHref} label={backLabel} onClick={onBackClick} />}
          {icon && <IconTile icon={icon} className={iconClassName} />}
          <div className="min-w-0 flex-1">
            {lead}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h1
                className={cn(
                  'min-w-0 break-words font-semibold leading-tight tracking-tight text-foreground',
                  sticky ? 'text-base sm:text-lg' : 'text-lg sm:text-xl',
                )}
              >
                {title}
              </h1>
              {badge}
            </div>
            {/* Facts belong to the title, so they sit under it — above the actions on a phone. */}
            {isMetaList(meta) ? (
              meta.length > 0 && (
                <dl className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5">
                  {meta.map((entry) => (
                    <div key={entry.label} className="flex min-w-0 items-baseline gap-1.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{entry.label}</dt>
                      <dd className="truncate text-xs font-medium text-foreground">
                        {entry.value}
                        {entry.hint && <span className="ml-1.5 font-normal text-muted-foreground">{entry.hint}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              )
            ) : meta ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{meta}</div>
            ) : null}
          </div>
        </div>
        {/* How the children size is `.page-header-actions` in globals.css: on a phone labelled
            buttons share the row while square icon buttons keep their size; from `sm` they keep
            their width but may shrink, so one wrapping toolbar passed as a child wraps in place. */}
        {actions && (
          <div className="page-header-actions flex w-full min-w-0 flex-wrap items-center gap-2 print:hidden sm:ml-auto sm:w-auto sm:max-w-full sm:justify-end">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

export interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** A count or status beside the title. */
  badge?: ReactNode;
  actions?: ReactNode;
  /** The heading level — `h2` for a section of the page, `h3` for one inside a section. */
  as?: 'h2' | 'h3';
  className?: string;
  /** `info` puts the description behind an (i) beside the title instead of an open line under it. */
  descriptionAs?: 'text' | 'info';
}

/** A titled block inside a page. Same type scale in every module. */
export function SectionHeader({ title, description, icon: Icon, badge, actions, as: Heading = 'h2', className, descriptionAs = 'text' }: SectionHeaderProps) {
  return (
    <div className={cn('section-header mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2', className)}>
      <div className="flex min-w-0 flex-1 basis-[14rem] items-start gap-2.5">
        {Icon && (
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground" aria-hidden="true">
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Heading className="min-w-0 break-words text-[15px] font-semibold leading-snug tracking-tight text-foreground sm:text-base">
              {title}
            </Heading>
            {description && descriptionAs === 'info' ? <InfoTip label={`About “${typeof title === 'string' ? title : 'this section'}”`}>{description}</InfoTip> : null}
            {badge}
          </div>
          {description && descriptionAs === 'text' && <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground sm:text-[13px]">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface ModuleMobileHeaderProps {
  icon: LucideIcon;
  /** The module's name. */
  title: ReactNode;
  /** Usually the current page, or the module's one-line purpose. */
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** The breakpoint where the module's desktop sidebar takes over and this card hides. */
  hideFrom?: 'md' | 'lg';
  className?: string;
}

/**
 * The module's card at the top of a phone screen: the module's icon in the user's accent, its
 * name, where you are in it, and at most a couple of compact actions. Navigation itself is the
 * bottom bar's job, so there is no menu button here.
 */
export function ModuleMobileHeader({ icon: Icon, title, subtitle, actions, hideFrom = 'lg', className }: ModuleMobileHeaderProps) {
  return (
    <div className={cn('module-mobile-header mb-3', hideFrom === 'md' ? 'md:hidden' : 'lg:hidden', className)}>
      <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/90 px-3 py-2.5 shadow-sm backdrop-blur">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[image:var(--sel-tab-gradient)] text-[color:var(--sel-tab-on)] shadow-sm"
          aria-hidden="true"
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight text-foreground">{title}</p>
          {subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
    </div>
  );
}
