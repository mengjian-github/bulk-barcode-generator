"use client";

import { useState } from "react";
import { uiStringsFor } from "@/lib/ui-strings";

export function ContactForm() {
  const strings = uiStringsFor("en").contact;
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true); setStatus(strings.sending);
    try {
      const response = await fetch("/api/_site/contact", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ name: data.get("name"), email: data.get("email"), message: data.get("message"), website: data.get("website") }) });
      const result = await response.json() as { stored?: boolean };
      if (!response.ok || !result.stored) throw new Error("not stored");
      setStatus(strings.sent); form.reset();
    } catch { setStatus(strings.failed); }
    finally { setPending(false); }
  }
  return <form className="contact-form" data-shipsite-contact onSubmit={submit}>
    <div className="contact-field"><label htmlFor="contact-name">{strings.name}</label><input id="contact-name" name="name" type="text" autoComplete="name" /></div>
    <div className="contact-field"><label htmlFor="contact-email">{strings.email}</label><input id="contact-email" name="email" type="email" autoComplete="email" required /></div>
    <div className="contact-field contact-message"><label htmlFor="contact-message">{strings.message}</label><textarea id="contact-message" name="message" rows={7} minLength={20} maxLength={6000} required /></div>
    <div className="contact-honeypot" aria-hidden="true"><label htmlFor="contact-website">Website</label><input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" /></div>
    <button className="button button-primary" type="submit" aria-busy={pending} disabled={pending}>{pending ? strings.sending : strings.submit}</button>
    <p data-shipsite-status role="status" aria-live="polite">{status}</p>
  </form>;
}
