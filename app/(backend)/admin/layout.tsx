import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { ProtectedRoute } from "@/components/protected-route";

export const metadata: Metadata = {
  title: { default: "CutSmart Admin", template: "%s · CutSmart Admin" },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AdminShell>{children}</AdminShell>
    </ProtectedRoute>
  );
}
