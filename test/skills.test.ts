import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { creditsToUsd, runSkills, type SkillsDeps, usdToCredits } from "../src/commands/skills.ts";
import type { ApiRequestFn, ApiResult, RequestOptions } from "../src/lib/api.ts";
import { VARIS_API_ORIGIN } from "../src/lib/constants.ts";
import { type CredentialsLocation, saveToken } from "../src/lib/credentials.ts";
import type { Output } from "../src/lib/output.ts";
import type { Choice, Prompter } from "../src/lib/prompt.ts";
import { tarGz } from "./helpers/tar-writer.ts";

const TOKEN = `var_dt_${"a".repeat(40)}`;
const OWNER = { id: "var_ownr_grace000000001", name: "Grace", role: "admin" };
const SKILL = {
  id: "var_skll_notes000000001",
  handle: "ada/notes",
  name: "notes",
  description: "Takes tidy notes.",
  publisher: "Ada",
  price_usd: "1.0250",
  version: 2,
  licence: "MIT",
  categories: [],
};
const LAPTOP = { id: "var_agnt_gracelaptop001", name: "Laptop", client_name: "Claude Code", created_at: "" };
const DESKTOP = { id: "var_agnt_gracedesktop01", name: "Desktop", client_name: "claude-code", created_at: "" };
const SERVER = { id: "var_agnt_graceserver001", name: "Server", client_name: null, created_at: "" };

