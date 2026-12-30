// Slow Guys Book Club server: JSON API + the built Vue app, backed by SQLite.
//
// The server only listens on localhost; a proxy in front of it says who is
// asking, and each login claims one member once:
// - Cloudflare Access (ACCESS_TEAM and ACCESS_AUD set): cloudflared proxies to
//   the server and Cloudflare adds a signed JWT with the email people logged in
//   with. Only that verified email counts. Tailscale's header is then ignored,
//   because Cloudflare passes visitors' own headers through.
// - Otherwise `tailscale serve` proxies and adds Tailscale-User-Login.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESS_JWT_HEADER, createAccessVerifier } from "./access.js";
import { openDb } from "./db.js";
import { HttpError, addBook, deleteBook, listBooks, pickBook, rateBook, setBookImage, updateBook } from "./books.js";
import { searchBooks } from "./search.js";
import {
  getSettings, listProgress, markWeeklySent, progressListeners, progressMessage, updateProgress, updateSettings,
  weeklyDue, weeklyMessage,
} from "./progress.js";
import {
  addMeetup, deleteMeetup, getMeetup, listMeetups, markReminderSent, meetupIcs, meetupReminder, meetupRemindersDue, updateMeetup,
} from "./meetups.js";
import { addCake, deleteCake, listCakes, payCake } from "./cakes.js";
import { createPush, deleteSubscription, notifyMember, saveSubscription } from "./push.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT || 8100);
const HOST = process.env.HOST || "127.0.0.1";
const DB_PATH = process.env.DB_PATH || join(here, "..", "data", "bookclub.db");
const STATIC_DIR = resolve(process.env.STATIC_DIR || join(here, "..", "dist"));
const GOOGLE_BOOKS_API_KEY = process.env.GOOGLE_BOOKS_API_KEY || "";
const DEV_LOGIN = process.env.NODE_ENV === "production" ? "" : process.env.DEV_LOGIN || "";
const verifyAccess =
  process.env.ACCESS_TEAM && process.env.ACCESS_AUD
    ? createAccessVerifier({ team: process.env.ACCESS_TEAM, aud: process.env.ACCESS_AUD })
    : null;

const db = openDb(DB_PATH);
// Who the push services can contact about our messages: an https URL or a mailto: address
const push = createPush(db, process.env.PUSH_SUBJECT || "https://bookclub.karensmindevej.app");

// Notifications never hold up or break the request that caused them
function notifyLater(memberIds, message) {
  for (const id of memberIds) {
    notifyMember(db, push.send, id, message).catch((error) => console.error(`Notify failed: ${error.message}`));
  }
}

async function sendWeeklyStatus() {
  const due = weeklyDue(db);
  if (due.length === 0) return;
  const message = weeklyMessage(db);
  for (const id of due) {
    // Marked even when nothing is being read, so it's checked again next week, not every few minutes
    markWeeklySent(db, id);
    if (message) await notifyMember(db, push.send, id, message);
  }
}

// A week before a meetup with a page target, tell the members who are behind (once per meetup)
async function sendMeetupReminders() {
  for (const meetup of meetupRemindersDue(db)) {
    markReminderSent(db, meetup.id);
    for (const member of db.prepare("SELECT id, name FROM members WHERE active = 1").all()) {
      const message = meetupReminder(db, meetup, member);
      if (message) await notifyMember(db, push.send, member.id, message);
    }
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    ...headers,
  });
  res.end(body);
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
}

// Every write must be JSON, so a plain HTML form on another site cannot post here
function requireJson(req) {
  if (req.method !== "GET" && !(req.headers["content-type"] || "").startsWith("application/json")) {
    throw new HttpError(415, "Expected JSON.");
  }
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new HttpError(413, "Request too large.");
  }
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}

async function currentLogin(req) {
  if (verifyAccess) {
    const token = req.headers[ACCESS_JWT_HEADER];
    const email = typeof token === "string" ? await verifyAccess(token) : null;
    return email || DEV_LOGIN || null;
  }
  const login = req.headers["tailscale-user-login"];
  return (typeof login === "string" && login) || DEV_LOGIN || null;
}

