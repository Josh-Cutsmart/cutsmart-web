import type { Metadata } from "next";
import { ReportsPage } from "@/components/admin/pages/reports";

export const metadata: Metadata = { title: "Reports" };

// `?find=`: one person's (their id), from their account. `?report=`: one of them, from a notification that they've written back.
export default async function Page({ searchParams }: { searchParams: Promise<{ find?: string | string[]; report?: string | string[] }> }) {
  const asked = await searchParams;
  const [find, open] = [String(asked.find ?? ""), String(asked.report ?? "")];
  return <ReportsPage key={`${find}|${open}`} find={find} open={open} />;
}
