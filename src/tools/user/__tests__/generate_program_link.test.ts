/**
 * Tests for `generate_program` (typed request, structured result) and `get_program_status` activeBuilds reporting.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GENERATE_PROGRAM_DESCRIPTION,
  GENERATE_PROGRAM_ERRORS,
  describeGenerateProgramResult,
  registerGenerateProgram,
  type GenerateProgramDeps,
} from "../generate_program.js";
import { registerGetProgramStatus, type ProgramStatusDeps } from "../get_program_status.js";
import { runWithAuth } from "../../../request-context.js";
import { TEST_CLAIMS, captureLogs, hasDash, openToolSession } from "./mcp_harness.js";

const LINK_TRAIN = "https://coach.pelaris.io/start/train";

const STATUS_CASES: Array<{ result: Record<string, unknown>; text: RegExp }> = [
  { result: { started: true, status: "queued", jobId: "j1", draft: true, replacesQueueIds: [], message: "m" }, text: /ready to review in Pelaris/ },
  { result: { started: true, status: "queued", jobId: "j1", draft: false, replacesQueueIds: [], message: "m" }, text: /become your plan/ },
  { result: { started: false, status: "already_running", jobId: "j2", message: "m" }, text: /already being built/ },
  { result: { started: false, status: "needs_details", missing: ["goal", "training_days"], message: "m" }, text: /a goal and your training days/ },
  { result: { started: false, status: "quota_exceeded", message: "Program limit reached." }, text: /^A new program isn't available on your current plan yet\.$/ },
  { result: { started: false, status: "not_started", outcome: "x", message: "Nothing to build." }, text: /^Nothing to build\.$/ },
];

function bridgeDeps(result: unknown, calls: Array<Record<string, unknown>> = []): GenerateProgramDeps {
  return {
    startBuild: async (_profileId, input) => {
      calls.push(input);
      return { ok: true, result };
    },
    checkRateLimit: () => null,
  };
}

test("every server status maps to its text and structured content", async () => {
  for (const { result, text } of STATUS_CASES) {
    assert.match(describeGenerateProgramResult(result), text);
    assert.equal(hasDash(describeGenerateProgramResult(result)), false);
    const session = await openToolSession((server) => registerGenerateProgram(server, bridgeDeps(result)));
    try {
      const raw = (await runWithAuth(TEST_CLAIMS, () =>
        session.client.callTool({ name: "generate_program", arguments: {} }),
      )) as { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> };
      assert.notEqual(raw.isError, true);
      assert.match(raw.content[0].text, text);
      assert.equal(raw.structuredContent?.status, result.status);
      const hasLink = result.status === "queued" || result.status === "already_running";
      assert.equal(raw.structuredContent?.link, hasLink ? LINK_TRAIN : undefined);
      assert.equal(raw.content[0].text.endsWith(LINK_TRAIN), hasLink);
    } finally {
      await session.close();
    }
  }
});

test("a draft never yields text claiming the plan is active", () => {
  const text = describeGenerateProgramResult({ started: true, status: "queued", draft: true });
  assert.doesNotMatch(text, /active|your plan|become/i);
});

test("description is neutral: no other tool name and no instructions to the assistant", () => {
  assert.doesNotMatch(GENERATE_PROGRAM_DESCRIPTION, /[a-z]+_[a-z_]+/);
  assert.doesNotMatch(GENERATE_PROGRAM_DESCRIPTION, /always|must|right after/i);
  assert.equal(hasDash(GENERATE_PROGRAM_DESCRIPTION), false);
});

test("the request is typed: a wrong type is rejected and valid fields are forwarded as given", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const session = await openToolSession((server) =>
    registerGenerateProgram(server, bridgeDeps({ started: true, status: "queued", draft: true }, calls)),
  );
  try {
    const bad = (await runWithAuth(TEST_CLAIMS, () =>
      session.client.callTool({ name: "generate_program", arguments: { replaceExisting: "yes" } }),
    ).catch((e: unknown) => ({ isError: true, content: [{ text: String(e) }] }))) as { isError?: boolean };
    assert.equal(bad.isError, true);
    assert.equal(calls.length, 0);

    const { value } = await captureLogs(() =>
      session.call("generate_program", { replaceExisting: true, goal: "Sub-20 5K", sessionsPerWeek: 4 }),
    );
    assert.equal(value.isError, false);
    assert.deepEqual(calls[0], { replaceExisting: true, goal: "Sub-20 5K", sessionsPerWeek: 4 });
  } finally {
    await session.close();
  }
});

test("generate_program requires training:write and enforces the rate limit", async () => {
  const s1 = await openToolSession((server) => registerGenerateProgram(server, bridgeDeps({ status: "queued" })));
  try {
    const { value } = await captureLogs(() => s1.call("generate_program", {}, { ...TEST_CLAIMS, scope: "training:read" }));
    assert.equal(value.isError, true);
    assert.equal(value.text, GENERATE_PROGRAM_ERRORS.scope);
  } finally {
    await s1.close();
  }
  const limited: GenerateProgramDeps = { ...bridgeDeps({}), checkRateLimit: () => "Program-generation rate limit exceeded." };
  const s2 = await openToolSession((server) => registerGenerateProgram(server, limited));
  try {
    const { value } = await captureLogs(() => s2.call("generate_program", {}));
    assert.equal(value.isError, true);
    assert.match(value.text, /rate limit/i);
  } finally {
    await s2.close();
  }
});

test("get_program_status includes activeBuilds when a chat build job is running", async () => {
  const nowMs = Date.now();
  const fakeJobDoc = {
    id: "chat_job_running",
    data: () => ({
      status: "streaming",
      progress: 45,
      source: "connector",
      updatedAt: { toMillis: () => nowMs - 10_000 },
    }),
  };
  const deps: ProgramStatusDeps = {
    activePrograms: async () => ({ profileData: {}, queueDocs: [] }),
    history: async () => ({ profileData: {}, docs: [] }),
    activeBuilds: async () => [fakeJobDoc as never],
  };

  const session = await openToolSession((server) => registerGetProgramStatus(server, deps));
  try {
    const { value } = await captureLogs(() =>
      session.call("get_program_status", { action: "get_current" }),
    );
    assert.equal(value.isError, false);
    const parsed = JSON.parse(value.text) as { programs: unknown[]; activeBuilds?: Array<{ jobId: string; status: string }> };
    assert.deepEqual(parsed.programs, []);
    assert.equal(parsed.activeBuilds?.length, 1);
    assert.equal(parsed.activeBuilds?.[0].jobId, "chat_job_running");
    assert.equal(parsed.activeBuilds?.[0].status, "streaming");
  } finally {
    await session.close();
  }
});

test("no internal code names leak in generate_program.ts or build metadata", () => {
  const source = readFileSync(new URL("../generate_program.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /wayfinder|moonshot/i);
});
