// varis skills add and varis skills update: put a Varis skill on your agents.
//
// Both buy what's needed and copy each agent's own bundle into the skills
// folder of the app it runs in, on this machine. One install route serves
// both (POST /v1/skills/{owner}/{name}/install): agents without the skill
// install it together, all charged or none, and agents with it move to the
// latest version, each charged by the update's tier as the owner allows.
//
//   add     picks from all your live agents in the owner
//   update  picks from those that already have the skill
//
// In order, as the CLI's rules want: every check and every question first,
// then the charge, then the files. The one question after the charge is a
// paid update, since only the server knows one is waiting.
//
// Each agent's copy carries its own fingerprint, so every agent gets its own
// bundle. A folder holds one copy of a skill: when two agents' apps share a
// folder, the developer picks whose copy goes there. An agent whose app
// isn't on this machine, such as one running on a server, still gets its
// install and fetches the files itself with get_skill.

import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { apiRequest, type ApiRequestFn } from "../lib/api.ts";
import type { Command } from "../lib/command.ts";
import { apiOrigin, type Env } from "../lib/constants.ts";
import {
  type CredentialsLocation,
  defaultLocation,
  readToken,
} from "../lib/credentials.ts";
import type { Output } from "../lib/output.ts";
import { chooseOwner, loadOwners } from "../lib/owners.ts";
import { type Choice, type Prompter, terminalPrompter } from "../lib/prompt.ts";
import {
  downloadBundle,
  existingCopy,
  placeSkill,
} from "../lib/skill-files.ts";
import {
  isInstalled,
  type Place,
  resolveTargetPath,
  SKILL_TARGETS,
  type SkillTarget,
  TARGET_FLAG_ALIASES,
  targetByFlag,
  targetFor,
} from "../lib/skill-targets.ts";
import { dim, failure, green, red, success, yellow } from "../lib/style.ts";
import { loginDeps, runLogin } from "./login.ts";

export type SkillsDeps = {
  env: Env;
  credentials: CredentialsLocation;
  request: ApiRequestFn;
  prompter: Prompter;
  /** For bundle downloads, which aren't API calls. */
  fetch: typeof fetch;
  /** This machine: its home folder, environment, and platform. */
  place: Place;
  /** Whether a file exists, for detecting installed apps. */
  exists?: (file: string) => boolean;
  /** Runs varis login. Returns its exit code. */
  signIn: (output: Output) => Promise<number>;
};

const defaultDeps = (): SkillsDeps => {
  const env = process.env;
  const credentials = defaultLocation();
  return {
    env,
    credentials,
    request: apiRequest,
    prompter: terminalPrompter(),
    fetch,
    place: { home: os.homedir(), env, platform: process.platform },
    signIn: (output) =>
      runLogin([], output, loginDeps({ env, credentials, request: apiRequest })),
  };
};

type Mode = "add" | "update";

type Agent = {
  id: string;
  name: string;
  client_name: string | null;
  created_at: string;
};

type Skill = {
  id: string;
  handle: string;
  name: string;
  description: string;
  publisher: string;
  price_usd: string;
  version: number;
};

type InstallResult = {
  agent_id: string;
  status: "installed" | "updated" | "up_to_date" | "update_declined" | "update_unpaid";
  version: number;
  fingerprint: string;
  charged_usd: string;
  notices: string[];
  funding_url?: string;
  awaiting_acceptance?: true;
  bundle: { url: string; sha256: string };
};

type InstallAnswer = {
  skill: { id: string; handle: string; name: string };
  charged_usd: string;
  agents: InstallResult[];
};

/** Where one chosen agent's files go on this machine, if anywhere. */
type FilePlan = {
  agent: Agent;
  target: SkillTarget | null;
  /** The app's skills folder, or null when no files are written for it. */
  folder: string | null;
  /** Why there are no files, when there aren't. */
  note?: string;
};

const HANDLE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
const SKILL_ID = /^var_skll_[0-9A-Za-z]{14}$/;

/** Every app flag: each skills.sh name, and --claude. */
const TARGET_FLAGS = [
  ...SKILL_TARGETS.map((t) => t.id),
  ...Object.keys(TARGET_FLAG_ALIASES),
];

