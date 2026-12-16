"use client";

import { useEffect } from "react";

// First-party visit beacon: records one anonymous "visit" event per browser
// session. No personal data — the row is an event name, the page path and a
// time; the count is aggregated on the Worker.
export function VisitBeacon() {
  useEffect(() => {
    try {
      if (sessionStorage.getItem("bbg-visit-sent") === "1") return;
      sessionStorage.setItem("bbg-visit-sent", "1");
    } catch { /* send anyway; the Worker also keys by its own sid */ }
    const body = JSON.stringify({ name: "visit", path: window.location.pathname, props: {} });
    try {
      navigator.sendBeacon("/api/_site/events", new Blob([body], { type: "application/json" }));
    } catch {
      void fetch("/api/_site/events", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  }, []);
  return null;
}
