import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { artistsWithAddress } from "@/server/services/pool-chats";
import { hideEmailAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

/** The artists who see this listener's email address, with a button that takes it back. */
export async function ShownToArtists({ userId }: { userId: string }) {
  const [t, tChat, artists] = await Promise.all([
    getTranslations("pool.shown"),
    getTranslations("pool.chat"),
    artistsWithAddress(userId),
  ]);
  return (
    <OwnList id="shown" title={t("title")}>
      <p className="text-sm text-muted-foreground">{t(artists.length === 0 ? "none" : "text")}</p>
      {artists.length === 0 ? null : (
        <ul className="flex flex-col gap-5">
          {artists.map(({ chatId, name }) => {
            const artist = name ?? tChat("someArtist");
            return (
              <li key={chatId} className="flex min-w-0 flex-col items-start gap-3 border-s-2 ps-3">
                <h3 className="font-medium wrap-anywhere">
                  <Link
                    href={`/pool/inbox/${chatId}`}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    <bdi>{artist}</bdi>
                  </Link>
                </h3>
                <TakeBack
                  action={hideEmailAction.bind(null, chatId)}
                  label={t("stopLabel", { artist })}
                  done={t("stopped", { artist })}
                >
                  {t("stop")}
                </TakeBack>
              </li>
            );
          })}
        </ul>
      )}
    </OwnList>
  );
}
