"use client";

import { useEffect, useRef } from "react";
import { barHeights } from "@/server/domain/audio";
import { cn } from "@/lib/utils";

/* Pixel style: every bar is a column of square dots with a gap between them. */
const BAR_WIDTH = 1;
const BAR_GAP = 1;
const CELL = BAR_WIDTH + BAR_GAP;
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
  const bars = barHeights(peaks, Math.floor((width + BAR_GAP) / CELL));
  const topCells = Math.floor((height * BASELINE) / CELL);
  const bottomCells = Math.floor((height - topCells * CELL - 1) / CELL);
  const top = topCells * CELL;

  bars.forEach((bar, index) => {
    const x = index * CELL;
    const at = (x + BAR_WIDTH / 2) / width;
    context.fillStyle =
      at <= progress ? played : hover !== null && at <= hover ? hovered : unplayed;
    const up = Math.max(1, Math.round(bar * topCells));
    const down = Math.round(bar * bottomCells);
    context.globalAlpha = 1;
    context.fillRect(x, top - up * CELL, BAR_WIDTH, up * CELL);
    context.globalAlpha = REFLECTION_ALPHA;
    context.fillRect(x, top + 1, BAR_WIDTH, down * CELL);
  });
  context.globalAlpha = 1;

  // Cutting the gaps as whole rows draws the same dots as filling each one,
  // in a fraction of the calls; this runs many times a second while playing.
  for (let cell = 1; cell <= topCells; cell += 1) {
    context.clearRect(0, top - cell * CELL, width, BAR_GAP);
  }
  for (let cell = 0; cell < bottomCells; cell += 1) {
    context.clearRect(0, top + 1 + cell * CELL + BAR_WIDTH, width, BAR_GAP);
  }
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
