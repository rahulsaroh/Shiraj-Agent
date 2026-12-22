import type { AcpConfigOptionDto, GetConfigOptionsResponse } from '@/common/types/platform/acpTypes';
import type {
  AcpConfigOptionBlocker,
  AcpConfigOptionSetter,
  AcpConfigOptionsPort,
} from '@/renderer/hooks/agent/useAcpConfigOptions';

// Only a newly provisioned team has a launch action. Reopening history must
// never overwrite a later model switch made in the chat itself.
const launching = new Map<string, Promise<void>>();
/** A session-ready event can arrive before its model checks complete. */
export function hasLaunchModels(teamId: string): boolean {
  return launching.has(teamId) || launchActions.has(teamId);
}
const launchActions = new Map<string, () => Promise<void>>();

/** Register the model checks to run once the new team's member runtimes exist. */
export function onTeamModelsReady(teamId: string, apply: () => Promise<void>): void {
  launchActions.set(teamId, apply);
}

/** Consume a pending launch once, even when multiple panes ensure the same team. */
export async function applyLaunchModels(teamId: string): Promise<void> {
  const apply = launchActions.get(teamId);
  if (!apply) return launching.get(teamId);
  launchActions.delete(teamId);
  const promise = Promise.resolve()
    .then(apply)
    .finally(() => launching.delete(teamId));
  launching.set(teamId, promise);
  await promise;
}

type TeamConfigOptionsLoad = (conversation_id: string) => Promise<AcpConfigOptionDto[] | null>;

/**
 * A team member's config-options port. Reads and writes go through the team API
 * so the team service can apply its own gating — and persist a model switch onto
 * the member's roster entry — instead of the per-conversation endpoint.
 *
 * `warmup` is team-specific and deliberately NOT part of the shared port: it
 * brings the whole team session up, which callers reading a single member's
 * options do not want.
 */
export type TeamConfigOptionsPort = AcpConfigOptionsPort & {
  load: TeamConfigOptionsLoad;
  warmup: () => Promise<void>;
};

type CreateTeamConfigOptionsPortArgs = {
  team_id: string;
  warmupSession: () => Promise<void>;
  getConfigOptions: (team_id: string, conversation_id: string) => Promise<GetConfigOptionsResponse>;
  setConfigOption?: AcpConfigOptionSetter;
  isConfigOptionBlocked?: AcpConfigOptionBlocker;
};

export function createTeamConfigOptionsPort({
  team_id,
  warmupSession,
  getConfigOptions,
  setConfigOption,
  isConfigOptionBlocked,
}: CreateTeamConfigOptionsPortArgs): TeamConfigOptionsPort {
  let warmupPromise: Promise<void> | null = null;

  const warmup = () => {
    if (!warmupPromise) {
      warmupPromise = warmupSession().catch((error) => {
        warmupPromise = null;
        throw error;
      });
    }
    return warmupPromise;
  };

  const load: TeamConfigOptionsLoad = async (conversation_id: string) => {
    const response = await getConfigOptions(team_id, conversation_id);
    return response.config_options ?? null;
  };

  return { load, warmup, setConfigOption, isConfigOptionBlocked };
}
