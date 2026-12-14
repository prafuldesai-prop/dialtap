import { CaretRight } from "@phosphor-icons/react/dist/ssr";

/** Sticky page bar: where you are (crumb segments split on " / ") and the jump-to search. */
export function Topbar({ crumb, right }: { crumb: string; right?: React.ReactNode }) {
  const parts = crumb.split(" / ");
  return (
    <header className="topbar">
      <nav className="crumbs" aria-label="Breadcrumb">
        {parts.map((p, i) => (
          <span key={i} style={{ display: "contents" }}>
            {i > 0 && <CaretRight size={12} weight="bold" aria-hidden />}
            {i === parts.length - 1 ? <b aria-current="page">{p}</b> : <span>{p}</span>}
          </span>
        ))}
      </nav>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {right}
      </div>
    </header>
  );
}
