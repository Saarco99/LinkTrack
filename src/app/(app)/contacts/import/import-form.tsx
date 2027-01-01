"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import type { CsvColumnField, CsvRowError } from "@/server/domain/contacts/csv-import";
import type { ImportAttentionRow, ImportPreview } from "@/server/services/contact-import";
import { contactImportAction } from "../actions";
import { useContactErrorText } from "../use-contact-error-text";
import { idleImportState, type ImportState } from "./state";

type FileError = Extract<ImportState, { status: "error" }>["error"];

export function ImportForm({ maxBytes, maxRows }: { maxBytes: number; maxRows: number }) {
  const t = useTranslations("contacts.import");
  const [state, dispatch, pending] = useServerAction(contactImportAction, idleImportState);
  // The file the preview was made from. The import sends this one, so picking
  // another file without checking it can never import unseen rows.
  const [checkedFile, setCheckedFile] = useState<File | null>(null);
  const [tooLarge, setTooLarge] = useState(false);

  const check = (formData: FormData) => {
    const file = formData.get("file");
    // Checked here too, so a large file is not uploaded only to be refused.
    if (file instanceof File && file.size > maxBytes) {
      setTooLarge(true);
      return;
    }
    setTooLarge(false);
    setCheckedFile(file instanceof File ? file : null);
    formData.set("intent", "preview");
    dispatch(formData);
  };
  const runImport = () => {
    if (!checkedFile) return;
    const formData = new FormData();
    formData.set("intent", "import");
    formData.set("file", checkedFile);
    dispatch(formData);
  };

  const fileError: FileError | null = tooLarge
    ? { code: "file_too_large", maxBytes }
    : state.status === "error"
      ? state.error
      : null;

  return (
    <div className="flex flex-col gap-6">
      <form action={check} className="flex flex-col gap-4" noValidate>
        <FileErrorMessage error={fileError} maxRows={maxRows} />
        <FormField id="file" type="file" label={t("file")} accept=".csv,.tsv,.txt,text/csv" />
        <Button type="submit" variant="secondary" pending={pending} className="self-start">
          {pending ? t("checking") : t("check")}
        </Button>
      </form>

      {state.status === "preview" ? (
        <PreviewView
          fileName={state.fileName}
          preview={state.preview}
          pending={pending}
          onImport={runImport}
        />
      ) : null}

      {state.status === "imported" ? (
        <Alert role="status">
          <AlertDescription className="flex flex-col items-start gap-2">
            {t("imported", { imported: state.imported, skipped: state.skipped })}
            <Link href="/contacts" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("viewContacts")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function FileErrorMessage({ error, maxRows }: { error: FileError | null; maxRows: number }) {
  const t = useTranslations("contacts");
  if (error === null) return <FormError message={null} />;
  const message =
    error.code === "unterminated_quote"
      ? t("import.fileErrors.unterminated_quote", { row: error.row })
      : error.code === "too_many_rows"
        ? t("import.fileErrors.too_many_rows", { maxRows })
        : error.code === "duplicate_column"
          ? t("import.fileErrors.duplicate_column", { field: fieldLabel(t, error.field) })
          : t(`import.fileErrors.${error.code}`);
  return <FormError message={message} />;
}

type ContactsT = ReturnType<typeof useTranslations<"contacts">>;

function fieldLabel(t: ContactsT, field: CsvColumnField | CsvRowError["field"]): string {
  if (field === "firstName" || field === "lastName" || field === "row" || field === "form") {
    return t(`import.fieldNames.${field}`);
  }
  return t(`form.fields.${field}`);
}

function PreviewView({
  fileName,
  preview,
  pending,
  onImport,
}: {
  fileName: string;
  preview: ImportPreview;
  pending: boolean;
  onImport: () => void;
}) {
  const t = useTranslations("contacts");
  const { counts } = preview;
  return (
    <section aria-labelledby="preview-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="preview-heading" className="font-pixel text-xl">
          {t("import.previewHeading")}
        </h2>
        <p className="font-mono text-sm text-muted-foreground" dir="ltr">
          {fileName}
        </p>
      </div>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Badge>{t("import.counts.new", { count: counts.new })}</Badge>
        </li>
        <li>
          <Badge variant="secondary">
            {t("import.counts.matches_existing", { count: counts.matches_existing })}
          </Badge>
        </li>
        <li>
          <Badge variant="secondary">
            {t("import.counts.duplicate_in_file", { count: counts.duplicate_in_file })}
          </Badge>
        </li>
        <li>
          <Badge variant={counts.invalid > 0 ? "destructive" : "secondary"}>
            {t("import.counts.invalid", { count: counts.invalid })}
          </Badge>
        </li>
      </ul>

      <div className="flex flex-col gap-1 text-sm">
        <h3 className="font-medium">{t("import.columnsMapped")}</h3>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          {preview.columns.map((column, index) => (
            <li key={index}>
              <span className="text-foreground">{column.header || "—"}</span> →{" "}
              {column.field ? fieldLabel(t, column.field) : t("import.ignored")}
            </li>
          ))}
        </ul>
      </div>

      {preview.sample.length > 0 ? (
        <RowTable
          caption={t("import.sampleHeading")}
          footer={
            counts.new > preview.sample.length
              ? t("import.sampleMore", { count: counts.new - preview.sample.length })
              : null
          }
          rows={preview.sample.map((row) => ({
            row: row.row,
            name: row.name,
            detail:
              row.email ??
              row.soundcloudUrl ??
              row.trackstackInboxUrl ??
              (row.instagramHandle ? `@${row.instagramHandle}` : (row.whatsappNumber ?? "")),
          }))}
          detailHeader={t("columns.channels")}
        />
      ) : null}

      {preview.attention.length > 0 ? (
        <RowTable
          caption={t("import.attentionHeading")}
          footer={
            preview.moreAttention > 0
              ? t("import.moreAttention", { count: preview.moreAttention })
              : null
          }
          rows={preview.attention.map((row) => ({
            row: row.row,
            name: row.status === "invalid" ? "—" : row.name,
            detail: <AttentionReason row={row} />,
          }))}
          detailHeader={t("import.reason")}
        />
      ) : null}

      {counts.new > 0 ? (
        <form action={onImport}>
          <Button type="submit" pending={pending}>
            {pending ? t("import.importing") : t("import.importButton", { count: counts.new })}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t("import.nothingToImport")}</p>
      )}
    </section>
  );
}

function AttentionReason({ row }: { row: ImportAttentionRow }) {
  const t = useTranslations("contacts");
  const errorText = useContactErrorText();
  if (row.status === "duplicate_in_file") {
    return <>{t("import.duplicateInFile", { row: row.duplicateOfRow })}</>;
  }
  if (row.status === "matches_existing") {
    const fields = row.fields
      .map((field) => t(field === "email" ? "form.fields.email" : "form.fields.soundcloudUrl"))
      .join(", ");
    return <>{t("import.matchesExisting", { fields })}</>;
  }
  return (
    <ul>
      {row.errors.map((error, index) => (
        <li key={index}>
          {t("import.fieldError", {
            field: fieldLabel(t, error.field),
            error: errorText(error.code) ?? "",
          })}
        </li>
      ))}
    </ul>
  );
}

function RowTable({
  caption,
  footer,
  rows,
  detailHeader,
}: {
  caption: string;
  footer: string | null;
  rows: { row: number; name: string; detail: ReactNode }[];
  detailHeader: string;
}) {
  const t = useTranslations("contacts.import");
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto pixel-box border">
        <table className="w-full text-sm">
          <caption className="px-4 py-2 text-start font-medium">{caption}</caption>
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              <th scope="col" className="px-2 py-2 text-start font-pixel font-normal sm:px-4">
                {t("row")}
              </th>
              <th scope="col" className="px-2 py-2 text-start font-pixel font-normal sm:px-4">
                {t("contact")}
              </th>
              <th scope="col" className="px-2 py-2 text-start font-pixel font-normal sm:px-4">
                {detailHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.row} className="border-t border-border align-top">
                <td className="px-2 py-2 tabular-nums sm:px-4">{row.row}</td>
                {/* Room for a normal word, so only a longer value, such as an address, breaks. */}
                <td className="min-w-28 px-2 py-2 wrap-anywhere sm:px-4">{row.name}</td>
                <td className="min-w-36 px-2 py-2 wrap-anywhere sm:px-4">{row.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footer ? <p className="text-sm text-muted-foreground">{footer}</p> : null}
    </div>
  );
}