let home: string;
let credentials: CredentialsLocation;

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "varis-cli-skills-"));
  credentials = { env: {}, platform: process.platform, home };
  await saveToken(VARIS_API_ORIGIN, TOKEN, credentials);
  // Claude Code is on this machine; nothing else is.
  await mkdir(path.join(home, ".claude"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** The bundle an agent gets: its own VARIS.md, naming the skill. */
function bundleFor(agentId: string) {
  const bytes = tarGz([
    { path: "notes/", type: "5" },
    { path: "notes/SKILL.md", bytes: "---\nname: notes\n---\n" },
    { path: "notes/VARIS.md", bytes: `Skill ${SKILL.id}, copy for ${agentId}.\n` },
    { path: "notes/run.sh", bytes: "#!/bin/sh\n", mode: 0o755 },
  ]);
  const url = `${VARIS_API_ORIGIN}/v1/skills/bundles/${agentId}`;
  return { bytes, link: { url, sha256: createHash("sha256").update(bytes).digest("hex") } };
}

type InstallCall = { agent_ids: string[]; accept_qualifying_update?: boolean };

/** A Varis that knows one skill and the given agents. */
function server(opts: {
  agents?: object[];
  installedOn?: string[];
  install?: (body: InstallCall) => ApiResult<unknown>;
} = {}) {
  const installs: InstallCall[] = [];
  const calls: { method: string; path: string; options: RequestOptions }[] = [];
  const installedOn = new Set(opts.installedOn ?? []);
  const request = (async (method, apiPath, options) => {
    calls.push({ method, path: apiPath, options });
    if (apiPath === "/v1/me/owners") return { ok: true, status: 200, body: { owners: [OWNER] } };
    if (apiPath === "/v1/me/agents") {
      return { ok: true, status: 200, body: { agents: opts.agents ?? [LAPTOP, SERVER] } };
    }
    if (apiPath === "/v1/skills/ada/notes") {
      return { ok: true, status: 200, body: { skill: SKILL, installed_on: [...installedOn] } };
    }
    if (apiPath === "/v1/skills/ada/notes/install") {
      const body = options.body as InstallCall;
      installs.push(body);
      if (opts.install) return opts.install(body);
      return installed(body.agent_ids, installedOn);
    }
    throw new Error(`unexpected ${method} ${apiPath}`);
  }) as ApiRequestFn;
  return { request, installs, calls };
}

function installed(agentIds: string[], had: Set<string>, extra: object = {}): ApiResult<unknown> {
  const agents = agentIds.map((id) => ({
    agent_id: id,
    status: had.has(id) ? "up_to_date" : "installed",
    version: 2,
    fingerprint: `var_fgpt_${id.slice(9)}`,
    charged_usd: had.has(id) ? "0.00" : "1.0250",
    notices: [],
    bundle: bundleFor(id).link,
    ...extra,
  }));
  const charged = agents.reduce((sum, a) => sum + usdToCredits(a.charged_usd), 0);
  return { ok: true, status: 200, body: { skill: SKILL, charged_usd: creditsToUsd(charged), agents } };
}

/** Serves each agent's bundle at its link. */
const bundles = (async (url: string | URL | Request) => {
  const agentId = String(url).split("/").pop()!;
  return new Response(new Uint8Array(bundleFor(agentId).bytes));
}) as typeof fetch;

/** Answers each question with the next of `answers`, given the question and choices. */
function scripted(answers: ((question: string, choices: Choice<unknown>[]) => unknown)[]) {
  const asked: string[] = [];
  const prompter: Prompter = {
    interactive: true,
    select: async (question, choices) => {
      asked.push(question);
      const answer = answers.shift();
      if (!answer) throw new Error(`unexpected question: ${question}`);
      return answer(question, choices as Choice<unknown>[]) as never;
    },
    input: async () => null,
  };
  return { prompter, asked };
}

const pick = (label: string) => (_q: string, choices: Choice<unknown>[]) => {
  const choice = choices.find((c) => c.label === label);
  if (!choice) throw new Error(`no choice ${label} in ${choices.map((c) => c.label)}`);
  return choice.value;
};

function setup(request: ApiRequestFn, overrides: Partial<SkillsDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const output: Output = { out: (t) => out.push(t), err: (t) => err.push(t), status: () => {}, styled: false };
  const deps: SkillsDeps = {
    env: {},
    credentials,
    request,
    prompter: { interactive: false, select: async () => null, input: async () => null },
    fetch: bundles,
    place: { home, env: {}, platform: "linux" },
    signIn: async () => 1,
    ...overrides,
  };
  return { deps, output, out, err };
}

const skillFolder = () => path.join(home, ".claude", "skills", "notes");

describe("varis skills add", () => {
  it("installs on every agent in one charge, and writes the copy for the app on this machine", async () => {
    const s = server();
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--all", "--yes"], t.output, t.deps)).toBe(0);

    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id, SERVER.id] }]);
    const call = s.calls.find((c) => c.path.endsWith("/install"))!;
    expect(call.options).toMatchObject({ auth: "device", owner: OWNER.id });

    expect(await readFile(path.join(skillFolder(), "VARIS.md"), "utf8")).toContain(LAPTOP.id);
    expect((await stat(path.join(skillFolder(), "run.sh"))).mode & 0o111).not.toBe(0);

    const report = t.out.join("\n");
    expect(report).toContain("Installs on Laptop and Server: $2.05, $1.0250 each");
    expect(report).toContain("Laptop: installed version 2, in ~/.claude/skills/notes.");
    expect(report).toContain("Server: installed version 2. Its app isn't one the CLI knows");
    expect(report).toContain("Done. Charged $2.05.");
  });

  it("asks before charging on a terminal, and charges nothing on a no", async () => {
    const s = server();
    const { prompter, asked } = scripted([pick("Install to all agents"), pick("No")]);
    const t = setup(s.request, { prompter });

    expect(await runSkills(["add", "ada/notes"], t.output, t.deps)).toBe(1);

    expect(asked).toEqual(["Which agent should get it?", "Charge $2.05?"]);
    expect(s.installs).toEqual([]);
    expect(t.err).toContain("Cancelled. Nothing was charged.");
  });

  it("won't charge without a terminal unless --yes says so", async () => {
    const s = server();
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--all"], t.output, t.deps)).toBe(1);

    expect(s.installs).toEqual([]);
    expect(t.err.join("\n")).toContain("Run with --yes to go ahead.");
  });

  it("picks the agent an app flag names", async () => {
    const s = server();
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--claude", "--yes"], t.output, t.deps)).toBe(0);

    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id] }]);
  });

  it("asks for an agent when an app flag matches none, and fails without a terminal", async () => {
    const s = server();
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--cursor"], t.output, t.deps)).toBe(1);

    expect(t.err.join("\n")).toContain("None of your agents runs in Cursor.");
    expect(s.installs).toEqual([]);
  });

  it("puts one copy in a folder two agents share, the one the developer picks", async () => {
    const s = server({ agents: [LAPTOP, DESKTOP] });
    const { prompter, asked } = scripted([pick("Install to all agents"), pick("Desktop"), pick("Yes")]);
    const t = setup(s.request, { prompter });

    expect(await runSkills(["add", "ada/notes"], t.output, t.deps)).toBe(0);

    expect(asked[1]).toBe(
      "Laptop and Desktop share ~/.claude/skills, which holds one copy of a skill. Whose copy goes there?",
    );
    expect(await readFile(path.join(skillFolder(), "VARIS.md"), "utf8")).toContain(DESKTOP.id);
    expect(t.out.join("\n")).toContain("Laptop: installed version 2. ~/.claude/skills holds Desktop's copy.");
  });

  it("warns when an app will see two copies, because it reads another app's folder too", async () => {
    await mkdir(path.join(home, ".cursor"));
    const cursor = { id: "var_agnt_gracecursor001", name: "Editor", client_name: "Cursor", created_at: "" };
    const s = server({ agents: [LAPTOP, cursor] });
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--all", "--yes"], t.output, t.deps)).toBe(0);

    expect(t.err).toContain("Cursor also reads ~/.claude/skills, so it will see two copies of notes.");
  });

  it("stops before charging when a folder by that name isn't a Varis copy", async () => {
    await mkdir(skillFolder(), { recursive: true });
    await writeFile(path.join(skillFolder(), "SKILL.md"), "mine");
    const s = server();
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--claude"], t.output, t.deps)).toBe(1);

    expect(s.installs).toEqual([]);
    expect(t.err.join("\n")).toContain("~/.claude/skills/notes exists and isn't a Varis copy of ada/notes.");
    expect(await readFile(path.join(skillFolder(), "SKILL.md"), "utf8")).toBe("mine");
  });

  it("keeps the folder when the developer says not to replace it, and still installs", async () => {
    await mkdir(skillFolder(), { recursive: true });
    await writeFile(path.join(skillFolder(), "SKILL.md"), "mine");
    const s = server({ agents: [LAPTOP] });
    const { prompter } = scripted([pick("No"), pick("Yes")]);
    const t = setup(s.request, { prompter });

    expect(await runSkills(["add", "ada/notes"], t.output, t.deps)).toBe(0);

    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id] }]);
    expect(await readFile(path.join(skillFolder(), "SKILL.md"), "utf8")).toBe("mine");
  });

  it("replaces an earlier Varis copy of the same skill without asking", async () => {
    await mkdir(skillFolder(), { recursive: true });
    await writeFile(path.join(skillFolder(), "VARIS.md"), `Skill ${SKILL.id}, old copy.`);
    await writeFile(path.join(skillFolder(), "gone.md"), "from version 1");
    const s = server({ agents: [LAPTOP] });
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--all", "--yes"], t.output, t.deps)).toBe(0);

    expect(await readFile(path.join(skillFolder(), "VARIS.md"), "utf8")).toContain(LAPTOP.id);
    await expect(stat(path.join(skillFolder(), "gone.md"))).rejects.toThrow();
  });

  it("says how short the balance is, with the top-up link, and writes nothing", async () => {
    const s = server({
      install: () => ({
        ok: false,
        error: {
          kind: "request",
          status: 402,
          code: "insufficient_funds",
          message: "The balance is too low to install this skill on these agents.",
          body: { error: { shortfall_credits: 15_000, funding_url: "https://usevaris.com/fund/t/abc" } },
        },
      }),
    });
    const t = setup(s.request);

    expect(await runSkills(["add", "ada/notes", "--all", "--yes"], t.output, t.deps)).toBe(1);

    expect(t.err).toEqual(expect.arrayContaining([
      "✗ Nothing was charged. The balance is too low to install this skill on these agents.",
      "  Short by $1.50.",
      "  Top up: https://usevaris.com/fund/t/abc",
    ]));
    await expect(stat(skillFolder())).rejects.toThrow();
  });

  it("reports a copy whose download doesn't match its checksum, and says a retry is free", async () => {
    const s = server({ agents: [LAPTOP] });
    const tampered = (async () => new Response("not the bundle")) as unknown as typeof fetch;
    const t = setup(s.request, { fetch: tampered });

    expect(await runSkills(["add", "ada/notes", "--all", "--yes"], t.output, t.deps)).toBe(1);

    expect(t.out.join("\n")).toContain("Laptop: installed version 2, but its files weren't written");
    expect(t.err.join("\n")).toContain("running this again costs nothing");
    await expect(stat(skillFolder())).rejects.toThrow();
  });

  it("takes a skill's ID, and installs by the handle Varis answers with", async () => {
    const s = server();
    const byId = (async (method, apiPath, options) =>
      apiPath === `/v1/skills/${SKILL.id}`
        ? s.request("GET", "/v1/skills/ada/notes", options)
        : s.request(method, apiPath, options)) as ApiRequestFn;
    const t = setup(byId);

    expect(await runSkills(["add", SKILL.id, "--claude", "--yes"], t.output, t.deps)).toBe(0);

    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id] }]);
    expect(s.calls.map((c) => c.path)).toContain("/v1/skills/ada/notes/install");
  });

  it("refuses something that's neither a handle nor an ID", async () => {
    const t = setup(server().request);
    expect(await runSkills(["add", "notes"], t.output, t.deps)).toBe(2);
    expect(t.err[0]).toContain("notes isn't a skill.");
  });
});

