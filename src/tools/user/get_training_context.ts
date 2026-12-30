/**
 * MCP Tool: get_training_context
 * Scope: training:read
 *
 * Returns a comprehensive training context snapshot including:
 * profile, active program, recent diary sessions, check-in data.
 *
 * 1.4.1 D2 (connector truth): each program's week, phase and completion, and
 * the week's counts, come from the app's backend (`get_training_truth` over the
 * coreToolsBridge), the same answer the app shows. The "current week" here used to be
 * the highest built week, so a program in week 9 of 24 read as week 12. Existing output
 * fields keep their names; plain-language fields are added.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db, profileSubcollection } from "../../firestore-client.js";
import { scrubDocument } from "../../scrubber.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { WEEK_MEANING_NOTE, nextWeekFields, programTruthFields, readTrainingTruth, type TrainingTruth, type TruthReader } from "../shared/training_truth.js";
import { adaptationFieldsFor, withSignedAdaptationLink } from "../shared/program-utils.js";
import { sessionNameOf, weekSessionsAsStored } from "../shared/stored_session.js";

/** An injury id as the core issues it. */
const INJURY_ID = /^inj_[0-9a-f]{10}$/;
const BODY_PART_TOKEN = /^[a-z_]{1,24}$/;

/**
 * Active injury entries that carry a stored `injury_id`, as closed values
 * (id, body part, side, severity): the ids a connector needs for
 * record_injury's update and resolve. Entries written before ids existed have
 * none and are not listed (the in-app coach can still reach them). Never a note.
 */
export function activeInjuriesWithIds(entries: unknown): Array<{ injuryId: string; bodyPart: string; side: string | null; severity: string | null }> {
  if (!Array.isArray(entries)) return [];
  const out: Array<{ injuryId: string; bodyPart: string; side: string | null; severity: string | null }> = [];
  for (const raw of entries) {
    if (raw == null || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    if (e.is_active === false || typeof e.injury_id !== "string" || !INJURY_ID.test(e.injury_id)) continue;
    const side = e.side;
    const severity = e.severity;
    out.push({
      injuryId: e.injury_id,
      bodyPart: typeof e.body_part === "string" && BODY_PART_TOKEN.test(e.body_part) ? e.body_part : "general",
      side: typeof side === "string" && ["left", "right", "both", "bilateral", "n/a"].includes(side) ? side : null,
      severity: typeof severity === "string" && ["mild", "moderate", "severe"].includes(severity) ? severity : null,
    });
  }
  return out;
}

/** The athlete's kit details as stored (free text), or null when there are none. */
export function equipmentNotesForOverview(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

/**
 * Kit the athlete has for a while, as stored: `{ note, equipment, from, until, mode }`, or null. A
 * window whose last day is more than a day behind UTC today is left out (past in every timezone).
 * The dates travel with it: it applies only to sessions dated inside them.
 */
export function temporaryKitForOverview(raw: unknown, now: Date = new Date()): {
  note: string; equipment: string[]; from: string; until: string; mode: "add" | "instead"; appliesTo: string;
} | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof r.from !== "string" || typeof r.until !== "string" || !day.test(r.from) || !day.test(r.until) || r.until < r.from) return null;
  const cutoff = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  if (r.until < cutoff) return null;
  const note = typeof r.note === "string" ? r.note.trim() : "";
  const equipment = Array.isArray(r.equipment) ? r.equipment.filter((e): e is string => typeof e === "string") : [];
  if (note.length === 0 && equipment.length === 0) return null;
  return {
    note, equipment, from: r.from, until: r.until, mode: r.mode === "instead" ? "instead" : "add",
    appliesTo: "Only sessions dated from 'from' to 'until', inclusive. Outside those days the athlete is on their usual kit.",
  };
}

/** The exercises the athlete cannot or will not do, as name and optional reason (empty when none). */
export function avoidedExercisesForOverview(raw: unknown): Array<{ name: string; reason?: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ name: string; reason?: string }> = [];
  for (const item of raw) {
    if (item == null || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (typeof e.name !== "string" || e.name.trim().length === 0) continue;
    out.push(typeof e.reason === "string" && e.reason.trim().length > 0 ? { name: e.name.trim(), reason: e.reason.trim() } : { name: e.name.trim() });
  }
  return out;
}

/** The program truth this tool reads, injectable for tests. */
export interface TrainingContextDeps {
  truth: TruthReader;
}

