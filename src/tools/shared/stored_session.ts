/**
 * A stored session's name and day part, read the way the app and the core read them.
 *
 * The same rules as the Pelaris backend's name reader and the app's day ordering; `__tests__/stored_session.test.ts` carries the
 * same name cases. The model or the athlete names a session; code never guesses.
 */

import type { TruthWeekSession } from "./training_truth.js";

/** Stand-ins our own code writes: not a name. */
const PLACEHOLDERS: readonly string[] = [
  "planned session", "workout", "session", "diary session", "planned diary session",
  "untitled session", "training session", "your session",
];

/** The program writer's stand-in. Not a name on a program row; typed by a person, it stays. */
const PROGRAM_PLACEHOLDERS: readonly string[] = [
  "swim session", "run session", "ride session", "strength session", "mobility session", "recovery session", "hybrid session",
];

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A plan session's name is its `focus`. A diary row's is `session_focus` when `title` is
 * "<program>: <focus>", otherwise its `title`, with the program prefix cut only on a
 * program row. Null when nothing stored is a name: the caller's fallback applies.
 */
export function sessionNameOf(doc: object | null | undefined): string | null {
  const d = (doc ?? {}) as Record<string, unknown>;
  const title = text(d.title);
  const focus = text(d.session_focus) || text(d.sessionFocus);
  const fromProgram = Boolean(text(d.origin_queue_id) || text(d.originQueueId));
  let name: string;
  if (!title) name = focus || text(d.focus);
  else if (focus && title.endsWith(`: ${focus}`)) name = focus;
  else if (fromProgram && title.includes(":")) name = title.slice(title.indexOf(":") + 1).trim();
  else name = title;
  const lower = name.toLowerCase();
  if (!name || PLACEHOLDERS.includes(lower)) return null;
  return (!title || fromProgram) && PROGRAM_PLACEHOLDERS.includes(lower) ? null : name;
}

export type TimeOfDay = "morning" | "afternoon" | "evening";

export function timeOfDayOf(value: unknown): TimeOfDay | undefined {
  return value === "morning" || value === "afternoon" || value === "evening" ? value : undefined;
}

/**
 * A rowing pace as rowers read it, "2:12/500m", from stored metres and seconds. Null when
 * either is missing. The same in both unit systems, as in the app.
 */
export function rowingPaceOf(metres: unknown, seconds: unknown): string | null {
  if (typeof metres !== "number" || typeof seconds !== "number" || !(metres > 0) || !(seconds > 0)) return null;
  const per500 = Math.round(seconds / (metres / 500));
  return `${Math.floor(per500 / 60)}:${String(per500 % 60).padStart(2, "0")}/500m`;
}

/** A session with no day part sits after a morning one. */
const DAY_PART_RANK: Record<TimeOfDay, number> = { morning: 0, afternoon: 2, evening: 3 };

/** Each day's own sessions read morning, afternoon, evening; ties and the days keep their order. */
export function inDayOrder<T>(items: T[], dayOf: (item: T) => unknown, timeOf: (item: T) => unknown): T[] {
  const rank = (item: T): number => {
    const part = timeOfDayOf(timeOf(item));
    return part ? DAY_PART_RANK[part] : 1;
  };
  const days = new Map<unknown, T[]>();
  for (const item of items) {
    const day = dayOf(item);
    const list = days.get(day);
    if (list) list.push(item);
    else days.set(day, [item]);
  }
  return [...days.values()].flatMap((list) => list.sort((a, b) => rank(a) - rank(b)));
}

/**
 * The truth's week sessions with the stored name as `focus`, the day part from the plan
 * document (the truth does not send it) and a two-a-day in day order.
 */
export function weekSessionsAsStored(sessions: TruthWeekSession[], planRows: unknown): TruthWeekSession[] {
  const parts = new Map<unknown, TimeOfDay | undefined>(
    (Array.isArray(planRows) ? (planRows as Record<string, unknown>[]) : []).map((r) => [r.id, timeOfDayOf(r.time_of_day)]),
  );
  const named = sessions.map((s) => {
    const timeOfDay = s.sessionId != null ? parts.get(s.sessionId) : undefined;
    return { ...s, focus: sessionNameOf({ focus: s.focus }), ...(timeOfDay ? { timeOfDay } : {}) };
  });
  return inDayOrder(named, (s) => s.scheduledDate?.slice(0, 10) ?? null, (s) => s.timeOfDay);
}
