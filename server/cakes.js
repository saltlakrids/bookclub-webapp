// Kage Counter: who owes the club a cake for not having read in time.

import { HttpError } from "./books.js";

export function listCakes(db) {
  const members = db.prepare(`
    SELECT m.name,
      (SELECT COUNT(*) FROM cakes c WHERE c.member_id = m.id AND c.paid_at IS NULL) AS owes,
      (SELECT COUNT(*) FROM cakes c WHERE c.member_id = m.id AND c.paid_at IS NOT NULL) AS paid
    FROM members m WHERE m.active = 1
    ORDER BY owes DESC, m.name
  `).all();
  const history = db.prepare(`
    SELECT c.id, m.name, c.created_at, c.paid_at, u.id AS meetup_id, u.starts_at, b.title AS book_title, a.name AS created_by
    FROM cakes c
    JOIN members m ON m.id = c.member_id
    LEFT JOIN members a ON a.id = c.created_by
    LEFT JOIN meetups u ON u.id = c.meetup_id
    LEFT JOIN books b ON b.id = u.book_id
    ORDER BY c.created_at DESC, c.id DESC
  `).all().map((r) => ({
    id: r.id,
    name: r.name,
    meetup: r.meetup_id ? { id: r.meetup_id, startsAt: r.starts_at, bookTitle: r.book_title } : null,
    createdAt: r.created_at,
    createdBy: r.created_by,
    paidAt: r.paid_at,
  }));
  return { members, history };
}

function activeMember(db, name) {
  const member = typeof name === "string" ? db.prepare("SELECT id FROM members WHERE name = ? AND active = 1").get(name) : null;
  if (!member) throw new HttpError(400, "Pick a member from the list.");
  return member;
}

export function addCake(db, me, { member } = {}, now = new Date()) {
  const { id } = activeMember(db, member);
  const meetup = db.prepare("SELECT id FROM meetups WHERE kind = 'meetup' AND starts_at <= ? ORDER BY starts_at DESC, id DESC LIMIT 1")
    .get(now.toISOString());
  db.prepare("INSERT INTO cakes (member_id, meetup_id, created_by, created_at) VALUES (?, ?, ?, ?)")
    .run(id, meetup?.id ?? null, me?.id ?? null, now.toISOString());
  return listCakes(db);
}

export function payCake(db, { member } = {}, now = new Date()) {
  const { id } = activeMember(db, member);
  const open = db.prepare("SELECT id FROM cakes WHERE member_id = ? AND paid_at IS NULL ORDER BY created_at, id LIMIT 1").get(id);
  if (!open) throw new HttpError(409, `${member} doesn't owe any cake.`);
  db.prepare("UPDATE cakes SET paid_at = ? WHERE id = ?").run(now.toISOString(), open.id);
  return listCakes(db);
}

export function deleteCake(db, id) {
  const { changes } = db.prepare("DELETE FROM cakes WHERE id = ?").run(id);
  if (changes === 0) throw new HttpError(404, "Cake not found.");
  return listCakes(db);
}
