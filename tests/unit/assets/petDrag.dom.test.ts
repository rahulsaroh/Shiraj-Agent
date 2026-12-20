import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const dragStart = vi.fn();
const dragEnd = vi.fn();
const click = vi.fn();
const setIgnoreMouseEvents = vi.fn();
let reset: () => void;

beforeAll(async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="hit"></div>';
  vi.stubGlobal('petHitAPI', {
    dragStart,
    dragEnd,
    click,
    setIgnoreMouseEvents,
    onHitReset: (callback: () => void) => {
      reset = callback;
    },
  });
  await import('@renderer/pet/petHitRenderer');
});

beforeEach(() => {
  reset();
  vi.clearAllMocks();
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function fire(type: string, fraction = 0.5) {
  document.getElementById('hit')!.dispatchEvent(
    new MouseEvent(type, {
      clientX: Math.round(window.innerWidth * fraction),
      clientY: Math.round(window.innerHeight * fraction),
      bubbles: true,
    })
  );
}

it('keeps the initial grab point and capture during rapid movement outside the window', () => {
  fire('mousemove', 0.2);
  fire('pointerdown', 0.2);
  fire('pointermove', 2);
  fire('mousemove', 2);
  expect(dragStart).toHaveBeenCalledWith(Math.round(window.innerWidth * 0.2), Math.round(window.innerHeight * 0.2));
  expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);
  fire('pointerup', 2);
  expect(dragEnd).toHaveBeenCalledOnce();
  expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });
  vi.advanceTimersByTime(500);
  expect(click).not.toHaveBeenCalled();
});

it.each(['lostpointercapture', 'pointercancel'])('ends the drag once after %s', (event) => {
  fire('pointerdown');
  fire('pointermove', 0.7);
  fire(event);
  fire('pointerup');
  expect(dragEnd).toHaveBeenCalledOnce();
});

it('ignores the margin and still recognizes ordinary clicks', () => {
  fire('pointerdown', 0.01);
  fire('pointermove');
  fire('pointerup');
  fire('pointerdown');
  fire('pointerup');
  vi.advanceTimersByTime(500);
  expect(dragStart).not.toHaveBeenCalled();
  expect(click).toHaveBeenCalledWith({ side: 'right', count: 1 });
});
