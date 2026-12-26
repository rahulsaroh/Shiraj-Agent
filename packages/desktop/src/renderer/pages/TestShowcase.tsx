import { Button, Message, Collapse, Tag, Tooltip } from '@arco-design/web-react';
import React, { useState } from 'react';
import StepsWrapper from '@/renderer/components/base/StepsWrapper';
import ModalWrapper from '@/renderer/components/base/ModalWrapper';
import { Check, Setting } from '@icon-park/react';

/** Dev-only design-token sheet (V2): renders every token in the active theme.
 *  One section per token family; switch themes in Settings → Appearance and
 *  reopen this page to compare. Route: /test/components (import.meta.env.DEV). */
const COLOR_TOKENS = [
  'var(--accent)',
  'var(--accent-soft)',
  'var(--primary)',
  'var(--success-text)',
  'var(--warning-text)',
  'var(--danger-text)',
  'var(--info-text)',
  'var(--text-primary)',
  'var(--text-secondary)',
  'var(--text-tertiary)',
  'var(--surface-1)',
  'var(--surface-2)',
  'var(--surface-3)',
  'var(--border-subtle)',
  'var(--border-strong)',
  'var(--neutral-400)',
  'var(--neutral-500)',
  'var(--neutral-600)',
];
const TYPE_TOKENS = [
  ['text-xs', '12 / 16 — captions, counts (tabular-nums)'],
  ['text-sm', '13 / 20 — dense UI text'],
  ['text-base', '14 / 22 — default body/UI'],
  ['text-lg', '16 / 24 — emphasized UI'],
  ['text-xl', '24 / 32 — display headings'],
] as const;

const ComponentsShowcase: React.FC = () => {
  const [message, contextHolder] = Message.useMessage();
  const [modalVisible, setModalVisible] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);

  return (
    <div className='w-full p-24px space-y-8 bg-1 min-h-screen box-border'>
      {contextHolder}
      <div>
        <h1 className='text-xl font-bold mb-2'>Design tokens (V2)</h1>
        <p className='text-t-secondary text-sm'>
          Dev-only token sheet. Every swatch below resolves through the active theme tokens — switch Light / Dark / Warm
          Notebook in Settings → Appearance to see each theme. Contrast is enforced by
          tests/unit/design/tokenContrast.test.ts.
        </p>
      </div>

      <section className='space-y-3'>
        <h2 className='text-lg font-semibold'>Color tokens</h2>
        <div className='grid gap-2' style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))' }}>
          {COLOR_TOKENS.map((tok) => (
            <div key={tok} className='flex items-center gap-2 rounded-md border border-solid border-b-base p-2 bg-2'>
              <span
                className='inline-block size-24px rounded-sm border border-solid border-b-base shrink-0'
                style={{ background: tok }}
              />
              <code className='text-xs truncate'>{tok}</code>
              <span className='text-xs text-t-primary' style={{ color: tok }}>
                Aa
              </span>
            </div>
          ))}
        </div>
        <div className='flex gap-2 items-center'>
          <span
            className='px-2 py-1 rounded-md text-base'
            style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            Accent filled
          </span>
          <span
            className='px-2 py-1 rounded-md text-base'
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            Accent soft
          </span>
          <span className='text-xs tabular-nums'>0123456789 · $1,234.56</span>
        </div>
      </section>

      <section className='space-y-3'>
        <h2 className='text-lg font-semibold'>Type scale (5 steps)</h2>
        {TYPE_TOKENS.map(([cls, note]) => (
          <div key={cls} className='flex items-baseline gap-3'>
            <span className={`${cls} font-medium`}>Aa Bb 0123</span>
            <code className='text-xs text-t-secondary'>
              {cls} — {note}
            </code>
          </div>
        ))}
        <code className='text-xs text-t-secondary block'>
          font-sans: var(--font-sans) · radius: sm 6 / md 10 / lg 16 / full · shadow: 1 2 · spacing: 4·8·12·16·24·32
        </code>
      </section>

      <section className='space-y-3'>
        <h2 className='text-lg font-semibold'>Controls</h2>
        <div className='flex items-center gap-2 flex-wrap'>
          <Button type='primary'>Primary (only filled action)</Button>
          <Button type='secondary'>Secondary</Button>
          <Button type='text'>Tertiary</Button>
          <Tooltip content='Settings'>
            <Button
              type='text'
              shape='square'
              className='icon-btn'
              aria-label='Settings'
              icon={<Setting size={16} theme='outline' />}
            />
          </Tooltip>
          <Tag color='green'>Chip</Tag>
          <span className='inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-2 border border-solid border-b-base'>
            <Check size={16} theme='outline' className='text-success-text' /> Done
          </span>
        </div>
      </section>

      <section className='space-y-4'>
        <h2 className='text-xl font-semibold'>Message - 消息提示</h2>
        <div className='space-y-3'>
          <Button type='primary' status='success' onClick={() => message.success('操作成功提示信息')} size='large'>
            Success Message
          </Button>
          <Button type='primary' status='warning' onClick={() => message.warning('警告提示信息')} size='large'>
            Warning Message
          </Button>
          <Button type='primary' status='danger' onClick={() => message.error('错误提示信息')} size='large'>
            Error Message
          </Button>
        </div>
      </section>

      <section className='space-y-4'>
        <h2 className='text-xl font-semibold'>Collapse - 折叠面板</h2>
        <Collapse defaultActiveKey={['1']}>
          <Collapse.Item header='标题一' name='1'>
            <p>这是折叠面板的内容区域。</p>
          </Collapse.Item>
          <Collapse.Item header='标题二' name='2'>
            <p>这是第二个折叠面板的内容。</p>
          </Collapse.Item>
        </Collapse>
      </section>

      <section className='space-y-4'>
        <h2 className='text-xl font-semibold'>Steps - 步骤条</h2>
        <div className='space-y-4'>
          <StepsWrapper current={currentStep} size='small'>
            <StepsWrapper.Step title='步骤一' icon={currentStep > 1 ? <Check theme='filled' size={16} /> : undefined} />
            <StepsWrapper.Step title='步骤二' icon={currentStep > 2 ? <Check theme='filled' size={16} /> : undefined} />
            <StepsWrapper.Step title='步骤三' icon={currentStep > 2 ? <Check theme='filled' size={16} /> : undefined} />
          </StepsWrapper>
          <div className='flex gap-2'>
            <Button onClick={() => setCurrentStep(Math.max(0, currentStep - 1))} disabled={currentStep === 0}>
              上一步
            </Button>
            <Button
              type='primary'
              onClick={() => setCurrentStep(Math.min(2, currentStep + 1))}
              disabled={currentStep === 2}
            >
              下一步
            </Button>
          </div>
        </div>
      </section>

      <section className='space-y-4'>
        <h2 className='text-xl font-semibold'>Modal - 模态框</h2>
        <Button type='primary' onClick={() => setModalVisible(true)}>
          打开模态框
        </Button>
        <ModalWrapper
          visible={modalVisible}
          title='模态框标题'
          onCancel={() => setModalVisible(false)}
          footer={
            <div className='flex justify-end gap-2'>
              <Button onClick={() => setModalVisible(false)}>取消</Button>
              <Button type='primary' onClick={() => setModalVisible(false)}>
                确定
              </Button>
            </div>
          }
        >
          <div className='p-6'>
            <p>这是使用 ModalWrapper 封装的自定义模态框。</p>
            <p className='mt-2 text-t-secondary'>特性：圆角 12px、自定义关闭按钮、主题背景色。</p>
          </div>
        </ModalWrapper>
      </section>
    </div>
  );
};

export default ComponentsShowcase;
