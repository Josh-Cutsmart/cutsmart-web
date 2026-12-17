import type { Metadata } from "next";
import { CompanyPage } from "@/components/admin/pages/company";

export const metadata: Metadata = { title: "Company" };

export default async function Page({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <CompanyPage key={companyId} id={companyId} />;
}
