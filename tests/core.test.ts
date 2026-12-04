import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { formatTimestamp, notesToMarkdown } from "../src/lib/format";
import { extractJson, buildNotes } from "../src/lib/acta";
import { isPublic } from "../src/middleware";

test("formatTimestamp formats mm:ss and hh:mm:ss", () => {
  assert.equal(formatTimestamp(0), "00:00");
  assert.equal(formatTimestamp(65_000), "01:05");
  assert.equal(formatTimestamp(3_661_000), "1:01:01");
  assert.equal(formatTimestamp(-500), "00:00");
});

test("notesToMarkdown includes timestamped transcript", () => {
  const md = notesToMarkdown(
    {
      summary: "Agreed on Q3 roadmap.",
      decisions: ["Ship live mode"],
      actionItems: [{ owner: "Ana", task: "Publish build", due: "Friday" }],
      language: "en",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    [{ speaker: "You", startMs: 12_000, text: "Let us ship on Friday." }],
    "Weekly Sync"
  );
  assert.match(md, /# Weekly Sync/);
  assert.match(md, /\[00:12\] \*\*You:\*\* Let us ship on Friday\./);
  assert.match(md, /\| Ana \| Publish build \| Friday \|/);
});

test("extractJson repairs code fences and trailing commas", () => {
  const raw =
    '```json\n{"summary":"Ok","decisions":["D1",],"actionItems":[{"owner":"","task":"Follow up","due":null},],}\n```';
  const parsed = extractJson(raw);
  const notes = buildNotes(parsed, "en");
  assert.equal(notes.summary, "Ok");
  assert.deepEqual(notes.decisions, ["D1"]);
  assert.deepEqual(notes.actionItems, [
    { owner: "Unassigned", task: "Follow up", due: null },
  ]);
});

test("middleware isPublic exempts only public and share routes", () => {
  assert.equal(isPublic("/login"), true);
  assert.equal(isPublic("/api/login"), true);
  assert.equal(isPublic("/about"), true);
  assert.equal(isPublic("/share/abc123"), true);
  assert.equal(isPublic("/api/share/abc123"), true);

  assert.equal(isPublic("/"), false);
  assert.equal(isPublic("/api/meetings"), false);
  assert.equal(isPublic("/api/live/token"), false);
  assert.equal(isPublic("/api/meetings/123/share"), false);
});

test("share token lifecycle: create, lookup, revoke", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "scriba-test-"));
  process.env.SCRIBA_DATA_DIR = tmpDir;

  try {
    const store = await import("../src/lib/store");
    const meeting = await store.createLiveMeeting("testuser");
    const share = await store.createShareLink("testuser", meeting.id);
    assert.ok(share && share.token.length >= 32);

    const publicView = await store.getSharedMeetingByToken(share.token);
    assert.ok(publicView);
    assert.equal("ownerId" in publicView, false);
    assert.equal("llm" in publicView, false);

    const revoked = await store.revokeShareLink("testuser", meeting.id);
    assert.equal(revoked, true);
    assert.equal(await store.getSharedMeetingByToken(share.token), null);
    assert.equal(await store.getSharedMeetingByToken("../etc/passwd"), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
