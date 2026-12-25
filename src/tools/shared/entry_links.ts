/**
 * Entry links handed by the connector to an assistant.
 *
 * Plain links open `/start/<route>` in Pelaris. When the verified connector
 * request facts carry `uid` and `profileId`, `mintSignedEntryLink` writes a single-use,
 * 10-minute SHA-256 token record to `handoff_tokens/{tokenHash}` and returns
 * `https://coach.pelaris.io/start/<route>?h=<opaqueToken>`, falling back cleanly
 * to the plain `/start/<route>` link if credentials are absent or storage fails.
 */

import crypto from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { currentConnectorFacts, type ConnectorFacts } from "../../connector/connector_use.js";
import { assertAllowedCollection, db, getActiveQueueDocuments, profileSubcollection } from "../../firestore-client.js";

export const ENTRY_BASE_URL = "https://coach.pelaris.io/start";

export const ENTRY_LINK_PROGRAM = "https://coach.pelaris.io/start/program";
export const ENTRY_LINK_TRAIN = "https://coach.pelaris.io/start/train";
export const ENTRY_LINK_SCAN = "https://coach.pelaris.io/start/scan";
export const ENTRY_LINK_BODY = "https://coach.pelaris.io/start/body";
export const ENTRY_LINK_CALCULATORS = "https://coach.pelaris.io/start/calculators";

export const HANDOFF_ROUTES = [
  "program",
  "train",
  "scan",
  "body",
  "calculators",
  // One session. The token record carries `session_id`, and the app checks the session belongs to
  // the signed-in person before it opens. The link also carries `to=<sessionId>`, which is only a
  // destination: it signs nobody in and works after the token has expired.
  "session",
] as const;

export type HandoffRoute = (typeof HANDOFF_ROUTES)[number];

export const HANDOFF_TOKENS_COLLECTION = "handoff_tokens";
export const HANDOFF_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const HANDOFF_TOKEN_SHAPE = /^[A-Za-z0-9_-]{32,64}$/;

const SAFE_ID_SHAPE = /^[A-Za-z0-9._-]{1,128}$/;

export function isHandoffRoute(value: unknown): value is HandoffRoute {
  return (
    typeof value === "string" &&
    (HANDOFF_ROUTES as readonly string[]).includes(value)
  );
}

/** A destination id that may ride in a link as `to`: a session id, or `debrief-<YYYY-MM-DD>`. */
export const ENTRY_DESTINATION_SHAPE = /^[A-Za-z0-9_-]{1,80}$/;

export function isEntryDestination(value: unknown): value is string {
  return typeof value === "string" && ENTRY_DESTINATION_SHAPE.test(value);
}

/**
 * The plain link for a route. `to` names where to land (a session id, or a week's debrief) and
 * nothing else: no token, no profile id. The app resolves it inside the signed-in person's own
 * profile, so the link still lands in the right place after its sign-in token has expired.
 */
export function plainEntryLink(route: HandoffRoute, to?: string): string {
  if (!isHandoffRoute(route)) {
    throw new Error("Unsupported entry route");
  }
  const base = `${ENTRY_BASE_URL}/${route}`;
  return isEntryDestination(to) ? `${base}?to=${to}` : base;
}

/** `debrief-2026-12-21` for the week starting that Monday, or undefined when the day is not a date. */
export function debriefDestination(weekStarting: unknown): string | undefined {
  return typeof weekStarting === "string" && /^\d{4}-\d{2}-\d{2}$/.test(weekStarting.slice(0, 10))
    ? `debrief-${weekStarting.slice(0, 10)}`
    : undefined;
}

export function hashHandoffToken(opaqueToken: string): string {
  return crypto.createHash("sha256").update(opaqueToken, "utf8").digest("hex");
}

function isSafeId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    SAFE_ID_SHAPE.test(value) &&
    value !== "." &&
    value !== ".."
  );
}

export interface HandoffClaimsLike {
  uid?: string | null;
  profile_id?: string | null;
  profileId?: string | null;
}

export interface HandoffTokenRecord {
  uid: string;
  profile_id: string;
  route: HandoffRoute;
  /** Only on a `session` link: the session the link opens. */
  session_id?: string;
  issued_by: "connector";
  created_at: FirebaseFirestore.FieldValue;
  expire_at: FirebaseFirestore.Timestamp;
  consumed_at: null;
}

export interface MintSignedEntryLinkDeps {
  nowMs?: () => number;
  generateToken?: () => string;
  getConnectorFacts?: () => ConnectorFacts | null;
  writeTokenDoc?: (tokenHash: string, data: HandoffTokenRecord) => Promise<void>;
}

export interface EntryLinkTarget {
  /** Required for the `session` route, and only allowed there. */
  sessionId?: string;
  /** Where to land, carried in the link as `to`. A `session` link uses its session id. */
  to?: string;
}

async function defaultWriteTokenDoc(
  tokenHash: string,
  data: HandoffTokenRecord,
): Promise<void> {
  assertAllowedCollection(HANDOFF_TOKENS_COLLECTION);
  await db.collection(HANDOFF_TOKENS_COLLECTION).doc(tokenHash).create(data);
}

/**
 * Mints a short-lived signed entry link for `route`, or falls back to the plain
 * `/start/<route>` link when `uid`/`profile_id` are unavailable or Firestore fails.
 */
