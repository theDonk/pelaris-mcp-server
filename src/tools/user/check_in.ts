/**
 * MCP Tool: check_in
 * Scope: training:write
 *
 * Records a daily readiness check-in. Writes to the checkins subcollection
 * with a deterministic document ID to prevent duplicates for the same day. The day is
 * the athlete's own (profile `timezone`), the one the app reads.
 *
 * The reply carries the coach's STORED notes for today (the ones get_coach_insight
 * reads), never a line made by a fixed rule. A check-in never waits on the coach: no
 * note is written here.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db, profileSubcollection } from "../../firestore-client.js";
import { localDayKeyOf } from "../../connector/return_hook.js";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkWriteRateLimit } from "../../middleware/rate-limiter.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { readTrainingTruth, type TruthReader } from "../shared/training_truth.js";
import { shortDateLabel } from "../../cards/format.js";

const VALID_MOODS = [
  "great", "good", "okay", "tired", "stressed", "sore",
  "motivated", "flat", "anxious", "energetic", "recovered",
] as const;

/** The writes and reads this tool makes, injectable for tests. */
export interface CheckInDeps {
  write?: (profileId: string, docId: string, data: Record<string, unknown>) => Promise<void>;
  truth?: TruthReader;
  profile?: (profileId: string) => Promise<Record<string, unknown> | null>;
  now?: () => Date;
}

async function readProfile(profileId: string): Promise<Record<string, unknown> | null> {
  const snap = await db.collection("profiles").doc(profileId).get();
  return snap.data() ?? null;
}

async function writeCheckin(profileId: string, docId: string, data: Record<string, unknown>): Promise<void> {
  // Use set with merge to handle idempotent re-check-ins on the same day
  await profileSubcollection(profileId, "checkins").doc(docId).set(data, { merge: true });
}

export function registerCheckIn(server: McpServer, deps: CheckInDeps = {}): void {
  const write = deps.write ?? writeCheckin;
  const readTruth = deps.truth ?? readTrainingTruth;
  const profile = deps.profile ?? readProfile;
  const clock = deps.now ?? (() => new Date());
  server.registerTool(
    "daily_check_in",
    {
      title: "Daily Check-In",
      description: "Log how you're feeling today, readiness, soreness, sleep, and mood. Your coach uses this to adapt upcoming sessions. The reply carries your coach's notes for today, in the coach's words, when there are any.",
      inputSchema: {
        readiness: z
          .number()
          .int()
          .min(1)
          .max(10)
          .describe("Overall readiness to train (1 = very low, 10 = peak)"),
        soreness: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe("Muscle soreness level (1 = none, 10 = severe)"),
        sleepQuality: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe("Sleep quality (1 = terrible, 10 = excellent)"),
        mood: z
          .enum(VALID_MOODS)
          .optional()
          .describe("Current mood/energy state"),
        notes: z
          .string()
          .max(1000)
          .optional()
          .describe("Freeform notes about how you're feeling"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: true, title: "Daily Check-In" },
    },
    async (params) => {
      const requestId = generateRequestId();
      const start = Date.now();

      try {
        // Auth & scope check
        const claims = getRequestAuth();
        if (!claims || !hasScope(claims.scope, "training:write")) {
          return {
            content: [{ type: "text" as const, text: "Error: training:write scope required" }],
            isError: true,
          };
        }

        // Write rate limit
        const rateLimitError = checkWriteRateLimit(claims.sub);
        if (rateLimitError) {
          return {
            content: [{ type: "text" as const, text: `Error: ${rateLimitError}` }],
            isError: true,
          };
        }

        const profileId = claims.profile_id;
        const now = clock();
        const today = localDayKeyOf(now.getTime(), await profile(profileId));
        const docId = `checkin_daily_${today.replace(/-/g, "")}`;

        const periodStart = new Date(`${today}T00:00:00.000Z`);
        const periodEnd = new Date(`${today}T23:59:59.999Z`);

        const checkinData: Record<string, unknown> = {
          id: docId,
          type: "daily",
          period_start: periodStart,
          period_end: periodEnd,
          raw_text: params.notes || "",
          parsed_metrics: {
            readiness: params.readiness,
            ...(params.soreness != null ? { soreness: params.soreness } : {}),
            ...(params.sleepQuality != null ? { sleep_quality: params.sleepQuality } : {}),
            ...(params.mood ? { mood: params.mood } : {}),
          },
          created_at: now,
          updated_at: now,
          source: "mcp",
        };

        await write(profileId, docId, checkinData);

        // The coach's stored notes for today, in the coach's words. A failed read, or a token
        // without coach:read, never fails the check-in: the notes are simply left out.
        let notes: { label: string; headline: string; text: string }[] = [];
        if (hasScope(claims.scope, "coach:read")) {
          const truth = await readTruth(profileId, { include_brief: true }).catch(() => null);
          notes = (truth?.brief?.notes ?? []).map((n) => ({ label: n.label, headline: n.headline ?? "", text: n.text }));
        }

        const result = scrubDocument({
          date: today,
          readiness: params.readiness,
          soreness: params.soreness ?? null,
          sleepQuality: params.sleepQuality ?? null,
          mood: params.mood ?? null,
          notes,
          status: "recorded",
          message: `Check-in recorded for ${shortDateLabel(today)}: readiness ${params.readiness}/10${notes.length > 0 ? ", the coach's notes for today are attached" : ""}`,
        });

        logToolCall({
          requestId,
          tool: "check_in",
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
          tool: "check_in",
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
