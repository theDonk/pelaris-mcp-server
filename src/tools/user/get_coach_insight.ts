/**
 * MCP Tool: get_coach_insight
 * Scope: coach:read
 *
 * Reads the note your Pelaris coach wrote for today, from the app's own backend
 * (`get_training_truth` with `include_brief`). The words are the coach's; this tool
 * only passes them on, with the week's counts and a link. When there is no note
 * (older backend, writer off, nothing to say yet) the only text is the consistency
 * line from the week's counts.
 *
 * 1.4.1 D2 (connector truth): the week's session counts come from the app's
 * backend (`get_training_truth` over the coreToolsBridge), the one "Program X of Y plus
 * bonus" the app's debrief shows, instead of a count of the last 7 days of diary rows
 * against a guessed weekly target. The trailing-window volume comparison stays, but now
 * says "in the last 7 days" so it never reads as the week's count.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { scrubDocument } from "../../scrubber.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { readTrainingTruth, type TruthReader, type TruthWeekCounts } from "../shared/training_truth.js";
import { ENTRY_LINK_TRAIN, mintSignedEntryLink } from "../shared/entry_links.js";

/** The program truth this tool reads, injectable for tests. */
export interface CoachInsightDeps {
  truth: TruthReader;
  /** Mints the one-tap link to the app; the plain link when minting fails. */
  link?: typeof mintSignedEntryLink;
}

/**
 * The consistency insight from the week's counts. Pure (exported for tests). The numbers are the
 * backend's; this only words them. Null when there is nothing true to say.
 */
export function consistencyInsight(counts: TruthWeekCounts | null): { type: string; text: string; confidence: "high"; context: string } | null {
  if (counts == null) return null;
  const bonus = counts.bonusCompleted > 0 ? ` (plus ${counts.bonusCompleted} bonus beyond the program)` : "";
  if (counts.basis === "program" && counts.programPlanned > 0) {
    const done = counts.programCompleted >= counts.programPlanned;
    return {
      type: "consistency",
      text: done
        ? `All ${counts.programPlanned} program sessions done this week${bonus}. Consistency is building.`
        : `${counts.programCompleted} of ${counts.programPlanned} program sessions done this week${bonus}.`,
      confidence: "high",
      context: "weekly_completion",
    };
  }
  if (counts.totalCompleted > 0) {
    return {
      type: "consistency",
      text: `${counts.totalCompleted} ${counts.totalCompleted === 1 ? "session" : "sessions"} done this week, none from a program plan.`,
      confidence: "high",
      context: "weekly_completion",
    };
  }
  return null;
}

export function registerGetCoachInsight(
  server: McpServer,
  deps: CoachInsightDeps = { truth: readTrainingTruth },
): void {
  server.registerTool(
    "get_coach_insight",
    {
      title: "Get Coach Insight",
      description: "Read the note your Pelaris coach wrote for today, from your own training. Share it in the coach's words.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Coach Insight" },
    },
    async () => {
      const requestId = generateRequestId();
      const start = Date.now();

      try {
        const claims = getRequestAuth();
        if (!claims || !hasScope(claims.scope, "coach:read")) {
          return {
            content: [{ type: "text" as const, text: "Error: coach:read scope required" }],
            isError: true,
          };
        }

        const profileId = claims.profile_id;

        // The app's note for today, and the week's counts, from one backend read. Asking counts as an open:
        // the backend writes the note if there is none yet.
        const truth = await deps.truth(profileId, { include_brief: true });
        const notes = (truth?.brief?.notes ?? []).map((n) => ({
          label: n.label,
          headline: n.headline ?? "",
          text: n.text,
        }));

        // With no note, the consistency line from the counts is the only text; with one, the coach speaks.
        const fallback = notes.length === 0 ? consistencyInsight(truth?.weekCounts ?? null) : null;
        const mint = deps.link ?? mintSignedEntryLink;
        const link = await mint("train", claims).catch(() => ENTRY_LINK_TRAIN);

        const result = scrubDocument({
          from: "Pelaris coach",
          day: truth?.brief?.day ?? truth?.today ?? null,
          notes,
          ...(fallback ? { insights: [{ type: fallback.type, text: fallback.text }] } : {}),
          ...(truth?.weekCounts ? { weekCounts: { weekStarting: truth.week.weekId, weekEnding: truth.week.weekEndId, ...truth.weekCounts } } : {}),
          link,
        } as Record<string, unknown>);

        logToolCall({
          requestId,
          tool: "get_coach_insight",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });

        return {
          content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        logToolCall({
          requestId,
          tool: "get_coach_insight",
          latencyMs: Date.now() - start,
          success: false,
          error: (error as Error).message,
        });
        return {
          content: [{ type: "text" as const, text: `Error: ${(error as Error).message}` }],
          isError: true,
        };
      }
    },
  );
}
