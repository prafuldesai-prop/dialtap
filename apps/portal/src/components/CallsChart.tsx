"use client";
import { useState } from "react";
import { SegmentedControl } from "@radix-ui/themes";

export interface DayCalls { day: string; label: string; short: string; calls: number; connected: number }

/** Calls per day, one series (brand green, validated in light and dark). Hover or focus a column for the
 *  connected count; the table view carries every number. */
export function CallsChart({ days }: { days: DayCalls[] }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(4, ...days.map((d) => d.calls));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const ticks = [0, 1, 2, 3, 4].map((i) => i * step);
  const peak = days.reduce((b, d, i) => (d.calls > days[b].calls ? i : b), 0);
  const last = days.length - 1;
  const total = days.reduce((s, d) => s + d.calls, 0);

  return (
    <section className="panel" aria-labelledby="calls-chart-title">
      <div className="panel-head">
        <div>
          <div className="panel-title" id="calls-chart-title">Calls, last {days.length} days</div>
          <div className="chart-sub tabular">{total} calls, {days.reduce((s, d) => s + d.connected, 0)} connected</div>
        </div>
        <SegmentedControl.Root size="1" value={view} onValueChange={(v) => setView(v as "chart" | "table")} aria-label="Show as">
          <SegmentedControl.Item value="chart">Chart</SegmentedControl.Item>
          <SegmentedControl.Item value="table">Table</SegmentedControl.Item>
        </SegmentedControl.Root>
      </div>
      {view === "table" ? (
        <div className="chart-table">
          <table>
            <thead><tr><th scope="col">Day</th><th scope="col">Calls</th><th scope="col">Connected</th></tr></thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.day}><th scope="row">{d.label}</th><td className="tabular">{d.calls}</td><td className="tabular">{d.connected}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart" role="group" aria-label={`Calls per day, last ${days.length} days`}>
          <div className="chart-axis" aria-hidden>
            {[...ticks].reverse().map((t) => <span key={t} className="tabular">{t}</span>)}
          </div>
          <div className="chart-plot">
            {ticks.map((t) => <div key={t} className="chart-grid" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden />)}
            <div className="chart-cols">
              {days.map((d, i) => {
                const h = (d.calls / top) * 100;
                const showLabel = d.calls > 0 && (i === peak || i === last);
                return (
                  <div key={d.day} className="chart-col" tabIndex={0}
                    aria-label={`${d.label}: ${d.calls} calls, ${d.connected} connected`}
                    onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                    <div className="chart-bar-wrap">
                      {showLabel && <span className="chart-cap tabular" style={{ bottom: `calc(${h}% + 4px)` }}>{d.calls}</span>}
                      <div className={`chart-bar${hover === i ? " on" : ""}`} style={{ height: d.calls ? `max(${h}%, 3px)` : 0 }} />
                    </div>
                    <span className={`chart-x${i === last ? " today" : ""}`} aria-hidden>{i === last ? "Today" : d.short}</span>
                    {hover === i && (
                      <div className="chart-tip" role="tooltip" style={{ bottom: `calc(${Math.min(h, 88)}% + 30px)` }}>
                        <b>{d.label}</b>
                        <span className="tabular"><i className="chart-swatch" />{d.calls} calls</span>
                        <span className="tabular" style={{ color: "var(--gray-11)" }}>{d.connected} connected</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
