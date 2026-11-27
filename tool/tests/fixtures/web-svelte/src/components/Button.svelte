<script>
  let { variant = "default", disabled = false, onclick, children } = $props();
</script>

<button type="button" class={variant === "primary" ? "btn primary" : "btn"} {disabled} {onclick}>{@render children()}</button>