export async function mintSignedEntryLink(
  route: HandoffRoute,
  claims: HandoffClaimsLike | null | undefined,
  deps: MintSignedEntryLinkDeps = {},
  target: EntryLinkTarget = {},
): Promise<string> {
  // A session link without a usable session id cannot be honoured: the program link is the safe one.
  if (route === "session" && !isEntryDestination(target.sessionId)) {
    return mintSignedEntryLink("program", claims, deps);
  }
  const sessionId = route === "session" ? target.sessionId : undefined;
  const fallback = plainEntryLink(route, sessionId ?? target.to);

  // Identity comes only from the verified connector request facts. Claims may
  // only narrow: a claims profile id that differs from the facts gets the plain link.
  const facts = (deps.getConnectorFacts ?? currentConnectorFacts)();
  if (!facts) return fallback;
  const rawProfileId =
    typeof facts.profileId === "string" ? facts.profileId.trim() : "";
  const rawUid = typeof facts.uid === "string" ? facts.uid.trim() : "";
  if (!isSafeId(rawProfileId) || !isSafeId(rawUid)) return fallback;

  const claimsProfileId =
    typeof claims?.profile_id === "string" && claims.profile_id.trim().length > 0
      ? claims.profile_id.trim()
      : typeof claims?.profileId === "string" && claims.profileId.trim().length > 0
        ? claims.profileId.trim()
        : "";
  if (claimsProfileId && claimsProfileId !== rawProfileId) return fallback;

  try {
    const opaqueToken = (
      deps.generateToken ?? (() => crypto.randomBytes(32).toString("base64url"))
    )();
    if (!HANDOFF_TOKEN_SHAPE.test(opaqueToken)) {
      return fallback;
    }
    const tokenHash = hashHandoffToken(opaqueToken);
    const nowMs = (deps.nowMs ?? Date.now)();
    const writeFn = deps.writeTokenDoc ?? defaultWriteTokenDoc;

    await writeFn(tokenHash, {
      uid: rawUid,
      profile_id: rawProfileId,
      route,
      ...(sessionId ? { session_id: sessionId } : {}),
      issued_by: "connector",
      created_at: FieldValue.serverTimestamp(),
      expire_at: Timestamp.fromMillis(nowMs + HANDOFF_TTL_MS),
      consumed_at: null,
    });

    return `${fallback}${fallback.includes("?") ? "&" : "?"}h=${opaqueToken}`;
  } catch {
    return fallback;
  }
}

/** The two existence reads behind a session link, injectable for tests. */
export interface SessionLinkDeps extends MintSignedEntryLinkDeps {
  diaryHas?: (profileId: string, sessionId: string) => Promise<boolean>;
  runningPlanHas?: (profileId: string, sessionId: string) => Promise<boolean>;
}

async function defaultDiaryHas(profileId: string, sessionId: string): Promise<boolean> {
  return (await profileSubcollection(profileId, "diary").doc(sessionId).get()).exists;
}

async function defaultRunningPlanHas(profileId: string, sessionId: string): Promise<boolean> {
  const { queueDocs } = await getActiveQueueDocuments(profileId);
  return queueDocs.some((doc) =>
    ((doc.data()?.sessions ?? []) as Array<Record<string, unknown>>).some((s) => s.id === sessionId));
}

/**
 * Which route a link to one session takes. `session` when the id is a logged or planned session
 * the app can open now: a diary document, or a session of a running plan. Otherwise `program`:
 * a session that sits only in a plan not yet started opens the plan page, where that plan is
 * reviewed and started. Two existence reads and no judgement. Being stricter than the app costs
 * a less exact link, never a refused one.
 */
export async function sessionLinkRoute(
  profileId: string | null | undefined,
  sessionId: unknown,
  deps: SessionLinkDeps = {},
): Promise<"session" | "program"> {
  if (!isSafeId(profileId) || !isEntryDestination(sessionId)) return "program";
  try {
    if (await (deps.diaryHas ?? defaultDiaryHas)(profileId, sessionId)) return "session";
    if (await (deps.runningPlanHas ?? defaultRunningPlanHas)(profileId, sessionId)) return "session";
  } catch {
    // A failed read gives the safe link.
  }
  return "program";
}

/**
 * The one way a tool links to a session: `/start/session?to=<id>&h=<token>` when the app can open
 * it, else the program link. Every tool that names a session in its reply mints through here.
 */
export async function mintSessionEntryLink(
  sessionId: unknown,
  claims: HandoffClaimsLike | null | undefined,
  deps: SessionLinkDeps = {},
): Promise<string> {
  const facts = (deps.getConnectorFacts ?? currentConnectorFacts)();
  const route = await sessionLinkRoute(facts?.profileId, sessionId, deps);
  return route === "session"
    ? mintSignedEntryLink("session", claims, deps, { sessionId: sessionId as string })
    : mintSignedEntryLink("program", claims, deps);
}

/**
 * A reply with its one link into the app, in `openInPelaris`. With a session id the link opens
 * that session (through `mintSessionEntryLink`); without one it opens `route`, landing on `to`
 * when given. A reply that already carries the field, or any failure, is returned as it was.
 */
export async function withOpenInPelaris<T extends object>(
  payload: T,
  claims: HandoffClaimsLike | null | undefined,
  target: { sessionId?: unknown; route?: HandoffRoute; to?: string },
  deps: SessionLinkDeps = {},
): Promise<T & { openInPelaris?: string }> {
  if (payload == null || typeof payload !== "object" || "openInPelaris" in payload) return payload as T & { openInPelaris?: string };
  try {
    const link = isEntryDestination(target.sessionId)
      ? await mintSessionEntryLink(target.sessionId, claims, deps)
      : await mintSignedEntryLink(target.route ?? "train", claims, deps, { to: target.to });
    return { ...payload, openInPelaris: link };
  } catch {
    return payload;
  }
}
