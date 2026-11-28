/**
 * Wave 2 C1 (1.6.6): Pin Pelaris MCP server instructions, tool descriptions, and
 * metadata for chat-initiated background program builds while preserving
 * medical/AI disclosures and zero internal codename leaks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerCompleteIntake } from "../complete_intake.js";
import { GENERATE_PROGRAM_DESCRIPTION } from "../generate_program.js";
import { hasDash } from "./mcp_harness.js";

const root = new URL("../../../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), "utf8");

function serverInstructions(): string {
  const source = read("src/index.ts")
    .replace(/\r\n/g, "\n")
    .replace(/^\s*\/\/.*$/gm, "");
  const start = source.indexOf("instructions:");
  assert.ok(start > 0, "found the instructions");
  const end = source.indexOf("});", start);
  const block = source.slice(start, end);
  return [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("");
}

test("server instructions guide background generate_program + get_program_status polling", () => {
  const text = serverInstructions();
  assert.ok(text.includes("complete_intake"));
  assert.ok(text.includes("generate_program to start building their program in Pelaris"));
  assert.ok(text.includes("get_program_status"));
});

test("connector-cert medical and AI disclosures remain intact", () => {
  const text = serverInstructions();
  for (const needle of ["not medical", "Do not diagnose or treat", "licensed professional", "All coaching output is AI-generated."]) {
    assert.ok(text.includes(needle), needle);
  }
});

test("new server instruction prose and tool descriptions contain no em/en dashes or internal names", () => {
  const text = serverInstructions();
  const added = text.slice(text.indexOf("When get_onboarding_status"));
  assert.equal(hasDash(added), false);
  assert.equal(hasDash(GENERATE_PROGRAM_DESCRIPTION), false);
  assert.doesNotMatch(GENERATE_PROGRAM_DESCRIPTION, /wayfinder|moonshot/i);
  assert.doesNotMatch(text, /wayfinder|moonshot/i);
});

test("complete_intake points to starting program builds via generate_program", () => {
  let description = "";
  registerCompleteIntake({
    registerTool: (_name: string, config: { description?: string }) => {
      description = config.description ?? "";
    },
  } as never);
  assert.ok(description.includes("generate_program to start building their program in Pelaris"));
  assert.equal(hasDash(description), false);
});

test("README, server.json and package.json match 2.4.0 with clean C1 wording", () => {
  const readme = read("README.md");
  assert.ok(readme.includes("Start building a personalized training program in Pelaris"));
  const server = JSON.parse(read("server.json")) as { version: string; description: string };
  const pkg = JSON.parse(read("package.json")) as { version: string };
  assert.equal(server.version, "2.4.0");
  assert.equal(pkg.version, server.version);
  assert.equal(hasDash(server.description), false);
  assert.doesNotMatch(server.description, /wayfinder|moonshot/i);
});
