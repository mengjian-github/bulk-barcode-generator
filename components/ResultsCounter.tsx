"use client";

import { useEffect, useState } from "react";

// Truthful first-party counter: the real number of batches generated in the
// last 7 days, from the site's own event log. Zero stays zero.
export function ResultsCounter({ singular, plural, suffix }: { singular?: string; plural?: string; suffix?: string }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/_site/events?name=task_complete", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { batches_last_7_days?: number } | null) => { if (alive && data && typeof data.batches_last_7_days === "number") setCount(data.batches_last_7_days); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  if (count === null) return null;
  const noun = count === 1 ? (singular ?? "batch") : (plural ?? "batches");
  return (
    <p className="results-counter" data-testid="results-counter">
      {count > 0
        ? <>{count} {noun} generated in the last 7 days{suffix ? ` ${suffix}` : ""}.</>
        : <>0 {noun} generated in the last 7 days — be our first.</>}
    </p>
  );
}
