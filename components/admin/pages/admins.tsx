"use client";

import { useState } from "react";
import { History, Plus, ShieldCheck, Users } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Avatar, Button, Card, Chip, Empty, Loading, PageTitle, Row } from "@/components/admin/admin-ui";
import { dayOf, timeOf } from "@/components/admin/admin-words";
import type { AdminAdmins } from "@/lib/admin-types";

const URL = "/api/admin/admins";

// Who can open the back end. Adding or removing someone is only for a master, and counts from the next thing that person does.
export function AdminsPage() {
  const { act, ask, busy, isMaster } = useAdmin();
  const { data, error } = useAdminData<AdminAdmins>(URL);
  const [email, setEmail] = useState("");
  if (!data) return <Loading url={URL} error={error} />;
  return (
    <>
      <PageTitle title="Admins" detail="Who can open this back end" />
      <div className="bo-two">
        <div className="bo-stack">
          <Card icon={ShieldCheck} title="Masters" detail="From your master list file. They can't be changed here">
            {data.masters.map((master) => (
              <Row key={master.email} lead={<Avatar name={master.name} email={master.email} />} title={master.name} detail={master.name === master.email ? "Hasn't signed up yet" : master.email}>
                <Chip tone="purple">Master</Chip>
              </Row>
            ))}
          </Card>
          <Card icon={Users} title="Admins" detail={isMaster ? "Add someone by the email they use for CutSmart" : "Only a master can add or remove admins"}>
            {isMaster ? (
              <form
                className="bo-inline"
                style={{ marginBottom: 6 }}
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (email.trim() && (await act(URL, { action: "add", email }, true))) setEmail("");
                }}
              >
                <input
                  className="bo-f cs-glass-field"
                  style={{ flex: "1 1 200px" }}
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@company.co.nz"
                  aria-label="Email to add"
                  autoComplete="off"
                />
                <Button submit look="main" icon={Plus} disabled={busy || !email.trim()}>
                  Add admin
                </Button>
              </form>
            ) : null}
            {data.admins.length ? (
              data.admins.map((admin) => (
                <Row key={admin.uid} lead={<Avatar name={admin.name} email={admin.email} />} title={admin.name} detail={`${admin.email}, added ${dayOf(admin.addedAtIso)}${admin.addedByName ? ` by ${admin.addedByName}` : ""}`}>
                  {isMaster ? (
                    <Button
                      look="red"
                      disabled={busy}
                      onClick={async (event) => {
                        const sure = await ask(
                          { title: "Remove this admin", message: `${admin.name} loses the back end straight away. Their normal CutSmart account stays as it is.`, confirm: "Remove", stop: true },
                          event,
                        );
                        if (sure) void act(URL, { action: "remove", uid: admin.uid }, true);
                      }}
                    >
                      Remove
                    </Button>
                  ) : null}
                </Row>
              ))
            ) : (
              <Empty>No admins yet.</Empty>
            )}
          </Card>
        </div>
        <Card icon={History} title="What admins have done" detail="Kept for good, and nobody can delete it">
          {data.log.length ? data.log.map((row) => <Row key={row.id} title={row.text} detail={`${row.byName}, ${dayOf(row.atIso)} at ${timeOf(row.atIso)}`} />) : <Empty>Nothing yet.</Empty>}
        </Card>
      </div>
    </>
  );
}
