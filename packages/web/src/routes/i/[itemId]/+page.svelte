<script lang="ts">
  import ItemRow from '#lib/ItemRow.svelte';
  import LoadingStatus from '#lib/LoadingStatus.svelte';
  import type { PageData } from './$types';
  import type { Item, ItemType, Label } from '#lib/types.js';

  let { data }: { data: PageData } = $props();

  let item = $state<Item | null>(null);
  let types = $state<ItemType[]>([]);
  let labels = $state<Label[]>([]);
  let error = $state('');
  let itemLoading = $state(true);
  let metadataLoading = $state(true);
  let loading = $derived(itemLoading || metadataLoading);

  $effect(() => {
    const current = data;
    // The data arrives in the background. Ignore any that arrives after
    // newer data (e.g. after navigating) has replaced it.
    itemLoading = true;
    metadataLoading = true;
    void current.item.then(result => {
      if (data !== current) return;
      item = result.value;
      error = result.error;
      itemLoading = false;
    });
    void current.metadata.then(result => {
      if (data !== current) return;
      types = result.types;
      labels = result.labels;
      metadataLoading = false;
    });
  });

  function updateItem(updated: Item) {
    item = updated;
  }
</script>

<h1>Items</h1>

{#if loading}
  <LoadingStatus text="Loading item…" />
{:else if error}
  <p class="error">{error}</p>
{:else if item === null}
  <p class="status">Item not found.</p>
{:else}
  <ul class="item-list">
    <li>
      <ItemRow
        {item}
        {types}
        {labels}
        onUpdate={updateItem}
      />
    </li>
  </ul>
{/if}

<style>
  h1 {
    margin-top: 0;
  }

  .item-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .item-list li {
    padding: 0.35em 0;
  }

  .status {
    color: var(--muted);
    font-size: 0.9em;
  }

  .error {
    color: var(--danger);
  }
</style>
