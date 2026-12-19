<script lang="ts">
  import { untrack } from 'svelte';
  import ItemRow from '#lib/ItemRow.svelte';
  import LoadingStatus from '#lib/LoadingStatus.svelte';
  import type { PageData } from './$types';
  import type { Item, ItemType, Label } from '#lib/types.js';

  let { data }: { data: PageData } = $props();

  let items = $state<Item[]>([]);
  let types = $state<ItemType[]>([]);
  let labels = $state<Label[]>([]);
  let error = $state('');
  let itemsLoading = $state(true);
  let metadataLoading = $state(true);
  let loading = $derived(itemsLoading || metadataLoading);
  let showFilters = $state(untrack(() => data.hasFilters ?? false));

  // Filter state with defaults
  let filterType = $state(untrack(() => data.selectedType ?? ''));
  let filterLabels = $state<string[]>(untrack(() => data.selectedLabels ?? []));
  let filterSearch = $state(untrack(() => data.selectedSearch ?? ''));
  let filterIncludeDeleted = $state(untrack(() => data.selectedIncludeDeleted ?? false));
  let filterIncludeIncompleteParents = $state(untrack(() => data.selectedIncludeIncompleteParents ?? false));
  let filterOrderBy = $state<'due' | 'createdAt' | 'random'>(untrack(() => data.selectedOrderBy ?? 'due'));
  let filterOrderDir = $state<'asc' | 'desc'>(untrack(() => data.selectedOrderDir ?? 'asc'));
  let filterCount = $state(untrack(() => data.selectedCount ?? 25));

  $effect(() => {
    const current = data;
    showFilters = current.hasFilters ?? false;

    filterType = current.selectedType ?? '';
    filterLabels = current.selectedLabels ?? [];
    filterSearch = current.selectedSearch ?? '';
    filterIncludeDeleted = current.selectedIncludeDeleted ?? false;
    filterIncludeIncompleteParents = current.selectedIncludeIncompleteParents ?? false;
    filterOrderBy = current.selectedOrderBy ?? 'due';
    filterOrderDir = current.selectedOrderDir ?? 'asc';
    filterCount = current.selectedCount ?? 25;

    // The data arrives in the background. Ignore any that arrives after
    // newer data (e.g. after navigating) has replaced it.
    itemsLoading = true;
    metadataLoading = true;
    void current.items.then(result => {
      if (data !== current) return;
      items = result.value;
      error = result.error;
      itemsLoading = false;
    });
    void current.metadata.then(result => {
      if (data !== current) return;
      types = result.types;
      labels = result.labels;
      metadataLoading = false;
    });
  });

  function applyFilters(e?: SubmitEvent) {
    if (e) e.preventDefault();

    const qs = new URLSearchParams();
    if (filterType) qs.set('type', filterType);
    if (filterCount > 0) qs.set('count', String(filterCount));
    if (filterOrderBy !== 'due') qs.set('orderBy', filterOrderBy);
    if (filterOrderDir !== 'asc') qs.set('orderDir', filterOrderDir);
    if (filterSearch.trim() !== '') qs.set('search', filterSearch.trim());
    if (filterIncludeDeleted) qs.set('includeDeleted', 'true');
    if (filterIncludeIncompleteParents) qs.set('includeIncompleteParents', 'true');
    filterLabels.forEach(label => qs.append('label', label));

    window.location.search = qs.toString();
  }

  function updateItem(updated: Item) {
    items = items.map(i => (i.id === updated.id ? updated : i));
  }

  function hasIncompleteChildren(item: Item): boolean {
    return item.children.some(child => child.deletedAt === null);
  }

  let visibleItems = $derived(
    filterIncludeIncompleteParents ? items : items.filter(item => !hasIncompleteChildren(item))
  );
</script>

<h1>Items</h1>

<div class="toolbar">
  <button onclick={() => (showFilters = !showFilters)}>
    {showFilters ? '▲ Hide Filters' : '▼ Show Filters'}
  </button>
  <button onclick={() => applyFilters()} disabled={loading}>↺ Refresh</button>
</div>

{#if showFilters}
  <form onsubmit={applyFilters}>
    <fieldset class="filters" disabled={loading}>
      <label>
        Type
        <select bind:value={filterType}>
          <option value="">All types</option>
          {#each types as t}
            <option value={t.id}>{t.readable}</option>
          {/each}
        </select>
      </label>

      <label>
        Label
        <select
          multiple
          size={labels.length ? Math.min(10, Math.max(3, Math.ceil(labels.length / 3))) : 10}
          onchange={(e) => {
            filterLabels = [...e.currentTarget.selectedOptions].map(o => o.value);
          }}
        >
          {#each labels as l}
            <option value={l.id} selected={filterLabels.includes(l.id)}>
              {l.readable}
            </option>
          {/each}
        </select>
        <span class="hint">Hold Ctrl/Cmd to select multiple</span>
      </label>

      <label>
        Search
        <input type="text" bind:value={filterSearch} placeholder="Search titles…" />
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={filterIncludeDeleted} />
        Include deleted
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={filterIncludeIncompleteParents} />
        Include incomplete parent tasks
      </label>

      <label>
        Order by
        <select bind:value={filterOrderBy}>
          <option value="due">Due date</option>
          <option value="createdAt">Created</option>
          <option value="random">Random</option>
        </select>
      </label>

      <label>
        Direction
        <select bind:value={filterOrderDir} disabled={filterOrderBy === 'random'}>
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </label>

      <label>
        Count
        <input type="number" bind:value={filterCount} min="1" max="500" />
      </label>

      <button type="submit">Apply Filters</button>
    </fieldset>
  </form>
{/if}

{#if loading}
  <LoadingStatus text="Loading items…" />
{:else if error}
  <p class="error">{error}</p>
{:else if visibleItems.length === 0}
  <p class="status">No items found.</p>
{:else}
  <p class="status">{visibleItems.length} item{visibleItems.length === 1 ? '' : 's'}</p>
  <ul class="item-list">
    {#each visibleItems as item (item.id)}
      <li>
        <ItemRow
          {item}
          {types}
          {labels}
          onUpdate={updateItem}
        />
      </li>
    {/each}
  </ul>
{/if}

<style>
  h1 {
    margin-top: 0;
  }

  .toolbar {
    display: flex;
    gap: 0.5em;
    margin-bottom: 0.75em;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75em 1.25em;
    align-items: flex-end;
    padding: 0.75em;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 4px;
    margin-bottom: 1em;
  }

  .filters {
    min-width: 0;
  }

  .filters:disabled {
    opacity: 0.6;
  }

  .filters label {
    display: flex;
    flex-direction: column;
    gap: 0.2em;
    font-size: 0.85em;
    font-weight: 600;
    color: var(--muted-strong);
  }

  .filters input,
  .filters select {
    font-size: 1em;
    padding: 0.25em 0.4em;
    border: 1px solid var(--border);
    border-radius: 3px;
  }

  .checkbox-label {
    flex-direction: row !important;
    align-items: center !important;
    gap: 0.4em !important;
    font-size: 0.9em !important;
    font-weight: normal !important;
  }

  .item-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .item-list li {
    padding: 0.35em 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .item-list li:last-child {
    border-bottom: none;
  }

  .status {
    color: var(--muted);
    font-size: 0.9em;
  }

  .error {
    color: var(--danger);
  }

  .hint {
    font-size: 0.75em;
    font-weight: normal;
    color: var(--muted);
  }
</style>
