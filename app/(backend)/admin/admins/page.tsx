import type { Metadata } from "next";
import { AdminsPage } from "@/components/admin/pages/admins";

export const metadata: Metadata = { title: "Admins" };

export default function Page() {
  return <AdminsPage />;
}
