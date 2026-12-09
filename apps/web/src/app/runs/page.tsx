"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CALL_TYPES, fmtDate, fmtMs, getJSON, type Run } from "@/lib/api";

export default function RunsPage() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      getJSON<Run[]>("/runs").then(setRuns).catch((e) => setError(String(e)));
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  if (error) return <p className="err">Could not load runs: {error}</p>;
  if (!runs) return <p className="muted">Loading…</p>;

  return (
    <>
      <h1>Test matrix</h1>
      <p className="sub">Latest result per call type. Pass = both streams captured and separated, median latency under 1.5 s, no drops, no crash.</p>
      <section className="panel table-wrap" style={{ marginBottom: 20 }}>
        <table>
          <thead>
            <tr><th>#</th><th>Call type</th><th>Runs</th><th>Pass</th><th>Fail</th><th>Latest</th><th>Latest median latency</th></tr>
          </thead>
          <tbody>
            {Object.entries(CALL_TYPES).map(([n, name]) => {
              const rows = runs.filter((r) => r.call_type === Number(n));
              const latest = rows[0];
              return (
                <tr key={n}>
                  <td className="num">{n}</td>
                  <td>{name}</td>
                  <td className="num">{rows.length}</td>
                  <td className="num">{rows.filter((r) => r.verdict.result === "pass").length}</td>
                  <td className="num">{rows.filter((r) => r.verdict.result === "fail").length}</td>
                  <td>
                    {latest ? (
                      <Link href={`/runs/${latest.id}`}>
                        <span className={`pill ${latest.verdict.result}`}>{latest.verdict.result}</span>
                      </Link>
                    ) : <span className="muted">not run</span>}
                  </td>
                  <td className="num">{latest ? fmtMs(latest.latency_median_ms) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <h2>All runs</h2>
      <section className="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th><th>Status</th><th>#</th><th>Target</th><th>Capture</th><th>Phone</th>
              <th>Laptop / BT</th><th>Output</th><th>Rep</th><th>Cust</th><th>Clean</th>
              <th>Errors</th><th>Median</th><th>Worst</th><th>Drops</th><th>Reconn.</th>
              <th>CPU avg</th><th>Batt Δ</th><th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {runs.length === 0 && (
              <tr><td colSpan={19} className="muted">No runs yet. Start a capture in the desktop app.</td></tr>
            )}
            {runs.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/runs/${r.id}`}>{fmtDate(r.created_at)}</Link></td>
                <td><span className={`pill ${r.status}`}>{r.status}</span></td>
                <td className="num">{r.call_type ?? "—"}</td>
                <td>{r.target_app ?? "—"}</td>
                <td>{r.capture_mode ?? "—"}</td>
                <td>{[r.phone_model, r.phone_os].filter(Boolean).join(" ") || "—"}</td>
                <td>{[r.laptop, r.bt_chip].filter(Boolean).join(" / ") || "—"}</td>
                <td>{r.audio_output ?? "—"}</td>
                <td>{yn(r.rep_captured)}</td>
                <td>{yn(r.customer_captured)}</td>
                <td>{yn(r.clean_separation)}</td>
                <td className="num">{r.transcript_errors ?? "—"}</td>
                <td className="num">{fmtMs(r.latency_median_ms)}</td>
                <td className="num">{fmtMs(r.latency_worst_ms)}</td>
                <td className="num">{r.drops ?? 0}</td>
                <td className="num">{r.reconnects ?? 0}</td>
                <td className="num">{r.cpu_avg != null ? `${r.cpu_avg}%` : "—"}</td>
                <td className="num">
                  {r.battery_start != null && r.battery_end != null ? `${(r.battery_start - r.battery_end).toFixed(0)}%` : "—"}
                </td>
                <td title={r.verdict.reasons.join("; ")}>
                  <span className={`pill ${r.verdict.result}`}>{r.verdict.result}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

const yn = (v: number | null) => (v == null ? "—" : v ? "yes" : "no");
