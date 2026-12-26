/**
 * MCP Tool: get_session_details
 * Scope: training:read
 *
 * Returns detailed session data including exercises, sets, reps, weights, and feedback.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getActiveQueueDocuments, profileSubcollection } from "../../firestore-client.js";
import { rowingPaceOf, sessionNameOf, timeOfDayOf } from "../shared/stored_session.js";
import { scrubDocument } from "../../scrubber.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { callCoreBridge } from "../shared/bridge_client.js";
import { sessionSourcesFromLinkedEntries } from "../shared/session_sources.js";
import { readBlockFormat } from "../shared/core_adapter.js";
import { mintSignedEntryLink, type HandoffClaimsLike, withOpenInPelaris } from "../shared/entry_links.js";
import { attachCard, cardToolMeta, type CardReply } from "../../cards/card_shell.js";
import { currentHostProfile, type HostProfile } from "../../cards/host.js";
import { SESSION_CARD, SESSION_CARD_START_ROUTE, buildSessionCardData } from "../../cards/session_card.js";

/**
 * Adds the Session card to a successful reply. The text stays exactly as it was; the
 * card's data rides in the result's _meta. The one-tap link is minted only when a card
 * is drawn, and any failure leaves the plain text reply.
 */
export async function withSessionCard(
  reply: CardReply,
  session: Record<string, unknown>,
  claims: HandoffClaimsLike | null | undefined,
  mint: typeof mintSignedEntryLink = mintSignedEntryLink,
  host: HostProfile = currentHostProfile(),
): Promise<CardReply> {
  return attachCard(reply, SESSION_CARD, {
    build: () => buildSessionCardData(session, null),
    link: { field: "startUrl", route: SESSION_CARD_START_ROUTE, claims, mint },
    host,
  });
}

const OPEN_TARGET_WORDS: Record<number, string> = { [-101]: "AMRAP", [-102]: "failure", [-103]: "max" };

/** An open set is stored as a negative number: callers get null reps and the words (`targetRepsLabel: "AMRAP"`). */
function repsFields(key: "targetReps" | "actualReps", value: unknown): Record<string, unknown> {
  if (typeof value === "number" && value < 0) return { [key]: null, [`${key}Label`]: OPEN_TARGET_WORDS[value] ?? "open set" };
  return { [key]: value ?? null };
}

export function mapDiarySessionSet(s: Record<string, unknown>): Record<string, unknown> {
  if (s.type === "strength") {
    const targetDurationSec = s.target_duration_sec ?? null;
    const actualDurationSec = s.actual_duration_sec ?? null;
    const holdSec =
      typeof actualDurationSec === "number" && actualDurationSec > 0
        ? actualDurationSec
        : typeof targetDurationSec === "number" && targetDurationSec > 0
          ? targetDurationSec
          : null;
    // A set with a stated time is a hold: its result is the time, whatever rep placeholder is stored.
    const timed = typeof targetDurationSec === "number" && targetDurationSec > 0;
    const placeholder = (reps: unknown) => timed || (holdSec != null && reps === 1);
    return {
      type: "strength",
      targetWeightKg: s.target_weight_kg ?? null,
      ...repsFields("targetReps", placeholder(s.target_reps) ? null : s.target_reps),
      targetRpe: s.target_rpe ?? null,
      actualWeightKg: s.actual_weight_kg ?? null,
      ...repsFields("actualReps", placeholder(s.actual_reps) ? null : s.actual_reps),
      actualRpe: s.actual_rpe ?? null,
      ...(targetDurationSec != null || actualDurationSec != null
        ? {
            targetDurationSec,
            actualDurationSec,
            ...(holdSec != null ? { summary: `${holdSec}s hold` } : {}),
          }
        : {}),
      isCompleted: Boolean(s.isCompleted || s.is_completed),
    };
  }
  if (s.type === "cardio") {
    return {
      type: "cardio",
      targetDistanceMeters: s.target_distance_meters ?? null,
      targetDurationSec: s.target_duration_sec ?? null,
      actualDistanceMeters: s.actual_distance_meters ?? null,
      actualDurationSec: s.actual_duration_sec ?? null,
      isCompleted: Boolean(s.isCompleted || s.is_completed),
    };
  }
  return {
    type: s.type || "unknown",
    targetDurationSec: s.target_duration_sec ?? null,
    actualDurationSec: s.actual_duration_sec ?? null,
    isCompleted: Boolean(s.isCompleted || s.is_completed),
  };
}

