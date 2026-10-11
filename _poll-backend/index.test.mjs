import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "./index.mjs";
const db = new DatabaseSync(":memory:");
db.exec(
  readFileSync(new URL("./migrations/0001_poll.sql", import.meta.url), "utf8"),
);
const DB = {
  prepare(sql) {
    return {
      args: [],
      bind(...args) {
        this.args = args;
        return this;
      },
      async first() {
        return db.prepare(sql).get(...this.args) ?? null;
      },
      async all() {
        return { results: db.prepare(sql).all(...this.args) };
      },
      async run() {
        const r = db.prepare(sql).run(...this.args);
        return { meta: { changes: Number(r.changes) } };
      },
    };
  },
  async batch(statements) {
    db.exec("BEGIN");
    try {
      const r = [];
      for (const s of statements) r.push(await s.run());
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  },
};
const secret = "temporary-test-only";
const env = {
  DB,
  ADMIN_PASSWORD: secret,
  ALLOWED_ORIGINS: "https://jacobjameson.com",
};
async function call(
  path,
  body,
  admin = false,
  origin = "https://jacobjameson.com",
) {
  const headers = { Origin: origin };
  if (body) headers["Content-Type"] = "application/json";
  if (admin) headers.Authorization = "Bearer " + secret;
  const r = await worker.fetch(
    new Request("https://poll.test" + path, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
  const data = r.headers.get("Content-Type")?.includes("json")
    ? await r.json()
    : await r.text();
  return { r, data };
}
test("live-poll flow preserves predictions and locks the reveal", async () => {
  assert.equal((await call("/v1/admin/sessions")).r.status, 401);
  assert.equal(
    (await call("/v1/admin/action", { action: "create", name: "Talk" })).r
      .status,
    401,
  );
  const {
    data: { id },
  } = await call("/v1/admin/action", { action: "create", name: "Talk" }, true);
  const voter = crypto.randomUUID();
  assert.equal(
    (await call("/v1/vote", { session: id, voter, value: -20 })).r.status,
    200,
  );
  assert.equal(
    (await call("/v1/vote", { session: id, voter, value: 15 })).r.status,
    200,
  );
  let p = (await call("/v1/poll")).data;
  assert.equal(p.count, 1);
  assert.equal(p.distribution, null);
  assert.equal(p.estimate, undefined);
  for (const value of [151, 1.5, -76])
    assert.equal(
      (await call("/v1/vote", { session: id, voter, value })).r.status,
      400,
    );
  assert.equal(
    (await call("/v1/admin/action", { action: "reveal", id }, true)).r.status,
    409,
  );
  assert.equal(
    (await call("/v1/admin/action", { action: "close", id }, true)).r.status,
    200,
  );
  p = (await call("/v1/poll")).data;
  assert.deepEqual(p.distribution, [{ value: 15, n: 1 }]);
  assert.equal(p.estimate, undefined);
  assert.equal(
    (
      await call("/v1/vote", {
        session: id,
        voter: crypto.randomUUID(),
        value: 50,
      })
    ).r.status,
    409,
  );
  assert.equal(
    (await call("/v1/admin/action", { action: "reveal", id }, true)).r.status,
    200,
  );
  assert.equal((await call("/v1/poll")).data.estimate, 76);
  const csv = await call("/v1/admin/export?session=" + id, undefined, true);
  assert.match(csv.data, /15,/);
  assert.equal((await call("/v1/admin/export?session=" + id)).r.status, 401);
  assert.equal(
    (
      await call(
        "/v1/admin/action",
        { action: "create", name: "Next talk" },
        true,
      )
    ).r.status,
    200,
  );
  assert.equal((await call("/v1/poll")).data.count, 0);
  assert.equal((await call("/v1/poll?session=" + id)).data.count, 1);
  assert.equal(
    (await call("/v1/poll", undefined, false, "https://other.test")).r.status,
    403,
  );
  const preflight = await worker.fetch(
    new Request("https://poll.test/v1/vote", {
      method: "OPTIONS",
      headers: { Origin: "https://jacobjameson.com" },
    }),
    env,
  );
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("Access-Control-Allow-Origin"),
    "https://jacobjameson.com",
  );
  assert.equal(
    (await call("/v1/poll")).r.headers.get("Cache-Control"),
    "no-store",
  );
});
