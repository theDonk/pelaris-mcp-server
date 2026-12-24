/**
 * MCP Tool: update_user_profile
 * Scope: training:write
 *
 * Updates specific fields on the user's profile document.
 * Validates fields against a known schema to prevent arbitrary writes.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkWriteRateLimit } from "../../middleware/rate-limiter.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { callCoreBridge } from "../shared/bridge_client.js";

/** Allowed equipment values. */
const VALID_EQUIPMENT = [
  "barbell", "dumbbells", "kettlebell", "pull_up_bar", "resistance_bands",
  "cable_machine", "leg_press", "smith_machine", "bench", "squat_rack",
  "rowing_machine", "stationary_bike", "treadmill", "swimming_pool",
  "foam_roller", "medicine_ball", "trx", "none",
] as const;

/** Allowed availability days. */
const VALID_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

/** Heart-rate zone models the athlete can train by (the values the core stores). */
const HR_ZONE_MODELS = ["friel_lthr", "karvonen_hrr", "max_hr_pct"] as const;

/** Where the athlete is in their season. */
const SEASON_PHASES = ["in_season", "off_season", "pre_season"] as const;

/**
 * The sport the athlete plays and when (1.4 B2c, TS-7). Validated by the wayfinder
 * core, which owns the one sport list: this schema holds no sport vocabulary of
 * its own beyond the hint text, so an id the core does not know is refused there
 * with `unknown_sport_id`.
 */
export const teamSportField = z
  .object({
    sportId: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe(
        "A sport id: afl, soccer, rugby_league, rugby_union, netball, cricket, basketball, gaelic_football, field_hockey, ice_hockey, american_football, baseball, tennis, or other. " +
        "If the athlete says only 'rugby' or 'hockey', ask which code first. A sport not listed is 'other' with sportLabel.",
      ),
    sportLabel: z.string().min(1).max(60).optional().describe("The athlete's own words for the sport, used with sportId 'other'"),
    matchDays: z.array(z.enum(VALID_DAYS)).max(7).optional().describe("Match or game days"),
    trainingDays: z.array(z.enum(VALID_DAYS)).max(7).optional().describe("Club or team training days"),
    recoveryDaysNeeded: z.number().int().min(0).max(2).optional().describe("Days needed to recover after a match (0 to 2)"),
    seasonPhase: z.enum(SEASON_PHASES).optional().describe("Where the athlete is in their season; write it only when they tell you"),
    notPlaying: z.boolean().optional().describe("True when the athlete says they do not play a team sport"),
  })
  .strict();

/**
 * The athlete's usual exercise for one movement family. The wayfinder core owns the family
 * list and resolves the name inside that family, so this schema holds no vocabulary of its own:
 * an unknown family or a name outside the family is refused there and nothing is written.
 */
export const usualExerciseField = z
  .object({
    family: z
      .string()
      .min(1)
      .max(40)
      .describe(
        "The movement family: squat, lunge, hinge, hip_thrust, bench_press, overhead_press, push_up, dip, row, pull_up, curl, triceps_extension, lateral_raise, calf_raise, carry, or core.",
      ),
    exerciseName: z
      .string()
      .min(1)
      .max(120)
      .nullable()
      .describe("The exercise they like to train for that movement, e.g. 'Goblet Squat'. null when they say they have no usual."),
  })
  .strict();

/** Cardio target basis options stored on preferences.cardio_target_mode. */
export const CARDIO_TARGET_MODES = ["pace", "heart_rate", "smart_hybrid"] as const;
export type CardioTargetMode = (typeof CARDIO_TARGET_MODES)[number];

export interface DirectProfileUpdateParams {
  equipment?: readonly string[];
  availableDays?: readonly string[];
  sessionsPerWeek?: number;
  preferredSessionDuration?: number;
  preferredUnits?: "metric" | "imperial";
  cardioTargetMode?: CardioTargetMode;
  experienceLevel?: "beginner" | "intermediate" | "advanced" | "elite";
  poolLength?: "25m" | "50m" | "open_water";
  environment?: "gym" | "home" | "outdoor" | "pool" | "mixed";
}

