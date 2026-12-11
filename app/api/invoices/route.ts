import { requireUser } from "../../../lib/auth";
import { uuid } from "../../../lib/workflow-validation";
import { invoiceSent } from "../../../lib/invoice-delivery";
import { getLocalPostgresPool } from "../../../lib/local-postgres";
import { invoiceEmailConfigured, invoiceEmailConnection } from "../../../lib/invoice-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const validDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export async function GET(request: Request) {
  const auth = await requireUser(request, true);
  if (auth.response) return auth.response;
  try {
    const pool = getLocalPostgresPool();
    if (new URL(request.url).searchParams.get("view") === "delivery") {
      const { rows } = await pool.query(`
        select booking_id, status, sent_at, email_sent_to from public.invoices
        where booking_id is not null and status <> 'VOID'`);
      const delivery = Object.fromEntries(rows.map(row => [row.booking_id, invoiceSent(row)]));
      return Response.json({ delivery }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const [invoiceResult, bookingResult, settingsResult] = await Promise.all([
      pool.query(`select i.*, i.issue_date::text as issue_date, i.due_date::text as due_date, c.display_name as client_name, c.email as client_email, b.paid_amount as booking_paid, b.event_name, b.event_date::text as event_date, b.start_time, b.end_time, b.venue, p.name as package_name from public.invoices i join public.clients c on c.id=i.client_id left join public.bookings b on b.id=i.booking_id left join public.service_packages p on p.id=b.package_id order by i.created_at desc`),
      pool.query(`select b.id,b.client_id,b.event_name,b.event_date::text as event_date,b.start_time,b.end_time,b.venue,b.total_amount,b.downpayment_amount,b.paid_amount,b.status,c.display_name as client_name,c.email as client_email,p.name as package_name from public.bookings b join public.clients c on c.id=b.client_id left join public.service_packages p on p.id=b.package_id where b.status in ('PENDING','CONFIRMED') and not exists (select 1 from public.invoices i where i.booking_id=b.id and i.status <> 'VOID') order by b.event_date,b.start_time nulls last limit 500`),
      pool.query("select s.logo_data_url, to_jsonb(s)->>'payment_qr_data_url' as payment_qr_data_url from public.invoice_settings s where s.id=true"),
    ]);
    const emailConnection = invoiceEmailConfigured() ? await invoiceEmailConnection() : undefined;
    return Response.json({ invoices: invoiceResult.rows, bookings: bookingResult.rows, logoDataUrl: settingsResult.rows[0]?.logo_data_url ?? null, paymentQrDataUrl: settingsResult.rows[0]?.payment_qr_data_url ?? null, emailReady: Boolean(emailConnection), emailSender: emailConnection?.account_email || null });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invoices could not be loaded." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const auth = await requireUser(request, true);
  if (auth.response) return auth.response;
  let body: { bookingId?: unknown; dueDate?: unknown; terms?: unknown };
  try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid request." }, { status: 400 }); }
  if (typeof body.bookingId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.bookingId) || !validDate(body.dueDate)) return Response.json({ error: "Select an active booking and a valid due date." }, { status: 400 });
  const terms = typeof body.terms === "string" ? body.terms.trim().slice(0, 1200) : "Payment is due by the date shown above. Please contact Salikha Studio for payment details.";
  const client = await getLocalPostgresPool().connect();
  try {
    await client.query("begin");
    const booking = await client.query(`select b.id,b.client_id,b.event_name,b.event_date::text as event_date,b.start_time,b.end_time,b.venue,b.total_amount,b.paid_amount,b.discount_amount,b.transport_amount,b.addons_amount,to_jsonb(b)->'addons_snapshot' as addons_snapshot,c.display_name as client_name,c.email as client_email,p.name as package_name from public.bookings b join public.clients c on c.id=b.client_id left join public.service_packages p on p.id=b.package_id where b.id=$1::uuid and b.status in ('PENDING','CONFIRMED') for update of b`, [body.bookingId]);
    if (!booking.rowCount) { await client.query("rollback"); return Response.json({ error: "That booking is no longer active. Refresh and choose an active booking." }, { status: 409 }); }
    const event = booking.rows[0];
    const duplicate = await client.query("select invoice_number from public.invoices where booking_id=$1::uuid and status <> 'VOID' limit 1", [body.bookingId]);
    if (duplicate.rowCount) { await client.query("rollback"); return Response.json({ error: `This booking already has invoice ${duplicate.rows[0].invoice_number}. Void that invoice before generating another.` }, { status: 409 }); }
    const total = Math.max(0, Number(event.total_amount || 0));
    const addons = Array.isArray(event.addons_snapshot) ? event.addons_snapshot as Array<{ name: string; price: number }> : [];
    const addonAmount = Math.max(0, Number(event.addons_amount || 0));
    const transportAmount = Math.max(0, Number(event.transport_amount || 0));
    const baseAmount = Math.round((total - addonAmount - transportAmount) * 100) / 100;
    const detailedLines = baseAmount >= 0 ? [
      { description: `${event.package_name || "Event photo service"} · ${event.event_name}`, quantity: 1, unitPrice: baseAmount },
      ...addons.map((addon) => ({ description: `Add-on: ${addon.name}`, quantity: 1, unitPrice: Number(addon.price) })),
      ...(addonAmount > 0 && !addons.length ? [{ description: "Add-ons", quantity: 1, unitPrice: addonAmount }] : []),
      ...(transportAmount > 0 ? [{ description: "Transportation", quantity: 1, unitPrice: transportAmount }] : []),
    ] : [];
    const lineItems = Math.round(detailedLines.reduce((sum, line) => sum + line.unitPrice, 0) * 100) === Math.round(total * 100)
      ? detailedLines
      : [{ description: `${event.package_name || "Event photo service"} · ${event.event_name}`, quantity: 1, unitPrice: total }];
    const bookingDetails = { eventName: event.event_name, packageName: event.package_name, eventDate: event.event_date, startTime: event.start_time, endTime: event.end_time, venue: event.venue };
    const created = await client.query(`insert into public.invoices(client_id,booking_id,due_date,status,line_items,booking_details,subtotal,total_amount,terms,created_by) values($1::uuid,$2::uuid,$3::date,'DRAFT',$4::jsonb,$5::jsonb,$6::numeric,$6::numeric,$7,$8::uuid) returning *, issue_date::text as issue_date, due_date::text as due_date`, [event.client_id, event.id, body.dueDate, JSON.stringify(lineItems), JSON.stringify(bookingDetails), total, terms, auth.user!.id]);
    await client.query("commit");
    return Response.json({ invoice: { ...created.rows[0], client_name: event.client_name, client_email: event.client_email, booking_paid: event.paid_amount } }, { status: 201 });
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (error && typeof error === "object" && "code" in error && error.code === "23505") return Response.json({ error: "An invoice was just created for this booking. Refresh the invoice list." }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : "Invoice could not be generated." }, { status: 500 });
  } finally { client.release(); }
}

