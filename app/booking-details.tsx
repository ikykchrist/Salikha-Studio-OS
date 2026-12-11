"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, X } from "lucide-react";
import type { BookingDetail } from "./api/booking-details/route";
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

function Details({ data: b }: { data: BookingDetail }) {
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

export function BookingDetails({ id, onClose }: { id: string; onClose: () => void }) {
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
      {data ? <Details data={data} /> : error ? <div role="alert">{error} <button className="secondary-button" onClick={() => { setError(""); setRevision(n => n + 1); }}>Retry</button></div> : <p role="status">Loading event details…</p>}
    </div>
  </dialog>;
}
