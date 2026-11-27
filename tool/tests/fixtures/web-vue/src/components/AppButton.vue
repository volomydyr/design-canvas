<script setup>
defineProps({ variant: { type: String, default: "default" }, disabled: { type: Boolean, default: false } });
</script>

<template>
  <button type="button" :class="variant === 'primary' ? 'btn primary' : 'btn'" :disabled="disabled"><slot /></button>
</template>
