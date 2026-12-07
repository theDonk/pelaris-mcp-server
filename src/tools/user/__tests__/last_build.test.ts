/**
 * A failed build with no program since is told on get_program_status and
 * get_active_program. Closed values only; the assistant is told to ask first. node:test, synthetic data.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastBuildOf, newestQueueMsOf, LAST_BUILD_GUIDANCE } from "../../shared/program-utils.js";
import { registerGetProgramStatus } from "../get_program_status.js";
import { registerGetActiveProgram } from "../get_active_program.js";
import { TEST_CLAIMS, captureLogs, openToolSession } from "./mcp_harness.js";

const ts = (ms: number) => ({ toMillis: () => ms });
const job = (over: Record<string, unknown>) => ({ id: "j1", data: () => ({ status: "error", createdAt: ts(2000), errorKind: "hydration_incomplete", recoverable: true, errorMessage: "Tap Retry \u2014 something went wrong", ...over }) });
const READ = { ...TEST_CLAIMS, scope: "training:read" };

test("lastBuildOf: closed values, never the job's own words", () => {
  const b = lastBuildOf([job({})], null)!;
  assert.deepEqual(b, { status: "failed", errorKind: "hydration_incomplete", recoverable: true, nextStep: "generate_program", nextStepGuidance: LAST_BUILD_GUIDANCE });
  assert.ok(!JSON.stringify(b).includes("Retry"));
  assert.match(b.nextStepGuidance, /Ask the athlete whether to build it again/);
  assert.match(b.nextStepGuidance, /program limit/);
  assert.ok(!/charged/i.test(b.nextStepGuidance));
});

test("not recoverable: no nextStep, so no rebuild is suggested", () => {
  const b = lastBuildOf([job({ recoverable: false, errorKind: "invalid_schedule" })], null)!;
  assert.equal(b.nextStep, undefined);
  assert.equal(b.errorKind, "invalid_schedule");
});

test("only when the newest job failed and no program was made after it", () => {
  assert.equal(lastBuildOf([job({ status: "ready" })], null), null);
  assert.equal(lastBuildOf([], null), null);
  assert.equal(lastBuildOf([job({ createdAt: ts(1000) })], 1500), null, "a program built since: history");
  assert.ok(lastBuildOf([job({ createdAt: ts(2000) })], 1500), "failed draft beside an older running plan is told");
  assert.equal(newestQueueMsOf([{ data: () => ({ date_created: ts(5) }) }, { data: () => ({ date_created: ts(9) }) }]), 9);
});

test("get_program_status get_current: no program and a failed build says so", async () => {
  const session = await openToolSession((s) => registerGetProgramStatus(s, {
    activePrograms: async () => ({ profileData: {}, queueDocs: [] }),
    history: async () => ({ profileData: {}, docs: [] }),
    activeBuilds: async () => [job({}) as never],
  }));
  try {
    const reply = (await captureLogs(() => session.call("get_program_status", { action: "get_current" }, READ))).value;
    const body = JSON.parse(reply.text);
    assert.deepEqual(body.programs, []);
    assert.equal(body.lastBuild.status, "failed");
    assert.equal(body.lastBuild.errorKind, "hydration_incomplete");
    assert.ok(!reply.text.includes("Tap Retry"));
  } finally {
    await session.close();
  }
});

test("get_active_program: no program and a failed build says so", async () => {
  const session = await openToolSession((s) => registerGetActiveProgram(s, {
    truth: async () => null, queueDocs: async () => ({ queueDocs: [] }), jobs: async () => [job({ recoverable: false }) as never],
  }));
  try {
    const reply = (await captureLogs(() => session.call("get_active_program", {}, READ))).value;
    const body = JSON.parse(reply.text);
    assert.equal(body.lastBuild.recoverable, false);
    assert.equal(body.lastBuild.nextStep, undefined);
  } finally {
    await session.close();
  }
});