type Flags = {
  mode: Mode;
  /** The skill as given: its owner/name handle, or its ID (var_skll_). */
  skillRef: string;
  owner?: string;
  all: boolean;
  yes: boolean;
  acceptPaidUpdate: boolean;
  targets: SkillTarget[];
};

function parseFlags(args: string[]): Flags | { error: string; usage?: true } {
  const [mode, ...rest] = args;
  if (mode !== "add" && mode !== "update") {
    return {
      error: mode === undefined
        ? "Say add or update, such as varis skills add ada/notes."
        : `Unknown subcommand: ${mode}. Use add or update.`,
      usage: true,
    };
  }
  try {
    const { values, positionals } = parseArgs({
      args: rest,
      options: {
        owner: { type: "string" },
        all: { type: "boolean", default: false },
        yes: { type: "boolean", short: "y", default: false },
        "accept-paid-update": { type: "boolean", default: false },
        ...Object.fromEntries(
          TARGET_FLAGS.map((flag) => [flag, { type: "boolean" as const, default: false }]),
        ),
      },
      strict: true,
      allowPositionals: true,
    });
    if (positionals.length !== 1) {
      return { error: "Give one skill, such as ada/notes.", usage: true };
    }
    // IDs keep their case; handles are lowercase.
    const typed = positionals[0]!;
    const skillRef = SKILL_ID.test(typed) ? typed : typed.toLowerCase();
    if (!SKILL_ID.test(skillRef) && !HANDLE.test(skillRef)) {
      return {
        error:
          `${typed} isn't a skill. Give its handle, owner/name such as ada/notes, or its ID (var_skll_).`,
      };
    }
    const flagged = new Map<string, SkillTarget>();
    const given = values as Record<string, unknown>;
    for (const flag of TARGET_FLAGS) {
      if (given[flag] === true) {
        const target = targetByFlag(flag)!;
        flagged.set(target.id, target);
      }
    }
    return {
      mode,
      skillRef,
      owner: values.owner as string | undefined,
      all: values.all === true,
      yes: values.yes === true,
      acceptPaidUpdate: values["accept-paid-update"] === true,
      targets: [...flagged.values()],
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), usage: true };
  }
}

