<script setup>
defineProps({ pressed: { type: Boolean, default: false } });
</script>

<template>
  <button type="button" class="pill" :aria-pressed="String(pressed)"><slot /></button>
</template>
