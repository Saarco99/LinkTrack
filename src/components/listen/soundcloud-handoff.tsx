"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

const SOUNDCLOUD_PREFIX = "https://soundcloud.com/";

/**
 * Records the press and opens SoundCloud. It waits for a visible tab (a link
 * opened in the background counts once it is looked at), posts the page's
 * session, and goes to the URL the answer carries. The button is the
 * no-JavaScript path too: it then posts the form, which answers with a link.
 */
export function SoundCloudHandoff({ token, sessionId }: { token: string; sessionId: string }) {
  const t = useTranslations("listen.soundcloud");
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const action = `/l/${token}/soundcloud/open`;

  const open = useCallback(async () => {
    setFailed(false);
    try {
      const response = await fetch(action, {
        method: "POST",
        // text/plain keeps it a simple request, like the listening beacons.
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ sid: sessionId, visible: document.visibilityState === "visible" }),
        cache: "no-store",
        credentials: "same-origin",
      });
      const data: unknown = response.ok ? await response.json() : null;
      const url =
        typeof data === "object" && data !== null && "url" in data && typeof data.url === "string"
          ? data.url
          : null;
      if (url === null || !url.startsWith(SOUNDCLOUD_PREFIX)) {
        setFailed(true);
        return;
      }
      window.location.replace(url);
    } catch {
      setFailed(true);
    }
  }, [action, sessionId]);

  useEffect(() => {
    function start() {
      if (started.current || document.visibilityState !== "visible") return;
      started.current = true;
      void open();
    }
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [open]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void open();
  }

  return (
    <form method="post" action={action} onSubmit={submit} className="flex flex-col gap-3">
      <input type="hidden" name="sid" value={sessionId} />
      <Button type="submit" className="self-start">
        {t("continue")}
      </Button>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("failed")}
        </p>
      ) : null}
    </form>
  );
}
