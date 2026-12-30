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

      <details class="panel history">
        <summary>History ({{ data.history.length }})</summary>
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
    return { data: { members: [], history: [] }, loading: true, loadError: "", actionError: "", busy: false };
  },
  computed: {
    me() {
      return session.member.name;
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
