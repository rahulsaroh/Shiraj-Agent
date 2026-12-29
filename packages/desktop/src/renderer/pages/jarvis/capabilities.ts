/** Typed, allowlisted capabilities available to the Jarvis controller. */
export const destinations = {
  workplace: '/guid',
  home: '/guid',
  chat: '/guid',
  organization: '/organization',
  automation: '/automation',
  'scheduled tasks': '/automation',
  'email routing': '/email-routing',
  settings: '/settings/agent',
  models: '/settings/model',
  integrations: '/settings/extensions',
  updates: '/settings/system',
  approvals: '/approvals',
  jarvis: '/jarvis',
} as const;

export type JarvisExecutionMode = 'agent' | 'organization';

export type JarvisCommand =
  | { kind: 'navigate'; destination: keyof typeof destinations }
  | { kind: 'openCeo'; directive?: string }
  | {
      kind: 'openRecentChat';
      scope?: 'any' | 'project' | 'department' | 'ceo' | 'team';
      query?: string;
      directive?: string;
    }
  | { kind: 'organization'; target: 'department_head' | 'project_head'; name: string; directive?: string }
  | { kind: 'organizationTeam'; name: string; directive?: string }
  | { kind: 'clarifyTarget'; name: string }
  | { kind: 'listAutomation' }
  | { kind: 'setAutomation'; name: string; enabled: boolean }
  | { kind: 'scheduleAutomation'; name: string; department: string; expression: string; directive: string }
  | { kind: 'rescheduleAutomation'; name: string; expression: string }
  | { kind: 'listTasks' }
  | { kind: 'openTask'; name: string }
  | { kind: 'automationStatus'; name: string }
  | { kind: 'listModels' }
  | { kind: 'listIntegrations' }
  | { kind: 'setProvider'; name: string; enabled: boolean }
  | { kind: 'setProviderModel'; provider: string; model: string; enabled: boolean }
  | { kind: 'setIntegration'; name: string; enabled: boolean }
  | { kind: 'setSetting'; setting: 'notifications' | 'keep awake'; enabled: boolean }
  | { kind: 'checkUpdates' }
  | { kind: 'stop' }
  | { kind: 'approve'; always?: boolean }
  | { kind: 'deny' }
  | { kind: 'clearSession' }
  | { kind: 'setMode'; mode: JarvisExecutionMode }
  | { kind: 'desktopControl'; action: 'enable' | 'disable' | 'stop' | 'resume' | 'status' | 'use'; directive?: string }
  | { kind: 'pickWorkspace'; path?: string }
  | { kind: 'launchApp'; appName: string; action?: string }
  | { kind: 'goodMorningRoutine' }
  | { kind: 'goodNightRoutine' }
  | { kind: 'logHabit'; habitName: string; completed: boolean }
  | { kind: 'mentorOverview' }
  | { kind: 'personalDigest' };

const WAKE_WORD_PREFIX =
  /^(?:(?:hey|ok(?:ay)?|yo|hi|hello)[\s,]+)?jarvis[\s,.:!?-]*|^(?:(?:हे|ओके|हाय|हेलो)[\s,]+)?जार्विस[\s,.:!?।-]*/i;

