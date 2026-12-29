import Form from "next/form";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { FormField } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";

/** Finds a row on any page of a long list. */
export function ListSearch({
  action,
  label,
  query,
  hidden,
}: {
  action: string;
  label: string;
  query: string;
  /** What the address keeps besides the search, such as the archived list. */
  hidden?: { name: string; value: string };
}) {
  const t = useTranslations("common.listSearch");
  const allHref = hidden ? `${action}?${hidden.name}=${hidden.value}` : action;
  return (
    <Form action={action} role="search" className="flex flex-wrap items-end gap-3">
      {hidden ? <input type="hidden" name={hidden.name} value={hidden.value} /> : null}
      <div className="min-w-0 flex-1 basis-56">
        {/* Keyed by the applied words, so "Show all" really clears the field. */}
        <FormField
          key={query}
          id="q"
          type="search"
          label={label}
          defaultValue={query}
          maxLength={200}
        />
      </div>
      <Button type="submit" variant="secondary">
        {t("find")}
      </Button>
      {query ? (
        <Link href={allHref} className={buttonVariants({ variant: "outline" })}>
          {t("showAll")}
        </Link>
      ) : null}
    </Form>
  );
}
