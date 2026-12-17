// Decompiles in the browser. The decompilers are TeaVM builds that only parse
// bytecode; nothing from the jar is ever run. This is its own worker so a slow
// or hostile class can't freeze the page and can be killed with terminate().
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, type Entry } from "@zip.js/zip.js";
import { classKey, hasEntryData, isClassPath, type LoadedEntry } from "$lib/zipEntries";

export type Decompiler = "vf" | "cfr" | "procyon";
export type Request = { decompiler: Decompiler; jar: ArrayBuffer; target?: string };
export type Response = { ok: true; results: Record<string, string> } | { ok: false; error: string };

// CFR prints its whole constant pool for every class it reads.
console.log = () => {};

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

    // Inner classes come out inside their outer class.
    const names = data.target ? [data.target] : [...classes.keys()];
    const decompile = await loadDecompiler(data.decompiler);
    const results = await decompile(names, { source, options: {} });
    postMessage({ ok: true, results } satisfies Response);
  } catch (e) {
    postMessage({ ok: false, error: String(e) } satisfies Response);
  }
};
