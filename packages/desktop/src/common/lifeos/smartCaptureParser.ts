/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  LifeCockpitState,
  LifePillarKey,
  LifeTaskPriority,
  SmartCaptureAction,
  SmartCaptureParseResult,
} from './lifeCockpitTypes';

const ML_PER_FL_OZ = 29.5735;
const LITERS_TO_FL_OZ = 33.814;
const CUP_TO_FL_OZ = 8;

const SUPPLEMENT_ALIASES: Record<string, string> = {
  'omega-3': 'Omega-3',
  omega3: 'Omega-3',
  'fish oil': 'Omega-3',
  d3: 'Vitamin D3',
  'vitamin d': 'Vitamin D3',
  'vitamin d3': 'Vitamin D3',
  b12: 'Vitamin B12',
  'vitamin b12': 'Vitamin B12',
  mag: 'Magnesium',
  magnesium: 'Magnesium',
  creatine: 'Creatine',
  zinc: 'Zinc',
  electrolytes: 'Electrolytes',
  electrolyte: 'Electrolytes',
  protein: 'Protein',
  iron: 'Iron',
  multivitamin: 'Multivitamin',
  multi: 'Multivitamin',
  ashwagandha: 'Ashwagandha',
  caffeine: 'Caffeine',
  'l-theanine': 'L-Theanine',
  theanine: 'L-Theanine',
  collagen: 'Collagen',
  melatonin: 'Melatonin',
};

function makeId(prefix: string, index: number, seed: string): string {
  const safeSeed = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return `${prefix}-${index}-${safeSeed || 'item'}`;
}

function titleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (!word) return word;
      if (word.toUpperCase() === word && word.length <= 4) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function findMatchingSupplement(
  rawName: string,
  state?: Pick<LifeCockpitState, 'supplements'>
): { name: string; matchedId?: string } {
  const norm = normalizeToken(rawName)
    .replace(/^my\s+/, '')
    .replace(/\.$/, '');
  if (norm.length >= 2 && state?.supplements?.length) {
    for (const sup of state.supplements) {
      const supNorm = normalizeToken(sup.name);
      if (
        supNorm === norm ||
        (norm.length >= 3 && supNorm.includes(norm)) ||
        (supNorm.length >= 3 && norm.includes(supNorm))
      ) {
        return { name: sup.name, matchedId: sup.id };
      }
      if (sup.aliases?.some((alias) => normalizeToken(alias) === norm)) {
        return { name: sup.name, matchedId: sup.id };
      }
    }
  }
  const canonical = SUPPLEMENT_ALIASES[norm] ?? titleCase(norm);
  return { name: canonical };
}

function isKnownSupplementToken(rawName: string, state?: Pick<LifeCockpitState, 'supplements'>): boolean {
  const norm = normalizeToken(rawName)
    .replace(/^my\s+/, '')
    .replace(/\.$/, '');
  if (norm.length < 2) return false;
  if (norm in SUPPLEMENT_ALIASES) return true;
  if (state?.supplements?.length) {
    for (const sup of state.supplements) {
      const supNorm = normalizeToken(sup.name);
      if (supNorm === norm || sup.aliases?.some((alias) => normalizeToken(alias) === norm)) {
        return true;
      }
    }
  }
  return false;
}

function findMatchingPerson(
  rawName: string,
  state?: Pick<LifeCockpitState, 'people'>
): { name: string; matchedId?: string } {
  const cleaned = rawName.trim().replace(/[.!?]+$/, '');
  const norm = normalizeToken(cleaned);
  if (norm.length >= 2 && state?.people?.length) {
    for (const person of state.people) {
      const personNorm = normalizeToken(person.name);
      if (
        personNorm === norm ||
        (norm.length >= 3 && personNorm.startsWith(norm)) ||
        (personNorm.length >= 3 && norm.startsWith(personNorm))
      ) {
        return { name: person.name, matchedId: person.id };
      }
      if (person.aliases?.some((alias) => normalizeToken(alias) === norm)) {
        return { name: person.name, matchedId: person.id };
      }
    }
  }
  return { name: titleCase(cleaned) };
}

