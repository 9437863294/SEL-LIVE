'use client';

/**
 * The home page: "Your work", "Modules" and — for anyone who may see activity — "Application Update
 * Status" (src/components/application-update-status/home-panel.tsx), in every design. The design (Settings ›
 * Appearance › "Home page design"; the company sets the default, each person may choose their own)
 * decides only what the Modules tab looks like: the Classic launcher, or Command, Launchpad or Aurora Glass from
 * src/components/home.
 *
 * It used to be only the module launcher — a grid of cards, one per module the user could open.
 * That answered "where is everything?" and nothing else, so the first thing anybody did on signing
 * in was guess which of up to thirty-one modules might be holding work for them. The work board is
 * now the default tab and the launcher is the second, because the launcher is still the only entry
 * point to several modules (Project Management among them) and removing it would break that.
 *
 * ── Two decisions worth knowing ────────────────────────────────────────────────────────────────
 *
 * **Both panels are `forceMount`ed, and built on first view.** Radix unmounts an inactive tab panel
 * by default, which would throw away each lane's expanded state and the launcher's drag state on
 * every switch. With `forceMount` a panel keeps its state and is hidden instead. Neither is built
 * until its tab is first shown, though: the work data (`useWorkDashboard`, thirty-one queries) is
 * fetched here on the page, once, for the tab's count, and only drawn when "Your work" is opened.
 *
 * **The opening tab is the person's choice.** Somebody who lives in the launcher should not have to
 * click past the work board every morning. "Default dashboard view" (Settings → Appearance) decides:
 * `work` or `modules` always opens that tab; `last`, the out-of-the-box default, reopens whichever
 * tab was used last. The remembered tab is read through `useSyncExternalStore` rather than seeded
 * into state on the first render on purpose: `localStorage` does not exist on the server, and
 * seeding state from it would make the server and client markup disagree.
 */

import { useCallback, useState, useSyncExternalStore } from 'react';
import AppShell from '@/components/app/AppShell';
import ModuleDashboard from '@/components/module-hub/ModuleDashboard';
import { useAppearance } from '@/components/theme/ThemeProvider';
import { useAuditRights } from '@/components/application-update-status/hooks';
import dynamic from 'next/dynamic';
import { useWorkDashboard, type WorkDashboardState } from '@/components/work-dashboard/hooks';
import { WorkBoard } from '@/components/work-dashboard/work-dashboard';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { HomeDesign } from '@/lib/appearance/model';
import { cn } from '@/lib/utils';

// The other two designs are downloaded only by the people who chose them.
const designLoading = () => (
  <div className="w-full space-y-3 px-2 pt-3 sm:px-3 md:px-4" aria-busy="true">
    <Skeleton className="h-9 w-56 rounded-md" />
    <Skeleton className="h-48 rounded-xl" />
  </div>
);
const CommandHome = dynamic(() => import('@/components/home/command-home'), { loading: designLoading });
const LaunchpadHome = dynamic(() => import('@/components/home/launchpad-home'), { loading: designLoading });
const AuroraHome = dynamic(() => import('@/components/home/launchpad-home').then((m) => m.AuroraHome), { loading: designLoading });
// Downloaded only by the people who open the tab.
const ActivityHome = dynamic(() => import('@/components/application-update-status/home-panel'), { loading: designLoading });

type HomeTab = 'work' | 'modules' | 'activity';

const TAB_STORAGE_KEY = 'home_tab';

const isHomeTab = (value: unknown): value is HomeTab => value === 'work' || value === 'modules' || value === 'activity';

function readStoredTab(): HomeTab | null {
  try {
    const stored = window.localStorage.getItem(TAB_STORAGE_KEY);
    return isHomeTab(stored) ? stored : null;
  } catch {
    // Private browsing, or storage disabled by policy. The default tab is a fine answer.
    return null;
  }
}

// Nothing to listen to: the remembered tab only changes when this page writes it, and by then the
// person's own pick is showing.
const subscribeToNothing = () => () => {};

const onClient = () => true;
const onServer = () => false;

/**
 * The home page in the person's chosen design (Settings › Appearance › "Home page design", with a
 * company default). The work data is fetched here once, whichever design draws it.
 */
export default function DashboardPage() {
  const { effective } = useAppearance();
  const work = useWorkDashboard();
  // The design comes from this device's cached preferences, which the server cannot see. So the
  // server's markup (and the hydrating render) is a neutral placeholder rather than one design that
  // is then swapped for another; the real design is drawn before the browser's first paint.
  const mounted = useSyncExternalStore(subscribeToNothing, onClient, onServer);
  const design = effective.homeDesign;

  return <AppShell>{!mounted ? designLoading() : <HomeTabs work={work} design={design} />}</AppShell>;
}

/**
 * Side gutters per design, shared by the tab strip and the work board so both line up with the
 * design's own content. Classic's are the original minimal gutters.
 */
const GUTTER: Record<HomeDesign, string> = {
  classic: 'px-2 sm:px-3 md:px-4',
  command: 'px-4 sm:px-6 lg:px-8',
  launchpad: 'px-3 sm:px-4 md:px-6',
  aurora: 'px-3 sm:px-4 md:px-6',
};

/**
 * "Your work" and "Modules" tabs — in every design. The design only decides what the Modules tab
 * looks like: the original launcher (Classic), or the Command or Launchpad page.
 */
