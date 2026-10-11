const $ = (id) => document.getElementById(id);
const view = document.body.dataset.view;
const query = new URLSearchParams(location.search);
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const apiBase =
  (local ? query.get("api") : null) || window.ED_POLL_CONFIG?.apiBase || "";
const session = query.get("session");
let current = null,
  chosen = false,
  saved = null,
  busy = false,
  credential = sessionStorage.getItem("ed-presenter") || "";
function say(text, error = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", error);
}
function percent(value) {
  return value === 0
    ? "No change"
    : `${Math.abs(value)}% ${value < 0 ? "shorter" : "longer"}`;
}
async function request(
  path,
  { method = "GET", body, admin = false, raw = false } = {},
) {
  if (!apiBase) throw Error("The live poll has not been connected yet.");
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (admin) headers.Authorization = "Bearer " + credential;
  const r = await fetch(apiBase.replace(/\/$/, "") + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!r.ok) {
    let b;
    try {
      b = await r.json();
    } catch {}
    const e = Error(b?.error || "The poll could not connect. Please retry.");
    e.status = r.status;
    throw e;
  }
  return raw ? r : await r.json();
}
function drawChart(data) {
  const container = $("chart");
  if (!container) return;
  const width = Math.max(280, container.clientWidth),
    height =
      view === "display"
        ? Math.max(230, Math.min(330, window.innerHeight - 330))
        : 330,
    left = 56,
    right = 20,
    top = 54,
    bottom = 66,
    w = width - left - right,
    h = height - top - bottom;
  const bins = Array.from({ length: 23 }, (_, i) => ({
    start: -75 + i * 10,
    n: 0,
  }));
  for (const d of data.distribution ?? [])
    if (Number.isFinite(d.value) && Number.isFinite(d.n))
      bins[Math.max(0, Math.min(22, Math.floor((d.value + 75) / 10)))].n += d.n;
  const max = Math.max(1, ...bins.map((b) => b.n)),
    x = (v) => left + ((v + 75) / 225) * w,
    y = (n) => height - bottom - (n / max) * h,
    ticks = width < 500 ? [-75, 0, 150] : [-75, -50, 0, 50, 100, 150];
  const lines = `<line x1="${left}" x2="${width - right}" y1="${height - bottom}" y2="${height - bottom}" stroke="#a5a5ad"/><line x1="${left}" x2="${left}" y1="${top}" y2="${height - bottom}" stroke="#a5a5ad"/><line x1="${x(0)}" x2="${x(0)}" y1="${top}" y2="${height - bottom}" stroke="#a5a5ad" stroke-dasharray="4 4"/>`;
  const bars = bins
    .map(
      (b) =>
        `<rect x="${x(b.start) + 1}" y="${y(b.n)}" width="${Math.max(1, x(Math.min(150, b.start + 10)) - x(b.start) - 2)}" height="${height - bottom - y(b.n)}" fill="#b4b9c7"><title>${b.start}% to ${Math.min(150, b.start + 10)}%: ${b.n} responses</title></rect>`,
    )
    .join("");
  const labels =
    ticks
      .map(
        (t) =>
          `<text x="${x(t)}" y="${height - bottom + 25}" text-anchor="${t === -75 ? "start" : t === 150 ? "end" : "middle"}">${t > 0 ? "+" : ""}${t}%</text>`,
      )
      .join("") +
    `<text x="${left - 12}" y="${y(0) + 5}" text-anchor="end">0</text><text x="${left - 12}" y="${y(max) + 5}" text-anchor="end">${max}</text><text transform="translate(15 ${(top + height - bottom) / 2}) rotate(-90)" text-anchor="middle">Responses</text><text x="${(left + width - right) / 2}" y="${height - 10}" text-anchor="middle">${width < 500 ? "Change in ED LOS (%)" : "Change in ED length of stay from batching"}</text>`;
  const actual = Number.isFinite(data.estimate)
    ? `<line x1="${x(data.estimate)}" x2="${x(data.estimate)}" y1="${top - 10}" y2="${height - bottom}" stroke="#1434A4" stroke-width="3"/><text class="estimate-text" x="${width < 500 ? left + 4 : x(data.estimate)}" y="28" text-anchor="${width < 500 ? "start" : "middle"}">Paper estimate: +${data.estimate}%</text>`
    : "";
  container.innerHTML = `<svg class="histogram" viewBox="0 0 ${width} ${height}" role="img" aria-label="Distribution of ${Number(data.count)} audience predictions${actual ? ", with the paper estimate" : ""}">${lines}${bars}${labels}${actual}</svg>`;
}
function updateSlider() {
  const value = Number($("prediction").value);
  $("prediction-label").textContent = chosen
    ? percent(value)
    : "Choose a value";
  $("prediction").setAttribute("aria-valuetext", percent(value));
  $("submit").disabled = !chosen || busy;
}
async function refreshPoll() {
  try {
    const data = await request(
      "/v1/poll" + (session ? "?session=" + encodeURIComponent(session) : ""),
    );
    if (current?.id !== data.id && view === "vote") {
      const prev = localStorage.getItem("ed-vote-" + data.id);
      saved = prev === null ? null : Number(prev);
      chosen = saved !== null;
      $("prediction").value = String(saved ?? 0);
      updateSlider();
      $("saved").textContent =
        saved === null ? "" : `Recorded: ${percent(saved)}.`;
    }
    current = data;
    document.body.classList.toggle("results", data.state !== "open");
    $("session-name").textContent = data.name;
    say("");
    if (view === "vote") {
      $("vote").hidden = data.state !== "open";
      $("closed").hidden = data.state === "open";
      $("submit").textContent =
        saved === null ? "Record my prediction" : "Update my prediction";
      if (data.state !== "open") {
        $("your-prediction").textContent =
          saved === null ? "" : `Your prediction: ${percent(saved)}.`;
        drawChart(data);
      }
    } else {
      $("waiting").hidden = data.state !== "open";
      $("closed").hidden = data.state === "open";
      $("response-count").textContent = `${data.count} responses`;
      if (data.state !== "open") {
        $("count").textContent = `${data.count} audience predictions`;
        drawChart(data);
        $("estimate-note").hidden = !Number.isFinite(data.estimate);
      }
    }
  } catch (e) {
    say(e.message, true);
  }
}
async function submitVote() {
  if (!current || !chosen) return;
  busy = true;
  updateSlider();
  say("");
  try {
    let voter = localStorage.getItem("ed-voter");
    if (!voter) {
      voter = crypto.randomUUID();
      localStorage.setItem("ed-voter", voter);
    }
    const value = Number($("prediction").value);
    await request("/v1/vote", {
      method: "POST",
      body: { session: current.id, voter, value },
    });
    saved = value;
    localStorage.setItem("ed-vote-" + current.id, String(value));
    $("saved").textContent = `Recorded: ${percent(value)}.`;
    $("submit").textContent = "Update my prediction";
  } catch (e) {
    say(e.message, true);
  } finally {
    busy = false;
    updateSlider();
  }
}
function link(label, path, button = false) {
  const a = document.createElement("a");
  a.textContent = label;
  a.href = path;
  a.target = "_blank";
  a.rel = "noreferrer";
  if (button) a.className = "button";
  return a;
}
async function adminAction(action, id, name) {
  if (busy) return;
  busy = true;
  say("");
  try {
    await request("/v1/admin/action", {
      method: "POST",
      admin: true,
      body: { action, id, name },
    });
    await refreshAdmin();
  } catch (e) {
    say(e.message, true);
  } finally {
    busy = false;
  }
}
async function exportVotes(id) {
  try {
    const r = await request(
      "/v1/admin/export?session=" + encodeURIComponent(id),
      { admin: true, raw: true },
    );
    const blob = await r.blob();
    const href = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = href;
    a.download = `ed-priors-${id}.csv`;
    a.click();
    URL.revokeObjectURL(href);
  } catch (e) {
    say(e.message, true);
  }
}
async function refreshAdmin() {
  try {
    const data = await request("/v1/admin/sessions", { admin: true });
    $("login").hidden = true;
    $("controls").hidden = false;
    say("");
    const root = $("sessions");
    root.replaceChildren();
    if (!data.sessions.length) {
      const p = document.createElement("p");
      p.textContent = "No sessions yet.";
      root.append(p);
    }
    for (const s of data.sessions) {
      const section = document.createElement("section");
      section.className = "session";
      const h = document.createElement("h2");
      h.textContent = s.name;
      const status = document.createElement("p");
      status.className = "status";
      status.textContent = `${s.count} responses · ${s.state === "open" ? "Voting open" : s.state === "closed" ? "Voting closed · Estimate hidden" : "Estimate revealed"}`;
      const links = document.createElement("div");
      links.className = "session-links";
      const suffix =
        "?session=" +
        encodeURIComponent(s.id) +
        (local && query.get("api")
          ? "&api=" + encodeURIComponent(apiBase)
          : "");
      links.append(
        link("Open projected view", "display.html" + suffix, true),
        link("Audience link", "index.html" + suffix),
      );
      const csv = document.createElement("button");
      csv.textContent = "Download responses";
      csv.onclick = () => exportVotes(s.id);
      links.append(csv);
      const actions = document.createElement("div");
      actions.className = "actions";
      if (s.state === "open" || s.state === "closed") {
        const b = document.createElement("button");
        b.textContent =
          s.state === "open"
            ? "Close voting & show distribution"
            : "Reveal paper estimate";
        if (s.state === "closed") b.className = "primary";
        b.onclick = () =>
          adminAction(s.state === "open" ? "close" : "reveal", s.id);
        actions.append(b);
      }
      section.append(h, status, links, actions);
      root.append(section);
    }
  } catch (e) {
    if (e.status === 401) {
      sessionStorage.removeItem("ed-presenter");
      credential = "";
      $("login").hidden = false;
      $("controls").hidden = true;
    }
    say(e.message, true);
  }
}
if (!apiBase) {
  $("setup").hidden = false;
  $("setup").textContent =
    "The poll interface is ready; live voting will open after the response service is connected.";
  say("");
  if (view === "manage") {
    $("password").disabled = true;
    $("login-form").querySelector("button").disabled = true;
  }
} else if (view === "manage") {
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    credential = $("password").value;
    try {
      await request("/v1/admin/sessions", { admin: true });
      sessionStorage.setItem("ed-presenter", credential);
      $("password").value = "";
      await refreshAdmin();
    } catch (e) {
      credential = "";
      say(e.message, true);
    }
  });
  $("new-session").addEventListener("submit", (e) => {
    e.preventDefault();
    adminAction("create", undefined, $("name").value.trim());
  });
  $("logout").onclick = () => {
    sessionStorage.removeItem("ed-presenter");
    credential = "";
    $("controls").hidden = true;
    $("login").hidden = false;
    say("");
  };
  if (credential) refreshAdmin();
  setInterval(() => {
    if (credential && !busy) refreshAdmin();
  }, 3000);
} else {
  if (view === "vote") {
    $("prediction").addEventListener("input", () => {
      chosen = true;
      updateSlider();
    });
    $("prediction").addEventListener("pointerdown", () => {
      chosen = true;
      updateSlider();
    });
    $("submit").onclick = submitVote;
  }
  refreshPoll();
  setInterval(refreshPoll, 2000);
  const region = $("chart");
  if (region)
    new ResizeObserver(() => {
      if (current && current.state !== "open") drawChart(current);
    }).observe(region);
}
