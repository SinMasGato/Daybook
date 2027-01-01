/**
 * Helpers puros para detectar gestos táctiles (swipe horizontal y pull-to-refresh)
 * sin interferir con el scroll vertical ni horizontal de tablas.
 */

export function detectHorizontalSwipe(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  thresholdPx?: number;
}): 'prev' | 'next' | null {
  const threshold = params.thresholdPx ?? 64;
  const dx = params.endX - params.startX;
  const dy = params.endY - params.startY;

  if (Math.abs(dx) < threshold) {
    return null;
  }
  if (Math.abs(dx) <= Math.abs(dy) * 1.6) {
    return null;
  }
  return dx < 0 ? 'next' : 'prev';
}

export function isPullToRefreshTriggered(params: {
  startY: number;
  currentY: number;
  startX: number;
  currentX: number;
  thresholdPx?: number;
}): boolean {
  const threshold = params.thresholdPx ?? 72;
  const dy = params.currentY - params.startY;
  const dx = params.currentX - params.startX;

  return dy >= threshold && dy > Math.abs(dx) * 1.5;
}
