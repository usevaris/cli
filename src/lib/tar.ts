// Reads a skill bundle: the .tar.gz Varis serves at a download link.
//
// Node has no tar reader, and the CLI adds no dependencies for one, so this
// reads exactly what Varis writes (lib/skills/delivery/tar.ts in the varis
// repository): POSIX ustar blocks of 512 bytes, files and folders only, with
// a PAX record before an entry whose path is long or not plain ASCII.
//
// Anything else is refused rather than guessed at: a link, a device, an
// absolute path, or a path with "..". A bundle comes from Varis, but its
// files come from a skill's creator, so nothing in it may land outside the
// folder it's unpacked into.

import { gunzipSync } from "node:zlib";

export type TarEntry =
  | { kind: "folder"; path: string }
  | { kind: "file"; path: string; bytes: Buffer; executable: boolean };

const BLOCK = 512;

/** The entries of a gzipped tar, or throws with what's wrong with it. */
export function readTarGz(archive: Uint8Array): TarEntry[] {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive);
  } catch {
    throw new Error("the download isn't a gzip file");
  }

  const entries: TarEntry[] = [];
  let offset = 0;
  let paxPath: string | null = null;

  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    checkChecksum(header);

    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156]!);
    const body = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    if (body.length !== size) throw new Error("the archive ends early");
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;

    if (type === "x") {
      paxPath = paxRecords(body).path ?? null;
      continue;
    }
    if (type === "g") continue;

    const name = paxPath ?? text(header, 0, 100);
    paxPath = null;
    const entryPath = safePath(name);

    if (type === "5") {
      entries.push({ kind: "folder", path: entryPath });
    } else if (type === "0" || type === "\0") {
      const mode = octal(header, 100, 8);
      entries.push({
        kind: "file",
        path: entryPath,
        bytes: Buffer.from(body),
        executable: (mode & 0o111) !== 0,
      });
    } else {
      throw new Error(`${entryPath} is a kind of entry a skill can't hold`);
    }
  }
  return entries;
}

/**
 * The path without a trailing slash, checked to stay inside the folder it's
 * unpacked into.
 */
function safePath(name: string): string {
  const trimmed = name.replace(/\/+$/, "");
  const parts = trimmed.split("/");
  if (
    trimmed === "" ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    /^[A-Za-z]:/.test(name) ||
    parts.some((p) => p === "" || p === "." || p === "..")
  ) {
    throw new Error(`the archive holds an unsafe path: ${JSON.stringify(name)}`);
  }
  return trimmed;
}

function checkChecksum(header: Buffer): void {
  const stated = octal(header, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
  if (sum !== stated) throw new Error("the archive is damaged");
}

/** A NUL-terminated octal number. */
function octal(block: Buffer, start: number, length: number): number {
  const digits = text(block, start, length).trim();
  if (!/^[0-7]*$/.test(digits)) throw new Error("the archive is damaged");
  return digits === "" ? 0 : parseInt(digits, 8);
}

/** A NUL-terminated string field. */
function text(block: Buffer, start: number, length: number): string {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString("utf8");
}

/** "<length> <key>=<value>\n" records, as a map. */
function paxRecords(body: Buffer): Record<string, string> {
  const records: Record<string, string> = {};
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space === -1) break;
    const length = parseInt(body.subarray(at, space).toString("ascii"), 10);
    if (!Number.isInteger(length) || length <= 0) {
      throw new Error("the archive is damaged");
    }
    const record = body.subarray(space + 1, at + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals > 0) records[record.slice(0, equals)] = record.slice(equals + 1);
    at += length;
  }
  return records;
}
