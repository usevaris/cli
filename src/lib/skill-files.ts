// A skill's files on this machine: fetching an agent's bundle, and putting
// it in an app's skills folder as <folder>/<skill name>/.
//
// The archive must match the SHA-256 the install answer gave, so the link
// itself needs no trust. It's unpacked beside the skill's folder first, then
// swapped in, so an app never reads half a skill, and a failure leaves the
// copy that was there before.

import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readTarGz } from "./tar.ts";

/** The download half of an install answer's bundle. */
export type BundleLink = { url: string; sha256: string };

/** What's at <folder>/<skill name> before the CLI writes there. */
export type ExistingCopy =
  /** Nothing: the skill is new to this folder. */
  | "none"
  /** A Varis copy of this same skill, which an install replaces. */
  | "varis"
  /** Something else: the CLI asks before replacing it. */
  | "other";

/** The name every Varis copy carries, naming its skill's ID inside. */
const VARIS_MD = "VARIS.md";

/**
 * What's in the skill's folder now: nothing, a Varis copy of this skill
 * (its VARIS.md names the skill's ID), or something else.
 */
export async function existingCopy(skillFolder: string, skillId: string): Promise<ExistingCopy> {
  try {
    await stat(skillFolder);
  } catch {
    return "none";
  }
  try {
    const varisMd = await readFile(path.join(skillFolder, VARIS_MD), "utf8");
    return varisMd.includes(skillId) ? "varis" : "other";
  } catch {
    return "other";
  }
}

/**
 * The bundle's bytes, or throws with what went wrong. Checked against the
 * SHA-256 the install answer gave.
 */
export async function downloadBundle(
  bundle: BundleLink,
  doFetch: typeof fetch = fetch,
): Promise<Buffer> {
  let response: Response;
  try {
    response = await doFetch(bundle.url, { signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new Error("the download didn't finish. Check your connection");
  }
  if (response.status === 410) throw new Error("the download link expired");
  if (!response.ok) throw new Error(`the download failed (HTTP ${response.status})`);

  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== bundle.sha256.toLowerCase()) {
    throw new Error("the download doesn't match its checksum");
  }
  return bytes;
}

/**
 * Unpacks `archive` into <folder>/<skillName>/, replacing whatever was there.
 * Every entry must sit under <skillName>/, as Varis builds them. Returns the
 * skill's folder.
 */
export async function placeSkill(
  archive: Uint8Array,
  skillName: string,
  folder: string,
): Promise<string> {
  const entries = readTarGz(archive);
  const prefix = `${skillName}/`;
  for (const entry of entries) {
    if (entry.path !== skillName && !entry.path.startsWith(prefix)) {
      throw new Error(`the archive holds ${entry.path}, outside ${skillName}/`);
    }
  }

  await mkdir(folder, { recursive: true });
  const target = path.join(folder, skillName);
  const tag = randomBytes(4).toString("hex");
  const staging = path.join(folder, `.${skillName}.varis-new-${tag}`);
  const previous = path.join(folder, `.${skillName}.varis-old-${tag}`);

  try {
    await mkdir(staging);
    for (const entry of entries) {
      const relative = entry.path.slice(skillName.length + 1);
      if (relative === "") continue;
      const file = path.join(staging, ...relative.split("/"));
      if (entry.kind === "folder") {
        await mkdir(file, { recursive: true });
      } else {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, entry.bytes);
        await chmod(file, entry.executable ? 0o755 : 0o644);
      }
    }

    // The swap: the old copy aside, the new one in, then the old one gone.
    const hadOne = await exists(target);
    if (hadOne) await rename(target, previous);
    try {
      await rename(staging, target);
    } catch (error) {
      if (hadOne) await rename(previous, target);
      throw error;
    }
    if (hadOne) await rm(previous, { recursive: true, force: true });
    return target;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
