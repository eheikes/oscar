<script lang="ts">
  let { text = 'Loading…' }: { text?: string } = $props();
</script>

<p class="loading-status">
  <span class="spinner" aria-hidden="true"></span>
  {text}
</p>

<style>
  .loading-status {
    display: flex;
    align-items: center;
    gap: 0.5em;
    color: var(--muted);
    font-size: 0.9em;
  }

  .spinner {
    width: 1em;
    height: 1em;
    border: 2px solid var(--border);
    border-top-color: var(--muted);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: 2.4s;
    }
  }
</style>