export async function runSkills(
  args: string[],
  output: Output,
  deps: SkillsDeps = defaultDeps(),
): Promise<number> {
  const flags = parseFlags(args);
  if ("error" in flags) {
    output.err(`${flags.error}${flags.usage ? " Run varis skills --help." : ""}`);
    return 2;
  }
  if (flags.all && flags.targets.length > 0) {
    output.err("Use --all or app flags, not both. Run varis skills --help.");
    return 2;
  }

  // Signed in, then the owner whose agents get the skill.
  const token = await readToken(apiOrigin(deps.env), deps.credentials);
  if (token.status !== "signed_in") {
    output.err("You need to sign in first.");
    output.err("");
    const code = await deps.signIn(output);
    if (code !== 0) return code;
    output.err("");
  }
  const owners = await loadOwners(output, deps);
  if (owners === null) return 1;
  const owner = await chooseOwner(
    owners,
    { flag: flags.owner, question: "Which owner's agents get the skill?" },
    output,
    deps.prompter,
  );
  if (owner === null) return 1;

  const call = <T>(method: "GET" | "POST", route: `/v1/${string}`, body?: unknown) =>
    deps.request<T>(method, route, {
      auth: "device",
      owner: owner.id,
      body,
      env: deps.env,
      credentials: deps.credentials,
    });

  // The skill, and which of your agents have it.
  // An ID or a handle; the answer names the handle, which installs take.
  output.status(`Looking up ${flags.skillRef}…`);
  const found = await call<{ skill: Skill; installed_on?: string[] }>(
    "GET",
    `/v1/skills/${flags.skillRef}`,
  );
  if (!found.ok) {
    output.err(failure(output, found.error.message));
    return 1;
  }
  const skill = found.body.skill;
  const installedOn = new Set(found.body.installed_on ?? []);
  if (!HANDLE.test(skill.handle)) {
    output.err(failure(output, `Varis sent a skill handle the CLI can't use: ${skill.handle}.`));
    return 1;
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(skill.name)) {
    output.err(failure(output, `Varis sent a skill name the CLI can't use as a folder: ${skill.name}.`));
    return 1;
  }

  const listed = await call<{ agents: Agent[] }>("GET", "/v1/me/agents");
  if (!listed.ok) {
    output.err(failure(output, `Couldn't load your agents. ${listed.error.message}`));
    return 1;
  }
  const candidates = flags.mode === "update"
    ? listed.body.agents.filter((a) => installedOn.has(a.id))
    : listed.body.agents;
  if (candidates.length === 0) {
    output.err(
      failure(
        output,
        flags.mode === "update"
          ? `None of your agents in ${owner.name} has ${skill.handle}. Run varis skills add ${skill.handle}.`
          : `You have no agents in ${owner.name}. Connect an app to Varis, such as Claude Code through the Varis MCP server, then run this again.`,
      ),
    );
    return 1;
  }

  output.out(`${skill.handle}, version ${skill.version}, by ${skill.publisher}`);
  output.out(dim(output, skill.description));
  output.out("");

  // Every question, before anything is charged or written.
  const chosen = await chooseAgents(candidates, installedOn, flags, output, deps.prompter);
  if (chosen === null) return 1;

  const plans = await planFiles(chosen, skill, flags, output, deps);
  if (plans === null) return 1;

  const newAgents = chosen.filter((a) => !installedOn.has(a.id));
  const totalCredits = usdToCredits(skill.price_usd) * newAgents.length;
  if (!(await confirmCharge(chosen, newAgents, totalCredits, skill, flags, output, deps.prompter))) {
    return 1;
  }

  // The charge.
  output.status(
    flags.mode === "add" ? `Installing ${skill.handle}…` : `Updating ${skill.handle}…`,
  );
  const route = `/v1/skills/${skill.handle}/install` as const;
  const sent = await call<InstallAnswer>("POST", route, {
    agent_ids: chosen.map((a) => a.id),
    ...(flags.acceptPaidUpdate ? { accept_qualifying_update: true } : {}),
  });
  if (!sent.ok) {
    reportRefusal(sent.error, output);
    return 1;
  }
  const results = new Map(sent.body.agents.map((r) => [r.agent_id, r]));

  // A paid update waiting for consent: ask, then take it for those agents.
  const waiting = sent.body.agents.filter((r) => r.awaiting_acceptance);
  if (waiting.length > 0 && !flags.acceptPaidUpdate && deps.prompter.interactive) {
    const names = listOf(waiting.map((r) => agentName(chosen, r.agent_id)));
    const accept = await confirm(
      deps.prompter,
      `A paid update to ${skill.handle} is waiting for ${names}. It costs 10% of the install price for a qualifying update, or 20% for an overhaul. Take it?`,
    );
    if (accept) {
      const again = await call<InstallAnswer>("POST", route, {
        agent_ids: waiting.map((r) => r.agent_id),
        accept_qualifying_update: true,
      });
      if (!again.ok) {
        reportRefusal(again.error, output);
      } else {
        for (const r of again.body.agents) results.set(r.agent_id, r);
      }
    }
  }

  // The files, agent by agent.
  let failedWrites = 0;
  for (const plan of plans) {
    const result = results.get(plan.agent.id)!;
    const line = await deliverFiles(plan, result, skill, output, deps);
    if (line.failed) failedWrites++;
    output.out(line.text);
    for (const notice of noticesFor(result)) output.out(`    ${dim(output, notice)}`);
  }

  const charged = [...results.values()].reduce((sum, r) => sum + usdToCredits(r.charged_usd), 0);
  output.out("");
  if (failedWrites > 0) {
    output.err(
      failure(
        output,
        `${failedWrites === 1 ? "One copy wasn't" : `${failedWrites} copies weren't`} written. The ${
          failedWrites === 1 ? "install exists" : "installs exist"
        }, so running this again costs nothing.`,
      ),
    );
    return 1;
  }
  output.out(
    success(
      output,
      charged > 0 ? `Done. Charged $${creditsToUsd(charged)}.` : "Done. Nothing was charged.",
    ),
  );
  return 0;
}

/**
 * The agents to act on: all of them, the ones the app flags name, or the
 * developer's pick. Null after saying why, when that can't be settled.
 */
async function chooseAgents(
  candidates: Agent[],
  installedOn: Set<string>,
  flags: Flags,
  output: Output,
  prompter: Prompter,
): Promise<Agent[] | null> {
  if (flags.all) return candidates;

  if (flags.targets.length > 0) {
    const picked: Agent[] = [];
    for (const target of flags.targets) {
      const matches = candidates.filter((a) => agentTarget(a)?.id === target.id);
      if (matches.length === 1) {
        picked.push(matches[0]!);
        continue;
      }
      if (!prompter.interactive) {
        output.err(
          failure(
            output,
            matches.length === 0
              ? `None of your agents runs in ${target.name}. Choose agents on a terminal, or use --all.`
              : `Several of your agents run in ${target.name}. Choose one on a terminal.`,
          ),
        );
        return null;
      }
      const from = matches.length === 0 ? candidates : matches;
      const question = matches.length === 0
        ? `None of your agents runs in ${target.name}. Which agent should get it?`
        : `Several of your agents run in ${target.name}. Which one?`;
      const agent = await prompter.select(question, from.map((a) => agentChoice(a, installedOn)));
      if (agent === null) {
        output.err("Cancelled. Nothing was charged.");
        return null;
      }
      picked.push(agent);
    }
    return [...new Map(picked.map((a) => [a.id, a])).values()];
  }

  if (candidates.length === 1) return candidates;

  if (!prompter.interactive) {
    output.err(
      failure(
        output,
        "Choose the agents with --all, or with an app flag such as --claude-code. Run varis skills --help.",
      ),
    );
    return null;
  }
  const ALL = "all";
  const choice = await prompter.select<Agent | typeof ALL>(
    "Which agent should get it?",
    [
      {
        label: flags.mode === "add" ? "Install to all agents" : "Update all agents",
        value: ALL,
      },
      ...candidates.map((a) => agentChoice(a, installedOn)),
    ],
  );
  if (choice === null) {
    output.err("Cancelled. Nothing was charged.");
    return null;
  }
  return choice === ALL ? candidates : [choice];
}

/**
 * Where each agent's files go: its app's folder, when the app is on this
 * machine. Asks whose copy goes in a folder two agents share, and before
 * replacing a folder that isn't a Varis copy of this skill.
 */
async function planFiles(
  agents: Agent[],
  skill: Skill,
  flags: Flags,
  output: Output,
  deps: SkillsDeps,
): Promise<FilePlan[] | null> {
  const plans: FilePlan[] = agents.map((agent) => {
    const target = agentTarget(agent);
    if (!target) {
      return {
        agent,
        target,
        folder: null,
        note: "Its app isn't one the CLI knows, so it fetches the skill with get_skill.",
      };
    }
    const folder = resolveTargetPath(target.folder, deps.place);
    if (folder === null || !isInstalled(target, deps.place, deps.exists)) {
      return {
        agent,
        target,
        folder: null,
        note: `${target.name} isn't on this machine, so the agent fetches the skill with get_skill.`,
      };
    }
    return { agent, target, folder };
  });

  // A folder holds one copy: if two agents share one, whose goes there.
  const byFolder = new Map<string, FilePlan[]>();
  for (const plan of plans) {
    if (plan.folder) byFolder.set(plan.folder, [...(byFolder.get(plan.folder) ?? []), plan]);
  }
  for (const [folder, sharing] of byFolder) {
    if (sharing.length < 2) continue;
    let keeper = sharing[0]!;
    const shown = displayPath(folder, deps.place);
    if (deps.prompter.interactive && !flags.yes) {
      const picked = await deps.prompter.select(
        `${listOf(sharing.map((p) => p.agent.name))} share ${shown}, which holds one copy of a skill. Whose copy goes there?`,
        sharing.map((p) => ({ label: p.agent.name, hint: `(${p.agent.id})`, value: p })),
      );
      if (picked === null) {
        output.err("Cancelled. Nothing was charged.");
        return null;
      }
      keeper = picked;
    }
    for (const plan of sharing) {
      if (plan === keeper) continue;
      plan.folder = null;
      plan.note = `${shown} holds ${keeper.agent.name}'s copy.`;
    }
  }

  // Apps that also read another folder see a copy in each.
  const written = new Set(plans.flatMap((p) => (p.folder ? [p.folder] : [])));
  for (const plan of plans) {
    if (!plan.folder || !plan.target?.alsoReads) continue;
    for (const other of plan.target.alsoReads) {
      const resolved = resolveTargetPath(other, deps.place);
      if (resolved && resolved !== plan.folder && written.has(resolved)) {
        output.err(
          yellow(
            output,
            `${plan.target.name} also reads ${displayPath(resolved, deps.place)}, so it will see two copies of ${skill.name}.`,
          ),
        );
      }
    }
  }

  // A folder by that name that isn't a Varis copy of this skill.
  for (const plan of plans) {
    if (!plan.folder) continue;
    const skillFolder = path.join(plan.folder, skill.name);
    if ((await existingCopy(skillFolder, skill.id)) !== "other") continue;
    const shown = displayPath(skillFolder, deps.place);
    if (flags.yes) continue;
    if (!deps.prompter.interactive) {
      output.err(
        failure(output, `${shown} exists and isn't a Varis copy of ${skill.handle}. Run with --yes to replace it.`),
      );
      return null;
    }
    const replace = await confirm(
      deps.prompter,
      `${shown} exists and isn't a Varis copy of ${skill.handle}. Replace it?`,
    );
    if (replace === null) {
      output.err("Cancelled. Nothing was charged.");
      return null;
    }
    if (!replace) {
      plan.folder = null;
      plan.note = `${shown} was left as it was.`;
    }
  }
  return plans;
}

