/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Input, Message, Modal, Select, Tag, Tooltip } from '@arco-design/web-react';
import { LinkOne, Mail, Plus, Refresh } from '@icon-park/react';
import { ipcBridge } from '@/common';
import type {
  EmailRoutingMatchType,
  EmailRoutingMessage,
  EmailRoutingReplyMode,
  EmailRoutingRule,
  EmailRoutingState,
} from '@/common/emailRouting/types';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { OrgCardShell } from '@/renderer/pages/organization/rightSidebar/DockedOrgChat';

const DEPT_COLORS: Record<string, string> = {
  Legal: '#ef4444',
  Freelancing: '#10b981',
  Youtube: '#f97316',
  'Shiraj Life Website': '#06b6d4',
  'App Development': '#6366f1',
  'Social Media': '#ec4899',
  'Personal Mentor': '#eab308',
  'GitHub Repos': '#8b5cf6',
  Marketing: '#14b8a6',
  Communication: '#3b82f6',
};

const getDeptColor = (name: string): string => DEPT_COLORS[name] || '#6366f1';

type SenderGroup = {
  key: string;
  account: string;
  sender_name: string;
  sender_email: string;
  sender_domain: string;
  latest_subject: string;
  latest_date: string;
  count: number;
  route: EmailRoutingMessage['route'];
};

type ConnectorPath = {
  key: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  active: boolean;
  dimmed: boolean;
};

type ModalDraftState = {
  visible: boolean;
  title: string;
  account: string;
  matchType: EmailRoutingMatchType;
  matchValue: string;
  quickEmail: string;
  quickDomain: string;
  departmentId: string;
  projectId: string;
  replyMode: EmailRoutingReplyMode;
  searchHistory: boolean;
  dispatchTask: boolean;
};

const EMPTY_STATE: EmailRoutingState = {
  mailcraft_connected: false,
  mailcraft_error: null,
  accounts: [],
  configured_accounts: [],
  emails: [],
  rules: [],
};

