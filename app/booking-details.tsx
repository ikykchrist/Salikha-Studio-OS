"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, X } from "lucide-react";
import type { BookingDetail, BookingInvoice } from "./api/booking-details/route";
import { invoiceDueDate } from "../lib/invoice-due-date";
import { invoiceSent } from "../lib/invoice-delivery";
import { preparationProgress, type Preparation } from "../lib/booking-preparation";
import { formatManilaDate, formatManilaTime } from "../lib/manila-datetime";
import { money } from "../lib/workflow-validation";
import { StatusBadge } from "./status-badge";
import styles from "./booking-details.module.css";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

function PreparationSummary({ value }: { value: Preparation }) {
  const count = preparationProgress(value);
  const items = [
    ["Layout ready", value.layoutReady], ["Venue ready", value.venueReady],
    ["Supplies packed", value.suppliesPacked], ["Equipment checked", value.equipmentChecked],
    ["Backdrop color", value.backdropColor?.trim()], ["Operators", value.operatorName?.trim()],
  ] as const;
  return <section>
    <div className={styles.line}><h3>Preparation</h3>
      <StatusBadge status={count === 6 ? "READY" : "PENDING"} label={count === 6 ? "Ready for Deployment · 6/6" : `${count}/6 complete`} />
    </div>
    <ul className={styles.checks}>{items.map(([label, value]) => <li key={label}>
      {value ? <CheckCircle2 size={17} className="money-positive" aria-hidden /> : <Circle size={17} aria-hidden />}
      <div>{label}<strong>{typeof value === "string" && value ? value : value ? "Yes" : "Pending"}</strong></div>
    </li>)}</ul>
  </section>;
}

type InvoiceActions = { id: string; onOpenInvoice: (invoiceId: string) => void; onInvoiceSaved: () => void };

function EventInvoice({ id, data, onOpenInvoice, onInvoiceSaved }: InvoiceActions & { data: BookingDetail }) {
  const [invoice, setInvoice] = useState<BookingInvoice | null>(data.invoice);
  const [dueDate, setDueDate] = useState(() => invoiceDueDate(data.event_date));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = ["PENDING", "CONFIRMED"].includes(data.status);
  const sent = invoiceSent(invoice);
  const update = async (checked?: boolean) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/invoices", {
        method: invoice ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invoice ? { id: invoice.id, bookingId: id, sent: checked } : { bookingId: id, dueDate }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Invoice could not be saved.");
      setInvoice(result.invoice);
      onInvoiceSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invoice could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  return <section className={styles.invoice} aria-busy={busy}>
    <div className={styles.line}>
      <h3>Invoice</h3>
      <label><input type="checkbox" checked={sent} disabled={!invoice || busy || Boolean(invoice.email_sent_to) || !["DRAFT", "SENT"].includes(invoice.status)}
        onChange={e => void update(e.target.checked)} />Invoice sent</label>
    </div>
    {invoice ? <>
      <div className={styles.line}>
        <span aria-live="polite"><strong>{invoice.invoice_number}</strong>{invoice.due_date && ` · Due ${formatManilaDate(invoice.due_date)}`}</span>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => onOpenInvoice(invoice.id)}>View invoice</button>
      </div>
      <small role="status">{busy ? "Saving status…" : invoice.email_sent_to ? `Emailed to ${invoice.email_sent_to}` : sent ? "Marked as sent manually." : "Check after sending outside the app. This does not send an email."}</small>
    </> : active ? <form className={styles.line} onSubmit={e => { e.preventDefault(); void update(); }}>
      <label>Due date<input type="date" required value={dueDate} disabled={busy} onChange={e => setDueDate(e.target.value)} /></label>
      <button className="primary-button" type="submit" disabled={busy}>{busy ? "Generating…" : "Generate invoice"}</button>
    </form> : <small>No invoice. Only pending or confirmed bookings can be invoiced.</small>}
    {error && <div role="alert">{error}</div>}
  </section>;
}

function Details({ data: b, ...actions }: InvoiceActions & { data: BookingDetail }) {
  const balance = Math.round(Number(b.total_amount) * 100) - Math.round(Number(b.paid_amount) * 100);
  return <>
    <section>
      <div className={styles.line}><h3>Event & client</h3><StatusBadge status={b.status} /></div>
      <dl>
        <Field label="Event date">{b.event_date ? formatManilaDate(b.event_date) : "TBA"}{b.event_end_date && b.event_end_date !== b.event_date && ` – ${formatManilaDate(b.event_end_date)}`}</Field>
        <Field label="Time · Manila">{b.start_time ? formatManilaTime(b.start_time) : "TBA"} – {b.end_time ? formatManilaTime(b.end_time) : "TBA"}</Field>
        <Field label="Venue">{b.venue || "TBA"} {b.maps_url && /^https?:\/\//i.test(b.maps_url) && <a href={b.maps_url} target="_blank" rel="noreferrer">Open map</a>}</Field>
        <Field label="Package">{b.package_name || "Custom service"}</Field>
        <Field label="Client">{b.client} {b.facebook_url && /^https?:\/\//i.test(b.facebook_url) && <a href={b.facebook_url} target="_blank" rel="noreferrer">Facebook</a>}</Field>
        <Field label="Contact">{[b.phone, b.email].filter(Boolean).join(" · ")}</Field>
      </dl>
    </section>
    {b.canManageInvoices && <EventInvoice {...actions} data={b} />}
    {b.preparation && <PreparationSummary value={b.preparation} />}
    <section>
      <div className={styles.line}><h3>Pricing & payments</h3><StatusBadge status={b.payment_status} /></div>
      <dl>
        <Field label="Add-ons">{money(Number(b.addons_amount))}
          {b.addons?.map((item, i) => <div key={i}>{item.name} · {money(Number(item.price))}</div>)}
        </Field>
        <Field label="Transport">{money(Number(b.transport_amount))}</Field>
        {Number(b.discount_amount) > 0 && <Field label="Discount">{money(Number(b.discount_amount))}</Field>}
        <Field label="Booking total">{money(Number(b.total_amount))}</Field>
        <Field label="Downpayment">{money(Number(b.downpayment_amount))}</Field>
        <Field label="Total paid">{money(Number(b.paid_amount))}</Field>
        <Field label={balance < 0 ? "Overpayment" : "Balance"}>{money(Math.abs(balance) / 100)}</Field>
      </dl>
    </section>
    <section><h3>Booking notes</h3><p>{b.notes || "No notes recorded."}</p></section>
  </>;
}

export function BookingDetails({ id, onClose, ...actions }: InvoiceActions & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<BookingDetail>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/booking-details?id=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        if (!controller.signal.aborted) setData(result);
      }).catch(cause => {
        if (!controller.signal.aborted) setError(cause.message || "Could not load event details.");
      });
    return () => controller.abort();
  }, [id, revision]);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="event-details-title" onClose={onClose}>
    <header className={styles.line}>
      <div><p className="eyebrow">Event details</p><h2 id="event-details-title">{data?.event_name || "Booking"}</h2></div>
      <button type="button" className="close-button" aria-label="Close event details" onClick={() => dialog.current?.close()}><X aria-hidden /></button>
    </header>
    <div className={styles.body}>
      {data ? <Details data={data} id={id} {...actions} /> : error ? <div role="alert">{error} <button className="secondary-button" onClick={() => { setError(""); setRevision(n => n + 1); }}>Retry</button></div> : <p role="status">Loading event details…</p>}
    </div>
  </dialog>;
}
