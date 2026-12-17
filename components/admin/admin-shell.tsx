"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Building2, CheckCircle2, CreditCard, History, Inbox, LayoutDashboard, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import { AdminContext, type AdminTools, type AskOptions } from "@/components/admin/admin-context";
import { ADMIN_ME, forgetAdminData, putAdminData, refreshOldAdminData, reloadAdminData, sendAdmin, useAdminData } from "@/components/admin/admin-data";
import { Avatar, Button, Loading, Pop } from "@/components/admin/admin-ui";
import { UserDetails } from "@/components/admin/user-details";
import { useFloatingNotice } from "@/components/floating-notice";
import { useAuth } from "@/lib/auth-context";
import type { AdminMe, AdminReportRow, AdminUserRow } from "@/lib/admin-types";
import { captureGlassModalOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";
import "./admin.css";

// CutSmart Admin, the back end: its menu down the left (along the top on a phone) and the page beside it. Only for CutSmart's
// masters and admins (lib/admin-server.ts) — the server checks that on everything it's asked, and it's asked again here every
// minute, so someone taken off the list is out of it without doing anything.

const REFRESH_MS = 60_000;

// Back to the app: their dashboard, or with no company, the login screen's "Join or create a company".
const useWayBack = () => (useAuth().user?.companyId ? "/dashboard" : "/");

const PAGES = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/reports", label: "Reports", icon: Inbox },
  { href: "/admin/companies", label: "Companies", icon: Building2 },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/activity", label: "Activity", icon: History },
  { href: "/admin/billing", label: "Billing", icon: CreditCard },
  { href: "/admin/admins", label: "Admins", icon: ShieldCheck },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { data: me, error } = useAdminData<AdminMe>(ADMIN_ME);
  const app = useWayBack();
  useEffect(() => {
    const catchUp = () => {
      if (document.visibilityState === "visible") refreshOldAdminData(REFRESH_MS / 4);
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reloadAdminData();
    }, REFRESH_MS);
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("focus", catchUp);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("focus", catchUp);
      forgetAdminData();
    };
  }, []);

  if (!me) {
    return (
      <div className="bo bo-main" style={{ margin: "0 auto", maxWidth: 520, paddingTop: "12svh" }}>
        <Loading url={ADMIN_ME} error={error} />
      </div>
    );
  }
  if (!me.role) {
    return (
      <div className="bo bo-main" style={{ margin: "0 auto", maxWidth: 420, paddingTop: "18svh" }}>
        <section className="bo-card bo-empty">
          <h1>Only for CutSmart admins</h1>
          <p style={{ margin: "6px 0 14px" }}>Your account can&apos;t open this page.</p>
          <Link className="bo-btn is-main" href={app}>
            Back to CutSmart
          </Link>
        </section>
      </div>
    );
  }
  return <Frame me={me}>{children}</Frame>;
}

