"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useState, type DragEvent, type ReactNode } from "react";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { AUDIO_ACCEPT, audioLimits } from "@/server/domain/audio";
import type { LeakCheck, LeakMatch, LeakStartError } from "@/server/domain/leaks/checks";

type Check = LeakCheck;
type Match = LeakMatch;

/** "lost": the page could not get a running check's answer, so it stopped asking. */
type Problem = LeakStartError | "failed" | "lost";
type Status =
  | { kind: "idle" }
  | { kind: "uploading"; percent: number }
  | { kind: "check"; check: Check }
  | { kind: "refused"; error: Problem };

const ACCEPT = `${AUDIO_ACCEPT},.ogg,audio/ogg`;
const POLL_MS = 2000;
/** Answers in a row the page could not use before it stops asking: a few seconds. */
const MAX_MISSES = 3;

function send(
  file: File,
  onProgress: (percent: number) => void,
): Promise<{ ok: true; check: Check } | { ok: false; error: Problem }> {
  return new Promise((resolve) => {
    // XHR rather than fetch: it reports upload progress.
    const request = new XMLHttpRequest();
    request.open("PUT", "/api/leaks");
    request.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      const body = (request.response ?? {}) as { check?: Check; error?: Problem };
      if (request.status === 202 && body.check) resolve({ ok: true, check: body.check });
      else resolve({ ok: false, error: body.error ?? "failed" });
    };
    request.onerror = () => resolve({ ok: false, error: "failed" });
    request.send(file);
  });
}

/**
 * One check by its id, or the latest; null when there is no answer to use:
 * offline, signed out, marks turned off or a broken server.
 */
async function fetchCheck(
  id: string | null,
): Promise<{ check: Check | null; timeZone: string } | null> {
  try {
    const query = id ? `?check=${encodeURIComponent(id)}` : "";
    const response = await fetch(`/api/leaks${query}`, { cache: "no-store" });
    return response.ok
      ? ((await response.json()) as { check: Check | null; timeZone: string })
      : null;
  } catch {
    return null;
  }
}

/** What the server's answer changes; it never hides an upload or an error. */
function withLatest(current: Status, latest: Check | null): Status {
  if (current.kind === "uploading" || current.kind === "refused" || !latest) return current;
  // A check the server does not know has no name there; the page still has it.
  const known = current.kind === "check" && current.check.id === latest.id;
  const fileName = latest.fileName ?? (known ? current.check.fileName : null);
  return { kind: "check", check: { ...latest, fileName } };
}

