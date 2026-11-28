/**
 * complete_intake typed answers schema, neutral description, and manage_goals writing through the
 * core bridge (never Firestore). node:test; run after build.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

const captured: Array<Record<string, unknown>> = [];
const stub = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    captured.push(JSON.parse(data) as Record<string, unknown>);
    res.writeHead(200, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify({ ok: true, tool: "update_athlete", result: { type: "goal", goalId: "g1", message: "done", updatedFields: ["name"] } }));
  });
});
await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:1";
process.env.CF_BASE_URL = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;

const { intakeAnswersSchema, COMPLETE_INTAKE_DESCRIPTION } = await import("../complete_intake.js");
const { registerManageGoals } = await import("../manage_goals.js");
const { openToolSession } = await import("./mcp_harness.js");

after(() => stub.close());

const canonical = {
  is_pregnant: "no",
  has_injuries: "yes",
  injury_areas: ["knee", "hip"],
  goal_picks: ["race_event"],
  activities: [{ id: "run", state: "active", sessions_per_week: 3, minutes_per_session: 45 }],
  training_environment: "mixed",
  equipment: ["dumbbells"],
  preferred_day_parts: { monday: ["morning"] },
  sessions_per_week: 4,
  event_name: "City 10K",
  event_distance: "10K",
  event_date: "2027-03-01",
  event_target_value: 50,
  north_star_raw: "run faster",
  current_training_raw: "jog twice a week",
  injury_notes_raw: "sore knee",
  open_context_raw: "busy job",
};

test("schema accepts a canonical payload", () => {
  assert.equal(intakeAnswersSchema.safeParse(canonical).success, true);
});

test("schema accepts each older alias and unknown extra keys", () => {
  const r = intakeAnswersSchema.safeParse({ injuries: "none", goal: "stronger", experience: "beginner", something_new: { a: 1 } });
  assert.equal(r.success, true);
  if (r.success) assert.deepEqual((r.data as Record<string, unknown>).something_new, { a: 1 });
});

test("schema rejects a wrong enum value with a readable error", () => {
  const r = intakeAnswersSchema.safeParse({ training_environment: "moon" });
  assert.equal(r.success, false);
  if (!r.success) {
    assert.deepEqual(r.error.issues[0].path, ["training_environment"]);
    assert.match(r.error.issues[0].message, /gym/);
  }
});

test("complete_intake description names no other tool and has no dashes", () => {
  assert.doesNotMatch(COMPLETE_INTAKE_DESCRIPTION, /generate_program|get_program_status|manage_goals|update_user_profile|\b[a-z]+_[a-z_]+\b/);
  assert.equal(/[–—]/.test(COMPLETE_INTAKE_DESCRIPTION), false);
});

test("goal create, update and complete write through the core bridge", async () => {
  const session = await openToolSession(registerManageGoals);
  try {
    captured.length = 0;
    const created = await session.call("manage_goals", { action: "create", name: "Run 10K", targetDate: "2027-03-01" });
    assert.equal(created.isError, false);
    const updated = await session.call("manage_goals", { action: "update", goalId: "g1", name: "Run 10K fast" });
    assert.equal(updated.isError, false);
    const completed = await session.call("manage_goals", { action: "complete", goalId: "g1", actualValue: 49 });
    assert.equal(completed.isError, false);
    assert.equal(captured.length, 3);
    const inputs = captured.map((c) => JSON.stringify(c));
    for (const text of inputs) {
      assert.match(text, /update_athlete/);
      assert.match(text, /"type":"goal"/);
    }
    for (const [i, action] of ["create", "update", "complete"].entries()) assert.match(inputs[i], new RegExp(`"action":"${action}"`));
  } finally {
    await session.close();
  }
});
