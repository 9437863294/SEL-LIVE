'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { compareVersions, evaluateAgentHealth, resolveAgentPolicy, type AgentHealthFlag, type WindowsDevice } from '@/lib/windows-agent';
import {
  DEFAULT_UI_SETTINGS,
  fetchAgentVersions,
  fetchDepartments,
  fetchDirectory,
  fetchPolicies,
  fetchSettings,
  type Actor,
  type DirectoryEntry,
  type WindowsAgentUiSettings,
} from '@/lib/windows-agent-service';
import {
  canOpenWindowsAgent,
  resolveActivityScope,
  type ActivityScope,
  type WindowsAgentViewer,
} from '@/lib/windows-agent-permissions';

/**
 * The module's shared context: who is looking, what they may see, and the master data every
 * screen joins against.
 *
 * Modelled on `useOfficeHub`, and for the same reason — the directory, the department list and
 * the installation settings are needed by almost every page in the module, and fetching them per
 * page means the same few hundred documents read six times while somebody clicks around.
 *
 * ── The viewer is assembled once and passed everywhere ─────────────────────────────────────────
 *
 * `WindowsAgentViewer` is plain data by design (see `windows-agent-permissions.ts`), so the same
 * object the pages use for gating is the one the pure permission functions take. That is what
 * stops the browser and the API routes from disagreeing about what somebody may see: there is one
 * implementation of the rule and two callers.
 */

/** A failure in words the person reading it can use. */
export function explainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'permission-denied' || /permission/i.test(message)) return 'The database refused this. Your access may not cover it, or its security rules have not been published yet.';
  if (code === 'failed-precondition' || /index/i.test(message)) return 'The database needs an index for this list that has not been created yet. Ask an administrator to deploy the indexes.';
  if (code === 'unavailable' || /offline|network|unavailable|Failed to fetch/i.test(message)) return 'The server could not be reached. Check the connection and try again.';
  return message;
}

interface WindowsAgentContextValue {
  viewer: WindowsAgentViewer;
  scope: ActivityScope;
  actor: Actor;
  directory: DirectoryEntry[];
  directoryById: Map<string, DirectoryEntry>;
  departments: { id: string; name: string }[];
  settings: WindowsAgentUiSettings;
  loading: boolean;
  /** The people or the settings could not be read, so names, counts or a full day may be wrong. */
  loadError: Error | null;
  canOpenModule: boolean;
  refresh: () => void;
  /** Report a failure to the user once, rather than every render. */
  reportError: (context: string, error: unknown) => void;
}

const WindowsAgentContext = createContext<WindowsAgentContextValue | null>(null);

export function WindowsAgentProvider({ children }: { children: ReactNode }) {
  const { user, permissions, effectiveAccess, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [settings, setSettings] = useState<WindowsAgentUiSettings>(DEFAULT_UI_SETTINGS);
  const [loadError, setLoadError] = useState<Error | null>(null);
  /** The request the master data above answers. */
  const [loadedRequest, setLoadedRequest] = useState<object | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);

  /**
   * Errors already surfaced, so a failing subscription does not raise a toast on every retry.
   * A ref rather than state: showing a toast must not itself cause a render.
   */
  const reportedErrors = useRef(new Set<string>());

  const reportError = useCallback(
    (context: string, error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      const key = context + '::' + message;
      if (reportedErrors.current.has(key)) return;
      reportedErrors.current.add(key);
      console.error('[windows-agent] ' + context, error);
      toast({
        variant: 'destructive',
        // "Loading sessions" is what was being tried; this is what became of it.
        title: context.replace(/^Loading /, 'Could not load '),
        description: explainFailure(error),
      });
    },
    [toast],
  );

  // One object per load, so "loading" is simply "the current one has not been answered yet".
  const request = useMemo(
    () => (authLoading || !user ? null : { user, refreshCount }),
    [authLoading, user, refreshCount],
  );
  // Only until the first answer: a refresh keeps the page on screen instead of replacing it.
  const loading = !request || loadedRequest === null;

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    const load = async () => {
      // Each read answers its own failure, so this never rejects. What failed keeps its last answer.
      let failure: Error | null = null;
      const failed = (error: unknown) => {
        failure ??= error instanceof Error ? error : new Error(String(error));
        console.error('[windows-agent] Shared data could not be loaded', error);
        return null;
      };
      const [people, depts, config] = await Promise.all([
        fetchDirectory().catch(failed),
        fetchDepartments().catch(() => null),
        fetchSettings().catch(failed),
      ]);
      if (cancelled) return;
      if (people) setDirectory(people);
      if (depts) setDepartments(depts);
      if (config) setSettings(config);
      setLoadError(failure);
      setLoadedRequest(request);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [request]);

  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);

  const viewer = useMemo<WindowsAgentViewer>(() => {
    return {
      userId: user?.id ?? '',
      userName: user?.name ?? 'User',
      permissions,
      // From the additive access layer, so a user who holds a department through a grant rather
      // than through `users.departmentId` is scoped correctly.
      departmentIds: effectiveAccess?.departmentIds ?? [],
      // No reporting line is modelled in this database, so "team" resolves to the viewer's own
      // department members. Named honestly rather than left as an empty list, which would make
      // `View Team` grant nothing and look broken.
      teamUserIds: directory
        .filter(
          (entry) =>
            entry.departmentId !== null &&
            (effectiveAccess?.departmentIds ?? []).includes(entry.departmentId),
        )
        .map((entry) => entry.id),
      selfViewEnabled: settings.employeeSelfViewEnabled,
    };
  }, [user, permissions, effectiveAccess, directory, settings.employeeSelfViewEnabled]);

  const value = useMemo<WindowsAgentContextValue>(
    () => ({
      viewer,
      scope: resolveActivityScope(viewer),
      actor: { userId: viewer.userId, userName: viewer.userName },
      directory,
      directoryById: new Map(directory.map((entry) => [entry.id, entry])),
      departments,
      settings,
      loading,
      loadError,
      canOpenModule: canOpenWindowsAgent(viewer),
      refresh,
      reportError,
    }),
    [viewer, directory, departments, settings, loading, loadError, refresh, reportError],
  );

  return <WindowsAgentContext.Provider value={value}>{children}</WindowsAgentContext.Provider>;
}

