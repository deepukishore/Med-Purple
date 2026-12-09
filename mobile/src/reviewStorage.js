export function createReviewStorage(openDatabase, api) {
  let opening;
  async function database() {
    if (!opening)
      opening = (async () => {
        const db = await openDatabase("study-sessions.db");
        await db.execAsync(
          "CREATE TABLE IF NOT EXISTS review_pack(owner TEXT PRIMARY KEY, id TEXT NOT NULL, content TEXT NOT NULL, ratings TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0)",
        );
        return db;
      })().catch((e) => {
        opening = null;
        throw e;
      });
    return opening;
  }
  async function readPack(owner) {
    const row = await (
      await database()
    ).getFirstAsync("SELECT * FROM review_pack WHERE owner=?", owner);
    return row
      ? {
          ...JSON.parse(row.content),
          ratings: JSON.parse(row.ratings),
          synced: Boolean(row.synced),
        }
      : null;
  }
  async function downloadPack(owner) {
    const data = await api.post("/offline/packs", {});
    if (data.owner !== owner)
      throw Error("Reopen the session with its original account.");
    const db = await database();
    await db.runAsync(
      "INSERT INTO review_pack(owner,id,content,ratings,synced) VALUES(?,?,?,'[]',0) ON CONFLICT(owner) DO UPDATE SET id=excluded.id,content=excluded.content,ratings='[]',synced=0 WHERE review_pack.synced=1",
      owner,
      data.id,
      JSON.stringify(data),
    );
    return readPack(owner);
  }
  async function ratePack(pack, rating) {
    const ratings = [...pack.ratings, rating];
    await (
      await database()
    ).runAsync(
      "UPDATE review_pack SET ratings=? WHERE owner=? AND id=? AND ratings=? AND synced=0",
      JSON.stringify(ratings),
      pack.owner,
      pack.id,
      JSON.stringify(pack.ratings),
    );
    return readPack(pack.owner);
  }
  async function syncPack(owner) {
    const pack = await readPack(owner);
    if (!pack || pack.synced || pack.ratings.length !== pack.items.length)
      return pack;
    await api.post("/offline/packs/" + pack.id + "/sync", {
      ratings: pack.ratings,
    });
    await (
      await database()
    ).runAsync(
      "UPDATE review_pack SET synced=1 WHERE owner=? AND id=?",
      owner,
      pack.id,
    );
    return { ...pack, synced: true };
  }

  return { readPack, downloadPack, ratePack, syncPack };
}
