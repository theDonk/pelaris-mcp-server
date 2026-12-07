/**
 * MCP Tool: get_active_program
 * Scope: training:read
 *
 * Returns the user's active training program(s) with structure details.
 *
 * 1.4.1 D2 (connector truth): the week, phase, schedule, build state and
 * completion come from the app's backend (`get_training_truth` over the
 * coreToolsBridge), the same answer the app shows. This tool no longer works out a
 * week from the queue's sessions. It still reads the queue documents for the fields
 * the truth does not carry (type, weekly overviews, per-session coach-note flags).
 * Existing output fields keep their names; plain-language fields are added.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getActiveQueueDocuments, profileSubcollection } from "../../firestore-client.js";
import { scrubDocument } from "../../scrubber.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { NO_RUNNING_PROGRAM_MESSAGE, adaptationFieldsFor, lastBuildOf, newestQueueMsOf, withSignedAdaptationLink } from "../shared/program-utils.js";
import { weekSessionsAsStored } from "../shared/stored_session.js";
import { mintSignedEntryLink, type HandoffClaimsLike } from "../shared/entry_links.js";
import { attachCard, cardToolMeta, type CardReply } from "../../cards/card_shell.js";
import { currentHostProfile, type HostProfile } from "../../cards/host.js";
import { WEEK_CARD, WEEK_CARD_OPEN_ROUTE, buildWeekCardData } from "../../cards/week_card.js";
import {
  TRUTH_UNAVAILABLE_MESSAGE,
  WEEK_MEANING_NOTE,
  nextWeekFields,
  type TruthWeekSession,
  programTruthFields,
  readTrainingTruth,
  type TruthProgram,
  type TruthReader,
} from "../shared/training_truth.js";

type Raw = Record<string, unknown>;

/**
 * Adds the Week card to a successful reply. The text stays exactly as it was; the card's
 * data rides in the result's _meta. The one-tap link is minted only when a card is
 * drawn, and any failure leaves the plain text reply.
 */
export async function withWeekCard(
  reply: CardReply,
  result: Record<string, unknown>,
  claims: HandoffClaimsLike | null | undefined,
  mint: typeof mintSignedEntryLink = mintSignedEntryLink,
  host: HostProfile = currentHostProfile(),
): Promise<CardReply> {
  return attachCard(reply, WEEK_CARD, {
    build: () => buildWeekCardData(result, null),
    link: { field: "openUrl", route: WEEK_CARD_OPEN_ROUTE, claims, mint },
    host,
  });
}

/** The reads this tool makes, injectable for tests. */
export interface ActiveProgramDeps {
  truth: TruthReader;
  queueDocs: (profileId: string) => Promise<{ queueDocs: Array<{ id: string; data: () => Raw | undefined }> }>;
  /** The newest build jobs, newest first. A failed read is "no failed build", never an error. */
  jobs?: (profileId: string) => Promise<Array<{ data: () => Raw | undefined }>>;
}

const DEFAULT_DEPS: ActiveProgramDeps = {
  truth: readTrainingTruth,
  queueDocs: getActiveQueueDocuments,
  jobs: async (profileId) =>
    (await profileSubcollection(profileId, "generation_jobs").orderBy("createdAt", "desc").limit(5).get()).docs,
};

/**
 * One program's answer: the existing field names, filled from the truth, plus the
 * added plain-language fields. Pure (exported for tests).
 */
