"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ArtistCard } from "@/components/pool/artist-card";
import { Button } from "@/components/ui/button";
import { reachServer } from "@/lib/reach-server";
import type { ArtistInPool } from "@/server/services/pool-artists";
import { artistBehindAction } from "../actions";
import { FeedSheet } from "./feed-sheet";

type Answer =
  | { state: "loading" | "failed" }
  /** Without an artist, they stopped showing it, or the track has left. */
  | { state: "there"; artist: ArtistInPool | null };

/** The artist behind a track, asked for when somebody presses the name. The music goes on. */
export function ArtistSheet({
  entryId,
  name,
  onClose,
}: {
  entryId: string;
  /** As on the track, until the profile is there. */
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("pool.artist");
  const [answer, setAnswer] = useState<Answer>({ state: "loading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isWanted = true;
    void reachServer(() => artistBehindAction(entryId)).then((result) => {
      if (!isWanted) return;
      setAnswer(result.reached ? { state: "there", artist: result.answer } : { state: "failed" });
    });
    return () => {
      isWanted = false;
    };
  }, [entryId, tries]);
  const artist = answer.state === "there" ? answer.artist : null;
  return (
    <FeedSheet open onClose={onClose} title={<bdi>{artist?.name ?? name}</bdi>}>
      {/* There from the start, so that a screen reader hears it change. */}
      <p role="status" className="empty:hidden">
        {artist ? null : t(answer.state === "there" ? "gone" : answer.state)}
      </p>
      {answer.state === "failed" ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => {
            setAnswer({ state: "loading" });
            setTries((before) => before + 1);
          }}
        >
          {t("again")}
        </Button>
      ) : null}
      {artist ? (
        <ArtistCard
          artist={artist}
          coverOf={({ entryId: id, hasArtwork }) =>
            hasArtwork ? `/pool/tracks/${id}/artwork` : null
          }
          onOpen={onClose}
        />
      ) : null}
    </FeedSheet>
  );
}
