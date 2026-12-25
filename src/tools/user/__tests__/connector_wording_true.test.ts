/**
 * The connector's words match the app, and no reply sells a plan.
 *
 * 1. A refusal says what is not available now and when it is, never what another plan gives,
 *    and carries no pricing link or upgrade hint.
 * 2. Tool descriptions, server instructions and the README name no plan and no price.
 * 3. The training methods, the injury line and the sign-up hint say what the app does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerGenerateProgram } from "../generate_program.js";
import { RUN_CALCULATOR_DESCRIPTION, buildRunCalculatorReply } from "../run_calculator.js";
import { replyForOutcome } from "../scan_body_photos.js";
import { RECORD_INJURY_DESCRIPTION } from "../add_injury.js";
import { registerMethodologiesResource } from "../../../resources/methodologies.js";
import { runWithAuth } from "../../../request-context.js";
import { TEST_CLAIMS, openToolSession } from "./mcp_harness.js";

const SELLING = /Ocean|Horizon|pricing|upgrade|free to run|unlimited/;
const root = new URL("../../../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8").replace(/\r\n/g, "\n");

async function generateReply(result: Record<string, unknown>) {
  const session = await openToolSession((server) =>
    registerGenerateProgram(server, { startBuild: async () => ({ ok: true, result }), checkRateLimit: () => null }),
  );
  try {
    return (await runWithAuth(TEST_CLAIMS, () =>
      session.client.callTool({ name: "generate_program", arguments: {} }),
    )) as { content: Array<{ text: string }>; structuredContent?: Record<string, unknown> };
  } finally {
    await session.close();
  }
}

const REFUSED = {
  started: false,
  status: "quota_exceeded",
  code: "quota_exceeded",
  feature: "program_generation",
  tier: "free",
  renews_at: "2026-12-05T00:00:00.000Z",
  upgrade_hint: "ocean",
  upgrade_url: "https://pelaris.io/pricing",
  message: "Pelaris Ocean brings a fresh program every month, Pelaris Horizon makes it unlimited.",
};

test("a refused program build says when the next one is, and nothing about other plans", async () => {
  const reply = await generateReply(REFUSED);
  const words = "A new program isn't available on your current plan yet. Your next included program unlocks on 5 Dec.";
  assert.equal(reply.content[0].text, words);
  assert.equal(reply.structuredContent?.message, words);
  assert.equal(reply.structuredContent?.status, "quota_exceeded");
  assert.equal(reply.structuredContent?.renews_at, REFUSED.renews_at);
  assert.doesNotMatch(JSON.stringify(reply), SELLING);
});

test("a refused build with a program in place keeps the words that say where it is", async () => {
  const message = "Base Build is waiting in Profile. Tap Resume whenever you're ready. Your next included program unlocks on 5 Dec.";
  const plan = { state: "paused_by_person", name: "Base Build" };
  const reply = await generateReply({ ...REFUSED, message, plan });
  assert.equal(reply.content[0].text, message);
  assert.deepEqual(reply.structuredContent?.plan, plan);
  assert.doesNotMatch(JSON.stringify(reply), SELLING);
});

test("with no renewal date, the refusal stops after the first sentence", async () => {
  for (const renews_at of [null, undefined, "not a date"]) {
    const reply = await generateReply({ ...REFUSED, renews_at });
    assert.equal(reply.content[0].text, "A new program isn't available on your current plan yet.");
  }
});

test("a used scan says when the next one is, and nothing about other plans", () => {
  const message = "Ocean includes a scan every month, Horizon as many as you like.";
  const reply = replyForOutcome({ outcome: "allowance_spent", message, renews_at: "2026-12-05T00:00:00.000Z" });
  assert.equal(reply.message, "Your included scan is used for now. Your next one unlocks on 5 Dec.");
  assert.doesNotMatch(JSON.stringify(reply), SELLING);
  assert.equal(replyForOutcome({ outcome: "allowance_spent", message }).message, "Your included scan is used for now.");
});

test("a calculator result that is not saved is still theirs, with no plan named", () => {
  const reply = buildRunCalculatorReply(
    {
      saved: false,
      calculatorResult: { summaryText: "Done" },
      saveDenied: {
        code: "quota_exceeded",
        feature: "tool_save",
        tier: "free",
        renews_at: null,
        upgrade_hint: "ocean",
        upgrade_url: "https://pelaris.io/pricing",
        message: "Pelaris Ocean and Pelaris Horizon save it to your profile.",
      },
    },
    "https://example.test/signed",
  );
  const denied = reply.saveDenied as Record<string, unknown>;
  assert.equal(denied.message, "This result is yours to use. Saving it to your profile isn't part of your current plan.");
  assert.equal(denied.link, "https://example.test/signed");
  assert.doesNotMatch(JSON.stringify(reply), SELLING);
});

test("descriptions, instructions and the README name no plan and no price", () => {
  assert.doesNotMatch(RUN_CALCULATOR_DESCRIPTION, SELLING);
  assert.doesNotMatch(read("README.md"), SELLING);
  const source = read("src/index.ts");
  const start = source.indexOf("instructions:");
  assert.doesNotMatch(source.slice(start, source.indexOf("});", start)), SELLING);
});

test("the instructions say what to do for someone new who has no intake", () => {
  const source = read("src/index.ts");
  const start = source.indexOf("instructions:");
  const text = source.slice(start, source.indexOf("});", start));
  assert.match(text, /get_onboarding_status/);
  assert.match(text, /offer to do/);
});

test("an injury shapes the weeks written next, not the sessions already written", () => {
  assert.doesNotMatch(RECORD_INJURY_DESCRIPTION, /automatically/);
  assert.match(RECORD_INJURY_DESCRIPTION, /weeks written from then on/);
  assert.match(RECORD_INJURY_DESCRIPTION, /already written stay/);
});

/** The training methods in the app, by id. */
const APP_METHODS = [
  "5_3_1", "coggan_zones", "crossfit_competitor", "daniels_vdot", "dup", "fitzgerald_80_20_tri",
  "friel_periodised", "galloway_method", "general_fitness", "gvt", "hal_higdon", "hanson_method",
  "hyrox_race_prep", "ironman_70_3", "ironman_full", "linear_progression", "maffetone",
  "oly_weightlifting", "pfitzinger", "phul", "polarised_cycling", "polarized_80_20", "powerbuilding",
  "sweet_spot_base", "swim_smooth", "tactical_barbell", "tempo_threshold", "total_immersion",
  "traditional_base", "trainerroad_tri", "tri_brick", "usrpt", "viada_hybrid",
];

test("the methods list is the app's, each once, with the right total", async () => {
  let load: (() => Promise<{ contents: Array<{ text: string }> }>) | undefined;
  registerMethodologiesResource({
    resource: (_name: string, _uri: string, _meta: unknown, handler: typeof load) => {
      load = handler;
    },
  } as never);
  assert.ok(load);
  const body = JSON.parse((await load()).contents[0].text) as {
    sports: Array<{ methodologies: Array<{ id: string }> }>;
    totalMethodologies: number;
  };
  const ids = body.sports.flatMap((s) => s.methodologies.map((m) => m.id));
  assert.deepEqual([...ids].sort(), [...APP_METHODS].sort());
  assert.equal(body.totalMethodologies, ids.length);
});
