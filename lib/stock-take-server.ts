import { FieldValue, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { completedStatusMatcher } from "@/lib/project-archive";
import {
  STOCK_KINDS,
  moveTakesStock,
  normalizeStockItems,
  normalizeStockJob,
  planJobTake,
  stockChangeId,
  stockFullName,
  stockUnits,
} from "@/lib/stock";
import { jobNeedsKept, normalizeStockSettings } from "@/lib/stock-settings";

// A job moved by the server (a column automation's timer) into the column that takes its stock — the same as the app does
// when someone moves it (takeStockOnMove, lib/stock-data.ts).
export async function takeStockOnServerMove(
  db: Firestore,
  input: {
    companyId: string;
    companyData: Record<string, unknown>;
    projectId: string;
    projectName: string;
    from: { status: string; subStage: string } | null;
    to: { status: string; subStage: string };
  },
): Promise<void> {
  const { takeAt, off } = normalizeStockSettings(input.companyData.stockSettings);
  if (!moveTakesStock(takeAt, input.from, input.to, completedStatusMatcher(input.companyData.projectStatuses))) return;
  const company = db.collection("companies").doc(input.companyId);
  const jobRef = company.collection("stockJobs").doc(input.projectId);
  const kindRefs = STOCK_KINDS.map((kind) => company.collection("stock").doc(kind));
  try {
    await db.runTransaction(async (tx) => {
      const job = await tx.get(jobRef);
      if (!job.exists) return;
      const kinds = await Promise.all(kindRefs.map((ref) => tx.get(ref)));
      const items = STOCK_KINDS.flatMap((kind, index) => normalizeStockItems(kind, kinds[index].data()?.items));
      const set = (ref: DocumentReference, data: Record<string, unknown>) => tx.set(ref, data, { merge: true });
      for (const take of planJobTake(items, jobNeedsKept(normalizeStockJob(input.projectId, job.data()), off))) {
        const { item } = take;
        set(company.collection("stock").doc(item.kind), { items: { [item.id]: { qty: FieldValue.increment(-take.qty) } } });
        set(jobRef, { taken: Object.fromEntries(take.needs.map((need) => [need.key, FieldValue.increment(need.amount)])) });
        const atMs = Date.now();
        set(company.collection("stockHistory").doc(stockChangeId(item.id, atMs)), {
          itemId: item.id,
          code: item.code,
          name: stockFullName(item),
          unit: stockUnits(item).many,
          what: "auto",
          by: -take.qty,
          why: input.projectName,
          who: "CutSmart",
          whoUid: "",
          whoColor: "#0064D6",
          atMs,
        });
      }
    });
  } catch (error) {
    console.warn("[stock] couldn't take it for a moved job:", error);
  }
}