/** The athlete's usual exercises as the overview lists them (empty when none, or the core is older). */
export function usualExercisesForOverview(
  truth: Pick<TrainingTruth, "usualExercises"> | null | undefined,
): Array<{ movement: string; family: string; exercise: string }> {
  return (truth?.usualExercises ?? []).map((u) => ({ movement: u.familyLabel, family: u.family, exercise: u.exerciseName }));
}

/**
 * One recent diary row. The name is the stored one; the type is the row's own, or its plan
 * session's slot. A row that stores neither has no type: nothing is read off the title.
 */
export function recentSessionOf(
  sessionId: string,
  d: FirebaseFirestore.DocumentData,
  queueById: Map<string, FirebaseFirestore.DocumentData>,
) {
  const planRows = (queueById.get(d.origin_queue_id)?.sessions ?? []) as Array<Record<string, unknown>>;
  const slotType = planRows.find((s) => s.id === d.origin_queue_session_id)?.slot_type;
  return {
    sessionId,
    title: sessionNameOf(d) ?? d.title,
    scheduledDate: d.scheduled_date,
    status: d.status || (d.is_completed ? "completed" : "planned"),
    sessionType: (d.session_type || d.sessionType || slotType || null) as string | null,
    sessionFocus: d.session_focus || d.sessionFocus || null,
    rpe: d.feedback?.rpe || null,
    feedbackTags: d.feedback?.tags || [],
    dataQuality: d.data_quality || null,
    blockCount: (d.blocks || []).length,
  };
}

