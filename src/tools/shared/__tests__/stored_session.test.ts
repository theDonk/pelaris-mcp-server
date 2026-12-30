/**
 * One workout name and the day part, read the way the app and the core read them.
 * The name cases are a copy of the core's shared table. node:test, no network, no
 * Firestore. Synthetic data only.
 */
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { inDayOrder, rowingPaceOf, sessionNameOf } from "../stored_session.js";
import { shapeActiveProgram } from "../../user/get_active_program.js";
import { recentSessionOf } from "../../user/get_training_context.js";
import { registerGetSessionDetails } from "../../user/get_session_details.js";
import { buildWeekCardData } from "../../../cards/week_card.js";
import { captureLogs, openToolSession } from "../../user/__tests__/mcp_harness.js";
import type { TruthProgram, TruthWeekSession } from "../training_truth.js";

const NAME_CASES: [string, Record<string, unknown>, string | null][] = [
  ["queue session reads focus", { focus: "Upper Body Strength" }, "Upper Body Strength"],
  ["plan row", { title: "Base Block: Easy 5 km Run", session_focus: "Easy 5 km Run", origin_queue_id: "q1" }, "Easy 5 km Run"],
  ["program name with a colon", { title: "Hybrid: Swim and Strength: Swim Intervals", session_focus: "Swim Intervals", origin_queue_id: "q1" }, "Swim Intervals"],
  ["coach row with a description focus", { title: "Push Day", session_focus: "chest and shoulders" }, "Push Day"],
  ["coach title with a colon and no program", { title: "Brick: Bike and Run", session_focus: "aerobic" }, "Brick: Bike and Run"],
  ["split hybrid half keeps its own name", { title: "Base Block: Brick Day - Strength", session_focus: "Brick Day", origin_queue_id: "q1" }, "Brick Day - Strength"],
  ["skipped row without session_focus", { title: "Base Block: Long Ride", origin_queue_id: "q1" }, "Long Ride"],
  ["imported row keeps its title", { title: "Morning Surf" }, "Morning Surf"],
  ["only a focus", { session_focus: "Mobility Flow" }, "Mobility Flow"],
  ["placeholder title", { title: "Planned Session" }, null],
  ["placeholder focus under a program", { title: "Base Block: Workout", session_focus: "Workout", origin_queue_id: "q1" }, null],
  ["queue placeholder", { focus: "Session" }, null],
  ["nothing stored", {}, null],
  ["program writer's stand-in under a program", { title: "Base Block: Swim session", session_focus: "Swim session", origin_queue_id: "q1" }, null],
  ["the athlete's own words keep", { title: "Strength session" }, "Strength session"],
];

test("the name rule matches the core's case table", () => {
  for (const [name, doc, expected] of NAME_CASES) assert.equal(sessionNameOf(doc), expected, name);
});

test("a day reads morning, (no day part), afternoon, evening; the days stay where they were", () => {
  const rows = [
    { id: "a", d: "2026-12-07", t: "evening" }, { id: "b", d: "2026-12-07" }, { id: "c", d: "2026-12-07", t: "morning" },
    { id: "d", d: "2026-12-08", t: "afternoon" }, { id: "e", d: "2026-12-07", t: "afternoon" },
  ];
  assert.deepEqual(inDayOrder(rows, (r) => r.d, (r) => r.t).map((r) => r.id), ["c", "b", "e", "a", "d"]);
});

const week = (sessionId: string, focus: string, scheduledDate: string): TruthWeekSession =>
  ({ sessionId, focus, slotType: "swim", scheduledDate, isCompleted: false });