/** Build the direct Firestore field updates for non-bridge profile fields. */
export function buildDirectProfileUpdates(params: DirectProfileUpdateParams): {
  updates: Record<string, unknown>;
  updatedFields: string[];
} {
  const updates: Record<string, unknown> = {};
  const updatedFields: string[] = [];

  if (params.equipment) {
    updates["training_context.equipment"] = params.equipment;
    updatedFields.push("equipment");
  }
  if (params.availableDays) {
    updates["preferences.available_days"] = params.availableDays;
    updatedFields.push("availableDays");
  }
  if (params.sessionsPerWeek != null) {
    updates["preferences.sessions_per_week"] = params.sessionsPerWeek;
    // The same number for the next program build, and who recorded it, so the weeks
    // written from now on follow the athlete's latest request.
    updates["intakeSummary.sessionsPerWeek"] = params.sessionsPerWeek;
    updates["field_origins.sessions_per_week"] = "mcp_coach";
    updatedFields.push("sessionsPerWeek");
  }
  if (params.preferredSessionDuration != null) {
    updates["preferences.preferred_session_duration"] = params.preferredSessionDuration;
    updatedFields.push("preferredSessionDuration");
  }
  if (params.preferredUnits) {
    updates["preferredUnits"] = params.preferredUnits;
    updatedFields.push("preferredUnits");
  }
  if (params.cardioTargetMode) {
    updates["preferences.cardio_target_mode"] = params.cardioTargetMode;
    updates["field_origins.cardio_target_mode"] = "coach";
    updatedFields.push("cardioTargetMode");
  }
  if (params.experienceLevel) {
    updates["training_context.experience_level"] = params.experienceLevel;
    updatedFields.push("experienceLevel");
  }
  if (params.poolLength) {
    updates["training_context.pool_length"] = params.poolLength;
    if (params.poolLength === "25m" || params.poolLength === "50m") {
      const meters = params.poolLength === "25m" ? 25 : 50;
      updates["preferences.pool_length_meters"] = meters;
      updates["intakeSummary.poolLengthMeters"] = meters;
    }
    updatedFields.push("poolLength");
  }
  if (params.environment) {
    updates["training_context.environment"] = params.environment;
    updates["preferences.training_environment"] = params.environment;
    updates["intakeSummary.environment"] = params.environment;
    updates["intakeSummary.trainingEnvironment"] = params.environment;
    updatedFields.push("environment");
  }
  return { updates, updatedFields };
}

