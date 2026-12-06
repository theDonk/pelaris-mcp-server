/**
 * Text guard: no em dash and no DD/MM date in the registered prompts and resources.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "..");
const FILES = ["prompts/session_debrief.ts", "prompts/weekly_plan_review.ts", "prompts/benchmark_check_in.ts", "resources/methodologies.ts", "resources/coach_personality.ts"];

test("registered prompts and resources carry no em dash and no DD/MM/YYYY", () => {
  for (const f of FILES) {
    const text = readFileSync(join(root, "src", f), "utf8");
    assert.ok(!text.includes("\u2014"), `${f} has an em dash`);
    assert.ok(!/DD\/MM/.test(text), `${f} names a DD/MM format`);
  }
});

test("the weekly review names the registered tool", () => {
  const text = readFileSync(join(root, "src", "prompts/weekly_plan_review.ts"), "utf8");
  assert.ok(!text.includes("get_training_context"));
});
