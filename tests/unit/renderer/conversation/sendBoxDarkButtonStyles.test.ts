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
  it('keeps disabled send and draft buttons synchronized in dark mode', () => {
    const sendBody = getRuleBodyContainingSelector(
      "html[data-theme='dark'] body .sendbox-panel .send-button-custom--disabled.arco-btn:disabled"
    );
    const draftBody = getRuleBodyContainingSelector(
      "html[data-theme='dark'] body .sendbox-panel .sendbox-draft-tool-action--disabled.arco-btn-secondary:disabled"
    );

    expect(sendBody).toContain('background-color: var(--bg-4)');
    expect(sendBody).toContain('color: var(--text-disabled)');
    expect(draftBody).toContain('background-color: var(--bg-4)');
    expect(draftBody).toContain('color: var(--text-disabled)');
  });

  it('keeps active send and draft buttons synchronized', () => {
    const sendBody = getRuleBodyContainingSelector('.send-button-custom--enabled.arco-btn');
    const draftBody = getRuleBodyContainingSelector('.sendbox-draft-tool-action--enabled.arco-btn-secondary');

    expect(sendBody).toContain('background-color: rgb(var(--primary-6))');
    expect(sendBody).toContain('color: var(--text-white)');
    expect(draftBody).toContain('background-color: rgb(var(--primary-6))');
    expect(draftBody).toContain('color: var(--text-white)');
  });

  it('prevents the send button from drawing a square primary background', () => {
    const layoutBody = getRuleBodyContainingSelector('.send-button-custom.arco-btn');

    expect(layoutBody).toContain('border-radius: 50%');
    expect(layoutBody).toContain('clip-path: circle(50% at 50% 50%)');
    expect(tsx).toContain("type='text'");
    expect(tsx).not.toContain('<ArrowUp');
  });

  it('keeps toolbar tools, selectors, and actions visible in narrow chatboxes', () => {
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

    expect(containerBody).toContain('container-type: inline-size');
    expect(containerBody).toContain('border-top: 1px solid var(--chatbox-3d-divider)');
    expect(toolbarBody).toContain('flex-wrap: wrap');
    expect(toolsBody).toContain('flex-shrink: 0');
    expect(rightToolsBody).toContain('flex-wrap: wrap');
    expect(css).toContain('@container (max-width: 520px)');
    expect(css).toContain('order: -1');
    expect(tsx).toContain('sendbox-toolbar-container');
    expect(tsx).toContain('sendbox-right-tools');
  });

  it('applies 3D beveled outer shell, glowing recessed input well, and raised pills across chat surfaces', () => {
    const themeCss = readFileSync(
      resolve(__dirname, '../../../../packages/desktop/src/renderer/styles/themes/default-color-scheme.css'),
      'utf8'
    );
    const teamChatCss = readFileSync(
      resolve(
        __dirname,
        '../../../../packages/desktop/src/renderer/pages/organization/components/teamChat/TeamChat.module.css'
      ),
      'utf8'
    );
    const guidCss = readFileSync(
      resolve(__dirname, '../../../../packages/desktop/src/renderer/pages/guid/index.module.css'),
      'utf8'
    );

    expect(themeCss).toContain('--chatbox-3d-shell-bg:');
    expect(themeCss).toContain('--chatbox-3d-well-shadow-focus:');
    expect(themeCss).toContain('--chatbox-3d-cost-border:');

    const panelBody = getRuleBodyContainingSelector('.sendbox-panel:not(.sendbox-panel--dragging)');
    const wellBody = getRuleBodyContainingSelector('.sendbox-input-well');
    const costPillBody = getRuleBodyContainingSelector('.sendbox-token-estimator-pill');
    const modelPillBody = getRuleBodyContainingSelector('.sendbox-right-tools .sendbox-model-btn');

    expect(panelBody).toContain('var(--chatbox-3d-shell-bg)');
    expect(wellBody).toContain('var(--chatbox-3d-well-border)');
    expect(costPillBody).toContain('var(--chatbox-3d-cost-border)');
    expect(modelPillBody).toContain('var(--chatbox-3d-pill-bg)');
    expect(tsx).toContain('sendbox-input-well');
    expect(tsx).toContain('sendbox-stop-pill');

    expect(teamChatCss).toContain('var(--chatbox-3d-shell-bg)');
    expect(teamChatCss).toContain('.inputWell:focus-within');
    expect(guidCss).toContain('.guidInputWell');
    expect(guidCss).toContain('var(--chatbox-3d-well-border-focus)');
  });

  it('preserves drag-and-drop visual fallback by excluding dragging state from 3D shell override', () => {
    expect(css).toContain('.sendbox-panel:not(.sendbox-panel--dragging)');
    expect(tsx).toContain('sendbox-panel--dragging');
  });
});
