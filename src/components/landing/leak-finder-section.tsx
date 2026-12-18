import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { marksAreOn } from "@/server/services/marked-downloads";

const STEPS = ["send", "mark", "drop"] as const;

/** One track's loudness in pixel cells; every copy below is this same drawing. */
const WAVE = [
  2, 3, 5, 4, 6, 8, 7, 5, 6, 9, 8, 6, 4, 5, 7, 10, 9, 7, 8, 10, 6, 4, 3, 5, 8, 9, 10, 8, 6, 7, 9, 5,
  4, 6, 7, 5, 3, 4, 2, 1,
] as const;
const CELLS = 10;

/** Where each copy differs. Made up, like the names, which are in the messages. */
const COPIES = [
  { name: "first", marks: [4, 9, 17, 26, 33] },
  { name: "second", marks: [2, 12, 19, 23, 35] },
  { name: "third", marks: [7, 14, 21, 29, 37] },
] as const;
const LEAKED = COPIES[1];

/**
 * The leak finder, high on the landing page. A server without the marking
 * programs must not promise it. That is known only where the app runs, so the
 * check waits for a request instead of being decided in the build.
 */
export async function LeakFinderSection() {
  await connection();
  if (!(await marksAreOn())) return null;
  const t = await getTranslations("landing.leaks");
  return (
    <section
      aria-labelledby="leaks-title"
      className="grid gap-8 pixel-box-lit bg-card p-6 md:p-8 lg:grid-cols-2 lg:items-center lg:gap-10"
    >
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-3">
          <h2 id="leaks-title" className="font-pixel text-4xl text-balance text-primary">
            {t("heading")}
          </h2>
          <p className="text-lg">{t("intro")}</p>
        </div>
        <ol className="flex flex-col gap-3">
          {STEPS.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center bg-signal font-pixel text-signal-foreground"
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <h3 className="font-pixel text-lg">{t(`steps.${step}.title`)}</h3>
                <p className="text-sm text-muted-foreground">{t(`steps.${step}.body`)}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">{t("honest")}</p>
        <Link
          href="/guide#leaks"
          className={cn(buttonVariants({ variant: "outline" }), "self-start")}
        >
          {t("more")}
        </Link>
      </div>
      <LeakPicture />
    </section>
  );
}

async function LeakPicture() {
  const t = await getTranslations("landing.leaks.picture");
  return (
    <div role="img" aria-label={t("label")} className="min-w-0">
      <div aria-hidden className="flex flex-col gap-3">
        {COPIES.map((copy) => {
          const match = copy === LEAKED;
          return (
            <div
              key={copy.name}
              className={cn(
                "flex flex-col gap-2 bg-background p-3",
                match ? "pixel-box-match" : "pixel-box border opacity-60",
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-pixel text-sm">{t(`names.${copy.name}`)}</span>
                {match ? (
                  <span className="shrink-0 bg-success px-2 font-pixel text-xs text-background">
                    {t("match")}
                  </span>
                ) : null}
              </div>
              <MarkedWave marks={copy.marks} />
            </div>
          );
        })}
        <div className="flex flex-col items-center gap-1">
          <span className="font-pixel text-xl leading-none text-success">▲</span>
          <div className="flex w-full flex-col gap-2 border-2 border-dashed border-success bg-background p-3">
            <span className="truncate font-pixel text-sm text-success">{t("leaked")}</span>
            <MarkedWave marks={LEAKED.marks} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The shared waveform in square cells, with this copy's bars lit. */
function MarkedWave({ marks }: { marks: readonly number[] }) {
  return (
    <svg
      viewBox={`0 0 ${WAVE.length * 4} ${CELLS * 2}`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className="h-9 w-full"
    >
      {WAVE.map((height, index) => (
        <rect
          key={index}
          x={index * 4}
          y={CELLS - height}
          width={3}
          height={height * 2}
          className={marks.includes(index) ? "fill-signal" : "fill-(--waveform-unplayed)"}
        />
      ))}
    </svg>
  );
}