function memberFor(login) {
  return db.prepare("SELECT id, name FROM members WHERE login = ? AND active = 1").get(login) || null;
}

async function requireMember(req) {
  const login = await currentLogin(req);
  if (!login) throw new HttpError(401, "Sign in to open the book club.");
  const member = memberFor(login);
  if (!member) throw new HttpError(403, "Choose who you are first.");
  return member;
}

async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  requireJson(req);

  if (route === "GET /api/me") {
    const login = await currentLogin(req);
    const members = db.prepare("SELECT name, login IS NULL AS free FROM members WHERE active = 1 ORDER BY name").all();
    return sendJson(res, 200, {
      login,
      member: login ? memberFor(login) : null,
      members: members.map((m) => m.name),
      unclaimed: members.filter((m) => m.free).map((m) => m.name),
    });
  }

  if (route === "POST /api/me/claim") {
    const login = await currentLogin(req);
    if (!login) throw new HttpError(401, "Sign in to open the book club.");
    if (memberFor(login)) throw new HttpError(409, "You have already chosen who you are.");
    const { member } = await readJson(req);
    const { changes } = db
      .prepare("UPDATE members SET login = ? WHERE name = ? AND active = 1 AND login IS NULL")
      .run(login, String(member || ""));
    if (changes === 0) throw new HttpError(409, "That member is already taken.");
    return sendJson(res, 200, { member: memberFor(login) });
  }

  const me = await requireMember(req);

  if (route === "GET /api/books") {
    return sendJson(res, 200, listBooks(db, me));
  }

  if (route === "POST /api/books") {
    const body = await readJson(req);
    return sendJson(res, 201, addBook(db, body));
  }

  if (route === "POST /api/pick") {
    return sendJson(res, 200, pickBook(db));
  }

  const ratingMatch = url.pathname.match(/^\/api\/books\/(\d+)\/rating$/);
  if (ratingMatch && req.method === "PUT") {
    const { score = null } = await readJson(req);
    return sendJson(res, 200, rateBook(db, Number(ratingMatch[1]), me, score));
  }

  const bookMatch = url.pathname.match(/^\/api\/books\/(\d+)$/);
  if (bookMatch && req.method === "PUT") {
    return sendJson(res, 200, updateBook(db, Number(bookMatch[1]), await readJson(req)));
  }
  if (bookMatch && req.method === "DELETE") {
    const book = Number(bookMatch[1]);
    console.log(`${me.name} deleted book ${book}`);
    return sendJson(res, 200, deleteBook(db, book));
  }

  const imageMatch = url.pathname.match(/^\/api\/books\/(\d+)\/image$/);
  if (imageMatch && req.method === "PUT") {
    const { image } = await readJson(req);
    return sendJson(res, 200, setBookImage(db, Number(imageMatch[1]), image));
  }

  if (route === "GET /api/progress") {
    return sendJson(res, 200, listProgress(db));
  }

  const progressMatch = url.pathname.match(/^\/api\/books\/(\d+)\/progress$/);
  if (progressMatch && req.method === "PUT") {
    const { progress, read } = updateProgress(db, Number(progressMatch[1]), me, await readJson(req));
    if (read) notifyLater(progressListeners(db, me.id), progressMessage(read));
    return sendJson(res, 200, progress);
  }

  if (route === "GET /api/meetups") {
    return sendJson(res, 200, listMeetups(db, me));
  }

  if (route === "POST /api/meetups") {
    return sendJson(res, 201, addMeetup(db, me, await readJson(req)));
  }

  const icsMatch = url.pathname.match(/^\/api\/meetups\/(\d+)\.ics$/);
  if (icsMatch && req.method === "GET") {
    const meetup = getMeetup(db, Number(icsMatch[1]));
    return send(res, 200, meetupIcs(meetup), {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="bookclub-meetup-${meetup.id}.ics"`,
      "Cache-Control": "no-store",
    });
  }

  const meetupMatch = url.pathname.match(/^\/api\/meetups\/(\d+)$/);
  if (meetupMatch && req.method === "PUT") {
    return sendJson(res, 200, updateMeetup(db, Number(meetupMatch[1]), await readJson(req)));
  }
  if (meetupMatch && req.method === "DELETE") {
    return sendJson(res, 200, deleteMeetup(db, Number(meetupMatch[1])));
  }

  if (route === "GET /api/cakes") {
    return sendJson(res, 200, listCakes(db));
  }
  if (route === "POST /api/cakes") {
    return sendJson(res, 201, addCake(db, me, await readJson(req)));
  }
  if (route === "POST /api/cakes/paid") {
    return sendJson(res, 200, payCake(db, await readJson(req)));
  }
  const cakeMatch = url.pathname.match(/^\/api\/cakes\/(\d+)$/);
  if (cakeMatch && req.method === "DELETE") {
    const cake = Number(cakeMatch[1]);
    console.log(`${me.name} deleted cake ${cake}`);
    return sendJson(res, 200, deleteCake(db, cake));
  }

  if (route === "GET /api/settings") {
    return sendJson(res, 200, getSettings(db, me.id));
  }

  if (route === "PUT /api/settings") {
    return sendJson(res, 200, updateSettings(db, me.id, await readJson(req)));
  }

  if (route === "GET /api/push/key") {
    return sendJson(res, 200, { publicKey: push.publicKey });
  }

  if (route === "POST /api/push/subscription") {
    saveSubscription(db, me.id, await readJson(req), req.headers["user-agent"]);
    return sendJson(res, 200, { ok: true });
  }

  if (route === "DELETE /api/push/subscription") {
    const { endpoint } = await readJson(req);
    if (typeof endpoint === "string") deleteSubscription(db, endpoint, me.id);
    return sendJson(res, 200, { ok: true });
  }

  if (route === "POST /api/push/test") {
    const message = { title: "Book club", body: "Notifications work on this device.", url: "/#/progress", tag: "test" };
    return sendJson(res, 200, await notifyMember(db, push.send, me.id, message));
  }

  if (route === "GET /api/search") {
    const query = (url.searchParams.get("q") || "").trim();
    if (query.length < 3) return sendJson(res, 200, []);
    try {
      return sendJson(res, 200, await searchBooks(query.slice(0, 200), GOOGLE_BOOKS_API_KEY));
    } catch (error) {
      console.error(`Search for "${query}" failed: ${error.message}`);
      throw new HttpError(502, "Search is not working right now, try again later.");
    }
  }

  throw new HttpError(404, "Not found.");
}

async function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, "Method not allowed");
  }
  let path = normalize(join(STATIC_DIR, decodeURIComponent(url.pathname)));
  if (path !== STATIC_DIR && !path.startsWith(STATIC_DIR + sep)) {
    return send(res, 404, "Not found");
  }
  try {
    if ((await stat(path)).isDirectory()) path = join(path, "index.html");
  } catch {
    // Unknown paths get the app, the router lives after the #
    path = join(STATIC_DIR, "index.html");
  }
  try {
    const body = await readFile(path);
    const hashed = /[.-][0-9a-f]{8}\.(js|css|png|jpe?g|gif|svg|woff2?)$/.test(path);
    send(res, 200, req.method === "HEAD" ? undefined : body, {
      "Content-Type": MIME[extname(path).toLowerCase()] || "application/octet-stream",
      "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    });
  } catch {
    send(res, 404, "Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message });
    } else {
      console.error(error);
      sendJson(res, 500, { error: "Something went wrong." });
    }
  }
});

// Weekly status and meetup reminders: each member picks their own day and hour, checked every few minutes
const weeklyTimer = setInterval(() => {
  sendWeeklyStatus().catch((error) => console.error(`Weekly status failed: ${error.message}`));
  sendMeetupReminders().catch((error) => console.error(`Meetup reminders failed: ${error.message}`));
}, 5 * 60 * 1000);

server.listen(PORT, HOST, () => {
  console.log(`Book club listening on http://${HOST}:${PORT} (db: ${DB_PATH})`);
  console.log(verifyAccess ? `Sign in: Cloudflare Access (team ${process.env.ACCESS_TEAM})` : "Sign in: Tailscale");
  if (DEV_LOGIN) console.log(`Dev login: ${DEV_LOGIN}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    clearInterval(weeklyTimer);
    server.close();
    db.close();
    process.exit(0);
  });
}
