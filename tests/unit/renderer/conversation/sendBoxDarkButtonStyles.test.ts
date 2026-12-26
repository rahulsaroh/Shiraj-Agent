import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cssPath = resolve(__dirname, '../../../../packages/desktop/src/renderer/components/chat/SendBox/sendbox.css');
const tsxPath = resolve(__dirname, '../../../../packages/desktop/src/renderer/components/chat/SendBox/index.tsx');
const css = readFileSync(cssPath, 'utf8');
const tsx = readFileSync(tsxPath, 'utf8');

const getRuleBodyContainingSelector = (selector: string): string => {
  const rules = css.match(/[^{}]+\{[^}]+\}/g) ?? [];
  const rule = rules.find((candidate) => candidate.slice(0, candidate.indexOf('{')).includes(selector));
  return rule?.slice(rule.indexOf('{') + 1, -1) ?? '';
};

describe('SendBox action button styles', () => {
  it('uses the shared outlined send button and its disabled state', () => {
    const baseCss = readFileSync(
      resolve(__dirname, '../../../../packages/desktop/src/renderer/styles/themes/base.css'),
      'utf8'
    );
    expect(baseCss).toMatch(/\.chat-send-action\.arco-btn:disabled\s*\{[^}]*background: transparent/);
    expect(baseCss).toMatch(/\.chat-send-action\.arco-btn\s*\{[^}]*border-radius: 10px/);
    expect(tsx).toContain("className='chat-send-action'");
  });

  it('adapts toolbar layout from container width without stretching the model picker', () => {
    const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const getExactRuleBody = (selector: string): string => {
      const rules = cssWithoutComments.match(/[^{}]+\{[^}]+\}/g) ?? [];
      const rule = rules.find((candidate) =>
        candidate
          .slice(0, candidate.indexOf('{'))
          .split(',')
          .some((part) => part.trim() === selector)
      );
      return rule?.slice(rule.indexOf('{') + 1, -1) ?? '';
    };

    const containerBody = getExactRuleBody('.sendbox-toolbar-container');
    const toolbarBody = getExactRuleBody('.sendbox-toolbar');
    const toolsBody = getExactRuleBody('.sendbox-tools');
    const rightToolsBody = getExactRuleBody('.sendbox-right-tools');
    const modelControlBody = getExactRuleBody('.sendbox-selector-group > .sendbox-model-control');
    const actionsBody = getExactRuleBody('.sendbox-actions');

    expect(containerBody).toContain('container-type: inline-size');
    expect(containerBody).not.toContain('border-top:');
    expect(toolbarBody).toContain('flex-wrap: nowrap');
    expect(toolsBody).toContain('flex-shrink: 0');
    expect(rightToolsBody).toContain('flex-wrap: nowrap');
    expect(rightToolsBody).toContain('flex: 0 1 auto');
    expect(modelControlBody).toContain('flex: 0 1 auto');
    expect(modelControlBody).toContain('max-width: 240px');
    expect(actionsBody).toContain('margin-inline-start: auto');
    expect(css).not.toContain("[data-chat-composer-layout='parallel']");
    expect(css).toContain("[data-toolbar-layout='compact']");
    expect(css).toContain("[data-toolbar-layout='stacked']");
    expect(css).toContain("[data-toolbar-layout='narrow']");
    expect(css).toContain('order: -1');
    expect(css).toContain('grid-template-columns: auto minmax(0, 1fr)');
    expect(css).toContain('grid-column: 1 / -1');
    expect(css).toContain('.sendbox-model-control .sendbox-model-btn');
    expect(tsx).toContain('sendbox-toolbar-container');
    expect(tsx).toContain('data-toolbar-layout');
    expect(tsx).toContain('sendbox-right-tools');
    expect(tsx).toContain('sendbox-status-tools');
  });

  it('uses one glowing composer shell for every chat surface', () => {
    const rendererPath = resolve(__dirname, '../../../../packages/desktop/src/renderer');
    const baseCss = readFileSync(resolve(rendererPath, 'styles/themes/base.css'), 'utf8');
    expect(baseCss).toMatch(/\.chat-composer-shell\s*\{[^}]*border: 2px solid var\(--chatbox-3d-well-border\)/);
    expect(baseCss).toMatch(/\.chat-composer-shell:focus-within\s*\{[^}]*var\(--chatbox-3d-well-shadow-focus\)/);
    for (const path of [
      'components/chat/SendBox/index.tsx',
      'pages/guid/components/GuidInputCard.tsx',
      'pages/organization/components/OrgChatView.tsx',
      'pages/organization/components/teamChat/OrgTeamChatSlot.tsx',
    ]) {
      expect(readFileSync(resolve(rendererPath, path), 'utf8')).toContain('chat-composer-shell');
    }
  });

  it('preserves drag-and-drop visual fallback', () => {
    expect(tsx).toContain("isFileDragging ? 'b-dashed sendbox-panel--dragging' : 'chat-composer-shell'");
  });

  it('moves the textarea focus indicator to the composer shell without suppressing high contrast focus', () => {
    const overrides = readFileSync(
      resolve(__dirname, '../../../../packages/desktop/src/renderer/styles/arco-override.css'),
      'utf8'
    );
    expect(overrides).toMatch(
      /@media \(forced-colors: none\)\s*\{\s*\.chat-composer-shell textarea\.arco-textarea:focus-visible\s*\{\s*outline: none/
    );
    expect(overrides).toMatch(/:focus-visible\s*\{\s*outline: 2px solid var\(--primary\)/);
    expect(overrides).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?:focus-visible\s*\{\s*outline: 2px solid Highlight/
    );
  });

  it('retains the model and cost pill surfaces', () => {
    expect(getRuleBodyContainingSelector('.sendbox-token-estimator-pill')).toContain('var(--chatbox-3d-cost-border)');
    expect(getRuleBodyContainingSelector('.sendbox-right-tools .sendbox-model-btn')).toContain(
      'var(--chatbox-3d-pill-bg)'
    );
  });
});
