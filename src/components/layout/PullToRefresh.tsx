'use client';

import { useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { isPullToRefreshTriggered } from '@/lib/touchGestures';

interface PullToRefreshProps {
  children: ReactNode;
}

export function PullToRefresh({ children }: PullToRefreshProps) {
  const router = useRouter();
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [ready, setReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (refreshing || event.touches.length !== 1) return;
    if (typeof window !== 'undefined' && window.scrollY > 0) return;

    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, [role="dialog"], .overflow-x-auto, [data-no-ptr]',
      )
    ) {
      startRef.current = null;
      return;
    }

    startRef.current = {
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
    };
  }

  function handleTouchMove(event: TouchEvent<HTMLDivElement>) {
    if (!startRef.current || refreshing || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dy = touch.clientY - startRef.current.y;
    const dx = touch.clientX - startRef.current.x;

    if (dy <= 0 || Math.abs(dx) > dy) {
      setPullDistance(0);
      setReady(false);
      return;
    }

    const clamped = Math.min(96, Math.round(dy * 0.55));
    setPullDistance(clamped);
    setReady(
      isPullToRefreshTriggered({
        startY: startRef.current.y,
        currentY: touch.clientY,
        startX: startRef.current.x,
        currentX: touch.clientX,
      }),
    );
  }

  function handleTouchEnd() {
    if (!startRef.current) return;
    startRef.current = null;

    if (ready && !refreshing) {
      setRefreshing(true);
      setPullDistance(44);
      router.refresh();
      window.setTimeout(() => {
        setRefreshing(false);
        setPullDistance(0);
        setReady(false);
      }, 600);
      return;
    }

    setPullDistance(0);
    setReady(false);
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative"
    >
      {pullDistance > 8 || refreshing ? (
        <div
          aria-live="polite"
          className="pointer-events-none flex items-center justify-center overflow-hidden transition-all duration-150"
          style={{ height: `${pullDistance}px` }}
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-card px-3 py-1 text-[11px] font-semibold text-ink-muted shadow-xs">
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-brand-primary' : ready ? 'text-emerald-600' : ''}`}
              aria-hidden="true"
            />
            {refreshing ? 'Actualizando…' : ready ? 'Suelta para actualizar' : 'Desliza para actualizar'}
          </span>
        </div>
      ) : null}
      {children}
    </div>
  );
}
