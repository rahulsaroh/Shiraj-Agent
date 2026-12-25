/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Card, Drawer, Input, Tag } from '@arco-design/web-react';
import { Send, Target } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ECOSYSTEM_PALETTE_VARS, PILLAR_SERIES_VARS } from '../charts/echartsSetup';

export type FocusMapDepartmentNode = {
  id: string;
  name: string;
  projects: Array<{ id: string; name: string; goal?: string }>;
};

export type FocusMindMap2027Props = {
  rootTitle?: string;
  departments: FocusMapDepartmentNode[];
  onAskRootCeo?: (prompt: string) => void;
};

type SelectedFocusEntity = {
  id: string;
  kind: 'root' | 'department' | 'project';
  title: string;
  subtitle: string;
  linkedNotes: string[];
};

function wrapLabelLines(text: string, maxCharsPerLine = 16): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0 || !words[0]) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length === 1 && current.length > maxCharsPerLine) {
      current = `${current.slice(0, maxCharsPerLine - 1)}…`;
      break;
    }
  }
  if (current && lines.length < 2) {
    lines.push(current.length > maxCharsPerLine ? `${current.slice(0, maxCharsPerLine - 1)}…` : current);
  }
  return lines.slice(0, 2);
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export const FocusMindMap2027: React.FC<FocusMindMap2027Props> = ({
  rootTitle = '2027 Root CEO Focus',
  departments,
  onAskRootCeo,
}) => {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<SelectedFocusEntity | null>(null);
  const [question, setQuestion] = useState('');
  const [sentLog, setSentLog] = useState<string[]>([]);

  const width = 860;
  const height = 600;
  const cx = width / 2;
  const cy = height / 2;
  const deptRadius = 135;
  const projRadius = 220;

  const layout = useMemo(() => {
    const deptCount = Math.max(1, departments.length);
    return departments.map((dept, idx) => {
      const angle = (idx / deptCount) * Math.PI * 2 - Math.PI / 2;
      const dx = cx + Math.cos(angle) * deptRadius;
      const dy = cy + Math.sin(angle) * deptRadius;
      const color = PILLAR_SERIES_VARS[idx % PILLAR_SERIES_VARS.length];
      const projects = dept.projects.slice(0, 3).map((proj, pIdx) => {
        const count = Math.min(dept.projects.length, 3);
        const spread = (pIdx - (count - 1) / 2) * 0.32;
        const pAngle = angle + spread;
        const px = cx + Math.cos(pAngle) * projRadius;
        const py = cy + Math.sin(pAngle) * projRadius;
        const placeLabelAbove = Math.sin(pAngle) < -0.55;
        return {
          ...proj,
          x: px,
          y: py,
          placeLabelAbove,
        };
      });
      return { dept, dx, dy, angle, color, projects };
    });
  }, [departments]);

  const handleAsk = (): void => {
    const clean = question.trim();
    if (!clean) return;
    const contextPrefix = selected ? `[Focus: ${selected.title}] ` : '';
    onAskRootCeo?.(`${contextPrefix}${clean}`);
    setSentLog((prev) => [`${contextPrefix}${clean}`, ...prev]);
    setQuestion('');
  };

  return (
    <div className='w-full h-full flex flex-col items-center justify-center p-4 overflow-auto bg-base'>
      <Card bordered className='w-full max-w-[920px] rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '16px' }}>
        <div className='flex flex-wrap items-center justify-between gap-2 mb-3'>
          <div className='inline-flex items-center gap-2 text-sm font-semibold text-t-primary'>
            <Target size={16} />
            {t('ecosystem.canvas.focusMapTitle', { defaultValue: '2027 Radial Focus Mind-Map & Memory Graph' })}
          </div>
          <Tag size='small' color='arcoblue'>
            {departments.length} {t('ecosystem.canvas.departmentsCount', { defaultValue: 'departments' })}
          </Tag>
        </div>

        <div className='w-full overflow-x-auto flex justify-center'>
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            role='img'
            aria-label={t('ecosystem.canvas.focusMapAria', {
              defaultValue: '2027 Root CEO Focus Mind-Map linking departments, projects, and goals',
            })}
            className='select-none w-full max-w-[860px] h-auto'
          >
            {/* Radial guide circles */}
            <circle
              cx={cx}
              cy={cy}
              r={deptRadius}
              fill='none'
              stroke={ECOSYSTEM_PALETTE_VARS.border}
              strokeDasharray='4 4'
              opacity={0.45}
            />
            <circle
              cx={cx}
              cy={cy}
              r={projRadius}
              fill='none'
              stroke={ECOSYSTEM_PALETTE_VARS.border}
              strokeDasharray='2 4'
              opacity={0.3}
            />

            {/* Edges + Nodes */}
            {layout.map(({ dept, dx, dy, color, projects }) => {
              const deptLines = wrapLabelLines(dept.name, 18);
              const pillWidth = Math.min(164, Math.max(88, Math.max(...deptLines.map((l) => l.length)) * 6.8 + 18));
              const pillHeight = deptLines.length > 1 ? 30 : 20;
              const pillY = dy + 31;

              return (
                <g key={dept.id}>
                  <line x1={cx} y1={cy} x2={dx} y2={dy} stroke={color} strokeWidth={2} opacity={0.72} />
                  {projects.map((proj) => {
                    const projLabel = proj.name.length > 20 ? `${proj.name.slice(0, 19)}…` : proj.name;
                    const projPillWidth = Math.min(148, Math.max(70, projLabel.length * 6.1 + 14));
                    const projPillY = proj.placeLabelAbove ? proj.y - 40 : proj.y + 22;
                    return (
                      <g key={proj.id}>
                        <line x1={dx} y1={dy} x2={proj.x} y2={proj.y} stroke={color} strokeWidth={1.4} opacity={0.55} />
                        <circle
                          cx={proj.x}
                          cy={proj.y}
                          r={16}
                          fill={ECOSYSTEM_PALETTE_VARS.bgSurface}
                          stroke={color}
                          strokeWidth={1.75}
                          className='cursor-pointer'
                          onClick={() =>
                            setSelected({
                              id: proj.id,
                              kind: 'project',
                              title: proj.name,
                              subtitle: `Project under ${dept.name}`,
                              linkedNotes: [
                                proj.goal || 'Linked to 2027 milestone roadmap',
                                `Department: ${dept.name}`,
                              ],
                            })
                          }
                        />
                        <circle cx={proj.x} cy={proj.y} r={4} fill={color} className='pointer-events-none' />
                        <rect
                          x={proj.x - projPillWidth / 2}
                          y={projPillY}
                          width={projPillWidth}
                          height={18}
                          rx={9}
                          fill={ECOSYSTEM_PALETTE_VARS.bgSurface}
                          stroke={ECOSYSTEM_PALETTE_VARS.border}
                          strokeWidth={1}
                          className='pointer-events-none'
                        />
                        <text
                          x={proj.x}
                          y={projPillY + 12}
                          textAnchor='middle'
                          fill={ECOSYSTEM_PALETTE_VARS.textSecondary}
                          fontSize={10}
                          className='pointer-events-none'
                        >
                          {projLabel}
                        </text>
                      </g>
                    );
                  })}

                  <circle
                    cx={dx}
                    cy={dy}
                    r={25}
                    fill={color}
                    fillOpacity={0.22}
                    stroke={color}
                    strokeWidth={2}
                    className='cursor-pointer'
                    onClick={() =>
                      setSelected({
                        id: dept.id,
                        kind: 'department',
                        title: dept.name,
                        subtitle: `${dept.projects.length} active project(s)`,
                        linkedNotes: dept.projects.map((p) => p.goal || p.name),
                      })
                    }
                  />
                  <text
                    x={dx}
                    y={dy + 4}
                    textAnchor='middle'
                    fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
                    fontSize={12}
                    fontWeight={700}
                    className='pointer-events-none'
                  >
                    {getInitials(dept.name)}
                  </text>
                  <rect
                    x={dx - pillWidth / 2}
                    y={pillY}
                    width={pillWidth}
                    height={pillHeight}
                    rx={10}
                    fill={ECOSYSTEM_PALETTE_VARS.bgSurface}
                    stroke={color}
                    strokeWidth={1.2}
                    className='cursor-pointer'
                    onClick={() =>
                      setSelected({
                        id: dept.id,
                        kind: 'department',
                        title: dept.name,
                        subtitle: `${dept.projects.length} active project(s)`,
                        linkedNotes: dept.projects.map((p) => p.goal || p.name),
                      })
                    }
                  />
                  <text
                    x={dx}
                    y={pillY + (deptLines.length > 1 ? 12 : 13.5)}
                    textAnchor='middle'
                    fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
                    fontSize={10.5}
                    fontWeight={600}
                    className='pointer-events-none'
                  >
                    {deptLines.map((line, lineIdx) => (
                      <tspan key={lineIdx} x={dx} dy={lineIdx === 0 ? 0 : 12}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}

            {/* Central 2027 Root CEO Focus Hub */}
            <circle
              cx={cx}
              cy={cy}
              r={46}
              fill={ECOSYSTEM_PALETTE_VARS.primary}
              fillOpacity={0.18}
              stroke={ECOSYSTEM_PALETTE_VARS.primary}
              strokeWidth={2.5}
              className='cursor-pointer'
              onClick={() =>
                setSelected({
                  id: 'root-2027',
                  kind: 'root',
                  title: rootTitle,
                  subtitle: `${departments.length} departments aligned to 2027 goals`,
                  linkedNotes: departments.map((d) => `${d.name} (${d.projects.length} projects)`),
                })
              }
            />
            <text
              x={cx}
              y={cy - 4}
              textAnchor='middle'
              fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
              fontSize={11}
              fontWeight={700}
              className='pointer-events-none'
            >
              2027 Focus
            </text>
            <text
              x={cx}
              y={cy + 12}
              textAnchor='middle'
              fill={ECOSYSTEM_PALETTE_VARS.textSecondary}
              fontSize={10}
              className='pointer-events-none'
            >
              Root CEO
            </text>
          </svg>
        </div>

        {/* Accessible Department Quick-Inspect Buttons */}
        <div className='flex flex-wrap justify-center gap-1.5 mt-3'>
          {departments.map((dept) => (
            <Button
              key={dept.id}
              size='mini'
              type={selected?.id === dept.id ? 'primary' : 'secondary'}
              onClick={() =>
                setSelected({
                  id: dept.id,
                  kind: 'department',
                  title: dept.name,
                  subtitle: `${dept.projects.length} project(s)`,
                  linkedNotes: dept.projects.map((p) => p.goal || p.name),
                })
              }
            >
              {dept.name}
            </Button>
          ))}
        </div>
      </Card>

      {/* Right-hand Ask Root CEO & Linked Memory Drawer */}
      <Drawer
        width={400}
        visible={Boolean(selected)}
        title={
          selected ? `${selected.title} · ${t('ecosystem.canvas.askCeoDrawer', { defaultValue: 'Ask Root CEO' })}` : ''
        }
        footer={null}
        onCancel={() => setSelected(null)}
      >
        {selected && (
          <div className='flex flex-col gap-3'>
            <Tag size='small' color='arcoblue'>
              {selected.subtitle}
            </Tag>
            <div className='flex flex-col gap-1.5'>
              <div className='text-xs font-semibold text-t-primary'>
                {t('ecosystem.canvas.linkedArtifacts', { defaultValue: 'Linked 2027 Goals & Artifacts' })}
              </div>
              {selected.linkedNotes.length === 0 ? (
                <div className='text-xs text-t-tertiary'>No linked notes yet.</div>
              ) : (
                selected.linkedNotes.map((note) => (
                  <div key={note} className='p-2 rounded bg-2 border border-b-light text-xs text-t-primary'>
                    {note}
                  </div>
                ))
              )}
            </div>

            <div className='flex gap-2 mt-2'>
              <Input
                value={question}
                onChange={setQuestion}
                onPressEnter={handleAsk}
                placeholder={t('ecosystem.canvas.askCeoPlaceholder', {
                  defaultValue: 'Ask Root CEO about this focus branch...',
                })}
              />
              <Button
                type='primary'
                icon={<Send size={14} />}
                aria-label={t('common.send', { defaultValue: 'Send' })}
                onClick={handleAsk}
              />
            </div>

            {sentLog.length > 0 && (
              <div className='flex flex-col gap-1'>
                {sentLog.map((entry, idx) => (
                  <div key={`${entry}-${idx}`} className='text-[11px] text-t-secondary p-1.5 rounded bg-2'>
                    {entry}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
};
