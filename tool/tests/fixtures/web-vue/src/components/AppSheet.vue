<script setup>
defineProps({ title: { type: String, required: true } });
defineEmits(["close"]);
</script>

<template>
  <div>
    <div class="scrim" @click="$emit('close')"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <h2 id="sheet-title">{{ title }}</h2>
      <slot />
    </div>
  </div>
</template>
