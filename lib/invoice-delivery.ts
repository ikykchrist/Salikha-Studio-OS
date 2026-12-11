export function invoiceSent(invoice: { status: string; sent_at: string | null; email_sent_to: string | null } | null) {
  return Boolean(invoice?.sent_at || invoice?.email_sent_to || invoice?.status === "SENT");
}
