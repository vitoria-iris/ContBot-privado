import type { PGlite } from "@electric-sql/pglite";
import { EmscriptenBuiltinFilesystem } from "@electric-sql/pglite/basefs";

/** One file or folder of a template: its path inside the data directory and, for a file, its bytes. */
interface Entry {
  path: string;
  /** Null for a folder. A view of the template itself, never written to. */
  bytes: Uint8Array | null;
}

export type Template = readonly Entry[];

/** Where PGlite keeps a database's files (`PGlite.paths.PGDATA`). */
const DATA = "/pglite/data";

const text = new TextDecoder();

/** Reads a tar as PGlite writes it (`dumpDataDir("none")`): names up to 100 bytes, files and folders only. */
export function readTemplate(tar: Uint8Array): Template {
  const field = (at: number, length: number) => text.decode(tar.subarray(at, at + length)).replace(/\0.*$/s, "");
  const entries: Entry[] = [];
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const path = field(at, 100).replace(/\/$/, "");
    const size = Number.parseInt(field(at + 124, 12).trim() || "0", 8);
    const folder = tar[at + 156] === 0x35; // "5"
    if (!path.startsWith("/") || !Number.isSafeInteger(size) || at + 512 + size > tar.length)
      throw new Error("The test database's template is damaged");
    entries.push({ path, bytes: folder ? null : tar.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  if (!entries.some((entry) => entry.path === "/PG_VERSION"))
    throw new Error("The test database's template is damaged");
  return entries;
}

/** The parts of Emscripten's in-memory filesystem used here. */
interface MemoryNode {
  contents: Uint8Array | null;
  usedBytes: number;
  stream_ops: StreamOps;
}
interface StreamOps {
  write(stream: { node: MemoryNode }, ...rest: unknown[]): number;
  msync?(stream: { node: MemoryNode }, ...rest: unknown[]): number;
}
interface MemoryFs {
  mkdirTree(path: string): void;
  writeFile(path: string, data: Uint8Array, options: { canOwn: boolean }): void;
  lookupPath(path: string): { node: MemoryNode };
  quit(): void;
}

function filesOf(pg: PGlite | undefined): MemoryFs {
  if (!pg) throw new Error("The database's engine has not started");
  return pg.Module.FS as unknown as MemoryFs;
}

/**
 * A database's files, in memory, starting as a template's. The files are the template's own bytes until the database
 * writes to one, which copies that file first: a test database touches a few of the template's thousands, so opening
 * it neither copies the whole data directory nor keeps a copy of it.
 */
export class TemplateFs extends EmscriptenBuiltinFilesystem {
  readonly #template: Template;

  constructor(template: Template) {
    super();
    this.#template = template;
  }

  override async initialSyncFs() {
    const fs = filesOf(this.pg);
    fs.mkdirTree(DATA);
    let copyOnWrite: StreamOps | undefined;
    for (const { path, bytes } of this.#template) {
      if (!bytes) {
        fs.mkdirTree(DATA + path);
        continue;
      }
      // `canOwn`: the file is these bytes, not a copy of them.
      fs.writeFile(DATA + path, bytes, { canOwn: true });
      if (!bytes.length) continue;
      const { node } = fs.lookupPath(DATA + path);
      copyOnWrite ??= copyingOnce(node.stream_ops);
      node.stream_ops = copyOnWrite;
    }
  }

  override async closeFs() {
    filesOf(this.pg).quit();
  }
}

/** The filesystem's own operations, with a file's first write copying its bytes before anything changes them. */
function copyingOnce(own: StreamOps): StreamOps {
  const detach = (node: MemoryNode) => {
    if (node.stream_ops === copying) {
      // Not `slice()`: on a `Buffer`, which reading a file gives, it is a view of the same bytes.
      node.contents = node.contents && new Uint8Array(node.contents);
      node.stream_ops = own;
    }
  };
  const ownMsync = own.msync;
  const copying: StreamOps = {
    ...own,
    write(stream, ...rest) {
      detach(stream.node);
      return own.write(stream, ...rest);
    },
    // Its own `msync` writes without passing by `write` above.
    ...(ownMsync
      ? {
          msync(stream, ...rest) {
            detach(stream.node);
            return ownMsync(stream, ...rest);
          },
        }
      : {}),
  };
  return copying;
}

/** An in-memory database whose files are kept as it closes, when Postgres has written everything down. */
export class CapturingFs extends EmscriptenBuiltinFilesystem {
  tar: Uint8Array | undefined;

  override async closeFs() {
    this.tar = new Uint8Array(await (await this.dumpTar("template", "none")).arrayBuffer());
    filesOf(this.pg).quit();
  }
}
