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
const { INTAKE_QUESTIONS } = await import("../../../generated/intake_definition.js");
const { registerCompleteIntake } = await import("../complete_intake.js");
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
  const r = intakeAnswersSchema.safeParse({ events: [{ event_type: "moon" }] });
  assert.equal(r.success, false);
  if (!r.success) {
    assert.deepEqual(r.error.issues[0].path, ["events", 0, "event_type"]);
    assert.match(r.error.issues[0].message, /triathlon/);
  }
});

test("schema takes the string form of a non-string option value and gives back the native value", () => {
  const r = intakeAnswersSchema.safeParse({ pool_length_meters: "25", sessions_per_week_auto: "true" });
  assert.equal(r.success, true);
  if (r.success) {
    const data = r.data as Record<string, unknown>;
    assert.equal(data.pool_length_meters, 25);
    assert.equal(data.sessions_per_week_auto, true);
  }
  const f = intakeAnswersSchema.safeParse({ pool_length_meters: "50", sessions_per_week_auto: "false" });
  assert.equal(f.success, true);
  if (f.success) {
    assert.equal((f.data as Record<string, unknown>).pool_length_meters, 50);
    assert.equal((f.data as Record<string, unknown>).sessions_per_week_auto, false);
  }
});

test("schema still takes native option values", () => {
  const r = intakeAnswersSchema.safeParse({ pool_length_meters: 25, sessions_per_week_auto: true });
  assert.equal(r.success, true);
  if (r.success) {
    assert.equal((r.data as Record<string, unknown>).pool_length_meters, 25);
    assert.equal((r.data as Record<string, unknown>).sessions_per_week_auto, true);
  }
});

test("schema still rejects an option value that is not allowed, in either form", () => {
  for (const answers of [{ pool_length_meters: "30" }, { pool_length_meters: 30 }, { sessions_per_week_auto: "maybe" }, { pool_length_meters: "" }]) {
    const r = intakeAnswersSchema.safeParse(answers);
    assert.equal(r.success, false, JSON.stringify(answers));
    if (!r.success) assert.deepEqual(r.error.issues[0].path, Object.keys(answers));
  }
});

test("every non-string option value is covered, from the definition", () => {
  const nonString = INTAKE_QUESTIONS.filter((q) =>
    q.target === "answers" && (q.options ?? []).some((o) => typeof o.value !== "string"),
  );
  assert.ok(nonString.length >= 2, "the definition has non-string options");
  for (const q of nonString) {
    const value = (q.options ?? []).find((o) => typeof o.value !== "string")!.value;
    const r = intakeAnswersSchema.safeParse({ [q.key]: String(value) });
    assert.equal(r.success, true, q.key);
    if (r.success) assert.equal((r.data as Record<string, unknown>)[q.key], value, q.key);
  }
});

test("the listed tool schema still shows the native option values", async () => {
  const session = await openToolSession(registerCompleteIntake);
  try {
    const tool = await session.listedTool("complete_intake");
    const answers = (tool?.inputSchema as { properties: Record<string, { properties?: Record<string, unknown> }> }).properties.answers;
    const pool = JSON.stringify(answers.properties?.pool_length_meters);
    const auto = JSON.stringify(answers.properties?.sessions_per_week_auto);
    for (const v of ["25", "50"]) assert.match(pool, new RegExp(`(:|\[|,)${v}(,|\]|\})`), pool);
    assert.doesNotMatch(pool, /"25"|"50"/, pool);
    assert.match(auto, /true/, auto);
    assert.doesNotMatch(auto, /"true"|"false"/, auto);
  } finally {
    await session.close();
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

test("a completed goal is reopened through the same bridge, and needs its id", async () => {
  const session = await openToolSession(registerManageGoals);
  try {
    captured.length = 0;
    const noId = await session.call("manage_goals", { action: "reopen" });
    assert.equal(noId.isError, true);
    assert.equal(captured.length, 0);
    const reopened = await session.call("manage_goals", { action: "reopen", goalId: "g1" });
    assert.equal(reopened.isError, false);
    assert.equal(captured.length, 1);
    const sent = JSON.stringify(captured[0]);
    assert.match(sent, /update_athlete/);
    assert.match(sent, /"type":"goal"/);
    assert.match(sent, /"action":"reopen"/);
    assert.match(sent, /"goalId":"g1"/);
  } finally {
    await session.close();
  }
});

test("a goal rename sends the description every reader shows, and sport is forwarded", async () => {
  const session = await openToolSession(registerManageGoals);
  try {
    captured.length = 0;
    await session.call("manage_goals", { action: "create", name: "Swim 2K", sport: "swimming" });
    await session.call("manage_goals", { action: "update", goalId: "g1", name: "Swim 3K", sport: "triathlon" });
    assert.equal(captured.length, 2);
    const [created, updated] = captured.map((c) => JSON.stringify(c));
    assert.match(created, /"sport":"swimming"/);
    assert.match(updated, /"description":"Swim 3K"/);
    assert.match(updated, /"name":"Swim 3K"/);
    assert.match(updated, /"sport":"triathlon"/);
  } finally {
    await session.close();
  }
});

test("events are bounded at the app's number, and the description says so", () => {
  const event = { event_type: "triathlon" };
  assert.equal(intakeAnswersSchema.safeParse({ events: [event, event, event] }).success, true);
  assert.equal(intakeAnswersSchema.safeParse({ events: [event, event, event, event] }).success, false);
  assert.match(String(intakeAnswersSchema.shape.events.description), /Up to 3 events\./);
});
