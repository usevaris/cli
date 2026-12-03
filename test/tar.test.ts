import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readTarGz } from "../src/lib/tar.ts";
import { tarGz } from "./helpers/tar-writer.ts";

describe("readTarGz", () => {
  it("reads folders and files, with the executable bit", () => {
    const entries = readTarGz(tarGz([
      { path: "notes/", type: "5" },
      { path: "notes/SKILL.md", bytes: "# Notes\n" },
      { path: "notes/scripts/", type: "5" },
      { path: "notes/scripts/run.sh", bytes: "#!/bin/sh\n", mode: 0o755 },
    ]));

    expect(entries.map((e) => [e.kind, e.path, e.kind === "file" && e.executable])).toEqual([
      ["folder", "notes", false],
      ["file", "notes/SKILL.md", false],
      ["folder", "notes/scripts", false],
      ["file", "notes/scripts/run.sh", true],
    ]);
    const skillMd = entries[1]!;
    expect(skillMd.kind === "file" && skillMd.bytes.toString()).toBe("# Notes\n");
  });

  it("takes a long or non-ASCII path from its PAX record", () => {
    const long = `notes/${"a".repeat(120)}.md`;
    const entries = readTarGz(tarGz([
      { path: long, bytes: "x" },
      { path: "notes/café.md", bytes: "y" },
      { path: "notes/plain.md", bytes: "z" },
    ]));
    expect(entries.map((e) => e.path)).toEqual([long, "notes/café.md", "notes/plain.md"]);
  });

  it.each([
    ["a parent folder", "notes/../../.bashrc"],
    ["an absolute path", "/etc/passwd"],
    ["a Windows drive", "C:/Windows/evil"],
    ["a backslash", "notes\\..\\evil"],
  ])("refuses %s", (_what, path) => {
    expect(() => readTarGz(tarGz([{ path, bytes: "x" }]))).toThrow(/unsafe path/);
  });

  it("refuses a link", () => {
    expect(() => readTarGz(tarGz([{ path: "notes/link", type: "2" }]))).toThrow(/can't hold/);
  });

  it("refuses something that isn't gzip, or a damaged header", () => {
    expect(() => readTarGz(Buffer.from("not an archive"))).toThrow(/gzip/);
    const archive = tarGz([{ path: "notes/SKILL.md", bytes: "x" }]);
    const tar = gunzipSync(archive);
    tar[0] = "m".charCodeAt(0);
    expect(() => readTarGz(gzipSync(tar))).toThrow(/damaged/);
  });
});