export function LeakFinder() {
  const t = useTranslations("leaks");
  const inputId = useId();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [timeZone, setTimeZone] = useState("UTC");
  const [dragging, setDragging] = useState(false);
  const checkingId =
    status.kind === "check" && status.check.state === "checking" ? status.check.id : null;
  const busy = status.kind === "uploading" || checkingId !== null;

  // A check goes on without this page, so coming back shows where it is.
  // While one runs, the page asks for that one: an unknown one ends as interrupted.
  // A moment offline is tried again, but the page never asks forever.
  useEffect(() => {
    let left = false;
    let misses = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const look = async () => {
      const latest = await fetchCheck(checkingId);
      if (left) return;
      if (!latest) {
        misses += 1;
        if (checkingId && misses >= MAX_MISSES) {
          clearInterval(timer);
          setStatus({ kind: "refused", error: "lost" });
        }
        return;
      }
      misses = 0;
      setTimeZone(latest.timeZone);
      setStatus((current) => withLatest(current, latest.check));
    };
    void look();
    if (checkingId) timer = setInterval(() => void look(), POLL_MS);
    return () => {
      left = true;
      clearInterval(timer);
    };
  }, [checkingId]);

  const start = async (file: File) => {
    if (busy) return;
    if (file.size > audioLimits.maxBytes) return setStatus({ kind: "refused", error: "too_large" });
    setStatus({ kind: "uploading", percent: 0 });
    const result = await send(file, (percent) => setStatus({ kind: "uploading", percent }));
    setStatus(
      result.ok ? { kind: "check", check: result.check } : { kind: "refused", error: result.error },
    );
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void start(file);
  };

  return (
    <section className="flex flex-col gap-4" aria-label={t("title")}>
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(!busy);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center gap-2 border-2 border-dashed border-border px-4 py-10 text-center transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
          busy ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-accent/50",
          dragging && "border-waveform-played bg-accent/50",
        )}
      >
        <PixelIcon name="upload" className="size-6 text-signal" />
        <span className="font-medium">{t("drop")}</span>
        <span className="text-sm text-muted-foreground">{t("formats")}</span>
        <input
          id={inputId}
          type="file"
          accept={ACCEPT}
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void start(file);
          }}
        />
      </label>

      {status.kind === "uploading" ? (
        <div className="flex flex-col gap-1" role="status">
          <progress
            value={status.percent}
            max={100}
            aria-label={t("uploading")}
            className="h-2 w-full overflow-hidden rounded-full accent-waveform-played"
          />
          <span className="text-sm text-muted-foreground">
            {t("progress", { percent: status.percent })}
          </span>
        </div>
      ) : null}
      {status.kind === "refused" ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${status.error}`)}
        </p>
      ) : null}
      {/* Always there, so screen readers announce what appears in it. */}
      <div aria-live="polite">
        {status.kind === "check" ? <CheckResult check={status.check} timeZone={timeZone} /> : null}
      </div>
    </section>
  );
}

function CheckResult({ check, timeZone }: { check: Check; timeZone: string }) {
  const t = useTranslations("leaks");
  return (
    <div
      className={cn(
        "flex flex-col gap-3 bg-card p-5",
        check.state === "done" && check.matches.length > 0 ? "pixel-box-lit" : "pixel-box border",
      )}
    >
      {check.fileName ? (
        <p className="min-w-0 truncate text-sm text-muted-foreground" dir="auto">
          {check.fileName}
        </p>
      ) : null}
      {check.state === "checking" ? (
        <>
          <p className="flex items-center gap-3 font-pixel text-xl">
            <PixelEqualizer />
            {t("checking")}
          </p>
          <p className="text-sm text-muted-foreground">{t("checkingHint")}</p>
        </>
      ) : null}
      {check.state === "failed" ? (
        <p className="text-destructive">{t(`failures.${check.error}`)}</p>
      ) : null}
      {check.state === "done" && check.matches.length === 0 ? (
        <>
          <h2 className="font-pixel text-2xl">{t("noMatch.title")}</h2>
          <p className="text-muted-foreground">{t("noMatch.description")}</p>
        </>
      ) : null}
      {check.state === "done" && check.matches.length > 0 ? (
        <Matches matches={check.matches} timeZone={timeZone} />
      ) : null}
    </div>
  );
}

function Matches({ matches, timeZone }: { matches: Match[]; timeZone: string }) {
  const t = useTranslations("leaks.match");
  const [only] = matches;
  return (
    <>
      <h2 className="font-pixel text-2xl text-primary">{t("title", { count: matches.length })}</h2>
      {matches.length === 1 && only ? (
        <MatchText match={only} timeZone={timeZone} />
      ) : (
        <>
          <p>{t("several")}</p>
          <ul className="flex list-disc flex-col gap-2 ps-5">
            {matches.map((match, index) => (
              <li key={index}>
                <MatchText match={match} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-sm text-muted-foreground">
        {t(matches.every(({ fromPool }) => fromPool) ? "askFirstPool" : "askFirst")}
      </p>
    </>
  );
}

function Person({ match }: { match: Match }) {
  const t = useTranslations("leaks.match");
  if (match.recipientName === null) return t("unknownPerson");
  if (match.contactId === null) return <strong>{match.recipientName}</strong>;
  return (
    <Link href={`/contacts/${match.contactId}`} className="font-bold underline underline-offset-4">
      {match.recipientName}
    </Link>
  );
}

function MatchText({ match, timeZone }: { match: Match; timeZone: string }) {
  const t = useTranslations("leaks.match");
  const format = useFormatter();
  const parts = {
    track: match.trackVersion ? `${match.trackTitle} (${match.trackVersion})` : match.trackTitle,
    em: (chunks: ReactNode) => <em>{chunks}</em>,
    person: () => <Person match={match} />,
  };
  if (match.fromPool && match.recipientName === null) return <p>{t.rich("leftPool", parts)}</p>;
  if (match.fromPool && match.firstDownloadedAt === null) {
    return <p>{t.rich("poolWithoutTime", parts)}</p>;
  }
  const source = match.fromCatalog ? (
    <> {t("fromCatalog")}</>
  ) : match.fromPool ? (
    <> {t("fromPool")}</>
  ) : null;
  if (match.firstDownloadedAt === null) {
    return (
      <p>
        {t.rich("withoutDownload", parts)}
        {source}
      </p>
    );
  }
  const at = new Date(match.firstDownloadedAt);
  return (
    <p>
      {t.rich("withDownload", {
        ...parts,
        date: format.dateTime(at, { dateStyle: "medium", timeZone }),
        time: format.dateTime(at, { timeStyle: "short", timeZone }),
      })}
      {source}
    </p>
  );
}
