import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { type BlobStore, badBlobRange, readableRange } from "./blob";

/** A save still under `.tmp` after this long is one a stopped server never finished. */
const ABANDONED_MS = 60 * 60_000;

/**
 * Platform storage in a folder on this server's disk (`FILES_DIR`), for a
 * self-hosted server without a bucket. Each object is the file at its key,
 * with its content type in a `.type` file beside it (no stored key ends in
 * `.type`). A file is written whole under `.tmp`, then renamed to its key, so a
 * server killed mid-save leaves the old file or none. Can't sign URLs:
 * downloads are streamed by the server after its checks.
 */
export function createDiskBlobStore(root: string): BlobStore {
  const base = resolve(root);
  // Parts of some keys come from people (skill file paths): no key reaches outside the folder.
  const pathOf = (key: string) => {
    const path = resolve(base, key);
    if (!path.startsWith(`${base}${sep}`)) throw new Error(`blob key outside the files folder: ${key}`);
    return path;
  };
  const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as { code?: string }).code ?? "");
  const temporary = join(base, ".tmp");
  let sweptAt = 0;
  /** By age, not at start: a deploy's old server may still be saving into the same folder. */
  const sweep = async () => {
    const now = Date.now();
    if (now - sweptAt < ABANDONED_MS) return;
    sweptAt = now;
    for (const name of await readdir(temporary)) {
      const path = join(temporary, name);
      // Another server may have just renamed or removed it.
      const file = await stat(path).catch(() => null);
      if (file && now - file.mtimeMs > ABANDONED_MS) await rm(path, { force: true });
    }
  };
  /** A folder inside the files folder may be on another disk (a mount, a link), where a rename can't reach. */
  const place = (from: string, to: string) =>
    rename(from, to).catch((error) => {
      if ((error as { code?: string }).code !== "EXDEV") throw error;
      return copyFile(from, to);
    });
  return {
    kind: "disk",
    async put(key, body, { contentType }) {
      const path = pathOf(key);
      // Readable by the server's user alone: other accounts on the host never see uploads.
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await mkdir(temporary, { recursive: true, mode: 0o700 });
      // A leftover that can't be removed never stops a save.
      await sweep().catch(() => {});
      const saving = join(temporary, randomUUID());
      try {
        await writeFile(saving, body, { mode: 0o600 });
        await writeFile(`${saving}.type`, contentType, { mode: 0o600 });
        // The type first: `stream` serves whatever file is at the key.
        await place(`${saving}.type`, `${path}.type`);
        await place(saving, path);
      } finally {
        await Promise.all([rm(saving, { force: true }), rm(`${saving}.type`, { force: true })]);
      }
    },
    async putFile(key, source, { contentType }) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await mkdir(temporary, { recursive: true, mode: 0o700 });
      await sweep().catch(() => {});
      const saving = join(temporary, randomUUID());
      try {
        // File to file, copied by the kernel where it can: the bytes never pass through memory whole.
        await Bun.write(saving, Bun.file(source));
        await chmod(saving, 0o600);
        await writeFile(`${saving}.type`, contentType, { mode: 0o600 });
        await place(`${saving}.type`, `${path}.type`);
        await place(saving, path);
      } finally {
        await Promise.all([rm(saving, { force: true }), rm(`${saving}.type`, { force: true })]);
      }
    },
    async get(key) {
      const path = pathOf(key);
      try {
        const [body, contentType] = await Promise.all([readFile(path), readFile(`${path}.type`, "utf8")]);
        return { body: new Uint8Array(body), contentType };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async getRange(key, start, end) {
      if (!readableRange(start, end)) throw badBlobRange(start, end);
      const path = pathOf(key);
      const file = Bun.file(path);
      try {
        const size = file.size;
        const from = Math.min(start, Math.max(0, size - 1));
        const to = Math.min(Math.max(from, end), Math.max(0, size - 1));
        const [body, contentType] = await Promise.all([
          // Only the part asked for is read off the disk: a player's jump to the last second never reads the whole file.
          file.slice(from, to + 1).arrayBuffer(),
          readFile(`${path}.type`, "utf8"),
        ]);
        return { body: new Uint8Array(body), contentType, total: size };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async stream(key) {
      const file = Bun.file(pathOf(key));
      return (await file.exists()) ? file.stream() : null;
    },
    async streamRange(key, start, end) {
      if (!readableRange(start, end)) throw badBlobRange(start, end);
      const path = pathOf(key);
      const file = Bun.file(path);
      if (!(await file.exists())) return null;
      const size = file.size;
      if (start >= size) return null;
      const contentType = await readFile(`${path}.type`, "utf8").catch(() => "application/octet-stream");
      return { stream: file.slice(start, Math.min(end, size - 1) + 1).stream(), contentType, total: size };
    },
    async delete(key) {
      const path = pathOf(key);
      await rm(`${path}.type`, { force: true });
      await rm(path, { force: true });
    },
    async deletePrefix(prefix) {
      const path = pathOf(prefix);
      // Recursive, so the prefix must name its folder as written: `orgs//` resolves to every workspace's folder.
      if (`${relative(base, path).split(sep).join("/")}/` !== prefix) throw new Error(`not a folder prefix: ${prefix}`);
      await rm(path, { recursive: true, force: true });
    },
    async list(prefix, limit = 1000) {
      // Walk the deepest folder the prefix names, then keep the keys that start with the whole prefix.
      const folder = prefix.slice(0, prefix.lastIndexOf("/") + 1);
      let names: string[];
      try {
        names = await readdir(folder ? pathOf(folder) : base, { recursive: true });
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
      const files = new Set(names);
      return names
        .filter((name) => files.has(`${name}.type`))
        .map((name) => `${folder}${name.split(sep).join("/")}`)
        .filter((key) => key.startsWith(prefix))
        .sort()
        .slice(0, limit);
    },
    async signedUrl() {
      return null;
    },
  };
}
