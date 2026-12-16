"use client";

import { useEffect, useRef } from "react";
import { barHeights } from "@/server/domain/audio";
import { cn } from "@/lib/utils";

const BAR_WIDTH = 2;
const BAR_GAP = 1;
/** The bars rise from this share of the height; the rest is their reflection. */
const BASELINE = 0.7;
const REFLECTION_ALPHA = 0.35;

interface DrawState {
  peaks: readonly number[] | null;
  progress: number;
  hover: number | null;
}

function draw(canvas: HTMLCanvasElement, { peaks, progress, hover }: DrawState) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const style = getComputedStyle(canvas);
  const played = style.getPropertyValue("--waveform-played").trim() || "#f97316";
  const unplayed = style.getPropertyValue("--waveform-unplayed").trim() || "#737373";
  const hovered = style.getPropertyValue("--waveform-hover").trim() || "#fdba74";
  const step = BAR_WIDTH + BAR_GAP;
  const bars = barHeights(peaks, Math.floor((width + BAR_GAP) / step));
  const baseline = Math.round(height * BASELINE);
  const below = height - baseline - 1;

  bars.forEach((bar, index) => {
    const x = index * step;
    const at = (x + BAR_WIDTH / 2) / width;
    context.fillStyle =
      at <= progress ? played : hover !== null && at <= hover ? hovered : unplayed;
    const up = Math.max(1, Math.round(bar * baseline));
    context.globalAlpha = 1;
    context.fillRect(x, baseline - up, BAR_WIDTH, up);
    context.globalAlpha = REFLECTION_ALPHA;
    context.fillRect(x, baseline + 1, BAR_WIDTH, Math.round(bar * below));
  });
  context.globalAlpha = 1;
}

export function WaveformCanvas({
  peaks,
  progress,
  hover,
  className,
}: {
  peaks: readonly number[] | null;
  progress: number;
  hover: number | null;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Progress changes every animation frame while playing; the resize
  // observer reads the latest values here instead of being rebuilt each time.
  const state = useRef<DrawState>({ peaks, progress, hover });

  useEffect(() => {
    state.current = { peaks, progress, hover };
    const canvas = canvasRef.current;
    if (canvas) draw(canvas, state.current);
  }, [peaks, progress, hover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => draw(canvas, state.current));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  return <canvas ref={canvasRef} aria-hidden className={cn("block w-full", className)} />;
}
