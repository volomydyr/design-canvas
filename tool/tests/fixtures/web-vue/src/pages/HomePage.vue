<script setup>
import { computed, ref } from "vue";

import AppButton from "../components/AppButton.vue";
import AppChip from "../components/AppChip.vue";
import AppPill from "../components/AppPill.vue";
import AppRow from "../components/AppRow.vue";
import AppSheet from "../components/AppSheet.vue";
import { loadState, money, saveState } from "../store.js";

const TABS = [
  ["spending", "Spending"],
  ["bills", "Bills"],
  ["savings", "Savings"],
];
const FILTERS = [
  ["all", "All"],
  ["food", "Food"],
  ["travel", "Travel"],
];

const state = ref(loadState());
const tab = ref("spending");
const filter = ref("all");
const adding = ref(false);
const what = ref("");
const amount = ref("");
const error = ref(false);
const total = computed(() => state.value.expenses.reduce((sum, one) => sum + one.amount, 0));
const shown = computed(() => state.value.expenses.filter((one) => filter.value === "all" || one.kind === filter.value));

function open() {
  what.value = "";
  amount.value = "";
  error.value = false;
  adding.value = true;
}
function save() {
  const value = parseFloat(amount.value);
  if (!(value > 0)) {
    error.value = true;
    return;
  }
  state.value = { ...state.value, expenses: [...state.value.expenses, { what: what.value || "Other", kind: "other", amount: value }] };
  saveState(state.value);
  adding.value = false;
}
</script>

<template>
  <section>
    <p class="section">{{ money(total) }} spent so far</p>
    <nav class="tabs" aria-label="Sections">
      <AppChip v-for="[id, label] in TABS" :key="id" :pressed="tab === id" @click="tab = id">{{ label }}</AppChip>
    </nav>

    <div v-if="tab === 'spending'">
      <div class="filters">
        <AppPill v-for="[id, label] in FILTERS" :key="id" :pressed="filter === id" @click="filter = id">{{ label }}</AppPill>
      </div>
      <p class="section">This month</p>
      <div class="list">
        <AppRow v-for="(one, at) in shown" :key="at">
          <span>{{ one.what }}</span>
          <span class="amount">{{ money(one.amount) }}</span>
        </AppRow>
      </div>
      <div class="actions">
        <AppButton variant="primary" @click="open">Add expense</AppButton>
      </div>
    </div>

    <div v-else-if="tab === 'bills'">
      <p class="section">Due this month</p>
      <div class="list">
        <AppRow slim><span>Rent</span><span class="note">Due on the 1st</span><span class="amount">$780.00</span></AppRow>
        <AppRow slim><span>Phone</span><span class="note">Due on the 12th</span><span class="amount">$30.00</span></AppRow>
        <AppRow slim><span>Internet</span><span class="note">Due on the 20th</span><span class="amount">$35.00</span></AppRow>
      </div>
    </div>

    <div v-else>
      <p class="section">Goals</p>
      <div class="list">
        <AppRow><span>Emergency fund</span><span class="note">$1,240 of $3,000</span></AppRow>
        <AppRow><span>Summer trip</span><span class="note">$310 of $1,000</span></AppRow>
      </div>
    </div>

    <AppSheet v-if="adding" title="New expense" @close="adding = false">
      <label class="label" for="what">What for</label>
      <input id="what" v-model="what" class="field" placeholder="Groceries" />
      <label class="label" for="amount">Amount</label>
      <input id="amount" v-model="amount" class="field" inputmode="decimal" placeholder="0.00" />
      <p v-if="error" class="error">Enter an amount</p>
      <div class="actions">
        <AppButton @click="adding = false">Cancel</AppButton>
        <AppButton variant="primary" @click="save">Save</AppButton>
      </div>
    </AppSheet>
  </section>
</template>
