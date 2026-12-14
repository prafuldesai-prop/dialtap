"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, VisuallyHidden } from "@radix-ui/themes";
import { ArrowElbowDownLeft, MagnifyingGlass } from "@phosphor-icons/react";

export interface PaletteItem { href: string; label: string; group: string; icon: React.ReactNode }

const OPEN = "dialtap:palette";
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The "Search or jump to" button. Opens the palette mounted in the sidebar. */
export function SearchTrigger({ compact }: { compact?: boolean }) {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(isMac()), []);
  return (
    <button type="button" className="search-trigger" style={compact ? { width: 260, height: 32 } : undefined}
      onClick={() => window.dispatchEvent(new Event(OPEN))} aria-label="Search or jump to a page">
      <MagnifyingGlass size={15} aria-hidden />
      <span>Search or jump to</span>
      <kbd className="kbd">{mac ? "⌘" : "Ctrl"} K</kbd>
    </button>
  );
}

export function CommandPalette({ items }: { items: PaletteItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(OPEN, onOpen); };
  }, []);
  useEffect(() => { if (!open) { setQ(""); setActive(0); } }, [open]);

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    const pages = items.filter((i) => !t || i.label.toLowerCase().includes(t) || i.group.toLowerCase().includes(t));
    const search: PaletteItem[] = t
      ? [{ href: `/leads?q=${encodeURIComponent(q.trim())}`, label: `Search leads for "${q.trim()}"`, group: "Search", icon: <MagnifyingGlass size={16} /> }]
      : [];
    return [...pages, ...search];
  }, [items, q]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (i: number) => {
    const r = results[i];
    if (!r) return;
    setOpen(false);
    router.push(r.href);
  };

  let lastGroup = "";
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Content maxWidth="560px" className="palette" aria-describedby={undefined} style={{ padding: 0, alignSelf: "start", marginTop: "14vh" }}>
        <VisuallyHidden><Dialog.Title>Search or jump to</Dialog.Title></VisuallyHidden>
        <div className="palette-input">
          <MagnifyingGlass size={18} aria-hidden />
          <input
            autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a page, or a lead's name, phone or company"
            aria-label="Search" aria-controls="palette-list" aria-activedescendant={results[active] ? `pal-${active}` : undefined} role="combobox" aria-expanded
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); go(active); }
            }}
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {results.length === 0 && <p className="palette-empty">Nothing matches.</p>}
          {results.map((r, i) => {
            const head = r.group !== lastGroup ? (lastGroup = r.group) : null;
            return (
              <div key={r.href + i}>
                {head && <div className="palette-group">{head}</div>}
                <div id={`pal-${i}`} data-index={i} role="option" aria-selected={i === active} className="palette-item"
                  onMouseMove={() => setActive(i)} onClick={() => go(i)}>
                  <span className="palette-icon" aria-hidden>{r.icon}</span>
                  <span style={{ flex: 1 }}>{r.label}</span>
                  {i === active && <ArrowElbowDownLeft size={14} aria-hidden />}
                </div>
              </div>
            );
          })}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
