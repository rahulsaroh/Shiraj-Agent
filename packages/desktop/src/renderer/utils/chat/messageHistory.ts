import type { TMessage } from '@/common/chat/chatLib';
import { stripTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';

const ORG_TEAM_KNOWLEDGE_SUFFIX_RE =
  /\n{2,}---\n# Organization (?:team assignment|attached repository context)\b[\s\S]*$/;

function cleanHistoryContent(rawContent: string): string {
  const withoutTaskBreakdown = stripTaskBreakdownPrompt(rawContent);
  return withoutTaskBreakdown.replace(ORG_TEAM_KNOWLEDGE_SUFFIX_RE, '').trimEnd();
}

export function getConversationInputHistory(messages: TMessage[], conversation_id?: string): string[] {
  if (!conversation_id) {
    return [];
  }

  const history: string[] = [];
  const seen = new Set<string>();

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message.conversation_id !== conversation_id ||
      message.type !== 'text' ||
      message.position !== 'right' ||
      !message.content.content.trim()
    ) {
      continue;
    }

    const content = cleanHistoryContent(message.content.content);
    if (!content.trim() || seen.has(content)) {
      continue;
    }

    seen.add(content);
    history.push(content);
  }

  return history;
}

export function isCaretOnFirstLine(textarea: HTMLTextAreaElement): boolean {
  const selectionStart = textarea.selectionStart ?? 0;
  return !textarea.value.slice(0, selectionStart).includes('\n');
}

export function isCaretOnLastLine(textarea: HTMLTextAreaElement): boolean {
  const selectionEnd = textarea.selectionEnd ?? textarea.value.length;
  return !textarea.value.slice(selectionEnd).includes('\n');
}
