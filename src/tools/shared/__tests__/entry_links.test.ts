import { test } from "node:test";
import assert from "node:assert/strict";

import { runWithConnectorFacts } from "../../../connector/connector_use.js";
import {
  ENTRY_LINK_BODY,
  ENTRY_LINK_CALCULATORS,
  ENTRY_LINK_PROGRAM,
  ENTRY_LINK_SCAN,
  ENTRY_LINK_TRAIN,
  HANDOFF_ROUTES,
  HANDOFF_TTL_MS,
  hashHandoffToken,
  isHandoffRoute,
  mintSignedEntryLink,
  mintSessionEntryLink,
  sessionLinkRoute,
  plainEntryLink,
  debriefDestination,
  withOpenInPelaris,
  type HandoffTokenRecord,
} from "../entry_links.js";

const FAKE_UID = "synthetic_uid_0001";
const FAKE_PROFILE = "synthetic_profile_0001";
const FAKE_NOW_MS = 1_760_000_000_000;
const FACTS = { uid: FAKE_UID, profileId: FAKE_PROFILE, clientClass: "chatgpt" as const };

test("preserves existing entry link constants and closed route list", () => {
  assert.equal(ENTRY_LINK_PROGRAM, "https://coach.pelaris.io/start/program");
  assert.equal(ENTRY_LINK_TRAIN, "https://coach.pelaris.io/start/train");
  assert.equal(ENTRY_LINK_SCAN, "https://coach.pelaris.io/start/scan");
  assert.equal(ENTRY_LINK_BODY, "https://coach.pelaris.io/start/body");
  assert.equal(ENTRY_LINK_CALCULATORS, "https://coach.pelaris.io/start/calculators");

  assert.deepEqual(HANDOFF_ROUTES, [
    "program",
    "train",
    "scan",
    "body",
    "calculators",
    "session",
  ]);
  assert.equal(isHandoffRoute("plans"), false);
  assert.equal(isHandoffRoute("checkout"), false);
});

test("mints a signed link, stores only sha256(opaqueToken), and sets 10-minute TTL", async () => {
  const writes: Array<{ id: string; data: HandoffTokenRecord }> = [];
  const url = await mintSignedEntryLink(
    "scan",
    { profile_id: FAKE_PROFILE },
    {
      nowMs: () => FAKE_NOW_MS,
      getConnectorFacts: () => FACTS,
      writeTokenDoc: async (id, data) => {
        writes.push({ id, data });
      },
    },
  );

  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://coach.pelaris.io");
  assert.equal(parsed.pathname, "/start/scan");
  const opaque = parsed.searchParams.get("h");
  assert.ok(opaque && opaque.length === 43);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, hashHandoffToken(opaque));
  assert.equal(writes[0].id.includes(opaque), false);
  assert.equal(writes[0].data.uid, FAKE_UID);
  assert.equal(writes[0].data.profile_id, FAKE_PROFILE);
  assert.equal(writes[0].data.route, "scan");
  assert.equal(writes[0].data.issued_by, "connector");
  assert.equal(writes[0].data.consumed_at, null);
  assert.equal(writes[0].data.expire_at.toMillis(), FAKE_NOW_MS + HANDOFF_TTL_MS);
});

test("takes uid and profile id from verified connector request facts", async () => {
  const writes: Array<{ id: string; data: HandoffTokenRecord }> = [];
  const url = await runWithConnectorFacts(
    { uid: FAKE_UID, profileId: FAKE_PROFILE, clientClass: "chatgpt" },
    () =>
      mintSignedEntryLink(
        "body",
        { profile_id: FAKE_PROFILE },
        {
          nowMs: () => FAKE_NOW_MS,
          writeTokenDoc: async (id, data) => {
            writes.push({ id, data });
          },
        },
      ),
  );

  assert.match(url, /^https:\/\/coach\.pelaris\.io\/start\/body\?h=[A-Za-z0-9_-]{43}$/);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.uid, FAKE_UID);
  assert.equal(writes[0].data.profile_id, FAKE_PROFILE);
});