/** Shows the cost, and asks before charging. False when the answer is no. */
async function confirmCharge(
  chosen: Agent[],
  newAgents: Agent[],
  totalCredits: number,
  skill: Skill,
  flags: Flags,
  output: Output,
  prompter: Prompter,
): Promise<boolean> {
  const updating = chosen.filter((a) => !newAgents.includes(a));
  if (newAgents.length > 0) {
    output.out(
      totalCredits > 0
        ? `Installs on ${listOf(newAgents.map((a) => a.name))}: $${creditsToUsd(totalCredits)}${
          newAgents.length > 1 ? `, $${creditsToUsd(usdToCredits(skill.price_usd))} each` : ""
        }, Varis's fee included.`
        : `Installs on ${listOf(newAgents.map((a) => a.name))}, free.`,
    );
  }
  if (updating.length > 0) {
    output.out(
      `Brings ${listOf(updating.map((a) => a.name))} to the latest version. Most updates are free.`,
    );
  }
  output.out("");

  if (totalCredits === 0 || flags.yes) return true;
  if (!prompter.interactive) {
    output.err(failure(output, "This charges your balance. Run with --yes to go ahead."));
    return false;
  }
  const go = await confirm(prompter, `Charge $${creditsToUsd(totalCredits)}?`);
  if (!go) output.err("Cancelled. Nothing was charged.");
  return go === true;
}

