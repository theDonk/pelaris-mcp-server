/**
 * MCP Tool: generate_program
 * Scope: training:write
 *
 * Forwards a typed build request to the core bridge ("start_program_build") and returns the
 * server's structured result plus one plain sentence per status for the athlete. The server
 * decides whether a build starts and whether it lands as a draft or as the plan.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "../../auth.js";
import { getRequestAuth } from "../../request-context.js";
import { checkGenerationRateLimit } from "../../middleware/rate-limiter.js";
import { logToolCall, generateRequestId } from "../../logger.js";
import { scrubDocument } from "../../scrubber.js";
import { callCoreBridge } from "../shared/bridge_client.js";
import { mintSignedEntryLink } from "../shared/entry_links.js";
import { neutralProgramResult } from "../shared/quota_reply.js";

export const GENERATE_PROGRAM_DESCRIPTION =
  "Starts a background build of a personalized training program in Pelaris from the athlete's saved profile. " +
  "A new build is added as a draft to review in the Pelaris app unless the athlete has no running plan. " +
  "Returns the build's status and a link to it in Pelaris.";

export const GENERATE_PROGRAM_INPUT = {
  replaceExisting: z
    .boolean()
    .optional()
    .describe("true only when the athlete has said they want their current plan replaced"),
  goal: z.string().min(1).max(300).optional().describe("The athlete's primary training goal"),
  sessionsPerWeek: z.number().int().min(1).max(21).optional().describe("Sessions a week, only if the athlete said a number. Leave it out and their coach decides."),
  durationWeeks: z.number().int().min(1).max(52).optional().describe("Plan length in weeks, only if the athlete said a number. Leave it out and their coach decides."),
  startDate: z.string().max(20).optional().describe("Preferred start date as YYYY-MM-DD"),
  notes: z.string().max(1500).optional().describe("Extra constraints or preferences from the athlete"),
};

export const GenerateProgramRequestSchema = z.object(GENERATE_PROGRAM_INPUT).strict();
export type GenerateProgramRequest = z.infer<typeof GenerateProgramRequestSchema>;

export type GenerateProgramStatus = "queued" | "already_running" | "needs_details" | "quota_exceeded" | "not_started";

const MISSING_WORDS: Record<string, string> = {
  goal: "a goal",
  training_days: "your training days",
};

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim().length > 0 ? v : undefined;
}

/** One plain sentence per server status, written for the athlete. Never claims a draft is the active plan. */
export function describeGenerateProgramResult(result: Record<string, unknown>): string {
  const serverMessage = str(result.message);
  switch (result.status) {
    case "queued":
      return result.draft === true
        ? "Your program is being built. It will be ready to review in Pelaris."
        : "Your program is being built and will become your plan in Pelaris.";
    case "already_running":
      return "A program is already being built for you in Pelaris.";
    case "needs_details": {
      const missing = Array.isArray(result.missing)
        ? result.missing.map((m) => MISSING_WORDS[String(m)] ?? String(m).replace(/_/g, " "))
        : [];
      return missing.length > 0
        ? `Pelaris needs ${joinWords(missing)} before it can build your program.`
        : "Pelaris needs a few more details before it can build your program.";
    }
    case "quota_exceeded":
      return String(neutralProgramResult(result).message);
    default:
      return serverMessage ?? "Your program was not started.";
  }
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
      inputSchema: GENERATE_PROGRAM_INPUT,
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

        const bridgeInput: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(params)) {
          if (value !== undefined) bridgeInput[key] = value;
        }

        const bridged = await deps.startBuild(claims.profile_id, bridgeInput);
        if (!bridged.ok || bridged.result == null) {
          log(false, bridged.error ?? "bridge_failed");
          return errorResult(GENERATE_PROGRAM_ERRORS.tryAgain);
        }

        const res = neutralProgramResult(bridged.result as Record<string, unknown>);
        const withLink = res.status === "queued" || res.status === "already_running";
        const link = withLink ? await mintSignedEntryLink("train", claims) : undefined;
        const scrubbed = scrubDocument(link ? { ...res, link } : res);
        log(true, undefined, { reply_status: typeof res.status === "string" ? res.status : "unknown" });
        return {
          content: [{ type: "text" as const, text: describeGenerateProgramResult(scrubbed) + (link ? `
${link}` : "") }],
          structuredContent: scrubbed,
        };
      } catch (error) {
        log(false, "generate_program_failed", { error_name: error instanceof Error ? error.name : "unknown" });
        return errorResult(GENERATE_PROGRAM_ERRORS.tryAgain);
      }
    },
  );
}
