// The owners this sign-in acts for, and choosing one. Shared by varis init,
// which connects a project to an owner, and varis skills, which installs on
// an owner's agents.

import type { ApiRequestFn } from "./api.ts";
import type { Env } from "./constants.ts";
import type { CredentialsLocation } from "./credentials.ts";
import type { Output } from "./output.ts";
import type { Prompter } from "./prompt.ts";
import { dim, failure } from "./style.ts";

export type Owner = { id: string; name: string; role: string };

/** An owner as the CLI prints it: its name, then its ID, since names repeat. */
export const ownerLabel = (output: Output, owner: Owner) =>
  `${owner.name} ${dim(output, `(${owner.id})`)}`;

/**
 * Every owner the signed-in user belongs to, or null after saying why there
 * are none to choose from.
 */
export async function loadOwners(
  output: Output,
  deps: { request: ApiRequestFn; env: Env; credentials: CredentialsLocation },
): Promise<Owner[] | null> {
  const listed = await deps.request<{ owners: Owner[] }>("GET", "/v1/me/owners", {
    auth: "device",
    env: deps.env,
    credentials: deps.credentials,
  });
  if (!listed.ok) {
    output.err(failure(output, `Couldn't load your owners. ${listed.error.message}`));
    return null;
  }
  if (listed.body.owners.length === 0) {
    output.err(failure(output, "Your account doesn't belong to any owner yet."));
    return null;
  }
  return listed.body.owners;
}

/**
 * The owner to act for: the one --owner names, the only one, the one the
 * developer picks on a terminal, or `current` (such as varis.json's) without
 * one. Null after saying why, when none of those settles it.
 */
export async function chooseOwner(
  owners: Owner[],
  choice: { flag?: string; current?: string; question: string },
  output: Output,
  prompter: Prompter,
): Promise<Owner | null> {
  const listOwners = () => {
    for (const o of owners) output.err(`  ${ownerLabel(output, o)}`);
  };

  if (choice.flag !== undefined) {
    const match = owners.find((o) => o.id === choice.flag);
    if (!match) {
      output.err(
        failure(output, `You don't belong to an owner with the ID ${choice.flag}. Yours:`),
      );
      listOwners();
      return null;
    }
    return match;
  }

  if (owners.length === 1) return owners[0]!;

  if (prompter.interactive) {
    const current = owners.findIndex((o) => o.id === choice.current);
    const chosen = await prompter.select(
      choice.question,
      owners.map((o) => ({ label: o.name, hint: `(${o.id})`, value: o })),
      current === -1 ? 0 : current,
    );
    if (chosen === null) {
      output.err("Cancelled. Nothing was changed.");
      return null;
    }
    return chosen;
  }

  const current = owners.find((o) => o.id === choice.current);
  if (current) return current;

  output.err(
    failure(output, "You belong to several owners. Choose one with --owner <id>:"),
  );
  listOwners();
  return null;
}
