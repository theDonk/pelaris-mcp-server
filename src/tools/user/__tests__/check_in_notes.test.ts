/**
 * daily_check_in does not speak as the coach by fixed rules. It returns the coach's STORED notes
 * for today, the same ones get_coach_insight reads. node:test, no network, no Firestore.
 * Synthetic data only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerCheckIn } from "../check_in.js";
import { TEST_CLAIMS, captureLogs, openToolSession } from "./mcp_harness.js";
import type { TrainingTruth } from "../../shared/training_truth.js";

const READ_CLAIMS = { ...TEST_CLAIMS, scope: "training:read training:write coach:read" };
const COUNTS = { basis: "program" as const, programCompleted: 2, programPlanned: 4, bonusCompleted: 0, totalCompleted: 2, line: "2 of 4" };
const NOTES = [
  { label: "Today", headline: "Steady week", text: "Two sessions in. Thursday is the one to protect.", writer: "day_brief" as const },
  { label: "Look after", headline: null, text: "Sleep matters now.", writer: "day_brief" as const },
];

function truth(notes: typeof NOTES | null): TrainingTruth {
  return {
    asOf: "2026-12-07T00:00:00Z", timezone: "UTC", today: "2026-12-07",
    week: { weekId: "2026-12-07", weekEndId: "2026-12-13", isCurrent: true },
    weekCounts: COUNTS, primaryQueueId: null, programs: [],
    ...(notes ? { brief: { day: "2026-12-07", current: true, notes } } : {}),
  };
}

async function checkIn(args: Record<string, unknown>, opts: { t?: TrainingTruth | null; fail?: boolean; claims?: typeof READ_CLAIMS; coreError?: string } = {}) {
  const asked: unknown[] = [];
  const written: Array<{ tool: string; profileId: string; input: Record<string, unknown> }> = [];
  const session = await openToolSession((server) =>
    registerCheckIn(server, {
      // The core answers with the athlete's own day, and a rule-made note this tool never passes on.
      bridge: async (tool, profileId, input) => {
        written.push({ tool, profileId, input });
        return opts.coreError
          ? { ok: false, tool, error: opts.coreError }
          : { ok: true, tool, result: { date: "2026-12-07", status: "created", coachingNote: "Readiness is very low today." } };
      },
      truth: async (_id, input) => {
        asked.push(input);
        if (opts.fail) throw new Error("bridge down");
        return opts.t ?? null;
      },
    }));
  try {
    const listed = await session.listedTool("daily_check_in");
    const reply = (await captureLogs(() => session.call("daily_check_in", args, opts.claims ?? READ_CLAIMS))).value;
    return { reply, asked, written, listed };
  } finally {
    await session.close();
  }
}

const RULE_TEXTS = [/Readiness is very low/, /Readiness is below average/, /High soreness detected/, /Poor sleep affects recovery/];

test("the four rule-made notes are gone: no coachingNote, none of the four sentences, for every case that used to trigger one", async () => {
  const cases: Record<string, unknown>[] = [
    { readiness: 2 }, { readiness: 5 }, { readiness: 8, soreness: 9 }, { readiness: 8, sleepQuality: 2 },
  ];
  for (const args of cases) {
    const { reply, written } = await checkIn(args, { t: truth(NOTES) });
    assert.equal(reply.isError, false);
    const body = JSON.parse(reply.text);
    assert.equal("coachingNote" in body, false, `no coachingNote for ${JSON.stringify(args)}`);
    for (const rule of RULE_TEXTS) assert.doesNotMatch(reply.text, rule);
    assert.equal(written.length, 1, "the check-in is still recorded");
  }
});

test("it returns the coach's stored notes, in the coach's words, and asks the backend for the brief", async () => {
  const { reply, asked } = await checkIn({ readiness: 3 }, { t: truth(NOTES) });
  const body = JSON.parse(reply.text);
  assert.deepEqual(asked, [{ include_brief: true }]);
  assert.deepEqual(body.notes, [
    { label: "Today", headline: "Steady week", text: "Two sessions in. Thursday is the one to protect." },
    { label: "Look after", headline: "", text: "Sleep matters now." },
  ]);
  assert.equal(body.status, "recorded");
  assert.match(body.message, /readiness 3\/10, the coach's notes for today are attached/);
  assert.ok(!/writer|\[\[/.test(reply.text), "no internals, no tokens");
});

test("nothing stored: no notes, an honest message, the check-in still recorded", async () => {
  const { reply } = await checkIn({ readiness: 3 }, { t: truth(null) });
  const body = JSON.parse(reply.text);
  assert.deepEqual(body.notes, []);
  assert.match(body.message, /^Check-in recorded for (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} [A-Z][a-z]{2}: readiness 3\/10$/, "the date reads like Sun 4 Oct, never ISO");
  assert.match(body.date, /^\d{4}-\d{2}-\d{2}$/, "the machine field stays ISO");
});

test("a failed read of the notes never fails the check-in", async () => {
  const { reply, written } = await checkIn({ readiness: 4 }, { fail: true });
  assert.equal(reply.isError, false);
  assert.deepEqual(JSON.parse(reply.text).notes, []);
  assert.equal(written.length, 1);
});

test("without coach:read the notes are not read at all", async () => {
  const { reply, asked } = await checkIn({ readiness: 4 }, { t: truth(NOTES), claims: { ...READ_CLAIMS, scope: "training:write" } });
  assert.equal(reply.isError, false);
  assert.deepEqual(asked, []);
  assert.deepEqual(JSON.parse(reply.text).notes, []);
});

test("the description says the notes are the coach's stored notes, not a rule's", async () => {
  const { listed } = await checkIn({ readiness: 7 }, { t: truth(NOTES) });
  assert.match(String(listed?.description), /coach's notes for today/i);
});

test("the check-in is written by the core's one writer, with everything the athlete said, and the day is the core's", async () => {
  const { reply, written } = await checkIn({ readiness: 6, soreness: 4, sleepQuality: 7, mood: "good", notes: "Fine." });
  assert.deepEqual(written, [{
    tool: "check_in", profileId: TEST_CLAIMS.profile_id,
    input: { readiness: 6, soreness: 4, sleepQuality: 7, mood: "good", notes: "Fine." },
  }]);
  const body = JSON.parse(reply.text);
  assert.equal(body.date, "2026-12-07");
  assert.match(body.message, /^Check-in recorded for Mon 7 Dec: readiness 6\/10$/);
  const bare = await checkIn({ readiness: 6 });
  assert.deepEqual(bare.written[0]!.input, { readiness: 6 }, "nothing the athlete did not say is sent");
});

test("a check-in the core refused is an error, never reported as recorded", async () => {
  const { reply, asked } = await checkIn({ readiness: 6 }, { coreError: "unavailable" });
  assert.equal(reply.isError, true);
  assert.doesNotMatch(reply.text, /recorded for/);
  assert.deepEqual(asked, []);
});