const POLITE_PREFIX = /^(?:please|pls|kindly|कृपया|जरा)[\s,]+/i;
const TRAILING_PUNCTUATION = /[.!?।]+$/;
const DIRECTIVE_TAIL =
  /\s+(?:and|aur|और)\s+(?:(?:let'?s\s+)?(?:work on|start|ask|do|discuss|check|tell)|(?:puche|pucho|baat karo|kaam karo|पूछो|काम करो))\s+(.+)$/i;
const ENGLISH_OPEN_PREFIX =
  /^(?:open|go\s+to|show(?:\s+me)?|switch\s+to|resume|continue|bring\s+up|take\s+me\s+to)\s+(.+)$/i;
const HINDI_OPEN_SUFFIX =
  /^(.+?)\s+(?:(?:ko|को)\s+)?(?:kholo|khol\s+do|khol\s+dena|kholdo|dikhao|dikha\s+do|dikha\s+dena|dikhado|open\s+karo|open\s+kar\s+do|chalu\s+karo|chalu\s+kar\s+do|खोलो|खोल\s+दो|खोल\s+देना|दिखाओ|दिखा\s+दो|दिखा\s+देना|ओपन\s+करो|ओपन\s+कर\s+दो|चालू\s+करो|चालू\s+कर\s+दो)$/i;

const RECENCY_WORD =
  '(?:most\\s+)?(?:recent|latest|last|previous|pichl[aei]|aakhri|aakhiri|पिछल[ाीे]|आखिरी|हाल\\s+(?:का|की|के))';
const CHAT_WORD = '(?:chat|conversation|thread|session|चैट|बातचीत)';
const POSSESSIVE_WORD = '(?:the|my|a|an|our|mera|meri|mere|मेरा|मेरी|मेरे)';
const ROLE_WORD = '(?:head|lead|leader|ceo|प्रमुख|हेड|लीड)';
const ENTITY_TYPE_WORD = '(?:department|dept|project|team|विभाग|प्रोजेक्ट|टीम)';

const LEADING_CHAT_WRAPPER = new RegExp(
  `^(?:${POSSESSIVE_WORD}\\s+)?(?:${RECENCY_WORD}\\s+)?(?:${CHAT_WORD}\\s+)?(?:with|for|of|in|about)\\s+`,
  'i'
);
const LEADING_ROLE_OF = new RegExp(
  `^(?:${POSSESSIVE_WORD}\\s+)?(?:(?:organization|org)\\s+)?(?:${ENTITY_TYPE_WORD}\\s+)?${ROLE_WORD}\\s+(?:of|for)\\s+`,
  'i'
);
const TRAILING_POSTPOSITION_CHAT = new RegExp(
  `\\s+(?:(?:ka|ki|ke|का|की|के)|(?:ke\\s+saath|के\\s+साथ))\\s+(?:${RECENCY_WORD}\\s+)?${CHAT_WORD}$`,
  'i'
);
const TRAILING_CHAT_WORD = new RegExp(`\\s+(?:${RECENCY_WORD}\\s+)?${CHAT_WORD}$`, 'i');
const TRAILING_KO = /\s+(?:ko|को)$/i;
const TRAILING_ROLE_OR_TYPE = new RegExp(`\\s+(?:${ENTITY_TYPE_WORD}\\s+)?${ROLE_WORD}$`, 'i');
const TRAILING_ENTITY_TYPE = new RegExp(`\\s+${ENTITY_TYPE_WORD}$`, 'i');
const ROOT_CEO_PHRASE =
  /^(?:the\s+)?(?:(?:root|global|main|org|organization|company|मेन|मुख्य|रूट)\s+)?(?:ceo|सीईओ|chief\s+executive)(?:\s+(?:head|lead|chat|चैट))?$/i;
const GENERIC_RECENT_CHAT = new RegExp(
  `^(?:${POSSESSIVE_WORD}\\s+)?(?:${RECENCY_WORD}\\s+)?${CHAT_WORD}(?:\\s+(?:(?:with|for|of|in)\\s+)?(?:(?:any|all|koi\\s+bhi|kisi\\s+bhi|किसी\\s+भी|कोई\\s+भी)\\s+)?(?:(${ENTITY_TYPE_WORD})(?:\\s+${ROLE_WORD})?)?)?$`,
  'i'
);
const GENERIC_SCOPED_RECENT_CHAT = new RegExp(
  `^(?:${POSSESSIVE_WORD}\\s+)?(?:(?:any|koi\\s+bhi|kisi\\s+bhi|किसी\\s+भी|कोई\\s+भी)\\s+)?(?:${RECENCY_WORD}\\s+)?(${ENTITY_TYPE_WORD})(?:\\s+${ROLE_WORD})?(?:\\s+(?:ka|ki|ke|का|की|के))?(?:\\s+${RECENCY_WORD})?(?:\\s+${CHAT_WORD})?$`,
  'i'
);
const RELATIONAL_CHAT_CUE = new RegExp(
  `(?:${RECENCY_WORD}\\s+${CHAT_WORD}|${CHAT_WORD}\\s+(?:with|for|of)|(?:ka|ki|ke|का|की|के|ke\\s+saath|के\\s+साथ)\\s+(?:${RECENCY_WORD}\\s+)?${CHAT_WORD})`,
  'i'
);

type OpenIntent = { target: string; directive?: string };

function normalizeEntityText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function tokenizeEntityText(value: string): string[] {
  return normalizeEntityText(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function extractOpenIntent(prompt: string): OpenIntent | null {
  let body = stripWakeWord(prompt).command.replace(POLITE_PREFIX, '').replace(TRAILING_PUNCTUATION, '').trim();
  if (!body) return null;

  let directive: string | undefined;
  const tailMatch = DIRECTIVE_TAIL.exec(body);
  if (tailMatch) {
    directive = tailMatch[1].trim();
    body = body.slice(0, tailMatch.index).trim();
  }

  const englishMatch = ENGLISH_OPEN_PREFIX.exec(body);
  if (englishMatch) {
    return { target: englishMatch[1].trim(), directive };
  }

  const hindiMatch = HINDI_OPEN_SUFFIX.exec(body);
  if (hindiMatch) {
    return { target: hindiMatch[1].trim(), directive };
  }

  return null;
}

function stripChatWrappers(raw: string): string {
  let cleaned = raw.trim().replace(TRAILING_PUNCTUATION, '');
  let previous = '';
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned
      .replace(LEADING_CHAT_WRAPPER, '')
      .replace(TRAILING_POSTPOSITION_CHAT, '')
      .replace(TRAILING_CHAT_WORD, '')
      .replace(TRAILING_KO, '')
      .trim();
  }
  return cleaned;
}

function cleanEntitySuffix(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/^the\s+/i, '')
    .replace(TRAILING_KO, '')
    .trim();
  const strippedRole = cleaned.replace(TRAILING_ROLE_OR_TYPE, '').trim();
  if (strippedRole) cleaned = strippedRole;
  const strippedType = cleaned.replace(TRAILING_ENTITY_TYPE, '').trim();
  if (strippedType) cleaned = strippedType;
  return cleaned;
}

function cleanTargetPhrase(raw: string): string {
  let cleaned = stripChatWrappers(raw);
  cleaned = cleaned
    .replace(LEADING_ROLE_OF, '')
    .replace(/^the\s+/i, '')
    .trim();
  return cleanEntitySuffix(cleaned);
}

function mapEntityScope(word?: string): 'any' | 'project' | 'department' | 'team' {
  const lower = (word ?? '').toLowerCase();
  if (lower === 'project' || lower === 'प्रोजेक्ट') return 'project';
  if (lower === 'department' || lower === 'dept' || lower === 'विभाग') return 'department';
  if (lower === 'team' || lower === 'टीम') return 'team';
  return 'any';
}

function mapEntityType(word: string): 'department' | 'project' | 'team' {
  const lower = word.toLowerCase();
  if (lower === 'project' || lower === 'प्रोजेक्ट') return 'project';
  if (lower === 'team' || lower === 'टीम') return 'team';
  return 'department';
}

/** Strip an optional "Hey Jarvis" / "Jarvis" (English or Hindi) wake phrase from spoken input. */
export function stripWakeWord(transcript: string): { matched: boolean; command: string } {
  const trimmed = transcript.trim();
  if (!trimmed) return { matched: false, command: '' };
  const match = WAKE_WORD_PREFIX.exec(trimmed);
  if (!match) return { matched: false, command: trimmed };
  return { matched: true, command: trimmed.slice(match[0].length).trim() };
}

/** Jarvis stays available across all authenticated Workplace and Organization routes. */
export function isJarvisRouteAllowed(pathname: string, _scope: 'workplace' | 'organization'): boolean {
  if (pathname === '/jarvis' || pathname === '/organization' || pathname === '/guid') return true;
  return /^\/(?:conversation(?:\/|$)|team(?:\/|$)|settings(?:\/|$)|automation$|approvals$|today$|costs$|pipeline(?:\/|$)|runs$)/.test(
    pathname
  );
}

function recurringExpression(day: string, time: string): string | undefined {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(time.trim());
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const period = match[3]?.toLowerCase();
  if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12))) return undefined;
  if (period) hour = (hour % 12) + (period === 'pm' ? 12 : 0);
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const weekday = weekdays.indexOf(day.toLowerCase());
  return `${minute} ${hour} * * ${weekday < 0 ? '*' : weekday}`;
}

