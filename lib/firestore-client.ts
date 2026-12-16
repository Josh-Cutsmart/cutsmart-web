// The Firestore functions the app's client code uses — the SDK's own, except while in CutSmart Preview
// (lib/preview-mode.ts). There the database is an offline copy in memory (lib/firebase.ts), which
// changes the moment something is written but never hears back from a server — so here, writes count
// as done straight away instead of waiting forever, and reads come from that copy, with a document it
// doesn't have reading as "doesn't exist" (offline, the SDK would otherwise fail the read).
//
// And, anywhere: a company whose CutSmart subscription has run out is read-only (lib/billing-lock.ts), so a save to it is turned
// down here, saying why, the same as the database would.

import {
  addDoc as sdkAddDoc,
  deleteDoc as sdkDeleteDoc,
  getDoc as sdkGetDoc,
  getDocFromCache,
  getDocs as sdkGetDocs,
  getDocsFromCache,
  runTransaction as sdkRunTransaction,
  setDoc as sdkSetDoc,
  updateDoc as sdkUpdateDoc,
  writeBatch as sdkWriteBatch,
  type CollectionReference,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type Transaction,
  type TransactionOptions,
} from "firebase/firestore";
import { billingBlocks, sayBillingBlocked } from "@/lib/billing-lock";
import { isPreviewMode } from "@/lib/preview-mode";

export * from "firebase/firestore";

const OFFLINE_PREVIEW = isPreviewMode();

function doneNow<T>(write: Promise<T>): Promise<T> {
  if (!OFFLINE_PREVIEW) return write;
  write.catch(() => undefined);
  return Promise.resolve(undefined as T);
}

function missingSnapshot(ref: DocumentReference): DocumentSnapshot {
  return {
    id: ref.id,
    ref,
    exists: () => false,
    data: () => undefined,
    get: () => undefined,
    metadata: { fromCache: true, hasPendingWrites: false, isEqual: () => false },
    toJSON: () => ({}),
  } as unknown as DocumentSnapshot;
}

// The same error the database gives, so whatever's saving handles it as it would that one.
function readOnlyError(path: string): Error {
  sayBillingBlocked(path);
  return Object.assign(new Error("This company is read-only until it subscribes to CutSmart."), { name: "FirebaseError", code: "permission-denied" });
}

type AnyWrite = (...args: unknown[]) => Promise<void>;
const write = (save: unknown, args: unknown[]): Promise<void> =>
  billingBlocks((args[0] as DocumentReference).path) ? Promise.reject(readOnlyError((args[0] as DocumentReference).path)) : doneNow((save as AnyWrite)(...args));

export const setDoc = ((...args: unknown[]) => write(sdkSetDoc, args)) as typeof sdkSetDoc;

export const updateDoc = ((...args: unknown[]) => write(sdkUpdateDoc, args)) as typeof sdkUpdateDoc;

export const deleteDoc = ((...args: unknown[]) => write(sdkDeleteDoc, args)) as typeof sdkDeleteDoc;

export const addDoc = ((ref: CollectionReference, data: never) =>
  billingBlocks(ref.path) ? Promise.reject(readOnlyError(ref.path)) : sdkAddDoc(ref, data)) as typeof sdkAddDoc;

// Several at once: if any of them's to a read-only company, none are saved.
type WriteSteps = { set: unknown; update: unknown; delete: unknown };
function watchWrites(steps: WriteSteps, onBlocked: (path: string) => void) {
  for (const step of ["set", "update", "delete"] as const) {
    const run = (steps[step] as (...args: unknown[]) => unknown).bind(steps);
    steps[step] = (ref: DocumentReference, ...rest: unknown[]) => {
      if (billingBlocks(ref.path)) onBlocked(ref.path);
      return run(ref, ...rest);
    };
  }
}

export const writeBatch = ((firestore: Firestore) => {
  const batch = sdkWriteBatch(firestore);
  let blocked = "";
  watchWrites(batch, (path) => {
    blocked = path;
  });
  const commit = batch.commit.bind(batch);
  batch.commit = () => (blocked ? Promise.reject(readOnlyError(blocked)) : doneNow(commit()));
  return batch;
}) as typeof sdkWriteBatch;

export const runTransaction = (<T>(firestore: Firestore, work: (transaction: Transaction) => Promise<T>, options?: TransactionOptions) =>
  sdkRunTransaction(
    firestore,
    (transaction) => {
      watchWrites(transaction, (path) => {
        throw readOnlyError(path);
      });
      return work(transaction);
    },
    options,
  )) as typeof sdkRunTransaction;

export const getDoc = ((ref: DocumentReference) =>
  OFFLINE_PREVIEW ? getDocFromCache(ref).catch(() => missingSnapshot(ref)) : sdkGetDoc(ref)) as typeof sdkGetDoc;

export const getDocs = ((query: Query) => (OFFLINE_PREVIEW ? getDocsFromCache(query) : sdkGetDocs(query))) as typeof sdkGetDocs;