export function registerUpdateUserProfile(server: McpServer): void {
  server.registerTool(
    "update_profile",
    {
      title: "Update Profile",
      description: "Update your training preferences, equipment, available days, session duration, experience level, and more.",
      inputSchema: {
        equipment: z
          .array(z.enum(VALID_EQUIPMENT))
          .min(1)
          .max(20)
          .optional()
          .describe("List of available equipment"),
        availableDays: z
          .array(z.enum(VALID_DAYS))
          .min(1)
          .max(7)
          .optional()
          .describe("Days of the week available for training"),
        sessionsPerWeek: z
          .number()
          .int()
          .min(1)
          .max(14)
          .optional()
          .describe("Preferred number of sessions per week. Save it whenever the athlete says how many sessions a week they want, including asking for more or fewer: the weeks of their program written from then on follow it."),
        preferredSessionDuration: z
          .number()
          .int()
          .min(15)
          .max(180)
          .optional()
          .describe("Preferred session duration in minutes (15-180)"),
        preferredUnits: z
          .enum(["metric", "imperial"])
          .optional()
          .describe("Preferred measurement units"),
        cardioTargetMode: z
          .enum(CARDIO_TARGET_MODES)
          .optional()
          .describe("Default cardio intensity target basis across workouts and reports: 'pace', 'heart_rate', or 'smart_hybrid' (swimming workouts always use pace)."),
        experienceLevel: z
          .enum(["beginner", "intermediate", "advanced", "elite"])
          .optional()
          .describe("Training experience level"),
        poolLength: z
          .enum(["25m", "50m", "open_water"])
          .optional()
          .describe("Swimming pool length (for swim-specific training)"),
        environment: z
          .enum(["gym", "home", "outdoor", "pool", "mixed"])
          .optional()
          .describe("Primary training environment"),
        teamSport: teamSportField
          .optional()
          .describe("The sport the athlete plays and when: sport, match days, club training days, recovery, season. Include only what changed."),
        activities: z
          .array(
            z.object({
              id: z.string().min(1).max(60).optional(),
              activityId: z.string().min(1).max(60).optional(),
              state: z.enum(["active", "used_to", "interested"]).optional(),
              label: z.string().max(80).optional(),
              sessions_per_week: z.number().int().min(0).max(21).optional(),
              daysPerWeek: z.number().int().min(0).max(21).optional(),
              minutes_per_session: z.number().int().min(5).max(360).optional(),
              focus_targets: z.array(z.string().max(120)).max(5).optional(),
              targetText: z.string().max(200).optional(),
            }),
          )
          .min(1)
          .max(10)
          .optional()
          .describe("Selected training activities with frequency and target wording."),
        usualExercise: usualExerciseField
          .optional()
          .describe("The athlete's usual exercise for one movement, e.g. their usual squat is the goblet squat. Save it only after they say yes to it being their usual. Their coach still mixes it up when it helps."),
        equipmentNotes: z
          .string()
          .max(300)
          .optional()
          .describe("Details about the athlete's equipment that a list of items cannot say, such as dumbbell weight limits or no cable machine. Up to 300 characters; replaces the earlier note, and an empty string clears it."),
        temporaryKit: z
          .object({
            note: z.string().max(300).optional().describe("The kit in the athlete's own words, e.g. 'full gym, bike trainer'. Kit only, never a place."),
            equipment: z.array(z.string().max(40)).max(40).optional().describe("Equipment tags that kit means, e.g. barbell, rack, dumbbells, bench, cable_machine, bike. Tags Pelaris does not know are left out."),
            from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First day, YYYY-MM-DD. Leave out for today."),
            until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Last day they have it, YYYY-MM-DD, inclusive."),
            mode: z.enum(["add", "instead"]).optional().describe("'add' (default): on top of their usual kit. 'instead': it is all they have on those days."),
          })
          .optional()
          .describe("Kit the athlete has for a while, with an end date ('a full gym until Sat 2 Jan'). It applies only to sessions dated inside those days and ends by itself; their usual kit is not changed. One window at a time: a new one replaces the old."),
        clearTemporaryKit: z
          .boolean()
          .optional()
          .describe("true to clear the temporary kit window early."),
        avoidedExercises: z
          .array(
            z.object({
              name: z.string().min(1).max(120).describe("The exercise name, e.g. 'Pallof Press'"),
              reason: z.string().max(200).optional().describe("Why, in the athlete's words"),
            }),
          )
          .min(1)
          .max(20)
          .optional()
          .describe("Exercises the athlete cannot or will not do. The coach will not prescribe them and swap suggestions rank them last. Added to their list, never replacing it."),
        removeAvoidedExercises: z
          .array(z.string().min(1).max(120))
          .min(1)
          .max(20)
          .optional()
          .describe("Exercise names to take off the athlete's exercises-to-avoid list, for when they say they can do them again"),
        hrZoneModel: z
          .enum(HR_ZONE_MODELS)
          .optional()
          .describe("Which heart-rate zone model the athlete trains by: 'friel_lthr' (from lactate threshold heart rate), 'karvonen_hrr' (from max and resting heart rate) or 'max_hr_pct' (from max heart rate)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false, idempotentHint: true, title: "Update Profile" },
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

        const { updatedFields } = buildDirectProfileUpdates(params);

        // Validate at least one field provided
        const hasUpdates = updatedFields.length > 0 || !!params.teamSport || !!params.activities || !!params.usualExercise ||
          params.equipmentNotes !== undefined || !!params.avoidedExercises || !!params.removeAvoidedExercises || !!params.hrZoneModel ||
          !!params.temporaryKit || params.clearTemporaryKit === true;

        if (!hasUpdates) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                status: "no_changes",
                message: "No changes specified. Provide at least one field to update (equipment, availableDays, sessionsPerWeek, preferredSessionDuration, preferredUnits, cardioTargetMode, experienceLevel, poolLength, environment, teamSport, activities, usualExercise, equipmentNotes, avoidedExercises, removeAvoidedExercises, hrZoneModel).",
              }, null, 2),
            }],
          };
        }

        const profileId = claims.profile_id;
        const coreInput: Record<string, unknown> = { type: "profile" };
        if (params.equipment !== undefined) coreInput.equipment = params.equipment;
        if (params.availableDays !== undefined) coreInput.availableDays = params.availableDays;
        if (params.sessionsPerWeek !== undefined) coreInput.sessionsPerWeek = params.sessionsPerWeek;
        if (params.preferredSessionDuration !== undefined) {
          coreInput.preferredSessionDuration = params.preferredSessionDuration;
        }
        if (params.preferredUnits !== undefined) coreInput.preferredUnits = params.preferredUnits;
        if (params.cardioTargetMode !== undefined) coreInput.cardioTargetMode = params.cardioTargetMode;
        if (params.experienceLevel !== undefined) coreInput.experienceLevel = params.experienceLevel;
        if (params.poolLength !== undefined) coreInput.poolLength = params.poolLength;
        if (params.environment !== undefined) coreInput.environment = params.environment;
        if (params.teamSport !== undefined) coreInput.teamSport = params.teamSport;
        if (params.activities !== undefined) coreInput.activities = params.activities;
        if (params.usualExercise !== undefined) {
          coreInput.usualExercise = { ...params.usualExercise, origin: "mcp_coach" };
        }

        if (params.equipmentNotes !== undefined) coreInput.equipmentNotes = params.equipmentNotes;
        if (params.temporaryKit !== undefined) coreInput.temporaryKit = params.temporaryKit;
        if (params.clearTemporaryKit === true) coreInput.clearTemporaryKit = true;
        if (params.avoidedExercises !== undefined) coreInput.avoidedExercises = params.avoidedExercises;
        if (params.removeAvoidedExercises !== undefined) coreInput.removeAvoidedExercises = params.removeAvoidedExercises;
        if (params.hrZoneModel !== undefined) coreInput.hrZoneModel = params.hrZoneModel;

        const bridged = await callCoreBridge("update_athlete", profileId, coreInput);
        if (!bridged.ok || bridged.result == null) {
          logToolCall({
            requestId,
            tool: "update_user_profile",
            latencyMs: Date.now() - start,
            success: false,
            error: bridged.error ?? "bridge_failed",
          });
          return {
            content: [{ type: "text" as const, text: `Error: ${bridged.error ?? "unknown error"}` }],
            isError: true,
          };
        }

        const bridgeResult = bridged.result as {
          updatedFields?: string[];
          message?: string;
        };
        const resolvedFields = Array.isArray(bridgeResult.updatedFields)
          ? bridgeResult.updatedFields
          : [
              ...updatedFields,
              ...(params.teamSport ? ["teamSport"] : []),
              ...(params.activities ? ["activities"] : []),
            ];

        const result = scrubDocument({
          updatedFields: resolvedFields,
          message:
            bridgeResult.message ??
            `Profile updated successfully: ${resolvedFields.join(", ")}`,
        });

        logToolCall({
          requestId,
          tool: "update_user_profile",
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
          tool: "update_user_profile",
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
