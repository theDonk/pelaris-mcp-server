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
  "Saves the athlete's intake answers to their Pelaris profile. Returns what still needs answering when a required safety answer is missing.";

const yesNo = z.union([z.enum(["yes", "no"]), z.boolean()]);

/**
 * The intake answers the server reads, with typed keys. Unknown keys are still accepted
 * (passthrough) because older assistants send free-form keys; the server ignores what it
 * does not read. is_pregnant and has_injuries are the two safety answers: when either is
 * absent the server replies with a clarification, never a silent "no".
 */
export const intakeAnswersSchema = z
  .object({
    is_pregnant: yesNo.optional().describe("Safety answer: is the athlete pregnant (yes or no). Needed before intake can complete."),
    pregnancy_trimester: z.string().max(40).optional().describe("Trimester, when is_pregnant is yes."),
    has_injuries: yesNo.optional().describe("Safety answer: does the athlete have injuries (yes or no). Needed before intake can complete."),
    injury_areas: z
      .array(z.enum(["knee", "shoulder", "lower_back", "ankle_foot", "hip", "other"]))
      .optional()
      .describe("Where the injuries are, when has_injuries is yes."),
    goal_picks: z
      .array(z.enum(["get_stronger", "race_event", "build_fitness", "move_feel_better"]))
      .optional()
      .describe("The athlete's main goals."),
    activities: z
      .array(
        z.object({
          id: z.enum([
            "strength", "run", "ride", "swim", "sport", "hyrox", "crossfit", "yoga", "pilates",
            "rowing", "hiking", "walking", "boxing", "climbing", "other",
          ]),
          state: z.enum(["active", "used_to", "interested"]).describe("Doing it now, did it before, or wants to try it."),
          sessions_per_week: z.number().min(0).max(21).optional(),
          minutes_per_session: z.number().min(5).max(360).optional(),
        }),
      )
      .optional()
      .describe("Activities the athlete does, used to do, or is interested in."),
    training_environment: z.enum(["gym", "home", "outdoor", "pool", "mixed"]).optional().describe("Where they train."),
    equipment: z.array(z.string()).optional().describe("Equipment available to them."),
    preferred_day_parts: z
      .record(z.array(z.enum(["morning", "evening"])))
      .optional()
      .describe("Day name to the parts of that day they can train, e.g. { monday: ['morning'] }."),
    sessions_per_week: z.number().optional().describe("Sessions per week they want."),
    event_name: z.string().optional().describe("Name of a target event."),
    event_distance: z.string().optional().describe("Distance of a target event."),
    event_date: z.string().optional().describe("Date of a target event, YYYY-MM-DD."),
    event_target_value: z.number().optional().describe("Target result for the event, e.g. a finish time in minutes."),
    experience_level: z.string().optional().describe("Training experience level."),
    preferred_units: z.string().optional().describe("Preferred units, metric or imperial."),
    birth_year: z.number().optional().describe("Four-digit birth year."),
    gender: z.string().optional().describe("Gender, as the athlete states it."),
    north_star_raw: z.string().optional().describe("Free text: what they want most, in their words."),
    current_training_raw: z.string().optional().describe("Free text: what they do now."),
    injury_notes_raw: z.string().optional().describe("Free text: injury details."),
    open_context_raw: z.string().optional().describe("Free text: anything else they said."),
    // Earlier shorthand keys, still accepted.
    injuries: z.unknown().optional().describe("Older shorthand for has_injuries and injury_areas."),
    goal: z.unknown().optional().describe("Older shorthand for goal_picks."),
    experience: z.unknown().optional().describe("Older shorthand for experience_level."),
  })
  .passthrough();

export function registerCompleteIntake(server: McpServer): void {
  server.registerTool(
    "complete_intake",
    {
      title: "Complete Intake",
      description: COMPLETE_INTAKE_DESCRIPTION,
      inputSchema: {
        answers: intakeAnswersSchema.describe("Structured intake answers gathered from the athlete. Unknown extra keys are accepted."),
        freeText: z.record(z.unknown()).optional().describe("Optional free-text fields, e.g. { north_star_raw: '...' }"),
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
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  { status: "clarification_required", message: "More information is needed before intake can be completed safely.", missing: result.missing },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const programLink = (result.status ?? "completed") === "completed"
          ? await mintSignedEntryLink("program", claims)
          : undefined;
        const projected = shapeCompleteIntakeResult(result, programLink);

        return { content: [{ type: "text" as const, text: JSON.stringify(scrubDocument(projected), null, 2) }] };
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