/** The reads of a session and of the plan rows behind it, injectable for tests. */
export interface SessionDetailsDeps {
  diary?: (profileId: string, sessionId: string) => Promise<{ id: string; exists: boolean; data: () => FirebaseFirestore.DocumentData | undefined }>;
  /** The sessions of one plan, or of every running plan when no plan is named. */
  planRows?: (profileId: string, queueId: string | null) => Promise<Array<Record<string, unknown>>>;
}

async function readPlanRows(profileId: string, queueId: string | null): Promise<Array<Record<string, unknown>>> {
  const docs = queueId
    ? [await profileSubcollection(profileId, "queues").doc(queueId).get()]
    : (await getActiveQueueDocuments(profileId)).queueDocs;
  return docs.flatMap((doc) => (doc.data()?.sessions ?? []) as Array<Record<string, unknown>>);
}

export function registerGetSessionDetails(server: McpServer, deps: SessionDetailsDeps = {}): void {
  const readDiary = deps.diary ?? ((profileId: string, sessionId: string) => profileSubcollection(profileId, "diary").doc(sessionId).get());
  const planRows = deps.planRows ?? readPlanRows;
  // The day part lives on the plan session only. Read only; a failed read leaves it out.
  const timeOfDayFor = async (profileId: string, queueId: string | null, planSessionId: unknown) => {
    if (typeof planSessionId !== "string" || !planSessionId) return null;
    try {
      const row = (await planRows(profileId, queueId)).find((s) => s.id === planSessionId);
      return timeOfDayOf(row?.time_of_day) ?? null;
    } catch (error) {
      console.warn(`[get_session_details] plan read failed: ${(error as Error).message}`);
      return null;
    }
  };

  server.registerTool(
    "get_session_details",
    {
      title: "Get Session Details",
      description: "View the full details of a workout session: exercises, sets, reps, weights, completion status, feedback, and per-lap/split breakdowns for synced activities (pace, heart rate, cadence, power, or swim strokes for each lap). When an activity recorded two or more laps, importedActuals.laps carries them exactly as the device or app recorded them (SI units; lapsSource says how they were recorded; lapsCapped marks a long list cut to its first laps). distanceMeters is the distance the person gave for the whole workout when they added or logged it themselves, in metres (null when they gave none): on a completed session it is what they did, ahead of any planned set distance. sources lists where the data came from, main source first, each with its provider and the recording device when known (deviceName, for example \"Garmin Forerunner 965\"; null when the source names none), naming the app or device that recorded the session. It is empty when nothing synced. A session marked detailsWithheld was recorded in another app (recordedIn) that does not share details: say a workout was done that day and never guess its type, time or length.",
      inputSchema: {
        sessionId: z.string().describe("The diary session document ID (e.g., session_strength_20260115_143022)"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Session Details" },
      ...(cardToolMeta(SESSION_CARD) ? { _meta: cardToolMeta(SESSION_CARD) } : {}),
    },
    async ({ sessionId }) => {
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
        const sessionDoc = await readDiary(profileId, sessionId);

        if (!sessionDoc.exists) {
          // F1 fix (ST-6 / Unified Uplift G2): the session may be queue-resident
          // (a generated-program session not yet materialised into the diary).
          // The read tools (get_active_program / get_training_overview) advertise
          // these ids, but this tool used to 404 on them because it resolved the
          // diary only. Resolve via the core bridge, which runs core's
          // session_target_resolver (diary -> backref -> queue scan) within this
          // SAME profile, so it is profile-scoped and never crosses users.
          // Strictly additive: materialised (diary-resident) sessions still take
          // the unchanged shape above. Degrade to the original not-found on any
          // bridge error so behaviour is never worse than today.
          try {
            const bridged = await callCoreBridge("get_session_details", profileId, { sessionId });
            if (bridged.ok && bridged.result != null) {
              const planned = bridged.result as Record<string, unknown>;
              const resolved = scrubDocument({ ...planned, timeOfDay: await timeOfDayFor(profileId, null, planned.sessionId) });
              logToolCall({
                requestId,
                tool: "get_session_details",
                userPseudonym: claims.sub,
                latencyMs: Date.now() - start,
                success: true,
              });
              return withSessionCard(
                { content: [{ type: "text" as const, text: JSON.stringify(await withOpenInPelaris(resolved as Record<string, unknown>, claims, { sessionId: (resolved as Record<string, unknown>).sessionId }), null, 2) }] },
                resolved,
                claims,
              );
            }
          } catch (bridgeErr) {
            console.warn(
              `[get_session_details] core bridge resolution failed: ${(bridgeErr as Error).message}`,
            );
          }
          return {
            content: [{ type: "text" as const, text: `Session "${sessionId}" not found` }],
            isError: true,
          };
        }

        const d = sessionDoc.data()!;

        // Extract exercise summaries from blocks
        const blocks = (d.blocks || []) as Array<Record<string, unknown>>;
        const exerciseSummaries = blocks.map((block) => {
          const exercises = (block.exercises || []) as Array<Record<string, unknown>>;
          return {
            blockType: block.type,
            // Read symmetry with the write schema: reads teach the vocabulary
            // write tools accept (blocks[].structure single/superset/circuit +
            // rounds). blockType kept for existing consumers.
            structure: block.type ?? null,
            rounds: block.rounds ?? null,
            semanticType: block.semantic_type || null,
            // A block against the clock, in the write vocabulary.
            ...readBlockFormat(block.format),
            ...(typeof block.drill_instruction === "string" ? { instruction: block.drill_instruction } : {}),
            exercises: exercises.map((ex) => {
              const sets = (ex.sets || []) as Array<Record<string, unknown>>;
              return {
                exerciseName: ex.exercise_name,
                exerciseId: ex.exercise_id,
                // AI-authored per-exercise adaptation delta.
                deltaNote: ex.delta_note ?? null,
                sets: sets.map(mapDiarySessionSet),
              };
            }),
          };
        });

        // LAP-11: the recorded laps come from the core tool (one owner of the
        // lap_prompt_max_laps cap, the sanitising and the provenance tags), so this
        // surface never hardcodes a limit. Only asked for when the diary holds two or
        // more laps; fail-open: any bridge error means no laps, never a failed read.
        const lapKeys = ["laps", "lapsSource", "lapsPlatform", "lapsTotal", "lapsTruncated", "lapsCapped"];
        let lapFields: Record<string, unknown> = {};
        const storedLaps = d.imported_actuals?.laps;
        if (Array.isArray(storedLaps) && storedLaps.length >= 2) {
          try {
            const bridged = await callCoreBridge("get_session_details", profileId, { sessionId });
            const bridgedActuals = bridged.ok
              ? (bridged.result as { importedActuals?: Record<string, unknown> } | null)?.importedActuals
              : undefined;
            if (bridgedActuals) {
              lapFields = Object.fromEntries(
                lapKeys.filter((k) => bridgedActuals[k] !== undefined).map((k) => [k, bridgedActuals[k]]),
              );
            }
          } catch (bridgeErr) {
            console.warn(`[get_session_details] core bridge lap read failed: ${(bridgeErr as Error).message}`);
          }
        }

        const session = {
          sessionId: sessionDoc.id,
          title: sessionNameOf(d) ?? d.title,
          scheduledDate: d.scheduled_date,
          timeOfDay: typeof d.origin_queue_id === "string"
            ? await timeOfDayFor(profileId, d.origin_queue_id, d.origin_queue_session_id)
            : null,
          status: d.status || (d.is_completed ? "completed" : "planned"),
          sessionType: d.session_type || null,
          sessionFocus: d.session_focus || null,
          dataQuality: d.data_quality || null,
          isHybrid: d.is_hybrid || false,
          phaseFocus: d.phase_focus || null,
          adaptationApplied: d.adaptation_applied || false,
          // AI-authored session-level adaptation summary.
          adaptationNote: d.adaptation_note || null,
          coachNote: d.coach_note || null,
          startedAt: d.started_at?.toDate?.()?.toISOString?.() || d.started_at || null,
          completedAt: d.completed_at?.toDate?.()?.toISOString?.() || d.completed_at || null,
          durationMinutes: d.duration_minutes ?? null,
          // The person's own distance for a workout they added or logged, as the core tool returns it.
          distanceMeters: typeof d.distance_meters === "number" && Number.isFinite(d.distance_meters) ? d.distance_meters : null,
          actualDurationMinutes: d.actual_duration_minutes ?? null,
          completedVia: d.completed_via || null,
          // A record of a workout done in an app that does not share details: the
          // model hears that a workout was done and where it was recorded, never a
          // type, a time or a length. Present only on such a record.
          ...(d.details_withheld === true
            ? {
                detailsWithheld: true,
                recordedIn: typeof d.recorded_in === "string" && d.recorded_in.trim() ? d.recorded_in.trim() : undefined,
              }
            : {}),
          externalUrl: d.external_url || null,
          importedActuals: d.imported_actuals ? {
            elapsedSeconds: d.imported_actuals.elapsedSeconds ?? null,
            movingSeconds: d.imported_actuals.movingSeconds ?? null,
            distanceMeters: d.imported_actuals.distanceMeters ?? null,
            averageHeartrate: d.imported_actuals.averageHeartrate ?? null,
            maxHeartrate: d.imported_actuals.maxHeartrate ?? null,
            averageSpeedMps: d.imported_actuals.averageSpeedMps ?? null,
            maxSpeedMps: d.imported_actuals.maxSpeedMps ?? null,
            averageCadence: d.imported_actuals.averageCadence ?? null,
            averageWatts: d.imported_actuals.averageWatts ?? null,
            weightedAverageWatts: d.imported_actuals.weightedAverageWatts ?? null,
            elevationGainMeters: d.imported_actuals.elevationGainMeters ?? null,
            kilojoules: d.imported_actuals.kilojoules ?? null,
            sufferScore: d.imported_actuals.sufferScore ?? null,
            // Per-lap/split breakdown. The unified activity
            // pipeline (buildImportedActuals) writes a canonical ActivitySplit[]
            // here. Sport-agnostic: running/cycling carry pace/HR/cadence/power,
            // swimming carries strokes/strokeType. Sessions without synced lap
            // data have no splits → null, so the response shape is unchanged for
            // strength/manual sessions.
            splits: Array.isArray(d.imported_actuals.splits) && (d.imported_actuals.splits as unknown[]).length > 0
              ? (d.imported_actuals.splits as Array<Record<string, unknown>>).map((sp) => ({
                  index: sp.index ?? null,
                  distanceMeters: sp.distanceMeters ?? null,
                  elapsedSeconds: sp.elapsedSeconds ?? null,
                  movingSeconds: sp.movingSeconds ?? null,
                  // Pre-formatted for readability; raw numerics above for computation.
                  // A row stores no pace, so it is worked out here, per 500 m.
                  pace: sp.pace ??
                    (d.session_type === "row" ? rowingPaceOf(sp.distanceMeters, sp.movingSeconds ?? sp.elapsedSeconds) : null),
                  time: sp.time ?? null,
                  heartRate: sp.heartRate ?? sp.avgHr ?? null,
                  cadence: sp.cadence ?? null,
                  elevationGainMeters: sp.elevation ?? null,
                  averageSpeedKmh: sp.avgSpeed ?? null,
                  averageWatts: sp.avgWatts ?? null,
                  strokes: sp.strokes ?? null,
                  strokeType: sp.strokeType ?? null,
                }))
              : null,
            ...lapFields,
          } : null,
          // Where the data came from, for every provider: the same list the core tool returns for a
          // bridged session, so an assistant can name the app and the device.
          sources: sessionSourcesFromLinkedEntries(d.linked_imported_sources),
          feedback: d.feedback ? {
            rpe: d.feedback.rpe,
            note: d.feedback.note,
            tags: d.feedback.tags || [],
            injury: d.feedback.injury || null,
          } : null,
          blocks: exerciseSummaries,
        };

        const result = scrubDocument(session as Record<string, unknown>);

        logToolCall({
          requestId,
          tool: "get_session_details",
          userPseudonym: claims.sub,
          latencyMs: Date.now() - start,
          success: true,
        });

        return withSessionCard(
          { content: [{ type: "text" as const, text: JSON.stringify(await withOpenInPelaris(result as Record<string, unknown>, claims, { sessionId: (result as Record<string, unknown>).sessionId ?? (result as Record<string, unknown>).id }), null, 2) }] },
          result,
          claims,
        );
      } catch (error) {
        logToolCall({
          requestId,
          tool: "get_session_details",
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