function findMatchingBook(
  hint: string | undefined,
  state?: Pick<LifeCockpitState, 'books'>
): { matchedId?: string; labelTitle?: string } {
  if (!state?.books?.length) return {};
  if (hint) {
    const normHint = normalizeToken(hint);
    if (normHint.length >= 2) {
      const matched = state.books.find((b) => normalizeToken(b.title).includes(normHint));
      if (matched) return { matchedId: matched.id, labelTitle: matched.title };
    }
  }
  const active = state.books.find((b) => b.status === 'reading') ?? state.books[0];
  return active ? { matchedId: active.id, labelTitle: active.title } : {};
}

function splitClauses(input: string): string[] {
  const rawClauses = input
    .split(/(?:,\s*|\s*;\s*|\n+|\s+then\s+)/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const expanded: string[] = [];
  for (const clause of rawClauses) {
    const compoundMatch = clause.match(
      /^((?:drank|drink|had|logged?)\s+\d+(?:\.\d+)?\s*(?:fl\s*oz|oz|ounces?|ml|liters?|litres?|l|cups?|glasses?)\s+(?:of\s+)?(?:water|h2o|hydration))\s+(?:and|&|\+)\s+(.+)$/i
    );
    if (compoundMatch) {
      expanded.push(compoundMatch[1].trim(), compoundMatch[2].trim());
    } else {
      expanded.push(clause);
    }
  }
  return expanded;
}

function splitSupplementList(rawList: string): string[] {
  return rawList
    .split(/\s+(?:and|&|\+)\s+/i)
    .map((item) => item.trim().replace(/[.!?]+$/, ''))
    .filter((item) => item.length > 0);
}

function extractDueTime(text: string): { dueTimeLabel?: string; cleanedText: string } {
  const timeMatch = text.match(/\b(?:at|by)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i);
  if (!timeMatch) return { cleanedText: text.trim() };
  const rawTime = timeMatch[1].trim();
  const normalized = rawTime.replace(/\s+/g, ' ').toUpperCase();
  const cleanedText = text.replace(timeMatch[0], '').replace(/\s+/g, ' ').trim();
  return { dueTimeLabel: normalized, cleanedText };
}

function inferTaskPillar(title: string): LifePillarKey {
  const lower = title.toLowerCase();
  if (/\b(run|gym|workout|lift|walk|stretch|yoga|sleep|protein|doctor|dentist|cardio|steps)\b/.test(lower)) {
    return 'body';
  }
  if (/\b(read|study|journal|meditate|learn|course|notes|book|review notes)\b/.test(lower)) {
    return 'mind';
  }
  if (/\b(call|text|message|email mom|email dad|lunch with|dinner with|catch up|birthday|reply to)\b/.test(lower)) {
    return 'people';
  }
  return 'work';
}

function inferTaskPriority(text: string): LifeTaskPriority {
  const lower = text.toLowerCase();
  if (/\b(urgent|asap|critical|important|must|!+)\b/.test(lower)) return 'high';
  if (/\b(later|maybe|someday|low priority)\b/.test(lower)) return 'low';
  return 'normal';
}

function parseWaterOz(clause: string): number | null {
  const waterMatch = clause.match(
    /(?:^|\b)(?:drank|drink|had|logged?)?\s*(\d+(?:\.\d+)?)\s*(fl\s*oz|oz|ounces?|ml|liters?|litres?|l|cups?|glasses?)\b(?:\s+(?:of\s+)?(water|h2o|hydration))?/i
  );
  if (!waterMatch) return null;

  const unit = waterMatch[2].toLowerCase().replace(/\s+/g, '');
  const hasWaterNoun = Boolean(waterMatch[3]) || /\b(water|h2o|hydration)\b/i.test(clause);
  const hasDrinkVerb = /\b(drank|drink|sipped|chugged)\b/i.test(clause);

  // Require water/drink context for oz/ounces so "bought 12oz steak" is never parsed as water.
  if (unit === 'oz' || unit === 'floz' || unit.startsWith('ounce')) {
    if (!hasWaterNoun && !hasDrinkVerb) return null;
    if (hasDrinkVerb && !hasWaterNoun && /\b(coffee|tea|beer|wine|soda|juice|milk|shake|smoothie)\b/i.test(clause)) {
      return null;
    }
  } else if (!hasWaterNoun) {
    // Require explicit water noun for ml/l/cups/glasses so "drank 2 large coffees" never matches 'l'.
    return null;
  }

  const value = Number.parseFloat(waterMatch[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (unit === 'ml') return Math.round(value / ML_PER_FL_OZ);
  if (unit === 'l' || unit.startsWith('liter') || unit.startsWith('litre')) {
    return Math.round(value * LITERS_TO_FL_OZ);
  }
  if (unit.startsWith('cup') || unit.startsWith('glass')) {
    return Math.round(value * CUP_TO_FL_OZ);
  }
  return Math.round(value);
}

function actionDedupeKey(action: SmartCaptureAction): string {
  switch (action.kind) {
    case 'supplement_take':
      return `sup:${action.matchedSupplementId ?? normalizeToken(action.supplementName)}`;
    case 'water_add':
      return `water:${action.amountOz}:${normalizeToken(action.rawText)}`;
    case 'reading_pages':
      return `read:${action.matchedBookId ?? ''}:${action.pages}`;
    case 'person_contact':
      return `person:${action.mode}:${action.matchedPersonId ?? normalizeToken(action.personName)}:${action.dueTimeLabel ?? ''}`;
    case 'workout_complete':
      return `workout:${normalizeToken(action.workoutLabel ?? '')}`;
    case 'task_add':
      return `task:${normalizeToken(action.title)}:${action.dueTimeLabel ?? ''}`;
  }
}

/**
 * Parses a multi-intent natural-language Smart Capture sentence into structured actions
 * and preview chips (e.g. "took zinc, read 20 pages, call Mom", "drank 18oz water, took creatine and omega-3").
 */
export function parseSmartCapture(
  input: string,
  state?: Pick<LifeCockpitState, 'supplements' | 'books' | 'people'>
): SmartCaptureParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { input: '', actions: [], chips: [] };
  }

  const clauses = splitClauses(trimmed);
  const actions: SmartCaptureAction[] = [];
  const seenKeys = new Set<string>();
  let inSupplementContinuation = false;

  const pushUnique = (action: SmartCaptureAction): void => {
    const key = actionDedupeKey(action);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    actions.push(action);
  };

  for (const clause of clauses) {
    const waterOz = parseWaterOz(clause);
    if (waterOz !== null) {
      inSupplementContinuation = false;
      pushUnique({
        id: makeId('sc-water', actions.length, `${waterOz}oz`),
        kind: 'water_add',
        rawText: clause,
        label: `+${waterOz} oz water`,
        pillar: 'body',
        amountOz: waterOz,
      });
      continue;
    }

    const readMatch = clause.match(/^(?:read|finished)\s+(\d+)\s*(?:pages?|pgs?|pp\.?)(?:\s+(?:of|in)\s+(.+))?$/i);
    if (readMatch) {
      inSupplementContinuation = false;
      const pages = Number.parseInt(readMatch[1], 10);
      if (Number.isFinite(pages) && pages > 0) {
        const hint = readMatch[2]?.trim();
        const bookMatch = findMatchingBook(hint, state);
        pushUnique({
          id: makeId('sc-read', actions.length, `${pages}p`),
          kind: 'reading_pages',
          rawText: clause,
          label: bookMatch.labelTitle ? `Read ${pages}p · ${bookMatch.labelTitle}` : `Read ${pages} pages`,
          pillar: 'mind',
          pages,
          bookTitleHint: hint,
          matchedBookId: bookMatch.matchedId,
        });
        continue;
      }
    }

    const takeMatch = clause.match(/^(?:took|take|taken|had)\s+(.+)$/i);
    if (takeMatch) {
      inSupplementContinuation = true;
      const list = splitSupplementList(takeMatch[1]);
      for (const rawItem of list) {
        const itemWater = parseWaterOz(rawItem);
        if (itemWater !== null) {
          pushUnique({
            id: makeId('sc-water', actions.length, `${itemWater}oz`),
            kind: 'water_add',
            rawText: rawItem,
            label: `+${itemWater} oz water`,
            pillar: 'body',
            amountOz: itemWater,
          });
          continue;
        }
        const match = findMatchingSupplement(rawItem, state);
        pushUnique({
          id: makeId('sc-sup', actions.length, match.name),
          kind: 'supplement_take',
          rawText: rawItem,
          label: `Took ${match.name}`,
          pillar: 'body',
          supplementName: match.name,
          matchedSupplementId: match.matchedId,
        });
      }
      continue;
    }

    // Support comma-separated supplement lists such as "took creatine, omega-3"
    if (inSupplementContinuation && isKnownSupplementToken(clause, state)) {
      const match = findMatchingSupplement(clause, state);
      pushUnique({
        id: makeId('sc-sup', actions.length, match.name),
        kind: 'supplement_take',
        rawText: clause,
        label: `Took ${match.name}`,
        pillar: 'body',
        supplementName: match.name,
        matchedSupplementId: match.matchedId,
      });
      continue;
    }

    inSupplementContinuation = false;

    const workoutMatch = clause.match(
      /^(?:did|finished|completed|logged?)\s+(?:my\s+)?((?:upper|lower|push|pull|legs|full\s*body|cardio|core|hiit|gym|run|workout|training).*)$/i
    );
    if (workoutMatch) {
      const workoutLabel = titleCase(workoutMatch[1].replace(/[.!?]+$/, ''));
      pushUnique({
        id: makeId('sc-workout', actions.length, workoutLabel),
        kind: 'workout_complete',
        rawText: clause,
        label: `Workout: ${workoutLabel}`,
        pillar: 'body',
        workoutLabel,
      });
      continue;
    }

    const logContactMatch = clause.match(/^(?:called|texted|messaged|met|spoke\s+with|talked\s+to)\s+(.+)$/i);
    if (logContactMatch) {
      const match = findMatchingPerson(logContactMatch[1], state);
      pushUnique({
        id: makeId('sc-person', actions.length, match.name),
        kind: 'person_contact',
        rawText: clause,
        label: `Contacted ${match.name}`,
        pillar: 'people',
        personName: match.name,
        matchedPersonId: match.matchedId,
        mode: 'log_contact',
      });
      continue;
    }

    const scheduleCallMatch = clause.match(/^(?:call|text|message|check\s+in\s+with|catch\s+up\s+with)\s+(.+)$/i);
    if (scheduleCallMatch) {
      const { dueTimeLabel, cleanedText } = extractDueTime(scheduleCallMatch[1]);
      const match = findMatchingPerson(cleanedText, state);
      pushUnique({
        id: makeId('sc-call', actions.length, match.name),
        kind: 'person_contact',
        rawText: clause,
        label: dueTimeLabel ? `Call ${match.name} · ${dueTimeLabel}` : `Call ${match.name}`,
        pillar: 'people',
        personName: match.name,
        matchedPersonId: match.matchedId,
        mode: 'schedule_call',
        dueTimeLabel,
      });
      continue;
    }

    // Fallback: create a task with optional time extraction and inferred pillar
    const { dueTimeLabel, cleanedText } = extractDueTime(clause);
    const cleanTitle = cleanedText.replace(/^(?:todo|task|add|remind\s+me\s+to)\s*:?\s*/i, '').trim();
    if (!cleanTitle) continue;
    const formattedTitle = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);
    const pillar = inferTaskPillar(formattedTitle);
    const priority = inferTaskPriority(clause);
    pushUnique({
      id: makeId('sc-task', actions.length, formattedTitle),
      kind: 'task_add',
      rawText: clause,
      label: dueTimeLabel ? `Task: ${formattedTitle} · ${dueTimeLabel}` : `Task: ${formattedTitle}`,
      pillar,
      title: formattedTitle,
      dueTimeLabel,
      priority,
    });
  }

  return {
    input: trimmed,
    actions,
    chips: actions.map((action) => ({
      id: action.id,
      kind: action.kind,
      label: action.label,
      pillar: action.pillar,
    })),
  };
}

