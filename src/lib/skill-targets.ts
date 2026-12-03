// Where each AI app on this machine reads skills from, for varis skills add
// and varis skills update. The CLI copies a skill into
// <folder>/<skill name>/, real files and never a link, and only for an app
// it finds installed here.
//
// The apps, their user-wide folders, and how to tell each is installed are
// copied from Vercel's skills CLI (skills.sh), src/agents/definitions.ts at
// commit 48b26c6, as data instead of code. Apps with no user-wide folder or
// no way to detect one outside a project (Eve, PromptScript, Replit, and
// skills.sh's own Universal) are left out. OpenClaw always gets
// ~/.openclaw/skills, where skills.sh picks among its older folders.
//
// skills.sh is under this licence:
//
//   MIT License
//
//   Copyright (c) 2026 Vercel, Inc.
//
//   Permission is hereby granted, free of charge, to any person obtaining a
//   copy of this software and associated documentation files (the
//   "Software"), to deal in the Software without restriction, including
//   without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the
//   following conditions:
//
//   The above copyright notice and this permission notice shall be included
//   in all copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
//   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
//   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
//   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
//   USE OR OTHER DEALINGS IN THE SOFTWARE.

import { existsSync } from "node:fs";
import path from "node:path";

export type SkillTarget = {
  /** skills.sh's name for the app, and the CLI flag: --claude-code. */
  id: string;
  name: string;
  /**
   * The user-wide skills folder. "~" is the home folder; "$NAME" is a folder
   * an environment variable can move (see FOLDER_VARIABLES).
   */
  folder: string;
  /** The app is on this machine if any of these exists. */
  installedIf: string[];
  /** Other ways apps word their client name, matched as whole words. */
  aliases?: string[];
  /** Other folders the app also reads skills from, per its own docs. */
  alsoReads?: string[];
};

