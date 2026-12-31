"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ChatSheet } from "@/components/pool/chat-sheet";
import { Button } from "@/components/ui/button";

/** Opens the chat with the artist of a track, over the page. */
export function WriteToArtist({ entryId, title }: { entryId: string; title: string }) {
  const t = useTranslations("pool.chat");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        aria-haspopup="dialog"
        aria-label={t("writeLabel", { track: title })}
        onClick={() => setOpen(true)}
      >
        {t("write")}
      </Button>
      <ChatSheet entryId={entryId} open={open} onOpenChange={setOpen} />
    </>
  );
}
