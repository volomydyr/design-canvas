<script>
  let { pressed = false, onclick, children } = $props();
</script>

<button type="button" class="chip" aria-pressed={String(pressed)} {onclick}>{@render children()}</button>
