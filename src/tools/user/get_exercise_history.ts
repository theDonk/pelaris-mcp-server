/**
 * MCP Tool: get_exercise_history
 * Scope: training:read
 *
 * One exercise's logged history (past sets, weights, reps, estimated one-rep max, personal bests), read through the
 * wayfinder core `get_exercise_history` over the coreToolsBridge. No local maths: the server-side tool is the single
 * source of truth, and this wrapper stays wrapper-only (auth/scope/logging/scrub).
 *
 * For an exercise the athlete has never logged, the result carries `similarLiftRecommendation`: a starting weight
 * worked out from their similar lifts, with how long ago they did them. The same maths the in-app coach uses.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { callCoreBridge } from "../shared/bridge_client.js";
import { bridgeFailureResponse, unwrapBridgeResult } from "../shared/core_adapter.js";

export const GET_EXERCISE_HISTORY_DESCRIPTION =
  "Look up the athlete's logged history for one exercise: past sets, weights, reps, estimated " +
  "one-rep max and personal bests. For an exercise they have never logged, the result carries " +
  "similarLiftRecommendation, a starting weight worked out from their similar lifts with how long " +
  "ago they did them. With no exercise named, returns their most recently performed exercises. Read only.";

export function registerGetExerciseHistory(server: McpServer): void {
  server.registerTool(
    "get_exercise_history",
    {
      title: "Get Exercise History",
      description: GET_EXERCISE_HISTORY_DESCRIPTION,
      inputSchema: {
        exerciseName: z.string().min(1).max(200).optional()
          .describe("The movement name, e.g. 'Barbell Bench Press'. Matched without regard to case."),
        exerciseId: z.string().min(1).max(200).optional()
          .describe("The catalog exercise id, when known. Takes the place of the name."),
        limit: z.number().int().min(1).max(50).optional()
          .describe("When no exercise is named, how many recent exercises to return."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Exercise History" },
    },
    async ({ exerciseName, exerciseId, limit }) => {
      const requestId = generateRequestId();
      const start = Date.now();
      try {
        const claims = getRequestAuth();
        if (!claims || !hasScope(claims.scope, "training:read")) {
          return {
            content: [{ type: "text" as const, text: "Error: training:read scope required" }],
            isError: true,
          };
        }

        const bridged = await callCoreBridge("get_exercise_history", claims.profile_id, {
          ...(exerciseName !== undefined ? { exerciseName } : {}),
          ...(exerciseId !== undefined ? { exerciseId } : {}),
          ...(limit !== undefined ? { limit } : {}),
        });

        const failure = bridgeFailureResponse(bridged, "reading exercise history");
        if (failure) {
          logToolCall({
            requestId,
            tool: "get_exercise_history",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: false,
            error: bridged.error ?? "unknown error",
          });
          return failure;
        }

        const result = unwrapBridgeResult(bridged);
        logToolCall({
          requestId,
          tool: "get_exercise_history",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });

        return { content: [{ type: "text" as const, text: JSON.stringify(scrubDocument(result), null, 2) }] };
      } catch (error) {
        logToolCall({
          requestId,
          tool: "get_exercise_history",
          latencyMs: Date.now() - start,
          success: false,
          error: (error as Error).message,
        });
        return { content: [{ type: "text" as const, text: `Error: ${(error as Error).message}` }], isError: true };
      }
    },
  );
}
