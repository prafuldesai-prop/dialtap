"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-reads the page every few seconds while something is being worked on in the background (for up to a minute). */
export function RefreshWhile({ active, every = 3000 }: { active: boolean; every?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    const t = setInterval(() => { if (Date.now() - started > 60_000) clearInterval(t); else router.refresh(); }, every);
    return () => clearInterval(t);
  }, [active, every, router]);
  return null;
}
