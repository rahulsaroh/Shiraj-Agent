/**
 * CI anchor for Phase W3 stress fixtures: proves the dense generators meet
 * the W3 minimums (≥100 dept/team/project entities, 1,393+ members, 150+
 * conversations) and stay deterministic / JSON-serializable (the e2e
 * injects them via `orgSaveData` + REST).
 */
import { describe, expect, it } from 'vitest';
import {
  buildChatContentConversation,
  buildDenseOrgFixture,
  buildDenseWorkplacePlan,
  mulberry32,
} from '../../../tests/e2e/cases/visual/fixtures/denseOrgFixture';

describe('dense org fixture (W3)', () => {
  it('mulberry32 is deterministic', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('meets W3 entity minimums', () => {
    const fixture = buildDenseOrgFixture();
    expect(fixture.memberCount).toBeGreaterThanOrEqual(1393);
    expect(fixture.departmentCount + fixture.teamCount + fixture.projectCount).toBeGreaterThanOrEqual(100);
    expect(fixture.departmentCount).toBeGreaterThanOrEqual(30);
    expect(fixture.projectCount).toBe(fixture.departmentCount);
    // JSON-serializable: injected verbatim via orgSaveData.
    expect(() => JSON.stringify(fixture)).not.toThrow();
    expect(JSON.parse(JSON.stringify(fixture.hierarchy)).departments).toHaveLength(fixture.departmentCount);
  });

  it('contains duplicate + very long (60+) names and emoji/non-Latin names', () => {
    const fixture = buildDenseOrgFixture();
    const names = fixture.hierarchy.departments.flatMap((d) => [
      d.name,
      d.departmentCeoAgent.name,
      ...d.teams.flatMap((t) => [t.name, t.teamLeadAgent.name, ...t.specialistMembers.map((m) => m.name)]),
    ]);
    expect(names.some((n) => n.length >= 60)).toBe(true);
    expect(names.filter((n) => n === 'Smith').length).toBeGreaterThan(10);
    expect(names.some((n) => /[\p{Script=Han}]/u.test(n))).toBe(true);
    expect(names.some((n) => /[\u{1F600}-\u{1FAFF}]/u.test(n))).toBe(true);
  });

  it('chat fixture covers long message, code, table, nesting, tool calls, error cards', () => {
    const conv = buildChatContentConversation(1_700_000_000_000);
    const joined = conv.messages.map((m) => m.content).join('\n');
    expect(joined.length).toBeGreaterThan(3000);
    expect(joined).toContain('```ts');
    expect(joined).toContain('| Column A |');
    expect(joined).toContain('- Level 1 bullet');
    expect(joined).toContain('#### Heading 4');
    expect(conv.messages.some((m) => m.role === 'system' && m.content.startsWith('Error:'))).toBe(true);
    const toolMsg = conv.messages.find((m) => m.toolMessages?.length);
    expect(toolMsg?.toolMessages?.some((t) => t.type === 'tool_group')).toBe(true);
    expect(toolMsg?.toolMessages?.some((t) => t.type === 'tool_call')).toBe(true);
  });

  it('seeds a distinct interrupted conversation ending in a recoverable system message', () => {
    const fixture = buildDenseOrgFixture();
    const interrupted = fixture.conversations.find((chat) => chat.id === fixture.interruptedConversationId);
    expect(interrupted?.id).not.toBe(fixture.chatConversationId);
    expect(interrupted?.messages.at(-1)).toMatchObject({ role: 'system', content: expect.stringMatching(/^Halted:/) });
  });

  it('workplace plan seeds 150+ conversations with pinned + archived + unread subsets', () => {
    const plan = buildDenseWorkplacePlan();
    expect(plan.count).toBeGreaterThanOrEqual(150);
    expect(plan.createBodies).toHaveLength(plan.count);
    expect(plan.pinIndices.length).toBeGreaterThanOrEqual(5);
    expect(plan.archiveIndices.length).toBeGreaterThanOrEqual(5);
    expect(plan.unreadIndices.length).toBeGreaterThanOrEqual(10);
    expect(plan.createBodies.some((b) => b.name.length >= 60)).toBe(true);
    expect(plan.createBodies[0]?.extra.pinned).toBe(true);
  });
});