export const SKILL_TARGETS: readonly SkillTarget[] = [
  { id: "adal", name: "AdaL", folder: "~/.adal/skills", installedIf: ["~/.adal"] },
  { id: "aider-desk", name: "AiderDesk", folder: "~/.aider-desk/skills", installedIf: ["~/.aider-desk"] },
  { id: "amp", name: "Amp", folder: "$CONFIG/agents/skills", installedIf: ["$CONFIG/amp"], alsoReads: ["~/.agents/skills", "~/.claude/skills"] },
  { id: "antigravity", name: "Antigravity", folder: "~/.gemini/config/skills", installedIf: ["~/.gemini/antigravity"] },
  { id: "antigravity-cli", name: "Antigravity CLI", folder: "~/.gemini/config/skills", installedIf: ["~/.gemini/antigravity-cli"] },
  { id: "astrbot", name: "AstrBot", folder: "~/.astrbot/data/skills", installedIf: ["~/.astrbot"] },
  { id: "augment", name: "Augment", folder: "~/.augment/skills", installedIf: ["~/.augment"] },
  { id: "autohand-code", name: "Autohand Code CLI", folder: "$AUTOHAND_HOME/skills", installedIf: ["$AUTOHAND_HOME"] },
  { id: "bob", name: "IBM Bob", folder: "~/.bob/skills", installedIf: ["~/.bob"] },
  { id: "claude-code", name: "Claude Code", folder: "$CLAUDE_HOME/skills", installedIf: ["$CLAUDE_HOME"], aliases: ["claudecode"] },
  { id: "cline", name: "Cline", folder: "~/.agents/skills", installedIf: ["~/.cline"] },
  { id: "codearts-agent", name: "CodeArts Agent", folder: "~/.codeartsdoer/skills", installedIf: ["~/.codeartsdoer"] },
  { id: "codebuddy", name: "CodeBuddy", folder: "~/.codebuddy/skills", installedIf: ["~/.codebuddy"] },
  { id: "codemaker", name: "Codemaker", folder: "~/.codemaker/skills", installedIf: ["~/.codemaker"] },
  { id: "codestudio", name: "Code Studio", folder: "~/.codestudio/skills", installedIf: ["~/.codestudio"] },
  { id: "codex", name: "Codex", folder: "~/.agents/skills", installedIf: ["$CODEX_HOME", "/etc/codex"] },
  { id: "command-code", name: "Command Code", folder: "~/.commandcode/skills", installedIf: ["~/.commandcode"] },
  { id: "continue", name: "Continue", folder: "~/.continue/skills", installedIf: ["~/.continue"] },
  { id: "cortex", name: "Cortex Code", folder: "~/.snowflake/cortex/skills", installedIf: ["~/.snowflake/cortex"] },
  { id: "crush", name: "Crush", folder: "~/.config/crush/skills", installedIf: ["~/.config/crush"] },
  { id: "cursor", name: "Cursor", folder: "~/.cursor/skills", installedIf: ["~/.cursor"], alsoReads: ["~/.agents/skills", "~/.claude/skills", "~/.codex/skills"] },
  { id: "deepagents", name: "Deep Agents", folder: "~/.deepagents/agent/skills", installedIf: ["~/.deepagents"] },
  { id: "devin", name: "Devin for Terminal", folder: "$CONFIG/devin/skills", installedIf: ["$CONFIG/devin"] },
  { id: "dexto", name: "Dexto", folder: "~/.agents/skills", installedIf: ["~/.dexto"] },
  { id: "droid", name: "Droid", folder: "~/.factory/skills", installedIf: ["~/.factory"], aliases: ["factory"] },
  { id: "firebender", name: "Firebender", folder: "~/.firebender/skills", installedIf: ["~/.firebender"] },
  { id: "forgecode", name: "ForgeCode", folder: "~/.forge/skills", installedIf: ["~/.forge"] },
  { id: "fx", name: "fx", folder: "~/.agents/skills", installedIf: ["~/.fx"] },
  { id: "gemini-cli", name: "Gemini CLI", folder: "~/.gemini/skills", installedIf: ["~/.gemini"], aliases: ["gemini"] },
  { id: "github-copilot", name: "GitHub Copilot", folder: "~/.copilot/skills", installedIf: ["~/.copilot"], aliases: ["copilot", "visual studio code", "vs code", "vscode"], alsoReads: ["~/.agents/skills", "~/.claude/skills"] },
  { id: "goose", name: "Goose", folder: "$CONFIG/goose/skills", installedIf: ["$CONFIG/goose"] },
  { id: "grok", name: "Grok Build", folder: "$GROK_HOME/skills", installedIf: ["$GROK_HOME"] },
  { id: "hermes-agent", name: "Hermes Agent", folder: "$HERMES_HOME/skills", installedIf: ["$HERMES_HOME"] },
  { id: "iflow-cli", name: "iFlow CLI", folder: "~/.iflow/skills", installedIf: ["~/.iflow"] },
  { id: "inference-sh", name: "inference.sh", folder: "~/.inferencesh/skills", installedIf: ["~/.inferencesh"] },
  { id: "jazz", name: "Jazz", folder: "~/.jazz/skills", installedIf: ["~/.jazz"] },
  { id: "junie", name: "Junie", folder: "~/.junie/skills", installedIf: ["~/.junie"] },
  { id: "kilo", name: "Kilo Code", folder: "~/.kilo/skills", installedIf: ["~/.kilo", "~/.kilocode"] },
  { id: "kimchi", name: "Kimchi", folder: "~/.config/kimchi/harness/skills", installedIf: ["~/.config/kimchi"] },
  { id: "kimi-code-cli", name: "Kimi Code CLI", folder: "~/.agents/skills", installedIf: ["~/.kimi-code", "~/.kimi"] },
  { id: "kiro-cli", name: "Kiro CLI", folder: "~/.kiro/skills", installedIf: ["~/.kiro"], aliases: ["kiro"] },
  { id: "kode", name: "Kode", folder: "~/.kode/skills", installedIf: ["~/.kode"] },
  { id: "lingma", name: "Lingma", folder: "~/.lingma/skills", installedIf: ["~/.lingma"] },
  { id: "loaf", name: "Loaf", folder: "~/.agents/skills", installedIf: ["~/.loaf"] },
  { id: "mcpjam", name: "MCPJam", folder: "~/.mcpjam/skills", installedIf: ["~/.mcpjam"] },
  { id: "minimax-code", name: "MiniMax Code", folder: "~/.minimax/skills", installedIf: ["~/.minimax", "/Applications/MiniMax Code.app"] },
  { id: "mistral-vibe", name: "Mistral Vibe", folder: "$VIBE_HOME/skills", installedIf: ["$VIBE_HOME"] },
  { id: "moxby", name: "Moxby", folder: "~/.moxby/skills", installedIf: ["~/.moxby"] },
  { id: "mux", name: "Mux", folder: "~/.mux/skills", installedIf: ["~/.mux"] },
  { id: "neovate", name: "Neovate", folder: "~/.neovate/skills", installedIf: ["~/.neovate"] },
  { id: "ona", name: "Ona", folder: "~/.ona/skills", installedIf: ["~/.ona"] },
  { id: "openclaw", name: "OpenClaw", folder: "~/.openclaw/skills", installedIf: ["~/.openclaw", "~/.clawdbot", "~/.moltbot"] },
  { id: "opencode", name: "OpenCode", folder: "$CONFIG/opencode/skills", installedIf: ["$CONFIG/opencode"], alsoReads: ["~/.claude/skills", "~/.agents/skills"] },
  { id: "openhands", name: "OpenHands", folder: "~/.openhands/skills", installedIf: ["~/.openhands"] },
  { id: "pi", name: "Pi", folder: "~/.agents/skills", installedIf: ["~/.pi/agent"] },
  { id: "pochi", name: "Pochi", folder: "~/.pochi/skills", installedIf: ["~/.pochi"] },
  { id: "posit-assistant", name: "Posit Assistant", folder: "~/.posit/assistant/skills", installedIf: ["~/.posit/assistant", "~/.positai"] },
  { id: "qoder", name: "Qoder", folder: "~/.qoder/skills", installedIf: ["~/.qoder"] },
  { id: "qoder-cn", name: "Qoder CN", folder: "~/.qoder-cn/skills", installedIf: ["~/.qoder-cn"] },
  { id: "qwen-code", name: "Qwen Code", folder: "~/.qwen/skills", installedIf: ["~/.qwen"], aliases: ["qwen"] },
  { id: "reasonix", name: "Reasonix", folder: "$REASONIX_HOME/skills", installedIf: ["$REASONIX_HOME"] },
  { id: "roo", name: "Roo Code", folder: "~/.roo/skills", installedIf: ["~/.roo"] },
  { id: "rovodev", name: "Rovo Dev", folder: "~/.rovodev/skills", installedIf: ["~/.rovodev"] },
  { id: "sarvam-code", name: "Sarvam Code", folder: "~/.agents/skills", installedIf: ["$SARVAM_HOME"] },
  { id: "tabnine-cli", name: "Tabnine CLI", folder: "~/.tabnine/agent/skills", installedIf: ["~/.tabnine"] },
  { id: "terramind", name: "Terramind", folder: "~/.terramind/skills", installedIf: ["~/.terramind"] },
  { id: "tinycloud", name: "Tinycloud", folder: "~/.tinycloud/skills", installedIf: ["~/.tinycloud"] },
  { id: "trae", name: "Trae", folder: "~/.trae/skills", installedIf: ["~/.trae"] },
  { id: "trae-cn", name: "Trae CN", folder: "~/.trae-cn/skills", installedIf: ["~/.trae-cn"] },
  { id: "warp", name: "Warp", folder: "~/.agents/skills", installedIf: ["~/.warp"] },
  { id: "windsurf", name: "Windsurf", folder: "~/.codeium/windsurf/skills", installedIf: ["~/.codeium/windsurf"] },
  { id: "zcode", name: "ZCode", folder: "~/.zcode/skills", installedIf: ["~/.zcode", "/Applications/ZCode.app"] },
  { id: "zed", name: "Zed", folder: "~/.agents/skills", installedIf: ["$CONFIG/zed", "$APPDATA/Zed", "$FLATPAK_XDG_CONFIG_HOME/zed"] },
  { id: "zencoder", name: "Zencoder", folder: "~/.zencoder/skills", installedIf: ["~/.zencoder"] },
  { id: "zenflow", name: "Zenflow", folder: "~/.zencoder/skills", installedIf: ["~/.zencoder"] },
];

