const DRAG_THRESHOLD = 3;
const CLICK_WINDOW = 400;

const hitEl = document.getElementById('hit')!;
let isDragging = false;
let didDrag = false;
let startX = 0;
let startY = 0;
let clickCount = 0;
let clickTimer: ReturnType<typeof setTimeout> | null = null;
let lastClickSide: 'left' | 'right' = 'left';

function endDrag(): void {
  if (!isDragging) return;
  isDragging = false;
  hitEl.classList.remove('dragging');
  if (didDrag) {
    window.petHitAPI.dragEnd();
  }
}

hitEl.addEventListener('pointerdown', (e: PointerEvent) => {
  if (isDragging || !isInsidePet(e.clientX, e.clientY)) return;
  if (e.button === 2) {
    window.petHitAPI.contextMenu();
    return;
  }
  if (e.button !== 0) return;
  isDragging = true;
  didDrag = false;
  startX = e.clientX;
  startY = e.clientY;
  try {
    hitEl.setPointerCapture(e.pointerId);
  } catch {
    // Pointer capture can fail if the window is mid-transition; drag still
    // works via document-level pointermove fallback below.
  }
  hitEl.classList.add('dragging');
});

document.addEventListener('pointermove', (e: PointerEvent) => {
  if (!isDragging) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (!didDrag && (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD)) {
    didDrag = true;
    window.petHitAPI.dragStart(Math.round(startX), Math.round(startY));
  }
});

document.addEventListener('pointerup', (e: PointerEvent) => {
  if (!isDragging) return;
  const wasDrag = didDrag;
  endDrag();

  if (wasDrag) {
    setIgnoring(true);
    return;
  }

  // Click detection
  clickCount++;
  lastClickSide = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    window.petHitAPI.click({ side: lastClickSide, count: clickCount });
    clickCount = 0;
    clickTimer = null;
  }, CLICK_WINDOW);
});

// Defensive: if the pointer interaction is cancelled (OS gesture, pointer
// capture released), make sure we don't leave the window in a half-dragging
// state where it keeps capturing the mouse.
function cancelDrag(): void {
  if (!isDragging) return;
  endDrag();
  setIgnoring(true);
}
function handleLostPointerCapture(): void {
  // Windows transparent frameless windows can drop pointer capture when
  // setBounds() moves the window during an active drag. Keep the drag alive
  // once dragStart has been sent; pointerup/pointercancel and the main-process
  // watchdog will finish it. Only reset an unstarted press.
  if (!isDragging || didDrag) return;
  isDragging = false;
  hitEl.classList.remove('dragging');
  setIgnoring(true);
}
document.addEventListener('pointercancel', cancelDrag);
hitEl.addEventListener('lostpointercapture', handleLostPointerCapture);

document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Click-through management
// ---------------------------------------------------------------------------
//
// Ignore transparent margins outside the kitten. During drag, retain capture
// even when the cursor moves faster than the native window can follow.
let isIgnoring = true;

function setIgnoring(next: boolean): void {
  if (next === isIgnoring) return;
  isIgnoring = next;
  if (next) {
    window.petHitAPI.setIgnoreMouseEvents(true, { forward: true });
  } else {
    window.petHitAPI.setIgnoreMouseEvents(false);
  }
}

function isInsidePet(clientX: number, clientY: number): boolean {
  const dx = Math.abs(clientX / window.innerWidth - 0.5);
  const dy = Math.abs(clientY / window.innerHeight - 0.5);
  return dx <= 0.41 && dy <= 0.41 && dx + dy <= 0.74;
}

document.addEventListener('mousemove', (e: MouseEvent) => {
  if (!isDragging) setIgnoring(!isInsidePet(e.clientX, e.clientY));
});

// When the cursor leaves the document entirely, force ignore=true. This
// catches the "lost final mousemove" case where the cursor exits the circle
// so fast that no intermediate move event fires with outside coordinates.
document.addEventListener('mouseleave', () => {
  if (!isDragging) setIgnoring(true);
});

/**
 * Reset transient drag/click state and force ignoreMouseEvents back to true.
 *
 * Triggered when the main process resizes the hit window: a pointer capture in
 * progress at that moment can be silently dropped by Windows (transparent +
 * frameless windows lose capture across resize/move), leaving `isDragging` true
 * forever and the cursor stuck in `grabbing`. We also re-arm the click-through
 * so the next mousemove re-evaluates the (now-different) hit area.
 */
function resetHitState(): void {
  if (clickTimer) {
    clearTimeout(clickTimer);
    clickTimer = null;
  }
  clickCount = 0;
  isDragging = false;
  didDrag = false;
  hitEl.classList.remove('dragging');
  isIgnoring = true;
  window.petHitAPI.setIgnoreMouseEvents(true, { forward: true });
}

window.petHitAPI.onHitReset?.(resetHitState);
