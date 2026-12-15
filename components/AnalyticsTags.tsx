"use client";

import { useEffect } from "react";
import { siteConfig } from "../lib/site-config";

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
};

/** Load only the measurement services the owner configured for production. */
export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;

    const tags = siteConfig.analyticsTags;
    if (!tags) return;

    const analyticsWindow = window as AnalyticsWindow;
    const appendScript = (src: string, configure?: (script: HTMLScriptElement) => void) => {
      if (document.head.querySelector(`script[src="${src}"]`)) return;
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      configure?.(script);
      document.head.appendChild(script);
    };

    if (tags.ga4) {
      analyticsWindow.dataLayer = analyticsWindow.dataLayer || [];
      analyticsWindow.gtag = function () {
        analyticsWindow.dataLayer?.push(arguments);
      };
      analyticsWindow.gtag("js", new Date());
      analyticsWindow.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    if (tags.clarity) {
      analyticsWindow.clarity = analyticsWindow.clarity || function () {
        analyticsWindow.clarity!.q = analyticsWindow.clarity!.q || [];
        analyticsWindow.clarity!.q.push(arguments);
      };
      appendScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    if (tags.gtm) {
      analyticsWindow.dataLayer = analyticsWindow.dataLayer || [];
      analyticsWindow.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    if (tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", (script) => {
        script.setAttribute("data-cf-beacon", JSON.stringify({ token: tags.cloudflare }));
      });
    }

    if (tags.plausible?.src && tags.plausible.domain) {
      appendScript(tags.plausible.src, (script) => {
        script.defer = true;
        script.setAttribute("data-domain", tags.plausible!.domain);
      });
    }
  }, []);

  return null;
}