/** --claude, as people say it, for Claude Code. */
export const TARGET_FLAG_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude-code",
};

export type Place = {
  home: string;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
};

/**
 * The folders apps let you move with an environment variable, and where each
 * is otherwise. Null means there's no fallback, so a path under it is skipped.
 */
const FOLDER_VARIABLES: Record<
  string,
  (place: Place) => string | null
> = {
  CONFIG: (p) => p.env.XDG_CONFIG_HOME?.trim() || path.join(p.home, ".config"),
  CLAUDE_HOME: (p) => p.env.CLAUDE_CONFIG_DIR?.trim() || path.join(p.home, ".claude"),
  CODEX_HOME: (p) => p.env.CODEX_HOME?.trim() || path.join(p.home, ".codex"),
  VIBE_HOME: (p) => p.env.VIBE_HOME?.trim() || path.join(p.home, ".vibe"),
  HERMES_HOME: (p) => p.env.HERMES_HOME?.trim() || path.join(p.home, ".hermes"),
  AUTOHAND_HOME: (p) => p.env.AUTOHAND_HOME?.trim() || path.join(p.home, ".autohand"),
  GROK_HOME: (p) => p.env.GROK_HOME?.trim() || path.join(p.home, ".grok"),
  SARVAM_HOME: (p) => p.env.SARVAM_HOME?.trim() || path.join(p.home, ".sarvam"),
  REASONIX_HOME: (p) =>
    p.env.REASONIX_HOME?.trim() ||
    (p.platform === "win32"
      ? path.join(p.env.APPDATA?.trim() || path.join(p.home, "AppData", "Roaming"), "reasonix")
      : path.join(p.home, ".reasonix")),
  APPDATA: (p) => p.env.APPDATA?.trim() || null,
  FLATPAK_XDG_CONFIG_HOME: (p) => p.env.FLATPAK_XDG_CONFIG_HOME?.trim() || null,
};

