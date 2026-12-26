import { describe, expect, it, vi } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';
import type { TTeam } from '@/common/types/team/teamTypes';
import {
  removeTeamAssistantWithCronCleanup,
  removeTeamWithCronCleanup,
} from '@/renderer/pages/team/utils/removeTeamAssistantWithCronCleanup';

describe('removeTeamAssistantWithCronCleanup', () => {
  it('removes the member cron job before removing the team member', async () => {
    const calls: string[] = [];
    const getConversation = vi.fn(async () => conversation({ extra: { cron_job_id: 'cron-1' } }));
    const removeCronJob = vi.fn(async () => {
      calls.push('cron');
    });
    const removeAgent = vi.fn(async () => {
      calls.push('team');
    });

    await removeTeamAssistantWithCronCleanup({
      team: team(),
      slot_id: 'member-slot',
      getConversation,
      removeCronJob,
      removeAgent,
    });

    expect(getConversation).toHaveBeenCalledWith('member-conv');
    expect(removeCronJob).toHaveBeenCalledWith('cron-1');
    expect(removeAgent).toHaveBeenCalledWith({ team_id: 'team-1', slot_id: 'member-slot' });
    expect(calls).toEqual(['cron', 'team']);
  });

  it('removes the team member directly when the member conversation has no cron job', async () => {
    const getConversation = vi.fn(async () => conversation({ extra: { team_id: 'team-1' } }));
    const removeCronJob = vi.fn();
    const removeAgent = vi.fn();

    await removeTeamAssistantWithCronCleanup({
      team: team(),
      slot_id: 'member-slot',
      getConversation,
      removeCronJob,
      removeAgent,
    });

    expect(removeCronJob).not.toHaveBeenCalled();
    expect(removeAgent).toHaveBeenCalledWith({ team_id: 'team-1', slot_id: 'member-slot' });
  });

  it('removes leader and member cron jobs before removing the team', async () => {
    const calls: string[] = [];
    const getConversation = vi.fn(async (conversation_id: string) => {
      if (conversation_id === 'leader-conv')
        return conversation({ id: conversation_id, extra: { cron_job_id: 'cron-leader' } });
      if (conversation_id === 'member-conv')
        return conversation({ id: conversation_id, extra: { cronJobId: 'cron-member' } });
      return null;
    });
    const removeCronJob = vi.fn(async (job_id: string) => {
      calls.push(`cron:${job_id}`);
    });
    const removeTeam = vi.fn(async () => {
      calls.push('team');
    });

    await removeTeamWithCronCleanup({
      team: team(),
      getConversation,
      removeCronJob,
      removeTeam,
    });

    expect(getConversation).toHaveBeenCalledWith('leader-conv');
    expect(getConversation).toHaveBeenCalledWith('member-conv');
    expect(removeCronJob).toHaveBeenCalledWith('cron-leader');
    expect(removeCronJob).toHaveBeenCalledWith('cron-member');
    expect(removeTeam).toHaveBeenCalledWith({ id: 'team-1' });
    expect(calls).toEqual(['cron:cron-leader', 'cron:cron-member', 'team']);
  });

  it('deduplicates cron jobs before removing the team', async () => {
    const getConversation = vi.fn(async () => conversation({ extra: { cron_job_id: 'cron-shared' } }));
    const removeCronJob = vi.fn();
    const removeTeam = vi.fn();

    await removeTeamWithCronCleanup({
      team: team(),
      getConversation,
      removeCronJob,
      removeTeam,
    });

    expect(removeCronJob).toHaveBeenCalledTimes(1);
    expect(removeCronJob).toHaveBeenCalledWith('cron-shared');
    expect(removeTeam).toHaveBeenCalledWith({ id: 'team-1' });
  });

  it('still removes the team member if getConversation or removeCronJob throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const removeAgent = vi.fn();

    await removeTeamAssistantWithCronCleanup({
      team: team(),
      slot_id: 'member-slot',
      getConversation: vi.fn(async () => {
        throw new Error('conversation lookup failed');
      }),
      removeCronJob: vi.fn(),
      removeAgent,
    });
    expect(removeAgent).toHaveBeenCalledTimes(1);

    await removeTeamAssistantWithCronCleanup({
      team: team(),
      slot_id: 'member-slot',
      getConversation: vi.fn(async () => conversation({ extra: { cron_job_id: 'cron-1' } })),
      removeCronJob: vi.fn(async () => {
        throw new Error('cron already removed');
      }),
      removeAgent,
    });
    expect(removeAgent).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('still removes the team if cron cleanup fails for one member', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const removeTeam = vi.fn();
    const removeCronJob = vi.fn(async (job_id: string) => {
      if (job_id === 'cron-leader') throw new Error('cron remove failed');
    });

    await removeTeamWithCronCleanup({
      team: team(),
      getConversation: vi.fn(async (id: string) =>
        conversation({ id, extra: { cron_job_id: id === 'leader-conv' ? 'cron-leader' : 'cron-member' } })
      ),
      removeCronJob,
      removeTeam,
    });

    expect(removeCronJob).toHaveBeenCalledWith('cron-leader');
    expect(removeCronJob).toHaveBeenCalledWith('cron-member');
    expect(removeTeam).toHaveBeenCalledWith({ id: 'team-1' });
    warnSpy.mockRestore();
  });
});

function conversation(overrides?: Partial<TChatConversation>): TChatConversation {
  return {
    id: 'member-conv',
    type: 'acp',
    name: 'Member',
    created_at: 1,
    updated_at: 1,
    extra: {},
    ...overrides,
  } as TChatConversation;
}

function team(): TTeam {
  return {
    id: 'team-1',
    user_id: 'user-1',
    name: 'Cron Team',
    workspace: '/tmp/team',
    workspace_mode: 'shared',
    leader_assistant_id: 'leader-assistant',
    created_at: 1,
    updated_at: 1,
    assistants: [
      {
        slot_id: 'leader-slot',
        conversation_id: 'leader-conv',
        role: 'leader',
        assistant_backend: 'codex',
        assistant_name: 'Leader',
        status: 'idle',
      },
      {
        slot_id: 'member-slot',
        conversation_id: 'member-conv',
        role: 'teammate',
        assistant_backend: 'codex',
        assistant_name: 'Member',
        status: 'idle',
      },
    ],
  };
}
