"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { refreshAdminRole, useAdminRole } from "@/lib/admin-role";
import { useAuth } from "@/lib/auth-context";
import { glassShineStyle } from "@/lib/glass-shine";

// The way into CutSmart Admin (app/(backend)/admin), in User Settings: only there for a CutSmart admin, and asked about again each
// time User Settings is opened, so it's there as soon as someone's been added.
export function AdminWayIn() {
  const uid = String(useAuth().user?.uid ?? "");
  const role = useAdminRole();
  useEffect(() => {
    void refreshAdminRole(uid);
  }, [uid]);
  if (!role) return null;
  return (
    <div className="glass-shine glass-shine-soft rounded-[18px] p-4" style={glassShineStyle("var(--accent-purple)")}>
      <div className="flex items-center gap-3">
        <span className="glass-shine inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={glassShineStyle("#6a57dc")}>
          <ShieldCheck size={18} />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold" style={{ color: "var(--text-main)" }}>CutSmart Admin</p>
          <p className="text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>Only CutSmart admins see this</p>
        </div>
      </div>
      <Link
        href="/admin"
        className="glass-shine mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-[11px] text-[13.5px] font-medium text-white transition hover:brightness-105"
        style={glassShineStyle("#6a57dc")}
      >
        Open the back end
        <ChevronRight size={15} />
      </Link>
    </div>
  );
}

// The same for an admin who isn't in a company, on the login screen's "Join or create a company" (it's styled by that screen).
export function AdminLoginOption() {
  if (!useAdminRole()) return null;
  return (
    <Link href="/admin" className="lg-option">
      <span className="lg-option-icon" style={{ background: "var(--lg-teal-bg)", color: "var(--lg-teal-fg)" }}>
        <ShieldCheck size={19} />
      </span>
      <span style={{ flex: 1 }}>
        <b>CutSmart Admin</b>
        <small>Open the back end without a company</small>
      </span>
      <ChevronRight size={18} style={{ color: "var(--text-muted)" }} />
    </Link>
  );
}
