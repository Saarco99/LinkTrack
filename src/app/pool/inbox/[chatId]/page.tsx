import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ChatPanel } from "@/components/pool/chat-panel";
import { buttonVariants } from "@/components/ui/button";
import { requireInbox } from "@/server/auth/session";
import { readChat } from "@/server/services/pool-chats";

export default async function ChatPage({ params }: PageProps<"/pool/inbox/[chatId]">) {
  const [{ user, workspaceId }, { chatId }] = await Promise.all([requireInbox(), params]);
  const id = z.uuid().safeParse(chatId);
  // A chat of others looks like one that does not exist.
  const chat = id.success ? await readChat({ userId: user.id, workspaceId }, id.data) : null;
  if (!chat || !id.success) notFound();
  const t = await getTranslations("pool.inbox");
  return (
    <div className="flex flex-col gap-3">
      <Link
        href="/pool/inbox"
        className={buttonVariants({ variant: "ghost", className: "self-start" })}
      >
        {t("back")}
      </Link>
      <ChatPanel
        chatId={id.data}
        initial={chat}
        heading="h1"
        className="h-[max(22rem,calc(100dvh-var(--top-bar)-12.5rem))] md:h-[max(24rem,calc(100dvh-8.5rem))] pixel-box border bg-card"
      />
    </div>
  );
}
