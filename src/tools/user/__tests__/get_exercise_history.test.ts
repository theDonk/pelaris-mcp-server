/**
 * Unit + contract tests for the get_exercise_history MCP tool (node:test, no extra dependencies).
 * Run after build: node --test dist/tools/user/__tests__/
 *
 * The bridge is stubbed with a local HTTP server (emulator mode: plain fetch, no ID token), so the tests prove
 * the wire contract: profileId comes from validated claims only, the lookup fields pass through, the bridge
 * result (including a starting-weight recommendation for a lift never logged) is returned, and failures surface
 * as isError instead of raw throws.
 */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { McpTokenClaims } from "../../../auth.js";

const capturedRequests: Array<Record<string, unknown>> = [];
let respondWith: Record<string, unknown> = {};
let destroyNextConnection = false;

const bridgeStub = http.createServer((req, res) => {
  if (destroyNextConnection) {
    destroyNextConnection = false;
    req.socket.destroy();
    return;
  }
  let data = "";
  req.on("data", (chunk) => {
    data += chunk;
  });
  req.on("end", () => {
    capturedRequests.push(JSON.parse(data) as Record<string, unknown>);
    res.writeHead(200, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify(respondWith));
  });
});
await new Promise<void>((resolve) => bridgeStub.listen(0, "127.0.0.1", resolve));
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.CF_BASE_URL = `http://127.0.0.1:${(bridgeStub.address() as AddressInfo).port}`;

const { GET_EXERCISE_HISTORY_DESCRIPTION, registerGetExerciseHistory } = await import("../get_exercise_history.js");
const { runWithAuth } = await import("../../../request-context.js");

after(() => {
  bridgeStub.closeAllConnections?.();
  bridgeStub.close();
});

const claims: McpTokenClaims = {
  sub: "pseudonym_test",
  scope: "training:read",
  platform: "test",
  profile_id: "profile_test_1",
  exp: 0,
  iat: 0,
};

interface CapturedTool {
  name: string;
  title: string;
  description: string;
  schema: Record<string, unknown>;
  annotations: Record<string, unknown>;
  handler: (params: { exerciseName?: string; exerciseId?: string; limit?: number }) => Promise<{
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  }>;
}

function captureRegistration(): CapturedTool {
  let captured: CapturedTool | null = null;
  const fakeServer = {
    registerTool: (name: string, config: Record<string, unknown>, handler: unknown) => {
      captured = {
        name,
        title: config.title as string,
        description: config.description as string,
        schema: config.inputSchema as Record<string, unknown>,
        annotations: config.annotations as Record<string, unknown>,
        handler: handler as CapturedTool["handler"],
      };
    },
  };
  registerGetExerciseHistory(fakeServer as unknown as Parameters<typeof registerGetExerciseHistory>[0]);
  assert.ok(captured, "tool registration captured");
  return captured;
}

test("registers with the exact name, a human title and read-only annotations", () => {
  const tool = captureRegistration();
  assert.equal(tool.name, "get_exercise_history");
  assert.ok(typeof tool.title === "string" && tool.title.length > 0);
  assert.equal(tool.annotations.title, tool.title);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.description, GET_EXERCISE_HISTORY_DESCRIPTION);
  assert.ok(tool.description.includes("similarLiftRecommendation"), "description says what a never-logged lift returns");
  for (const field of ["exerciseName", "exerciseId", "limit"]) assert.ok(field in tool.schema, field);
});

test("denies without auth context and without training:read scope, never touching the bridge", async () => {
  const tool = captureRegistration();
  const callsBefore = capturedRequests.length;

  const noAuth = await tool.handler({ exerciseName: "Bench Press" });
  assert.equal(noAuth.isError, true);
  assert.equal(noAuth.content[0].text, "Error: training:read scope required");

  const wrongScope = await runWithAuth({ ...claims, scope: "training:write" }, () =>
    tool.handler({ exerciseName: "Bench Press" }),
  );
  assert.equal(wrongScope.isError, true);

  assert.equal(capturedRequests.length, callsBefore, "bridge must not be called on scope denial");
});

test("passes profileId from claims and only the named fields; returns the starting-weight recommendation", async () => {
  const tool = captureRegistration();
  respondWith = {
    ok: true,
    tool: "get_exercise_history",
    result: {
      exercises: [],
      notFound: true,
      similarLiftRecommendation: { suggestedWeightKg: 60 },
    },
  };

  const response = await runWithAuth(claims, () => tool.handler({ exerciseName: "Incline Dumbbell Press" }));
  assert.notEqual(response.isError, true);

  const request = capturedRequests.at(-1);
  assert.ok(request);
  assert.equal(request.tool, "get_exercise_history");
  assert.equal(request.profileId, "profile_test_1");
  assert.deepEqual(request.input, { exerciseName: "Incline Dumbbell Press" });

  const parsed = JSON.parse(response.content[0].text) as Record<string, unknown>;
  assert.deepEqual(parsed, respondWith.result);
});

test("maps a failed bridge envelope to isError with errorDetail JSON", async () => {
  const tool = captureRegistration();
  respondWith = { ok: false, tool: "get_exercise_history", error: "history unavailable", errorDetail: { retryable: true } };

  const response = await runWithAuth(claims, () => tool.handler({ exerciseName: "Squat" }));
  assert.equal(response.isError, true);
  const [first, second] = response.content[0].text.split("\n");
  assert.equal(first, "Error reading exercise history: history unavailable");
  assert.deepEqual(JSON.parse(second), { retryable: true });
});

test("transport failure surfaces as isError, never a raw throw", async () => {
  const tool = captureRegistration();
  destroyNextConnection = true;

  const response = await runWithAuth(claims, () => tool.handler({ exerciseName: "Squat" }));
  assert.equal(response.isError, true);
  assert.ok(response.content[0].text.startsWith("Error: "));
});