export async function PATCH(request: Request) {
  const auth = await requireUser(request, true);
  if (auth.response) return auth.response;
  let body: { id?: unknown; status?: unknown; bookingId?: unknown; sent?: unknown };
  try { body = await request.json() as typeof body; } catch { return Response.json({ error: "Invalid request." }, { status: 400 }); }
  if (!uuid(body?.id)) return Response.json({ error: "Invalid invoice ID." }, { status: 400 });
  if (typeof body.sent === "boolean" && uuid(body.bookingId) && body.status === undefined) {
    try {
      // Serialize manual changes with the Gmail sender. Never erase a confirmed email delivery.
      const updated = await getLocalPostgresPool().query(`
        with locked as (select pg_advisory_xact_lock(hashtext($1::text)))
        update public.invoices i
        set status=case when $3::boolean then 'SENT' else 'DRAFT' end,
            sent_at=case when $3::boolean then coalesce(i.sent_at,now()) else null end, updated_at=now()
        from locked
        where i.id=$1::text::uuid and i.booking_id=$2::uuid and i.status in ('DRAFT','SENT')
          and i.email_sent_to is null
        returning i.id, i.invoice_number, i.status, i.due_date::text, i.sent_at, i.email_sent_to`,
        [body.id, body.bookingId, body.sent]);
      if (!updated.rowCount) return Response.json({ error: "Invoice changed or already emailed. Reopen event details to refresh." }, { status: 409 });
      return Response.json({ invoice: updated.rows[0] });
    } catch {
      return Response.json({ error: "Could not save invoice status. Please retry." }, { status: 503 });
    }
  }
  if (body.status !== "VOID") return Response.json({ error: "Invalid invoice update." }, { status: 400 });
  try {
    const result = await getLocalPostgresPool().query("update public.invoices set status='VOID',updated_at=now() where id=$1::uuid and status <> 'VOID' returning id,status", [body.id]);
    if (!result.rowCount) return Response.json({ error: "Invoice not found." }, { status: 404 });
    return Response.json({ invoice: result.rows[0] });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invoice could not be updated." }, { status: 500 }); }
}
