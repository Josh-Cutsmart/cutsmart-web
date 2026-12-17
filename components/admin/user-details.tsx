"use client";

import { Building2, Check, Inbox, KeyRound, Lock, LogOut, Repeat2 } from "lucide-react";
import Link from "next/link";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Avatar, Button, Chip, Empty, Facts, Loading, Row } from "@/components/admin/admin-ui";
import { ago, dayOf } from "@/components/admin/admin-words";
import type { AdminUserRow } from "@/lib/admin-types";

// Someone's account, in the pop-up that opens wherever their name is: where they're up to, and what can be done for them.

export type UsersPage = { users: AdminUserRow[]; roles: Record<string, Array<{ id: string; name: string }>> };
export const USERS = "/api/admin/users";

export function UserDetails({ uid, row, onLeave }: { uid: string; row: AdminUserRow | null; onLeave: () => void }) {
  const { act, ask, busy, isMaster, me } = useAdmin();
  const { data, error, now } = useAdminData<UsersPage>(USERS);
  const user = data ? data.users.find((one) => one.uid === uid) : row;
  if (!user) return data ? <Empty>That account isn&apos;t there any more.</Empty> : <Loading url={USERS} error={error} />;

  const send = (action: string, more: Record<string, unknown> = {}) => act(USERS, { action, uid, ...more });
  const isOwner = user.roleId === "owner";
  const isMe = user.email === me.email;
  const theirsIsMaster = user.admin === "master";
  // (A master's account is only for a master to change.)
  const locked = theirsIsMaster && !isMaster;
  const off = busy || locked;

  return (
    <>
      <div className="bo-who">
        <Avatar name={user.name} email={user.email} color={user.color} />
        <div className="bo-who-text" style={{ display: "block", flex: 1 }}>
          <h2>{user.name}</h2>
          <p className="bo-mute">{user.email}</p>
        </div>
        {user.admin ? <Chip tone="purple">{user.admin === "master" ? "Master" : "CutSmart admin"}</Chip> : null}
      </div>
      <Facts
        rows={[
          ["Last active", now ? ago(user.lastActiveIso, now) : "…"],
          ["Account created", dayOf(user.createdAtIso)],
          ["Company", user.companyName || "None"],
          ["Role there", user.roleName || "None"],
          ["Email", user.verified ? "Verified" : "Not verified"],
          ["Account", user.disabled ? "Turned off" : "Active"],
          user.mobile ? ["Mobile", user.mobile] : null,
          user.otherCompanies ? ["Other companies", user.otherCompanies] : null,
        ]}
      />
      {locked ? <p className="bo-note">This is a master&apos;s account, so only a master can change it.</p> : null}
      <div className="bo-acts">
        <Button
          icon={KeyRound}
          disabled={busy || !user.email || user.disabled}
          onClick={async (event) => {
            if (await ask({ title: "Send a password reset", message: `${user.email} gets an email with a link to pick a new password.`, confirm: "Send it" }, event)) void send("reset-password");
          }}
        >
          Send password reset
        </Button>
        {user.hasPin ? (
          <Button icon={Lock} disabled={off} onClick={() => void send("clear-pin")}>
            Clear their PIN
          </Button>
        ) : null}
        {user.verified || theirsIsMaster ? null : (
          <Button
            icon={Check}
            disabled={off}
            onClick={async (event) => {
              if (await ask({ title: "Mark their email as verified", message: `Only do this if you're sure ${user.email} belongs to ${user.name}.`, confirm: "Mark as verified" }, event)) void send("verify");
            }}
          >
            Mark email as verified
          </Button>
        )}
        <Button
          icon={LogOut}
          disabled={off}
          onClick={async (event) => {
            if (await ask({ title: "Sign out everywhere", message: `${user.name} is signed out of every phone and computer, and needs to sign in again.`, confirm: "Sign them out" }, event)) void send("sign-out");
          }}
        >
          Sign out everywhere
        </Button>
        {user.companyId ? (
          <>
            {isOwner ? null : (
              <Button
                icon={Repeat2}
                disabled={busy || !data}
                onClick={async (event) => {
                  const roles = (data?.roles[user.companyId] ?? []).filter((role) => role.id !== user.roleId);
                  const roleId = await ask(
                    { title: "Change role", message: `${user.name} is ${user.roleName || "Staff"} at ${user.companyName}. Pick their new role.`, choices: roles.map((role) => ({ value: role.id, label: role.name })), confirm: "Change role" },
                    event,
                  );
                  if (roleId) void send("role", { companyId: user.companyId, roleId });
                }}
              >
                Change role
              </Button>
            )}
            <Link className="bo-btn" href={`/admin/companies/${user.companyId}`} onClick={onLeave}>
              <Building2 size={14} />
              Open company
            </Link>
          </>
        ) : null}
        <Link className="bo-btn" href={`/admin/reports?find=${encodeURIComponent(user.uid)}`} onClick={onLeave}>
          <Inbox size={14} />
          Their reports
        </Link>
      </div>
      {/* (A master's can't be turned off, by anyone.) */}
      {theirsIsMaster && !user.disabled ? null : (
        <div>
          <Row title={user.disabled ? "Turn this account back on" : "Turn off this account"} detail={user.disabled ? "They can sign in again" : isMe ? "You can't turn your own off" : "They can't sign in until it's back on"}>
            {user.disabled ? (
              <Button disabled={off} onClick={() => void send("turn-on")}>
                Turn on
              </Button>
            ) : (
              <Button
                look="red"
                disabled={off || isMe}
                onClick={async (event) => {
                  if (await ask({ title: "Turn off this account", message: `${user.name} is signed out, and can't sign in until it's turned back on.`, confirm: "Turn off", stop: true }, event)) void send("turn-off");
                }}
              >
                Turn off
              </Button>
            )}
          </Row>
        </div>
      )}
    </>
  );
}
