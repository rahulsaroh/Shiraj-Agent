import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import {
  recordTokenUsageTurn,
  getLedgerEntries,
  listRuns,
  clearCostLedgerForTesting,
  recordUsage,
} from '@/common/costs';
import { costItems, breakdown, summarize, dimensions } from '@/renderer/pages/costs/costReport';
import { CostDashboard } from '@/renderer/pages/costs/CostDashboard';
import costs from '@/renderer/services/i18n/locales/en-US/costs.json';
import common from '@/renderer/services/i18n/locales/en-US/common.json';

const directory = { conversations: [], teams: [], departments: [], projects: [] };
const usage = { total_tokens: 100, cost: { amount: 2, currency: 'USD' } };
const turn = {
  conversationId: 'first',
  turnId: 'a',
  provider: 'test',
  model: 'gpt',
  usage,
  owner: { project_id: 'p', team_id: 't', department_id: 'd', chat_title: 'Launch' },
};
const read = () => costItems(getLedgerEntries(), listRuns(), directory);

describe('Costs dashboard', () => {
  beforeEach(() => clearCostLedgerForTesting());
  it('persists ownership and counts each turn once across every dimension after hydration', () => {
    recordTokenUsageTurn(turn);
    recordTokenUsageTurn({ ...turn, hydrated: true, usage: { ...usage, cost: { amount: 8, currency: 'USD' } } });
    recordTokenUsageTurn({ ...turn, conversationId: 'second' });
    expect(JSON.parse(localStorage.getItem('aionui:runs') ?? '[]')[0]).toMatchObject(turn.owner);
    expect(dimensions.map((key) => breakdown(read(), key).map((row) => row.amount))).toEqual([
      [4],
      [2, 2],
      [4],
      [4],
      [4],
    ]);
  });
  it('backfills missing ownership without double counting a session snapshot or moving previous turns', () => {
    recordTokenUsageTurn({ ...turn, owner: undefined });
    recordTokenUsageTurn({ ...turn, hydrated: true });
    recordTokenUsageTurn({ ...turn, hydrated: true, turnId: '__hydrated__' });
    recordTokenUsageTurn({ ...turn, turnId: 'b', owner: { project_id: 'new' } });
    expect(breakdown(read(), 'project').map(({ id, amount }) => [id, amount])).toEqual([
      ['p', 2],
      ['new', 2],
    ]);
  });
  it('keeps unknown and unassigned events visible', () => {
    recordUsage({
      run_id: 'legacy',
      provider: 'test',
      model: 'other',
      agent_role: 'role',
      input_tokens: null,
      output_tokens: null,
      estimated_cost: null,
    });
    expect(breakdown(read(), 'project')[0]).toMatchObject({ id: '', unknown: 1 });
    expect(summarize(read()).amount).toBe(0);
  });
  it('opens a chat breakdown and drills into the original run', async () => {
    recordTokenUsageTurn(turn);
    const i18n = createInstance();
    await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: { costs, common } } } });
    const onRun = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <CostDashboard items={read()} onRun={onRun} />
      </I18nextProvider>
    );
    const today = screen.getByRole('button', { name: / · \$2.00/ });
    await userEvent.click(today);
    expect(today.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Chats' }));
    await userEvent.click(screen.getByRole('button', { name: 'Launch' }));
    await userEvent.click(await screen.findByRole('button', { name: 'By Run' }));
    expect(onRun).toHaveBeenCalledWith('first');
  });
});