export function useWindowsAgent(): WindowsAgentContextValue {
  const value = useContext(WindowsAgentContext);
  if (!value) {
    throw new Error('useWindowsAgent must be used inside the Windows Agent module layout.');
  }
  return value;
}

const sameInputs = (a: unknown[], b: unknown[]) =>
  a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

/**
 * A one-shot query with loading, error and manual refresh.
 *
 * Deliberately not a data-fetching library. The module has perhaps fifteen queries, every one of
 * them a read behind an explicit filter, and none of them benefits from cache invalidation
 * across routes — adding React Query here would be more configuration than code.
 *
 * `deps` is the dependency array for the fetcher; the query re-runs when it changes. `enabled`
 * skips the fetch entirely, which is how pages avoid querying before a permission check has
 * resolved — a refused read is a console error and a toast for something nobody asked for.
 */
export function useWindowsAgentQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  deps: unknown[],
  options: { enabled?: boolean; initial?: T } = {},
): {
  /** The answer to the inputs as they are now — never the previous date's rows under a new date. */
  data: T | undefined;
  /** Nothing to show yet. False during a refresh, which keeps what is on screen. */
  loading: boolean;
  refreshing: boolean;
  error: Error | null;
  refresh: () => void;
} {
  const { reportError } = useWindowsAgent();
  const [answer, setAnswer] = useState<{ inputs: unknown[]; value: T } | null>(null);
  const [nonce, setNonce] = useState(0);

  const enabled = options.enabled !== false;

  // A new request whenever something the query depends on changes; loading and error are then read
  // off whether that request has been answered.
  const inputs = [enabled, nonce, key, ...deps];
  const [request, setRequest] = useState({ inputs });
  if (!sameInputs(request.inputs, inputs)) setRequest({ inputs });
  const [settled, setSettled] = useState<{ request: object; error: Error | null } | null>(null);
  const isSettled = settled?.request === request;
  const error = isSettled ? settled.error : null;
  // The same question asked again (a refresh) keeps its last answer; a different question has none.
  const answers = answer !== null && sameInputs([answer.inputs[0], ...answer.inputs.slice(2)], [inputs[0], ...inputs.slice(2)]);
  const data = answers ? answer.value : options.initial;
  const loading = enabled && !isSettled && !answers;
  const refreshing = enabled && !isSettled && answers;

  // The fetcher is a new closure every render; depending on it directly would loop for ever.
  // Declared before the effect that reads it, so that one always finds the latest.
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    fetcherRef
      .current()
      .then((result) => {
        if (cancelled) return;
        setAnswer({ inputs: request.inputs, value: result });
        setSettled({ request, error: null });
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const asError = caught instanceof Error ? caught : new Error(String(caught));
        setSettled({ request, error: asError });
        reportError(key, asError);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, request, key, reportError]);

  return { data, loading, refreshing, error, refresh: useCallback(() => setNonce((value) => value + 1), []) };
}

