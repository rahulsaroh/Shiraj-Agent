/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type EmailRoutingMatchType = 'sender_domain' | 'sender_email' | 'keyword' | 'case_ref';

export type EmailRoutingReplyMode = 'L1_draft_only' | 'L0_alert_only';

export type EmailRoutingRule = {
  id: string;
  enabled: boolean;
  source: 'manual' | 'default';
  account: string; // 'all' or specific email address
  match_type: EmailRoutingMatchType;
  match_value: string;
  extra_keywords?: string[];
  department_id: string;
  department_name: string;
  project_id: string;
  project_name: string;
  owner_member_id?: string;
  handoff_folder?: string;
  reply_mode: EmailRoutingReplyMode;
  search_history: boolean;
  dispatch_task: boolean;
};

export type EmailRoutingMatch = {
  rule_id: string;
  department_id: string;
  department_name: string;
  project_id: string;
  project_name: string;
  reply_mode: EmailRoutingReplyMode;
  reason: string;
  source: 'manual' | 'default';
};

export type EmailRoutingAccount = {
  id: number;
  email: string;
  kind: string;
  unread: number;
  inbox_id: number | null;
  sent_id: number | null;
  drafts_id: number | null;
};

export type EmailRoutingMessage = {
  id: number;
  account: string;
  date: string;
  from_raw: string;
  sender_name: string;
  sender_email: string;
  sender_domain: string;
  subject: string;
  snippet: string;
  read: boolean;
  gmail_category: string;
  route: EmailRoutingMatch | null;
};

export type EmailRoutingState = {
  mailcraft_connected: boolean;
  mailcraft_error: string | null;
  accounts: EmailRoutingAccount[];
  configured_accounts: string[];
  emails: EmailRoutingMessage[];
  rules: EmailRoutingRule[];
};

export type SaveEmailRoutingRuleInput = {
  id?: string;
  account: string;
  match_type: EmailRoutingMatchType;
  match_value: string;
  extra_keywords?: string[];
  department_id: string;
  department_name: string;
  project_id?: string;
  project_name?: string;
  owner_member_id?: string;
  handoff_folder?: string;
  reply_mode?: EmailRoutingReplyMode;
  search_history?: boolean;
  dispatch_task?: boolean;
};

export type EmailRoutingIpcResult<T> = { success: true; data: T } | { success: false; error: string };

export const EMAIL_ROUTING_CHANNELS = {
  GET_STATE: 'emailRouting:getState',
  SAVE_RULE: 'emailRouting:saveRule',
  DELETE_RULE: 'emailRouting:deleteRule',
  LAUNCH_MAILCRAFT: 'emailRouting:launchMailCraft',
} as const;
