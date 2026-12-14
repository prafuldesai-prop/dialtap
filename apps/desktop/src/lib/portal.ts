/** The DialTap web portal: everything beyond the live call (leads, follow-ups, history) lives there. */
import { invoke } from "./bridge";
import { PORTAL } from "./cloud";

export const PORTAL_WEB = PORTAL || "https://dialtap-product-propelius.vercel.app";

/** Opens a portal page (e.g. "/leads") in the default browser. */
export function openPortal(path = "/dashboard") {
  const url = `${PORTAL_WEB}${path.startsWith("/") ? path : `/${path}`}`;
  invoke("open_url", { url }).catch(() => window.open(url, "_blank", "noopener"));
}

export const portalHost = PORTAL_WEB.replace(/^https?:\/\//, "");
