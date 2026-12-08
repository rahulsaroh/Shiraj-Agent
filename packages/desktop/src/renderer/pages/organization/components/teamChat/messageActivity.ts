/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Separates legacy execution notices without hiding reply text or code examples. */
export const splitMessageActivity = (content: string): { reply: string; activity: string } => {
  const reply: string[] = [];
  const activity: string[] = [];
  let fence: string | null = null;
  const startupNotice =
    /^\s*(?:\[Starting agent [^\]]+\]|\[Using linked assistant: [^\]]+\]|\[Warning: Linked assistant [^\]]+Falling back to default selection\.\])\s*/;
  for (let line of content.split('\n')) {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      reply.push(line);
      continue;
    }
    if (!fence) {
      let notice = line.match(startupNotice);
      while (notice) {
        activity.push(notice[0].trim());
        line = line.slice(notice[0].length);
        notice = line.match(startupNotice);
      }
    }
    if (!fence && /^\s*(?:\[Tool: [^\]\r\n]+\]|Agent is waiting for permission\/answer:)/.test(line)) {
      activity.push(line);
    } else {
      reply.push(line);
    }
  }
  return { reply: activity.length ? reply.join('\n').trim() : content, activity: activity.join('\n') };
};