export function registerGetTrainingContext(
  server: McpServer,
  deps: TrainingContextDeps = { truth: readTrainingTruth },
): void {
  server.registerTool(
    "get_training_overview",
    {
      title: "Get Training Overview",
      description: "View your complete training snapshot: active programs, recent sessions, check-in data, goals, and progress at a glance. " +
        "Weeks are Monday to Sunday in your own timezone, \"Week N\" is the number the Pelaris app shows, and next week is the following Monday to Sunday.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Get Training Overview" },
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

        // Parallel reads for performance
        const [truth, profileSnap, queuesSnap, diarySnap, checkinsSnap, goalsSnap] = await Promise.all([
          deps.truth(profileId),
          db.collection("profiles").doc(profileId).get(),
          profileSubcollection(profileId, "queues")
            .where("generation_status", "in", ["complete", null])
            .orderBy("date_created", "desc")
            .limit(3)
            .get()
            .catch(() =>
              // Fallback if index doesn't support the compound query
              profileSubcollection(profileId, "queues")
                .orderBy("date_created", "desc")
                .limit(3)
                .get()
            ),
          profileSubcollection(profileId, "diary")
            .orderBy("scheduled_date", "desc")
            .limit(14)
            .get(),
          profileSubcollection(profileId, "checkins")
            .orderBy("created_at", "desc")
            .limit(3)
            .get(),
          profileSubcollection(profileId, "goals")
            .where("is_completed", "==", false)
            .limit(10)
            .get(),
        ]);

        if (!profileSnap.exists) {
          return {
            content: [{ type: "text" as const, text: "Profile not found" }],
            isError: true,
          };
        }

        const profileData = profileSnap.data() || {};

        // Use profile.active_queues to determine truly active programs (the truth reads the same list)
        const activeQueueIds = new Set(
          ((profileData.active_queues || []) as Array<Record<string, unknown>>)
            .filter((q) => q.is_active === true)
            .map((q) => q.queue_id as string),
        );
        const queueById = new Map(queuesSnap.docs.map((doc) => [doc.id, doc.data()]));
        // The week, phase and completion are the app's (truth). If the backend could not answer, say so
        // rather than guess a week: the rest of the snapshot is still true.
        const programs = (truth?.programs ?? []).map((p) => {
          const d = queueById.get(p.queueId) ?? {};
          return {
            programId: p.queueId,
            title: p.title,
            sport: d.sport || null,
            type: d.type ?? null,
            totalSessions: p.completion.sessionsTotal,
            completedSessions: p.completion.sessionsCompleted,
            currentWeek: p.currentWeek,
            currentPhase: p.phase ? { phase: p.phase.phase, focus: p.phase.focus } : null,
            ...nextWeekFields(p.nextWeekSessions ? { ...p, nextWeekSessions: weekSessionsAsStored(p.nextWeekSessions, d.sessions) } : p),
            generationStatus: p.generationStatus,
            ...programTruthFields(p),
            ...adaptationFieldsFor(d, p.buildState),
          };
        });
        const activeDocs = queuesSnap.docs.filter((doc) => activeQueueIds.has(doc.id));

        // Extract profile context (minimal, no PII)
        // Try multiple field paths for sport (different profile formats exist)
        let sport: string | null =
          profileData.sport ||
          profileData.intakeSummary?.primarySport ||
          profileData.intakeSummary?.primaryGoal ||
          null;
        if (!sport && programs.length > 0) {
          // methodology_id is internal and no longer returned to the client, so
          // read it from the raw first active doc for sport inference only.
          const firstMethodologyId = activeDocs[0]?.data()?.methodology_id as string | undefined;
          sport = programs[0].sport || firstMethodologyId?.split("_")[0] || null;
        }

        const activeInjuries = activeInjuriesWithIds(profileData.training_context?.injuries);
        const rawCardioMode = profileData.preferences?.cardio_target_mode;
        const cardioTargetMode =
          rawCardioMode === "pace" || rawCardioMode === "heart_rate" || rawCardioMode === "smart_hybrid"
            ? rawCardioMode
            : "pace";

        const profileContext = {
          sport,
          experienceLevel: profileData.training_context?.experience_level || profileData.experience || null,
          equipment: profileData.training_context?.equipment || profileData.equipment || [],
          sessionsPerWeek: profileData.preferences?.sessions_per_week || profileData.availability?.days_per_week || null,
          preferredUnits: profileData.preferredUnits || profileData.preferred_units || "metric",
          cardioTargetMode,
          // Kit details and exercises to avoid, as the athlete set them. Change them with update_profile.
          equipmentNotes: equipmentNotesForOverview(profileData.training_context?.equipment_notes),
          temporaryKit: temporaryKitForOverview(profileData.training_context?.temporary_kit),
          avoidedExercises: avoidedExercisesForOverview(profileData.training_context?.avoided_exercises),
          ...(typeof profileData.preferences?.hr_zone_model === "string" ? { hrZoneModel: profileData.preferences.hr_zone_model } : {}),
          hasInjuries: !!profileData.training_context?.injury_history || activeInjuries.length > 0,
          // Active injuries that carry a stored id, as closed values, so a
          // connector can update or resolve one with record_injury. No notes.
          activeInjuries,
          // The athlete's usual exercise per movement (their own picks), read by the core. The coach
          // still varies them when it helps; change one with update_profile usualExercise.
          usualExercises: usualExercisesForOverview(truth),
          // Heart-rate zones as the server resolved them (the same zones the coach and the calculator quote).
          ...(truth?.hrZones ? { heartRateZones: truth.hrZones } : {}),
        };

        // Recent diary entries
        const recentSessions = diarySnap.docs.map((doc) => recentSessionOf(doc.id, doc.data(), queueById));

        // Check-ins
        const checkins = checkinsSnap.docs.map((doc) => {
          const d = doc.data();
          return {
            type: d.type,
            rawText: d.raw_text,
            periodStart: d.period_start?.toDate?.()?.toISOString?.() || null,
            periodEnd: d.period_end?.toDate?.()?.toISOString?.() || null,
          };
        });

        // Goals
        const goals = goalsSnap.docs.map((doc) => {
          const d = doc.data();
          return {
            description: d.description,
            targetDate: d.target_date || null,
            source: d.source || null,
          };
        });

        const result = scrubDocument({
          profile: profileContext,
          activePrograms: await withSignedAdaptationLink(programs, claims),
          ...(truth == null
            ? {
                programsNote:
                  "Your program details could not be read just now, so this list may be incomplete. This does not mean " +
                  "you have no program: do not offer to create a new one. Try again in a moment.",
              }
            : {
                weekNote: WEEK_MEANING_NOTE,
                primaryProgramId: truth.primaryQueueId,
                thisWeek: truth.weekCounts == null
                  ? null
                  : {
                      weekStarting: truth.week.weekId,
                      weekEnding: truth.week.weekEndId,
                      ...truth.weekCounts,
                      note: "Counts for the calendar week, Monday to Sunday in the athlete's own timezone. Program sessions are counted against the plan; bonus sessions are extra and never a shortfall.",
                    },
                asOf: truth.asOf,
              }),
          recentSessions,
          coachingHint:
            "Session lists show high-level titles and status only. Call get_session_details with a sessionId to inspect full exercise blocks, sets, reps, and weights.",
          checkins,
          goals,
          goalSummary: profileData.goal_summary?.text || null,
          benchmarkSummary: profileData.benchmark_summary?.text || null,
        } as Record<string, unknown>);

        logToolCall({
          requestId,
          tool: "get_training_context",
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
          tool: "get_training_context",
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
