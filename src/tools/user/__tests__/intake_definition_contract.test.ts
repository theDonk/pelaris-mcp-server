/**
 * complete_intake's input is the app's intake definition, and stays it. node:test; run after build.
 *
 * - Every non-legacy question in src/generated/intake_definition.ts is accepted in the right place
 *   (answers or freeText) with its option values, row fields and nested fields.
 * - The older connector dialect is still accepted, so no current client is rejected.
 * - The server's warnings come back to the model in plain words and as data.
 * - When INTAKE_DEFINITION_PATH points at the app's intake definition export, the generated module
 *   must match it exactly (skipped when the export is not available, as in this repo's CI).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";

const captured: Array<Record<string, unknown>> = [];
let respondWith: Record<string, unknown> = {};
const stub = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    captured.push(JSON.parse(data) as Record<string, unknown>);
    res.writeHead(200, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify(respondWith));
  });
});
await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:1";
process.env.CF_BASE_URL = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;

const { INTAKE_QUESTIONS, INTAKE_DEFINITION_ID, INTAKE_DEFINITION_VERSION } = await import("../../../generated/intake_definition.js");
type Spec = (typeof INTAKE_QUESTIONS)[number];
type RowField = NonNullable<Spec["rowFields"]>[number];
const { intakeAnswersSchema, intakeFreeTextSchema, OLDER_CONNECTOR_KEYS, describeIntakeWarnings } = await import("../intake_input.js");
const { registerCompleteIntake } = await import("../complete_intake.js");
const { openToolSession } = await import("./mcp_harness.js");

after(() => stub.close());

const valuesOf = (s: { options?: readonly { value: unknown }[] }) => (s.options ?? []).map((o) => o.value);

function sampleField(field: RowField, parentValues: unknown[]): unknown {
  switch (field.type) {
    case "option_value":
      return parentValues[0] ?? "something";
    case "choice":
      return valuesOf(field)[0];
    case "choice_list":
      return valuesOf(field);
    case "number":
      return field.min ?? 1;
    case "text_list":
      return ["a focus"];
    case "map":
      return sampleRow(field.fields ?? [], parentValues);
    case "iso_date":
      return "2027-03-01";
    default:
      return "a value";
  }
}

function sampleRow(fields: readonly RowField[], parentValues: unknown[]): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const f of fields) row[f.key] = sampleField(f, parentValues);
  return row;
}

/** Every canonical value one answers question takes, built from the definition data alone. */
function samplesFor(q: Spec): unknown[] {
  const values = valuesOf(q);
  if (q.answerShape === "activity_rows" || q.answerShape === "best_rows" || q.answerShape === "event_rows") {
    const rows = (values.length > 0 ? values : [undefined]).map((v) => ({
      ...sampleRow(q.rowFields ?? [], values),
      ...(v !== undefined ? { id: v } : {}),
    }));
    return [rows];
  }
  if (q.answerShape === "day_parts_map") return [Object.fromEntries((q.days ?? []).map((d) => [d, values]))];
  if (q.answerShape === "places") return [...values, { places: values }];
  if (values.length > 0) return q.selection === "multi" ? [values] : values;
  if (q.valueType === "iso_date") return ["2027-03-01"];
  if (q.type === "text_prompt") return ["some words"];
  return [1990];
}

test("the generated definition is the app's v5 intake, with its questions", () => {
  assert.equal(INTAKE_DEFINITION_ID, "intake_v5");
  assert.ok(INTAKE_DEFINITION_VERSION >= 5);
  assert.ok(INTAKE_QUESTIONS.length > 10);
  for (const q of INTAKE_QUESTIONS) assert.ok(q.meaning && q.meaning.length > 0, `${q.key} has a meaning`);
});

test("every answers question is accepted under answers with each of its canonical values", () => {
  for (const q of INTAKE_QUESTIONS.filter((x) => x.target === "answers")) {
    for (const value of samplesFor(q)) {
      const r = intakeAnswersSchema.safeParse({ [q.key]: value });
      assert.equal(r.success, true, `${q.key} accepts ${JSON.stringify(value)}: ${r.success ? "" : r.error.message}`);
    }
    // A key sent as null means the athlete took the answer back.
    assert.equal(intakeAnswersSchema.safeParse({ [q.key]: null }).success, true, `${q.key} accepts null`);
  }
});

