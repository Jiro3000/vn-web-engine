<script lang="ts">
  import {onMount, untrack, type Snippet} from 'svelte';
  import {downloadBytes} from '../library.js';
  import {playerRuntimeState, setSaveBusy} from './runtime-state.js';
  import {
    assertSaveImportBytes,
    resolveSaveSelection,
    sanitizeSaveEntries,
    type SaveFileEntry,
    type SaveFilesAdapter,
  } from './save-files.js';

  let {
    adapter,
    runtime = false,
    heading = true,
    scope,
  }: {
    adapter: SaveFilesAdapter;
    /** In the player: follows the running game and waits while it saves. */
    runtime?: boolean;
    heading?: boolean;
    /** The game whose saves are shown, above the file list. */
    scope?: Snippet<[{busy: boolean}]>;
  } = $props();

  let entries: readonly SaveFileEntry[] = $state([]);
  let selection = $state('');
  let busy = $state(false);
  let message = $state('');
  let input: HTMLInputElement;
  let revision = 0;

  const locked = $derived(
    busy || (runtime && $playerRuntimeState.busy) || adapter.unavailable !== null,
  );
  const importLocked = $derived(locked || (runtime && $playerRuntimeState.running));

  async function refresh(target = adapter, prefer?: string | null): Promise<void> {
    const current = ++revision;
    let found: readonly SaveFileEntry[];
    try {
      found = sanitizeSaveEntries(target.unavailable === null ? await target.list() : []);
    } catch (error) {
      // A superseded refresh must not clobber the newer list or its message.
      if (current !== revision || target !== adapter) return;
      throw error;
    }
    if (current !== revision || target !== adapter) return;
    entries = found;
    selection = resolveSaveSelection(entries, selection, prefer);
  }
  function report(error: unknown): void {
    message = error instanceof Error ? error.message : String(error);
  }

  // Refreshes follow the adapter only, not the list state they write. Switching games or
  // installations drops the previous game's list, selection and status immediately, so a
  // failing new adapter cannot leave stale save files selectable.
  $effect(() => {
    const target = adapter;
    untrack(() => {
      entries = [];
      selection = '';
      message = '';
      void refresh(target).catch(report);
    });
  });
  let wasRunning = false;
  $effect(() => {
    const running = $playerRuntimeState.running;
    if (runtime && wasRunning && !running) untrack(() => void refresh().catch(report));
    wasRunning = running;
  });

  async function action(work: () => Promise<void>): Promise<void> {
    if (locked) return;
    busy = true;
    if (runtime) setSaveBusy(true);
    message = '';
    try {
      await work();
    } catch (error) {
      message =
        error instanceof Error && 'code' in error && error.code === 'NOT_FOUND'
          ? 'This file has not been saved yet.'
          : error instanceof Error
            ? error.message
            : String(error);
    } finally {
      busy = false;
      if (runtime) setSaveBusy(false);
    }
  }

  function importFile(): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file || importLocked) return;
    const target = adapter,
      selected = selection || null;
    void action(async () => {
      if (file.size === 0) throw new Error('The selected file is empty.');
      if (file.size > 64 * 1024 * 1024) throw new Error('Import exceeds 64 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      assertSaveImportBytes(bytes);
      const result = await target.import(file.name, bytes, selected);
      if (target !== adapter) return;
      await refresh(target, result.id);
      if (target !== adapter) return;
      message = result.message;
    });
  }

  function exportFile(): void {
    const target = adapter,
      selected = selection;
    void action(async () => {
      if (!selected) throw new Error('Select a save file.');
      const {name, bytes} = await target.read(selected);
      downloadBytes(name, bytes);
      message = `${name} exported.`;
    });
  }

  onMount(() => {
    const update = () => void refresh().catch(report);
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  });
</script>

<section id="save-files" class="save-controls">
  {#if heading}<h2>Save files</h2>{/if}
  {@render scope?.({busy})}
  <label for="save-file">Saved in this browser</label>
  {#if adapter.unavailable !== null}<p id="save-files-unavailable">{adapter.unavailable}</p>{/if}
  <select
    id="save-file"
    bind:value={selection}
    disabled={locked || entries.length === 0}
    aria-describedby={adapter.unavailable !== null ? 'save-files-unavailable' : undefined}
  >
    {#if entries.length === 0 && adapter.emptyLabel !== null}
      <option value="">{adapter.emptyLabel}</option>
    {/if}
    {#each entries as entry (entry.id)}<option value={entry.id}>{entry.label}</option>{/each}
  </select>
  <div class="file-actions">
    <button id="save-import" type="button" onclick={() => input.click()} disabled={importLocked}
      >Import</button
    >
    <button id="save-export" type="button" onclick={exportFile} disabled={locked || !selection}
      >Export</button
    >
  </div>
  <input
    id="save-import-file"
    bind:this={input}
    type="file"
    accept={adapter.accept}
    onchange={importFile}
    hidden
  />
  <p id="save-status" role="status">{message}</p>
</section>
