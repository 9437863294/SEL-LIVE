import 'server-only';

import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore';

import { getFirebaseAdminAuth, getFirebaseAdminFirestore } from './firebase-admin';
import { ACTIVITY_MODULES } from './activity-modules';
import {
  WINDOWS_AGENT_COLLECTIONS,
  WINDOWS_AGENT_SETTINGS_DOC_ID,
  windowsAgentIds,
} from './windows-agent';
import {
  DEFAULT_APP_CATALOG,
  buildApplicationUsageDeltas,
  canUserSignInOnDevice,
  describeAccessRefusal,
  clampSpans,
  compareVersions,
  defaultCategoryFor,
  dominantClassification,
  endOfWorkDate,
  estimateUncleanEnd,
  evaluateLateLogin,
  foldSpan,
  isAttendedSpan,
  isSessionAbandoned,
  normalizeProcessKey,
  normalizeSpans,
  parseInstant,
  resolveApplicationName,
  resolveSpanOverlaps,
  retentionCutoffDate,
  secondsBetween,
  shouldResumeSession,
  splitSpansByWorkDate,
  withIdleRuns,
  workDateOf,
  type NormalizedSpan,
} from './windows-agent-rules';
import {
  defaultResolvedPolicy,
  resolveAgentPolicy,
  sanitizePolicySettings,
  thresholdsOf,
} from './windows-agent-policy';
import {
  activeMaintenanceAccess,
  postureChanged,
  resolveDeviceSecurityPolicy,
  sanitizeSecurityPosture,
  securityLoginRefusalReasons,
  securityPostureAllowsLogin,
} from './windows-agent-security';
import { emptyWebBlockingPlan, resolveWebBlockingPlan } from './website-blocking';
import type {
  ActivityBatchResult,
  AgentDirective,
  AgentHeartbeatInput,
  AppCategory,
  DeviceMachineFacts,
  DeviceRegisterInput,
  DeviceRegisterResult,
  LoginRejectionCode,
  PresenceState,
  ResolvedAgentPolicy,
  SessionEndReason,
  SessionTail,
  WindowsAgentPolicy,
  WindowsAuditAction,
  WindowsDevice,
  WindowsDeviceSecurityPosture,
  DeviceSecuritySyncResult,
  WebBlockingPlan,
} from './windows-agent-model';

/**
 * The Windows Agent's server half: device identity, session lifecycle and activity ingest
 * (`docs/windows-agent.md` §40, §41).
 *
 * Every write the desktop agent causes passes through here. §41 rules out letting the executable
 * write Firestore directly, and this is the other side of that decision — the agent's entire
 * vocabulary is the nine routes in `/api/windows-agent`, each of which validates a request and
 * calls one function in this file. Nothing in `windows/` holds a Firebase credential, and nothing
 * it sends is stored without passing through `windows-agent-rules.ts` first.
 *
 * ── How an agent proves who it is ──────────────────────────────────────────────────────────────
 *
 * Two independent facts, exactly as §40 asks: a **user token** and a **device identity**.
 *
 *   • The user is a Firebase ID token, verified the same way every other API route in this
 *     application verifies one, and resolved to a `users` document by uid and then by email —
 *     because a user whose Firestore id is not their Firebase uid is a real state in this database
 *     (see `authenticateAccess` in `access-control-server.ts`).
 *
 *   • The device is a 256-bit secret issued once at enrolment and sent in `X-SEL-Device-Secret`.
 *     Firestore stores only a salted scrypt hash of it. This is deliberately an API-key scheme and
 *     not a signature scheme: a signature would protect against a compromised TLS channel, which
 *     is not the threat here, and would add a clock-synchronisation failure mode to a fleet of PCs
 *     whose clocks are, demonstrably, the thing most likely to be wrong.
 *
 * Neither fact alone is sufficient. A stolen device secret cannot open a session without somebody
 * signing in; a stolen password cannot open one on a PC the person is not allowed to use.
 *
 * ── Why ingest is a read-then-fold rather than a plain write ───────────────────────────────────
 *
 * §27 requires duplicate suppression across retries, and §31 requires that the session and daily
 * totals be maintained incrementally rather than recomputed. Those two pull in opposite directions:
 * incremental counters cannot be made idempotent by a merge write, because `increment(120)` applied
 * twice adds 240. So `ingestActivityBatch` reads which span ids already exist, folds only the new
 * ones into the counters, and reports the duplicates back so the agent can drop them from its
 * queue. A batch replayed ten times therefore moves the totals exactly once.
 */

/**
 * `scrypt` with a cost parameter, as a promise.
 *
 * Written out rather than `promisify(scrypt)` because the promisified type only exposes the
 * three-argument overload, and the whole point of using scrypt here is to set `N` explicitly — a
 * hash at the library default cost is not the hash this module means to compute.
 */