test("get_active_program and the week card: the stored name, the day part, a two-a-day in order", () => {
  const truth = {
    queueId: "q1", title: "Base Block", kind: "program", currentWeek: 1, phase: null, phases: [],
    completion: { sessionsTotal: 3, sessionsCompleted: 0, completionPercent: 0 },
    currentWeekSessions: [week("pm", "Easy Spin", "2026-12-07"), week("am", "Swim session", "2026-12-07")],
    nextWeekNumber: 2,
    nextWeekSessions: [week("n2", "Long Run", "2026-12-14"), week("n1", "Swim Intervals", "2026-12-14")],
  } as unknown as TruthProgram;
  const out = shapeActiveProgram(truth, {
    sessions: [
      { id: "pm", time_of_day: "evening" }, { id: "am", time_of_day: "morning" },
      { id: "n2", time_of_day: "afternoon" }, { id: "n1", time_of_day: "morning" },
    ],
  });
  const current = out.currentWeekSessions as Array<Record<string, unknown>>;
  assert.deepEqual(current.map((s) => [s.sessionId, s.focus, s.timeOfDay]), [["am", null, "morning"], ["pm", "Easy Spin", "evening"]]);
  assert.deepEqual((out.nextWeekSessions as Array<Record<string, unknown>>).map((s) => s.sessionId), ["n1", "n2"]);
  const card = buildWeekCardData({ today: "2026-12-07", programs: [{ ...out, weekStartsOn: "2026-12-07" }] }, null);
  // The placeholder name falls back to the card's own fallback.
  assert.deepEqual(card?.weeks[0]?.days[0]?.sessions.map((s) => s.label), ["swim", "Easy Spin"]);
});

test("a session with no stored day part carries none", () => {
  const truth = {
    queueId: "q1", title: "B", kind: "program", phase: null,
    completion: { sessionsTotal: 1, sessionsCompleted: 0, completionPercent: 0 },
    currentWeekSessions: [week("a", "Easy Spin", "2026-12-07")],
  } as unknown as TruthProgram;
  const current = shapeActiveProgram(truth, undefined).currentWeekSessions as Array<Record<string, unknown>>;
  assert.equal("timeOfDay" in current[0]!, false);
});

test("get_training_context recent sessions: the stored name and the stored type, never a type read off the title", () => {
  const queues = new Map([["q1", { sessions: [{ id: "s1", slot_type: "swim" }] }]]);
  const plan = recentSessionOf("d1", { title: "Base Block: CSS Set", session_focus: "CSS Set", origin_queue_id: "q1", origin_queue_session_id: "s1" }, queues);
  assert.equal(plan.title, "CSS Set");
  assert.equal(plan.sessionType, "swim");
  assert.equal(recentSessionOf("d2", { title: "Morning run", session_type: "mobility" }, queues).sessionType, "mobility");
  assert.equal(recentSessionOf("d3", { title: "Morning run" }, queues).sessionType, null);
  assert.equal(recentSessionOf("d4", { title: "Planned Session" }, queues).title, "Planned Session", "no name: the stored title stays");
});

test("get_session_details: the stored name and the day part of the plan session behind the row", async () => {
  const asked: unknown[] = [];
  const row = { title: "Base Block: CSS Set", session_focus: "CSS Set", origin_queue_id: "q1", origin_queue_session_id: "s1", scheduled_date: "2026-12-07" };
  const session = await openToolSession((server) =>
    registerGetSessionDetails(server, {
      diary: async (_profileId, sessionId) => ({ id: sessionId, exists: true, data: () => row }),
      planRows: async (_profileId, queueId) => { asked.push(queueId); return [{ id: "s1", time_of_day: "evening" }]; },
    }));
  try {
    const reply = (await captureLogs(() => session.call("get_session_details", { sessionId: "d1" }))).value;
    const body = JSON.parse(reply.text);
    assert.equal(body.title, "CSS Set");
    assert.equal(body.timeOfDay, "evening");
    assert.deepEqual(asked, ["q1"]);
  } finally {
    await session.close();
  }
});