const EmailRoutingPage: React.FC = () => {
  const { hierarchy, organizationProjects, projects: scopedProjects } = useOrgStore();
  const orgProjects = organizationProjects ?? scopedProjects;

  const departments = useMemo(
    () =>
      hierarchy.departments.map((dept) => ({
        id: dept.id,
        name: dept.name,
        projects: orgProjects.filter((p) => p.departmentId === dept.id).map((p) => ({ id: p.id, name: p.name })),
      })),
    [hierarchy.departments, orgProjects]
  );

  const [state, setState] = useState<EmailRoutingState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [saving, setSaving] = useState(false);

  const [viewMode, setViewMode] = useState<'senders' | 'messages'>('senders');
  const [filterMode, setFilterMode] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [hoveredMailKey, setHoveredMailKey] = useState<string | null>(null);
  const [hoveredDeptId, setHoveredDeptId] = useState<string | null>(null);
  const [expandedDepts, setExpandedDepts] = useState<Set<string>>(() => new Set(['Legal']));

  const boardRef = useRef<HTMLDivElement | null>(null);
  const mailListRef = useRef<HTMLDivElement | null>(null);
  const deptListRef = useRef<HTMLDivElement | null>(null);
  const mailItemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const deptItemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [connectors, setConnectors] = useState<ConnectorPath[]>([]);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const [modal, setModal] = useState<ModalDraftState>({
    visible: false,
    title: 'Link Sender to Department & Project',
    account: 'all',
    matchType: 'sender_domain',
    matchValue: '',
    quickEmail: '',
    quickDomain: '',
    departmentId: '',
    projectId: '',
    replyMode: 'L1_draft_only',
    searchHistory: true,
    dispatchTask: true,
  });

  const loadState = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await ipcBridge.emailRouting.getState({ refresh: forceRefresh });
      if (res.success === true) {
        setState(res.data);
      } else {
        Message.error(res.error || 'Failed to load email routing state.');
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadState(false);
  }, [loadState]);

  const allAccountEmails = useMemo(() => {
    const set = new Set<string>();
    for (const acc of state.accounts) {
      if (acc.email) set.add(acc.email);
    }
    for (const acc of state.configured_accounts) {
      if (acc) set.add(acc);
    }
    return Array.from(set);
  }, [state.accounts, state.configured_accounts]);

  const filteredEmails = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.emails.filter((e) => {
      if (accountFilter !== 'all' && e.account.toLowerCase() !== accountFilter.toLowerCase()) return false;
      if (filterMode === 'linked' && !e.route) return false;
      if (filterMode === 'unlinked' && e.route) return false;
      if (selectedDeptId && (!e.route || e.route.department_id !== selectedDeptId)) return false;
      if (q) {
        const hay =
          `${e.sender_name} ${e.sender_email} ${e.sender_domain} ${e.subject} ${e.route ? `${e.route.department_name} ${e.route.project_name}` : ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.emails, accountFilter, filterMode, selectedDeptId, searchQuery]);

  const senderGroups = useMemo<SenderGroup[]>(() => {
    const map = new Map<string, SenderGroup>();
    for (const e of filteredEmails) {
      const key = `${e.account}|${e.sender_email}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          account: e.account,
          sender_name: e.sender_name,
          sender_email: e.sender_email,
          sender_domain: e.sender_domain,
          latest_subject: e.subject,
          latest_date: e.date,
          count: 1,
          route: e.route,
        });
      } else {
        existing.count += 1;
        if (!existing.route && e.route) existing.route = e.route;
      }
    }
    return Array.from(map.values()).toSorted((a, b) => (b.route ? 1 : 0) - (a.route ? 1 : 0) || b.count - a.count);
  }, [filteredEmails]);

  const emailCountByDept = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of state.emails) {
      if (e.route?.department_id) {
        counts[e.route.department_id] = (counts[e.route.department_id] || 0) + 1;
      }
    }
    return counts;
  }, [state.emails]);

  const sortedDepartments = useMemo(() => {
    return [...departments].toSorted((a, b) => {
      const cntDiff = (emailCountByDept[b.id] || 0) - (emailCountByDept[a.id] || 0);
      if (cntDiff !== 0) return cntDiff;
      const aRules = state.rules.filter((r) => r.department_id === a.id).length;
      const bRules = state.rules.filter((r) => r.department_id === b.id).length;
      return bRules - aRules;
    });
  }, [departments, emailCountByDept, state.rules]);

  const linkedTotal = useMemo(() => state.emails.filter((e) => Boolean(e.route)).length, [state.emails]);

  const recomputeConnectors = useCallback(() => {
    const board = boardRef.current;
    const mailList = mailListRef.current;
    const deptList = deptListRef.current;
    if (!board || !mailList || !deptList) return;

    const br = board.getBoundingClientRect();
    const mlr = mailList.getBoundingClientRect();
    const dlr = deptList.getBoundingClientRect();
    setSvgSize({ w: br.width, h: br.height });

    const next: ConnectorPath[] = [];
    const deptNameById = new Map(departments.map((d) => [d.id, d.name]));

    const entries: Array<{ key: string; deptId: string }> =
      viewMode === 'senders'
        ? senderGroups
            .filter((g) => Boolean(g.route?.department_id))
            .map((g) => ({ key: g.key, deptId: g.route!.department_id }))
        : filteredEmails
            .filter((e) => Boolean(e.route?.department_id))
            .map((e) => ({ key: `msg-${e.id}`, deptId: e.route!.department_id }));

    for (const item of entries) {
      const mEl = mailItemRefs.current.get(item.key);
      const dEl = deptItemRefs.current.get(item.deptId);
      if (!mEl || !dEl) continue;
      const mr = mEl.getBoundingClientRect();
      const dr = dEl.getBoundingClientRect();
      if (mr.bottom < mlr.top + 4 || mr.top > mlr.bottom - 4) continue;
      if (dr.bottom < dlr.top + 4 || dr.top > dlr.bottom - 4) continue;

      const x1 = mr.right - br.left;
      const y1 = (mr.top + mr.bottom) / 2 - br.top;
      const x2 = dr.left - br.left;
      const y2 = (dr.top + dr.bottom) / 2 - br.top;
      const dx = Math.max(36, (x2 - x1) * 0.55);

      const isActive = Boolean(hoveredMailKey && hoveredMailKey === item.key);
      const isDimmed = Boolean(hoveredMailKey && hoveredMailKey !== item.key);
      next.push({
        key: `${item.key}->${item.deptId}`,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        x1,
        y1,
        x2,
        y2,
        color: getDeptColor(deptNameById.get(item.deptId) || ''),
        active: isActive,
        dimmed: isDimmed,
      });
    }
    setConnectors(next);
  }, [departments, viewMode, senderGroups, filteredEmails, hoveredMailKey]);

  useEffect(() => {
    const raf = requestAnimationFrame(recomputeConnectors);
    const onResize = () => requestAnimationFrame(recomputeConnectors);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [recomputeConnectors, expandedDepts, selectedDeptId, state]);

  const openLinkModalForSender = (params: {
    account: string;
    email: string;
    domain: string;
    deptId?: string;
    projId?: string;
  }) => {
    const targetDeptId = params.deptId || departments[0]?.id || '';
    const targetDept = departments.find((d) => d.id === targetDeptId);
    setModal({
      visible: true,
      title: 'Link Sender to Department & Project',
      account: params.account || 'all',
      matchType: 'sender_domain',
      matchValue: params.domain || params.email,
      quickEmail: params.email,
      quickDomain: params.domain,
      departmentId: targetDeptId,
      projectId: params.projId || '',
      replyMode: targetDept?.name === 'Legal' ? 'L0_alert_only' : 'L1_draft_only',
      searchHistory: true,
      dispatchTask: true,
    });
  };

  const openLinkModalForDept = (deptId: string, projId = '') => {
    const targetDept = departments.find((d) => d.id === deptId);
    setModal({
      visible: true,
      title: `Link Sender → ${targetDept?.name || 'Department'}`,
      account: 'all',
      matchType: 'sender_domain',
      matchValue: '',
      quickEmail: '',
      quickDomain: '',
      departmentId: deptId,
      projectId: projId,
      replyMode: targetDept?.name === 'Legal' ? 'L0_alert_only' : 'L1_draft_only',
      searchHistory: true,
      dispatchTask: true,
    });
  };

  const handleSaveRule = async () => {
    const matchValue = modal.matchValue.trim();
    const dept = departments.find((d) => d.id === modal.departmentId);
    if (!matchValue) {
      Message.warning('Enter a sender email, domain, keyword, or ref token.');
      return;
    }
    if (!dept) {
      Message.warning('Select a target department.');
      return;
    }
    const proj = dept.projects.find((p) => p.id === modal.projectId);
    setSaving(true);
    try {
      const res = await ipcBridge.emailRouting.saveRule({
        account: modal.account || 'all',
        match_type: modal.matchType,
        match_value: matchValue,
        department_id: dept.id,
        department_name: dept.name,
        project_id: proj?.id || '',
        project_name: proj?.name || '(Department General)',
        reply_mode: dept.name === 'Legal' ? 'L0_alert_only' : modal.replyMode,
        search_history: modal.searchHistory,
        dispatch_task: modal.dispatchTask,
      });
      if (res.success === false) {
        Message.error(res.error || 'Failed to save routing rule.');
        return;
      }
      setModal((prev) => ({ ...prev, visible: false }));
      Message.success(`Linked "${matchValue}" → ${dept.name} / ${proj?.name || 'Department General'}`);
      await loadState(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (rule: EmailRoutingRule) => {
    const res = await ipcBridge.emailRouting.deleteRule(rule.id);
    if (res.success === true) {
      Message.success(`Removed link for "${rule.match_value}"`);
      await loadState(false);
    } else {
      Message.error(res.error || 'Failed to remove rule.');
    }
  };

  const handleLaunchMailCraft = async () => {
    setLaunching(true);
    try {
      const res = await ipcBridge.emailRouting.launchMailCraft();
      if (res.success === true) {
        Message.info('Starting MailCraft with MCP port 7991…');
        setTimeout(() => {
          void loadState(true);
        }, 3000);
      } else {
        Message.error(res.error || 'Could not launch MailCraft.');
      }
    } finally {
      setLaunching(false);
    }
  };

  const modalDept = departments.find((d) => d.id === modal.departmentId);

  return (
    <OrgCardShell cardId='email_routing' cardTitle='Email ↔ Department Routing' routePath='/email-routing'>
      <div className='flex flex-col h-full min-h-0 w-full bg-[var(--color-bg-1)] text-t-primary overflow-hidden'>
        {/* Header Bar */}
        <div className='shrink-0 px-20px py-14px border-b border-[var(--color-border-2)] bg-[var(--color-bg-2)] flex flex-wrap items-center justify-between gap-12px'>
          <div className='flex flex-col gap-3px min-w-0'>
            <div className='flex items-center gap-10px flex-wrap'>
              <Mail size={18} theme='outline' className='text-primary shrink-0' />
              <h1 className='m-0 text-17px font-700 tracking-tight text-t-primary'>Email ↔ Department Routing</h1>
              <Tag size='small' color={state.mailcraft_connected ? 'green' : 'red'} className='rounded-full font-600'>
                {state.mailcraft_connected
                  ? `MailCraft Live · ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}`
                  : 'MailCraft Offline'}
              </Tag>
              {!state.mailcraft_connected && (
                <Button size='mini' type='primary' loading={launching} onClick={() => void handleLaunchMailCraft()}>
                  Launch MailCraft
                </Button>
              )}
            </div>
            <div className='text-12px text-t-tertiary'>
              Left: live MailCraft mails &amp; senders · Right: Organization Departments &amp; Projects · All links sync
              to <code>routing-overrides.yaml</code> &amp; <code>ROUTING-BOARD.md</code> (Draft-Only mode).
            </div>
          </div>

          <div className='flex items-center gap-8px flex-wrap'>
            <div className='px-10px py-4px rounded-8px border border-[var(--color-border-2)] bg-fill-1 text-12px text-t-secondary'>
              <strong className='text-t-primary mr-4px'>{state.emails.length}</strong>Mails
            </div>
            <div className='px-10px py-4px rounded-8px border border-[var(--color-border-2)] bg-fill-1 text-12px text-t-secondary'>
              <strong className='text-[#10b981] mr-4px'>{linkedTotal}</strong>Linked
            </div>
            <div className='px-10px py-4px rounded-8px border border-[var(--color-border-2)] bg-fill-1 text-12px text-t-secondary'>
              <strong className='text-[#f59e0b] mr-4px'>{state.emails.length - linkedTotal}</strong>Unlinked
            </div>
            <div className='px-10px py-4px rounded-8px border border-[var(--color-border-2)] bg-fill-1 text-12px text-t-secondary'>
              <strong className='text-primary mr-4px'>{state.rules.length}</strong>Rules
            </div>
          </div>
        </div>

        {/* Filter & Action Toolbar */}
        <div className='shrink-0 px-20px py-10px border-b border-[var(--color-border-2)] flex flex-wrap items-center gap-8px bg-[var(--color-bg-1)]'>
          <div className='inline-flex p-2px rounded-8px border border-[var(--color-border-2)] bg-fill-1'>
            <Button
              size='mini'
              type={viewMode === 'senders' ? 'primary' : 'text'}
              onClick={() => setViewMode('senders')}
            >
              By Sender
            </Button>
            <Button
              size='mini'
              type={viewMode === 'messages' ? 'primary' : 'text'}
              onClick={() => setViewMode('messages')}
            >
              By Email
            </Button>
          </div>

          <div className='inline-flex p-2px rounded-8px border border-[var(--color-border-2)] bg-fill-1'>
            {(['all', 'linked', 'unlinked'] as const).map((f) => (
              <Button key={f} size='mini' type={filterMode === f ? 'primary' : 'text'} onClick={() => setFilterMode(f)}>
                {f === 'all' ? 'All' : f === 'linked' ? 'Linked' : 'Unlinked'}
              </Button>
            ))}
          </div>

          <Select
            size='small'
            style={{ width: 220 }}
            value={accountFilter}
            onChange={(val) => setAccountFilter(String(val))}
          >
            <Select.Option value='all'>All Accounts ({allAccountEmails.length})</Select.Option>
            {allAccountEmails.map((acc) => (
              <Select.Option key={acc} value={acc}>
                {acc}
              </Select.Option>
            ))}
          </Select>

          <Input.Search
            size='small'
            allowClear
            placeholder='Search sender, domain, subject, or department…'
            value={searchQuery}
            onChange={setSearchQuery}
            style={{ flex: 1, minWidth: 200 }}
          />

          <Button
            size='small'
            type='primary'
            icon={<Plus size={13} />}
            onClick={() => openLinkModalForDept(departments[0]?.id || '')}
          >
            Link Any Sender / Domain
          </Button>

          <Button size='small' loading={refreshing} icon={<Refresh size={13} />} onClick={() => void loadState(true)}>
            Refresh
          </Button>
        </div>

        {/* Main Split Visual Card + Center SVG Connectors */}
        <div
          ref={boardRef}
          className='relative flex-1 min-h-0 px-20px py-16px grid grid-cols-[minmax(0,1.15fr)_76px_minmax(0,1fr)] gap-0 overflow-hidden'
        >
          {/* Center SVG Connector Overlay */}
          <svg
            width={svgSize.w}
            height={svgSize.h}
            className='pointer-events-none absolute inset-0 z-10 overflow-visible'
          >
            {connectors.map((c) => {
              const opacity = c.active ? 0.95 : c.dimmed ? 0.14 : 0.45;
              const sw = c.active ? 3 : 1.8;
              return (
                <g key={c.key}>
                  <path d={c.d} fill='none' stroke={c.color} strokeWidth={sw} strokeOpacity={opacity} />
                  <circle cx={c.x1} cy={c.y1} r={c.active ? 4 : 2.6} fill={c.color} fillOpacity={opacity} />
                  <circle cx={c.x2} cy={c.y2} r={c.active ? 4 : 2.6} fill={c.color} fillOpacity={opacity} />
                </g>
              );
            })}
          </svg>

          {/* LEFT COLUMN: Live Mails / Senders */}
          <div className='flex flex-col min-h-0 rounded-12px border border-[var(--color-border-2)] bg-[var(--color-bg-2)] overflow-hidden z-20'>
            <div className='shrink-0 px-14px py-10px border-b border-[var(--color-border-2)] flex items-center justify-between'>
              <span className='text-14px font-700'>
                {viewMode === 'senders'
                  ? `Incoming Senders (${senderGroups.length})`
                  : `Incoming Emails (${filteredEmails.length})`}
              </span>
              <span className='text-11.5px text-t-tertiary'>Click &ldquo;Link&rdquo; on any row to route it</span>
            </div>

            <div
              ref={mailListRef}
              onScroll={() => requestAnimationFrame(recomputeConnectors)}
              className='flex-1 min-h-0 overflow-y-auto p-12px flex flex-col gap-8px'
            >
              {loading ? (
                <div className='py-32px text-center text-13px text-t-tertiary'>Loading live mails from MailCraft…</div>
              ) : !state.mailcraft_connected && state.emails.length === 0 ? (
                <div className='py-32px px-16px text-center flex flex-col items-center gap-10px'>
                  <div className='text-13px text-t-secondary'>
                    MailCraft control port (<code>127.0.0.1:7991</code>) is not running.
                  </div>
                  <Button type='primary' size='small' loading={launching} onClick={() => void handleLaunchMailCraft()}>
                    Launch MailCraft Now
                  </Button>
                </div>
              ) : (viewMode === 'senders' ? senderGroups.length === 0 : filteredEmails.length === 0) ? (
                <div className='py-32px text-center text-13px text-t-tertiary'>
                  No mails match this filter.
                  {selectedDeptId && (
                    <div className='mt-8px'>
                      <Button size='mini' onClick={() => setSelectedDeptId(null)}>
                        Clear Department Filter
                      </Button>
                    </div>
                  )}
                </div>
              ) : viewMode === 'senders' ? (
                senderGroups.map((g) => {
                  const route = g.route;
                  const col = route ? getDeptColor(route.department_name) : undefined;
                  return (
                    <div
                      key={g.key}
                      ref={(el) => {
                        if (el) mailItemRefs.current.set(g.key, el);
                        else mailItemRefs.current.delete(g.key);
                      }}
                      onMouseEnter={() => {
                        setHoveredMailKey(g.key);
                        setHoveredDeptId(route?.department_id || null);
                      }}
                      onMouseLeave={() => {
                        setHoveredMailKey(null);
                        setHoveredDeptId(null);
                      }}
                      className='rounded-10px border border-[var(--color-border-2)] hover:border-primary bg-fill-1 p-10px transition-colors'
                    >
                      <div className='flex items-start justify-between gap-8px'>
                        <div className='min-w-0 flex-1'>
                          <div className='text-13px font-600 text-t-primary truncate'>{g.sender_name}</div>
                          <div className='text-11.5px text-t-tertiary truncate'>{g.sender_email}</div>
                        </div>
                        <Button
                          size='mini'
                          type={route ? 'secondary' : 'primary'}
                          icon={<LinkOne size={11} />}
                          onClick={() =>
                            openLinkModalForSender({
                              account: g.account,
                              email: g.sender_email,
                              domain: g.sender_domain,
                              deptId: route?.department_id,
                              projId: route?.project_id,
                            })
                          }
                        >
                          {route ? 'Change' : 'Link'}
                        </Button>
                      </div>
                      <div className='mt-5px text-12px text-t-secondary truncate' title={g.latest_subject}>
                        {g.latest_subject || '(No subject)'}
                      </div>
                      <div className='mt-7px flex flex-wrap items-center gap-6px'>
                        {route ? (
                          <span
                            className='inline-flex items-center px-8px py-2px rounded-full text-11px font-600 border'
                            style={{
                              color: col,
                              borderColor: `${col}66`,
                              backgroundColor: `${col}1a`,
                            }}
                          >
                            → {route.department_name} / {route.project_name}
                          </span>
                        ) : (
                          <Tag size='small'>Unlinked</Tag>
                        )}
                        <Tag size='small' color='arcoblue'>
                          {g.count} mail{g.count === 1 ? '' : 's'}
                        </Tag>
                        <span className='text-11px text-t-tertiary truncate'>{g.account}</span>
                      </div>
                    </div>
                  );
                })
              ) : (
                filteredEmails.map((e) => {
                  const key = `msg-${e.id}`;
                  const route = e.route;
                  const col = route ? getDeptColor(route.department_name) : undefined;
                  return (
                    <div
                      key={key}
                      ref={(el) => {
                        if (el) mailItemRefs.current.set(key, el);
                        else mailItemRefs.current.delete(key);
                      }}
                      onMouseEnter={() => {
                        setHoveredMailKey(key);
                        setHoveredDeptId(route?.department_id || null);
                      }}
                      onMouseLeave={() => {
                        setHoveredMailKey(null);
                        setHoveredDeptId(null);
                      }}
                      className='rounded-10px border border-[var(--color-border-2)] hover:border-primary bg-fill-1 p-10px transition-colors'
                    >
                      <div className='flex items-start justify-between gap-8px'>
                        <div className='min-w-0 flex-1'>
                          <div className='text-13px font-600 text-t-primary truncate'>
                            {e.sender_name} <span className='text-11px font-400 text-t-tertiary'>#{e.id}</span>
                          </div>
                          <div className='text-11.5px text-t-tertiary truncate'>{e.sender_email}</div>
                        </div>
                        <Button
                          size='mini'
                          type={route ? 'secondary' : 'primary'}
                          icon={<LinkOne size={11} />}
                          onClick={() =>
                            openLinkModalForSender({
                              account: e.account,
                              email: e.sender_email,
                              domain: e.sender_domain,
                              deptId: route?.department_id,
                              projId: route?.project_id,
                            })
                          }
                        >
                          {route ? 'Change' : 'Link'}
                        </Button>
                      </div>
                      <div className='mt-5px text-12px text-t-secondary truncate' title={e.subject}>
                        {e.subject || '(No subject)'}
                      </div>
                      <div className='mt-7px flex items-center justify-between gap-6px flex-wrap'>
                        <div className='flex flex-wrap items-center gap-6px'>
                          {route ? (
                            <span
                              className='inline-flex items-center px-8px py-2px rounded-full text-11px font-600 border'
                              style={{
                                color: col,
                                borderColor: `${col}66`,
                                backgroundColor: `${col}1a`,
                              }}
                            >
                              → {route.department_name} / {route.project_name}
                            </span>
                          ) : (
                            <Tag size='small'>Unlinked</Tag>
                          )}
                          <span className='text-11px text-t-tertiary'>{e.account}</span>
                        </div>
                        <span className='text-11px text-t-tertiary'>{(e.date || '').slice(0, 10)}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Spacer column for visual connector curves */}
          <div />

          {/* RIGHT COLUMN: Connected Departments & Projects */}
          <div className='flex flex-col min-h-0 rounded-12px border border-[var(--color-border-2)] bg-[var(--color-bg-2)] overflow-hidden z-20'>
            <div className='shrink-0 px-14px py-10px border-b border-[var(--color-border-2)] flex items-center justify-between'>
              <span className='text-14px font-700'>Connected Departments &amp; Projects ({departments.length})</span>
              <span className='text-11.5px text-t-tertiary'>
                {selectedDeptId ? 'Filtered — click dept again to reset' : 'Click a department to filter'}
              </span>
            </div>

            <div
              ref={deptListRef}
              onScroll={() => requestAnimationFrame(recomputeConnectors)}
              className='flex-1 min-h-0 overflow-y-auto p-12px flex flex-col gap-8px'
            >
              {sortedDepartments.map((dept) => {
                const col = getDeptColor(dept.name);
                const deptRules = state.rules.filter((r) => r.department_id === dept.id);
                const mailCount = emailCountByDept[dept.id] || 0;
                const isSelected = selectedDeptId === dept.id;
                const isHovered = hoveredDeptId === dept.id;
                const isExpanded = expandedDepts.has(dept.name);

                return (
                  <div
                    key={dept.id}
                    ref={(el) => {
                      if (el) deptItemRefs.current.set(dept.id, el);
                      else deptItemRefs.current.delete(dept.id);
                    }}
                    style={{
                      borderLeft: `4px solid ${col}`,
                      boxShadow: isSelected || isHovered ? `0 0 0 1px ${col}` : undefined,
                    }}
                    className='rounded-10px border border-[var(--color-border-2)] bg-fill-1 p-11px transition-all'
                  >
                    <div
                      className='flex items-center justify-between gap-8px cursor-pointer'
                      onClick={() => setSelectedDeptId((prev) => (prev === dept.id ? null : dept.id))}
                    >
                      <div className='flex items-center gap-8px min-w-0'>
                        <span
                          className='inline-block size-9px rounded-full shrink-0'
                          style={{ backgroundColor: col }}
                        />
                        <span className='text-13.5px font-700 text-t-primary truncate'>{dept.name}</span>
                        <Tag size='small' color={mailCount > 0 ? 'arcoblue' : 'gray'}>
                          {mailCount} mail{mailCount === 1 ? '' : 's'}
                        </Tag>
                      </div>
                      <Button
                        size='mini'
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openLinkModalForDept(dept.id);
                        }}
                      >
                        + Link Here
                      </Button>
                    </div>

                    {/* Linked Senders / Rules */}
                    <div className='mt-8px flex flex-wrap gap-6px'>
                      {deptRules.length > 0 ? (
                        deptRules.map((rule) => (
                          <Tooltip
                            key={rule.id}
                            content={`Match: ${rule.match_type} "${rule.match_value}" (${rule.account}) · ${rule.reply_mode === 'L0_alert_only' ? 'L0 Alert-Only' : 'L1 Draft-Only'}`}
                          >
                            <Tag
                              size='small'
                              closable
                              onClose={() => void handleDeleteRule(rule)}
                              className='rounded-6px'
                            >
                              <span className='font-600'>{rule.match_value}</span>
                              <span className='mx-4px text-t-tertiary'>→</span>
                              <span className='text-primary'>{rule.project_name}</span>
                            </Tag>
                          </Tooltip>
                        ))
                      ) : (
                        <span className='text-11.5px text-t-tertiary'>No senders linked yet</span>
                      )}
                    </div>

                    {/* Expandable Projects */}
                    <div
                      className='mt-7px text-11.5px text-t-tertiary hover:text-t-primary cursor-pointer select-none'
                      onClick={() =>
                        setExpandedDepts((prev) => {
                          const next = new Set(prev);
                          if (next.has(dept.name)) next.delete(dept.name);
                          else next.add(dept.name);
                          return next;
                        })
                      }
                    >
                      {isExpanded ? '▾' : '▸'} {dept.projects.length} project{dept.projects.length === 1 ? '' : 's'}{' '}
                      {isExpanded ? '(click any project to link a sender)' : ''}
                    </div>

                    {isExpanded && dept.projects.length > 0 && (
                      <div className='mt-6px flex flex-wrap gap-5px'>
                        {dept.projects.map((proj) => (
                          <Button
                            key={proj.id}
                            size='mini'
                            type='outline'
                            className='!h-22px !px-8px !text-11px rounded-6px'
                            onClick={(ev) => {
                              ev.stopPropagation();
                              openLinkModalForDept(dept.id, proj.id);
                            }}
                          >
                            {proj.name}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Manual Link Modal */}
        <Modal
          visible={modal.visible}
          title={modal.title}
          okText='Save Routing Link'
          confirmLoading={saving}
          onOk={() => void handleSaveRule()}
          onCancel={() => setModal((prev) => ({ ...prev, visible: false }))}
          style={{ width: 520 }}
        >
          <div className='flex flex-col gap-12px'>
            <div className='text-12px text-t-tertiary'>
              Saves to <code>routing-rules.json</code>, syncs your account&apos;s <code>routing-overrides.yaml</code>{' '}
              &amp; <code>ROUTING-BOARD.md</code>. Replies remain strictly Draft-Only.
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Email Account Scope</div>
              <Select
                value={modal.account}
                onChange={(val) => setModal((p) => ({ ...p, account: String(val) }))}
                style={{ width: '100%' }}
              >
                <Select.Option value='all'>All Connected Accounts</Select.Option>
                {allAccountEmails.map((acc) => (
                  <Select.Option key={acc} value={acc}>
                    {acc}
                  </Select.Option>
                ))}
              </Select>
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Match Rule Type</div>
              <Select
                value={modal.matchType}
                onChange={(val) => setModal((p) => ({ ...p, matchType: val as EmailRoutingMatchType }))}
                style={{ width: '100%' }}
              >
                <Select.Option value='sender_domain'>
                  Entire Sender Domain (recommended, e.g. dmifinance.in)
                </Select.Option>
                <Select.Option value='sender_email'>Exact Sender Email (e.g. customercare@dmifinance.in)</Select.Option>
                <Select.Option value='keyword'>Subject / Snippet Keyword</Select.Option>
                <Select.Option value='case_ref'>Case / Ticket Ref Token</Select.Option>
              </Select>
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Match Value</div>
              <Input
                value={modal.matchValue}
                onChange={(val) => setModal((p) => ({ ...p, matchValue: val }))}
                placeholder='e.g. dmifinance.in or client@company.com'
              />
              {(modal.quickDomain || modal.quickEmail) && (
                <div className='mt-6px flex items-center gap-6px'>
                  {modal.quickDomain && (
                    <Button
                      size='mini'
                      onClick={() => setModal((p) => ({ ...p, matchType: 'sender_domain', matchValue: p.quickDomain }))}
                    >
                      Use Domain ({modal.quickDomain})
                    </Button>
                  )}
                  {modal.quickEmail && (
                    <Button
                      size='mini'
                      onClick={() => setModal((p) => ({ ...p, matchType: 'sender_email', matchValue: p.quickEmail }))}
                    >
                      Use Exact Email
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Target Department</div>
              <Select
                value={modal.departmentId}
                onChange={(val) => {
                  const nextId = String(val);
                  const nextDept = departments.find((d) => d.id === nextId);
                  setModal((p) => ({
                    ...p,
                    departmentId: nextId,
                    projectId: '',
                    replyMode: nextDept?.name === 'Legal' ? 'L0_alert_only' : 'L1_draft_only',
                  }));
                }}
                style={{ width: '100%' }}
              >
                {departments.map((d) => (
                  <Select.Option key={d.id} value={d.id}>
                    {d.name}
                  </Select.Option>
                ))}
              </Select>
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Target Project</div>
              <Select
                value={modal.projectId}
                onChange={(val) => setModal((p) => ({ ...p, projectId: String(val) }))}
                style={{ width: '100%' }}
                showSearch
              >
                <Select.Option value=''>(Department General)</Select.Option>
                {(modalDept?.projects ?? []).map((p) => (
                  <Select.Option key={p.id} value={p.id}>
                    {p.name}
                  </Select.Option>
                ))}
              </Select>
            </div>

            <div>
              <div className='text-12px font-600 mb-4px'>Reply Safety Mode</div>
              <Select
                value={modal.replyMode}
                onChange={(val) => setModal((p) => ({ ...p, replyMode: val as EmailRoutingReplyMode }))}
                style={{ width: '100%' }}
              >
                <Select.Option value='L1_draft_only'>
                  L1 — Draft-Only Reply in MailCraft (never auto-send)
                </Select.Option>
                <Select.Option value='L0_alert_only'>
                  L0 — Alert &amp; Preserve Only (Legal / Banking strict)
                </Select.Option>
              </Select>
            </div>

            <div className='flex flex-wrap gap-16px pt-4px'>
              <Checkbox
                checked={modal.searchHistory}
                onChange={(v) => setModal((p) => ({ ...p, searchHistory: Boolean(v) }))}
              >
                Search Incoming + Outgoing history
              </Checkbox>
              <Checkbox
                checked={modal.dispatchTask}
                onChange={(v) => setModal((p) => ({ ...p, dispatchTask: Boolean(v) }))}
              >
                Create Org Task in target project
              </Checkbox>
            </div>
          </div>
        </Modal>
      </div>
    </OrgCardShell>
  );
};

export default EmailRoutingPage;