function scrypt(secret: string, salt: Buffer, keyLength: number, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(secret, salt, keyLength, { N: cost }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/* ------------------------------------------------------------------------------------------------
 * Errors
 * ---------------------------------------------------------------------------------------------- */

/** An error with an HTTP status and, where the agent needs to branch on it, a machine code. */
type AgentErrorCode =
  | LoginRejectionCode
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'ERP_SESSION_UNAVAILABLE';

// Plain fields rather than constructor parameter properties, which Node cannot strip: the tests run
// this file as it is.
export class AgentRequestError extends Error {
  readonly status: number;
  readonly code: AgentErrorCode;
  /**
   * Extra fields merged into the response body.
   *
   * For naming a server misconfiguration to a caller that has already authenticated — never
   * for anything an unauthenticated request could reach, and never for a value that is itself
   * sensitive. Used by the ERP session route to say *which* way token signing is broken,
   * because the alternative is an administrator correlating a generic 500 against logs.
   */
  readonly details?: Record<string, unknown>;

  constructor(message: string, status = 400, code: AgentErrorCode = 'BAD_REQUEST', details?: Record<string, unknown>) {
    super(message);
    this.name = 'AgentRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Turn any thrown value into the JSON body and status a route should return. */
export function agentErrorResponse(error: unknown): { body: Record<string, unknown>; status: number } {
  if (error instanceof AgentRequestError) {
    return {
      body: { error: error.message, code: error.code, ...(error.details || {}) },
      status: error.status,
    };
  }
  console.error('[windows-agent] Unhandled error:', error);
  return { body: { error: 'Something went wrong. Please try again.', code: 'BAD_REQUEST' }, status: 500 };
}

/* ------------------------------------------------------------------------------------------------
 * Device secrets
 * ---------------------------------------------------------------------------------------------- */

const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_COST = 16_384;

/** A fresh device secret: 32 random bytes, base64url, shown to the installer exactly once. */
export function generateDeviceSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** `scrypt$<cost>$<salt-b64>$<hash-b64>`. Self-describing so the cost can be raised later. */
export async function hashDeviceSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(secret, salt, SCRYPT_KEY_LENGTH, SCRYPT_COST);
  return `scrypt$${SCRYPT_COST}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/**
 * Constant-time verification.
 *
 * `timingSafeEqual` throws on a length mismatch, which would itself leak a bit, so the lengths are
 * compared first and a mismatch fails without calling it — the derived key length is fixed and
 * public, so nothing is learned from that comparison.
 */
export async function verifyDeviceSecret(secret: string, stored: string): Promise<boolean> {
  if (!secret || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const cost = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(cost) || cost < 1024) return false;
  try {
    const salt = Buffer.from(parts[2], 'base64');
    const expected = Buffer.from(parts[3], 'base64');
    const derived = await scrypt(secret, salt, expected.length, cost);
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------------------------------------
 * Request plumbing
 * ---------------------------------------------------------------------------------------------- */

const DEVICE_ID_HEADER = 'x-sel-device-id';
const DEVICE_SECRET_HEADER = 'x-sel-device-secret';
const AGENT_VERSION_HEADER = 'x-sel-agent-version';

function bearerToken(request: Request): string {
  const header = request.headers.get('authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/**
 * The caller's IP, as far as it can be known behind the hosting proxy.
 *
 * The first entry of `x-forwarded-for` is the client; the rest are proxies. Recorded for the audit
 * trail and the device page, and never used for an authorisation decision — an IP is trivially
 * spoofable in a header and treating it as identity would be security theatre.
 */
export function clientIpOf(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || null;
  return request.headers.get('x-real-ip')?.trim() || null;
}

export interface AuthenticatedDevice {
  deviceId: string;
  device: WindowsDevice;
  agentVersion: string | null;
  ipAddress: string | null;
}

/**
 * Verify the device credential alone.
 *
 * Used by the routes an unauthenticated PC legitimately calls — the version check and the policy
 * fetch a gate needs before anybody has signed in. A blocked or retired device fails here, so a
 * machine an administrator has taken out of service stops being able to reach anything at all.
 */
export async function authenticateDevice(request: Request): Promise<AuthenticatedDevice> {
  const deviceId = (request.headers.get(DEVICE_ID_HEADER) || '').trim();
  const secret = (request.headers.get(DEVICE_SECRET_HEADER) || '').trim();
  if (!deviceId || !secret) {
    throw new AgentRequestError('This computer is not enrolled.', 401, 'DEVICE_UNKNOWN');
  }

  const firestore = getFirebaseAdminFirestore();
  const snapshot = await firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(deviceId).get();
  if (!snapshot.exists) {
    throw new AgentRequestError('This computer is not enrolled.', 401, 'DEVICE_UNKNOWN');
  }

  const device = { id: snapshot.id, ...(snapshot.data() as Omit<WindowsDevice, 'id'>) };
  if (!(await verifyDeviceSecret(secret, device.deviceSecretHash))) {
    throw new AgentRequestError('This computer’s credential is no longer valid.', 401, 'DEVICE_UNKNOWN');
  }

  if (device.status === 'BLOCKED') {
    throw new AgentRequestError(
      device.statusReason || 'This computer has been blocked by an administrator.',
      403,
      'DEVICE_BLOCKED',
    );
  }
  if (device.status === 'RETIRED' || device.status === 'DISABLED') {
    throw new AgentRequestError('This computer is no longer in service.', 403, 'DEVICE_RETIRED');
  }

  return {
    deviceId,
    device,
    agentVersion: request.headers.get(AGENT_VERSION_HEADER)?.trim() || device.agentVersion,
    ipAddress: clientIpOf(request),
  };
}

export interface AgentUserIdentity {
  userId: string;
  /**
   * The Firebase Auth uid, which is not always the `users` document id in this database.
   *
   * Kept separately because the two are used for different things: `userId` addresses the
   * application record, while anything handed back to Firebase — minting a custom token for the
   * embedded ERP window, for instance — must use the uid Firebase itself issued.
   */
  firebaseUid: string;
  name: string;
  email: string | null;
  employeeId: string | null;
  employeeNo: string | null;
  departmentId: string | null;
  departmentName: string | null;
  photoURL: string | null;
  status: string;
}

/** Where a person sits, remembered for a while: every beat resolves its user, and this rarely moves. */
const DEPARTMENT_CACHE_TTL_MS = 10 * 60_000;
const departmentCache = new Map<string, { at: number; department: { id: string | null; name: string | null } }>();

/**
 * The department to file a person's activity under.
 *
 * Accounts are created without one of their own: it is kept with their access grant. Read only from
 * the user record, every session, daily total and department policy came out as "no department".
 *
 * Never the reason a sign-in fails. A read that goes wrong leaves what the user record says, and is
 * not remembered.
 */
async function departmentOf(
  firestore: Firestore,
  userId: string,
  recorded: { id: string | null; name: string | null },
): Promise<{ id: string | null; name: string | null }> {
  if (recorded.id && recorded.name) return recorded;
  const cached = departmentCache.get(userId);
  if (cached && Date.now() - cached.at < DEPARTMENT_CACHE_TTL_MS) return cached.department;
  try {
    let id = recorded.id;
    if (!id) {
      const granted = (await firestore.collection('accessGrants').doc(userId).get()).data()?.departmentIds;
      id = Array.isArray(granted) ? granted.find((value): value is string => typeof value === 'string' && value !== '') ?? null : null;
    }
    const name = id ? (await firestore.collection('departments').doc(id).get()).data()?.name : null;
    const department = { id, name: typeof name === 'string' && name ? name : recorded.name };
    departmentCache.set(userId, { at: Date.now(), department });
    return department;
  } catch (error) {
    console.error('[windows-agent] Department lookup failed:', error);
    return recorded;
  }
}

/**
 * Resolve a Firebase ID token to the application user behind it.
 *
 * Falls back from uid to email exactly as `AuthProvider` and `authenticateAccess` do, for the same
 * reason: this database contains users whose document id is not their Firebase uid, and an agent
 * that refused to sign them in would be refusing real employees.
 */
export async function resolveAgentUser(idToken: string): Promise<AgentUserIdentity> {
  if (!idToken) throw new AgentRequestError('Sign-in is required.', 401, 'UNAUTHORIZED');

  let decoded;
  try {
    decoded = await getFirebaseAdminAuth().verifyIdToken(idToken);
  } catch {
    throw new AgentRequestError('Your sign-in could not be verified.', 401, 'UNAUTHORIZED');
  }

  const firestore = getFirebaseAdminFirestore();
  let snapshot = await firestore.collection('users').doc(decoded.uid).get();
  if (!snapshot.exists && decoded.email) {
    const byEmail = await firestore
      .collection('users')
      .where('email', '==', decoded.email.toLowerCase())
      .limit(1)
      .get();
    if (!byEmail.empty) snapshot = byEmail.docs[0];
  }
  if (!snapshot.exists) {
    throw new AgentRequestError('This sign-in is not linked to a SEL LIVE account.', 403, 'USER_NOT_REGISTERED');
  }

  const data = snapshot.data() || {};
  if (data.status === 'Inactive') {
    throw new AgentRequestError('This account is inactive. Contact HR.', 403, 'USER_INACTIVE');
  }

  const department = await departmentOf(firestore, snapshot.id, {
    id: typeof data.departmentId === 'string' && data.departmentId ? data.departmentId : null,
    name: typeof data.departmentName === 'string' && data.departmentName ? data.departmentName : null,
  });
  return {
    userId: snapshot.id,
    firebaseUid: decoded.uid,
    name: String(data.name || data.email || 'User'),
    email: data.email ? String(data.email) : null,
    employeeId: data.employeeId ? String(data.employeeId) : null,
    employeeNo: data.employeeNo ? String(data.employeeNo) : null,
    departmentId: department.id,
    departmentName: department.name,
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
    status: String(data.status || 'Active'),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Policy
 * ---------------------------------------------------------------------------------------------- */

/**
 * The policy documents, cached for a few seconds across requests.
 *
 * ── Why a cache at all ────────────────────────────────────────────────────────────────────────
 *
 * Every device resolves a policy on every heartbeat, and now again on every security sync for the
 * website-blocking list. At 200 PCs that is a read of this collection roughly every 200ms, all
 * day, for documents that change a few times a year — and Firestore charges per document, so a
 * handful of policies multiplies into millions of reads a month for no new information.
 *
 * ── Why ten seconds, and what it costs ───────────────────────────────────────────────────────
 *
 * Long enough that the beats and syncs arriving together share one read; short enough that an
 * administrator who saves a policy sees it take effect in the time it takes to look at the device
 * page. The staleness is invisible in practice because it is an order of magnitude below the
 * intervals that consume it — a heartbeat is 90 seconds, an enforcement pass 60.
 *
 * Policies are saved from the browser straight to Firestore, so there is no server-side write
 * path that could invalidate this on change. That is the honest trade: up to ten seconds between
 * saving a policy and the next agent seeing it.
 */
const POLICY_CACHE_TTL_MS = 10_000;
let policyCache: { at: number; policies: WindowsAgentPolicy[] } | null = null;

/** Every policy document, as stored now. Throws where a caller must not act on a guess. */
async function readPolicies(firestore: Firestore): Promise<WindowsAgentPolicy[]> {
  const snapshot = await firestore.collection(WINDOWS_AGENT_COLLECTIONS.policies).get();
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      scopeKind: data.scopeKind,
      scopeId: data.scopeId ?? null,
      scopeLabel: String(data.scopeLabel || doc.id),
      enabled: data.enabled !== false,
      settings: sanitizePolicySettings(data.settings),
    } as WindowsAgentPolicy;
  });
}

/**
 * Resolve the effective policy for a device and the user on it.
 *
 * Reads every policy document — there are at most a few dozen, one per department plus exceptions,
 * and the alternative is four indexed queries per heartbeat across the whole fleet. At 200 PCs
 * beating every 90 seconds that difference is roughly 750,000 reads a day.
 */
export async function resolveEffectivePolicy(subject: {
  userId: string | null;
  deviceId: string | null;
  departmentIds: string[];
}): Promise<ResolvedAgentPolicy> {
  const now = Date.now();
  if (policyCache && now - policyCache.at < POLICY_CACHE_TTL_MS) {
    return resolveAgentPolicy(policyCache.policies, subject);
  }

  const policies = await readPolicies(getFirebaseAdminFirestore()).catch(() => null);
  // A failed read falls through to the cache if there is one. A momentary Firestore error should
  // not hand a PC the built-in defaults — which would switch off whatever the company configured
  // for as long as the outage lasts.
  if (!policies) {
    return policyCache
      ? resolveAgentPolicy(policyCache.policies, subject)
      : defaultResolvedPolicy();
  }

  policyCache = { at: now, policies };
  return resolveAgentPolicy(policies, subject);
}

/* ------------------------------------------------------------------------------------------------
 * Application catalogue (§22)
 * ---------------------------------------------------------------------------------------------- */

interface CatalogEntry {
  displayName: string;
  category: AppCategory;
}

/**
 * The catalogue, cached in process for a minute.
 *
 * Ingest needs it on every batch and it changes when an administrator recategorises something —
 * a minute of staleness costs a few rows being filed under their old category, and saves a
 * collection read per batch per PC all day. The cache is per server instance and self-healing, so
 * nothing needs invalidating on write.
 */
let catalogCache: { at: number; entries: Map<string, CatalogEntry> } | null = null;
const CATALOG_TTL_MS = 60_000;

export async function loadAppCatalog(force = false): Promise<Map<string, CatalogEntry>> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.entries;
  }
  const firestore = getFirebaseAdminFirestore();
  const entries = new Map<string, CatalogEntry>();
  const snapshot = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.appCatalog)
    .get()
    .catch(() => null);
  snapshot?.docs.forEach((doc) => {
    const data = doc.data();
    entries.set(doc.id, {
      displayName: String(data.displayName || doc.id),
      category: (data.category as AppCategory) || 'UNCLASSIFIED',
    });
  });
  catalogCache = { at: Date.now(), entries };
  return entries;
}

/** Seed the built-in catalogue. Idempotent — existing rows are left exactly as they are. */
export async function seedAppCatalog(): Promise<number> {
  const firestore = getFirebaseAdminFirestore();
  const collection = firestore.collection(WINDOWS_AGENT_COLLECTIONS.appCatalog);
  const existing = await collection.get();
  const known = new Set(existing.docs.map((doc) => doc.id));

  let written = 0;
  let batch = firestore.batch();
  for (const [processKey, seed] of Object.entries(DEFAULT_APP_CATALOG)) {
    if (known.has(processKey)) continue;
    batch.set(collection.doc(processKey), {
      processName: processKey,
      displayName: seed.displayName,
      category: seed.category,
      isBuiltIn: true,
      autoDiscovered: false,
      firstSeenAt: null,
      lastSeenAt: null,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: 'system',
      createdByName: 'System',
    });
    written += 1;
    if (written % 400 === 0) {
      await batch.commit();
      batch = firestore.batch();
    }
  }
  if (written % 400 !== 0) await batch.commit();
  catalogCache = null;
  return written;
}

/* ------------------------------------------------------------------------------------------------
 * Enrolment and registration (§4, §45)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The device already enrolled for this physical machine, if there is one.
 *
 * ── Why the placeholder check ─────────────────────────────────────────────────────────────────
 *
 * A key that is the same on every PC is worse than no key: it would collapse an entire fleet
 * onto one device document. Windows' MachineGuid is normally unique, but cloned images and some
 * virtualisation tooling leave it as a well-known constant, so the obviously-wrong values are
 * refused rather than trusted.
 *
 * ── Why the oldest wins ───────────────────────────────────────────────────────────────────────
 *
 * Where duplicates already exist — every installation that ran before this check — the first
 * document is the one carrying the history, the assignments and the approval. Re-registering
 * onto it folds the machine back onto its own record instead of adopting the stray.
 *
 * Never throws. A machine that cannot be recognised must still be able to enrol; failing the
 * lookup means a possible duplicate, while failing the registration means a PC that cannot
 * report at all.
 */
async function findDeviceByMachineGuid(
  firestore: FirebaseFirestore.Firestore,
  machineGuid: string | null,
): Promise<string> {
  const guid = (machineGuid || '').trim().toLowerCase();
  if (!guid || guid.length < 8) return '';
  if (PLACEHOLDER_MACHINE_GUIDS.has(guid)) return '';

  try {
    const matches = await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.devices)
      .where('facts.machineGuid', '==', machineGuid)
      .get();
    if (matches.empty) return '';

    // In service first, then oldest.
    //
    // A blocked or retired duplicate must not win, or a machine re-enrolling would attach
    // itself to a record an administrator has deliberately taken out of service — and then be
    // refused by the check below, permanently, with no way back.
    const ranked = matches.docs
      .slice()
      .sort((left, right) => {
        const leftOut = isWithdrawn(left.get('status'));
        const rightOut = isWithdrawn(right.get('status'));
        if (leftOut !== rightOut) return leftOut ? 1 : -1;
        return createdAtMillis(left.get('createdAt')) - createdAtMillis(right.get('createdAt'));
      });
    return ranked[0].id;
  } catch (error) {
    console.error('[windows-agent] Could not look up a device by machineGuid:', error);
    return '';
  }
}

/**
 * A creation stamp as a number, whatever it is stored as.
 *
 * `createdAt` on these documents is a Firestore `Timestamp`, and `String(timestamp)` is
 * `"[object Object]"` — so the obvious `localeCompare` on the stringified value compares two
 * identical strings, returns zero for every pair, and leaves the order arbitrary. That is not a
 * hypothetical: the first version of this function did exactly that, and picked the *newer* of
 * the two documents on the machine it was written to fix.
 *
 * Also accepts an ISO string and a Date, because the field is typed `WindowsAgentTimestampLike`
 * and older documents carry strings.
 */
function createdAtMillis(value: unknown): number {
  if (!value) return Number.MAX_SAFE_INTEGER;
  if (typeof value === 'object' && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
  }
  if (typeof value === 'number') return value;
  // Unknown shape: sort last, so a document whose stamp cannot be read never beats one whose can.
  return Number.MAX_SAFE_INTEGER;
}

/** Blocked and retired machines are out of service and must not win a duplicate match. */
function isWithdrawn(status: unknown): boolean {
  return status === 'BLOCKED' || status === 'RETIRED';
}

/** Values seen on more than one machine, and therefore useless as an identity. */
const PLACEHOLDER_MACHINE_GUIDS = new Set([
  '00000000-0000-0000-0000-000000000000',
  'ffffffff-ffff-ffff-ffff-ffffffffffff',
]);

function sanitizeFacts(raw: unknown): DeviceMachineFacts {
  const input = (raw || {}) as Record<string, unknown>;
  const text = (value: unknown, max = 120): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
  };
  return {
    hostname: text(input.hostname, 80) || 'unknown-host',
    machineGuid: text(input.machineGuid, 64),
    windowsVersion: text(input.windowsVersion, 80),
    architecture: text(input.architecture, 20),
    manufacturer: text(input.manufacturer, 80),
    model: text(input.model, 80),
    serialNumber: text(input.serialNumber, 80),
    totalMemoryMb: Number.isFinite(Number(input.totalMemoryMb)) ? Math.round(Number(input.totalMemoryMb)) : null,
    timeZoneId: text(input.timeZoneId, 60),
  };
}

/**
 * Every reason an enrolment code may be refused, in one place.
 *
 * Extracted so that the code the setup screen checks and the code registration accepts cannot
 * drift apart. A screen that says "code accepted" and an enrolment that then fails on the same
 * code would be worse than no check at all — the person at the PC would have been told the one
 * thing they could act on was fine.
 *
 * Throws rather than returning a verdict, because every caller wants the wording.
 */
async function requireUsableEnrollmentCode(
  firestore: Firestore,
  rawCode: unknown,
): Promise<{ code: string; ref: DocumentReference; data: Record<string, unknown> }> {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new AgentRequestError('An enrolment code is required.', 400);

  const snapshot = await firestore.collection(WINDOWS_AGENT_COLLECTIONS.enrollmentCodes).doc(code).get();
  if (!snapshot.exists) throw new AgentRequestError('That enrolment code is not recognised.', 403);

  const data = (snapshot.data() || {}) as Record<string, unknown>;
  if (data.enabled === false) throw new AgentRequestError('That enrolment code has been disabled.', 403);
  if (data.expiresAt && new Date(String(data.expiresAt)) < new Date()) {
    throw new AgentRequestError('That enrolment code has expired.', 403);
  }
  const maxRegistrations = data.maxRegistrations;
  if (
    typeof maxRegistrations === 'number' &&
    Number(data.registrationCount || 0) >= maxRegistrations
  ) {
    throw new AgentRequestError('That enrolment code has reached its registration limit.', 403);
  }

  return { code, ref: snapshot.ref, data };
}

/** What the setup screen learns about a code it is about to use. */
export interface EnrollmentCodeCheck {
  code: string;
  departmentName: string | null;
  assignedLocation: string | null;
  /** False when a device enrolled with this code waits for an administrator (§45). */
  autoApprove: boolean;
  /** Null when the code has no registration limit. */
  remainingRegistrations: number | null;
}

/**
 * Check a code without redeeming it, so the agent's setup screen can refuse a bad one up front.
 *
 * Unauthenticated, like registration itself, and for the same reason: a PC being set up has no
 * credential yet. It is a strictly smaller exposure than the registration route beside it — one
 * document read by id, no writes, and nothing returned that a successful registration would not
 * have revealed anyway.
 *
 * Deliberately **not** audited. It would be the only unauthenticated route in the module that
 * writes, so anybody could fill the audit collection by holding down a key, and the resulting
 * noise would bury the administrative trail §50 exists to keep readable. A code that gets as far
 * as being redeemed is recorded by `registerDevice`.
 *
 * It does tell an attacker whether a guessed code is valid. That was already true of registration
 * — see the note on the route — and a code buys the ability to enrol a machine, not to see
 * anybody's data: a device credential cannot open a session without a real employee signing in.
 */
export async function checkEnrollmentCode(rawCode: unknown): Promise<EnrollmentCodeCheck> {
  const firestore = getFirebaseAdminFirestore();
  const { code, data } = await requireUsableEnrollmentCode(firestore, rawCode);

  const maxRegistrations = typeof data.maxRegistrations === 'number' ? data.maxRegistrations : null;

  return {
    code,
    departmentName: (data.departmentName as string) ?? null,
    assignedLocation: (data.assignedLocation as string) ?? null,
    autoApprove: data.autoApprove !== false,
    remainingRegistrations:
      maxRegistrations === null
        ? null
        : Math.max(0, maxRegistrations - Number(data.registrationCount || 0)),
  };
}

/**
 * Enrol a PC, or re-issue a credential to one being reinstalled.
 *
 * The secret is returned in the response and then never again — it exists in Firestore only as a
 * scrypt hash, so an exported database does not let anybody impersonate a machine (§4).
 *
 * A reinstall over an existing `deviceId` **rotates** the secret rather than reusing it, and bumps
 * `secretVersion`. That is the behaviour that makes "Force Re-authentication" on the device page
 * meaningful: the old credential stops working the moment a new one is issued, so a cloned disk
 * image carrying yesterday's secret is locked out rather than silently accepted alongside the
 * machine it was cloned from.
 */
export async function registerDevice(
  input: DeviceRegisterInput,
  context: { ipAddress: string | null },
): Promise<DeviceRegisterResult> {
  const firestore = getFirebaseAdminFirestore();
  const { code, ref: codeRef, data: codeData } = await requireUsableEnrollmentCode(
    firestore,
    input.enrollmentCode,
  );

  const facts = sanitizeFacts(input.facts);
  const agentVersion = String(input.agentVersion || '').trim().slice(0, 40) || null;
  const autoApprove = codeData.autoApprove !== false;
  const nowIso = new Date().toISOString();

  const secret = generateDeviceSecret();
  const deviceSecretHash = await hashDeviceSecret(secret);

  // The device id the agent already holds, if it has one.
  const claimedId = typeof input.deviceId === 'string' ? input.deviceId.trim() : '';

  // ── Otherwise, recognise the machine by its own identity ──────────────────────────────────
  //
  // Without this, one PC becomes two rows. The agent only sends a `deviceId` when it still has
  // `device.json`, and that file legitimately goes missing: a reinstall that clears ProgramData,
  // `--reset-identity` after re-imaging, DPAPI failing to decrypt it, or somebody wiping the
  // folder. Every one of those produced a second document for the same computer, and the fleet
  // list then shows "ASHISH" twice — one of them with no heartbeat, forever, because only one
  // agent is actually running.
  //
  // MachineGuid is the right key. Windows generates it at installation and it survives renames,
  // domain joins and hardware changes, whereas the hostname repeats across a fleet and the BIOS
  // serial is frequently a placeholder — this very machine reports "Default string".
  //
  // Deliberately *not* a uniqueness constraint that rejects the registration: a PC re-enrolling
  // must succeed and keep its history, not be refused. Recognising it is the whole point.
  const existingId = claimedId || (await findDeviceByMachineGuid(firestore, facts.machineGuid));

  const deviceRef = existingId
    ? firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(existingId)
    : firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc();

  const existing = existingId ? await deviceRef.get() : null;
  const isReregistration = Boolean(existing?.exists);
  const previous = (existing?.data() || {}) as Partial<WindowsDevice>;

  if (isReregistration && (previous.status === 'BLOCKED' || previous.status === 'RETIRED')) {
    throw new AgentRequestError('This computer has been withdrawn from service.', 403, 'DEVICE_BLOCKED');
  }

  const status = isReregistration
    ? (previous.status ?? (autoApprove ? 'ACTIVE' : 'PENDING'))
    : autoApprove
      ? 'ACTIVE'
      : 'PENDING';

  await deviceRef.set(
    {
      deviceName: previous.deviceName || facts.hostname,
      status,
      facts,
      deviceSecretHash,
      secretVersion: Number(previous.secretVersion || 0) + 1,
      enrollmentCode: code,
      departmentId: previous.departmentId ?? codeData.departmentId ?? null,
      departmentName: previous.departmentName ?? codeData.departmentName ?? null,
      assignedLocation: previous.assignedLocation ?? codeData.assignedLocation ?? null,
      assignedUserIds: previous.assignedUserIds ?? [],
      agentVersion,
      updateRing: previous.updateRing ?? 'BROAD',
      updateStatus: 'UP_TO_DATE',
      firstRegisteredAt: previous.firstRegisteredAt ?? nowIso,
      ipAddress: context.ipAddress,
      updatedAt: FieldValue.serverTimestamp(),
      ...(isReregistration
        ? {}
        : {
            lastHeartbeatAt: null,
            lastLoginAt: null,
            lastLogoutAt: null,
            lastSeenUserId: null,
            lastSeenUserName: null,
            createdAt: FieldValue.serverTimestamp(),
            createdBy: 'agent',
            createdByName: 'Agent enrolment',
          }),
    },
    { merge: true },
  );

  if (!isReregistration) {
    await codeRef.update({ registrationCount: FieldValue.increment(1) });
  }

  await writeAudit({
    action: isReregistration ? 'DEVICE_SECRET_ROTATED' : 'DEVICE_REGISTERED',
    actorId: 'agent',
    actorName: facts.hostname,
    targetType: 'device',
    targetId: deviceRef.id,
    targetLabel: previous.deviceName || facts.hostname,
    oldValue: isReregistration ? { secretVersion: previous.secretVersion ?? 0 } : null,
    newValue: { enrollmentCode: code, agentVersion, status },
    reason: isReregistration ? 'Agent re-registered on this machine.' : null,
    ipAddress: context.ipAddress,
    userAgent: null,
  });

  return {
    deviceId: deviceRef.id,
    deviceSecret: secret,
    secretVersion: Number(previous.secretVersion || 0) + 1,
    deviceName: previous.deviceName || facts.hostname,
    status: status as WindowsDevice['status'],
    approved: status === 'ACTIVE' || status === 'MAINTENANCE',
  };
}

/* ------------------------------------------------------------------------------------------------
 * Device access
 * ---------------------------------------------------------------------------------------------- */

/**
 * One person's computer restriction, or null when they have none.
 *
 * Keyed by user id, so this is a single `get` on the sign-in path rather than a query — sign-in
 * is the one request an employee is standing at a keyboard waiting for, and an index lookup is
 * not where to spend that time. A missing document means "any computer", which is both the
 * default and the overwhelmingly common case.
 */
export async function loadUserDeviceAccess(
  userId: string,
): Promise<{ allowedDeviceIds: string[] } | null> {
  try {
    const snapshot = await getFirebaseAdminFirestore()
      .collection(WINDOWS_AGENT_COLLECTIONS.userAccess)
      .doc(userId)
      .get();
    if (!snapshot.exists) return null;
    const allowed = snapshot.get('allowedDeviceIds');
    return Array.isArray(allowed) ? { allowedDeviceIds: allowed.map(String) } : null;
  } catch (error) {
    // Fail open, deliberately, and loudly.
    //
    // A read failure here would otherwise lock every employee out of every PC over a Firestore
    // hiccup — turning a transient backend problem into a company-wide inability to start work.
    // The device-side list still applies and is already loaded, so the fleet is not unguarded;
    // what is lost is the narrower per-person restriction, for the duration of the outage.
    console.error('[windows-agent] Could not read the user device restriction; allowing:', error);
    return null;
  }
}

/* ------------------------------------------------------------------------------------------------
 * Sessions (§5, §7)
 * ---------------------------------------------------------------------------------------------- */

export interface OpenSessionResult {
  sessionId: string;
  loginAt: string;
  resumed: boolean;
  lateLogin: boolean;
  lateByMinutes: number;
  policy: ResolvedAgentPolicy;
}

type SessionData = DocumentData;

/**
 * A session's id on a later day.
 *
 * An installed agent keeps one session id for as long as it is signed in, days if nobody signs out.
 * A session belongs to one work date, so what the agent reports after midnight is filed under the
 * same id with the date added: every retry finds the same document, and no agent needs to know.
 */
const CONTINUATION_MARK = '~';
const continuationId = (sessionId: string, workDate: string) =>
  `${sessionId.split(CONTINUATION_MARK)[0]}${CONTINUATION_MARK}${workDate}`;

const sessionRefOf = (firestore: Firestore, sessionId: string): DocumentReference =>
  firestore.collection(WINDOWS_AGENT_COLLECTIONS.sessions).doc(sessionId);

const dailyRefOf = (firestore: Firestore, userId: string, workDate: string): DocumentReference =>
  firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.dailyActivity)
    .doc(windowsAgentIds.dailyActivity(userId, workDate));

const earliest = (...instants: (Date | null)[]): Date =>
  new Date(Math.min(...instants.filter((value): value is Date => value !== null).map((value) => value.getTime())));

const emptyTail = (): SessionTail => ({
  activeSeconds: 0,
  idleSeconds: 0,
  extendedIdleSeconds: 0,
  lockedSeconds: 0,
  offlineSeconds: 0,
  applications: {},
});

/** The last heartbeat was missed too often, judged by the interval this person's PC really runs on. */
async function sessionPolicy(firestore: Firestore, session: SessionData): Promise<ResolvedAgentPolicy> {
  const deviceId = String(session.deviceId || '') || null;
  let deviceDepartmentId = session.deviceDepartmentId;
  if (deviceDepartmentId === undefined && deviceId) {
    // Opened before the session kept it. The computer knows, unless it has been removed since.
    deviceDepartmentId = await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.devices)
      .doc(deviceId)
      .get()
      .then((device) => device.data()?.departmentId ?? null)
      .catch(() => null);
  }
  return resolveEffectivePolicy({
    userId: String(session.userId || '') || null,
    deviceId,
    departmentIds: [...new Set([session.departmentId, deviceDepartmentId])].filter(
      (value): value is string => typeof value === 'string' && value !== '',
    ),
  });
}

/**
 * Ended for good: signed out, or replaced by a sign-in elsewhere.
 *
 * A session that only went quiet is not — its end is a guess, and the PC may come back to say so.
 */
const endedForGood = (session: SessionData): boolean =>
  session.status !== 'OPEN' &&
  (Boolean(session.supersededAt) || Boolean(session.signedOutAt) || session.logoutEstimated !== true);

/** How far a session may be credited: never past its own day, a sign-out, or the sign-in that replaced it. */
function creditLimit(session: SessionData, now: Date, nextLoginAt: string | null = null): Date {
  return earliest(
    now,
    endOfWorkDate(String(session.workDate)),
    session.status !== 'OPEN' && session.logoutEstimated !== true ? parseInstant(session.logoutAt) : null,
    parseInstant(session.supersededAt),
    parseInstant(session.signedOutAt),
    parseInstant(nextLoginAt),
  );
}

/** The four parts a session's time divides into. */
const TIME_BUCKETS = ['activeSeconds', 'idleSeconds', 'extendedIdleSeconds', 'lockedSeconds'] as const;

/**
 * Wall clock, held to at least what was recorded inside it.
 *
 * Each span is rounded to whole seconds by itself, so a few hundred of them end to end can come to
 * more than the hour they fill, and a report would show more activity than attendance.
 */
const atLeastRecorded = (wallClockSeconds: number, buckets: Record<string, unknown>): number =>
  Math.max(wallClockSeconds, TIME_BUCKETS.reduce((sum, bucket) => sum + Math.max(0, Number(buckets[bucket] || 0)), 0));

/** How a session whose agent is no longer vouching for it should be ended. */
interface SessionEnd {
  endReason: SessionEndReason;
  endedAt: string;
  estimated: boolean;
  /** The PC was still on at midnight with nobody at it: end at the last activity, not at midnight. */
  leftOn?: boolean;
  supersededAt?: string | null;
  /** A real sign-out, which for a session of an earlier day is not the session's own end. */
  signedOut?: { at: string; reason: SessionEndReason };
}

/**
 * How a session ends when its day does and the PC is still on.
 *
 * At the last activity — but only where activity is recorded. With application tracking switched
 * off nothing but locks arrives, and a working day would be cut back to its lunch break; there the
 * last heartbeat of the day is the best there is.
 */
function endOfDayLeftOn(session: SessionData, settings: Pick<ResolvedAgentPolicy['settings'], 'applicationTrackingEnabled'>): SessionEnd {
  if (settings.applicationTrackingEnabled !== false) {
    return { endReason: 'HEARTBEAT_TIMEOUT', endedAt: endOfWorkDate(String(session.workDate)).toISOString(), estimated: true, leftOn: true };
  }
  const estimate = estimateUncleanEnd({
    loginAt: String(session.loginAt),
    lastHeartbeatAt: session.lastHeartbeatAt ?? null,
    lastActivityAt: session.lastActivityAt ?? null,
  });
  return { endReason: estimate.endReason, endedAt: estimate.endedAt, estimated: true };
}

function endOfQuietSession(
  session: SessionData,
  options: { settings: ResolvedAgentPolicy['settings']; now: Date },
): (SessionEnd & { aliveAtMidnight?: boolean }) | null {
  const dayEnd = endOfWorkDate(String(session.workDate));
  const beats = {
    loginAt: String(session.loginAt),
    lastHeartbeatAt: session.lastHeartbeatAt ?? null,
    lastActivityAt: session.lastActivityAt ?? null,
  };
  const { heartbeatIntervalSeconds } = options.settings;
  if (options.now > dayEnd && !isSessionAbandoned(beats, { heartbeatIntervalSeconds, now: dayEnd })) {
    return { ...endOfDayLeftOn(session, options.settings), aliveAtMidnight: true };
  }
  if (!isSessionAbandoned(beats, { heartbeatIntervalSeconds, now: options.now })) return null;
  const estimate = estimateUncleanEnd(beats);
  return { endReason: estimate.endReason, endedAt: estimate.endedAt, estimated: true };
}

/**
 * The writes that end a session and carry the difference into its day.
 *
 * The day's logged-in time is always the sum of its sessions' `totalSeconds`: whatever this changes
 * in the one, up or down, it changes in the other by the same amount.
 */
function closingWrites(
  session: SessionData,
  day: DocumentData,
  end: SessionEnd,
): { session: Record<string, unknown>; day: Record<string, unknown>; usage: Record<string, number>; endedAt: string } {
  // The caller read the day in the same transaction, so its new figures are written outright: an
  // increment could take a record that had fallen behind its sessions below zero.
  const less = (stored: unknown, by: number) => Math.max(0, Number(stored || 0) - by);
  const loginAt = new Date(String(session.loginAt));
  const dayEnd = endOfWorkDate(String(session.workDate));
  const tail: SessionTail | null = end.leftOn && session.tail ? { ...emptyTail(), ...session.tail } : null;

  // Sessions opened before the tail was kept have nothing to take back; theirs end at midnight. And
  // no end comes before something recorded in the session, whatever a PC's clock said.
  const wanted = tail
    ? parseInstant(session.lastActiveAt) ?? loginAt
    : new Date(Math.max((parseInstant(end.endedAt) ?? loginAt).getTime(), (parseInstant(session.lastActivityAt) ?? loginAt).getTime()));
  const endedAt = new Date(Math.max(loginAt.getTime(), Math.min(wanted.getTime(), dayEnd.getTime())));
  const endedIso = endedAt.toISOString();
  const buckets = Object.fromEntries(
    TIME_BUCKETS.map((bucket) => [bucket, less(session[bucket], tail?.[bucket] ?? 0)]),
  );
  const totalSeconds = atLeastRecorded(secondsBetween(loginAt, endedAt), buckets);

  const sessionWrite: Record<string, unknown> = {
    status: end.estimated ? 'UNCLEAN_END' : 'CLOSED',
    endReason: end.endReason,
    logoutAt: endedIso,
    logoutEstimated: end.estimated,
    presence: 'OFFLINE' as PresenceState,
    totalSeconds,
    ...(end.supersededAt ? { supersededAt: end.supersededAt } : {}),
    ...(end.signedOut ? { signedOutAt: end.signedOut.at, signedOutReason: end.signedOut.reason } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  };
  const existingLogout = typeof day.lastLogoutAt === 'string' ? day.lastLogoutAt : null;
  const dayWrite: Record<string, unknown> = {
    userId: String(session.userId),
    workDate: String(session.workDate),
    lastLogoutAt: existingLogout && existingLogout > endedIso ? existingLogout : endedIso,
    hasUncleanSession: Boolean(day.hasUncleanSession) || end.estimated,
    sessionSeconds: less(day.sessionSeconds, Number(session.totalSeconds || 0) - totalSeconds),
    updatedAt: new Date().toISOString(),
  };

  const usage = tail?.applications ?? {};
  if (tail) {
    for (const bucket of [...TIME_BUCKETS, 'offlineSeconds'] as const) {
      sessionWrite[bucket] = less(session[bucket], tail[bucket]);
      dayWrite[bucket] = less(day[bucket], tail[bucket]);
    }
    sessionWrite.tail = emptyTail();
    if (Object.keys(usage).length) {
      dayWrite.applicationSummary = Object.fromEntries(
        Object.entries(usage).map(([processKey, seconds]) => [processKey, less(day.applicationSummary?.[processKey], seconds)]),
      );
    }
  }
  dayWrite.sessionSeconds = atLeastRecorded(Number(dayWrite.sessionSeconds), { ...day, ...dayWrite });
  return { session: sessionWrite, day: dayWrite, usage, endedAt: endedIso };
}

/** Put `closingWrites` into a transaction whose reads are done. */
function writeClosing(
  transaction: Transaction,
  firestore: Firestore,
  target: { ref: DocumentReference; session: SessionData; day: DocumentData },
  end: SessionEnd,
): string {
  const { ref, session } = target;
  const writes = closingWrites(session, target.day, end);
  transaction.update(ref, writes.session);
  transaction.set(dailyRefOf(firestore, String(session.userId), String(session.workDate)), writes.day, { merge: true });
  for (const [processKey, seconds] of Object.entries(writes.usage)) {
    transaction.set(
      firestore
        .collection(WINDOWS_AGENT_COLLECTIONS.applicationUsage)
        .doc(windowsAgentIds.applicationUsage(ref.id, processKey)),
      { totalSeconds: FieldValue.increment(-seconds), idleSeconds: FieldValue.increment(-seconds) },
      { merge: true },
    );
  }
  return writes.endedAt;
}

/**
 * Close a session and roll its end into the day.
 *
 * `estimated` propagates all the way to the report, because §28 forbids presenting an inferred
 * logout as an observed one. Closing an already-closed session is a no-op rather than an error:
 * a shutdown can race the reaper, and both are entitled to think they closed it. The check and the
 * writes are one transaction, so only one of them moves the day's total.
 */
export async function closeSessionDocument(
  firestore: Firestore,
  sessionId: string,
  end: SessionEnd,
): Promise<boolean> {
  const ref = sessionRefOf(firestore, sessionId);
  const closed = await firestore.runTransaction(async (transaction: Transaction) => {
    const snapshot = await transaction.get(ref);
    const session = snapshot.data();
    if (!session || session.status !== 'OPEN') return null;
    const day = await transaction.get(dailyRefOf(firestore, String(session.userId), String(session.workDate)));
    const endedAt = writeClosing(transaction, firestore, { ref, session, day: day.data() ?? {} }, end);
    return { deviceId: String(session.deviceId), endedAt };
  });
  if (!closed) return false;

  await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.devices)
    .doc(closed.deviceId)
    .update({ lastLogoutAt: closed.endedAt, sessionDay: null, updatedAt: FieldValue.serverTimestamp() })
    .catch(() => {});
  return true;
}

/**
 * Another sign-in by the same person that day, after this session began.
 *
 * Two equality filters, which Firestore answers from the indexes every field already has.
 */
async function laterSessionsOfDay(
  transaction: Transaction,
  firestore: Firestore,
  sessionId: string,
  session: SessionData,
): Promise<{ others: SessionData[]; nextLoginAt: string | null }> {
  const snapshot = await transaction.get(
    firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.sessions)
      .where('userId', '==', String(session.userId))
      .where('workDate', '==', String(session.workDate)),
  );
  const others = snapshot.docs.filter((doc) => doc.id !== sessionId).map((doc) => doc.data());
  const later = others.map((other) => String(other.loginAt)).filter((loginAt) => loginAt > String(session.loginAt)).sort();
  return { others, nextLoginAt: later[0] ?? null };
}

/** The day's last sign-out and unclean mark without the session that turned out not to have ended. */
function dayWithout(others: SessionData[]): { lastLogoutAt: string | null; hasUncleanSession: boolean } {
  const logouts = others.map((other) => other.logoutAt).filter((value): value is string => typeof value === 'string').sort();
  return {
    lastLogoutAt: logouts[logouts.length - 1] ?? null,
    hasUncleanSession: others.some((other) => other.status === 'UNCLEAN_END'),
  };
}

const REOPENED = {
  status: 'OPEN',
  endReason: null,
  logoutAt: null,
  logoutEstimated: false,
} as const;

/**
 * Take back the end of a session that had only gone quiet.
 *
 * Fifteen minutes without a network used to cost the rest of the day: the reaper closed the
 * session, the agent was never told, and everything it sent afterwards fell outside the session and
 * was thrown away. The PC reporting again is the evidence that the guess was wrong.
 *
 * Not where the person has signed in again since — then this session did end, when that one began.
 */
async function reviveSession(
  firestore: Firestore,
  ref: DocumentReference,
  now: Date,
): Promise<{ revived: boolean; session: SessionData | null }> {
  const outcome = await firestore.runTransaction(async (transaction: Transaction) => {
    const session = (await transaction.get(ref)).data();
    if (!session) return { revived: false, session: null };
    if (session.status === 'OPEN') return { revived: true, session };
    if (endedForGood(session) || session.workDate !== workDateOf(now)) return { revived: false, session };

    const { others, nextLoginAt } = await laterSessionsOfDay(transaction, firestore, ref.id, session);
    if (nextLoginAt) {
      transaction.update(ref, { supersededAt: nextLoginAt, updatedAt: FieldValue.serverTimestamp() });
      return { revived: false, session: { ...session, supersededAt: nextLoginAt } };
    }
    transaction.update(ref, { ...REOPENED, lastHeartbeatAt: now.toISOString(), updatedAt: FieldValue.serverTimestamp() });
    transaction.set(
      dailyRefOf(firestore, String(session.userId), String(session.workDate)),
      { ...dayWithout(others), updatedAt: now.toISOString() },
      { merge: true },
    );
    return { revived: true, session: { ...session, ...REOPENED } };
  });
  if (outcome.revived && outcome.session) await clearDeviceLogout(firestore, String(outcome.session.deviceId));
  return outcome;
}

/** The PC's sign-out was taken back, so its next beat need not look the session up again. */
const clearDeviceLogout = (firestore: Firestore, deviceId: string): Promise<unknown> =>
  firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.devices)
    .doc(deviceId)
    .update({ lastLogoutAt: null, updatedAt: FieldValue.serverTimestamp() })
    .catch(() => {});

/** How often a sign-in looks again after closing what the person had open elsewhere. */
const OPEN_ATTEMPTS = 4;

/**
 * Open a work session, or resume today's.
 *
 * §7 is explicit that a reconnect must not create a second attendance record. The question "what
 * does this person have open?" and the answer to it are one transaction, so two agents racing after
 * a network blip — or one retrying a request whose response was lost — cannot both see nothing open
 * and both create a session.
 *
 * A session open on a *different* device is closed rather than left dangling. Somebody who walks
 * from their desk to a site office and signs in there has ended the first session in every sense
 * that matters; leaving it open would show them working on two PCs at once on the live board and
 * would double-count their day.
 */
export async function openOrResumeSession(options: {
  user: AgentUserIdentity;
  device: WindowsDevice;
  agentVersion: string | null;
  ipAddress: string | null;
  offlineLogin: boolean;
  now?: Date;
}): Promise<OpenSessionResult> {
  const { user, device } = options;

  if (device.status === 'PENDING') {
    throw new AgentRequestError(
      'This computer is waiting for administrator approval.',
      403,
      'DEVICE_NOT_APPROVED',
    );
  }
  if (!securityPostureAllowsLogin(
    device.securityPosture,
    device.maintenanceAccess,
    device.securityPolicy,
    new Date(),
    device.securityPolicyChangedAt ?? null,
  )) {
    // Name the checks. "Contact IT; the device page lists the failed checks" told the person at
    // the PC nothing they could act on and told IT nothing they did not have to go and look up —
    // and the commonest cause is an administrator having just switched enforcement on, which the
    // last sentence points straight at.
    const reasons = securityLoginRefusalReasons(
      device.securityPosture,
      device.maintenanceAccess,
      device.securityPolicy,
      { policyChangedAt: device.securityPolicyChangedAt ?? null },
    );
    throw new AgentRequestError(
      reasons.length > 0
        ? `This computer does not meet its SEL LIVE security policy, and the policy refuses a `
          + `sign-in until it does:\n\n• ${reasons.join('\n• ')}\n\n`
          + 'Contact IT. An administrator can clear this from the device page — either by fixing '
          + 'the checks above or by switching off "Refuse sign-in when checks fail".'
        : 'This computer has no fresh, compliant SEL LIVE device-security report. Contact IT; the '
          + 'device page lists the failed checks.',
      403,
      'DEVICE_BLOCKED',
    );
  }
  // Both allow-lists, each defaulting to unrestricted. See `canUserSignInOnDevice` for why one
  // list cannot express a per-person limit.
  const userAccess = await loadUserDeviceAccess(user.userId);
  const access = canUserSignInOnDevice(device, userAccess, user.userId);
  if (!access.allowed && access.refusal) {
    throw new AgentRequestError(describeAccessRefusal(access.refusal), 403, 'USER_NOT_ASSIGNED');
  }

  const departmentIds = [user.departmentId, device.departmentId].filter(
    (value): value is string => Boolean(value),
  );
  const policy = await resolveEffectivePolicy({
    userId: user.userId,
    deviceId: device.id,
    departmentIds,
  });

  if (options.offlineLogin && policy.settings.offlineGraceMinutes <= 0) {
    throw new AgentRequestError(
      'Offline sign-in is not permitted on this computer.',
      403,
      'OFFLINE_NOT_PERMITTED',
    );
  }

  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const workDate = workDateOf(now);
  const nowIso = now.toISOString();
  const sessions = firestore.collection(WINDOWS_AGENT_COLLECTIONS.sessions);
  const departmentId = user.departmentId ?? device.departmentId ?? null;
  const departmentName = user.departmentName ?? device.departmentName ?? null;

  let opened: Omit<OpenSessionResult, 'policy'> | null = null;
  for (let attempt = 1; opened === null; attempt += 1) {
    const outcome = await firestore.runTransaction(async (transaction: Transaction): Promise<{
      result?: Omit<OpenSessionResult, 'policy'>;
      close?: { id: string; session: SessionData }[];
    }> => {
      const open = await transaction.get(
        sessions.where('userId', '==', user.userId).where('status', '==', 'OPEN').limit(20),
      );
      const here = open.docs.find((doc) => {
        const data = doc.data();
        return shouldResumeSession(
          {
            status: String(data.status),
            loginAt: String(data.loginAt),
            workDate: String(data.workDate),
            deviceId: String(data.deviceId),
            userId: String(data.userId),
          },
          { workDate, deviceId: device.id, userId: user.userId },
        ) && !data.signedOutAt;
      });
      const elsewhere = open.docs.filter((doc) => doc !== here);
      if (elsewhere.length && attempt < OPEN_ATTEMPTS) {
        return { close: elsewhere.map((doc) => ({ id: doc.id, session: doc.data() })) };
      }

      if (here) {
        const data = here.data();
        transaction.update(here.ref, {
          lastHeartbeatAt: nowIso,
          agentVersion: options.agentVersion,
          ipAddress: options.ipAddress,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {
          result: {
            sessionId: here.id,
            loginAt: String(data.loginAt),
            resumed: true,
            lateLogin: data.lateLogin === true,
            lateByMinutes: Number(data.lateByMinutes || 0),
          },
        };
      }

      const dayRef = dailyRefOf(firestore, user.userId, workDate);
      const day = (await transaction.get(dayRef)).data() ?? {};
      const late = latenessOfSignIn(day, now, policy);
      const ref = sessions.doc();
      transaction.set(ref, {
        ...newSessionFields({
          userId: user.userId,
          userName: user.name,
          userEmail: user.email,
          employeeId: user.employeeId,
          employeeNo: user.employeeNo,
          departmentId,
          departmentName,
          deviceId: device.id,
          deviceName: device.deviceName,
          deviceDepartmentId: device.departmentId ?? null,
          agentVersion: options.agentVersion,
          ipAddress: options.ipAddress,
          offlineLogin: options.offlineLogin,
        }),
        workDate,
        loginAt: nowIso,
        lastHeartbeatAt: nowIso,
        ...late,
      });
      transaction.set(
        dayRef,
        openedDay(day, {
          userId: user.userId,
          userName: user.name,
          employeeId: user.employeeId,
          departmentId,
          departmentName,
          workDate,
          loginAt: nowIso,
          deviceId: device.id,
          late,
        }),
        { merge: true },
      );
      return { result: { sessionId: ref.id, loginAt: nowIso, resumed: false, ...late } };
    });

    if (outcome.result) {
      opened = outcome.result;
      break;
    }
    for (const { id, session } of outcome.close ?? []) {
      const { settings } = await sessionPolicy(firestore, session);
      const quiet = endOfQuietSession(session, { settings, now });
      await closeSessionDocument(firestore, id, {
        // A PC that died at one o'clock was not in use until this sign-in at five.
        ...(quiet ?? { endedAt: nowIso, estimated: false }),
        endReason: 'SESSION_SUPERSEDED',
        supersededAt: nowIso,
      });
      // The PC knows only the session it signed in to, and no later day may carry that one on.
      if (session.continuesSessionId) {
        await sessionRefOf(firestore, String(session.continuesSessionId))
          .update({ supersededAt: nowIso, updatedAt: FieldValue.serverTimestamp() })
          .catch(() => {});
      }
    }
  }

  await touchDeviceOnLogin(firestore, device.id, user, nowIso, options.ipAddress, options.agentVersion);
  return { ...opened, policy };
}

/** Everything a new session starts with, whoever opens it. */
function newSessionFields(owner: {
  userId: string;
  userName: string;
  userEmail: string | null;
  employeeId: string | null;
  employeeNo: string | null;
  departmentId: string | null;
  departmentName: string | null;
  deviceId: string;
  deviceName: string;
  deviceDepartmentId: string | null;
  agentVersion: string | null;
  ipAddress: string | null;
  offlineLogin: boolean;
}): Record<string, unknown> {
  return {
    ...owner,
    logoutAt: null,
    lastActivityAt: null,
    status: 'OPEN',
    endReason: null,
    logoutEstimated: false,
    presence: 'ACTIVE' as PresenceState,
    currentProcessName: null,
    currentApplicationName: null,
    totalSeconds: 0,
    activeSeconds: 0,
    idleSeconds: 0,
    extendedIdleSeconds: 0,
    lockedSeconds: 0,
    offlineSeconds: 0,
    lastActiveAt: null,
    tail: emptyTail(),
    idleRun: null,
    supersededAt: null,
    continuesSessionId: null,
    signedOutAt: null,
    signedOutReason: null,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: owner.userId,
    createdByName: owner.userName,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

/**
 * Late is a property of the day's *first* sign-in, on the session as much as on the day.
 *
 * Judged against the day already on record: coming back from lunch, or moving to another PC at two,
 * is not arriving late, and the live board reads this straight off the session.
 */
function latenessOfSignIn(
  day: DocumentData,
  loginAt: Date,
  policy: ResolvedAgentPolicy,
): { lateLogin: boolean; lateByMinutes: number } {
  if (typeof day.firstLoginAt === 'string' && day.firstLoginAt <= loginAt.toISOString()) {
    return { lateLogin: false, lateByMinutes: 0 };
  }
  return evaluateLateLogin(loginAt, {
    workdayStart: policy.settings.workdayStart,
    lateLoginGraceMinutes: policy.settings.lateLoginGraceMinutes,
  });
}

/**
 * The day's record after a sign-in, never overwriting a first login that is already earlier.
 *
 * `firstLoginAt` is the field this function exists to protect. A merge write would happily replace
 * 09:02 with 14:30 when somebody signs in again after lunch, and the attendance report would show
 * the whole company arriving in the afternoon. So it is read and compared rather than merged.
 */
function openedDay(
  day: DocumentData,
  input: {
    userId: string;
    userName: string;
    employeeId: string | null;
    departmentId: string | null;
    departmentName: string | null;
    workDate: string;
    loginAt: string;
    deviceId: string;
    late: { lateLogin: boolean; lateByMinutes: number };
  },
): Record<string, unknown> {
  const recorded = typeof day.firstLoginAt === 'string' ? day.firstLoginAt : null;
  const first = recorded === null || input.loginAt < recorded;
  const deviceIds = new Set<string>(Array.isArray(day.deviceIds) ? day.deviceIds : []);
  deviceIds.add(input.deviceId);
  return {
    userId: input.userId,
    userName: input.userName,
    employeeId: input.employeeId,
    departmentId: input.departmentId,
    departmentName: input.departmentName,
    workDate: input.workDate,
    firstLoginAt: first ? input.loginAt : recorded,
    lastLogoutAt: typeof day.lastLogoutAt === 'string' ? day.lastLogoutAt : null,
    deviceIds: [...deviceIds],
    sessionCount: Number(day.sessionCount || 0) + 1,
    sessionSeconds: FieldValue.increment(0),
    lateLogin: first ? input.late.lateLogin : Boolean(day.lateLogin),
    lateByMinutes: first ? input.late.lateByMinutes : Number(day.lateByMinutes || 0),
    hasUncleanSession: Boolean(day.hasUncleanSession),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Record the login on the device, and retire the directives it has satisfied.
 *
 * ── Why a login clears `forceSignOutAt` and `forceReauthAt` ────────────────────────────────────
 *
 * Both flags mean "do this to the session running now". A successful login proves that session is
 * over and a new one has begun by the very means the instruction was demanding — so the
 * instruction is spent, and leaving it on the document makes it fire against every session that
 * follows.
 *
 * That is not theoretical. A force sign-out raised on one PC at 13:07 ended every subsequent
 * login on it within about 250 milliseconds for two days. The agent is supposed to remember which
 * directives it has obeyed, but that memory is per-process and was additionally being cleared on
 * each login, so every new session treated a two-day-old instruction as fresh. From the desk it
 * looked like signing in worked and then the tray said nobody was signed in.
 *
 * The agent has been fixed to ignore any directive raised before its session started. This is the
 * other half, and it is the half that matters for a fleet: it cures machines still running the
 * older build, without waiting for every one of them to be updated.
 *
 * Only flags raised *before* this login are cleared. An administrator who clicks "sign out" while
 * somebody is signing in is still obeyed.
 */
async function touchDeviceOnLogin(
  firestore: Firestore,
  deviceId: string,
  user: AgentUserIdentity,
  nowIso: string,
  ipAddress: string | null,
  agentVersion: string | null,
): Promise<void> {
  const reference = firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(deviceId);

  const satisfied: Record<string, null> = {};
  try {
    const snapshot = await reference.get();
    for (const field of ['forceSignOutAt', 'forceReauthAt'] as const) {
      const raisedAt = snapshot.get(field);
      if (typeof raisedAt === 'string' && raisedAt && raisedAt < nowIso) satisfied[field] = null;
    }
  } catch {
    // A read failure here must not cost the login. The agent-side guard still holds.
  }

  await reference
    .update({
      lastLoginAt: nowIso,
      lastSeenUserId: user.userId,
      lastSeenUserName: user.name,
      ipAddress,
      ...satisfied,
      ...(agentVersion ? { agentVersion } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    })
    .catch(() => {});
}

/** After midnight, how long a session left open is given to turn out to be somebody working late. */
const MIDNIGHT_GRACE_MS = 30 * 60_000;

/**
 * Close every session whose agent stopped reporting (§28, §54), or whose day is over.
 *
 * Run from the cron route. Deliberately conservative: ten missed heartbeats, so a site's
 * fifteen-minute internet outage does not end everybody's attendance for the day and leave them
 * with two sessions when it comes back. The interval is the one this session's own PC runs on —
 * against the company's 90 seconds, a site set to fifteen minutes was reaped while it was working.
 */
export async function reapAbandonedSessions(options: { now?: Date; limit?: number } = {}): Promise<number> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();

  const snapshot = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.sessions)
    .where('status', '==', 'OPEN')
    .limit(options.limit ?? 500)
    .get();

  let closed = 0;
  for (const doc of snapshot.docs) {
    const session = doc.data();
    const { settings } = await sessionPolicy(firestore, session);
    const quiet = endOfQuietSession(session, { settings, now });
    if (!quiet) continue;
    const { aliveAtMidnight, ...end } = quiet;
    if (aliveAtMidnight && now.getTime() - endOfWorkDate(String(session.workDate)).getTime() < MIDNIGHT_GRACE_MS) continue;
    if (await closeSessionDocument(firestore, doc.id, end)) closed += 1;
  }
  return closed;
}

/**
 * End a session at the agent's word (§28's orderly close).
 *
 * The device answers for its own sessions and no others, and its clock is not trusted with the
 * result: the end is held between the sign-in and now, or a PC set to 2030 would sign its owner out
 * four years late. Past midnight the sign-out belongs to the day the agent has carried on into.
 */
export async function endSession(options: {
  sessionId: string;
  deviceId: string;
  endReason: SessionEndReason;
  endedAt: unknown;
  now?: Date;
}): Promise<{ endedAt: string }> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const ref = sessionRefOf(firestore, options.sessionId);
  const session = (await ref.get()).data();
  if (!session) return { endedAt: now.toISOString() };
  if (session.deviceId !== options.deviceId) {
    throw new AgentRequestError('That work session belongs to another computer.', 403);
  }

  const loginAt = new Date(String(session.loginAt));
  const said = parseInstant(options.endedAt) ?? now;
  const ended = new Date(Math.max(loginAt.getTime(), Math.min(said.getTime(), now.getTime())));
  const endedAt = ended.toISOString();
  const signedOut = { at: endedAt, reason: options.endReason };
  const end: SessionEnd = { endReason: options.endReason, endedAt, estimated: false, signedOut };

  const later = ended > endOfWorkDate(String(session.workDate));
  if (!later && session.status !== 'OPEN') await reviveSession(firestore, ref, now);

  // On the session the agent knows, first: whatever is still in its queue is held to this instant,
  // even if the last upload failed and today has no session yet. Signed out on a later day than it
  // signed in, that session itself ended when somebody was last at it.
  const { settings } = later ? await sessionPolicy(firestore, session) : { settings: null };
  const closed = await closeSessionDocument(
    firestore,
    options.sessionId,
    settings ? { ...endOfDayLeftOn(session, settings), signedOut } : end,
  );
  if (!closed && !session.supersededAt && !session.signedOutAt) {
    await ref.update({ signedOutAt: endedAt, signedOutReason: options.endReason, updatedAt: FieldValue.serverTimestamp() });
  }
  if (later) {
    const today = continuationId(options.sessionId, workDateOf(ended));
    await reviveSession(firestore, sessionRefOf(firestore, today), now);
    await closeSessionDocument(firestore, today, end);
  }
  return { endedAt };
}

/* ------------------------------------------------------------------------------------------------
 * Activity ingest (§31, §32)
 * ---------------------------------------------------------------------------------------------- */

/** Hard cap on one batch. Beyond this the agent should send two. */
export const MAX_SPANS_PER_BATCH = 500;

/** Worked right up to midnight, give or take a tea break: the day ended, the person did not leave. */
const WORKED_THROUGH_MS = 30 * 60_000;

/**
 * Fold a batch of foreground spans into the session, the per-application totals and the day.
 *
 * The order matters and is not arbitrary:
 *
 *   1. Normalise and clamp against the session, so nothing outside it is counted.
 *   2. Resolve overlaps, so no second of wall clock is counted twice.
 *   3. Give each span to the day it happened on.
 *   4. In one transaction a day: read which span ids already exist, drop those — this is what makes
 *      a retry safe — and write the spans, the per-application totals and the counters.
 *
 * Step 4 is the whole reason this is not a fire-and-forget write. See the module header. It is a
 * transaction because an agent signing out sends its last spans twice at once — the upload it was
 * in the middle of, and the sign-out — and each used to find the other's spans missing.
 *
 * ── Whose spans these are ──────────────────────────────────────────────────────────────────────
 *
 * The session's, which is not always the person whose token came with them. On a shared PC what one
 * person's session could not upload goes up under the next person's sign-in; refusing it told the
 * agent to delete it. The device has proved who it is and the session is its own, so the spans are
 * filed under the session's owner and judged by the owner's policy.
 */
export async function ingestActivityBatch(options: {
  sessionId: string;
  device: Pick<WindowsDevice, 'id' | 'departmentId'>;
  /** Whoever is signed in on the PC now. */
  userId: string;
  rawSpans: unknown;
  now?: Date;
}): Promise<ActivityBatchResult> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();

  const ref = sessionRefOf(firestore, options.sessionId);
  const session = (await ref.get()).data();
  if (!session) throw new AgentRequestError('That work session no longer exists.', 404);
  if (session.deviceId !== options.device.id) {
    throw new AgentRequestError('That work session belongs to another computer.', 403);
  }

  const result: ActivityBatchResult = {
    accepted: 0,
    rejected: [],
    duplicates: [],
    sessionTotals: totalsOf(session),
  };
  const rawList = Array.isArray(options.rawSpans) ? options.rawSpans.slice(0, MAX_SPANS_PER_BATCH) : [];
  if (!rawList.length) return result;

  const policy = await resolveEffectivePolicy({
    userId: String(session.userId),
    deviceId: options.device.id,
    departmentIds: [...new Set([session.departmentId, options.device.departmentId])].filter(
      (value): value is string => typeof value === 'string' && value !== '',
    ),
  });
  const observedEnd =
    session.status !== 'OPEN' && session.logoutEstimated !== true && session.endReason !== 'DAY_ENDED'
      ? parseInstant(session.logoutAt)
      : null;

  const { spans: normalized, rejected } = normalizeSpans(rawList as never, {
    sessionStart: new Date(String(session.loginAt)),
    sessionEnd: earliest(now, observedEnd, parseInstant(session.supersededAt), parseInstant(session.signedOutAt)),
    now,
    allowWindowTitles: policy.settings.windowTitleTrackingEnabled,
    allowBrowserDomains: policy.settings.browserDomainTrackingEnabled,
    allowDocumentNames: policy.settings.documentNameTrackingEnabled,
  });
  result.rejected.push(...rejected);

  const catalog = await loadAppCatalog();
  const days = [...splitSpansByWorkDate(resolveSpanOverlaps(normalized))].sort(([left], [right]) => left.localeCompare(right));
  for (const [workDate, spans] of days) {
    const day = await ingestDay({
      firestore,
      sessionId: workDate === session.workDate ? options.sessionId : continuationId(options.sessionId, workDate),
      agentSessionId: options.sessionId,
      deviceDepartmentId: options.device.departmentId ?? null,
      workDate,
      spans,
      policy,
      catalog,
      ownerIsHere: options.userId === session.userId,
      now,
    });
    result.accepted += day.accepted;
    result.rejected.push(...day.rejected);
    result.duplicates.push(...day.duplicates);
    if (day.sessionTotals) result.sessionTotals = day.sessionTotals;
  }
  return result;
}

const totalsOf = (session: SessionData): ActivityBatchResult['sessionTotals'] => ({
  totalSeconds: Number(session.totalSeconds || 0),
  activeSeconds: Number(session.activeSeconds || 0),
  idleSeconds: Number(session.idleSeconds || 0),
  extendedIdleSeconds: Number(session.extendedIdleSeconds || 0),
  lockedSeconds: Number(session.lockedSeconds || 0),
});

const refusalsFor = (spans: readonly NormalizedSpan[], reason: string): { spanId: string; reason: string }[] =>
  spans.map(({ spanId }) => ({ spanId, reason }));

/** One day's spans into the session that holds them, opening the next day's session if need be. */
async function ingestDay(options: {
  firestore: Firestore;
  sessionId: string;
  /** The id the agent knows, which on a later day than the sign-in is not the session's own. */
  agentSessionId: string;
  deviceDepartmentId: string | null;
  workDate: string;
  spans: NormalizedSpan[];
  policy: ResolvedAgentPolicy;
  catalog: Map<string, CatalogEntry>;
  ownerIsHere: boolean;
  now: Date;
}): Promise<{
  accepted: number;
  rejected: { spanId: string; reason: string }[];
  duplicates: string[];
  sessionTotals: ActivityBatchResult['sessionTotals'] | null;
}> {
  const { firestore, workDate, policy, catalog, now } = options;
  const nowIso = now.toISOString();
  const ref = sessionRefOf(firestore, options.sessionId);
  const thresholds = thresholdsOf(policy);
  const categoryOf = (processKey: string): AppCategory =>
    catalog.get(processKey)?.category ?? defaultCategoryFor(processKey);
  const displayNameOf = (processKey: string, reported: string | null): string =>
    resolveApplicationName(processKey, reported, catalog.get(processKey)?.displayName);

  const outcome = await firestore.runTransaction(async (transaction: Transaction) => {
    /* ── Reads ── */
    const stored = (await transaction.get(ref)).data();
    let spans = options.spans;
    let session: SessionData;
    let opened: { day: DocumentData; late: { lateLogin: boolean; lateByMinutes: number }; wronglyLate: DocumentReference[] } | null = null;
    let previous: { ref: DocumentReference; session: SessionData; day: DocumentData } | null = null;
    const rejected: { spanId: string; reason: string }[] = [];

    if (stored) {
      session = stored;
    } else {
      // Nobody signed in today: the PC was left on. Only somebody at the keyboard starts a day —
      // a locked screen reporting through the night is not a person arriving at midnight.
      const fromRef = sessionRefOf(firestore, options.agentSessionId);
      const from = (await transaction.get(fromRef)).data();
      const settled = (reason: string) => ({
        accepted: 0, rejected: refusalsFor(spans, reason), duplicates: [], sessionTotals: null, reopened: null, carriedOn: null,
      });
      if (!spans.some(isAttendedSpan)) return settled('Nobody was at the computer after midnight.');

      // Signed out of, or replaced: nothing is carried on past that. Before it, work may be waiting
      // in the queue of a PC whose last upload failed, and that is kept.
      const signedOutAt = parseInstant(from?.signedOutAt);
      const endedAt = from ? earliest(now, parseInstant(from.supersededAt), signedOutAt) : now;
      const over = !from || (from.status !== 'OPEN' && from.logoutEstimated !== true && from.endReason !== 'DAY_ENDED' && !signedOutAt);

      // The person's other sign-ins that day. Two equality filters, so no index of its own.
      const base = options.agentSessionId.split(CONTINUATION_MARK)[0];
      const others = over ? [] : (await transaction.get(
        firestore
          .collection(WINDOWS_AGENT_COLLECTIONS.sessions)
          .where('userId', '==', String(from.userId))
          .where('workDate', '==', workDate),
      )).docs.filter((doc) => doc.id.split(CONTINUATION_MARK)[0] !== base).map((doc) => ({ ref: doc.ref, data: doc.data() }));
      const coveredBy = (instant: string) => others.find(({ data }) =>
        String(data.loginAt) <= instant && (data.status === 'OPEN' || String(data.logoutAt ?? '') > instant));

      const first = spans.findIndex((span) => isAttendedSpan(span) && span.startedAt < endedAt && !coveredBy(span.startedAt.toISOString()));
      if (over || first < 0) {
        const cover = over ? null : spans.filter(isAttendedSpan).map((span) => coveredBy(span.startedAt.toISOString())).find(Boolean);
        if (cover && from && !from.supersededAt) {
          // One person, one day, counted once: they are signed in somewhere else. This sign-in ended
          // when that one began, and the next beat says so to the PC.
          const supersededAt = String(cover.data.loginAt);
          if (from.status === 'OPEN') {
            const fromDay = (await transaction.get(dailyRefOf(firestore, String(from.userId), String(from.workDate)))).data() ?? {};
            writeClosing(transaction, firestore, { ref: fromRef, session: from, day: fromDay }, { ...endOfDayLeftOn(from, policy.settings), supersededAt });
          } else {
            transaction.update(fromRef, { supersededAt, updatedAt: FieldValue.serverTimestamp() });
          }
        }
        return settled('The person was signed in on another computer, or had signed out.');
      }
      rejected.push(...refusalsFor(spans.slice(0, first), 'Nobody was at the computer after midnight.'));
      spans = spans.slice(first);
      const loginAt = spans[0].startedAt;
      const loginIso = loginAt.toISOString();
      const nextLoginAt = others.map(({ data }) => String(data.loginAt)).filter((value) => value > loginIso).sort()[0] ?? null;

      // Already over when it is written down, if this is what a queue held back: signed out of, or
      // followed by a sign-in elsewhere. Otherwise the person is there now.
      const signedOutFirst = signedOutAt !== null && (nextLoginAt === null || from.signedOutAt <= nextLoginAt);
      const ending = signedOutFirst && signedOutAt
        ? { status: 'CLOSED', endReason: from.signedOutReason ?? 'USER_SIGNOUT', logoutAt: signedOutAt.toISOString(), logoutEstimated: false, signedOutAt: from.signedOutAt, presence: 'OFFLINE' }
        : nextLoginAt
          ? { status: 'UNCLEAN_END', endReason: 'SESSION_SUPERSEDED', logoutAt: loginIso, logoutEstimated: true, supersededAt: nextLoginAt, presence: 'OFFLINE' }
          : {};

      const day = (await transaction.get(dailyRefOf(firestore, String(from.userId), workDate))).data() ?? {};
      const late = latenessOfSignIn(day, loginAt, policy);
      const arrivedFirst = typeof day.firstLoginAt !== 'string' || loginIso < day.firstLoginAt;
      opened = {
        day,
        late,
        // Marked late when they looked like the day's first sign-in. They were not.
        wronglyLate: arrivedFirst ? others.filter(({ data }) => data.lateLogin === true).map(({ ref: other }) => other) : [],
      };
      session = {
        ...newSessionFields({
          userId: String(from.userId),
          userName: String(from.userName),
          userEmail: from.userEmail ?? null,
          employeeId: from.employeeId ?? null,
          employeeNo: from.employeeNo ?? null,
          departmentId: from.departmentId ?? null,
          departmentName: from.departmentName ?? null,
          deviceId: String(from.deviceId),
          deviceName: String(from.deviceName),
          deviceDepartmentId: options.deviceDepartmentId,
          agentVersion: from.agentVersion ?? null,
          ipAddress: from.ipAddress ?? null,
          offlineLogin: from.offlineLogin === true,
        }),
        workDate,
        loginAt: loginIso,
        ...late,
        ...ending,
        continuesSessionId: options.agentSessionId,
      };

      // The day before ends here if nothing has ended it yet.
      const dayBefore = new Date(Date.parse(`${workDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      const previousRef = from.workDate === dayBefore
        ? sessionRefOf(firestore, options.agentSessionId)
        : sessionRefOf(firestore, continuationId(options.agentSessionId, dayBefore));
      const before = from.workDate === dayBefore ? from : (await transaction.get(previousRef)).data();
      if (before?.status === 'OPEN') {
        const beforeDay = await transaction.get(dailyRefOf(firestore, String(before.userId), String(before.workDate)));
        previous = { ref: previousRef, session: before, day: beforeDay.data() ?? {} };
      }
    }

    const guessedEnd = session.status !== 'OPEN' && session.logoutEstimated === true;
    const siblings = guessedEnd && !session.supersededAt
      ? await laterSessionsOfDay(transaction, firestore, ref.id, session)
      : null;
    // The PC reporting is the evidence that it had not stopped — but only for the session it is in
    // now. One uploading what an earlier session left behind says nothing about today.
    const reopening = Boolean(
      siblings && !siblings.nextLoginAt && options.ownerIsHere && session.workDate === workDateOf(now),
    );

    const loginAt = new Date(String(session.loginAt));
    let limit = creditLimit(session, now, siblings?.nextLoginAt ?? null);
    const inside = clampSpans(spans, loginAt, limit);
    rejected.push(...refusalsFor(inside.dropped, 'Span falls outside the session window.'));

    const events = firestore.collection(WINDOWS_AGENT_COLLECTIONS.activityEvents);
    const eventRef = (span: NormalizedSpan) => events.doc(`${options.sessionId}__${span.spanId}`);
    const existing = inside.kept.length && stored ? await transaction.getAll(...inside.kept.map(eventRef)) : [];
    const already = new Set(existing.filter((doc) => doc.exists).map((doc) => doc.id));
    const duplicates = inside.kept.filter((span) => already.has(eventRef(span).id)).map((span) => span.spanId);
    let fresh = inside.kept.filter((span) => !already.has(eventRef(span).id));

    if (guessedEnd && !reopening) {
      // An end that was guessed moves to the last thing somebody did after it, and no further.
      const seen = fresh.filter(isAttendedSpan).map((span) => span.endedAt);
      const guessed = parseInstant(session.logoutAt) ?? loginAt;
      limit = new Date(Math.max(guessed.getTime(), ...seen.map((value) => value.getTime())));
      const upTo = clampSpans(fresh, loginAt, limit);
      rejected.push(...refusalsFor(upTo.dropped, 'Nobody was at the computer after the session ended.'));
      fresh = upTo.kept;
    }
    if (!fresh.length) {
      return { accepted: 0, rejected, duplicates, sessionTotals: totalsOf(session), reopened: null, carriedOn: null };
    }
    const dayRef = dailyRefOf(firestore, String(session.userId), workDate);
    const quietDay = opened ? opened.day : guessedEnd ? (await transaction.get(dayRef)).data() ?? {} : null;

    /* ── Sums ── */
    const { spans: judged, run } = withIdleRuns(fresh, session.idleRun);
    let totals = { active: 0, idle: 0, extendedIdle: 0, locked: 0, offline: 0 };
    let lastActiveAt: string | null = session.lastActiveAt ?? null;
    let tail: SessionTail | null = session.tail
      ? { ...emptyTail(), ...session.tail, applications: { ...(session.tail.applications ?? {}) } }
      : null;

    for (const span of judged) {
      const contribution = foldSpan(span, thresholds);
      totals = {
        active: totals.active + contribution.activeSeconds,
        idle: totals.idle + contribution.idleSeconds,
        extendedIdle: totals.extendedIdle + contribution.extendedIdleSeconds,
        locked: totals.locked + contribution.lockedSeconds,
        offline: totals.offline + contribution.offlineSeconds,
      };

      const endedAt = span.endedAt.toISOString();
      if (isAttendedSpan(span)) {
        if (!lastActiveAt || endedAt > lastActiveAt) {
          lastActiveAt = endedAt;
          tail = emptyTail();
        }
      } else if (tail && (!lastActiveAt || endedAt > lastActiveAt)) {
        tail.activeSeconds += contribution.activeSeconds;
        tail.idleSeconds += contribution.idleSeconds;
        tail.extendedIdleSeconds += contribution.extendedIdleSeconds;
        tail.lockedSeconds += contribution.lockedSeconds;
        tail.offlineSeconds += contribution.offlineSeconds;
        if (span.processKey && span.eventType === 'APP_ACTIVE') {
          tail.applications[span.processKey] = (tail.applications[span.processKey] ?? 0) + contribution.idleSeconds + contribution.extendedIdleSeconds;
        }
      }
    }

    /* ── Writes ── */
    for (const span of judged) {
      const contribution = foldSpan(span, thresholds);
      transaction.set(eventRef(span), {
        userId: session.userId,
        deviceId: session.deviceId,
        sessionId: options.sessionId,
        workDate,
        eventType: span.eventType,
        processName: span.processKey || null,
        applicationName: span.processKey ? displayNameOf(span.processKey, span.reportedApplicationName) : null,
        category: span.processKey ? categoryOf(span.processKey) : 'SYSTEM',
        startedAt: span.startedAt.toISOString(),
        endedAt: span.endedAt.toISOString(),
        durationSeconds: span.durationSeconds,
        idleSeconds: span.idleSeconds,
        activeSeconds: contribution.activeSeconds,
        classification: dominantClassification(span, thresholds),
        windowTitle: span.windowTitle,
        browserDomain: span.browserDomain,
        documentName: span.documentName,
        recordedOffline: span.recordedOffline,
        ingestedAt: nowIso,
      });
    }

    const usageCollection = firestore.collection(WINDOWS_AGENT_COLLECTIONS.applicationUsage);
    const applicationSummary: Record<string, unknown> = {};
    const categorySeconds: Partial<Record<AppCategory, number>> = {};
    for (const delta of buildApplicationUsageDeltas(judged, thresholds, categoryOf, displayNameOf)) {
      transaction.set(
        usageCollection.doc(windowsAgentIds.applicationUsage(options.sessionId, delta.processKey)),
        {
          userId: session.userId,
          deviceId: session.deviceId,
          sessionId: options.sessionId,
          workDate,
          processKey: delta.processKey,
          processName: delta.processName,
          applicationName: delta.applicationName,
          category: delta.category,
          totalSeconds: FieldValue.increment(delta.totalSeconds),
          activeSeconds: FieldValue.increment(delta.activeSeconds),
          idleSeconds: FieldValue.increment(delta.idleSeconds),
          focusCount: FieldValue.increment(delta.focusCount),
          firstSeenAt: delta.firstSeenAt,
          lastSeenAt: delta.lastSeenAt,
        },
        { merge: true },
      );
      applicationSummary[delta.processKey] = FieldValue.increment(delta.totalSeconds);
      // Summed first: two applications in one category are one field, and one increment of it.
      categorySeconds[delta.category] = (categorySeconds[delta.category] ?? 0) + delta.activeSeconds;

      // An application nobody has classified becomes a row on the settings screen rather than a
      // silent `UNCLASSIFIED` in the report (§22).
      if (!catalog.has(delta.processKey)) {
        transaction.set(
          firestore.collection(WINDOWS_AGENT_COLLECTIONS.appCatalog).doc(delta.processKey),
          {
            processName: delta.processKey,
            displayName: delta.applicationName,
            category: delta.category,
            isBuiltIn: Boolean(DEFAULT_APP_CATALOG[delta.processKey]),
            autoDiscovered: true,
            firstSeenAt: delta.firstSeenAt,
            lastSeenAt: delta.lastSeenAt,
            createdAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    }

    /**
     * Wall clock, not the sum of the spans: the gaps between spans are still part of the session.
     *
     * It moves on every batch, not only at the end, or every report would read zero logged-in time
     * for anybody still at their desk. The day moves by the same difference, so what a later batch
     * or the sign-out adds is only what is left.
     */
    const creditedSeconds = Number(session.totalSeconds || 0);
    const stands = session.status === 'OPEN' || guessedEnd || opened !== null;
    const buckets = {
      activeSeconds: Number(session.activeSeconds || 0) + totals.active,
      idleSeconds: Number(session.idleSeconds || 0) + totals.idle,
      extendedIdleSeconds: Number(session.extendedIdleSeconds || 0) + totals.extendedIdle,
      lockedSeconds: Number(session.lockedSeconds || 0) + totals.locked,
    };
    const totalSeconds = atLeastRecorded(
      stands ? Math.max(creditedSeconds, secondsBetween(loginAt, limit)) : creditedSeconds,
      buckets,
    );

    const last = judged[judged.length - 1];
    const lastEndedAt = last.endedAt.toISOString();
    const isLatest = !session.lastActivityAt || lastEndedAt >= session.lastActivityAt;
    const limitIso = limit.toISOString();
    const sessionWrite: Record<string, unknown> = {
      ...buckets,
      offlineSeconds: Number(session.offlineSeconds || 0) + totals.offline,
      totalSeconds,
      // When this PC was last heard from in it, which for a queue sent late is not now.
      ...(opened ? { lastHeartbeatAt: lastEndedAt } : {}),
      lastActiveAt,
      tail,
      ...(isLatest
        ? {
            lastActivityAt: lastEndedAt,
            idleRun: run,
            currentProcessName: last.processKey || null,
            currentApplicationName: last.processKey ? displayNameOf(last.processKey, last.reportedApplicationName) : null,
          }
        : {}),
      ...(reopening ? REOPENED : guessedEnd ? { logoutAt: limitIso } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (opened) transaction.set(ref, { ...session, ...sessionWrite });
    else transaction.update(ref, sessionWrite);
    for (const other of opened?.wronglyLate ?? []) transaction.update(other, { lateLogin: false, lateByMinutes: 0 });

    const categorySummary = Object.fromEntries(
      Object.entries(categorySeconds).map(([category, seconds]) => [category, FieldValue.increment(seconds ?? 0)]),
    );
    transaction.set(
      dayRef,
      {
        ...(opened
          ? openedDay(opened.day, {
              userId: String(session.userId),
              userName: String(session.userName),
              employeeId: session.employeeId ?? null,
              departmentId: session.departmentId ?? null,
              departmentName: session.departmentName ?? null,
              workDate,
              loginAt: String(session.loginAt),
              deviceId: String(session.deviceId),
              late: opened.late,
            })
          : {}),
        ...(reopening && siblings ? dayWithout(siblings.others) : {}),
        ...((guessedEnd || (opened && session.status !== 'OPEN')) && !reopening && quietDay
          ? {
              lastLogoutAt: quietDay.lastLogoutAt && quietDay.lastLogoutAt > limitIso ? quietDay.lastLogoutAt : limitIso,
              hasUncleanSession: Boolean(quietDay.hasUncleanSession) || guessedEnd,
            }
          : {}),
        userId: session.userId,
        workDate,
        sessionSeconds: FieldValue.increment(totalSeconds - creditedSeconds),
        activeSeconds: FieldValue.increment(totals.active),
        idleSeconds: FieldValue.increment(totals.idle),
        extendedIdleSeconds: FieldValue.increment(totals.extendedIdle),
        lockedSeconds: FieldValue.increment(totals.locked),
        offlineSeconds: FieldValue.increment(totals.offline),
        // Left out when there is nothing to add. An empty map in a merge is not "no change": it
        // replaces the whole map, and a batch of nothing but a locked screen over lunch emptied the
        // person's application totals for the day.
        ...(Object.keys(applicationSummary).length ? { applicationSummary } : {}),
        ...(Object.keys(categorySummary).length ? { categorySummary } : {}),
        updatedAt: nowIso,
      },
      { merge: true },
    );

    if (previous) {
      const midnight = endOfWorkDate(String(previous.session.workDate));
      const active = parseInstant(previous.session.lastActiveAt);
      const workedThrough =
        active !== null &&
        midnight.getTime() - active.getTime() <= WORKED_THROUGH_MS &&
        loginAt.getTime() - midnight.getTime() <= WORKED_THROUGH_MS;
      writeClosing(transaction, firestore, previous, workedThrough
        ? { endReason: 'DAY_ENDED', endedAt: midnight.toISOString(), estimated: false }
        : endOfDayLeftOn(previous.session, policy.settings));
    }

    return {
      accepted: judged.length,
      rejected,
      duplicates,
      sessionTotals: totalsOf({ ...session, ...sessionWrite }),
      reopened: reopening ? String(session.deviceId) : null,
      carriedOn: opened && session.status === 'OPEN' ? { deviceId: String(session.deviceId), since: String(session.loginAt) } : null,
    };
  });

  if (outcome.reopened) await clearDeviceLogout(firestore, outcome.reopened);
  if (outcome.carriedOn) {
    // Only saves the next beat a look; without it that beat finds the session and records it.
    await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.devices)
      .doc(outcome.carriedOn.deviceId)
      .update({ sessionDay: { workDate, sessionId: options.sessionId, since: outcome.carriedOn.since } })
      .catch(() => {});
  }
  return outcome;
}

/* ------------------------------------------------------------------------------------------------
 * Heartbeat (§16, §34)
 * ---------------------------------------------------------------------------------------------- */

export interface HeartbeatOutcome {
  serverTime: string;
  policy: ResolvedAgentPolicy;
  directives: AgentDirective[];
  availableVersion: { version: string; packageUrl: string; packageSha256: string } | null;
}

/** A sign-out this fresh may still have its own agent's last beat in flight behind it. */
const SIGN_OUT_NOTICE_MS = 30_000;

/**
 * Which session a beat belongs to, and whether its PC should be told that it has ended.
 *
 * Reads only where the device record says there is something to find out — it has signed out since
 * it signed in, or signed in on an earlier day. For everybody else the beat stays the one write it
 * was, and four hundred PCs a minute and a half apart do not buy a read each.
 */
async function sessionOfBeat(
  firestore: Firestore,
  device: WindowsDevice,
  sessionId: string,
  now: Date,
): Promise<{ ref: DocumentReference | null; directive: AgentDirective | null; sessionDay?: NonNullable<WindowsDevice['sessionDay']> }> {
  const ref = sessionRefOf(firestore, sessionId);
  const loginAt = parseInstant(device.lastLoginAt);
  const signedOutSince = Boolean(device.lastLogoutAt && device.lastLoginAt && device.lastLogoutAt >= device.lastLoginAt);
  const today = workDateOf(now);
  if (loginAt && !signedOutSince && workDateOf(loginAt) === today) return { ref, directive: null };

  // Signed in on an earlier day and carried on into this one: found once, and good until a session
  // on this PC ends after it began.
  const known = device.sessionDay;
  if (
    known?.workDate === today &&
    known.sessionId === continuationId(sessionId, today) &&
    !(device.lastLogoutAt && device.lastLogoutAt >= known.since)
  ) {
    return { ref: sessionRefOf(firestore, known.sessionId), directive: null };
  }

  let current = ref;
  let session = (await ref.get()).data();
  if (!session || session.deviceId !== device.id) return { ref: null, directive: null };
  if (session.workDate !== today && !session.supersededAt) {
    const continued = sessionRefOf(firestore, continuationId(sessionId, today));
    const carriedOn = (await continued.get()).data();
    if (carriedOn) {
      current = continued;
      session = carriedOn;
    } else if (!endedForGood(session) || session.endReason === 'DAY_ENDED') {
      // Its day is over and nobody has touched the PC since. Beating is not working: the session is
      // left to end when somebody was last at it, not kept alive until the morning.
      return { ref: null, directive: null };
    }
  }

  const here = {
    ref: current,
    directive: null,
    ...(current !== ref ? { sessionDay: { workDate: today, sessionId: current.id, since: String(session.loginAt) } } : {}),
  };
  if (session.status === 'OPEN') return here;
  if (!endedForGood(session)) {
    const outcome = await reviveSession(firestore, current, now);
    if (outcome.revived) return here;
    if (!outcome.session?.supersededAt) return { ref: null, directive: null };
    session = outcome.session;
  }

  // Ended elsewhere, and this PC does not know. Left alone it goes on recording into a session that
  // will not take it, so the person is asked to sign in again. Agents ignore an instruction from
  // before the sign-in they are in, which is what makes this safe to repeat.
  const endedAt = String(session.supersededAt ?? session.signedOutAt ?? session.logoutAt ?? '');
  const ended = parseInstant(endedAt);
  if (!ended || now.getTime() - ended.getTime() < SIGN_OUT_NOTICE_MS) return { ref: null, directive: null };
  return {
    ref: null,
    directive: {
      directiveId: `session-ended:${current.id}:${endedAt}`,
      kind: 'SIGN_OUT',
      issuedAt: endedAt,
      reason: session.supersededAt || session.endReason === 'SESSION_SUPERSEDED'
        ? 'You signed in on another computer, which ended this sign-in. Sign in again to carry on here.'
        : 'This sign-in has ended. Sign in again to carry on.',
    },
  };
}

/**
 * Record a beat and answer with everything the agent needs to stay correct.
 *
 * The heartbeat is the module's only server→agent channel, because office PCs sit behind NAT and
 * cannot be reached. So it carries the policy (a change takes effect within one interval, with no
 * restart), the pending directives, and the update offer. That makes the response bigger than the
 * request, which is the right way round: the request runs every 90 seconds on every PC, and the
 * response only has to be small enough not to matter.
 */
export async function recordHeartbeat(options: {
  device: WindowsDevice;
  user: AgentUserIdentity | null;
  input: AgentHeartbeatInput;
  ipAddress: string | null;
  now?: Date;
}): Promise<HeartbeatOutcome> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const sentAt = new Date(options.input.sentAt);
  const clockSkewSeconds = Number.isNaN(sentAt.getTime())
    ? 0
    : Math.round((now.getTime() - sentAt.getTime()) / 1000);

  const departmentIds = [options.user?.departmentId, options.device.departmentId].filter(
    (value): value is string => Boolean(value),
  );
  const policy = await resolveEffectivePolicy({
    userId: options.user?.userId ?? null,
    deviceId: options.device.id,
    departmentIds,
  });

  const catalog = await loadAppCatalog();
  const processKey = normalizeProcessKey(options.input.processName);
  const category = catalog.get(processKey)?.category ?? defaultCategoryFor(processKey);
  const queuedSpanCount = Math.max(0, Math.round(Number(options.input.queuedSpanCount) || 0));

  const beat = options.input.sessionId
    ? await sessionOfBeat(firestore, options.device, options.input.sessionId, now).catch((error) => {
        // Not being able to look must not cost the beat, and says nothing about the session.
        console.error('[windows-agent] Session lookup for a heartbeat failed:', error);
        return { ref: null, directive: null, sessionDay: undefined };
      })
    : { ref: null, directive: null, sessionDay: undefined };

  const writes: Promise<unknown>[] = [
    firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.heartbeats)
      .doc(windowsAgentIds.heartbeat(options.device.id))
      .set({
        deviceId: options.device.id,
        deviceName: options.device.deviceName,
        userId: options.user?.userId ?? null,
        userName: options.user?.name ?? null,
        sessionId: options.input.sessionId,
        receivedAt: nowIso,
        sentAt: options.input.sentAt,
        clockSkewSeconds,
        presence: options.input.presence,
        processName: processKey || null,
        applicationName: processKey
          ? resolveApplicationName(processKey, options.input.applicationName, catalog.get(processKey)?.displayName)
          : null,
        category,
        agentVersion: options.input.agentVersion,
        queuedSpanCount,
        ipAddress: options.ipAddress,
      }),
    firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.devices)
      .doc(options.device.id)
      .update({
        lastHeartbeatAt: nowIso,
        agentVersion: options.input.agentVersion,
        ipAddress: options.ipAddress,
        // The device register is where a backlog or a wrong clock has to show, and the heartbeat
        // itself is readable only with the Live Users permission.
        queuedSpanCount,
        clockSkewSeconds,
        ...(beat.sessionDay ? { sessionDay: beat.sessionDay } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }),
  ];

  if (beat.ref) {
    writes.push(
      beat.ref
        .update({
          lastHeartbeatAt: nowIso,
          // The policy the reaper judges this session by follows a computer that changes department.
          deviceDepartmentId: options.device.departmentId ?? null,
          presence: options.input.presence,
          currentProcessName: processKey || null,
          currentApplicationName: processKey
            ? resolveApplicationName(processKey, options.input.applicationName, catalog.get(processKey)?.displayName)
            : null,
          updatedAt: FieldValue.serverTimestamp(),
        })
        .catch(() => {}),
    );
  }

  await Promise.all(writes);

  return {
    serverTime: nowIso,
    policy,
    directives: [...buildDirectives(options.device), ...(beat.directive ? [beat.directive] : [])],
    availableVersion: policy.settings.autoUpdateEnabled
      ? await findAvailableVersion(options.device)
      : null,
  };
}

/**
 * Turn the administrator's flags on the device document into agent instructions.
 *
 * The directive id is derived from the instant the flag was raised, so an agent that has already
 * obeyed can recognise the same instruction and ignore it — otherwise a "sign out" flag that is
 * never cleared would sign the user out on every heartbeat, for ever.
 */
function buildDirectives(device: WindowsDevice): AgentDirective[] {
  const directives: AgentDirective[] = [];
  if (device.forceSignOutAt) {
    directives.push({
      directiveId: `signout:${device.forceSignOutAt}`,
      kind: 'SIGN_OUT',
      issuedAt: device.forceSignOutAt,
      reason: device.statusReason ?? null,
    });
  }
  if (device.forceReauthAt) {
    directives.push({
      directiveId: `reauth:${device.forceReauthAt}`,
      kind: 'FORCE_REAUTH',
      issuedAt: device.forceReauthAt,
      reason: device.statusReason ?? null,
    });
  }
  return directives;
}

/* ------------------------------------------------------------------------------------------------
 * Device security (LocalSystem service, independent of employee sessions)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Store the posture observed by the SYSTEM service and return the server-owned baseline.
 *
 * A device never decides that a maintenance exception is valid. It reports facts, then receives
 * the current grant over the same authenticated channel as every other agent call. Expiry is
 * checked on both sides: the server stops returning the grant, while the service also re-locks on
 * its locally cached expiry if this request cannot be made.
 */
export async function recordDeviceSecurityPosture(options: {
  device: WindowsDevice;
  posture: unknown;
  ipAddress: string | null;
  now?: Date;
}): Promise<DeviceSecuritySyncResult> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const grant = options.device.maintenanceAccess ?? null;
  const activeGrant = activeMaintenanceAccess(grant, now);
  const policy = resolveDeviceSecurityPolicy(options.device.securityPolicy);
  const posture = sanitizeSecurityPosture(options.posture, now, {
    allowTaskManagerUnlocked: activeGrant?.allowTaskManager === true,
    policy,
  });
  const previous = options.device.securityPosture ?? null;

  const update: Record<string, unknown> = {
    securityPosture: posture,
    lastSecurityCheckAt: nowIso,
    ipAddress: options.ipAddress,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const expired = grant?.status === 'ACTIVE' && !activeGrant;
  if (expired) {
    update.maintenanceAccess = {
      ...grant,
      status: 'EXPIRED',
    };
  }

  await firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(options.device.id).update(update);

  const audits: Promise<void>[] = [];
  if (policy.tamperMonitoringEnabled && postureChanged(previous, posture)) {
    if (!posture.compliant) {
      audits.push(writeAudit({
        action: 'DEVICE_SECURITY_TAMPER_DETECTED',
        actorId: 'system',
        actorName: 'SEL LIVE device security',
        targetType: 'device',
        targetId: options.device.id,
        targetLabel: options.device.deviceName,
        oldValue: previous,
        newValue: posture,
        reason: posture.findings.join(', '),
        ipAddress: options.ipAddress,
        userAgent: null,
      }));
    } else if (previous && !previous.compliant) {
      audits.push(writeAudit({
        action: 'DEVICE_SECURITY_RESTORED',
        actorId: 'system',
        actorName: 'SEL LIVE device security',
        targetType: 'device',
        targetId: options.device.id,
        targetLabel: options.device.deviceName,
        oldValue: previous,
        newValue: posture,
        reason: 'The LocalSystem service restored the required baseline.',
        ipAddress: options.ipAddress,
        userAgent: null,
      }));
    }
  }

  if (expired && grant) {
    audits.push(writeAudit({
      action: 'MAINTENANCE_ACCESS_EXPIRED',
      actorId: 'system',
      actorName: 'SEL LIVE device security',
      targetType: 'device',
      targetId: options.device.id,
      targetLabel: options.device.deviceName,
      oldValue: grant,
      newValue: { ...grant, status: 'EXPIRED' },
      reason: 'The approved maintenance window reached its expiry and was automatically re-locked.',
      ipAddress: options.ipAddress,
      userAgent: null,
    }));
  }

  await Promise.all(audits);

  return {
    serverTime: nowIso,
    policy,
    maintenance: activeGrant,
    webBlocking: await resolveDeviceWebBlocking(options.device),
  };
}

/**
 * The website-blocking list for one machine, resolved without reference to who is signed in.
 *
 * Deliberately no `userId`: the hosts file is one file per PC, so honouring a user-scoped policy
 * here would block a shared shop-floor machine according to whoever happened to be at it last,
 * and leave it blocked for the next person. Company and department policies carry this setting,
 * and a device policy overrides them — which is the granularity the mechanism can actually keep.
 *
 * A failure to read the policies returns "blocking off" rather than throwing. The service is
 * reporting its security posture on this call, and losing that report because a policy read
 * failed would trade a working audit trail for a blocking list.
 */
async function resolveDeviceWebBlocking(device: WindowsDevice): Promise<WebBlockingPlan> {
  try {
    const resolved = await resolveEffectivePolicy({
      userId: null,
      deviceId: device.id,
      departmentIds: device.departmentId ? [device.departmentId] : [],
    });
    return resolveWebBlockingPlan(resolved.settings);
  } catch {
    return emptyWebBlockingPlan();
  }
}

/** The newest published version whose rings include this device's. */
async function findAvailableVersion(
  device: WindowsDevice,
): Promise<{ version: string; packageUrl: string; packageSha256: string } | null> {
  const firestore = getFirebaseAdminFirestore();
  const snapshot = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.versions)
    .where('channel', '==', 'STABLE')
    .get()
    .catch(() => null);
  if (!snapshot || snapshot.empty) return null;

  const ring = device.updateRing || 'BROAD';
  const current = device.agentVersion || '0.0.0';
  let best: { version: string; packageUrl: string; packageSha256: string } | null = null;

  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (data.withdrawnAt) continue;
    if (!Array.isArray(data.rings) || !data.rings.includes(ring)) continue;
    const version = String(data.version || doc.id);
    if (compareVersions(version, current) <= 0) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    best = {
      version,
      packageUrl: String(data.packageUrl || ''),
      packageSha256: String(data.packageSha256 || ''),
    };
  }

  return best?.packageUrl && best.packageSha256 ? best : null;
}

/* ------------------------------------------------------------------------------------------------
 * Retention (§51)
 * ---------------------------------------------------------------------------------------------- */

/** One delete batch, and how long a run may go on for: the cron route itself has five minutes. */
const PURGE_BATCH = 400;
const PURGE_BUDGET_MS = 150_000;

/**
 * Delete raw activity spans older than the retention window.
 *
 * Only `windowsActivityEvents` is ever purged. The daily rollups, the per-application totals, the
 * sessions and the audit trail all survive, which is what §51 means by keeping aggregates longer:
 * "how many hours did the site office work last March" stays answerable for as long as the
 * organisation wants, while "which window was open at 14:32 on the 11th" — the genuinely intrusive
 * record, and the one with no lasting business purpose — does not.
 *
 * Batch after batch until nothing is left or the time is up. A thousand a night was the cap, against
 * some three thousand a day from 200 PCs, so the backlog grew instead of shrinking.
 *
 * Throws rather than guesses. Without the policies the window is unknown, and the built-in ninety
 * days would delete what a company asked to keep for a year; and a query that failed is not the same
 * as nothing left to delete.
 */
export async function purgeExpiredActivity(options: {
  now?: Date;
  /** The most to delete in this run. */
  limit?: number;
  budgetMs?: number;
} = {}): Promise<{ deleted: number; cutoff: string; complete: boolean }> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const policies = await readPolicies(firestore);
  const policy = resolveAgentPolicy(policies, { userId: null, deviceId: null, departmentIds: [] });
  const cutoff = retentionCutoffDate(policy.settings.rawActivityRetentionDays, now);
  const limit = Math.max(1, options.limit ?? Number.MAX_SAFE_INTEGER);
  const until = Date.now() + (options.budgetMs ?? PURGE_BUDGET_MS);

  let deleted = 0;
  let complete = false;
  let failure: unknown = null;
  try {
    while (!complete && deleted < limit && Date.now() < until) {
      const size = Math.min(PURGE_BATCH, limit - deleted);
      const snapshot = await firestore
        .collection(WINDOWS_AGENT_COLLECTIONS.activityEvents)
        .where('workDate', '<', cutoff)
        .limit(size)
        .get();
      if (!snapshot.empty) {
        const batch = firestore.batch();
        snapshot.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
        deleted += snapshot.size;
      }
      complete = snapshot.size < size;
    }
  } catch (error) {
    failure = error;
  }

  // What was deleted is on the record even when the run then failed.
  if (deleted > 0) {
    await writeAudit({
      action: 'RETENTION_PURGE',
      actorId: 'system',
      actorName: 'Retention job',
      targetType: 'activity',
      targetId: cutoff,
      targetLabel: `Raw activity before ${cutoff}`,
      newValue: { deleted, complete, retentionDays: policy.settings.rawActivityRetentionDays },
    });
  }
  if (failure) throw failure;
  return { deleted, cutoff, complete };
}

