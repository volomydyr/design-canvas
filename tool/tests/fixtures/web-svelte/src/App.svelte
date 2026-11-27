<script>
  import Button from "./components/Button.svelte";
  import Chip from "./components/Chip.svelte";
  import Pill from "./components/Pill.svelte";
  import Row from "./components/Row.svelte";
  import Sheet from "./components/Sheet.svelte";
  import { loadState, money, MONTHS, saveState } from "./store.js";

  const TABS = [
    ["spending", "Spending"],
    ["bills", "Bills"],
    ["savings", "Savings"],
  ];
  const FILTERS = [
    ["all", "All"],
    ["food", "Food"],
    ["travel", "Travel"],
  ];
  const month = MONTHS[new Date().getMonth()];

  let state = $state(loadState());
  let tab = $state("spending");
  let filter = $state("all");
  let adding = $state(false);
  let what = $state("");
  let amount = $state("");
  let error = $state(false);
  /* The app has no router: the settings page is its own address after the hash, as a link can name it. */
  let page = $state(location.hash);
  let total = $derived(state.expenses.reduce((sum, one) => sum + one.amount, 0));
  let shown = $derived(state.expenses.filter((one) => filter === "all" || one.kind === filter));

  function open() {
    what = "";
    amount = "";
    error = false;
    adding = true;
  }
  function save() {
    const value = parseFloat(amount);
    if (!(value > 0)) {
      error = true;
      return;
    }
    state.expenses.push({ what: what || "Other", kind: "other", amount: value });
    saveState($state.snapshot(state));
    adding = false;
  }
  function exportCsv() {
    const lines = state.expenses.map((one) => `${one.what},${one.amount.toFixed(2)}`);
    const link = document.createElement("a");
    link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(`What,Amount\n${lines.join("\n")}`)}`;
    link.download = "pocket.csv";
    link.click();
  }
</script>

<svelte:window onhashchange={() => (page = location.hash)} />

<div class="app">
  <header class="top">
    <div>
      <h1>{month}</h1>
      <p class="sub">Pocket</p>
    </div>
    <a href="#/settings">Settings</a>
  </header>

  {#if page === "#/settings"}
    <section>
      <p class="section">Settings</p>
      <div class="list">
        <Row><span>Currency</span><span class="note">US dollar</span></Row>
        <Row><span>Week starts on</span><span class="note">Monday</span></Row>
      </div>
      <div class="actions">
        <Button onclick={() => (location.hash = "#/")}>Done</Button>
        <Button disabled>Sync with bank</Button>
      </div>
      <div class="actions">
        <button
          type="button"
          style="background: none; border: 0; padding: 0; color: #2f6f5e; font: inherit; text-decoration: underline; cursor: pointer"
          onclick={exportCsv}>Export as CSV</button
        >
      </div>
    </section>
  {:else}
    <section>
      <p class="section">{money(total)} spent so far</p>
      <nav class="tabs" aria-label="Sections">
        {#each TABS as [id, label] (id)}
          <Chip pressed={tab === id} onclick={() => (tab = id)}>{label}</Chip>
        {/each}
      </nav>

      {#if tab === "spending"}
        <div>
          <div class="filters">
            {#each FILTERS as [id, label] (id)}
              <Pill pressed={filter === id} onclick={() => (filter = id)}>{label}</Pill>
            {/each}
          </div>
          <p class="section">This month</p>
          <div class="list">
            {#each shown as one, at (at)}
              <Row><span>{one.what}</span><span class="amount">{money(one.amount)}</span></Row>
            {/each}
          </div>
          <div class="actions">
            <Button variant="primary" onclick={open}>Add expense</Button>
          </div>
        </div>
      {:else if tab === "bills"}
        <div>
          <p class="section">Due this month</p>
          <div class="list">
            <Row slim><span>Rent</span><span class="note">Due on the 1st</span><span class="amount">$780.00</span></Row>
            <Row slim><span>Phone</span><span class="note">Due on the 12th</span><span class="amount">$30.00</span></Row>
            <Row slim><span>Internet</span><span class="note">Due on the 20th</span><span class="amount">$35.00</span></Row>
          </div>
        </div>
      {:else}
        <div>
          <p class="section">Goals</p>
          <div class="list">
            <Row><span>Emergency fund</span><span class="note">$1,240 of $3,000</span></Row>
            <Row><span>Summer trip</span><span class="note">$310 of $1,000</span></Row>
          </div>
        </div>
      {/if}
    </section>
  {/if}
</div>

{#if adding}
  <Sheet title="New expense" onclose={() => (adding = false)}>
    <label class="label" for="what">What for</label>
    <input id="what" class="field" placeholder="Groceries" bind:value={what} />
    <label class="label" for="amount">Amount</label>
    <input id="amount" class="field" inputmode="decimal" placeholder="0.00" bind:value={amount} />
    {#if error}<p class="error">Enter an amount</p>{/if}
    <div class="actions">
      <Button onclick={() => (adding = false)}>Cancel</Button>
      <Button variant="primary" onclick={save}>Save</Button>
    </div>
  </Sheet>
{/if}
