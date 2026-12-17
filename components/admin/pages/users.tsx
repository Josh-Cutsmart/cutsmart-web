"use client";

import { useState } from "react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Avatar, Card, Chip, Empty, Find, Loading, PageTitle, Tabs } from "@/components/admin/admin-ui";
import { activeThisWeek, ago, count, dayOf, matches } from "@/components/admin/admin-words";
import { USERS, type UsersPage as Page } from "@/components/admin/user-details";
import type { AdminUserRow } from "@/lib/admin-types";

const SHOWN = [
  ["all", "All"],
  ["active", "Active this week"],
  ["quiet", "Quiet"],
  ["unverified", "Email not verified"],
] as const;

export function UsersPage() {
  const { openUser } = useAdmin();
  const { data, error, now } = useAdminData<Page>(USERS);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<(typeof SHOWN)[number][0]>("all");
  if (!data) return <Loading url={USERS} error={error} />;
  const under = (user: AdminUserRow) => {
    if (shown === "active") return activeThisWeek(user.lastActiveIso, now);
    if (shown === "quiet") return !activeThisWeek(user.lastActiveIso, now);
    return shown === "all" || !user.verified;
  };
  const list = data.users.filter((user) => under(user) && matches(query, user.name, user.email, user.companyName, user.mobile));
  return (
    <>
      <PageTitle title="Users" detail={count(data.users.length, "account")} />
      <div className="ad-tools">
        <Find value={query} onChange={setQuery} placeholder="Search names, emails or companies" />
        <Tabs value={shown} options={SHOWN} onChange={setShown} />
      </div>
      <Card plain>{list.length ? <UserTable users={list} now={now} onOpen={openUser} withCompany /> : <Empty>No users match that.</Empty>}</Card>
    </>
  );
}

export function UserTable({ users, now, onOpen, withCompany }: { users: AdminUserRow[]; now: number; onOpen: (user: AdminUserRow, event: React.MouseEvent<HTMLElement>) => void; withCompany?: boolean }) {
  return (
    <table className="ad-table">
      <thead>
        <tr>
          <th>User</th>
          {withCompany ? <th className="ad-desk">Company</th> : null}
          <th className="ad-desk">Role</th>
          <th>Last active</th>
          <th className="ad-desk ad-wide">Account created</th>
          {withCompany ? <th className="ad-desk">Status</th> : null}
        </tr>
      </thead>
      <tbody>
        {users.map((user) => (
          <tr key={user.uid} className="is-link" onClick={(event) => onOpen(user, event)}>
            <td>
              <div className="ad-who">
                <Avatar name={user.name} email={user.email} color={user.color} />
                <button
                  type="button"
                  className="ad-who-text"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(user, event);
                  }}
                >
                  <span>{user.name}</span>
                  <span className="ad-mute">{user.email}</span>
                </button>
              </div>
            </td>
            {withCompany ? <td className="ad-desk">{user.companyName || <span className="ad-mute">None</span>}</td> : null}
            <td className="ad-desk">{user.roleName}</td>
            <td>{ago(user.lastActiveIso, now)}</td>
            <td className="ad-desk ad-wide">{dayOf(user.createdAtIso)}</td>
            {withCompany ? (
              <td className="ad-desk">{user.disabled ? <Chip tone="red">Turned off</Chip> : user.verified ? <Chip tone="green">OK</Chip> : <Chip tone="orange">Not verified</Chip>}</td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
