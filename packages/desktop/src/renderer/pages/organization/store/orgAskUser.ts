/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Renderer-side `ask_user` answer handling (Phase R2).
 *
 * The main-process tool executor emits `org.askUser` events; this module only
 * interprets the user's chat answer (yes/no) and records an approved lineup
 * in the read model. It executes no tools — `assign_task` consumes the
 * recorded lineup in main via `approved_lineup_id`.
 */

import { recordApprovedLineupInStore } from './useOrgStore';

export type AskUserPayload = {
  asked: boolean;
  question: string;
  members?: unknown;
  suggestedMembers?: unknown;
  projectId?: string;
  project_id?: string;
};

/**
 * Handles user answer to an ask_user question.
 * When the question context was about recruiting members, records an approved lineup
 * and returns the answer text appended with approved_lineup_id=<id>.
 */
export function handleUserAnswerAsk(
  questionPayload: {
    question?: string;
    members?: unknown;
    suggestedMembers?: unknown;
    projectId?: string;
    project_id?: string;
  },
  userAnswer: string
): { answer: string; approvedLineupId?: string } {
  const members = questionPayload.suggestedMembers || questionPayload.members;
  const trimmed = userAnswer.trim();
  const hasAffirmativeStart = /^(yes|yeah|yep|sure|ok|okay|approve|approved|go ahead|proceed)\b/i.test(trimmed);
  const hasCaveat = /\b(but|except|not|don't|dont|without|skip|instead|only)\b/i.test(trimmed);
  const isApproved = hasAffirmativeStart && !hasCaveat;
  const projectId = questionPayload.projectId || questionPayload.project_id;

  if (members && isApproved) {
    const lineupId = recordApprovedLineupInStore(members, undefined, projectId);
    return {
      answer: `${trimmed} approved_lineup_id=${lineupId}`,
      approvedLineupId: lineupId,
    };
  }

  return { answer: userAnswer };
}
