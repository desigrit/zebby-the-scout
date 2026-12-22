import { z } from "zod";

const address = z.string().trim().max(254).email();
export const smtpSchema = z.object({
  from: address,
  host: z.string().trim().toLowerCase().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
  port: z.union([z.literal(465), z.literal(587)]),
  username: z.string().trim().min(1).max(254).regex(/^[^\r\n\0]+$/),
}).strict();
export const scheduleSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(["weekdays", "daily", "weekly", "custom"]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  email: address,
  smtp: smtpSchema,
}).strict().refine(value => new Set(value.days).size === value.days.length &&
  (value.frequency !== "weekly" || value.days.length === 1));

export type BoardSchedule = z.infer<typeof scheduleSchema>;
export const defaultSchedule: BoardSchedule = { enabled: false, frequency: "weekdays", time: "11:00", days: [1, 2, 3, 4, 5], email: "",
  smtp: { from: "", host: "", port: 587, username: "" } };
export type DigestListing = { company: string; title: string; location: string; url: string };
export type BoardDigest = { id: string; date: string; checked: number; listings: DigestListing[] };
export type ScheduleStatus = {
  schedule: BoardSchedule; verified: boolean; next: number | null; running: boolean; notice: string; error: string;
};

const weekdays = [1, 2, 3, 4, 5];
export function scheduledDays(schedule: BoardSchedule) {
  return schedule.frequency === "weekdays" ? weekdays : schedule.frequency === "daily" ? [...weekdays, 6, 0] : schedule.days;
}

export function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}

// Advance by calendar dates, including across a daylight saving transition. A
// repeated hour belongs to the same calendar day and can only run once.
export function nextBoardCheck(schedule: BoardSchedule, now: Date, lastRun = "") {
  if (!schedule.enabled) return null;
  const [hour, minute] = schedule.time.split(":").map(Number);
  const days = scheduledDays(schedule);
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
    if (date > now && localDate(date) !== lastRun && days.includes(date.getDay())) return date.getTime();
  }
  return null;
}

export function scheduleSummary(schedule: BoardSchedule) {
  const days = scheduledDays(schedule);
  const repeat = days.length === 7 ? "Every day" : weekdays.every(day => days.includes(day)) && days.length === 5
    ? "Weekdays" : days.map(day => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(", ");
  const [hour, minute] = schedule.time.split(":").map(Number);
  return repeat + " at " + new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour:"numeric", minute:"2-digit" });
}