/* ------------------------------------------------------------------------------------------------
 * Settings (§37, §52)
 * ---------------------------------------------------------------------------------------------- */

export interface WindowsAgentSettings {
  /** §37 — whether employees may open their own activity page. Transparency-first default. */
  employeeSelfViewEnabled: boolean;
  /** §52 — the disclosure text shown to employees; the "never collected" list is not editable. */
  monitoringPolicyText: string | null;
  /** Minimum session length below which the attendance report says "Short Duration". */
  minimumFullDaySeconds: number;
}

export const DEFAULT_WINDOWS_AGENT_SETTINGS: WindowsAgentSettings = {
  employeeSelfViewEnabled: true,
  monitoringPolicyText: null,
  minimumFullDaySeconds: 8 * 60 * 60,
};

export async function loadWindowsAgentSettings(): Promise<WindowsAgentSettings> {
  const firestore = getFirebaseAdminFirestore();
  const snapshot = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.settings)
    .doc(WINDOWS_AGENT_SETTINGS_DOC_ID)
    .get()
    .catch(() => null);
  if (!snapshot?.exists) return { ...DEFAULT_WINDOWS_AGENT_SETTINGS };
  const data = snapshot.data() || {};
  return {
    employeeSelfViewEnabled: data.employeeSelfViewEnabled !== false,
    monitoringPolicyText:
      typeof data.monitoringPolicyText === 'string' ? data.monitoringPolicyText : null,
    minimumFullDaySeconds: Number.isFinite(Number(data.minimumFullDaySeconds))
      ? Math.max(1800, Math.round(Number(data.minimumFullDaySeconds)))
      : DEFAULT_WINDOWS_AGENT_SETTINGS.minimumFullDaySeconds,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Audit (§50)
 * ---------------------------------------------------------------------------------------------- */

export interface AuditInput {
  action: WindowsAuditAction;
  actorId: string;
  actorName: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Append one administrative action to the trail.
 *
 * Never throws. An audit write that fails must not roll back the action it was recording — that
 * would mean a Firestore hiccup could block an administrator from blocking a compromised PC. The
 * failure is logged loudly instead, and the Firestore rules make the collection append-only so the
 * trail cannot be edited after the fact by anybody, including the people who write to it.
 */
export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    const firestore = getFirebaseAdminFirestore();
    await firestore.collection(WINDOWS_AGENT_COLLECTIONS.auditLogs).add({
      action: input.action,
      actorId: input.actorId,
      actorName: input.actorName,
      targetType: input.targetType,
      targetId: input.targetId,
      targetLabel: input.targetLabel,
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      reason: input.reason ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      at: new Date().toISOString(),
      module: ACTIVITY_MODULES.WINDOWS_AGENT,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error('[windows-agent] Audit write failed:', error);
  }
}

/** A stable id for an idempotent notification, so the same cause never notifies twice. */
export function notificationIdFor(module: string, itemId: string, kind: string): string {
  return createHash('sha1').update(`${module}::${itemId}::${kind}`).digest('hex').slice(0, 32);
}

/** A fresh id for anything that genuinely is new each time. */
export function newId(): string {
  return randomUUID();
}

export type { NormalizedSpan };
