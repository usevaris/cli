// Writes .tar.gz archives for tests, the way Varis builds skill bundles
// (lib/skills/delivery/tar.ts in the varis repository): ustar headers, and a
// PAX record before a long or non-ASCII path. `type` and `name` can be set
// to anything, so a test can build an archive Varis would never send.

import { gzipSync } from "node:zlib";

export type TestEntry = {
  path: string;
  /** "0" a file, "5" a folder, "2" a symlink. */
  type?: string;
  bytes?: Uint8Array | string;
  mode?: number;
};

const BLOCK = 512;

export function tarGz(entries: TestEntry[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const bytes = Buffer.from(entry.bytes ?? "");
    const plain = Buffer.byteLength(entry.path) <= 100 && /^[\x20-\x7e]*$/.test(entry.path);
    if (!plain) {
      const record = paxRecord("path", entry.path);
      chunks.push(header("PaxHeader", record.length, 0o644, "x"), padded(record));
    }
    const name = plain ? entry.path : entry.path.replace(/[^\x20-\x7e]/g, "_").slice(-100);
    const type = entry.type ?? "0";
    chunks.push(header(name, bytes.length, entry.mode ?? (type === "5" ? 0o755 : 0o644), type), padded(bytes));
  }
  chunks.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(chunks));
}

function header(name: string, size: number, mode: number, type: string): Buffer {
  const block = Buffer.alloc(BLOCK);
  block.write(name, 0, 100, "ascii");
  octal(block, 100, 8, mode);
  octal(block, 108, 8, 0);
  octal(block, 116, 8, 0);
  octal(block, 124, 12, size);
  octal(block, 136, 12, 0);
  block.write(type, 156, 1, "ascii");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return block;
}

function octal(block: Buffer, offset: number, length: number, value: number): void {
  block.write(`${value.toString(8).padStart(length - 1, "0")}\0`, offset, length, "ascii");
}

function padded(bytes: Buffer): Buffer {
  const remainder = bytes.length % BLOCK;
  return remainder === 0 ? bytes : Buffer.concat([bytes, Buffer.alloc(BLOCK - remainder)]);
}

function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  const bodyBytes = Buffer.byteLength(body, "utf8");
  let length = bodyBytes + 1;
  while (String(length).length + bodyBytes !== length) length = String(length).length + bodyBytes;
  return Buffer.from(`${length}${body}`, "utf8");
}
