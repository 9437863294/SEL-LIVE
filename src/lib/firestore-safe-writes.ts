/**
 * The browser SDK's write functions, with `undefined` values dropped first (see stripUndefined).
 *
 * Drop-in replacements: same names, same signatures, so a module switches by changing where it
 * imports `addDoc`, `setDoc`, `updateDoc`, `runTransaction` and `writeBatch` from. A transaction or
 * batch handed out here strips in its own `set` and `update` too. Used by the HR service, whose
 * screens build inputs as `projectId: form.projectId || undefined` and whose functions spread those
 * inputs into documents. A requirement saved without a project, or a candidate added without a date
 * of birth, failed with "Unsupported field value: undefined".
 *
 * Not turned on app-wide through `ignoreUndefinedProperties`: other modules' writes have not been
 * checked for code that relies on the throw.
 *
 * Imports only `firebase/firestore`, so it runs under `node --test` against the real SDK.
 */
import {
  addDoc as firestoreAddDoc,
  runTransaction as firestoreRunTransaction,
  setDoc as firestoreSetDoc,
  updateDoc as firestoreUpdateDoc,
  writeBatch as firestoreWriteBatch,
  type DocumentReference,
  type Firestore,
  type SetOptions,
  type Transaction,
  type TransactionOptions,
  type WriteBatch,
} from 'firebase/firestore';
import { stripUndefined } from './firestore-strip-undefined.ts';

export const addDoc = ((reference: Parameters<typeof firestoreAddDoc>[0], data: object) =>
  firestoreAddDoc(reference, stripUndefined(data))) as typeof firestoreAddDoc;

export const setDoc = ((reference: DocumentReference, data: object, options?: SetOptions) =>
  options
    ? firestoreSetDoc(reference, stripUndefined(data), options)
    : firestoreSetDoc(reference, stripUndefined(data))) as typeof firestoreSetDoc;

export const updateDoc = ((reference: DocumentReference, ...rest: unknown[]) =>
  (firestoreUpdateDoc as (reference: DocumentReference, ...rest: unknown[]) => Promise<void>)(
    reference,
    ...rest.map((value) => stripUndefined(value)),
  )) as typeof firestoreUpdateDoc;

/** A transaction or batch whose `set` and `update` drop `undefined` values. */
export function strippingWrites<T extends Transaction | WriteBatch>(target: T): T {
  return new Proxy(target, {
    get(object, property, receiver) {
      const member = Reflect.get(object, property, object);
      if (typeof member !== 'function') return member;
      if (property !== 'set' && property !== 'update') return member.bind(object);
      return (reference: unknown, ...rest: unknown[]) => {
        const result = member.call(object, reference, ...rest.map((value) => stripUndefined(value)));
        // `set`/`update` return the transaction or batch itself, for chaining: keep returning the wrapper.
        return result === object ? receiver : result;
      };
    },
  });
}

export const runTransaction = (<T>(
  firestore: Firestore,
  updateFunction: (transaction: Transaction) => Promise<T>,
  options?: TransactionOptions,
) =>
  firestoreRunTransaction(
    firestore,
    (transaction) => updateFunction(strippingWrites(transaction)),
    options,
  )) as typeof firestoreRunTransaction;

export const writeBatch = ((firestore: Firestore) =>
  strippingWrites(firestoreWriteBatch(firestore))) as typeof firestoreWriteBatch;
