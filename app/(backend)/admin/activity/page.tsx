import type { Metadata } from "next";
import { ActivityPage } from "@/components/admin/pages/activity";

export const metadata: Metadata = { title: "Activity" };

// `?company=`: one company's, from its page.
export default async function Page({ searchParams }: { searchParams: Promise<{ company?: string | string[] }> }) {
  const company = String((await searchParams).company ?? "");
  return <ActivityPage key={company} company={company} />;
}