test("get_session_details: a failed plan read never fails the session", async () => {
  const session = await openToolSession((server) =>
    registerGetSessionDetails(server, {
      diary: async (_profileId, sessionId) => ({ id: sessionId, exists: true, data: () => ({ title: "Surf", origin_queue_id: "q1", origin_queue_session_id: "s1" }) }),
      planRows: async () => { throw new Error("down"); },
    }));
  try {
    const reply = (await captureLogs(() => session.call("get_session_details", { sessionId: "d1" }))).value;
    assert.equal(reply.isError, false);
    assert.equal(JSON.parse(reply.text).timeOfDay, null);
  } finally {
    await session.close();
  }
});

/** Canonical SHA-256 of `test_fixtures/session_distance_cases.json` (equal to the core tool's test). */
const SESSION_DISTANCE_CASES_SHA256 = "cb2be9d542fab0eff474fc06a76fedc6bf55a89a0fcdd6e58b0de8d9743c1036";

test("get_session_details: the person's own distance, the same as the core tool returns", async () => {
  const raw = readFileSync(new URL("../../../../test_fixtures/session_distance_cases.json", import.meta.url), "utf8");
  const table = JSON.parse(raw) as {
    cases: Array<{ name: string; row: Record<string, unknown>; distanceMeters: number | null; durationMinutes: number | null }>;
  };
  assert.equal(createHash("sha256").update(JSON.stringify(table), "utf8").digest("hex"), SESSION_DISTANCE_CASES_SHA256,
    "the table changed: change the core tool's copy and both digests with it");
  for (const c of table.cases) {
    const session = await openToolSession((server) =>
      registerGetSessionDetails(server, {
        diary: async (_profileId, sessionId) => ({ id: sessionId, exists: true, data: () => c.row }),
        planRows: async () => [],
      }));
    try {
      const reply = (await captureLogs(() => session.call("get_session_details", { sessionId: "d1" }))).value;
      const body = JSON.parse(reply.text);
      assert.equal(body.distanceMeters, c.distanceMeters, c.name);
      assert.equal(body.durationMinutes, c.durationMinutes, c.name);
    } finally {
      await session.close();
    }
  }
});

/** Canonical SHA-256 of `test_fixtures/session_pace_cases.json` (equal to the core tool's test). */
const SESSION_PACE_CASES_SHA256 = "1131c4997bfe518db2b09454196b7fa8773888853d7a8e93e6adf8dcf4874ca1";

test("a rowing pace reads per 500 m, and a row's splits carry it", async () => {
  const raw = readFileSync(new URL("../../../../test_fixtures/session_pace_cases.json", import.meta.url), "utf8");
  const table = JSON.parse(raw) as {
    cases: Array<{ name: string; sport: string; distance_meters: number; seconds: number; metric: { value: string; unit: string } }>;
  };
  assert.equal(createHash("sha256").update(JSON.stringify(table), "utf8").digest("hex"), SESSION_PACE_CASES_SHA256,
    "the table changed: change the core's copy and both digests with it");
  const rows = table.cases.filter((c) => c.sport === "row");
  assert.ok(rows.length > 0);
  for (const c of rows) assert.equal(rowingPaceOf(c.distance_meters, c.seconds), `${c.metric.value}${c.metric.unit}`, c.name);
  assert.equal(rowingPaceOf(0, 60), null);
  assert.equal(rowingPaceOf(500, undefined), null);

  const paceOf = async (sessionType: string) => {
    const session = await openToolSession((server) =>
      registerGetSessionDetails(server, {
        diary: async (_profileId, sessionId) => ({
          id: sessionId, exists: true,
          data: () => ({ title: "x", session_type: sessionType, status: "completed", imported_actuals: { splits: [{ distanceMeters: 5000, movingSeconds: 1320 }] } }),
        }),
        planRows: async () => [],
      }));
    try {
      const reply = (await captureLogs(() => session.call("get_session_details", { sessionId: "d1" }))).value;
      return JSON.parse(reply.text).importedActuals.splits[0].pace;
    } finally {
      await session.close();
    }
  };
  assert.equal(await paceOf("row"), "2:12/500m");
  assert.equal(await paceOf("run"), null, "any other sport keeps its stored pace, or none");
});
