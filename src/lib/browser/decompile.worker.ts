// Decompiles in the browser. The decompilers are TeaVM builds that only parse
// bytecode; nothing from the jar is ever run. This is its own worker so a slow
// or hostile class can't freeze the page and can be killed with terminate().
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, type Entry } from "@zip.js/zip.js";
import { classKey, hasEntryData, isClassPath, type LoadedEntry } from "$lib/zipEntries";

export type Decompiler = "vf" | "cfr" | "procyon";
// target: just that class. first: the whole jar, starting with that class.
export type Request = { decompiler: Decompiler; jar: ArrayBuffer; target?: string; first?: string };
// A whole jar goes in batches, each sent back as it's done ("some"), so a jar that
// runs out of time still shows what it got.
export type Response =
  | { ok: true; results: Record<string, string> }
  | { ok: false; error: string }
  | { some: Record<string, string> };

// CFR prints its whole constant pool for every class it reads (console.info), and the
// decompilers' stdout/stderr go to the console too. Across a whole jar that's millions of
// messages, which Chrome holds onto until the tab runs out of memory. Errors come back
// through postMessage instead.
for (const level of ["log", "info", "debug", "warn", "error"] as const) console[level] = () => {};

type Decompile = (
  names: string[],
  config: { source: (name: string) => Promise<Uint8Array | null>; options: Record<string, string> },
) => Promise<Record<string, string>>;

const loadDecompiler = async (decompiler: Decompiler): Promise<Decompile> => {
  if (decompiler == "vf") return (await import("@run-slicer/vf")).decompile;
  if (decompiler == "cfr") return (await import("@run-slicer/cfr")).decompile;
  const { decompile } = await import("@run-slicer/procyon");
  // Procyon takes one class at a time.
  return async (names, config) => {
    const results: Record<string, string> = {};
    for (const name of names) {
      try {
        results[name] = await decompile(name, config);
      } catch (e) {
        if (names.length == 1) throw e;
      }
    }
    return results;
  };
};

onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(data.jar)), {
      useWebWorkers: false,
    });
    const classes = new Map<string, LoadedEntry>();
    for (const entry of (await zip.getEntries()).filter(hasEntryData) as Entry[]) {
      if (isClassPath(entry.filename)) classes.set(classKey(entry.filename), entry as LoadedEntry);
    }
    const source = async (name: string) =>
      (await classes.get(name)?.getData(new Uint8ArrayWriter())) || null;

    const decompile = await loadDecompiler(data.decompiler);
    if (data.target) {
      const results = await decompile([data.target], { source, options: {} });
      postMessage({ ok: true, results } satisfies Response);
      return;
    }
    // Sorted so inner classes share a batch with their outer class, which they come out inside.
    const names = [...classes.keys()].sort();
    if (data.first && classes.has(data.first))
      names.unshift(...names.splice(names.indexOf(data.first), 1));
    const batch = data.decompiler == "procyon" ? 1 : 200;
    for (let i = 0; i < names.length; i += batch) {
      let some: Record<string, string>;
      try {
        some = await decompile(names.slice(i, i + batch), { source, options: {} });
      } catch {
        continue; // one bad class shouldn't sink the jar
      }
      postMessage({ some } satisfies Response);
    }
    postMessage({ ok: true, results: {} } satisfies Response); // all already sent
  } catch (e) {
    postMessage({ ok: false, error: String(e) } satisfies Response);
  }
};
