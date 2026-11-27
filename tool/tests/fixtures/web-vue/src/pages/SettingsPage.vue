<script setup>
import { useRouter } from "vue-router";

import AppButton from "../components/AppButton.vue";
import AppRow from "../components/AppRow.vue";
import { loadState } from "../store.js";

const router = useRouter();

function exportCsv() {
  const lines = loadState().expenses.map((one) => `${one.what},${one.amount.toFixed(2)}`);
  const link = document.createElement("a");
  link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(`What,Amount\n${lines.join("\n")}`)}`;
  link.download = "pocket.csv";
  link.click();
}
</script>

<template>
  <section>
    <p class="section">Settings</p>
    <div class="list">
      <AppRow><span>Currency</span><span class="note">US dollar</span></AppRow>
      <AppRow><span>Week starts on</span><span class="note">Monday</span></AppRow>
    </div>
    <div class="actions">
      <AppButton @click="router.push('/')">Done</AppButton>
      <AppButton disabled>Sync with bank</AppButton>
    </div>
    <div class="actions">
      <button
        type="button"
        style="background: none; border: 0; padding: 0; color: #2f6f5e; font: inherit; text-decoration: underline; cursor: pointer"
        @click="exportCsv"
      >
        Export as CSV
      </button>
    </div>
  </section>
</template>
