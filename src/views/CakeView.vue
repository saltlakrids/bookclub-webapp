<template>
  <div class="cake-page">
    <h2 class="heading">Kage Counter</h2>
    <p v-if="loading" class="note">Loading...</p>
    <p v-else-if="loadError" class="note error">{{ loadError }}</p>

    <template v-else>
      <p class="note">Not read in time for the meetup? Then you owe the others a cake.</p>
      <p v-if="actionError" class="note error">{{ actionError }}</p>

      <section v-for="m in data.members" :key="m.name" class="panel member" :class="{ me: m.name === me }">
        <div class="member-line">
          <span class="member-name">{{ m.name }}</span>
          <span class="count" :aria-label="`${m.owes} owed`">🍰 × {{ m.owes }}</span>
        </div>
        <div class="actions">
          <button type="button" class="action" :disabled="busy" @click="add(m)">+ Owes cake</button>
          <button v-if="m.owes > 0" type="button" class="action ghost" :disabled="busy" @click="pay(m)">Cake delivered</button>
        </div>
      </section>

      <section class="panel towers">
        <h3>Cake towers</h3>
        <div class="year-switch">
          <button type="button" class="year-btn" :disabled="yearIndex >= years.length - 1" aria-label="Earlier year" @click="yearIndex++">‹</button>
          <span class="year">{{ year }}</span>
          <button type="button" class="year-btn" :disabled="yearIndex <= 0" aria-label="Later year" @click="yearIndex--">›</button>
        </div>
        <div class="tower-row">
          <div v-for="t in towerList" :key="t.name" class="tower" :class="{ me: t.name === me }">
            <div class="marker">{{ isLowest(t) ? "🎄" : "" }}</div>
            <div class="stack">
              <div class="base"></div>
              <span
                v-for="n in total(t)"
                :key="n"
                class="block"
                :class="{ owed: n > t.delivered, top: n === total(t) }"
                :style="blockStyle(t.name, n)"
              ></span>
            </div>
            <div class="tower-name">{{ t.name }}</div>
            <div class="tower-count">{{ total(t) }}<template v-if="t.owed"> ({{ t.owed }} owed)</template></div>
          </div>
        </div>
        <p class="note small">
          Solid cakes are delivered, faded ones are still owed.
          {{ year === currentYear ? "Lowest tower on 31 Dec picks the julefrokost venue" : "Lowest tower picked the julefrokost venue" }}
        </p>
      </section>

      <details class="panel history">
        <summary>All entries ({{ data.history.length }})</summary>
        <p v-if="!data.history.length" class="note">No cakes yet.</p>
        <ul v-else>
          <li v-for="c in data.history" :key="c.id">
            <span class="entry">{{ entry(c) }}</span>
            <button type="button" class="delete" :disabled="busy" @click="remove(c)">Delete</button>
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>

<script>
import api, { session, errorMessage } from "@/api";

const TIME_ZONE = "Europe/Copenhagen";

export default {
  data() {
    return { data: { members: [], history: [], towers: { years: [], byYear: {} } }, yearIndex: 0, loading: true, loadError: "", actionError: "", busy: false };
  },
  computed: {
    me() {
      return session.member.name;
    },
    years() {
      return this.data.towers.years;
    },
    currentYear() {
      return this.years[0];
    },
    year() {
      return this.years[this.yearIndex];
    },
    towerList() {
      return this.data.towers.byYear[this.year] || [];
    },
    lowest() {
      const totals = this.towerList.map((t) => this.total(t));
      const min = Math.min(...totals);
      return min === Math.max(...totals) && min === 0 ? -1 : min;
    },
  },
  async created() {
    try {
      this.data = (await api.get("/cakes")).data;
    } catch (error) {
      this.loadError = errorMessage(error);
    } finally {
      this.loading = false;
    }
  },
  methods: {
    async send(request) {
      this.busy = true;
      this.actionError = "";
      try {
        this.data = (await request()).data;
      } catch (error) {
        this.actionError = errorMessage(error);
      } finally {
        this.busy = false;
      }
    },
    add(m) {
      return this.send(() => api.post("/cakes", { member: m.name }));
    },
    pay(m) {
      return this.send(() => api.post("/cakes/paid", { member: m.name }));
    },
    remove(c) {
      if (!confirm(`Delete this cake for ${c.name}?`)) return;
      return this.send(() => api.delete(`/cakes/${c.id}`));
    },
    total(t) {
      return t.delivered + t.owed;
    },
    isLowest(t) {
      return this.total(t) === this.lowest;
    },
    // Deterministic wobble: the same block always leans the same way, higher blocks lean more.
    blockStyle(name, n) {
      let seed = n * 7919;
      for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
      const unit = (k) => (((seed * k) % 101) / 100) * 2 - 1;
      const lean = Math.min(n, 8) / 8;
      return { transform: `translateX(${(unit(13) * (2 + 6 * lean)).toFixed(1)}px) rotate(${(unit(29) * (3 + 9 * lean)).toFixed(1)}deg)` };
    },
    day(iso) {
      return new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, day: "numeric", month: "short" }).format(new Date(iso));
    },
    entry(c) {
      const meetup = c.meetup
        ? `meetup ${this.day(c.meetup.startsAt)}${c.meetup.bookTitle ? ` (${c.meetup.bookTitle})` : ""}`
        : `added ${this.day(c.createdAt)}`;
      return `${c.name} · ${meetup} · ${c.paidAt ? `delivered ${this.day(c.paidAt)}` : "still owed"}`;
    },
  },
};
</script>