test("never takes identity from claims: no facts means the plain link, even with a full claims uid", async () => {
  const writes: HandoffTokenRecord[] = [];
  const url = await mintSignedEntryLink(
    "program",
    { uid: FAKE_UID, profile_id: FAKE_PROFILE },
    {
      getConnectorFacts: () => null,
      writeTokenDoc: async (_id, data) => {
        writes.push(data);
      },
    },
  );
  assert.equal(url, ENTRY_LINK_PROGRAM);
  assert.equal(writes.length, 0);
});

test("a claims profile id that differs from the facts gets the plain link", async () => {
  const writes: HandoffTokenRecord[] = [];
  const url = await mintSignedEntryLink(
    "train",
    { uid: FAKE_UID, profile_id: "synthetic_profile_other" },
    {
      getConnectorFacts: () => FACTS,
      writeTokenDoc: async (_id, data) => {
        writes.push(data);
      },
    },
  );
  assert.equal(url, ENTRY_LINK_TRAIN);
  assert.equal(writes.length, 0);
});

test("facts without a uid get the plain link", async () => {
  const url = await mintSignedEntryLink(
    "scan",
    null,
    {
      getConnectorFacts: () => ({ profileId: FAKE_PROFILE, clientClass: "chatgpt" }),
      writeTokenDoc: async () => {
        throw new Error("must not write");
      },
    },
  );
  assert.equal(url, ENTRY_LINK_SCAN);
});

test("falls back cleanly to plain /start/<route> when claims lack uid/profile_id or Firestore fails", async () => {
  assert.equal(await mintSignedEntryLink("program", null), ENTRY_LINK_PROGRAM);
  assert.equal(
    await mintSignedEntryLink("train", { profile_id: FAKE_PROFILE }),
    ENTRY_LINK_TRAIN,
  );
  assert.equal(
    await mintSignedEntryLink("scan", { uid: FAKE_UID }),
    ENTRY_LINK_SCAN,
  );

  const onFailure = await mintSignedEntryLink(
    "body",
    { uid: FAKE_UID, profile_id: FAKE_PROFILE },
    {
      getConnectorFacts: () => FACTS,
      writeTokenDoc: async () => {
        throw new Error("simulated firestore outage");
      },
    },
  );
  assert.equal(onFailure, ENTRY_LINK_BODY);

  await assert.rejects(
    () => mintSignedEntryLink("plans" as never, { uid: FAKE_UID, profile_id: FAKE_PROFILE }),
    /Unsupported entry route/,
  );
});

// ---- Links that open one session or one week ----

const TOKEN = "t".repeat(43);
const mintDeps = (records: HandoffTokenRecord[]) => ({
  nowMs: () => FAKE_NOW_MS,
  generateToken: () => TOKEN,
  getConnectorFacts: () => FACTS,
  writeTokenDoc: async (_hash: string, data: HandoffTokenRecord) => { records.push(data); },
});

test("a destination rides in the plain link as `to`, and an unsafe one is dropped", () => {
  assert.equal(plainEntryLink("session", "sess_123"), "https://coach.pelaris.io/start/session?to=sess_123");
  assert.equal(plainEntryLink("train", "debrief-2026-12-21"), "https://coach.pelaris.io/start/train?to=debrief-2026-12-21");
  assert.equal(plainEntryLink("train", "a b&h=steal"), "https://coach.pelaris.io/start/train");
  assert.equal(debriefDestination("2026-12-21"), "debrief-2026-12-21");
  assert.equal(debriefDestination("next week"), undefined);
});