/**
 * A clock that ticks, for "last seen 40 seconds ago" on the live board.
 *
 * One interval shared by every relative timestamp on a page. Without it each of two hundred rows
 * would own a timer, which on the live board is two hundred renders a second.
 */
export function useTickingNow(intervalMs = 15_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** An async action with a pending flag and error toasting, for the admin buttons. */
export function useWindowsAgentAction(): {
  /** `label` is what was done ("Policy saved"); `detail` a line under it. Resolves to whether it worked. */
  run: (label: string, action: () => Promise<unknown>, detail?: string) => Promise<boolean>;
  pending: boolean;
} {
  const { toast } = useToast();
  const [pending, setPending] = useState(false);

  const run = useCallback(
    async (label: string, action: () => Promise<unknown>, detail?: string) => {
      setPending(true);
      try {
        await action();
        toast({ title: label, ...(detail ? { description: detail } : {}) });
        return true;
      } catch (error) {
        toast({
          variant: 'destructive',
          title: 'That did not work',
          description: explainFailure(error),
        });
        return false;
      } finally {
        setPending(false);
      }
    },
    [toast],
  );

  return { run, pending };
}

/**
 * What a device's health is judged against: its own heartbeat interval — a policy may set fifteen
 * minutes, and against a fixed 90 seconds every PC under it would read as offline — and the newest
 * build released to its ring.
 *
 * Security is left out of the flags and answered apart (`securityOf`). No build is code-signed yet,
 * so every PC fails that baseline, and counting it here made "Agent problems" the size of the fleet.
 */
export function useFleetHealth(enabled: boolean): {
  intervalFor: (subject: { deviceId: string | null; departmentId?: string | null; userId?: string | null }) => number;
  latestFor: (device: Pick<WindowsDevice, 'updateRing'>) => string | null;
  healthOf: (device: WindowsDevice, now: Date) => AgentHealthFlag[];
  /** Set while health is judged by the built-in interval and no newer build can be known of. */
  error: Error | null;
  retry: () => void;
} {
  const context = useWindowsAgentQuery(
    'Loading agent policies',
    async () => {
      const [policies, versions] = await Promise.all([fetchPolicies(), fetchAgentVersions()]);
      return { policies, versions };
    },
    [],
    { enabled },
  );
  const { error, refresh: retry } = context;
  return useMemo(() => {
    const policies = context.data?.policies ?? [];
    const released = (context.data?.versions ?? []).filter((version) => version.channel === 'STABLE' && !version.withdrawnAt);
    const intervalFor = (subject: { deviceId: string | null; departmentId?: string | null; userId?: string | null }) =>
      resolveAgentPolicy(policies, { userId: subject.userId ?? null, deviceId: subject.deviceId, departmentIds: subject.departmentId ? [subject.departmentId] : [] }).settings.heartbeatIntervalSeconds;
    const latestFor = (device: Pick<WindowsDevice, 'updateRing'>) =>
      released.filter((version) => (version.rings ?? []).includes(device.updateRing)).reduce<string | null>((best, version) => (best === null || compareVersions(version.version, best) > 0 ? version.version : best), null);
    return {
      error,
      retry,
      intervalFor,
      latestFor,
      healthOf: (device, now) =>
        // A PC waiting for approval or taken out of service is not expected to report.
        device.status === 'PENDING' || device.status === 'RETIRED'
          ? []
          : evaluateAgentHealth({
              status: device.status,
              lastHeartbeatAt: device.lastHeartbeatAt ? new Date(device.lastHeartbeatAt) : null,
              agentVersion: device.agentVersion,
              latestVersion: latestFor(device),
              queuedSpanCount: device.queuedSpanCount ?? 0,
              clockSkewSeconds: device.clockSkewSeconds ?? 0,
              heartbeatIntervalSeconds: intervalFor({ deviceId: device.id, departmentId: device.departmentId, userId: device.lastSeenUserId }),
              securityCompliant: true,
              now,
            }),
    };
  }, [context.data, error, retry]);
}

export type SecurityStanding = 'ok' | 'failing' | 'unreported';
export const securityOf = (device: Pick<WindowsDevice, 'securityPosture'>): SecurityStanding =>
  !device.securityPosture ? 'unreported' : device.securityPosture.compliant ? 'ok' : 'failing';