<style scoped>
.cake-page {
  position: relative;
  z-index: 99;
  max-width: 640px;
  margin: 0 auto;
  padding: 0 16px 48px;
}

.note {
  opacity: 0.85;
}

.error {
  color: #ff7b7b;
}

.panel {
  margin-bottom: 12px;
  padding: 16px;
  border-radius: 14px;
  background: rgba(20, 16, 30, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.08);
  text-align: left;
}

.panel.me {
  border-color: #ffc90e;
  background: rgba(255, 201, 14, 0.1);
}

.member-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.member-name {
  font-size: 18px;
  font-weight: bold;
}

.count {
  font-size: 28px;
  font-weight: bold;
  color: #ffc90e;
}

.actions {
  display: flex;
  gap: 8px;
}

button.action {
  flex: 1;
  width: auto;
  height: 44px;
  margin: 0;
  font-family: "Quicksand", sans-serif;
  font-size: 15px;
  font-weight: bold;
  border-radius: 10px;
  cursor: pointer;
  color: #1d1729;
  background: #ffc90e;
  border: none;
}

button.action.ghost {
  color: #fff;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.35);
}

button:disabled {
  opacity: 0.6;
}

.towers h3 {
  margin: 0 0 8px;
  color: #ffc90e;
}

.year-switch {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin-bottom: 8px;
}

.year {
  min-width: 60px;
  font-size: 20px;
  font-weight: bold;
  text-align: center;
}

button.year-btn {
  width: 40px;
  height: 40px;
  margin: 0;
  padding: 0;
  font-size: 24px;
  color: #fff;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 10px;
  cursor: pointer;
}

.tower-row {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 8px 0;
  overflow-x: auto;
}

.tower {
  flex: 1 0 64px;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 4px 2px;
  border-radius: 10px;
  text-align: center;
}

.tower.me {
  background: rgba(255, 201, 14, 0.12);
  outline: 1px solid #ffc90e;
}

.marker {
  height: 24px;
  font-size: 18px;
}

.stack {
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
  width: 100%;
}

/* One cake layer: sponge with a jam line and cream on top, so a tower reads as a layer cake. */
.block {
  position: relative;
  display: block;
  width: 56px;
  height: 22px;
  margin-top: -2px;
  border-radius: 6px;
  background:
    linear-gradient(#fff6e6 0 5px, transparent 5px),
    linear-gradient(transparent 12px, #d6334a 12px 15px, transparent 15px),
    linear-gradient(#f3c969, #e5ab3f);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
  transition: transform 0.2s;
}

.block.top::after {
  content: "";
  position: absolute;
  left: 22px;
  top: -9px;
  width: 11px;
  height: 11px;
  border-radius: 50% 50% 55% 55%;
  background: #e0243f;
}

.block.owed {
  opacity: 0.4;
  outline: 1px dashed rgba(255, 255, 255, 0.8);
}

.tower:hover .block {
  animation: wobble 0.6s ease-in-out;
}

@keyframes wobble {
  50% { margin-left: 3px; }
}

.base {
  width: 100%;
  height: 4px;
  margin-bottom: 2px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.35);
}

.tower-name {
  margin-top: 4px;
  font-size: 13px;
  font-weight: bold;
  overflow-wrap: anywhere;
}

.tower-count {
  font-size: 12px;
  opacity: 0.85;
}

.note.small {
  margin: 8px 0 0;
  font-size: 13px;
}

.history summary {
  cursor: pointer;
  font-weight: bold;
  color: #ffc90e;
}

.history ul {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.history li {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

button.delete {
  flex: 0 0 auto;
  width: auto;
  margin: 0;
  padding: 6px 10px;
  font-family: "Quicksand", sans-serif;
  color: #ff7b7b;
  background: transparent;
  border: 1px solid rgba(255, 123, 123, 0.5);
  border-radius: 8px;
  cursor: pointer;
}
</style>