/** Resolve explicit commands without guessing an entity or accepting arbitrary routes. */
export function resolveJarvisCommand(prompt: string): JarvisCommand | null {
  const text = stripWakeWord(prompt).command.replace(POLITE_PREFIX, '').replace(TRAILING_PUNCTUATION, '').trim();
  const normalized = text.toLowerCase();

  if (/^(?:stop|cancel|abort|halt|never\s*mind|stop\s+talking|quiet|be\s+quiet|shut\s+up)$/.test(normalized)) {
    return { kind: 'stop' };
  }
  if (/^(?:approve\s+always|allow\s+always|always\s+allow)$/.test(normalized)) {
    return { kind: 'approve', always: true };
  }
  if (/^(?:approve|allow|yes\s+proceed|go\s+ahead|confirm|accept|permit)$/.test(normalized)) {
    return { kind: 'approve', always: false };
  }
  if (/^(?:deny|reject|decline|don'?t\s+allow|do\s+not\s+allow|refuse)$/.test(normalized)) {
    return { kind: 'deny' };
  }
  if (/^(?:clear\s+history|new\s+session|reset\s+jarvis|start\s+over|clear\s+chat)$/.test(normalized)) {
    return { kind: 'clearSession' };
  }
  if (/^(?:switch\s+to\s+|use\s+|enable\s+)?(?:autonomous|agent)\s+mode$/.test(normalized)) {
    return { kind: 'setMode', mode: 'agent' };
  }
  if (/^(?:switch\s+to\s+|use\s+|enable\s+)?(?:org|organization)\s+mode$/.test(normalized)) {
    return { kind: 'setMode', mode: 'organization' };
  }
  if (/^(?:enable|turn\s+on|start|activate)\s+(?:desktop|pc|computer|gui|screen)\s+control$/.test(normalized)) {
    return { kind: 'desktopControl', action: 'enable' };
  }
  if (/^(?:disable|turn\s+off|deactivate)\s+(?:desktop|pc|computer|gui|screen)\s+control$/.test(normalized)) {
    return { kind: 'desktopControl', action: 'disable' };
  }
  if (/^(?:pause|emergency\s+stop|halt)\s+(?:desktop|pc|computer|gui|screen)\s+control$/.test(normalized)) {
    return { kind: 'desktopControl', action: 'stop' };
  }
  if (/^(?:resume|unpause|continue)\s+(?:desktop|pc|computer|gui|screen)\s+control$/.test(normalized)) {
    return { kind: 'desktopControl', action: 'resume' };
  }
  if (
    /^(?:(?:desktop|pc|computer)\s+control\s+status|is\s+(?:desktop|pc|computer)\s+control\s+(?:on|enabled|active))$/.test(
      normalized
    )
  ) {
    return { kind: 'desktopControl', action: 'status' };
  }
  const desktopUseMatch =
    /^(?:(?:call|use|invoke|run|start|activate|launch|open|connect\s+to)\s+(?:the\s+)?(?:desktop|pc|computer|gui)\s+mcp(?:\s+(?:and|to)\s+(.+))?|(?:use|control|operate|take\s+(?:over|control\s+of))\s+(?:my|the)\s+(?:desktop|screen|pc)(?:\s+(?:and|to)\s+(.+))?|(?:take|capture|grab)\s+(?:a\s+)?screenshot(?:\s+of\s+(?:my|the)\s+screen)?(?:\s+(?:and|to)\s+(.+))?|(?:look\s+at|inspect|see)\s+(?:my|the)\s+screen(?:\s+(?:and|to)\s+(.+))?)$/i.exec(
      text
    );
  if (desktopUseMatch) {
    const directive = (
      desktopUseMatch[1] ||
      desktopUseMatch[2] ||
      desktopUseMatch[3] ||
      desktopUseMatch[4] ||
      ''
    ).trim();
    return { kind: 'desktopControl', action: 'use', ...(directive ? { directive } : {}) };
  }
  if (/^(?:pick|select|choose|change)\s+(?:a\s+)?(?:workspace|folder|project\s+folder|directory)$/.test(normalized)) {
    return { kind: 'pickWorkspace' };
  }
  if (
    /^(?:hey\s+)?good\s+morning(?:\s+routine|\s+briefing)?$|^morning\s+briefing$|^start\s+(?:my\s+)?morning\s+routine$/.test(
      normalized
    )
  ) {
    return { kind: 'goodMorningRoutine' };
  }
  if (
    /^(?:let'?s\s+start\s+(?:the\s+)?|start\s+(?:the\s+|my\s+)?)?good\s+night(?:\s+routine)?$|^night\s+routine$|^evening\s+check[\s-]?in$/.test(
      normalized
    )
  ) {
    return { kind: 'goodNightRoutine' };
  }
  if (
    /^(?:(?:check|read|show|give\s+me)\s+(?:my\s+)?)?(?:personal|mail|email|inbox|social|daily\s+inbox|instagram|facebook|whatsapp)\s+digest$|^how\s+many\s+(?:unread\s+)?(?:messages|emails|notifications|dms)\s+(?:do\s+i\s+have|on\s+(?:instagram|facebook|whatsapp|mail|gmail))$/.test(
      normalized
    )
  ) {
    return { kind: 'personalDigest' };
  }
  if (
    /^(?:mentor\s+(?:overview|status|report|briefing)|how\s+many\s+(?:youtube\s+)?channels\s+(?:am\s+i|are\s+we)\s+working\s+on|status\s+of\s+all\s+(?:my\s+)?departments)$/.test(
      normalized
    )
  ) {
    return { kind: 'mentorOverview' };
  }
  const logHabitMatch =
    /^(?:log|mark)\s+(?:habit\s+)?(.+?)(?:\s+as\s+(?:done|completed|complete|missed|not\s+done))?$/i.exec(text);
  if (logHabitMatch) {
    const isMissed = /\b(?:missed|not\s+done)\b$/i.test(text);
    const habitName = logHabitMatch[1].replace(/\s+(?:done|completed|complete)$/i, '').trim();
    if (habitName) return { kind: 'logHabit', habitName, completed: !isMissed };
  }
  const launchAppMatch = /^(?:launch|start)\s+(?:app\s+)?(.+?)(?:\s+and\s+(.+))?$/i.exec(text);
  if (launchAppMatch && !/^(?:automation|scheduled task|good\s+night|morning|over)$/i.test(launchAppMatch[1].trim())) {
    return {
      kind: 'launchApp',
      appName: launchAppMatch[1].trim(),
      ...(launchAppMatch[2] ? { action: launchAppMatch[2].trim().toLowerCase().replace(/\s+/g, '_') } : {}),
    };
  }
  const setWorkspace = /^(?:set|switch|change)\s+(?:the\s+)?(?:workspace|folder|directory)\s+(?:to\s+)?(.+)$/i.exec(
    text
  );
  if (setWorkspace) return { kind: 'pickWorkspace', path: setWorkspace[1].trim() };

  if (/^(?:check(?: for)?|look for) (?:app )?updates$/.test(normalized)) return { kind: 'checkUpdates' };
  if (/^(?:list|show) (?:my )?(?:automations|scheduled tasks)$/.test(normalized)) return { kind: 'listAutomation' };
  if (/^(?:list|show) (?:my )?(?:organization )?tasks$/.test(normalized)) return { kind: 'listTasks' };
  const task = /^(?:open|show) (?:organization )?task (.+)$/i.exec(text);
  if (task) return { kind: 'openTask', name: task[1] };
  const status = /^(?:show )?status (?:of|for) (?:automation|scheduled task) (.+)$/i.exec(text);
  if (status) return { kind: 'automationStatus', name: status[1] };
  if (/^(?:list|show) (?:my )?(?:models|model providers)$/.test(normalized)) return { kind: 'listModels' };
  if (/^(?:list|show) (?:my )?(?:integrations|extensions)$/.test(normalized)) return { kind: 'listIntegrations' };
  const model = /^(enable|disable|turn on|turn off) model (.+?) (?:in|from) provider (.+)$/i.exec(text);
  if (model)
    return {
      kind: 'setProviderModel',
      model: model[2],
      provider: model[3],
      enabled: model[1].toLowerCase() === 'enable' || model[1].toLowerCase() === 'turn on',
    };
  const provider = /^(enable|disable|turn on|turn off) provider (.+)$/i.exec(text);
  if (provider)
    return {
      kind: 'setProvider',
      name: provider[2],
      enabled: provider[1].toLowerCase() === 'enable' || provider[1].toLowerCase() === 'turn on',
    };
  const integration = /^(enable|disable|turn on|turn off) (?:integration|extension) (.+)$/i.exec(text);
  if (integration)
    return {
      kind: 'setIntegration',
      name: integration[2],
      enabled: integration[1].toLowerCase() === 'enable' || integration[1].toLowerCase() === 'turn on',
    };
  const setting = /^(enable|disable|turn on|turn off) (notifications|keep awake)$/.exec(normalized);
  if (setting)
    return {
      kind: 'setSetting',
      setting: setting[2] as 'notifications' | 'keep awake',
      enabled: setting[1] === 'enable' || setting[1] === 'turn on',
    };
  const automation = /^(pause|resume) (?:automation|scheduled task) (.+)$/i.exec(text);
  if (automation)
    return { kind: 'setAutomation', name: automation[2], enabled: automation[1].toLowerCase() === 'resume' };
  const schedule = /^schedule (.+?) for department (.+?) using cron (.+?):\s*(.+)$/i.exec(text);
  if (schedule)
    return {
      kind: 'scheduleAutomation',
      name: schedule[1],
      department: schedule[2],
      expression: schedule[3],
      directive: schedule[4],
    };
  const recurring =
    /^schedule (.+?) for department (.+?) every (day|sunday|monday|tuesday|wednesday|thursday|friday|saturday) at (\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?::|\s+to\s+)\s*(.+)$/i.exec(
      text
    );
  if (recurring) {
    const expression = recurringExpression(recurring[3], recurring[4]);
    if (expression)
      return {
        kind: 'scheduleAutomation',
        name: recurring[1],
        department: recurring[2],
        expression,
        directive: recurring[5],
      };
  }
  const reschedule = /^reschedule automation (.+?) to (?:cron )?(.+)$/i.exec(text);
  if (reschedule) return { kind: 'rescheduleAutomation', name: reschedule[1], expression: reschedule[2] };
  const openIntent = extractOpenIntent(prompt);
  if (openIntent) {
    const unwrapped = stripChatWrappers(openIntent.target);
    if (ROOT_CEO_PHRASE.test(unwrapped)) {
      return { kind: 'openCeo', ...(openIntent.directive ? { directive: openIntent.directive } : {}) };
    }

    const targetTrimmed = openIntent.target.trim();
    const hasChatOrRecency = new RegExp(`(?:${RECENCY_WORD}|${CHAT_WORD})`, 'i').test(targetTrimmed);
    const genericMatch = GENERIC_RECENT_CHAT.exec(targetTrimmed);
    if (genericMatch) {
      return {
        kind: 'openRecentChat',
        scope: mapEntityScope(genericMatch[1]),
        ...(openIntent.directive ? { directive: openIntent.directive } : {}),
      };
    }
    const scopedMatch = hasChatOrRecency ? GENERIC_SCOPED_RECENT_CHAT.exec(targetTrimmed) : null;
    if (scopedMatch) {
      return {
        kind: 'openRecentChat',
        scope: mapEntityScope(scopedMatch[1]),
        ...(openIntent.directive ? { directive: openIntent.directive } : {}),
      };
    }

    const typedPrefix = new RegExp(
      `^(?:the\\s+)?(?:(?:organization|org)\\s+)?(${ENTITY_TYPE_WORD})(?:\\s+${ROLE_WORD})?(?:\\s+(?:of|for))?\\s+(.+)$`,
      'i'
    ).exec(unwrapped);
    const typedSuffix = new RegExp(`^(?:the\\s+)?(.+?)\\s+(${ENTITY_TYPE_WORD})(?:\\s+${ROLE_WORD})?$`, 'i').exec(
      unwrapped
    );
    const explicitTarget = typedPrefix
      ? { type: mapEntityType(typedPrefix[1]), name: cleanTargetPhrase(typedPrefix[2]) }
      : typedSuffix
        ? { type: mapEntityType(typedSuffix[2]), name: cleanTargetPhrase(typedSuffix[1]) }
        : null;
    if (explicitTarget && explicitTarget.name) {
      if (explicitTarget.type === 'team') {
        return {
          kind: 'organizationTeam',
          name: explicitTarget.name,
          ...(openIntent.directive ? { directive: openIntent.directive } : {}),
        };
      }
      return {
        kind: 'organization',
        target: explicitTarget.type === 'project' ? 'project_head' : 'department_head',
        name: explicitTarget.name,
        ...(openIntent.directive ? { directive: openIntent.directive } : {}),
      };
    }
  }

  const destination = /^(?:open|go to|switch to) (.+)$/i.exec(normalized)?.[1];
  if (destination && Object.prototype.hasOwnProperty.call(destinations, destination)) {
    return { kind: 'navigate', destination: destination as keyof typeof destinations };
  }
  return null;
}

/** Return exact id/name matches first, then cleaned-name matches, then unique/multi partial matches. */
export function findMatchingEntities<T extends { id: string; name: string }>(items: T[], name: string): T[] {
  const raw = name.trim();
  const key = normalizeEntityText(raw);
  if (!key) return [];

  const exact = items.filter((item) => item.id === raw || normalizeEntityText(item.name) === key);
  if (exact.length > 0) return exact;

  const cleanedKey = normalizeEntityText(cleanEntitySuffix(raw));
  if (cleanedKey && cleanedKey !== key) {
    const cleanedExact = items.filter(
      (item) =>
        normalizeEntityText(item.name) === cleanedKey ||
        normalizeEntityText(cleanEntitySuffix(item.name)) === cleanedKey
    );
    if (cleanedExact.length > 0) return cleanedExact;
  }

  const lookup = cleanedKey || key;
  if (lookup.length < 2) return [];
  const lookupTokens = tokenizeEntityText(lookup);
  return items.filter((item) => {
    const candidate = normalizeEntityText(item.name);
    if (!candidate) return false;
    if (lookup.length >= 3 && candidate.includes(lookup)) return true;
    if (lookupTokens.length === 0) return false;
    const candidateTokens = tokenizeEntityText(candidate);
    return lookupTokens.every((token) =>
      candidateTokens.some((candidateToken) => candidateToken === token || candidateToken.startsWith(token))
    );
  });
}

/** Require a unique case-insensitive name, exact identifier, or unambiguous partial match. */
export function findNamedEntity<T extends { id: string; name: string }>(items: T[], name: string): T | undefined {
  const matches = findMatchingEntities(items, name);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Resolve a spoken name only if it uniquely belongs to an Organization entity. */
export function resolveNamedTarget(
  prompt: string,
  entities: Array<{ id: string; name: string; type: 'department_head' | 'project_head' | 'team_lead' }>
): JarvisCommand | null {
  const openIntent = extractOpenIntent(prompt);
  if (!openIntent) return null;
  const cleaned = cleanTargetPhrase(openIntent.target);
  if (!cleaned) return null;

  const matches = findMatchingEntities(entities, cleaned);
  if (matches.length === 0) return null;
  if (matches.length > 1) return { kind: 'clarifyTarget', name: cleaned };

  const entity = matches[0];
  return entity.type === 'team_lead'
    ? { kind: 'organizationTeam', name: entity.id, directive: openIntent.directive }
    : { kind: 'organization', target: entity.type, name: entity.id, directive: openIntent.directive };
}

/** Fall back to searching recent conversation titles/agents when phrasing explicitly asks for a chat. */
export function resolveRecentChatFallback(prompt: string): Extract<JarvisCommand, { kind: 'openRecentChat' }> | null {
  const openIntent = extractOpenIntent(prompt);
  if (!openIntent || !RELATIONAL_CHAT_CUE.test(openIntent.target)) return null;
  const query = cleanTargetPhrase(openIntent.target);
  if (!query || ROOT_CEO_PHRASE.test(query)) return null;
  return {
    kind: 'openRecentChat',
    scope: 'any',
    query,
    ...(openIntent.directive ? { directive: openIntent.directive } : {}),
  };
}
