const MIN = -75,
  MAX = 150;
const response = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function authenticated(req, secret) {
  if (!secret) return false;
  const provided = (req.headers.get("Authorization") ?? "").replace(
    /^Bearer /,
    "",
  );
  if (provided.length > 512) return false;
  const hash = async (s) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    );
  const [a, b] = await Promise.all([hash(provided), hash(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function body(req) {
  const text = await req.text();
  if (text.length > 2048) throw Error("Request too large.");
  const b = JSON.parse(text);
  if (!b || typeof b !== "object" || Array.isArray(b))
    throw Error("Invalid request.");
  return b;
}
async function route(req, env) {
  const u = new URL(req.url),
    id = u.searchParams.get("session");
  if (u.pathname === "/v1/poll" && req.method === "GET") {
    const s = id
      ? await env.DB.prepare("SELECT id,name,state FROM sessions WHERE id=?")
          .bind(id)
          .first()
      : await env.DB.prepare(
          "SELECT id,name,state FROM sessions WHERE active=1",
        ).first();
    if (!s)
      return response(
        {
          error:
            "No session is open yet. The presenter will start one before voting.",
        },
        404,
      );
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM votes WHERE session=?",
    )
      .bind(s.id)
      .first();
    const distribution =
      s.state === "open"
        ? null
        : (
            await env.DB.prepare(
              "SELECT value,COUNT(*) AS n FROM votes WHERE session=? GROUP BY value ORDER BY value",
            )
              .bind(s.id)
              .all()
          ).results;
    return response({
      ...s,
      count: count.n,
      distribution,
      ...(s.state === "revealed"
        ? { estimate: Math.round(100 * (Math.exp(0.565) - 1)) }
        : {}),
    });
  }
  if (u.pathname === "/v1/vote" && req.method === "POST") {
    let b;
    try {
      b = await body(req);
    } catch {
      return response({ error: "Invalid response." }, 400);
    }
    if (
      typeof b.session !== "string" ||
      b.session.length > 80 ||
      typeof b.voter !== "string" ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(b.voter) ||
      !Number.isInteger(b.value) ||
      b.value < MIN ||
      b.value > MAX
    )
      return response(
        { error: "Choose a prediction between −75% and +150%." },
        400,
      );
    const r = await env.DB.prepare(
      "INSERT INTO votes(session,voter,value,submitted_at) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM sessions WHERE id=? AND state='open') ON CONFLICT(session,voter) DO UPDATE SET value=excluded.value,submitted_at=excluded.submitted_at",
    )
      .bind(b.session, b.voter, b.value, new Date().toISOString(), b.session)
      .run();
    return r.meta.changes
      ? response({ saved: true, value: b.value })
      : response({ error: "Voting is closed." }, 409);
  }
  if (u.pathname.startsWith("/v1/admin/")) {
    if (!env.ADMIN_PASSWORD)
      return response(
        { error: "The presenter passcode has not been configured." },
        503,
      );
    if (!(await authenticated(req, env.ADMIN_PASSWORD)))
      return response({ error: "Incorrect presenter passcode." }, 401);
    if (u.pathname === "/v1/admin/sessions" && req.method === "GET")
      return response({
        sessions: (
          await env.DB.prepare(
            "SELECT s.id,s.name,s.state,s.created_at,COUNT(v.voter) AS count FROM sessions s LEFT JOIN votes v ON v.session=s.id GROUP BY s.id ORDER BY s.created_at DESC",
          ).all()
        ).results,
      });
    if (u.pathname === "/v1/admin/export" && req.method === "GET") {
      if (!id) return response({ error: "Choose a session." }, 400);
      const s = await env.DB.prepare("SELECT id FROM sessions WHERE id=?")
        .bind(id)
        .first();
      if (!s) return response({ error: "Session not found." }, 404);
      const rows = (
        await env.DB.prepare(
          "SELECT value,submitted_at FROM votes WHERE session=? ORDER BY submitted_at",
        )
          .bind(id)
          .all()
      ).results;
      return new Response(
        "prediction_percent,submitted_at\n" +
          rows.map((r) => `${r.value},${r.submitted_at}`).join("\n"),
        {
          headers: { "Content-Type": "text/csv", "Cache-Control": "no-store" },
        },
      );
    }
    if (u.pathname === "/v1/admin/action" && req.method === "POST") {
      let b;
      try {
        b = await body(req);
      } catch {
        return response({ error: "Invalid request." }, 400);
      }
      if (b.action === "create") {
        if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 100)
          return response(
            { error: "Enter a session name (up to 100 characters)." },
            400,
          );
        const session = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE sessions SET active=0,state=CASE WHEN state='open' THEN 'closed' ELSE state END WHERE active=1",
          ),
          env.DB.prepare(
            "INSERT INTO sessions(id,name,state,active,created_at) VALUES(?,?,?,?,?)",
          ).bind(session, b.name.trim(), "open", 1, new Date().toISOString()),
        ]);
        return response({ id: session });
      }
      if (!["close", "reveal"].includes(b.action) || typeof b.id !== "string")
        return response({ error: "Invalid action." }, 400);
      const r = await env.DB.prepare(
        "UPDATE sessions SET state=? WHERE id=? AND state=?",
      )
        .bind(
          b.action === "close" ? "closed" : "revealed",
          b.id,
          b.action === "close" ? "open" : "closed",
        )
        .run();
      return r.meta.changes
        ? response({ saved: true })
        : response({ error: "The session has already changed." }, 409);
    }
  }
  return response({ error: "Not found." }, 404);
}
export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin"),
      allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim());
    if (origin && !allowed.includes(origin))
      return response({ error: "Origin is not allowed." }, 403);
    if (req.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin ?? allowed[0] ?? "",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        },
      });
    let res;
    try {
      res = await route(req, env);
    } catch (e) {
      console.error("Poll request failed:", e.message);
      res = response(
        { error: "The poll could not connect to storage. Please retry." },
        500,
      );
    }
    const headers = new Headers(res.headers);
    if (origin) headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(res.body, { status: res.status, headers });
  },
};
