/**
 * get_intake_questions reads the core's get_intake_questions over the bridge, for the token's own
 * profile, and returns the questions, answered, missing, draft and rendered intake. node:test; run
 * after build. get_onboarding_status reports the missing count from the same core tool.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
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

const { registerGetIntakeQuestions, GET_INTAKE_QUESTIONS_DESCRIPTION } = await import("../get_intake_questions.js");
const { intakeMissingCountFromCore } = await import("../get_onboarding_status.js");
const { openToolSession, TEST_CLAIMS } = await import("./mcp_harness.js");

after(() => stub.close());

const READ_CLAIMS = { ...TEST_CLAIMS, scope: "profile:read" };

const CORE_RESULT = {
  definitionId: "intake_v5",
  version: 5,
  questions: [
    { key: "goal_picks", step: "goal", label: "Goals", type: "choice_chips", selection: "multi", target: "answers", options: [{ value: "get_stronger" }] },
    { key: "is_pregnant", step: "about_you", label: "Pregnant", type: "choice_chips", selection: "single", target: "answers", safety: true },
  ],
  latestRun: null,
  answered: { goal_picks: ["get_stronger"] },
  otherAnswers: {},
  missing: [{ key: "is_pregnant", label: "Pregnant", reason: "safety", question: "Are you pregnant?" }],
  renderedIntake: "Goals: get stronger",
  draftAnswers: { goal_picks: ["get_stronger"] },
  profileId: "fake_profile_should_be_dropped",
};

test("description says what it returns, names no other tool and gives no instructions", () => {
  assert.match(GET_INTAKE_QUESTIONS_DESCRIPTION, /still missing/);
  assert.match(GET_INTAKE_QUESTIONS_DESCRIPTION, /Read only\./);
  assert.doesNotMatch(GET_INTAKE_QUESTIONS_DESCRIPTION, /complete_intake|call this|ask only|your own words/i);
  assert.equal(/[–—]/.test(GET_INTAKE_QUESTIONS_DESCRIPTION), false);
});

test("it is listed as read only with no inputs", async () => {
  const session = await openToolSession(registerGetIntakeQuestions);
  try {
    const tool = await session.listedTool("get_intake_questions");
    assert.ok(tool);
    assert.deepEqual((tool.annotations as Record<string, unknown>).readOnlyHint, true);
    assert.deepEqual((tool.annotations as Record<string, unknown>).destructiveHint, false);
    assert.deepEqual(Object.keys((tool.inputSchema as { properties?: object }).properties ?? {}), []);
  } finally {
    await session.close();
  }
});

test("it reads the core tool for the token's own profile and returns what the assistant needs", async () => {
  respondWith = { ok: true, tool: "get_intake_questions", result: CORE_RESULT };
  captured.length = 0;
  const session = await openToolSession(registerGetIntakeQuestions);
  try {
    const reply = await session.call("get_intake_questions", {}, READ_CLAIMS);
    assert.equal(reply.isError, false, reply.text);
    assert.deepEqual(captured, [{ tool: "get_intake_questions", profileId: TEST_CLAIMS.profile_id, input: {} }]);
    const body = JSON.parse(reply.text) as Record<string, unknown>;
    for (const key of ["definitionId", "version", "questions", "answered", "missing", "renderedIntake", "draftAnswers"]) {
      assert.deepEqual(body[key], (CORE_RESULT as Record<string, unknown>)[key], key);
    }
    assert.equal(body.missingCount, 1);
    assert.match(String(body.nextStepGuidance), /complete_intake/);
    assert.equal(body.profileId, undefined, "only the listed fields are returned");
  } finally {
    await session.close();
  }
});

test("a missing scope and a bridge failure are errors, never a guess", async () => {
  const session = await openToolSession(registerGetIntakeQuestions);
  try {
    const noScope = await session.call("get_intake_questions", {}, { ...TEST_CLAIMS, scope: "training:write" });
    assert.equal(noScope.isError, true);
    assert.match(noScope.text, /profile:read/);
    respondWith = { ok: false, tool: "get_intake_questions", error: "not_found" };
    const failed = await session.call("get_intake_questions", {}, READ_CLAIMS);
    assert.equal(failed.isError, true);
    assert.match(failed.text, /not_found/);
  } finally {
    await session.close();
  }
});

test("get_onboarding_status's missing count comes from the same core tool, and is null when it cannot be read", async () => {
  respondWith = { ok: true, tool: "get_intake_questions", result: CORE_RESULT };
  assert.equal(await intakeMissingCountFromCore("profile_test_1"), 1);
  respondWith = { ok: false, tool: "get_intake_questions", error: "boom" };
  assert.equal(await intakeMissingCountFromCore("profile_test_1"), null);
});
