// Run against a local test API with Node 22. Each phase runs in a fresh process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createReviewStorage } from "../mobile/src/reviewStorage.js";

const base = process.env.ATLAS_TEST_API || "http://127.0.0.1:8014/api/v1";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
async function post(path, data, token) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client": "native",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(data),
  });
  assert.ok(response.ok, `${path} returned ${response.status}`);
  return response.json();
}
const phase = process.argv[2];
if (!phase) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-offline-"));
  try {
    const guest = await post("/auth/guest", {}),
      token = guest.access_token;
    const mask = crypto.randomUUID();
    // An author-owned synthetic image is supplied on stdin by the caller.
    let image = "";
    for await (const chunk of process.stdin) image += chunk;
    const diagram = await post(
      "/spotters/diagrams",
      {
        title: "Offline fixture",
        masks: [
          { id: mask, x: 0.3, y: 0.4, w: 0.2, h: 0.1, answers: ["Label"] },
        ],
        image: image.trim(),
        permission: true,
      },
      token,
    );
    await post(
      "/spotters/attempt",
      {
        request_id: crypto.randomUUID(),
        mode: "image",
        diagram: diagram.id,
        version: diagram.version,
        target: mask,
        answer: "Wrong",
      },
      token,
    );
    for (const step of [
      "download",
      "offline",
      "resume",
      "lost-response",
      "reconnect",
    ]) {
      const run = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), step],
        {
          input: JSON.stringify({
            dir,
            owner: guest.user.id,
            token: step === "offline" || step === "resume" ? null : token,
          }),
          encoding: "utf8",
        },
      );
      assert.equal(run.status, 0, run.stderr);
      console.log(step + " passed");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} else {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const { dir, owner, token } = JSON.parse(input),
    db = new DatabaseSync(join(dir, "session.sqlite"));
  const adapter = {
    execAsync: (sql) => db.exec(sql),
    runAsync: (sql, ...args) => db.prepare(sql).run(...args),
    getFirstAsync: (sql, ...args) => db.prepare(sql).get(...args),
  };
  const store = createReviewStorage(async () => adapter, {
    post: async (path, body) => {
      assert.ok(token, "Offline practice tried to contact the API");
      const response = await post(path, body, token);
      if (phase === "lost-response")
        throw Error("Connection lost after commit");
      return response;
    },
  });
  if (phase === "download") {
    const p = await store.downloadPack(owner);
    assert.equal(p.items[0].label, "Due card");
    assert.match(
      p.images[p.items[0].visual.diagram],
      /^data:image\/jpeg;base64,/,
    );
  } else if (phase === "offline") {
    const p = await store.readPack(owner);
    assert.equal(p.ratings.length, 0);
    await store.ratePack(p, "again");
  } else if (phase === "resume") {
    let p = await store.readPack(owner);
    assert.deepEqual(p.ratings, ["again"]);
    assert.ok(p.images[p.items[0].visual.diagram]);
    while (p.ratings.length < p.items.length)
      p = await store.ratePack(p, "good");
  } else if (phase === "lost-response") {
    await assert.rejects(store.syncPack(owner), /after commit/);
    assert.equal((await store.readPack(owner)).synced, false);
  } else {
    const p = await store.syncPack(owner);
    assert.equal(p.synced, true);
    assert.equal((await store.readPack(owner)).synced, true);
  }
  db.close();
}
