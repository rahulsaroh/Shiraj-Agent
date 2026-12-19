import { AsyncLocalStorage } from 'node:async_hooks';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const CONFINED_BACKEND_ID = 'windows-appcontainer';
type Permit = { teamId: string; root: string; active: boolean; claimed: boolean; runId?: string };
const isolatedAssignment = new AsyncLocalStorage<Permit>();

/** Only a Vitest build can request a single disposable launch. This does not
 * grant backend eligibility. The launcher validates the live process separately. */
export async function verifyDisposableAssignment<T>(
  teamId: string,
  folder: string,
  assign: () => Promise<T>
): Promise<T> {
  if (
    import.meta.env.MODE !== 'test' ||
    process.env.VITEST !== 'true' ||
    process.platform !== 'win32' ||
    !teamId ||
    isolatedAssignment.getStore()
  )
    throw new Error('Isolated verification unavailable');
  const root = await realpath(folder);
  const parent = path.dirname(root);
  if (
    path.relative(await realpath(tmpdir()), path.dirname(parent)) !== '' ||
    !/^aionui-p2-acceptance-[a-z0-9]{6}$/i.test(path.basename(parent)) ||
    path.relative(root, path.resolve(folder)) !== ''
  )
    throw new Error('Verification requires a disposable team folder');
  const permit: Permit = { teamId, root, active: true, claimed: false };
  try {
    return await isolatedAssignment.run(permit, assign);
  } finally {
    permit.active = false;
  }
}

/** Reserve the single launch for the resolved team and engine-issued run ID. */
export function reserveVerification(teamId: string, runId: string, root: string): boolean {
  const permit = isolatedAssignment.getStore();
  if (
    !permit?.active ||
    permit.claimed ||
    !runId ||
    teamId !== permit.teamId ||
    path.relative(permit.root, root) !== ''
  )
    return false;
  permit.claimed = true;
  permit.runId = runId;
  return true;
}

/** Recheck the live lease immediately before handing work to the process. */
export function assertVerification(teamId: string, runId: string, root: string): void {
  const permit = isolatedAssignment.getStore();
  if (
    !permit?.active ||
    !permit.claimed ||
    permit.runId !== runId ||
    permit.teamId !== teamId ||
    path.relative(permit.root, root) !== ''
  )
    throw new Error('No active confined verification for this team run');
}
