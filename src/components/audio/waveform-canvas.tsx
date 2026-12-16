"use client";

import { useEffect, useRef } from "react";
import { barHeights } from "@/server/domain/audio";
import { cn } from "@/lib/utils";

const BAR_WIDTH = 3;
const BAR_GAP = 1;
const CELL = BAR_WIDTH + BAR_GAP;

function draw(
  canvas: HTMLCanvasElement,
  peaks: readonly number[] | null,
  progress: number,
  hover: number | null,
) {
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

  const played = getComputedStyle(canvas).getPropertyValue("--waveform-played").trim() || "#f97316";
  const unplayed =
    getComputedStyle(canvas).getPropertyValue("--waveform-unplayed").trim() || "#737373";
  const hovered = getComputedStyle(canvas).getPropertyValue("--waveform-hover").trim() || "#fdba74";
  const step = BAR_WIDTH + BAR_GAP;
  const bars = barHeights(peaks, Math.floor((width + BAR_GAP) / step));
  const topCells = Math.floor((height * 0.7) / CELL);
  const bottomCells = Math.floor((height - topCells * CELL - 1) / CELL);
  const top = topCells * CELL;

  bars.forEach((bar, index) => {
    const x = index * step;
    const at = (x + BAR_WIDTH / 2) / width;
    context.fillStyle =
      at <= progress ? played : hover !== null && at <= hover ? hovered : unplayed;
    const up = Math.max(1, Math.round(bar * topCells));
    const down = Math.round(bar * bottomCells);
    context.globalAlpha = 1;
    for (let cell = 1; cell <= up; cell += 1) {
      context.fillRect(x, top - cell * CELL + BAR_GAP, BAR_WIDTH, BAR_WIDTH);
    }
    context.globalAlpha = 0.35;
    for (let cell = 0; cell < down; cell += 1) {
      context.fillRect(x, top + 1 + cell * CELL, BAR_WIDTH, BAR_WIDTH);
    }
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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    draw(canvas, peaks, progress, hover);
  }, [peaks, progress, hover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => draw(canvas, peaks, progress, hover));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peaks, progress, hover]);

  return <canvas ref={canvasRef} aria-hidden className={cn("block w-full", className)} />;
}
