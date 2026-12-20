import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PET_STATES } from '@process/pet/petTypes';

function readPet(state: string) {
  const source = readFileSync(`public/pet-states/${state}.svg`, 'utf8');
  return new DOMParser().parseFromString(source, 'image/svg+xml');
}

it.each(PET_STATES)('loads %s with the desktop pet coordinate system and local paint references', (state) => {
  const doc = readPet(state);
  expect(doc.querySelector('parsererror')).toBeNull();
  expect(doc.documentElement.getAttribute('viewBox')).toBe('-18 -18 58 58');
  for (const match of doc.documentElement.outerHTML.matchAll(/url\(#([^)]+)\)/g)) {
    expect(doc.getElementById(match[1])).toBeTruthy();
  }
});

it('keeps idle tracking transforms separate from blink and body animations', () => {
  const doc = readPet('idle');
  const pupil = doc.querySelector('.idle-body .idle-track .idle-eye .idle-pupil');
  expect(pupil?.querySelector('path')).toBeTruthy();
  expect(pupil?.hasAttribute('transform')).toBe(false);
  expect(doc.querySelector('.idle-track')?.hasAttribute('transform')).toBe(false);
});
