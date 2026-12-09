"use client";

import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { patchJSON, postJSON, type Role, type User } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { refreshMeta, useData } from "@/lib/hooks";
import { getUser } from "@/lib/session";
import { Loading } from "@/components/ui";

export default function TeamPage() {
  const { data, error, reload } = useData<User[]>("/users");
  const [adding, setAdding] = useState(false);
  const me = getUser();
  const changed = () => {
    reload();
    refreshMeta().catch(() => {});
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Team</h1>
          <p className="sub">Reps sign in to the DialTip desktop app with the username and password you set here.</p>
        </div>
        {!adding && <button onClick={() => setAdding(true)}><Plus size={14} /> Add person</button>}
      </div>

      {adding && <AddUser onClose={() => setAdding(false)} onAdded={changed} />}

      {!data ? <Loading error={error} /> : (
        <section className="panel flush table-wrap">
          <table className="data">
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Added</th><th /></tr></thead>
            <tbody>
              {data.length === 0 && <tr><td colSpan={6} className="empty-row">No users</td></tr>}
              {data.map((u) => <UserRow key={u.id} u={u} isMe={u.id === me?.id} onChanged={changed} />)}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function UserRow({ u, isMe, onChanged }: { u: User; isMe: boolean; onChanged: () => void }) {
  const [resetting, setResetting] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const patch = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await patchJSON<User>(`/users/${u.id}`, body);
      setMsg({ ok: true, text: ok });
      setResetting(false);
      setPw("");
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr style={u.active ? undefined : { opacity: 0.6 }}>
      <td>{u.name}{isMe && <span className="muted"> (you)</span>}</td>
      <td className="mono">{u.username}</td>
      <td>{u.role === "admin" ? "Admin" : "Rep"}</td>
      <td>{u.active ? <span className="badge ok">active</span> : <span className="badge">switched off</span>}</td>
      <td className="muted">{fmtDateTime(u.created_at)}</td>
      <td>
        {resetting ? (
          <div className="row" style={{ gap: 6 }}>
            <input type="text" placeholder="New password (6+)" value={pw} onChange={(e) => setPw(e.target.value)} style={{ width: 170 }}
              autoComplete="new-password" />
            <button className="btn-sm" disabled={busy || pw.length < 6} onClick={() => patch({ password: pw }, "Password changed; signed out everywhere")}>Save</button>
            <button className="btn-ghost btn-sm" onClick={() => setResetting(false)}>Back</button>
          </div>
        ) : (
          <div className="row" style={{ gap: 6 }}>
            <button className="btn-ghost btn-sm" onClick={() => setResetting(true)}>Reset password</button>
            {!isMe && (
              <button className="btn-ghost btn-sm" disabled={busy}
                onClick={() => {
                  if (!u.active || window.confirm(`Switch off ${u.name}? They are signed out and cannot sign in until you switch them on.`))
                    patch({ active: !u.active }, u.active ? "Switched off" : "Switched on");
                }}>
                {u.active ? "Switch off" : "Switch on"}
              </button>
            )}
          </div>
        )}
        {msg && <div className={msg.ok ? "msg-ok" : "msg-err"} style={{ fontSize: 12, marginTop: 4 }}>{msg.text}</div>}
      </td>
    </tr>
  );
}

function AddUser({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("rep");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const u = await postJSON<User>("/users", { name, username, password, role });
      setMsg({ ok: true, text: `Added ${u.name}. They sign in as "${u.username}".` });
      setName("");
      setUsername("");
      setPassword("");
      onAdded();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-head"><h2>Add a person</h2><button className="btn-ghost btn-sm" onClick={onClose}>Close</button></div>
      <form onSubmit={submit}>
        <div className="form">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
          <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" /></label>
          <label>Password<input type="text" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6}
            autoComplete="new-password" placeholder="At least 6 characters" /></label>
          <label>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="rep">Rep</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        </div>
        <div className="actions">
          <button type="submit" disabled={busy}>{busy ? "Adding…" : "Add"}</button>
          {msg && <span className={msg.ok ? "msg-ok" : "msg-err"}>{msg.text}</span>}
        </div>
      </form>
    </section>
  );
}
