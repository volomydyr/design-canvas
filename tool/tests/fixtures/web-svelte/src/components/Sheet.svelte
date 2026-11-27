<script>
  let { title, onclose, children } = $props();
</script>

<div>
  <div class="scrim" role="presentation" onclick={onclose}></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <h2 id="sheet-title">{title}</h2>
    {@render children()}
  </div>
</div>
