<script setup>
import { MONTHS } from "./store.js";

const month = MONTHS[new Date().getMonth()];
</script>

<template>
  <div class="app">
    <header class="top">
      <div>
        <h1>{{ month }}</h1>
        <p class="sub">Pocket</p>
      </div>
      <RouterLink to="/settings">Settings</RouterLink>
    </header>
    <RouterView />
  </div>
</template>
