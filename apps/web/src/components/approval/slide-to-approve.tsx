'use client';

import { Check, ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import type * as React from 'react';

interface SlideToApproveProps {
  readonly label?: string;
  readonly busyLabel?: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly onConfirm: () => void;
}

const CONFIRM_THRESHOLD = 0.82;

/**
 * Tactile iOS-style Slide-to-Approve control with full keyboard accessibility
 * (FRONTEND.md §3.9): touch/pointer users drag the thumb across the track,
 * while keyboard users press Enter or Space while focused.
 */
export function SlideToApprove({
  label = 'Geser untuk Setujui',
  busyLabel = 'Menyimpan...',
  disabled = false,
  busy = false,
  onConfirm,
}: SlideToApproveProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);

  const isDisabled = disabled || busy;

  function ratioFromClientX(clientX: number): number {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const thumbSize = 44;
    const travel = Math.max(1, rect.width - thumbSize - 8);
    const raw = (clientX - rect.left - thumbSize / 2 - 4) / travel;
    return Math.min(1, Math.max(0, raw));
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (isDisabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    setProgress(ratioFromClientX(event.clientX));
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (!dragging || isDisabled) return;
    setProgress(ratioFromClientX(event.clientX));
  }

  function finishDrag(clientX: number): void {
    if (!dragging) return;
    const finalRatio = ratioFromClientX(clientX);
    setDragging(false);
    if (finalRatio >= CONFIRM_THRESHOLD && !isDisabled) {
      setProgress(1);
      onConfirm();
      setTimeout(() => {
        setProgress(0);
      }, 450);
    } else {
      setProgress(0);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (isDisabled) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onConfirm();
    }
  }

  const pct = Math.round(progress * 100);

  return (
    <div
      ref={trackRef}
      role="button"
      tabIndex={isDisabled ? -1 : 0}
      aria-disabled={isDisabled}
      aria-label={`${label}. Tekan Enter atau geser ke kanan untuk menyetujui.`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => {
        finishDrag(e.clientX);
      }}
      onPointerCancel={() => {
        setDragging(false);
        setProgress(0);
      }}
      onKeyDown={handleKeyDown}
      className={`relative flex h-13 w-full touch-none items-center overflow-hidden rounded-full border border-primary/25 bg-primary-surface p-1 select-none ${
        isDisabled ? 'cursor-not-allowed opacity-55' : 'cursor-grab active:cursor-grabbing'
      }`}
    >
      {/* Dynamic emerald fill behind thumb */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-primary/20 transition-[width] duration-75"
        style={{ width: `calc(${String(pct)}% + 44px)` }}
      />

      {/* Center prompt label */}
      <span
        className="pointer-events-none relative z-10 w-full pl-8 text-center text-xs font-semibold tracking-[-0.01em] text-primary transition-opacity"
        style={{ opacity: Math.max(0.25, 1 - progress * 0.9) }}
      >
        {busy ? busyLabel : label}
      </span>

      {/* Draggable thumb */}
      <div
        aria-hidden="true"
        className={`absolute top-1 left-1 z-20 flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm ${
          dragging ? '' : 'transition-transform duration-200'
        }`}
        style={{
          transform: `translateX(calc(${String(progress)} * (100cqw - 52px)))`,
        }}
      >
        {progress >= CONFIRM_THRESHOLD || busy ? (
          <Check className="h-5 w-5" />
        ) : (
          <ChevronRight className="h-5 w-5" />
        )}
      </div>
    </div>
  );
}
