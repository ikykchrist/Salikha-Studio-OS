import { todayManila } from "./workflow-validation";

export function invoiceDueDate(eventDate?: string | null) {
  if (eventDate) return eventDate.slice(0, 10);
  const date = new Date(todayManila() + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}
