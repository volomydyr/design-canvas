<script setup>
defineProps({ slim: { type: Boolean, default: false } });
</script>

<template>
  <div :class="slim ? 'row slim' : 'row'"><slot /></div>
</template>