/** Downloads and places one agent's copy, as one line of the report. */
async function deliverFiles(
  plan: FilePlan,
  result: InstallResult,
  skill: Skill,
  output: Output,
  deps: SkillsDeps,
): Promise<{ text: string; failed: boolean }> {
  const what = statusWords(result);
  const name = plan.agent.name;
  if (!plan.folder) {
    return { text: `${green(output, "✓")} ${name}: ${what}. ${dim(output, plan.note ?? "")}`, failed: false };
  }
  output.status(`Writing ${name}'s copy…`);
  try {
    const bytes = await downloadBundle(result.bundle, deps.fetch);
    const placed = await placeSkill(bytes, skill.name, plan.folder);
    return {
      text: `${green(output, "✓")} ${name}: ${what}, in ${displayPath(placed, deps.place)}.`,
      failed: false,
    };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return {
      text: `${red(output, "✗")} ${name}: ${what}, but its files weren't written: ${why}.`,
      failed: true,
    };
  }
}

function statusWords(r: InstallResult): string {
  switch (r.status) {
    case "installed":
      return `installed version ${r.version}`;
    case "updated":
      return `updated to version ${r.version}`;
    case "up_to_date":
      return `already on version ${r.version}, the latest`;
    default:
      return `kept version ${r.version}`;
  }
}