function HomeTabs({ work, design }: { work: WorkDashboardState; design: HomeDesign }) {
  const { effective, ready } = useAppearance();
  const dashboardView = effective.dashboardView;
  // The third tab is shown only to people given Application Update Status › Dashboard › View.
  const { rights: auditRights, loading: auditRightsLoading } = useAuditRights();
  const canSeeActivity = auditRights.dashboard;

  // The remembered tab. `useSyncExternalStore` hands the server render and the hydrating client
  // render the server snapshot (`undefined`, "not read yet"), so both draw "Your work" and the
  // markup agrees; React re-renders with the real value straight after hydrating, and a client-side
  // visit to this page reads it on the first render. A lazy `useState` read would disagree with the
  // server markup, and copying it into state from an effect is the cascading render we avoid.
  const storedTab = useSyncExternalStore<HomeTab | null | undefined>(subscribeToNothing, readStoredTab, () => undefined);
  // What the preference asks for right now. Until `ready` that is this device's cached copy of the
  // preference, which is almost always the final answer too; the server's copy settles it.
  const remembered: HomeTab | null | undefined = storedTab === 'activity' && !canSeeActivity ? 'work' : storedTab;
  const preferred: HomeTab =
    remembered === undefined ? 'work' : dashboardView === 'last' ? (remembered ?? 'work') : dashboardView;
  // The opening tab, frozen on the first render with final preferences so a late answer never yanks
  // the page sideways. Set during render (React's "adjust state when a prop changes"), not in an effect.
  const [settled, setSettled] = useState<HomeTab | null>(null);
  // A remembered Activity tab waits for permissions, so it is not swapped for "Your work" a moment later.
  if (settled === null && ready && storedTab !== undefined && !(storedTab === 'activity' && auditRightsLoading)) setSettled(preferred);
  // Once the person picks a tab, only their own clicks move it.
  const [picked, setPicked] = useState<HomeTab | null>(null);
  const chosen = picked ?? settled ?? preferred;
  const tab: HomeTab = chosen === 'activity' && !canSeeActivity && !auditRightsLoading ? 'work' : chosen;
  // Until the remembered tab has been read — the server render and the hydrating one — no tab is
  // shown. Drawing "Your work" there and switching to "Modules" a moment later swapped one panel's
  // skeleton for the other's in front of the person, the biggest layout shift on the page.
  const tabKnown = picked !== null || storedTab !== undefined;

  // Each panel is built the first time its tab is shown, and kept from then on (see `forceMount`
  // below). Opening on Modules no longer builds the whole work board out of sight, and the reverse.
  // Set during render, like `settled` above.
  const [visited, setVisited] = useState<ReadonlySet<HomeTab>>(() => new Set());
  if (tabKnown && !visited.has(tab)) setVisited(new Set(visited).add(tab));
  // `work` comes from the page rather than the board, so the tab's pending count is there from the
  // start whichever tab opens — the board itself only mounts once "Your work" is shown.

  const selectTab = useCallback((value: string) => {
    if (!isHomeTab(value)) return;
    setPicked(value);
    // Remembered whatever the preference says, so switching to "last" later carries on from here.
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, value);
    } catch {
      // Not remembering the choice is better than failing to make it.
    }
  }, []);

  const pending = work.isLoading ? 0 : work.summary.action;
  const overdue = work.isLoading ? 0 : work.summary.overdue;

  const gutter = GUTTER[design];

  return (
    <>
      {/* Full width with minimal gutters — the page is a working surface, not an article. The gutters
          sit on the tab strip and each panel rather than here, so Command's welcome band can run edge
          to edge under the tabs. */}
      <main className="w-full pt-3">
        {/* An empty value while the tab is unknown: no trigger is active and both panels stay hidden. */}
        <Tabs value={tabKnown ? tab : ''} onValueChange={selectTab}>
          {/* Its own layer, so a design's backdrop (Aurora's glow) can run behind the tabs. */}
          <div className={cn('relative z-10', gutter)}>
          <TabsList>
            <TabsTrigger value="work" className="gap-2">
              Your work
              {pending > 0 ? (
                <Badge
                  variant="outline"
                  className={cn(
                    'px-1.5 py-0 text-[11px] tabular-nums',
                    overdue > 0
                      ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300'
                      : 'border-border bg-background text-foreground',
                  )}
                >
                  {pending > 99 ? '99+' : pending}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="modules">Modules</TabsTrigger>
            {canSeeActivity ? (
              <TabsTrigger value="activity">
                <span className="hidden sm:inline">Application Update Status</span>
                <span className="sm:hidden">Updates</span>
              </TabsTrigger>
            ) : null}
          </TabsList>

          {tabKnown ? null : <Skeleton className="mt-2 h-48 rounded-xl" />}
          </div>

          <TabsContent value="work" forceMount className={cn(gutter, 'pb-8 data-[state=inactive]:hidden')}>
            {visited.has('work') ? <WorkBoard showTitle={false} state={work} /> : null}
          </TabsContent>

          <TabsContent
            value="modules"
            forceMount
            // Command and Launchpad pad themselves (Command's band is full-bleed); the launcher's own
            // page padding is dropped, so the panel insets it.
            className={cn(design === 'classic' && cn(gutter, 'pb-8'), 'data-[state=inactive]:hidden')}
          >
            {!visited.has('modules') ? null : design === 'command' ? (
              <CommandHome work={work} />
            ) : design === 'launchpad' ? (
              <LaunchpadHome work={work} />
            ) : design === 'aurora' ? (
              <AuroraHome work={work} />
            ) : (
              <ModuleDashboard className="flex flex-col gap-6" />
            )}
          </TabsContent>

          {canSeeActivity ? (
            <TabsContent value="activity" forceMount className={cn(gutter, 'pb-8 data-[state=inactive]:hidden')}>
              {visited.has('activity') ? <ActivityHome /> : null}
            </TabsContent>
          ) : null}
        </Tabs>
      </main>
    </>
  );
}