function Frame({ me, children }: { me: AdminMe; children: React.ReactNode }) {
  const path = usePathname();
  const app = useWayBack();
  // (On a phone the menu goes sideways: the page it's on is brought into it. And a page that opens just under the menu, as a short
  // one after a long one does, starts from the top.)
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const menu = menuRef.current;
    const here = menu?.querySelector<HTMLElement>("[aria-current]");
    if (menu && here) menu.scrollTo({ left: here.offsetLeft - (menu.clientWidth - here.offsetWidth) / 2 });
    if (window.scrollY < 120) window.scrollTo(0, 0);
  }, [path]);
  const { data: reports } = useAdminData<{ reports: AdminReportRow[] }>("/api/admin/reports");
  const openReports = reports?.reports.filter((report) => report.status !== "done").length ?? 0;
  const { show, element: notice } = useFloatingNotice({ durationMs: 5000 });
  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  });
  const say = useCallback((text: string, bad = false) => showRef.current(text, bad ? <TriangleAlert size={15} color="var(--danger)" /> : <CheckCircle2 size={15} color="var(--success)" />), []);

  const [busy, setBusy] = useState(false);
  const act = useCallback<AdminTools["act"]>(
    async (url, body, put) => {
      setBusy(true);
      const { answer, error } = await sendAdmin(url, body);
      if (answer && put) putAdminData(url, answer);
      say(error || String(answer?.message || "Done."), !answer);
      setBusy(false);
      // (A change that was turned away can be because it's out of date, so it's caught up either way.)
      void reloadAdminData();
      return Boolean(answer);
    },
    [say],
  );

  const [asking, setAsking] = useState<{ options: AskOptions; origin: GlassModalOrigin; answer: (value: string | null) => void; key: number } | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const ask = useCallback<AdminTools["ask"]>(
    (options, event) => {
      const origin = event ? captureGlassModalOrigin(event) : null;
      return new Promise((resolve) => {
        setAsking((before) => ({
          options,
          origin,
          key: (before?.key ?? 0) + 1,
          answer: (value) => {
            setAskOpen(false);
            resolve(value);
          },
        }));
        setAskOpen(true);
      });
    },
    [],
  );

  const [user, setUser] = useState<{ uid: string; row: AdminUserRow | null; origin: GlassModalOrigin } | null>(null);
  const [userOpen, setUserOpen] = useState(false);
  const openUser = useCallback<AdminTools["openUser"]>((who, event) => {
    setUser({ uid: who.uid, row: "email" in who ? who : null, origin: event ? captureGlassModalOrigin(event) : null });
    setUserOpen(true);
  }, []);

  const tools = useMemo<AdminTools>(() => ({ me, isMaster: me.role === "master", busy, say, ask, act, openUser }), [me, busy, say, ask, act, openUser]);
  const closeUser = useCallback(() => setUserOpen(false), []);

  // Going to another page (back, on a phone) closes what was open over this one.
  const [openedOn, setOpenedOn] = useState(path);
  if (openedOn !== path) {
    setOpenedOn(path);
    setUserOpen(false);
    setAskOpen(false);
  }

  return (
    <AdminContext.Provider value={tools}>
      <div className="bo bo-shell">
        <aside className="bo-side">
          <div className="bo-logo">
            <span>
              Cut<b>Smart</b>
            </span>
            <span className="bo-tag">Admin</span>
          </div>
          <nav ref={menuRef} className="bo-menu" aria-label="Back end">
            {PAGES.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="bo-nav" aria-current={(href === "/admin" ? path === href : path.startsWith(href)) ? "page" : undefined}>
                <Icon size={16} />
                <span>{label}</span>
                {href === "/admin/reports" && openReports ? (
                  <em className="bo-count" aria-label={`${openReports} open`}>
                    {openReports}
                  </em>
                ) : null}
              </Link>
            ))}
          </nav>
          <div className="bo-me">
            <div className="bo-who">
              <Avatar name={me.name} email={me.email} />
              <div>
                <p>{me.name}</p>
                <p className="bo-mute">{me.role === "master" ? "Master" : "Admin"}</p>
              </div>
            </div>
            <Link className="bo-btn" href={app}>
              <ArrowLeft size={14} />
              Back to CutSmart
            </Link>
          </div>
        </aside>
        <main className="bo-main">{children}</main>
      </div>
      {user ? (
        <Pop open={userOpen} origin={user.origin} onClose={closeUser} title="User">
          <UserDetails uid={user.uid} row={user.row} onLeave={closeUser} />
        </Pop>
      ) : null}
      {asking ? (
        <Pop open={askOpen} origin={asking.origin} onClose={() => asking.answer(null)} title={asking.options.title} width={430}>
          <Question key={asking.key} options={asking.options} onAnswer={asking.answer} />
        </Pop>
      ) : null}
      {notice}
    </AdminContext.Provider>
  );
}

function Question({ options, onAnswer }: { options: AskOptions; onAnswer: (value: string | null) => void }) {
  const { message, confirm, back = "Cancel", stop, choices } = options;
  const [picked, setPicked] = useState("");
  const ready = !choices || picked !== "";
  return (
    <form
      className="bo-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onAnswer(choices ? picked : "yes");
      }}
    >
      {message ? <div className="bo-words">{message}</div> : null}
      {choices ? (
        <div role="radiogroup" aria-label={options.title} className="bo-stack" style={{ gap: 6 }}>
          {choices.map((choice) => (
            <button key={choice.value} type="button" role="radio" aria-checked={picked === choice.value} className="bo-choice" onClick={() => setPicked(choice.value)}>
              <span>
                {choice.label}
                {choice.detail ? <span className="bo-mute" style={{ display: "block" }}>{choice.detail}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="bo-acts" style={{ justifyContent: "flex-end", marginTop: 2 }}>
        <Button onClick={() => onAnswer(null)}>{back}</Button>
        <Button submit look={stop ? "stop" : "main"} disabled={!ready}>
          {confirm}
        </Button>
      </div>
    </form>
  );
}