test("an option outside the definition is refused for a question with fixed choices", () => {
  for (const q of INTAKE_QUESTIONS.filter((x) => x.target === "answers" && valuesOf(x).length > 0 && !x.answerShape)) {
    if (OLDER_CONNECTOR_KEYS.includes(q.key)) continue; // widened for the older dialect on purpose
    const bad = q.selection === "multi" ? ["not_a_choice"] : "not_a_choice";
    assert.equal(intakeAnswersSchema.safeParse({ [q.key]: bad }).success, false, `${q.key} refuses an unknown choice`);
  }
});

test("the listed tool schema names every definition key in the right place", async () => {
  const session = await openToolSession(registerCompleteIntake);
  try {
    const tool = await session.listedTool("complete_intake");
    const props = (tool?.inputSchema as { properties: Record<string, { properties?: Record<string, { description?: string }> }> }).properties;
    for (const q of INTAKE_QUESTIONS) {
      if (q.dynamic) continue;
      const where = q.target === "freeText" ? props.freeText : props.answers;
      assert.ok(where.properties?.[q.key], `${q.key} is listed under ${q.target}`);
      if (q.target === "answers") assert.ok(where.properties?.[q.key].description?.includes(q.meaning ?? ""), `${q.key} carries its meaning`);
    }
    assert.ok(props.runId, "runId is still an input");
    assert.ok(props.projection, "projection is still an input");
  } finally {
    await session.close();
  }
});

test("free text keys, and the coach follow-up family, are accepted under freeText", () => {
  const freeText: Record<string, string> = {};
  for (const q of INTAKE_QUESTIONS.filter((x) => x.target === "freeText")) {
    freeText[q.dynamic ? `${q.keyPrefix}sample_question` : q.key] = "Q: sample A: sample";
  }
  assert.ok(Object.keys(freeText).length >= 4);
  const r = intakeFreeTextSchema.safeParse(freeText);
  assert.equal(r.success, true);
  if (r.success) assert.equal((r.data as Record<string, unknown>).coach_followup_sample_question, "Q: sample A: sample");
});

test("a canonical app-shaped payload is accepted as sent", () => {
  const answers = {
    goal_picks: ["race_event"],
    events: [
      {
        event_type: "run",
        event_format: "10 km",
        event_name: "Sample City 10K",
        event_date: "2027-03-01",
        event_target_value: 3000,
        event_target_metric: "time",
      },
      { event_type: "run", event_format: "Half marathon", event_name: "Sample Harbour Half", event_date: "2027-05-02" },
    ],
    activities: [
      {
        id: "run",
        state: "active",
        sessions_per_week: 3,
        minutes_per_session: 45,
        target_sessions_per_week: 4,
        target_minutes_per_session: 50,
        focus_targets: ["speed"],
        details: { for_how_long: "years" },
      },
      { id: "sport", state: "active", details: { sport_id: "soccer", season: "in_season", match_days: ["sat"], training_days: ["tue", "thu"] } },
      { id: "sport", state: "active", details: { sport_id: "netball", season: "off_season" } },
      { id: "sport", state: "used_to", details: { sport_id: "other", custom_sport: "sample sport" } },
    ],
    preferred_day_parts: { mon: ["morning"], wed: ["evening"], sun: [] },
    training_environment: { places: ["gym", "outdoor"] },
    has_injuries: "no",
    is_pregnant: "no",
    injury_areas: [],
  };
  const r = intakeAnswersSchema.safeParse(answers);
  assert.equal(r.success, true, r.success ? "" : r.error.message);
  if (r.success) assert.deepEqual(r.data, answers);
});

const OLDER_DIALECT = {
  is_pregnant: false,
  has_injuries: "yes",
  injury_areas: ["knee", "lower_back"],
  goal_picks: ["race_event"],
  activities: [{ id: "run", state: "active", sessions_per_week: 3, minutes_per_session: 45 }],
  training_environment: "mixed",
  equipment: ["dumbbells", "a sandbag"],
  preferred_day_parts: { monday: ["morning"] },
  event_target_value: 50,
  gender: "woman",
  pregnancy_trimester: "second",
  experience_level: "beginner",
  preferred_units: "metric",
  north_star_raw: "run faster",
  injuries: "none",
  goal: "stronger",
  experience: "beginner",
  something_new: { a: 1 },
};

