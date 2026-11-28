/**
 * MCP Tool: generate_program (Wave 2 C1, 1.6.6)
 * Scope: training:write
 *
 * Starts a background training program build via core_bridge ("start_program_build")
 * which enqueues a Cloud Task (never inline generation in the MCP request). Returns
 * the queued/in-flight status, jobId when active, and a signed Pelaris continuation
 * link so the athlete can inspect or adjust the build in Pelaris.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkGenerationRateLimit } from "../../middleware/rate-limiter.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { scrubDocument } from "../../scrubber.js";
import { callCoreBridge } from "../shared/bridge_client.js";
import { mintSignedEntryLink, plainEntryLink, type HandoffRoute } from "../shared/entry_links.js";

export type GenerateProgramState = "queued" | "already_running" | "needs_intake" | "quota_exceeded";

export interface GenerateProgramReply {
  state: GenerateProgramState;
  jobId?: string;
  link: string;
  message: string;
}

export const GENERATE_PROGRAM_DESCRIPTION =
  "Start building a personalized training program in Pelaris from the athlete's saved intake and profile. " +
  "The build runs in the background so you can continue chatting, and returns a status plus a link to view " +
  "or adjust the plan in Pelaris. Check progress with get_program_status.";

export const GENERATE_PROGRAM_MESSAGES: Readonly<Record<GenerateProgramState, string>> = {
  queued:
    "Started building your training program in Pelaris. It runs in the background and usually finishes within " +
    "a couple of minutes. Check get_program_status for progress or open this link in Pelaris.",
  already_running:
    "A training program build is already running in Pelaris. Check get_program_status in a moment or open " +
    "this link in Pelaris.",
  needs_intake:
    "Before building a full program, Pelaris needs the athlete's intake answers (goal, experience level, " +
    "training days, and any injuries or safety screening). Ask those questions here and save them with " +
    "complete_intake, or share this link so they can finish intake inside Pelaris.",
  quota_exceeded:
    "The current Pelaris plan has reached its program creation limit. Open this link in Pelaris to review " +
    "existing programs or upgrade options.",
};

export function generateProgramRouteOf(state: GenerateProgramState): HandoffRoute {
  return state === "needs_intake" ? "program" : "train";
}

export function buildGenerateProgramReply(
  state: GenerateProgramState,
  link: string = plainEntryLink(generateProgramRouteOf(state)),
  jobId?: string,
): GenerateProgramReply {
  return {
    state,
    ...(jobId ? { jobId } : {}),
    link,
    message: GENERATE_PROGRAM_MESSAGES[state],
  };
}

export interface GenerateProgramDeps {
  startBuild: (
    profileId: string,
    input: Record<string, unknown>,
  ) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  checkRateLimit: (userKey: string) => string | null;
}

const DEFAULT_DEPS: GenerateProgramDeps = {
  startBuild: (profileId, input) => callCoreBridge("start_program_build", profileId, input),
  checkRateLimit: checkGenerationRateLimit,
};

export const GENERATE_PROGRAM_ERRORS = {
  scope: "Error: training:write scope required",
  tryAgain: "Error: I could not start the Pelaris program build just now. Please try again in a moment.",
} as const;

function errorResult(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true };
}

export function registerGenerateProgram(server: McpServer, deps: GenerateProgramDeps = DEFAULT_DEPS): void {
  server.registerTool(
    "generate_program",
    {
      title: "Build Training Program",
      description: GENERATE_PROGRAM_DESCRIPTION,
      inputSchema: {
        goal: z.string().min(1).max(300).optional().describe("Primary training goal override"),
        durationWeeks: z.number().int().min(1).max(52).optional().describe("Requested program length in weeks"),
        sessionsPerWeek: z.number().int().min(1).max(21).optional().describe("Requested weekly session count"),
        startDate: z.string().max(20).optional().describe("Preferred ISO start date (YYYY-MM-DD)"),
        notes: z.string().max(1500).optional().describe("Additional coaching notes or constraints"),
        programType: z.string().max(80).optional().describe("Training focus/modality label"),
        planRelation: z
          .enum(["alongside", "replaces"])
          .optional()
          .describe("Whether this new plan runs alongside existing plans or replaces them"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
        title: "Build Training Program",
      },
    },
    async (params) => {
      const requestId = generateRequestId();
      const start = Date.now();
      const claims = getRequestAuth();
      const log = (success: boolean, error?: string, extras?: Record<string, unknown>) =>
        logToolCall({
          requestId,
          tool: "generate_program",
          userPseudonym: claims?.sub,
          latencyMs: Date.now() - start,
          success,
          ...(error ? { error } : {}),
          ...(extras ? { extras } : {}),
        });

      try {
        if (!claims || !hasScope(claims.scope, "training:write")) {
          log(false, "scope_required");
          return errorResult(GENERATE_PROGRAM_ERRORS.scope);
        }

        const rateLimitError = deps.checkRateLimit(claims.sub);
        if (rateLimitError) {
          log(false, "rate_limited");
          return errorResult(`Error: ${rateLimitError}`);
        }

        const bridgeInput: Record<string, unknown> = { autoActivate: true };
        if (params.goal !== undefined) bridgeInput.goal = params.goal;
        if (params.durationWeeks !== undefined) bridgeInput.durationWeeks = params.durationWeeks;
        if (params.sessionsPerWeek !== undefined) bridgeInput.sessionsPerWeek = params.sessionsPerWeek;
        if (params.startDate !== undefined) bridgeInput.startDate = params.startDate;
        if (params.notes !== undefined) bridgeInput.notes = params.notes;
        if (params.programType !== undefined) bridgeInput.programType = params.programType;
        if (params.planRelation !== undefined) bridgeInput.planRelation = params.planRelation;

        const bridged = await deps.startBuild(claims.profile_id, bridgeInput);
        if (!bridged.ok || bridged.result == null) {
          log(false, bridged.error ?? "bridge_failed");
          return errorResult(GENERATE_PROGRAM_ERRORS.tryAgain);
        }

        const res = bridged.result as { status?: string; jobId?: string };
        const rawStatus = res.status;
        const state: GenerateProgramState =
          rawStatus === "already_running"
            ? "already_running"
            : rawStatus === "needs_intake"
              ? "needs_intake"
              : rawStatus === "quota_exceeded"
                ? "quota_exceeded"
                : "queued";

        const link = await mintSignedEntryLink(generateProgramRouteOf(state), claims);
        const reply = buildGenerateProgramReply(
          state,
          link,
          typeof res.jobId === "string" && res.jobId.length > 0 ? res.jobId : undefined,
        );
        const scrubbed = scrubDocument(reply as unknown as Record<string, unknown>);
        log(true, undefined, { reply_state: reply.state });
        return { content: [{ type: "text" as const, text: JSON.stringify(scrubbed, null, 2) }] };
      } catch (error) {
        log(false, "generate_program_failed", { error_name: error instanceof Error ? error.name : "unknown" });
        return errorResult(GENERATE_PROGRAM_ERRORS.tryAgain);
      }
    },
  );
}