/** The server's notices, with the consent one worded for the CLI. */
function noticesFor(r: InstallResult): string[] {
  if (!r.awaiting_acceptance) return r.notices;
  return [
    "A paid update is waiting. Run this again with --accept-paid-update to take it.",
    ...r.notices.filter((n) => !n.includes("accept_qualifying_update")),
  ];
}

/** An install the server refused, with the top-up link when it's money. */
function reportRefusal(
  error: { message: string; code?: string; body?: unknown },
  output: Output,
): void {
  output.err(failure(output, `Nothing was charged. ${error.message}`));
  if (error.code !== "insufficient_funds") return;
  const details = (error.body as { error?: { shortfall_credits?: number; funding_url?: string } })?.error;
  if (details?.shortfall_credits) {
    output.err(`  Short by $${creditsToUsd(details.shortfall_credits)}.`);
  }
  if (details?.funding_url) output.err(`  Top up: ${details.funding_url}`);
}

/** An agent's app: from its client's registered name, else its own name. */
function agentTarget(agent: Agent): SkillTarget | null {
  return targetFor(agent.client_name) ?? targetFor(agent.name);
}

function agentChoice(agent: Agent, installedOn: Set<string>): Choice<Agent> {
  const app = agentTarget(agent)?.name ?? agent.client_name;
  const hints = [app, installedOn.has(agent.id) ? "has it" : null].filter(Boolean);
  return {
    label: agent.name,
    hint: hints.length > 0 ? `(${hints.join(", ")})` : undefined,
    value: agent,
  };
}

function agentName(agents: Agent[], id: string): string {
  return agents.find((a) => a.id === id)?.name ?? id;
}

async function confirm(prompter: Prompter, question: string): Promise<boolean | null> {
  return prompter.select(question, [
    { label: "Yes", value: true },
    { label: "No", value: false },
  ]);
}

/** "a", "a and b", "a, b, and c". */
function listOf(items: string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** A folder with the home folder as ~, as people write it. */
function displayPath(folder: string, place: Place): string {
  return folder === place.home || folder.startsWith(place.home + path.sep)
    ? `~${folder.slice(place.home.length)}`
    : folder;
}

/** A dollar amount as the API writes it ("1.0250"), in credits: $0.0001 each. */
export function usdToCredits(usd: string): number {
  const [whole = "0", fraction = ""] = usd.split(".");
  return Number(whole) * 10_000 + Number(fraction.padEnd(4, "0").slice(0, 4));
}

/** Credits as dollars: two decimals, or four when it falls between cents. */
export function creditsToUsd(credits: number): string {
  const whole = Math.floor(credits / 10_000);
  const fraction = String(credits % 10_000).padStart(4, "0");
  return fraction.endsWith("00") ? `${whole}.${fraction.slice(0, 2)}` : `${whole}.${fraction}`;
}

export const skills: Command = {
  name: "skills",
  summary: "Install a Varis skill on your agents, or update it",
  usage: `Usage: varis skills add <skill> [options]
       varis skills update <skill> [options]

  <skill> is the skill's handle, owner/name such as ada/notes, or its ID
  (var_skll_).

  add puts a skill on your agents, and update brings the agents that have it
  to the latest version. Each agent gets its own copy, in the skills folder
  of the app it runs in, when that app is on this machine. An agent whose app
  isn't here, such as one on a server, gets the skill with get_skill.

  New installs are charged together, or not at all. Updates are free unless
  the creator made a paid one.

  --owner <id>          The owner whose agents get the skill, if you belong
                        to several.
  --all                 Every agent, without asking.
  --claude-code, --cursor, --codex, --github-copilot, --gemini-cli, ...
                        The agent running in that app. --claude is short for
                        --claude-code. Every app skills.sh knows has a flag.
  --accept-paid-update  Take a paid update without asking.
  -y, --yes             Charge, and replace a folder that isn't Varis's,
                        without asking.`,
  run: (args, output) => runSkills(args, output),
};