/** A target path on this machine, or null when its variable isn't set. */
export function resolveTargetPath(pattern: string, place: Place): string | null {
  const [first, ...rest] = pattern.split("/");
  let base: string | null;
  if (first === "~") base = place.home;
  else if (first!.startsWith("$")) base = FOLDER_VARIABLES[first!.slice(1)]?.(place) ?? null;
  else return pattern;
  return base === null ? null : path.join(base, ...rest);
}

/** True when the app is installed on this machine. */
export function isInstalled(
  target: SkillTarget,
  place: Place,
  exists: (file: string) => boolean = existsSync,
): boolean {
  return target.installedIf.some((pattern) => {
    const file = resolveTargetPath(pattern, place);
    return file !== null && exists(file);
  });
}

/** Lowercase words, so "Claude Code", "claude-code", and "claude_code" agree. */
function words(text: string): string {
  return ` ${text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(" ")} `;
}

/**
 * The app a client name belongs to, such as an agent's registered OAuth
 * client name, or null for one Varis doesn't know. Names match as whole
 * words, and the longest match wins, so "Antigravity CLI" isn't
 * Antigravity, and "Copilot" isn't Pi.
 */
export function targetFor(clientName: string | null): SkillTarget | null {
  if (!clientName) return null;
  const client = words(clientName);
  let best: { target: SkillTarget; length: number } | null = null;
  for (const target of SKILL_TARGETS) {
    for (const key of [target.id, target.name, ...(target.aliases ?? [])]) {
      const k = words(key);
      if (k.trim() !== "" && client.includes(k) && (!best || k.length > best.length)) {
        best = { target, length: k.length };
      }
    }
  }
  return best?.target ?? null;
}

/** The target a --flag names, through its alias if it has one. */
export function targetByFlag(flag: string): SkillTarget | null {
  const id = TARGET_FLAG_ALIASES[flag] ?? flag;
  return SKILL_TARGETS.find((t) => t.id === id) ?? null;
}
