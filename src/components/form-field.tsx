import type { ComponentProps, ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  /** Already translated. */
  error?: string;
}

/** Ties the label, hint and error to the control for screen readers. */
export function describedBy({ id, hint, error }: FieldProps): string | undefined {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function FieldMessages({ id, hint, error }: Omit<FieldProps, "label">) {
  return (
    <>
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}

export function FieldShell({
  id,
  label,
  hint,
  error,
  children,
}: FieldProps & { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  );
}

export function FormField({
  id,
  label,
  hint,
  error,
  ...inputProps
}: FieldProps & ComponentProps<"input">) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <Input
        id={id}
        name={id}
        aria-describedby={describedBy({ id, label, hint, error })}
        aria-invalid={error ? true : undefined}
        {...inputProps}
      />
    </FieldShell>
  );
}

export function TextareaField({
  id,
  label,
  hint,
  error,
  ...textareaProps
}: FieldProps & ComponentProps<"textarea">) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <Textarea
        id={id}
        name={id}
        aria-describedby={describedBy({ id, label, hint, error })}
        aria-invalid={error ? true : undefined}
        {...textareaProps}
      />
    </FieldShell>
  );
}

export type SelectOption = { value: string; label: string };
export type SelectGroup = { label: string; options: SelectOption[] };

export function SelectField({
  id,
  label,
  hint,
  error,
  options = [],
  groups = [],
  ...selectProps
}: FieldProps &
  Omit<ComponentProps<"select">, "size"> & {
    options?: SelectOption[];
    /** Options under a heading each, after the plain ones. */
    groups?: SelectGroup[];
  }) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <NativeSelect
        id={id}
        name={id}
        className="w-full"
        aria-describedby={describedBy({ id, label, hint, error })}
        aria-invalid={error ? true : undefined}
        {...selectProps}
      >
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
        {groups.map((group) => (
          <NativeSelectOptGroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <NativeSelectOption key={option.value} value={option.value}>
                {option.label}
              </NativeSelectOption>
            ))}
          </NativeSelectOptGroup>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}

/** A native checkbox: it submits "on" when ticked and nothing otherwise. */
export function CheckboxField({
  id,
  label,
  hint,
  error,
  ...inputProps
}: FieldProps & Omit<ComponentProps<"input">, "type">) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id={id}
          name={id}
          className="mt-px size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
          aria-describedby={describedBy({ id, label, hint, error })}
          aria-invalid={error ? true : undefined}
          {...inputProps}
        />
        <Label htmlFor={id} className="leading-snug">
          {label}
        </Label>
      </div>
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  );
}