test("the route helper: session for a diary id or a running-plan session, program otherwise", async () => {
  const no = async () => false;
  const yes = async () => true;
  assert.equal(await sessionLinkRoute(FAKE_PROFILE, "diary1", { diaryHas: yes, runningPlanHas: no }), "session");
  assert.equal(await sessionLinkRoute(FAKE_PROFILE, "plan_s1", { diaryHas: no, runningPlanHas: yes }), "session");
  // Only in a plan not yet started, or nowhere: the program page.
  assert.equal(await sessionLinkRoute(FAKE_PROFILE, "draft_s1", { diaryHas: no, runningPlanHas: no }), "program");
  assert.equal(await sessionLinkRoute(FAKE_PROFILE, "bad id", { diaryHas: yes, runningPlanHas: yes }), "program");
  assert.equal(await sessionLinkRoute(null, "diary1", { diaryHas: yes, runningPlanHas: yes }), "program");
  const boom = async () => { throw new Error("read failed"); };
  assert.equal(await sessionLinkRoute(FAKE_PROFILE, "diary1", { diaryHas: boom, runningPlanHas: boom }), "program");
});

test("a session link carries `to` and the token, and its record names the session", async () => {
  const records: HandoffTokenRecord[] = [];
  const link = await runWithConnectorFacts(FACTS, () =>
    mintSessionEntryLink("diary1", null, { ...mintDeps(records), diaryHas: async () => true, runningPlanHas: async () => false }));
  assert.equal(link, `https://coach.pelaris.io/start/session?to=diary1&h=${TOKEN}`);
  assert.equal(records.length, 1);
  assert.equal(records[0].route, "session");
  assert.equal(records[0].session_id, "diary1");
  assert.equal(records[0].expire_at.toMillis(), FAKE_NOW_MS + HANDOFF_TTL_MS);
});

test("a session only in a plan not yet started links to the program, with no `to` and no session on the record", async () => {
  const records: HandoffTokenRecord[] = [];
  const link = await runWithConnectorFacts(FACTS, () =>
    mintSessionEntryLink("draft_s1", null, { ...mintDeps(records), diaryHas: async () => false, runningPlanHas: async () => false }));
  assert.equal(link, `https://coach.pelaris.io/start/program?h=${TOKEN}`);
  assert.equal(records[0].route, "program");
  assert.equal("session_id" in records[0], false);
});

test("other routes never carry a session id on the record", async () => {
  const records: HandoffTokenRecord[] = [];
  const link = await mintSignedEntryLink("train", null, mintDeps(records), { sessionId: "diary1", to: "debrief-2026-12-21" });
  assert.equal(link, `https://coach.pelaris.io/start/train?to=debrief-2026-12-21&h=${TOKEN}`);
  assert.equal("session_id" in records[0], false);
});

test("without verified facts a session reply still gets a plain link, and no token is written", async () => {
  const records: HandoffTokenRecord[] = [];
  const out = await withOpenInPelaris({ sessionId: "diary1" }, null, { sessionId: "diary1" },
    { ...mintDeps(records), getConnectorFacts: () => null, diaryHas: async () => true });
  assert.equal(out.openInPelaris, "https://coach.pelaris.io/start/program");
  assert.equal(records.length, 0);
});

test("withOpenInPelaris adds one link, keeps the reply, and never replaces a link already there", async () => {
  const records: HandoffTokenRecord[] = [];
  const deps = { ...mintDeps(records), diaryHas: async () => true, runningPlanHas: async () => false };
  const logged = await withOpenInPelaris({ status: "logged", sessionId: "diary1" }, null, { sessionId: "diary1" }, deps);
  assert.equal(logged.status, "logged");
  assert.equal(logged.openInPelaris, `https://coach.pelaris.io/start/session?to=diary1&h=${TOKEN}`);
  const week = await withOpenInPelaris({ weekStarting: "2026-12-21" }, null, { route: "train", to: debriefDestination("2026-12-21") }, deps);
  assert.equal(week.openInPelaris, `https://coach.pelaris.io/start/train?to=debrief-2026-12-21&h=${TOKEN}`);
  const batch = await withOpenInPelaris({ moved: 3 }, null, { sessionId: undefined, route: "train" }, deps);
  assert.equal(batch.openInPelaris, `https://coach.pelaris.io/start/train?h=${TOKEN}`);
  const kept = await withOpenInPelaris({ openInPelaris: "https://example.test/x" }, null, { sessionId: "diary1" }, deps);
  assert.equal(kept.openInPelaris, "https://example.test/x");
});
