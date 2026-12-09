import { useState } from "react";
import { MagnifyingGlass, WarningCircle, CheckCircle, X } from "@phosphor-icons/react";
import { normalizeServer } from "../lib/api";
import { findServer, loadIdentity, probe, type Health } from "../lib/discover";

interface Props {
  current: string;
  /** Why it opened: the server stopped answering (true) or the rep opened it (false). */
  lost: boolean;
  onUse: (server: string, health: Health) => void;
  onClose: () => void;
}

/** Change the DialTip server address, or search the office network for it. */
export function ServerDialog({ current, lost, onUse, onClose }: Props) {
  const [addr, setAddr] = useState(current.replace(/^https?:\/\//, "").replace(/:8000$/, ""));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = loadIdentity();

  const search = async () => {
    setError(null);
    setBusy("Searching");
    const found = await findServer(current, setBusy);
    setBusy(null);
    if (found) onUse(found.server, found.health);
    else setError("No DialTip server found on this network. Check the office PC is on and DialTip is started, then try again, or type its address.");
  };

  const useTyped = async () => {
    setError(null);
    let base: string;
    try { base = normalizeServer(addr); } catch { setError("That address does not look right. Example: 192.168.0.15"); return; }
    setBusy("Checking");
    const h = await probe(base, 4000);
    setBusy(null);
    if (!h) { setError(`No DialTip server answers at ${base}.`); return; }
    if (id && h.server_id !== id.server_id) {
      setError("That is a different DialTip server. Sign out and sign in there instead.");
      return;
    }
    onUse(base, h);
  };

  return (
    <div className="modal-scrim" role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="srv-title">
        <button className="icon-btn modal-x" aria-label="Close" onClick={onClose}><X size={16} /></button>
        <h2 id="srv-title" className="srv-title">
          {lost ? <><WarningCircle size={20} className="neg-text" /> Can't reach the DialTip server</> : "Server address"}
        </h2>
        <p className="muted">
          {lost
            ? "The office PC may have a new Wi-Fi address. DialTip can search the network for it."
            : "The office PC that runs DialTip. If its address changed, search for it or type the new one."}
        </p>
        <p className="small muted">Last address: <span className="mono">{current || "none"}</span>{id?.hostname && <> · PC name <span className="mono">{id.hostname}</span></>}</p>

        <button className="primary block" disabled={!!busy} onClick={search}>
          <MagnifyingGlass size={17} /> {busy ?? "Search the office network"}
        </button>

        <div className="or"><span>or type it</span></div>
        <div className="row">
          <input className="srv-input" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="192.168.0.15" />
          <button className="ghost" disabled={!!busy || !addr.trim()} onClick={useTyped}><CheckCircle size={16} /> Use</button>
        </div>
        {error && <p className="error small" role="alert"><WarningCircle size={15} /> {error}</p>}
      </div>
    </div>
  );
}
