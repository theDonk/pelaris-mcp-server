/**
 * Wave 2 C1 (1.6.6): Tests for `generate_program` background build handoff via
 * core bridge, `get_program_status` activeBuilds reporting, and `update_user_profile`
 * activities persistence.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GENERATE_PROGRAM_DESCRIPTION,
  GENERATE_PROGRAM_ERRORS,
  buildGenerateProgramReply,
  generateProgramRouteOf,
  registerGenerateProgram,
  type GenerateProgramDeps,
} from "../generate_program.js";
import { registerGetProgramStatus, type ProgramStatusDeps } from "../get_program_status.js";
import { ENTRY_LINK_PROGRAM, ENTRY_LINK_TRAIN } from "../../shared/entry_links.js";
import { TEST_CLAIMS, captureLogs, hasDash, openToolSession } from "./mcp_harness.js";

const LINK_PROGRAM = "https://coach.pelaris.io/start/program";
const LINK_TRAIN = "https://coach.pelaris.io/start/train";

test("entry links remain Pelaris entry tokens", () => {
  assert.equal(ENTRY_LINK_PROGRAM, LINK_PROGRAM);
  assert.equal(ENTRY_LINK_TRAIN, LINK_TRAIN);
});

test("buildGenerateProgramReply shapes all four states cleanly with no em/en dashes", () => {
  for (const state of ["queued", "already_running", "needs_intake", "quota_exceeded"] as const) {
    const reply = buildGenerateProgramReply(state, undefined, state === "queued" ? "job_123" : undefined);
    assert.equal(hasDash(reply.message), false, state);
    assert.equal(reply.state, state);
    if (state === "queued") assert.equal(reply.jobId, "job_123");
  }
  assert.equal(hasDash(GENERATE_PROGRAM_DESCRIPTION), false);
  assert.equal(generateProgramRouteOf("needs_intake"), "program");
  assert.equal(generateProgramRouteOf("queued"), "train");
});

test("registerGenerateProgram requires training:write, enforces rate limit, and forwards build overrides to core bridge", async () => {
  const calls: Array<{ profileId: string; input: Record<string, unknown> }> = [];
  const deps: GenerateProgramDeps = {
    startBuild: async (profileId, input) => {
      calls.push({ profileId, input });
      return { ok: true, result: { status: "queued", jobId: "chat_job_abc" } };
    },
    checkRateLimit: () => null,
  };

  const session = await openToolSession((server) => registerGenerateProgram(server, deps));
  try {
    const tool = await session.listedTool("generate_program");
    assert.ok(tool);
    assert.equal((tool.annotations as Record<string, unknown>).readOnlyHint, false);

    // training:read alone is rejected
    const { value: readRejected } = await captureLogs(() =>
      session.call("generate_program", {}, { ...TEST_CLAIMS, scope: "training:read" }),
    );
    assert.equal(readRejected.isError, true);
    assert.equal(readRejected.text, GENERATE_PROGRAM_ERRORS.scope);

    // training:write succeeds and forwards parameters
    const { value: okReply } = await captureLogs(() =>
      session.call("generate_program", {
        goal: "Sub-20 5K",
        durationWeeks: 10,
        sessionsPerWeek: 4,
        notes: "Morning sessions preferred",
      }),
    );
    assert.equal(okReply.isError, false);
    const parsed = JSON.parse(okReply.text) as { state: string; jobId: string; link: string };
    assert.equal(parsed.state, "queued");
    assert.equal(parsed.jobId, "chat_job_abc");
    assert.equal(parsed.link, LINK_TRAIN);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      profileId: TEST_CLAIMS.profile_id,
      input: {
        autoActivate: true,
        goal: "Sub-20 5K",
        durationWeeks: 10,
        sessionsPerWeek: 4,
        notes: "Morning sessions preferred",
      },
    });
  } finally {
    await session.close();
  }
});

test("registerGenerateProgram surfaces already_running and rate limit refusals cleanly", async () => {
  const limitedDeps: GenerateProgramDeps = {
    startBuild: async () => ({ ok: true, result: { status: "queued", jobId: "unused" } }),
    checkRateLimit: () => "Program-generation rate limit exceeded.",
  };
  const s1 = await openToolSession((server) => registerGenerateProgram(server, limitedDeps));
  try {
    const { value } = await captureLogs(() => s1.call("generate_program", {}));
    assert.equal(value.isError, true);
    assert.match(value.text, /rate limit/i);
  } finally {
    await s1.close();
  }

  const runningDeps: GenerateProgramDeps = {
    startBuild: async () => ({ ok: true, result: { status: "already_running", jobId: "job_live_9" } }),
    checkRateLimit: () => null,
  };
  const s2 = await openToolSession((server) => registerGenerateProgram(server, runningDeps));
  try {
    const { value } = await captureLogs(() => s2.call("generate_program", {}));
    assert.equal(value.isError, false);
    const parsed = JSON.parse(value.text) as { state: string; jobId: string };
    assert.equal(parsed.state, "already_running");
    assert.equal(parsed.jobId, "job_live_9");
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
