import { writeFileSync } from "node:fs";

const source = `const KEY = Symbol.for("shipsite.funnel.installed");
export const eventAliases = Object.freeze({});
export function installShipsiteFunnel(track, mayReport = () => true) {
  if (typeof document === "undefined") return;
  if (window[KEY]) return window[KEY];
  const shown = new WeakSet();
  const props = (el) => {
    const value = { placement: el.dataset.placement || "card" };
    for (const key of ["product", "shipsiteMoment", "shipsiteOffer", "variant", "experiment"]) {
      if (el.dataset[key]) value[key] = el.dataset[key];
    }
    return value;
  };
  const onClick = (event) => {
    const el = event.target instanceof Element ? event.target.closest("[data-shipsite-cta]") : null;
    if (el && mayReport()) track("cta_click", props(el));
  };
  document.addEventListener("click", onClick, true);
  const reveal = (el) => {
    if (shown.has(el) || !mayReport()) return;
    shown.add(el);
    track("paywall_shown", props(el));
  };
  const scan = () => document.querySelectorAll("[data-shipsite-paywall]").forEach(reveal);
  const observer = new MutationObserver(scan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();
  window[KEY] = true;
  return () => {
    document.removeEventListener("click", onClick, true);
    observer.disconnect();
    delete window[KEY];
  };
}
`;
writeFileSync(new URL("../lib/shipsite-funnel.js", import.meta.url), source);