/**
 * Applies a batch of parsed Smart Capture actions atomically to a `LifeCockpitState`
 * without mutating the input state, enabling simple snapshot-based undo.
 */
export function applySmartCaptureActions(
  state: LifeCockpitState,
  actions: readonly SmartCaptureAction[],
  now = Date.now()
): LifeCockpitState {
  if (actions.length === 0) return state;

  let tasks = [...state.tasks];
  let supplements = [...state.supplements];
  let water = { ...state.water, entries: [...state.water.entries] };
  let books = [...state.books];
  let people = [...state.people];
  let workoutPlan = [...state.workoutPlan];

  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i];
    switch (action.kind) {
      case 'water_add': {
        const entry = {
          id: `water-${now}-${i}`,
          amountOz: action.amountOz,
          timestamp: now,
        };
        water = {
          ...water,
          consumedOz: Math.max(0, water.consumedOz + action.amountOz),
          entries: [...water.entries, entry],
        };
        break;
      }
      case 'supplement_take': {
        const targetIdx = action.matchedSupplementId
          ? supplements.findIndex((s) => s.id === action.matchedSupplementId)
          : supplements.findIndex((s) => normalizeToken(s.name) === normalizeToken(action.supplementName));
        if (targetIdx >= 0) {
          supplements = supplements.map((s, idx) => (idx === targetIdx ? { ...s, takenToday: true, takenAt: now } : s));
        } else {
          supplements = [
            ...supplements,
            {
              id: `sup-${now}-${i}`,
              name: action.supplementName,
              doseLabel: '1 serving',
              timing: 'anytime',
              takenToday: true,
              takenAt: now,
            },
          ];
        }
        break;
      }
      case 'reading_pages': {
        const targetIdx = action.matchedBookId
          ? books.findIndex((b) => b.id === action.matchedBookId)
          : books.findIndex((b) => b.status === 'reading');
        const resolvedIdx = targetIdx >= 0 ? targetIdx : books.length > 0 ? 0 : -1;
        if (resolvedIdx >= 0) {
          books = books.map((book, idx) => {
            if (idx !== resolvedIdx) return book;
            const nextPage = Math.min(book.totalPages || Number.MAX_SAFE_INTEGER, book.currentPage + action.pages);
            return {
              ...book,
              currentPage: nextPage,
              pagesReadToday: book.pagesReadToday + action.pages,
              status: book.totalPages > 0 && nextPage >= book.totalPages ? 'finished' : 'reading',
              updatedAt: now,
            };
          });
        } else {
          books = [
            ...books,
            {
              id: `book-${now}-${i}`,
              title: action.bookTitleHint ? titleCase(action.bookTitleHint) : 'Current Read',
              author: 'Unknown',
              currentPage: action.pages,
              totalPages: Math.max(action.pages, 250),
              status: 'reading',
              pagesReadToday: action.pages,
              quotes: [],
              updatedAt: now,
            },
          ];
        }
        break;
      }
      case 'person_contact': {
        const targetIdx = action.matchedPersonId
          ? people.findIndex((p) => p.id === action.matchedPersonId)
          : people.findIndex((p) => normalizeToken(p.name) === normalizeToken(action.personName));
        if (action.mode === 'log_contact') {
          if (targetIdx >= 0) {
            people = people.map((p, idx) =>
              idx === targetIdx ? { ...p, contactedToday: true, lastContactDateKey: state.dateKey } : p
            );
          } else {
            people = [
              ...people,
              {
                id: `person-${now}-${i}`,
                name: action.personName,
                relation: 'friend',
                cadenceDays: 14,
                lastContactDateKey: state.dateKey,
                contactedToday: true,
              },
            ];
          }
        } else {
          if (targetIdx < 0) {
            people = [
              ...people,
              {
                id: `person-${now}-${i}`,
                name: action.personName,
                relation: 'family',
                cadenceDays: 7,
                contactedToday: false,
              },
            ];
          }
          tasks = [
            {
              id: `task-${now}-${i}`,
              title: action.label.replace(/\s*·\s*.+$/, ''),
              completed: false,
              pillar: 'people',
              dueTimeLabel: action.dueTimeLabel,
              dateKey: state.dateKey,
              priority: 'normal',
              createdAt: now,
            },
            ...tasks,
          ];
        }
        break;
      }
      case 'workout_complete': {
        const firstIncomplete = workoutPlan.findIndex((day) => !day.completed);
        if (firstIncomplete >= 0) {
          workoutPlan = workoutPlan.map((day, idx) =>
            idx === firstIncomplete
              ? {
                  ...day,
                  completed: true,
                  exercises: day.exercises.map((ex) => ({ ...ex, completed: true })),
                }
              : day
          );
        }
        break;
      }
      case 'task_add': {
        tasks = [
          {
            id: `task-${now}-${i}`,
            title: action.title,
            completed: false,
            pillar: action.pillar,
            dueTimeLabel: action.dueTimeLabel,
            dateKey: state.dateKey,
            priority: action.priority,
            createdAt: now,
          },
          ...tasks,
        ];
        break;
      }
    }
  }

  return {
    ...state,
    tasks,
    supplements,
    water,
    books,
    people,
    workoutPlan,
    updatedAt: now,
  };
}
