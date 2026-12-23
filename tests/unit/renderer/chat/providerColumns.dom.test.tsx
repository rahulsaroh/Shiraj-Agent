import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Menu } from '@arco-design/web-react';
import { RuntimeSelectorModelList } from '@/renderer/components/agent/runtimeSelectorOptions';
import { ProviderModelSelect } from '@/renderer/components/agent/runtimeSelectorOptions/ProviderModelSelect';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
const groups = [
  {
    key: 'a',
    title: 'Alpha',
    models: [
      { id: 'a::same', label: 'Shared' },
      { id: 'a::only', label: 'Alpha only' },
    ],
  },
  {
    key: 'b',
    title: 'Beta',
    models: [{ id: 'b::same', label: 'Shared' }, ...['One', 'Two', 'Three'].map((label) => ({ id: label, label }))],
  },
  { key: 'empty', title: 'Empty', models: [] },
];
function picker() {
  const select = vi.fn();
  render(
    <Menu>
      <RuntimeSelectorModelList groups={groups} currentModelId='b::same' onSelect={select} />
    </Menu>
  );
  return select;
}
describe('Provider model navigation', () => {
  it('opens on the selected provider and hides unavailable providers', () => {
    picker();
    expect(screen.getByText('Three')).toBeTruthy();
    expect(screen.queryByText('Alpha only')).toBeNull();
    expect(screen.queryByText('Empty')).toBeNull();
  });
  it('previews on hover and commits the matching provider only on model click', () => {
    const select = picker();
    fireEvent.mouseEnter(screen.getByText('Alpha'));
    expect(select).not.toHaveBeenCalled();
    expect(screen.queryByText('Three')).toBeNull();
    fireEvent.click(screen.getByText('Shared'));
    expect(select).toHaveBeenCalledWith('a::same');
  });
  it('searches inactive providers and recovers from no results', () => {
    picker();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'absent' } });
    expect(screen.queryByText('Shared')).toBeNull();
    fireEvent.change(input, { target: { value: 'alpha only' } });
    expect(screen.getByText('Alpha only')).toBeTruthy();
  });
  it('keeps CLI model ids intact on tap', () => {
    const select = vi.fn();
    render(
      <Menu>
        <RuntimeSelectorModelList models={[{ id: 'a/one' }, { id: 'b/two' }]} onSelect={select} />
      </Menu>
    );
    fireEvent.click(screen.getByText('b'));
    fireEvent.click(screen.getByText('b/two'));
    expect(select).toHaveBeenCalledWith('b/two');
  });
  it('allows changing just the provider for a duplicate model in an Arco form', async () => {
    const select = vi.fn();
    const { container } = render(
      <ProviderModelSelect
        models={groups.slice(0, 2).map((g) => ({ value: 'same', label: 'Shared', providerId: g.key, group: g.title }))}
        value='same'
        providerId='a'
        onChange={select}
      />
    );
    fireEvent.click(container.querySelector('.arco-select')!);
    fireEvent.mouseEnter(await screen.findByText('Beta'));
    fireEvent.click(document.querySelector('.arco-select-option')!);
    expect(select).toHaveBeenCalledWith('same', 'b');
  });
});
