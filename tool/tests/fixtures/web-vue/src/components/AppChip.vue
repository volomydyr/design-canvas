<script setup>
defineProps({ pressed: { type: Boolean, default: false } });
</script>

<template>
  <button type="button" class="chip" :aria-pressed="String(pressed)"><slot /></button>
</template>
