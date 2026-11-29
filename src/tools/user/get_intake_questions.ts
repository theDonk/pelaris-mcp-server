/**
 * MCP Tool: get_intake_questions
 * Scope: profile:read
 *
 * The app's own intake questions for this athlete, read through the core `get_intake_questions`
 * over the coreToolsBridge: every question with its key, options and meaning, what is already
 * answered (including an intake started in the app and not finished), and what is still missing.
 * The assistant asks only what is missing and sends the answers to complete_intake with these keys
 * and values, so an intake done in a chat is the same intake as one done in the app.
 * Read only: it saves nothing.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { callCoreBridge } from "../shared/bridge_client.js";

export const GET_INTAKE_QUESTIONS_DESCRIPTION =
  "Get the Pelaris intake questions for this athlete: each question's key, choices and what it means, what they have already answered " +
  "(including an intake they started in the app), and what is still missing. Call this before complete_intake. " +
  "Ask only the missing questions, in your own words, then send the answers to complete_intake using the keys and values this returns.";

/** The fields of the core result the assistant needs, in a stable order. */
const QUESTION_RESULT_FIELDS = [
  "definitionId",
  "version",
  "questions",
  "latestRun",
  "answered",
  "otherAnswers",
  "missing",
  "renderedIntake",
  "draftAnswers",
] as const;

export function shapeIntakeQuestionsResult(result: Record<string, unknown>): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const key of QUESTION_RESULT_FIELDS) {
    if (result[key] !== undefined) projected[key] = result[key];
  }
  const missingCount = Array.isArray(result.missing) ? result.missing.length : 0;
  projected.missingCount = missingCount;
  projected.nextStepGuidance =
    missingCount > 0
      ? "Ask the athlete the missing questions, a few at a time, then call complete_intake with answers and freeText keyed exactly as the questions above."
      : "Every question has an answer. Confirm anything the athlete wants to change, then call complete_intake.";
  return projected;
}

export function registerGetIntakeQuestions(server: McpServer): void {
  server.registerTool(
    "get_intake_questions",
    {
      title: "Get Intake Questions",
      description: GET_INTAKE_QUESTIONS_DESCRIPTION,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Intake Questions" },
    },
    async () => {
      const requestId = generateRequestId();
      const start = Date.now();
      try {
        const claims = getRequestAuth();
        if (!claims || !hasScope(claims.scope, "profile:read")) {
          return { content: [{ type: "text" as const, text: "Error: profile:read scope required" }], isError: true };
        }

        const bridged = await callCoreBridge("get_intake_questions", claims.profile_id, {});
        if (!bridged.ok || bridged.result == null) {
          logToolCall({
            requestId,
            tool: "get_intake_questions",
            latencyMs: Date.now() - start,
            success: false,
            error: bridged.error ?? "bridge_failed",
          });
          return {
            content: [{ type: "text" as const, text: `Error reading the intake questions: ${bridged.error ?? "unknown error"}` }],
            isError: true,
          };
        }

        const result = scrubDocument(shapeIntakeQuestionsResult(bridged.result as Record<string, unknown>));
        logToolCall({
          requestId,
          tool: "get_intake_questions",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
      } catch (error) {
        logToolCall({
          requestId,
          tool: "get_intake_questions",
          latencyMs: Date.now() - start,
          success: false,
          error: (error as Error).message,
        });
        return { content: [{ type: "text" as const, text: `Error: ${(error as Error).message}` }], isError: true };
      }
    },
  );
}