export function shapeActiveProgram(truth: TruthProgram, queue: Raw | undefined): Raw {
  const sessionFlags = new Map<string, Raw>();
  for (const s of (queue?.sessions as Raw[] | undefined) ?? []) {
    if (typeof s.id === "string") sessionFlags.set(s.id, s);
  }
  const isProgram = truth.kind === "program";
  // The stored name and day part, a two-a-day in the app's order (the week card reads this reply).
  const stored = {
    ...truth,
    currentWeekSessions: weekSessionsAsStored(truth.currentWeekSessions, queue?.sessions),
    ...(Array.isArray(truth.nextWeekSessions) ? { nextWeekSessions: weekSessionsAsStored(truth.nextWeekSessions, queue?.sessions) } : {}),
  };
  const withFlags = (s: TruthWeekSession) => {
    const flags = s.sessionId != null ? sessionFlags.get(s.sessionId) : undefined;
    return {
      sessionId: s.sessionId,
      focus: s.focus,
      slotType: s.slotType,
      isCompleted: s.isCompleted,
      isSkipped: s.isSkipped === true,
      scheduledDate: s.scheduledDate,
      ...(s.timeOfDay ? { timeOfDay: s.timeOfDay } : {}),
      // Only when the server sent a stored length (mostly absent); never estimated here.
      ...(typeof s.durationMinutes === "number" && Number.isFinite(s.durationMinutes) ? { durationMinutes: s.durationMinutes } : {}),
      hasCoachNote: !!flags?.coach_note,
      adaptationApplied: (flags?.adaptation_applied as boolean | undefined) ?? false,
    };
  };
  return {
    programId: truth.queueId,
    title: truth.title,
    type: (queue?.type as string | undefined) ?? null,
    totalSessions: truth.completion.sessionsTotal,
    completedSessions: truth.completion.sessionsCompleted,
    completionPercent: truth.completion.completionPercent,
    // The program's declared length when it has one (a rolling program builds later weeks as you train).
    totalWeeks: isProgram ? (truth.declaredWeeks ?? truth.builtThroughWeek) : 0,
    currentWeek: truth.currentWeek,
    currentPhase: truth.phase ? { phase: truth.phase.phase, focus: truth.phase.focus } : null,
    currentWeekSessions: stored.currentWeekSessions.map(withFlags),
    ...nextWeekFields(stored, withFlags),
    weeklyOverviews: queue?.weekly_overviews ?? null,
    generationStatus: truth.generationStatus,
    ...programTruthFields(truth),
    ...adaptationFieldsFor(queue ?? {}, truth.buildState),
  };
}

export function registerGetActiveProgram(server: McpServer, deps: ActiveProgramDeps = DEFAULT_DEPS): void {
  server.registerTool(
    "get_active_program",
    {
      title: "Get Active Program",
      description:
        "View your current training programs with progress, phase, weekly structure, and session details. " +
        "Weeks are Monday to Sunday in your own timezone, \"Week N\" is the number the Pelaris app shows, and next week is the following Monday to Sunday. " +
        "A session carries durationMinutes only when Pelaris has a stored length for it; it is never estimated.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Active Program" },
      ...(cardToolMeta(WEEK_CARD) ? { _meta: cardToolMeta(WEEK_CARD) } : {}),
    },
    async () => {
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

        const profileId = claims.profile_id;

        // Use profile.active_queues as source of truth (matches Flutter app)
        const [truth, { queueDocs }, jobs] = await Promise.all([
          deps.truth(profileId),
          deps.queueDocs(profileId),
          deps.jobs ? deps.jobs(profileId).catch(() => []) : Promise.resolve([]),
        ]);
        // A failed build with no program since is told, beside a running plan too.
        const lastBuild = lastBuildOf(jobs, newestQueueMsOf(queueDocs));

        if (queueDocs.length === 0) {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ programs: [], message: NO_RUNNING_PROGRAM_MESSAGE, ...(lastBuild ? { lastBuild } : {}) }) }],
          };
        }
        if (truth == null) {
          logToolCall({ requestId, tool: "get_active_program", userPseudonym: claims.sub, latencyMs: Date.now() - start, success: false, error: "truth_unavailable" });
          return { content: [{ type: "text" as const, text: `Error: ${TRUTH_UNAVAILABLE_MESSAGE}` }], isError: true };
        }

        const queueById = new Map(queueDocs.map((doc) => [doc.id, doc.data()]));
        const programs = await withSignedAdaptationLink(
          truth.programs.map((p) => shapeActiveProgram(p, queueById.get(p.queueId))),
          claims,
        );

        const result = scrubDocument({
          weekNote: WEEK_MEANING_NOTE,
          programs,
          primaryProgramId: truth.primaryQueueId,
          asOf: truth.asOf,
          today: truth.today,
          ...(lastBuild ? { lastBuild } : {}),
        } as Record<string, unknown>);

        logToolCall({
          requestId,
          tool: "get_active_program",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });

        return withWeekCard(
          { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] },
          result,
          claims,
        );
      } catch (error) {
        logToolCall({
          requestId,
          tool: "get_active_program",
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
