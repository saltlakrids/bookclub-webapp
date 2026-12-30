// node --test server/cakes.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db.js";
import { addMeetup } from "./meetups.js";
import { addCake, deleteCake, listCakes, payCake } from "./cakes.js";

function club() {
  const db = openDb(":memory:");
  const member = (name) => db.prepare("SELECT id, name FROM members WHERE name = ?").get(name);
  return { db, frederik: member("Frederik"), oscar: member("Oscar") };
}

const owes = (list, name) => list.members.find((m) => m.name === name).owes;

test("a new debt is linked to the last meetup that has started", () => {
  const { db, frederik } = club();
  const past = addMeetup(db, frederik, { startsAt: "2026-11-01T18:00:00.000Z", bookId: null });
  addMeetup(db, frederik, { startsAt: "2026-12-01T18:00:00.000Z", bookId: null });
  const list = addCake(db, frederik, { member: "Oscar" }, new Date("2026-11-10T12:00:00Z"));
  assert.equal(list.history.length, 1);
  assert.equal(list.history[0].meetup.id, past.id);
  assert.equal(list.history[0].createdBy, "Frederik");
  assert.equal(list.history[0].paidAt, null);
});

test("without a started meetup the debt has no meetup", () => {
  const { db, frederik } = club();
  const list = addCake(db, frederik, { member: "Oscar" });
  assert.equal(list.history[0].meetup, null);
});

test("counts add up per member, most owed first", () => {
  const { db, frederik } = club();
  addCake(db, frederik, { member: "Oscar" });
  addCake(db, frederik, { member: "Oscar" });
  const list = addCake(db, frederik, { member: "Frederik" });
  assert.equal(owes(list, "Oscar"), 2);
  assert.equal(owes(list, "Frederik"), 1);
  assert.deepEqual(list.members.slice(0, 2).map((m) => m.name), ["Oscar", "Frederik"]);
  assert.equal(list.history.length, 3);
});

test("paying settles the oldest debt first", () => {
  const { db, frederik } = club();
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-11-01T10:00:00Z"));
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-12-01T10:00:00Z"));
  const list = payCake(db, { member: "Oscar" }, new Date("2026-12-04T10:00:00Z"));
  assert.equal(owes(list, "Oscar"), 1);
  assert.equal(list.members.find((m) => m.name === "Oscar").paid, 1);
  const open = list.history.find((c) => !c.paidAt);
  assert.equal(open.createdAt, "2026-12-01T10:00:00.000Z");
});

test("paying with no debt fails", () => {
  const { db } = club();
  assert.throws(() => payCake(db, { member: "Oscar" }), { status: 409 });
});

test("unknown or former members are refused", () => {
  const { db, frederik } = club();
  assert.throws(() => addCake(db, frederik, { member: "Nobody" }), { status: 400 });
  assert.throws(() => addCake(db, frederik, {}), { status: 400 });
  db.prepare("UPDATE members SET active = 0 WHERE name = 'Oscar'").run();
  assert.throws(() => addCake(db, frederik, { member: "Oscar" }), { status: 400 });
  assert.throws(() => payCake(db, { member: "Oscar" }), { status: 400 });
});

test("a debt can be deleted, an unknown one gives 404", () => {
  const { db, frederik } = club();
  const { history } = addCake(db, frederik, { member: "Oscar" });
  const list = deleteCake(db, history[0].id);
  assert.equal(list.history.length, 0);
  assert.equal(owes(list, "Oscar"), 0);
  assert.throws(() => deleteCake(db, 999), { status: 404 });
});

test("deleting a meetup keeps the debt", () => {
  const { db, frederik } = club();
  const m = addMeetup(db, frederik, { startsAt: "2026-11-01T18:00:00.000Z", bookId: null });
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-11-10T12:00:00Z"));
  db.prepare("DELETE FROM meetups WHERE id = ?").run(m.id);
  assert.equal(listCakes(db).history[0].meetup, null);
});

test("an existing database opens without errors and keeps its cakes", () => {
  const path = join(mkdtempSync(join(tmpdir(), "cakes-")), "club.db");
  const first = openDb(path);
  const me = first.prepare("SELECT id, name FROM members WHERE name = 'Frederik'").get();
  addCake(first, me, { member: "Oscar" });
  first.close();
  const second = openDb(path);
  assert.equal(owes(listCakes(second), "Oscar"), 1);
  second.close();
});

const tower = (list, year, name) => list.towers.byYear[year].find((t) => t.name === name);

test("towers split delivered and owed cakes per member and year", () => {
  const { db, frederik } = club();
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-03-01T10:00:00Z"));
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-04-01T10:00:00Z"));
  addCake(db, frederik, { member: "Oscar" }, new Date("2025-06-01T10:00:00Z"));
  const list = payCake(db, { member: "Oscar" }, new Date("2026-05-01T10:00:00Z"));
  // pays the oldest open cake (the 2025 one), which still belongs to 2025
  assert.deepEqual(list.towers.years, [2026, 2025]);
  assert.deepEqual(tower(list, 2026, "Oscar"), { name: "Oscar", delivered: 0, owed: 2 });
  assert.deepEqual(tower(list, 2025, "Oscar"), { name: "Oscar", delivered: 1, owed: 0 });
});

test("towers include members without cakes", () => {
  const { db, frederik } = club();
  const list = addCake(db, frederik, { member: "Oscar" }, new Date("2026-03-01T10:00:00Z"));
  const active = db.prepare("SELECT COUNT(*) AS n FROM members WHERE active = 1").get().n;
  assert.equal(list.towers.byYear[2026].length, active);
  assert.deepEqual(tower(list, 2026, "Frederik"), { name: "Frederik", delivered: 0, owed: 0 });
});

test("towers leave out inactive members", () => {
  const { db, frederik } = club();
  addCake(db, frederik, { member: "Oscar" }, new Date("2026-03-01T10:00:00Z"));
  db.prepare("UPDATE members SET active = 0 WHERE name = 'Oscar'").run();
  const list = listCakes(db, new Date("2026-03-02T10:00:00Z"));
  assert.equal(list.towers.byYear[2026].some((t) => t.name === "Oscar"), false);
});

test("towers count years in Copenhagen time", () => {
  const { db, frederik } = club();
  const list = addCake(db, frederik, { member: "Oscar" }, new Date("2026-12-31T23:30:00Z"));
  assert.equal(tower(list, 2027, "Oscar").owed, 1);
  assert.equal(list.towers.byYear[2026], undefined);
});

test("towers always have the current year", () => {
  const { db } = club();
  const list = listCakes(db, new Date("2026-06-01T10:00:00Z"));
  assert.deepEqual(list.towers.years, [2026]);
  assert.equal(tower(list, 2026, "Oscar").owed, 0);
});