test("the older connector dialect is still accepted, unknown keys included", () => {
  const r = intakeAnswersSchema.safeParse(OLDER_DIALECT);
  assert.equal(r.success, true, r.success ? "" : r.error.message);
  if (r.success) assert.deepEqual((r.data as Record<string, unknown>).something_new, { a: 1 });
});

test("complete_intake sends the older dialect through untouched and returns the server's warnings", async () => {
  const warning = {
    key: "equipment",
    problem: "unknown_value",
    value: "a sandbag",
    validChoices: ["dumbbells", "kettlebells"],
    message: "a sandbag is not one of the equipment choices.",
  };
  respondWith = { ok: true, tool: "complete_intake", result: { status: "clarification_required", missing: [{ key: "is_pregnant" }], warnings: [warning] } };
  captured.length = 0;
  const session = await openToolSession(registerCompleteIntake);
  try {
    const reply = await session.call("complete_intake", { answers: OLDER_DIALECT, freeText: { open_context_raw: "busy job" } });
    assert.equal(reply.isError, false, reply.text);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].tool, "complete_intake");
    const input = captured[0].input as Record<string, unknown>;
    assert.deepEqual(input.answers, OLDER_DIALECT);
    assert.deepEqual(input.freeText, { open_context_raw: "busy job" });
    const body = JSON.parse(reply.text) as Record<string, unknown>;
    assert.equal(body.status, "clarification_required");
    assert.deepEqual(body.warnings, [warning]);
    assert.match(String(body.warningsNote), /equipment: a sandbag is not one of the equipment choices\. Valid choices: dumbbells, kettlebells\./);
  } finally {
    await session.close();
  }
});

test("warnings read as plain, actionable words", () => {
  assert.equal(describeIntakeWarnings([]), null);
  const text = describeIntakeWarnings([
    { key: "activities", field: "state", problem: "unknown_value", validChoices: ["active", "used_to"] },
    { key: "mystery_key", problem: "unknown_key", message: "mystery_key is not an intake question." },
  ]);
  assert.match(String(text), /2 answers were not understood/);
  assert.match(String(text), /activities\.state: unknown_value Valid choices: active, used_to\./);
  assert.equal(/[–—]/.test(String(text)), false);
});

const definitionPath = process.env.INTAKE_DEFINITION_PATH;
test(
  "the generated module is up to date with the app's intake definition export",
  { skip: definitionPath && existsSync(definitionPath) ? false : "INTAKE_DEFINITION_PATH is not set to the app's intake definition export" },
  async () => {
    const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
    const generator = (await import(pathToFileURL(`${repoRoot}scripts/generate_intake_schema.mjs`).href)) as {
      renderIntakeModule: (exported: unknown) => string;
    };
    const expected = generator.renderIntakeModule(JSON.parse(readFileSync(definitionPath as string, "utf8")));
    const actual = readFileSync(`${repoRoot}src/generated/intake_definition.ts`, "utf8");
    assert.equal(
      actual.replace(/\r\n/g, "\n"),
      expected.replace(/\r\n/g, "\n"),
      "src/generated/intake_definition.ts is stale: run npm run generate:intake -- <path to the intake definition JSON>",
    );
  },
);

test("a question only the app can answer is never offered to an assistant", async () => {
  const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
  const generator = (await import(pathToFileURL(`${repoRoot}scripts/generate_intake_schema.mjs`).href)) as {
    questionsOf: (definition: unknown) => Array<{ key: string }>;
  };
  const questions = generator.questionsOf({
    steps: [
      {
        id: "sample_step",
        blocks: [
          { type: "number_card", key: "asked_everywhere", label: "Asked everywhere", target: "answers" },
          { type: "text_list", key: "asked_in_the_app", label: "Asked in the app", target: "answers", appOnly: true },
          { type: "number_card", key: "retired", label: "Retired", target: "answers", legacy: true },
        ],
      },
    ],
  });
  assert.deepEqual(questions.map((q) => q.key), ["asked_everywhere"]);
});
