import { recommendModelCapacity, type ModelCapacityOptionLike, type ModelCapacityTier } from './modelCapacity';

export type CliAssignment = { name: string; cli: string; model?: string };
export type TeamCliChange = {
  slotId: string;
  from?: string;
  cli: string;
  model?: string;
  assistantId?: string;
  providerId?: string;
};

export type AdminRequest = {
  assignments?: CliAssignment[];
  teamName?: string;
  cli?: string;
  nextCli?: string;
  model?: string;
  mode?: string;
  self?: boolean;
  task?: string;
  review?: boolean;
  teamEditor?: 'retry' | 'open';
  proposal?: string;
  persist?: boolean;
};

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Recognize assignment lines without treating arbitrary chat text as a command. */
export function parseTeamAssignment(line: string) {
  const match = line
    .replace(/[*`]/g, '')
    .trim()
    .match(/^(?:[-•] )?(.+?)\s*(?:→|->)\s*([^·]+?)\s*·\s*([\w./:+-]+)$/);
  if (!match) return undefined;
  return { name: match[1].trim().toLowerCase(), runtime: match[2].trim().toLowerCase(), model: match[3] };
}

/** Skip intervening status messages and keep a single proposal for review. */
export function isTeamProposal(text: string): boolean {
  return text.includes('·') && text.split(/\r?\n/).some(parseTeamAssignment);
}

/** Check before loading history for a leader turn. */
export const isShortRetry = (input: string) => /^(?:please )?(?:retry|try again)[.!]?$/i.test(input.trim());

/** A short retry belongs to the editor only after an explicit missing-tool reply. */
export function isTeamConfigRetry(input: string, lastReply: string): boolean {
  return (
    isShortRetry(input) &&
    /\baionui-org\b/i.test(lastReply) &&
    /\b(?:clis?|models?|get_team_capacity|update_team_config)\b/i.test(lastReply) &&
    /\b(?:not (?:available|loaded|attached)|unavailable|missing|attach|restart)\b/i.test(lastReply)
  );
}

/** Parse explicit commands only. Each exception must resolve to one teammate before any write. */
export function parseCliAssignments(input: string): AdminRequest | undefined {
  const command = input
    .trim()
    .replace(/^please\s+/i, '')
    .replace(/[.!]$/, '');
  if (/[?\n]|\b(?:not|never|preview|unless|if|before|after|instead|without|don't|excluding|except)\b/i.test(command))
    return undefined;
  const scope = command.match(/^in (?:team )?([^,]+),\s*(.+)$/i);
  const text = scope?.[2] ?? command;
  const assignments: CliAssignment[] = [];
  for (const part of text.split(/\s*;\s*|\s+and\s+(?=(?:for|assign|switch|change|set)\s)/i)) {
    const direct =
      part.match(
        /^(?:change|set|switch|update) (?:the )?cli (?:of|for) (.+?) to ([\w-]+)(?: cli)?(?: (?:with |using )?model ([\w./:+-]+))?$/i
      ) ??
      part.match(
        /^(?:change|set|switch) (.+?)(?:'s)? cli to ([\w-]+)(?: cli)?(?: (?:with |using )?model ([\w./:+-]+))?$/i
      ) ??
      part.match(/^for (.+?) assign ([\w-]+) cli(?: (?:with |using )?model ([\w./:+-]+))?$/i);
    const reverse = part.match(/^assign ([\w-]+) cli to (.+?)(?: (?:with |using )?model ([\w./:+-]+))?$/i);
    if (!direct && !reverse) return undefined;
    const name = (direct?.[1] ?? reverse![2]).trim().toLowerCase();
    if (
      /^(?:your|my|our|the|all|every|team ?mates?|team members?|(?:all|every) [\w-]+)$/.test(name) &&
      name !== 'all teammates'
    )
      return undefined;
    const cli = (direct?.[2] ?? reverse![1]).toLowerCase();
    assignments.push({ name, cli, model: direct?.[3] ?? reverse?.[3] });
  }
  return { assignments, teamName: scope?.[1].trim() };
}

/** Require a single exact match for every named exception and never target a leader. */
export function planCliAssignments(
  members: import('@/common/types/team/teamTypes').TeamAssistant[],
  assignments: CliAssignment[]
) {
  const workers = members.filter((m) => m.role === 'teammate');
  const all = assignments.filter((a) => a.name === 'all teammates');
  if (all.length > 1 || !workers.length) return undefined;
  const named = new Map<string, CliAssignment>();
  for (const a of assignments) {
    if (a.name === 'all teammates') continue;
    const matches = workers.filter((m) => m.assistant_name.trim().toLowerCase() === a.name);
    if (matches.length !== 1 || named.has(matches[0].slot_id)) return undefined;
    named.set(matches[0].slot_id, a);
  }
  return workers.flatMap((member) => {
    const assignment = named.get(member.slot_id) ?? all[0];
    return assignment ? [{ member, assignment }] : [];
  });
}

/** Only complete, affirmative configuration commands may produce writes. */
export function parseTeamAdmin(input: string): AdminRequest | undefined {
  if (
    input.trim().endsWith('?') &&
    /^(?:please )?(?:enable|disable|set|switch|change|restore) .*\b(?:models?|cli|yolo|permissions)\b/i.test(
      input.trim()
    )
  )
    return { review: true };
  const text = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .replace(/^please /, '');
  if (
    /^(?:list|show|name)(?: me)? (?:all |my |the )?(?:team members|teammates|team roster)(?: and their (?:models|clis|cli\/model))?$/.test(
      text
    )
  )
    return {};
  if (
    !input.trim().endsWith('?') &&
    /^save (?:the )?current (?:cli and model|model and cli) (?:assignments )?for all teammates permanently$/.test(text)
  )
    return { persist: true };
  if (/^(?:enable|set) yolo (?:for|on) (?:everyone|all teammates|the whole team)$/.test(text)) return { mode: 'yolo' };
  if (/^(?:disable yolo|restore default permissions) for (?:everyone|all teammates)$/.test(text))
    return { mode: 'default' };
  const assignments = parseCliAssignments(input);
  if (assignments) return assignments;
  const editTeam = text.match(
    /^(?:you )?(?:(try again|retry)(?: to)? )?(?:change|switch|set|update) (?:the )?(?:clis? (?:and|&) models?|models? (?:and|&) clis?|cli\/model) (?:of|for) (?:(?:all|our|my|the) )*(?:team ?mates|team members)$/
  );
  if (editTeam) return { review: true, teamEditor: editTeam[1] ? 'retry' : 'open' };
  const named = input
    .trim()
    .match(
      /^(?:please )?(?:change|switch|set|update) (?:the )?cli and model (?:of|for) ([^\r\n]+?) to ([\w -]+?) (?:with |using )?(?:model )?([\w./:+-]+)$/i
    );
  if (named) return { review: true, teamEditor: 'open', proposal: named[1] + ' → ' + named[2] + ' · ' + named[3] };
  const switchCli = text.match(
    /^(?:set|switch|change) (your cli|(?:all|every) ([\w-]+) (?:cli|teammates?)) to ([\w-]+)(?: cli)? (?:with |using )?(?:model )?([\w./:+-]+(?: (?:medium|high|low))?)$/
  );
  if (switchCli && !/^(?:helium|gemini-helium)$/.test(switchCli[3]))
    return { self: switchCli[1] === 'your cli', cli: switchCli[2], nextCli: switchCli[3], model: switchCli[4] };
  // Mixed scopes and CLI-only requests need roster and model selection before applying.
  if (
    /^(?:assign|set|switch|change|update)\b/.test(text) &&
    /\bclis?\b/.test(text) &&
    /\b(?:team ?mates?|team members?)\b/.test(text) &&
    !/\b(?:implement|code|build|test|fix|files?|app|script|documentation)\b/.test(text) &&
    (!/\b(?:models?|cli\/model)\b/.test(text) || text.startsWith('assign '))
  )
    return { review: true, teamEditor: 'open' };
  const all = text.match(
    /^(?:set|change|switch) (?:the )?(?:model (?:of|for) all teammates|all teammates|all teammate models) to ([\w./:+-]+(?: (?:low|medium|high))?)$/
  );
  if (all) return { cli: '*', model: all[1] };
  const match = text.match(
    /^(?:change|switch|set) (?:the )?(?:model (?:of|for) (?:every|all) ([\w-]+)(?: cli)?(?: teammates?)?|(?:every|all) ([\w-]+)(?: cli(?: models?)?| models?)|((?:your|my) model)) to ([\w./:+-]+(?: (?:low|medium|high|mini|pro|xhigh))?)(?:\. (.+))?$/
  );
  if (match) {
    const [, first, second, self, model, rest] = match;
    // Mixed requests can add cost/quality analysis, but never broaden the explicit write.
    if (
      rest &&
      !rest
        .split(/[.!?]+ */)
        .every(
          (sentence) =>
            /^(?:also )?(?:check|recommend|suggest|name|list|tell|show|compare|let'?s change) /.test(sentence) &&
            /\b(?:cost|models?|teammates?|quality|cli)\b/.test(sentence) &&
            !/\b(?:not|never|except|unless|exclude|excluding|instead|only|skip|avoid|don't|stop|cancel|before|after|if|preview|wait|without changing|code|files?|implement|build)\b/.test(
              sentence
            )
        )
    )
      return undefined;
    return { cli: first ?? second, model, self: Boolean(self) };
  }
  if (/^(?:change|switch|set) (?:your|my) cli to [\w-]+$/.test(text)) return { review: true, self: true };
  const review = text.match(
    /^(?:recommend|suggest|optimize|optimise|show|compare|list|check) (?:the |all |best |low.cost |recommended |team |teammate |cheaper |available |cli\/)*(?:models?|model assignments|model costs|team cost|team capacity|clis)(?: for (?:all )?(?:teammates|team members|my team))?(?: for (.+))?$/
  );
  if (review) return { task: review[1] };
  if (/^(?:optimi[sz]e|reduce|lower|save) (?:the |my )?(?:team |teammate |model )?(?:costs?|token usage)$/.test(text))
    return {};
  if (
    /^(?:change|switch|set|assign|update) (?:the )?(?:(?:models?|cli) (?:of|for) (?:all|every)|(?:all|every) [\w-]+ (?:models?|cli))\b/.test(
      text
    ) &&
    !/\b(?:implement|code|build|test|fix|files?)\b/.test(text)
  )
    return { review: true };
  if (
    /^(?:change|switch|set|assign|update) (?:the )?(?:cli\/model|cli|model|models|clis) (?:of|for|to) (?:all |every |my |the )?(?:teammates?|team members?|team)\b/.test(
      text
    ) &&
    !/\b(?:code|implement|fix|file|app|build)\b/.test(text)
  )
    return { review: true };
  return undefined;
}

export type CatalogEntry = ModelCapacityOptionLike & {
  tier?: ModelCapacityTier;
  inputCost?: number;
  outputCost?: number;
  quotaRemaining?: number;
  local?: boolean;
  reliable?: boolean;
  reliability?: number;
  tools?: boolean;
  coding?: boolean;
  context?: number;
};

export type AdminMember = {
  slot_id: string;
  assistant_name: string;
  assistant_backend: string;
  role: string;
  model?: string;
  conversation_id: string;
};

/** Use availability and capability evidence first. Never infer price from a model name. */
export function recommendForTask(member: AdminMember, catalog: CatalogEntry[], task = '', failedValidation = false) {
  const role = {
    name: member.assistant_name,
    roleLabel: member.role,
    isLeader: member.role === 'leader',
    task,
    failedValidation,
  };
  const { tier } = recommendModelCapacity(role);
  const price = (m: CatalogEntry) =>
    m.inputCost !== undefined && m.outputCost !== undefined ? m.inputCost + m.outputCost : Infinity;
  const family = (model: string) => model.replace(/[-_. ](?:xhigh|high|medium|low)$/i, '');
  const sameFamily = (m: CatalogEntry) => !!member.model && family(m.value) === family(member.model);
  const eligible = catalog
    .filter(
      (m) =>
        (m.quotaRemaining === undefined || m.quotaRemaining > 0) &&
        m.reliable !== false &&
        m.tools !== false &&
        (!/developer|engineer|code|programmer/i.test(role.name) || m.coding !== false) &&
        (m.context === undefined || m.context >= task.length) &&
        (m.tier
          ? m.tier === tier
          : recommendModelCapacity({ ...role, availableModels: [m] }).suggestedModels.length > 0)
    )
    .toSorted(
      (a, b) =>
        Number((a.quotaRemaining ?? 100) < 10) - Number((b.quotaRemaining ?? 100) < 10) ||
        (b.reliability ?? 2 / 3) - (a.reliability ?? 2 / 3) ||
        (Number.isFinite(price(a)) && Number.isFinite(price(b)) ? price(a) - price(b) : 0) ||
        Number(sameFamily(b)) - Number(sameFamily(a)) ||
        (a.quotaRemaining !== undefined && b.quotaRemaining !== undefined ? b.quotaRemaining - a.quotaRemaining : 0) ||
        price(a) - price(b) ||
        Number(!!b.local) - Number(!!a.local)
    );
  return {
    tier,
    matched: eligible.length > 0,
    suggestion: eligible[0]?.value ?? (!catalog.length ? member.model : undefined),
  };
}

/** Resolve exact IDs and labels, including the CLI-specific Helium shorthand. */
export function resolveTeamModel(cli: string, requested: string, options: CatalogEntry[]) {
  const key = normalize(requested);
  const helium =
    cli === 'antigravity' && /^(?:gemini )?helium (low|medium|high)$/.test(key)
      ? 'gemini-' + key.replace(/^gemini /, '').replace(' ', '-')
      : undefined;
  const matches = options.filter(
    (o) => normalize(o.value) === key || normalize(o.label ?? '') === key || o.value === helium
  );
  return matches.length === 1 ? matches[0].value : !options.length ? helium : undefined;
}

/** Read only the standard CLI's per-family remaining percentages, ignoring account details. */
export function parseAgyUsage(text: string) {
  const result: Array<{ family: string; windowMinutes: number; remainingPercent: number }> = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line
      .trim()
      .match(
        /^(Gemini Models|Claude and GPT models)\s+(Weekly|Five Hour) Limit Remaining\s+(\d+(?:\.\d+)?)%(?:\s+|$)/i
      );
    if (match && Number(match[3]) <= 100)
      result.push({
        family: /^gemini/i.test(match[1]) ? 'gemini' : 'claude-gpt',
        windowMinutes: /weekly/i.test(match[2]) ? 10080 : 300,
        remainingPercent: Number(match[3]),
      });
  }
  return result;
}

export function familyQuota(model: string, windows: ReturnType<typeof parseAgyUsage>) {
  const family = /^gemini/i.test(model) ? 'gemini' : /^(claude|gpt)/i.test(model) ? 'claude-gpt' : undefined;
  const values = windows.filter((w) => w.family === family).map((w) => w.remainingPercent);
  return values.length ? Math.min(...values) : undefined;
}
