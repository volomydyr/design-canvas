<script>
  let { pressed = false, onclick, children } = $props();
</script>

<button type="button" class="pill" aria-pressed={String(pressed)} {onclick}>{@render children()}</button>
