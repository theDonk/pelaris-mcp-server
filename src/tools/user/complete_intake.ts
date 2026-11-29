/**
 * MCP Tool: complete_intake
 * Scope: training:write (no profile:write scope exists; mirrors update_user_profile)
 *
 * Lets the coach/agent complete a user's intake conversationally and persist it
 * (intake run doc + profile projection) via the wayfinder core `complete_intake`
 * over the coreToolsBridge. The coach gathers the structured answers (and may
 * supply a QUALITY projection it standardised), then calls this; the server
 * derives the SAFETY-critical fields (pregnancy/injury/demographics) from the
 * answers verbatim and refuses to silently complete when a blocking safety
 * answer (is_pregnant) is missing, returning a clarification the coach must ask.
 *
 * Programs are built in Pelaris, not in the chat (connector rev 2.1, 22/10/2026).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkWriteRateLimit } from "../../middleware/rate-limiter.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { callCoreBridge } from "../shared/bridge_client.js";
import { ENTRY_LINK_PROGRAM, mintSignedEntryLink } from "../shared/entry_links.js";
import { intakeAnswersSchema, intakeFreeTextSchema, warningsOf, describeIntakeWarnings } from "./intake_input.js";
import { INTAKE_DEFINITION_ID, INTAKE_DEFINITION_VERSION } from "../../generated/intake_definition.js";

const INTAKE_RESPONSE_FIELDS = [
  "status",
  "message",
  "recommendedDurationWeeks",
  "goals",
  "missing",
] as const;

/**
 * Project user-facing fields from the core intake result and attach the
 * program-creation entry link + clear next step once intake is complete.
 * `programLink` is the signed hand-off link the handler minted; without it the
 * core's plain link (or the plain constant) is used.
 */
export function shapeCompleteIntakeResult(
  result: Record<string, unknown>,
  programLink?: string,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const key of INTAKE_RESPONSE_FIELDS) {
    if (result[key] !== undefined) projected[key] = result[key];
  }
  if (projected.status === undefined) projected.status = "completed";
  if (projected.status === "completed") {
    const continuationUrl =
      programLink && programLink.length > 0
        ? programLink
        : typeof result.continuationUrl === "string" && result.continuationUrl.length > 0
        ? result.continuationUrl
        : ENTRY_LINK_PROGRAM;
    projected.continuationUrl = continuationUrl;
    projected.nextStep = "generate_program";
    projected.nextStepGuidance =
      `Intake is saved. You can call generate_program to start building the training program in Pelaris, ` +
      `or share ${continuationUrl} so they can review or refine it in Pelaris.`;
  }
  return projected;
}

export const COMPLETE_INTAKE_DESCRIPTION =
  "Saves the athlete's intake answers to their Pelaris profile, with the same questions, keys and values as the Pelaris app. " +
  "Earlier answers are kept, so send what the athlete told you. Returns what still needs answering when a required safety answer is missing, " +
  "and a note for any answer it did not understand.";

/**
 * The answers and free text are built from the app's intake definition (intake_input.ts, from
 * src/generated/intake_definition.ts), so a chat intake uses the app's own keys and values.
 * Never hand-write an intake field here: regenerate with npm run generate:intake.
 */
export { intakeAnswersSchema, intakeFreeTextSchema } from "./intake_input.js";

export function registerCompleteIntake(server: McpServer): void {
  server.registerTool(
    "complete_intake",
    {
      title: "Complete Intake",
      description: COMPLETE_INTAKE_DESCRIPTION,
      inputSchema: {
        answers: intakeAnswersSchema.describe(
          `The athlete's answers, keyed as the Pelaris app keys them (intake ${INTAKE_DEFINITION_ID} version ${INTAKE_DEFINITION_VERSION}). ` +
            "Send only what the athlete told you; earlier answers are kept. Send a key as null or an empty list when the athlete takes an answer back. " +
            "Unknown keys are accepted and come back as warnings.",
        ),
        freeText: intakeFreeTextSchema.optional(),
        projection: z.record(z.unknown()).optional().describe(
          "Optional quality projection you standardised (intakeSummary, detectedMethodologyId, recommendedDurationWeeks, goals, a non-safety trainingContextProjection). Safety fields here are ignored; the answers are authoritative.",
        ),
        runId: z.string().max(120).optional().describe("Optional intake run id; generated if omitted."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false, title: "Complete Intake" },
    },
    async (params) => {
      const requestId = generateRequestId();
      const start = Date.now();
      try {
        const claims = getRequestAuth();
        if (!claims || !hasScope(claims.scope, "training:write")) {
          return { content: [{ type: "text" as const, text: "Error: training:write scope required" }], isError: true };
        }
        const rateLimitError = checkWriteRateLimit(claims.sub);
        if (rateLimitError) {
          return { content: [{ type: "text" as const, text: `Error: ${rateLimitError}` }], isError: true };
        }

        const bridged = await callCoreBridge("complete_intake", claims.profile_id, {
          ...(params.runId ? { runId: params.runId } : {}),
          answers: params.answers,
          ...(params.freeText ? { freeText: params.freeText } : {}),
          ...(params.projection ? { projection: params.projection } : {}),
        });

        if (!bridged.ok || bridged.result == null) {
          return {
            content: [{ type: "text" as const, text: `Error completing intake: ${bridged.error ?? "unknown error"}` }],
            isError: true,
          };
        }

        const result = bridged.result as Record<string, unknown>;
        // Keys or values the server did not know: saved around, never rejected. Returned in plain
        // words the model can act on, and as data.
        const warnings = warningsOf(result);
        const warningsNote = describeIntakeWarnings(warnings);
        const withWarnings = (body: Record<string, unknown>): Record<string, unknown> =>
          warnings.length > 0 ? { ...body, warnings, warningsNote } : body;
        logToolCall({
          requestId,
          tool: "complete_intake",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });

        // Clarification-required: surface the questions for the coach to ask;
        // NOT an error (it is the safe, expected path when a blocking safety
        // answer is missing). The coach asks, then re-calls with the answer.
        if (result.status === "clarification_required") {
          const clarification = scrubDocument(withWarnings({
            status: "clarification_required",
            message: "More information is needed before intake can be completed safely.",
            missing: result.missing,
          }));
          return {
            content: [{ type: "text" as const, text: JSON.stringify(clarification, null, 2) }],
            structuredContent: clarification,
          };
        }

        const programLink = (result.status ?? "completed") === "completed"
          ? await mintSignedEntryLink("program", claims)
          : undefined;
        const projected = scrubDocument(withWarnings(shapeCompleteIntakeResult(result, programLink)));

        return { content: [{ type: "text" as const, text: JSON.stringify(projected, null, 2) }], structuredContent: projected };
      } catch (error) {
        logToolCall({
          requestId,
          tool: "complete_intake",
          latencyMs: Date.now() - start,
          success: false,
          error: (error as Error).message,
        });
        return { content: [{ type: "text" as const, text: `Error: ${(error as Error).message}` }], isError: true };
      }
    },
  );
}
