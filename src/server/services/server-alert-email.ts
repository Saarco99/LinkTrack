import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { byteSizeLabel } from "@/lib/byte-size";
import type { AlertKind } from "@/server/domain/server-alerts";

/** What is wrong, with the numbers the email names. */
export type ServerProblem =
  | { kind: "backup"; finishedAt: Date | null }
  | { kind: "disk"; freeBytes: number; totalBytes: number }
  | { kind: "sending"; lastHeartbeat: Date | null; stuckSince: Date | null }
  | { kind: "website" };

export interface AlertRecipient {
  appUrl: string;
  name: string;
}

interface Mail {
  subject: string;
  body: string;
}

const when = (date: Date) =>
  `${new Intl.DateTimeFormat(defaultLocale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date)} UTC`;

const translator = () =>
  createTranslator({ locale: defaultLocale, messages, namespace: "serverAlerts" });

function mail(to: AlertRecipient, subject: string, paragraphs: string[]): Mail {
  const t = translator();
  const url = `${to.appUrl.replace(/\/+$/, "")}/admin/health`;
  return {
    subject,
    body: [t("greeting", { name: to.name }), ...paragraphs, t("footer", { url })].join("\n\n"),
  };
}

function whatIsWrong(problem: ServerProblem, since: Date): string {
  const t = translator();
  switch (problem.kind) {
    case "backup":
      return problem.finishedAt
        ? t("backup.what", { when: when(problem.finishedAt) })
        : t("backup.whatNever");
    case "disk":
      return t("disk.what", {
        free: byteSizeLabel(problem.freeBytes),
        total: byteSizeLabel(problem.totalBytes),
      });
    case "sending":
      if (problem.stuckSince) return t("sending.stuck", { when: when(problem.stuckSince) });
      return problem.lastHeartbeat
        ? t("sending.stopped", { when: when(problem.lastHeartbeat) })
        : t("sending.stoppedNever");
    case "website":
      return t("website.what", { when: when(since) });
  }
}

/** Plain text: what is wrong, the one thing to do, and when the next email comes. */
export function composeServerAlert(
  problem: ServerProblem,
  about: { since: Date; cameBack: boolean },
  to: AlertRecipient,
): Mail {
  const t = translator();
  return mail(to, t(`${problem.kind}.subject`), [
    whatIsWrong(problem, about.since),
    t(`${problem.kind}.todo`),
    t("moreHelp"),
    t(about.cameBack ? "onlyOnceAgain" : "onlyOnce"),
  ]);
}

export function composeAllClear(kind: AlertKind, to: AlertRecipient): Mail {
  const t = translator();
  return mail(to, t(`${kind}.fixedSubject`), [t(`${kind}.fixed`)]);
}

export function composeTestAlert(to: AlertRecipient): Mail {
  const t = translator();
  return mail(to, t("test.subject"), [t("test.what"), t("test.todo")]);
}
