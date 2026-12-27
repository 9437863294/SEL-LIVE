/**
 * Lets Bill Tracking's server code run in a test, on top of `server-module-hooks.mjs`: its store tells
 * a Firestore sentinel by `instanceof FieldValue`, so here that is a class, and moving a bill on asks for
 * the people holding a role.
 *
 * Use with `node --experimental-transform-types --import ./tests/helpers/bill-tracking-hooks.mjs --test …`
 * (the module's error classes use constructor properties, which plain type stripping cannot run).
 */

import './server-module-hooks.mjs';
import { registerHooks } from 'node:module';

const SOURCES = {
  'firebase-admin/firestore': `
    export class FieldValue {
      constructor(op) { Object.assign(this, op); }
      static delete() { return new FieldValue({ __op: 'delete' }); }
      static serverTimestamp() { return new FieldValue({ __op: 'serverTimestamp' }); }
      static increment(by) { return new FieldValue({ __op: 'increment', by }); }
      static arrayUnion(...values) { return new FieldValue({ __op: 'arrayUnion', values }); }
    }
    export class Timestamp {
      constructor(ms) { this.ms = ms; }
      static now() { return new Timestamp(Date.now()); }
      static fromDate(date) { return new Timestamp(date.getTime()); }
      toMillis() { return this.ms; }
    }
  `,
  '@/lib/notifications-server': `
    export async function dispatchNotificationServer(recipients, payload) { (globalThis.__notices ??= []).push({ ...payload, userIds: recipients.userIds ?? [] }); return (recipients.userIds ?? []).length; }
    export async function dispatchNotificationOnce(recipients, payload) { return dispatchNotificationServer(recipients, payload); }
    export async function resolveRoleRecipientsServer() { return []; }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    return Object.hasOwn(SOURCES, specifier) ? { url: `bt-stub:${specifier}`, shortCircuit: true } : nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    return url.startsWith('bt-stub:') ? { format: 'module', source: SOURCES[url.slice(8)], shortCircuit: true } : nextLoad(url, context);
  },
});
