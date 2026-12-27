import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listMessageTemplates } from "@/server/repositories/message-templates";
import { deleteTemplateAction } from "./actions";
import { TemplateRow } from "./template-row";

export default async function TemplatesPage({ searchParams }: PageProps<"/campaigns/templates">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/campaigns"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("campaigns.backToList")}
        </Link>
        <PageTitle tagline="templates">{t("campaigns.templates.title")}</PageTitle>
        <p className="max-w-2xl text-muted-foreground">{t("campaigns.templates.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <Templates searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Templates({
  searchParams,
}: Pick<PageProps<"/campaigns/templates">, "searchParams">) {
  const [{ membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("campaigns.templates"),
  ]);
  const templates = await listMessageTemplates(membership.workspaceId);
  return (
    <>
      {params.deleted === "1" ? (
        <Alert role="status">
          <AlertDescription>{t("deleted")}</AlertDescription>
        </Alert>
      ) : null}
      {templates.length === 0 ? (
        <EmptyState
          action={
            <Link href="/campaigns" className={buttonVariants()}>
              {t("emptyAction")}
            </Link>
          }
        >
          {t("empty")}
        </EmptyState>
      ) : (
        <>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("defaultNote")}</p>
          <ul aria-label={t("listLabel")} className="divide-y divide-border pixel-box border">
            {templates.map((template) => (
              <TemplateRow
                key={template.id}
                id={template.id}
                deleteAction={deleteTemplateAction.bind(null, template.id)}
                name={template.name}
                subject={template.subject}
                isDefault={template.isDefault}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
