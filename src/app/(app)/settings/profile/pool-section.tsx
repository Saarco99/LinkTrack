import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { ArtistCard } from "@/components/pool/artist-card";
import { Button } from "@/components/ui/button";
import { poolProfile } from "@/server/services/pool-artists";
import { showInPoolAction } from "./actions";

const RULES = ["who", "name", "tracks", "changes"] as const;

/**
 * Whether listeners in the track pool can open this profile from a track. It
 * shows the artist the same card first. Gone while the pool is not there for
 * them, unless it is on and may have to go off.
 */
export async function PoolSection({
  workspaceId,
  poolIsThere,
}: {
  workspaceId: string;
  poolIsThere: boolean;
}) {
  const [t, profile] = await Promise.all([
    getTranslations("profile.pool"),
    poolProfile(workspaceId),
  ]);
  if (!poolIsThere && !profile?.isShown) return null;
  return (
    <section
      id="pool"
      aria-labelledby="pool-heading"
      className="pixel-box flex max-w-xl scroll-mt-6 flex-col gap-4 bg-card p-5"
    >
      <h2 id="pool-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="text-sm">{t("text")}</p>
      {profile ? (
        <>
          <div role="group" aria-label={t("preview")} className="border bg-background p-5">
            <p className="mb-4 font-pixel text-xl wrap-anywhere">{profile.name}</p>
            <ArtistCard
              artist={profile}
              coverOf={(track) => profile.covers[track.entryId] ?? null}
            />
          </div>
          <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm text-muted-foreground">
            {RULES.map((rule) => (
              <li key={rule} className="wrap-anywhere">
                {t(`rules.${rule}`, { name: profile.name })}
              </li>
            ))}
          </ul>
          <ActionForm
            action={showInPoolAction.bind(null, !profile.isShown)}
            className="flex flex-wrap items-center gap-x-4 gap-y-2"
          >
            <Button type="submit" variant={profile.isShown ? "outline" : "default"}>
              {t(profile.isShown ? "stop" : "show")}
            </Button>
            <p role="status" className="text-sm">
              {t(profile.isShown ? "on" : "off")}
            </p>
          </ActionForm>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("saveFirst")}</p>
      )}
    </section>
  );
}
