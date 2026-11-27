<script>
  let { slim = false, children } = $props();
</script>

<div class={slim ? "row slim" : "row"}>{@render children()}</div>