describe("varis skills update", () => {
  it("offers only the agents that have the skill", async () => {
    const s = server({ agents: [LAPTOP, SERVER, DESKTOP], installedOn: [LAPTOP.id, DESKTOP.id] });
    const offered: string[][] = [];
    const { prompter } = scripted([
      (_q, choices) => {
        offered.push(choices.map((c) => c.label));
        return choices[0]!.value;
      },
      pick("Laptop"),
    ]);
    const t = setup(s.request, { prompter });

    expect(await runSkills(["update", "ada/notes"], t.output, t.deps)).toBe(0);

    expect(offered).toEqual([["Update all agents", "Laptop", "Desktop"]]);
    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id, DESKTOP.id] }]);
    expect(t.out.join("\n")).toContain("Brings Laptop and Desktop to the latest version.");
  });

  it("says to add the skill when no agent has it", async () => {
    const t = setup(server().request);
    expect(await runSkills(["update", "ada/notes", "--all"], t.output, t.deps)).toBe(1);
    expect(t.err.join("\n")).toContain("Run varis skills add ada/notes.");
  });

  it("asks before taking a paid update, then takes it for those agents", async () => {
    let round = 0;
    const s = server({
      agents: [LAPTOP],
      installedOn: [LAPTOP.id],
      install: (body) => {
        round++;
        return round === 1
          ? installed(body.agent_ids, new Set(body.agent_ids), {
            status: "update_declined",
            version: 1,
            awaiting_acceptance: true,
            notices: ["A paid qualifying update is available. To accept it, ask again with accept_qualifying_update set to true."],
          })
          : installed(body.agent_ids, new Set(), { status: "updated", charged_usd: "0.1025" });
      },
    });
    const { prompter, asked } = scripted([pick("Yes")]);
    const t = setup(s.request, { prompter });

    expect(await runSkills(["update", "ada/notes"], t.output, t.deps)).toBe(0);

    expect(asked[0]).toMatch(/^A paid update to ada\/notes is waiting for Laptop\./);
    expect(s.installs).toEqual([
      { agent_ids: [LAPTOP.id] },
      { agent_ids: [LAPTOP.id], accept_qualifying_update: true },
    ]);
    expect(t.out.join("\n")).toContain("Laptop: updated to version 2");
  });

  it("names the flag for a paid update without a terminal", async () => {
    const s = server({
      agents: [LAPTOP],
      installedOn: [LAPTOP.id],
      install: (body) =>
        installed(body.agent_ids, new Set(body.agent_ids), {
          status: "update_declined",
          version: 1,
          awaiting_acceptance: true,
          notices: ["A paid qualifying update is available. To accept it, ask again with accept_qualifying_update set to true."],
        }),
    });
    const t = setup(s.request);

    expect(await runSkills(["update", "ada/notes", "--all"], t.output, t.deps)).toBe(0);

    const report = t.out.join("\n");
    expect(report).toContain("Laptop: kept version 1");
    expect(report).toContain("Run this again with --accept-paid-update to take it.");
    expect(report).not.toContain("accept_qualifying_update");
  });

  it("sends the consent up front with --accept-paid-update", async () => {
    const s = server({ agents: [LAPTOP], installedOn: [LAPTOP.id] });
    const t = setup(s.request);

    expect(await runSkills(["update", "ada/notes", "--all", "--accept-paid-update"], t.output, t.deps)).toBe(0);

    expect(s.installs).toEqual([{ agent_ids: [LAPTOP.id], accept_qualifying_update: true }]);
  });
});

describe("money", () => {
  it("reads the API's dollars into credits, and writes credits back as dollars", () => {
    expect(usdToCredits("1.0250")).toBe(10_250);
    expect(usdToCredits("2.05")).toBe(20_500);
    expect(usdToCredits("0")).toBe(0);
    expect(creditsToUsd(20_500)).toBe("2.05");
    expect(creditsToUsd(10_250)).toBe("1.0250");
    expect(creditsToUsd(0)).toBe("0.00");
  });
});
