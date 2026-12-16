"use client";

import { useEffect, useState } from "react";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { ResultsCounter } from "@/components/ResultsCounter";
import { PageTable, RichText, type NativePageProps } from "./PageParts";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageCta, PageSection } from "@/lib/content";

type PlanItem = NonNullable<PageSection["items"]>[number];

function PlanCard({ plan, cta, recommended }: { plan: PlanItem; cta?: PageCta; annual: boolean; recommended: boolean }) {
  const strings = uiStringsFor("en").pricing;
  const checkout = cta?.action === "checkout" && cta.product;
  const monthlyPrice = plan.body.match(/^\$(\d+(?:\.\d+)?)(?:\/month)?/i)?.[1] ?? "0";
  const annualCharge = plan.body.match(/billed \$(\d+(?:\.\d+)) yearly/i)?.[1];
  const saving = plan.body.match(/save (\d+)%/i)?.[1];
  const detail = plan.body.replace(/^\$\d+(?:\.\d+)?(?:\/month)?(?:, billed \$[\d.]+ yearly(?:; save \d+%)?)?\.\s+/i, "");
  const [name, use] = plan.title.split(" — ");
  return <article className={`pricing-card ${recommended ? "pricing-card--recommended" : ""}`} data-shipsite-plan={cta?.product ?? "free"}>
    <div className="pricing-card-heading"><h3>{name}</h3>{recommended ? <span className="plan-badge">{strings.recommended}</span> : null}</div>
    <p className="plan-price"><span>${monthlyPrice}</span>{monthlyPrice !== "0" ? <small>{strings.perMonth}</small> : null}</p>
    <p className="plan-billing">{annualCharge ? <>{strings.billedYearly.replace("{amount}", annualCharge)}{saving ? <> · {strings.save}</> : null}</> : monthlyPrice === "0" ? strings.noCharge : plan.cadence || "Billed monthly"}</p>
    <p className="plan-description">{use ? <strong>{use.replace(/^Recommended /, "").replace(/^for /,"For ")}</strong> : null}{detail}</p>
    {checkout ? <a className="button button-primary" style={{ width: "100%" }} href={`/api/pay/checkout?plan=${cta.product}`} data-shipsite-checkout data-product={cta.product} data-shipsite-cta data-shipsite-moment="page" data-shipsite-offer={cta.product}>{cta.label}</a> : <a className="button button-secondary" href="/#tool">{cta?.label ?? "Use the free tool"}</a>}
  </article>;
}

export function PricingPage({ content, config, route }: NativePageProps) {
  const [annual, setAnnual] = useState(false);
  const [notice, setNotice] = useState("");
  const strings = uiStringsFor("en").pricing;
  const [plans, comparison, faq, trust] = content.sections;
  const items = plans.items ?? [];
  const monthlyItems = [items[0], items[1], items[3]].filter(Boolean);
  const annualItems = [items[0], items[2], items[4]].filter(Boolean);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    const billing = params.get("billing");
    const signIn = params.get("sign_in");
    const messages: Record<string, string> = {
      success: "Payment confirmed. Your paid plan is now active; manage or cancel it below.",
      cancelled: "Checkout was cancelled. No payment was taken; choose a plan whenever you are ready.",
      payment_not_configured: "Checkout is not connected yet. No payment was taken. The free tool remains available.",
      checkout_failed: "The payment service could not start checkout. No payment was taken. Please try again or return later.",
      invalid_plan: "That plan is not available. Choose one of the plans below.",
      return_failed: "We could not confirm the payment yet. Check Manage subscription before trying again; do not pay twice.",
      no_subscription: "There is no paid subscription on this account yet. Choose a plan below, or use the free tool.",
      portal_failed: "The billing portal is temporarily unavailable. Please try again; your plan has not been changed.",
      not_configured: "Google sign-in is not connected yet. You can still use the free barcode tool.",
    };
    setNotice((checkout && messages[checkout]) || (billing && messages[billing]) || (signIn && messages[signIn]) || "");
  }, []);

  const renderPlans = (list: PlanItem[], yearlyView: boolean) => list.map((plan) => {
    const title = plan.title.toLowerCase();
    const tier = title.startsWith("team") ? "team" : title.startsWith("pro") ? "pro" : "free";
    const cta = tier === "free" ? content.ctas[0] : content.ctas.find((entry) => entry.product === `${tier}${yearlyView ? "-annual" : ""}`);
    return <PlanCard key={`${plan.title}-${yearlyView}`} plan={plan} cta={cta} annual={yearlyView} recommended={tier === "pro"} />;
  });
  return <><SiteHeader config={config} route={route.path} />
    <main id="main-content" className="inner-page pricing-page">
      <header className="inner-hero pricing-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text="Start free. Choose Pro for larger batches or Team for shared work." /><ResultsCounter />
        <div className="billing-toggle" role="group" aria-label="Billing period"><button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>{strings.monthly}</button><button type="button" aria-pressed={annual} onClick={() => setAnnual(true)}>{strings.yearly}</button></div>
        {notice ? <p role="status" className="checkout-notice">{notice} <a href="/#tool">Use the free tool</a></p> : null}
      </div></header>
      <section id={plans.id} className="pricing-plans"><div className="site-container"><h2 className="sr-only">{plans.title}</h2>
        <div className="pricing-grid" data-billing="month" hidden={annual} inert={annual}>{renderPlans(monthlyItems, false)}</div>
        <div className="pricing-grid" data-billing="year" hidden={!annual} inert={!annual}>{renderPlans(annualItems, true)}</div>
        <p className="plan-trust-line">Cancel anytime in the billing portal. Read the <a className="text-link" href="/refund/">refund policy</a>.</p>
        <RichText className="pricing-intro" text={plans.body} />
      </div></section>
      <section id={comparison.id} className="page-section comparison-section"><div className="site-container"><h2>{comparison.title}</h2><RichText text={comparison.body} /><PageTable section={comparison} /></div></section>
      <section id={faq.id} className="page-section"><div className="site-container faq-layout"><div><h2>{faq.title}</h2><RichText text={faq.body} /></div><div className="faq-list">{content.faq?.map((item) => <details key={item.question}><summary>{item.question}</summary><RichText text={item.answer} /></details>)}</div></div></section>
      <section id={trust.id} className="checkout-trust"><div className="site-container"><h2>{trust.title}</h2><RichText text={trust.body} /><a className="text-link" href="/refund/">Read the refund policy</a><p className="billing-manage"><a className="button button-secondary" href="/api/pay/portal" data-shipsite-billing-portal data-shipsite-cta data-shipsite-moment="page">Manage subscription</a><span> · cancel or change your plan any time from the billing portal.</span></p></div></section>
    </main><SiteFooter config={config} route={route.path} /></>;
}
