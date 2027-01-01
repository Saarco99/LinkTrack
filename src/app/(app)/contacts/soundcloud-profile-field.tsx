"use client";

import { askServer } from "@/components/press-notice";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { ContactAvatar } from "@/components/contact-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SoundCloudProfile } from "@/server/domain/contacts/soundcloud-profile";
import { lookupSoundCloudProfileAction } from "./actions";
import { useContactErrorText } from "./use-contact-error-text";

type Lookup =
  | { kind: "idle" }
  | { kind: "found"; profile: SoundCloudProfile }
  | { kind: "error"; code: string };

/**
 * The SoundCloud profile input. Leaving the field (or pressing "Check")
 * asks SoundCloud's official oEmbed who is behind the link and shows their
 * name and picture, so the artist can see it is the right person. The
 * picture is saved with the contact; typing a new link drops it.
 */
export function SoundCloudProfileField({
  defaultValue,
  initialAvatarUrl,
  label,
  hint,
  error,
  onFound,
}: {
  defaultValue: string;
  initialAvatarUrl: string | null;
  label: string;
  hint: string;
  error?: string;
  onFound: (profile: SoundCloudProfile) => void;
}) {
  const t = useTranslations("contacts.soundcloudProfile");
  const errorText = useContactErrorText();
  const input = useRef<HTMLInputElement>(null);
  // The link the current picture belongs to.
  const pictureOf = useRef(defaultValue.trim());
  const [avatar, setAvatar] = useState(initialAvatarUrl);
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  const [checking, startCheck] = useTransition();

  const check = () => {
    const value = input.current?.value.trim() ?? "";
    if (value === "") return;
    startCheck(async () => {
      const asked = await askServer(() => lookupSoundCloudProfileAction(value));
      if (!asked.reached) return;
      const result = asked.answer;
      if (result.status === "found") {
        pictureOf.current = value;
        setAvatar(result.profile.avatarUrl);
        setLookup({ kind: "found", profile: result.profile });
        onFound(result.profile);
      } else {
        setAvatar(null);
        setLookup({ kind: "error", code: result.code });
      }
    });
  };

  const lookupError = (code: string) => {
    if (code === "soundcloud_not_found") return t("notFound");
    if (code === "soundcloud_unreachable") return t("unreachable");
    return errorText(code);
  };

  const describedBy = [`soundcloudUrl-hint`, error ? "soundcloudUrl-error" : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="soundcloudUrl">{label}</Label>
      <div className="flex gap-2">
        <Input
          ref={input}
          id="soundcloudUrl"
          name="soundcloudUrl"
          defaultValue={defaultValue}
          autoComplete="off"
          maxLength={500}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            if (event.target.value.trim() !== pictureOf.current) {
              setAvatar(null);
              setLookup({ kind: "idle" });
            }
          }}
          onBlur={(event) => {
            const value = event.target.value.trim();
            if (value !== "" && value !== pictureOf.current) check();
          }}
        />
        <Button type="button" variant="outline" onClick={check} disabled={checking}>
          {t("check")}
        </Button>
      </div>
      <input type="hidden" name="soundcloudAvatarUrl" value={avatar ?? ""} />
      <p id="soundcloudUrl-hint" className="text-xs text-muted-foreground">
        {hint}
      </p>
      {error ? (
        <p id="soundcloudUrl-error" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {/* A live region, not role=status: the form's own "Saved." line is the page's status. */}
      <div aria-live="polite" className="text-sm">
        {checking ? (
          <p className="text-muted-foreground">{t("checking")}</p>
        ) : lookup.kind === "found" ? (
          <div className="pixel-box flex items-center gap-3 bg-card p-3">
            <ContactAvatar url={lookup.profile.avatarUrl} size="md" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{lookup.profile.name}</span>
              <span className="text-xs text-muted-foreground">{t("found")}</span>
              <a
                href={lookup.profile.profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-primary underline-offset-4 hover:underline"
              >
                {t("open")}
              </a>
            </div>
          </div>
        ) : lookup.kind === "error" ? (
          <p className="text-destructive">{lookupError(lookup.code)}</p>
        ) : avatar ? (
          <div className="flex items-center gap-3">
            <ContactAvatar url={avatar} size="md" />
            <span className="text-xs text-muted-foreground">{t("saved")}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
