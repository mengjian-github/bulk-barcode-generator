import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { HomePage } from "./HomePage";
import { AboutPage } from "./AboutPage";
import { ContactPage } from "./ContactPage";
import { CookiesPage } from "./CookiesPage";
import { MethodologyPage } from "./MethodologyPage";
import { BooksBarcodePage } from "./BooksBarcodePage";
import { Code128BarcodePage } from "./Code128BarcodePage";
import { InventoryBarcodePage } from "./InventoryBarcodePage";
import { PricingPage } from "./PricingPage";
import { PrivacyPage } from "./PrivacyPage";
import { RefundPage } from "./RefundPage";
import { TermsPage } from "./TermsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/about/": AboutPage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/methodology/": MethodologyPage,
  "/barcode-creator-for-books/": BooksBarcodePage,
  "/barcode-generator-for-inventory/": InventoryBarcodePage,
  "/code-128-barcode-generator/": Code128BarcodePage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
};

