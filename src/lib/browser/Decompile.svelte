<script lang="ts" module>
  const sessionCache = new Map<number, string>();
</script>

<script lang="ts">
  import iconMenu from "@ktibow/iconset-ic/outline-more-vert";
  import iconCode from "@ktibow/iconset-ic/outline-code";
  import iconFile from "@ktibow/iconset-ic/outline-description";
  import iconPlay from "@ktibow/iconset-ic/outline-play-arrow";
  import { Icon } from "m3-svelte";
  import { fade, slide } from "svelte/transition";
  import {
    Button,
    Dialog,
    Menu,
    MenuItem,
    Snackbar,
    easeEmphasized,
    easeEmphasizedDecel,
  } from "m3-svelte";

  import { arrayBufferToBinaryString } from "$lib/binaryString";
  import { hash } from "$lib/hash";
  import { file, view, type Loaded } from "$lib/state";
  import { classKey, isClassPath } from "$lib/zipEntries";
  import DecompileWorker from "./decompile.worker?worker";
  import type { Decompiler, Request, Response } from "./decompile.worker";

  export let contentIn: string | undefined;
  export let contentOut: string | undefined;

  let decompiledContent: string | undefined;
  let showDecompiled = false;
  $: decompiledContent = contentIn
    ? sessionCache.get(hash(contentIn)) ||
      JSON.parse(localStorage["rr2DecompilationCache"] || "{}")[hash(contentIn)] ||
      undefined
    : undefined;
  $: contentOut = (showDecompiled && decompiledContent) || undefined;

  const decompileMethods = [
    { id: "vf-single", text: "Vineflower\n(.class)" },
    { id: "cfr-single", text: "CFR\n(.class)" },
    { id: "procyon-single", text: "Procyon\n(.class)" },
    { id: "vf-all", text: "Vineflower\n(.jar)" },
    { id: "cfr-all", text: "CFR\n(.jar)" },
    { id: "procyon-all", text: "Procyon\n(.jar)" },
  ];
  let dialogOpen = false;
  let decompileMethod = "vf-single";
  const openDialog = () => {
    dialogOpen = true;
    menuOpen = false;
  };

  let snackbar: ReturnType<typeof Snackbar>;
  // Runs in a worker that's thrown away after, so a class that hangs the
  // decompiler can be stopped.
  const runWorker = (request: Request) =>
    new Promise<{ results: Record<string, string>; partial: boolean }>((resolve, reject) => {
      const worker = new DecompileWorker();
      const sofar: Record<string, string> = {};
      const timeout = setTimeout(
        () => {
          worker.terminate();
          if (Object.keys(sofar).length) resolve({ results: sofar, partial: true });
          else reject(new Error("timed out"));
        },
        (request.target ? 5 : 10) * 60_000,
      );
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if ("some" in data) {
          Object.assign(sofar, data.some);
          return;
        }
        clearTimeout(timeout);
        worker.terminate();
        if (data.ok) resolve({ results: { ...sofar, ...data.results }, partial: false });
        else reject(new Error(data.error));
      };
      worker.onerror = (e) => {
        clearTimeout(timeout);
        worker.terminate();
        reject(e);
      };
      worker.postMessage(request, [request.jar]);
    });
  const runDecompile = async () => {
    snackbar.show({ message: "Decompiling..." });
    const [decompiler, decompileScope] = decompileMethod.split("-") as [Decompiler, string],
      pinnedFile = $view.editorFile as string,
      { entries, data } = $file as Loaded;
    dialogOpen = false;

    let results: Record<string, string>, partial: boolean;
    try {
      ({ results, partial } = await runWorker({
        decompiler,
        jar: data.slice(0),
        target: decompileScope == "single" ? classKey(pinnedFile) : undefined,
        first: classKey(pinnedFile),
      }));
    } catch (e) {
      snackbar.show({ message: "Failed to decompile" });
      console.error(e);
      return;
    }

    // Results are keyed by class name; a single class may name itself anything.
    const byKey =
      decompileScope == "single" ? { [classKey(pinnedFile)]: Object.values(results)[0] } : results;
    const caches = JSON.parse(localStorage["rr2DecompilationCache"] || "{}");
    let found = false;
    await Promise.all(
      entries.map(async (entry) => {
        if (!isClassPath(entry.filename)) return;
        const decompiled = byKey[classKey(entry.filename)];
        if (!decompiled) return;
        const key = hash(arrayBufferToBinaryString(await entry.arrayBuffer()));
        sessionCache.set(key, decompiled);
        caches[key] = decompiled;
        if (classKey(entry.filename) == classKey(pinnedFile)) {
          decompiledContent = decompiled;
          showDecompiled = found = true;
        }
      }),
    );
    try {
      localStorage["rr2DecompilationCache"] = JSON.stringify(caches);
    } catch (e) {
      // A big jar won't fit; it stays in sessionCache until the tab closes.
      localStorage.removeItem("rr2DecompilationCache");
      console.error("failed to update cache", e);
    }
    if (!found) {
      snackbar.show({ message: "Failed to decompile" });
      return;
    }
    snackbar.show({
      message: partial ? "Ran out of time; decompiled part of the jar" : "Decompiled!",
    });
  };

  let menuOpen = false;
</script>

<div class="relative flex">
  <Button variant="text" iconType="full" onclick={() => (menuOpen = !menuOpen)}>
    <Icon icon={iconMenu} />
  </Button>
  {#if menuOpen}
    <div
      class="absolute top-full right-0 z-10"
      in:slide={{ duration: 400, easing: easeEmphasizedDecel }}
      out:fade={{ duration: 300, easing: easeEmphasized }}
    >
      <Menu>
        {#if decompiledContent && showDecompiled}
          <MenuItem icon={iconCode} onclick={() => ((showDecompiled = false), (menuOpen = false))}>
            Raw
          </MenuItem>
        {:else if decompiledContent}
          <MenuItem icon={iconFile} onclick={() => ((showDecompiled = true), (menuOpen = false))}>
            Decompiled
          </MenuItem>
        {/if}
        <MenuItem icon={iconPlay} onclick={openDialog}>Start decompiling</MenuItem>
      </Menu>
    </div>
  {/if}
</div>
<Dialog bind:open={dialogOpen} headline="Start decompiling">
  <div class="grid grid-cols-3 gap-2">
    {#each decompileMethods as method}
      <input
        type="radio"
        name="decompile-method"
        value={method.id}
        id="decompile-method-{method.id}"
        bind:group={decompileMethod}
      />
      <label for="decompile-method-{method.id}">
        {method.text.split("\n")[0]}<br />{method.text.split("\n")[1]}
      </label>
    {/each}
  </div>
  {#snippet buttons()}
    <Button
      variant="text"
      onclick={() => {
        dialogOpen = false;
      }}
    >
      Cancel
    </Button>
    <Button variant="text" onclick={runDecompile}>Decompile</Button>
  {/snippet}
</Dialog>
<Snackbar bind:this={snackbar} />

<style>
  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  label {
    padding: 0.5rem 0.6rem;
    border-radius: 1.2rem;
    background-color: rgb(var(--m3-scheme-background));
    color: rgb(var(--m3-scheme-on-background));
    cursor: pointer;
    transition: all 200ms;
  }
  input:checked + label {
    background-color: rgb(var(--m3-scheme-primary-container));
    color: rgb(var(--m3-scheme-on-primary-container));
    border-radius: 0.5rem;
  }
</style>
