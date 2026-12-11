import { requireUser } from "../../../lib/auth";
import { getLocalPostgresPool } from "../../../lib/local-postgres";
import { uuid } from "../../../lib/workflow-validation";
import type { Preparation } from "../../../lib/booking-preparation";

export type BookingInvoice = {
  id: string; invoice_number: string; status: string; due_date: string | null;
  sent_at: string | null; email_sent_to: string | null;
};

export type BookingDetail = {
  invoice: BookingInvoice | null;
  canManageInvoices: boolean;
  event_name: string; status: string; event_date: string | null; event_end_date: string | null;
  start_time: string | null; end_time: string | null; venue: string | null; maps_url: string | null;
  client: string; phone: string | null; email: string | null; facebook_url: string | null;
  package_name: string | null; notes: string | null;
  addons: { name: string; price: string | number }[];
  transport_amount: string; addons_amount: string; discount_amount: string;
  total_amount: string; downpayment_amount: string; paid_amount: string; payment_status: string;
  preparation: Preparation | null;
};

export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const id = new URL(request.url).searchParams.get("id");
  if (!uuid(id)) return Response.json({ error: "Invalid booking ID." }, { status: 400 });
  try {
    const { rows } = await getLocalPostgresPool().query<BookingDetail>(`
      select b.event_name, b.status, b.event_date::text, b.event_end_date::text,
        b.start_time, b.end_time, b.venue, coalesce(nullif(b.maps_url,''), c.maps_url) as maps_url,
        c.display_name as client, c.phone, c.email, c.facebook_url, p.name as package_name, b.notes,
        coalesce(to_jsonb(b)->'addons_snapshot','[]'::jsonb) as addons,
        b.transport_amount, b.addons_amount, b.discount_amount, b.total_amount,
        b.downpayment_amount, b.paid_amount, b.payment_status, $2::boolean as "canManageInvoices",
        case when $2::boolean then (
          select json_build_object('id', i.id, 'invoice_number', i.invoice_number, 'status', i.status,
            'due_date', i.due_date, 'sent_at', i.sent_at, 'email_sent_to', i.email_sent_to)
          from public.invoices i where i.booking_id=b.id and i.status <> 'VOID'
          order by i.created_at desc limit 1
        ) end as invoice,
        case when $2::boolean then json_build_object(
          'layoutReady', b.preparation_layout_ready, 'venueReady', b.preparation_venue_ready,
          'suppliesPacked', b.preparation_supplies_packed, 'equipmentChecked', b.preparation_equipment_checked,
          'backdropColor', b.preparation_backdrop_color,
          'operatorName', coalesce((
            select string_agg(s.name, ', ' order by lower(s.name), s.id)
            from public.staff_event_assignments a join public.staff_members s on s.id=a.staff_id
            where a.booking_id=b.id and a.preparation_selected and a.scheduled
          ), b.preparation_operator_name)
        ) end as preparation
      from public.bookings b join public.clients c on c.id=b.client_id
      left join public.service_packages p on p.id=b.package_id
      where b.id=$1`, [id, auth.user.role === "ADMIN"]);
    if (!rows.length) return Response.json({ error: "Booking not found." }, { status: 404 });
    return Response.json(rows[0], { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "Could not load event details. Please retry." }, { status: 503 });
  }
}
