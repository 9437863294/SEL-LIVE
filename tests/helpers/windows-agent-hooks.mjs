/**
 * Lets the Windows Agent's server code run in a test, on top of `server-module-hooks.mjs`.
 *
 * That file stubs `@/lib/firebase-admin`; this module's server code imports it as
 * `./firebase-admin`, which would load the real Admin SDK and reach the production database. Here it
 * is stubbed however it is spelt, and the SDK itself is replaced by something that refuses.
 *
 * A token is `uid`, or `bad` for one that does not verify.
 */

import './server-module-hooks.mjs';
import { registerHooks } from 'node:module';

const STUB = 'wa-stub:firebase-admin';
const SOURCE = `
  export const getFirebaseAdminFirestore = () => globalThis.__db;
  export const getFirebaseAdminAuth = () => ({
    verifyIdToken: async (token) => { if (token === 'bad') throw new Error('expired'); return { uid: token }; },
  });
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/(^|\/)firebase-admin(\.ts)?$/.test(specifier) && specifier !== 'firebase-admin') return { url: STUB, shortCircuit: true };
    if (specifier === 'firebase-admin' || /^firebase-admin\/(app|auth|storage|messaging)$/.test(specifier) || specifier.startsWith('@google-cloud/')) {
      throw new Error(`A test must not load ${specifier}.`);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === STUB) return { format: 'module', source: SOURCE, shortCircuit: true };
    return nextLoad(url, context);
  },
});
