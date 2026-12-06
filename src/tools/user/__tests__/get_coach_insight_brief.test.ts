/**
 * get_coach_insight reads the app's note for today. node:test, no network, no Firestore.
 * Synthetic data only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerGetCoachInsight } from "../get_coach_insight.js";
import { ENTRY_LINK_TRAIN } from "../../shared/entry_links.js";
import { TEST_CLAIMS, captureLogs, openToolSession } from "./mcp_harness.js";
import type { TrainingTruth } from "../../shared/training_truth.js";

const CLAIMS = { ...TEST_CLAIMS, scope: "training:read coach:read" };
const COUNTS = { basis: "program" as const, programCompleted: 2, programPlanned: 4, bonusCompleted: 0, totalCompleted: 2, line: "2 of 4" };

function truth(over: Partial<TrainingTruth> = {}): TrainingTruth {
  return {
    asOf: "2026-12-07T00:00:00Z", timezone: "UTC", today: "2026-12-07",
    week: { weekId: "2026-12-07", weekEndId: "2026-12-13", isCurrent: true },
    weekCounts: COUNTS, primaryQueueId: null, programs: [], ...over,
  };
}

async function ask(t: TrainingTruth | null, link?: () => Promise<string>, claims = CLAIMS) {
  let asked: unknown = null;
  const session = await openToolSession((server) =>
    registerGetCoachInsight(server, {
      truth: async (_id, input) => { asked = input; return t; },
      ...(link ? { link: link as never } : { link: (async () => "https://coach.pelaris.io/start/train?t=abc") as never }),
    }));
  try {
    const listed = await session.listedTool("get_coach_insight");
    const reply = (await captureLogs(() => session.call("get_coach_insight", {}, claims))).value;
    return { reply, asked, listed };
  } finally {
    await session.close();
  }
}

test("asks the backend for the brief, takes no input, and describes the note", async () => {
  const { asked, listed } = await ask(truth());
  assert.deepEqual(asked, { include_brief: true });
  assert.deepEqual(Object.keys((listed?.inputSchema as { properties: Record<string, unknown> }).properties), []);
  assert.match(String(listed?.description), /note your Pelaris coach wrote for today/);
});

test("with a brief: the coach's words, labels, counts and a link; no rule-made text", async () => {
  const { reply } = await ask(truth({ brief: { day: "2026-12-07", current: true, notes: [
    { label: "Today", headline: "Steady week", text: "Two sessions in. Thursday is the one to protect.", writer: "day_brief" },
    { label: "Plan", headline: null, text: "Rest tomorrow." },
  ] } }));
  assert.equal(reply.isError, false);
  const body = JSON.parse(reply.text);
  assert.equal(body.from, "Pelaris coach");
  assert.equal(body.day, "2026-12-07");
  assert.deepEqual(body.notes, [
    { label: "Today", headline: "Steady week", text: "Two sessions in. Thursday is the one to protect." },
    { label: "Plan", headline: "", text: "Rest tomorrow." },
  ]);
  assert.equal(body.weekCounts.programCompleted, 2);
  assert.equal(body.link, "https://coach.pelaris.io/start/train?t=abc");
  assert.equal(body.insights, undefined, "the consistency line is not sent beside a note");
  assert.ok(!reply.text.includes("[["), "no tokens");
  assert.ok(!/writer|confidence|rpe/i.test(reply.text), "no internals, no retired rule-made text");
});

test("an old backend (no brief key): the consistency line is the only text, counts kept", async () => {
  const { reply } = await ask(truth());
  const body = JSON.parse(reply.text);
  assert.deepEqual(body.notes, []);
  assert.equal(body.insights.length, 1);
  assert.match(body.insights[0].text, /2 of 4 program sessions/);
});

test("writer off (brief null): the same fallback, no filler line", async () => {
  const { reply } = await ask(truth({ brief: null, weekCounts: null }));
  const body = JSON.parse(reply.text);
  assert.deepEqual(body.notes, []);
  assert.equal(body.insights, undefined);
  assert.equal(body.weekCounts, undefined);
});

test("backend unreachable: notes empty, still the coach's link, not an error", async () => {
  const { reply } = await ask(null);
  assert.equal(reply.isError, false);
  assert.deepEqual(JSON.parse(reply.text).notes, []);
});

test("a link that cannot be minted falls back to the plain train link", async () => {
  const { reply } = await ask(truth(), async () => { throw new Error("down"); });
  assert.equal(JSON.parse(reply.text).link, ENTRY_LINK_TRAIN);
});

test("coach:read scope is required", async () => {
  const { reply } = await ask(truth(), undefined, { ...TEST_CLAIMS, scope: "training:read" });
  assert.equal(reply.isError, true);
});
