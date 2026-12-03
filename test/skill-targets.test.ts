import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  isInstalled,
  type Place,
  resolveTargetPath,
  SKILL_TARGETS,
  targetByFlag,
  targetFor,
} from "../src/lib/skill-targets.ts";

const place: Place = { home: "/home/ada", env: {}, platform: "linux" };

describe("SKILL_TARGETS", () => {
  // Pinned: a change to this list is a change to where skills land on
  // people's machines, so it should be deliberate.
  it("holds the 75 apps copied from skills.sh, each with a unique flag", () => {
    expect(SKILL_TARGETS).toHaveLength(75);
    expect(new Set(SKILL_TARGETS.map((t) => t.id)).size).toBe(75);
  });

  it("puts the apps the plan checked against vendor docs where their docs say", () => {
    const folder = (id: string) => resolveTargetPath(targetByFlag(id)!.folder, place);
    expect(folder("claude-code")).toBe("/home/ada/.claude/skills");
    expect(folder("codex")).toBe("/home/ada/.agents/skills");
    expect(folder("github-copilot")).toBe("/home/ada/.copilot/skills");
    expect(folder("cursor")).toBe("/home/ada/.cursor/skills");
    expect(folder("gemini-cli")).toBe("/home/ada/.gemini/skills");
    expect(folder("opencode")).toBe("/home/ada/.config/opencode/skills");
    expect(folder("amp")).toBe("/home/ada/.config/agents/skills");
  });
});

describe("resolveTargetPath", () => {
  it("follows the environment variables apps honour", () => {
    const moved: Place = {
      ...place,
      env: { CLAUDE_CONFIG_DIR: "/work/claude", XDG_CONFIG_HOME: "/work/config" },
    };
    expect(resolveTargetPath("$CLAUDE_HOME/skills", moved)).toBe(path.join("/work/claude", "skills"));
    expect(resolveTargetPath("$CONFIG/opencode/skills", moved)).toBe(path.join("/work/config", "opencode", "skills"));
  });

  it("skips a path under a variable with no fallback that isn't set", () => {
    expect(resolveTargetPath("$APPDATA/Zed", place)).toBeNull();
  });
});

describe("isInstalled", () => {
  it("is true when any of the app's markers exists", () => {
    const kilo = targetByFlag("kilo")!;
    expect(isInstalled(kilo, place, (f) => f === "/home/ada/.kilocode")).toBe(true);
    expect(isInstalled(kilo, place, () => false)).toBe(false);
  });
});

describe("targetFor", () => {
  it.each([
    ["Claude Code", "claude-code"],
    ["claude-code", "claude-code"],
    ["Cursor", "cursor"],
    ["Visual Studio Code", "github-copilot"],
    ["GitHub Copilot", "github-copilot"],
    ["Antigravity CLI", "antigravity-cli"],
    ["Antigravity", "antigravity"],
    ["Qoder CN", "qoder-cn"],
    ["codex-mcp-client", "codex"],
  ])("matches %s to %s", (clientName, id) => {
    expect(targetFor(clientName)?.id).toBe(id);
  });

  it("matches whole words only, so Copilot isn't Pi", () => {
    expect(targetFor("Copilot")?.id).toBe("github-copilot");
    expect(targetFor("Example Pipeline")).toBeNull();
  });

  it("knows nothing for no name, or an app it doesn't list", () => {
    expect(targetFor(null)).toBeNull();
    expect(targetFor("claude.ai")).toBeNull();
  });

  it("takes --claude for Claude Code", () => {
    expect(targetByFlag("claude")?.id).toBe("claude-code");
  });
});
