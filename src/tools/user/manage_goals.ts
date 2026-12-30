/**
 * MCP Tool: manage_goals
 * Scope: training:write
 *
 * Write operations for user goals: create, update, complete, and reopen.
 *
 * The "list" action is DEPRECATED — use the dedicated read-only `list_goals`
 * tool instead. It is retained here only as a delegating alias (see below): the
 * /mcp server is stateless (no tools/list_changed push), so cached clients that
 * still call manage_goals{action:"list"} must keep working for ≥1 release.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkWriteRateLimit } from "../../middleware/rate-limiter.js";
import { scrubDocument } from "../../scrubber.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { listGoalsResult } from "./list_goals.js";
import { callCoreBridge } from "../shared/bridge_client.js";

const VALID_ACTIONS = ["create", "update", "complete", "reopen", "list"] as const;
const VALID_SOURCES = ["intake", "coach", "manual"] as const;
const VALID_DIRECTIONS = ["decrease", "increase", "maintain"] as const;

export function registerManageGoals(server: McpServer): void {
  server.registerTool(
    "manage_goals",
    {
      title: "Manage Goals",
      description: "Create, update, complete, or reopen your training goals: race events, body-composition targets, and performance milestones. Reopen brings back a goal that was marked complete by mistake.",
      inputSchema: {
        // Advertised as a string (write actions only) rather than an enum that
        // includes "list": exposing a read action alongside writes on one tool is
        // a documented connector-cert auto-reject (§1.9). The handler still
        // accepts the deprecated "list" alias for cached clients (stateless
        // server, no tools/list_changed) — see the runtime allowlist below.
        action: z
          .string()
          .describe("The write action to perform: 'create', 'update', 'complete', or 'reopen'."),
        // Create fields
        name: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe("Goal description (required for create)"),
        targetValue: z
          .string()
          .optional()
          .describe("Numeric target value (e.g., 100 for 100kg squat goal)"),
        targetDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD format")
          .optional()
          .describe("Target completion date in YYYY-MM-DD format"),
        sport: z
          .string()
          .max(100)
          .optional()
          .describe("Sport category (e.g., 'running', 'strength', 'swimming')"),
        targetMetric: z
          .string()
          .max(100)
          .optional()
          .describe("Target metric key (e.g., 'waistCm', 'weightKg', 'squat_1rm')"),
        targetDirection: z
          .enum(VALID_DIRECTIONS)
          .optional()
          .describe("Direction of improvement: decrease, increase, or maintain"),
        source: z
          .enum(VALID_SOURCES)
          .optional()
          .describe("Origin of the goal (defaults to 'manual')"),
        // Event/race fields
        eventName: z
          .string()
          .max(300)
          .optional()
          .describe("Event name (e.g., 'Melbourne Marathon 2026')"),
        eventDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD format")
          .optional()
          .describe("Event date in YYYY-MM-DD format"),
        eventDistance: z
          .string()
          .max(100)
          .optional()
          .describe("Event distance (e.g., '42.2km', '5K', 'Olympic')"),
        eventLocation: z
          .string()
          .max(300)
          .optional()
          .describe("Event location (e.g., 'Melbourne, Australia')"),
        // Update/complete fields
        goalId: z
          .string()
          .max(200)
          .optional()
          .describe("Goal ID (required for update, complete, and reopen actions)"),
        actualValue: z
          .number()
          .optional()
          .describe("Actual achieved value (for complete action)"),
        reflectionNotes: z
          .string()
          .max(1000)
          .optional()
          .describe("Reflection notes when completing a goal"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false, idempotentHint: false, title: "Manage Goals" },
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

        // Runtime allowlist. The schema advertises a free string (so cached
        // clients sending the deprecated action:"list" alias still validate),
        // so validate the action here; "list" is accepted as the deprecated
        // read alias, everything outside the set is rejected.
        if (!(VALID_ACTIONS as readonly string[]).includes(params.action)) {
          return {
            content: [{ type: "text" as const, text: `Error: unknown action '${params.action}'. Use create, update, complete, or reopen.` }],
            isError: true,
          };
        }

        // Write rate limit (skip for list — read-only)
        if (params.action !== "list") {
          const rateLimitError = checkWriteRateLimit(claims.sub);
          if (rateLimitError) {
            return {
              content: [{ type: "text" as const, text: `Error: ${rateLimitError}` }],
              isError: true,
            };
          }
        }

        const profileId = claims.profile_id;

        // Goal writes go through the core bridge (update_athlete, type "goal") so the
        // server's precedence and confirmation rules apply; nothing here writes Firestore.
        type GoalBridgeReply =
          | { fail: { content: Array<{ type: "text"; text: string }>; isError: true }; data?: undefined }
          | { fail?: undefined; data: Record<string, unknown> };
        const bridgeGoal = async (input: Record<string, unknown>): Promise<GoalBridgeReply> => {
          const bridged = await callCoreBridge("update_athlete", profileId, { type: "goal", ...input });
          if (!bridged.ok || bridged.result == null) {
            logToolCall({
              requestId,
              tool: "manage_goals",
              userPseudonym: claims.sub,
              latencyMs: Date.now() - start,
              success: false,
              error: bridged.error ?? "bridge_failed",
            });
            return {
              fail: {
                content: [{ type: "text" as const, text: `Error: ${bridged.error ?? "unknown error"}` }],
                isError: true as const,
              },
            };
          }
          return { data: bridged.result as Record<string, unknown> };
        };

        // ── LIST (DEPRECATED ALIAS) ───────────────────────────────
        // Delegates to the shared listGoalsResult that also backs the dedicated
        // read-only `list_goals` tool. Retained as a deprecated alias because
        // the /mcp server is stateless (index.ts sessionIdGenerator: undefined —
        // no tools/list_changed push), so cached clients still calling
        // manage_goals{action:"list"} must keep working for ≥1 release. New
        // callers should use list_goals. See DESIGN.md Item 3.
        if (params.action === "list") {
          const result = await listGoalsResult(profileId);

          logToolCall({
            requestId,
            tool: "manage_goals",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: true,
          });

          return result;
        }

        // ── CREATE ────────────────────────────────────────────────
        if (params.action === "create") {
          if (!params.name) {
            return {
              content: [{ type: "text" as const, text: "Error: 'name' is required for create action" }],
              isError: true,
            };
          }

          const created = await bridgeGoal({
            action: "create",
            name: params.name,
            targetDate: params.targetDate,
            targetValue: params.targetValue,
            targetMetric: params.targetMetric,
            targetDirection: params.targetDirection,
            sport: params.sport,
            source: params.source || "manual",
            eventName: params.eventName,
            eventDate: params.eventDate,
            eventDistance: params.eventDistance,
            eventLocation: params.eventLocation,
          });
          if (created.fail) return created.fail;
          const goalId = created.data.goalId;

          const result = scrubDocument({
            goalId,
            action: "created",
            description: params.name,
            targetDate: params.targetDate || null,
            eventName: params.eventName || null,
            message: `Goal created: "${params.name}"`,
          });

          logToolCall({
            requestId,
            tool: "manage_goals",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: true,
          });

          return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          };
        }

        // ── UPDATE ────────────────────────────────────────────────
        if (params.action === "update") {
          if (!params.goalId) {
            return {
              content: [{ type: "text" as const, text: "Error: 'goalId' is required for update action" }],
              isError: true,
            };
          }

          const updates: Record<string, unknown> = {};
          // Every reader of a goal (the app, the coach, plan builds) shows its description, so a
          // rename sends the new text as the description, and as the name the server also keeps.
          if (params.name) {
            updates.description = params.name;
            updates.name = params.name;
          }
          if (params.sport) updates.sport = params.sport;
          if (params.targetDate) updates.targetDate = params.targetDate;
          if (params.targetValue != null) updates.targetValue = params.targetValue;
          if (params.targetMetric) updates.targetMetric = params.targetMetric;
          if (params.targetDirection) updates.targetDirection = params.targetDirection;
          if (params.eventName) updates.eventName = params.eventName;
          if (params.eventDate) updates.eventDate = params.eventDate;
          if (params.eventDistance) updates.eventDistance = params.eventDistance;
          if (params.eventLocation) updates.eventLocation = params.eventLocation;

          if (Object.keys(updates).length === 0) {
            return {
              content: [{ type: "text" as const, text: "Error: No fields provided to update" }],
              isError: true,
            };
          }

          const updated = await bridgeGoal({ action: "update", goalId: params.goalId, ...updates });
          if (updated.fail) return updated.fail;

          const result = scrubDocument({
            goalId: params.goalId,
            action: "updated",
            fieldsUpdated: Array.isArray(updated.data.updatedFields) ? updated.data.updatedFields : Object.keys(updates),
            message: `Goal "${params.goalId}" updated`,
          });

          logToolCall({
            requestId,
            tool: "manage_goals",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: true,
          });

          return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          };
        }

        // ── COMPLETE ──────────────────────────────────────────────
        if (params.action === "complete") {
          if (!params.goalId) {
            return {
              content: [{ type: "text" as const, text: "Error: 'goalId' is required for complete action" }],
              isError: true,
            };
          }

          const completed = await bridgeGoal({
            action: "complete",
            goalId: params.goalId,
            ...(params.actualValue != null ? { actualValue: params.actualValue } : {}),
            ...(params.reflectionNotes ? { reflectionNotes: params.reflectionNotes } : {}),
          });
          if (completed.fail) return completed.fail;

          const result = scrubDocument({
            goalId: params.goalId,
            action: "completed",
            actualValue: params.actualValue ?? null,
            reflectionNotes: params.reflectionNotes ?? null,
            message: typeof completed.data.message === "string" ? completed.data.message : `Goal ${params.goalId} completed`,
          });

          logToolCall({
            requestId,
            tool: "manage_goals",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: true,
          });

          return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          };
        }

        // ── REOPEN ────────────────────────────────────────────────
        if (params.action === "reopen") {
          if (!params.goalId) {
            return {
              content: [{ type: "text" as const, text: "Error: 'goalId' is required for reopen action" }],
              isError: true,
            };
          }

          const reopened = await bridgeGoal({ action: "reopen", goalId: params.goalId });
          if (reopened.fail) return reopened.fail;

          const result = scrubDocument({
            goalId: params.goalId,
            action: "reopened",
            message: typeof reopened.data.message === "string" ? reopened.data.message : `Goal ${params.goalId} reopened`,
          });

          logToolCall({
            requestId,
            tool: "manage_goals",
            userPseudonym: claims.sub,
            latencyMs: Date.now() - start,
            success: true,
          });

          return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          };
        }

        return {
          content: [{ type: "text" as const, text: `Error: Unknown action "${params.action}"` }],
          isError: true,
        };
      } catch (error) {
        logToolCall({
          requestId,
          tool: "manage_goals",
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
