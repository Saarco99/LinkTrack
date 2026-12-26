"use client";

import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { describedBy, FieldShell } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { searchPhoneCountries, takeCountryCode, type PhoneCountry } from "@/lib/phone-code";
import flags from "./flags.svg";

const LAST_PICKED_KEY = "linktrack:phone-country";

/** Pictures, because Chrome on Windows shows flag emoji as two letters. */
function Flag({ country }: { country: string }) {
  return (
    <svg aria-hidden="true" className="h-3.5 w-5 shrink-0 ring-1 ring-foreground/15">
      <use href={`${flags.src}#${country}`} />
    </svg>
  );
}

const neverChanges = () => () => {};

function lastPicked(): string {
  try {
    return localStorage.getItem(LAST_PICKED_KEY) ?? "";
  } catch {
    return ""; // The browser keeps nothing: start without a country.
  }
}

function rememberPicked(country: string) {
  try {
    localStorage.setItem(LAST_PICKED_KEY, country);
  } catch {
    // Only a convenience.
  }
}

/**
 * A phone number with its country next to it. Sends the number as typed (`id`),
 * the picked country, and whether the number had its code, which this took off.
 * The server reads the number; nothing here knows how a country's numbers look.
 */
export function PhoneField({
  id,
  countryName,
  codeTakenName,
  label,
  error,
  initialNumber,
  initialCountry,
  initialCodeTaken,
  countries,
  maxLength,
}: {
  id: string;
  countryName: string;
  codeTakenName: string;
  label: string;
  /** Already translated. */
  error?: string;
  initialNumber: string;
  initialCountry: string;
  /** The number was stored or written with its code, which is shown apart. */
  initialCodeTaken: boolean;
  countries: PhoneCountry[];
  maxLength: number;
}) {
  const t = useTranslations("contacts.form.phone");
  const [number, setNumber] = useState(initialNumber);
  const [picked, setPicked] = useState(initialCountry);
  const [codeTaken, setCodeTaken] = useState(initialCodeTaken);
  // Decided once: after an error the form's own values come back as the initial ones.
  const [startedEmpty] = useState(initialNumber === "" && initialCountry === "");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const allReplaced = useRef(false);
  const last = useSyncExternalStore(neverChanges, lastPicked, () => "");
  // A saved number that belongs to no country in the list stays without one.
  const value = picked || (startedEmpty ? last : "");
  const country = countries.find((one) => one.value === value) ?? null;

  // Only the browser's own event still sees what is selected before the change.
  useEffect(() => {
    const field = input.current;
    const look = () => {
      allReplaced.current =
        field !== null &&
        field.value !== "" &&
        field.selectionStart === 0 &&
        field.selectionEnd === field.value.length;
    };
    field?.addEventListener("beforeinput", look);
    return () => field?.removeEventListener("beforeinput", look);
  }, []);

  const pick = (next: string) => {
    // The code that was taken off belongs to the number and not to the new country.
    if (countries.find((one) => one.value === next)?.code !== country?.code) setCodeTaken(false);
    setPicked(next);
    rememberPicked(next);
  };
  /**
   * `whole`: the number is all there, so a code at its start is really one.
   * `replaced`: nothing is left of the number that was there.
   */
  const type = (text: string, { whole, replaced }: { whole: boolean; replaced: boolean }) => {
    // From here on the country belongs to this number: another tab's pick must not change it.
    if (picked === "" && value !== "") setPicked(value);
    const full = whole ? takeCountryCode(text, value, countries) : null;
    if (full) {
      pick(full.country);
      setCodeTaken(true);
    } else if (replaced || (text.trim() === "" && number !== "")) {
      // Another number: its code was never taken off. A field that is empty
      // because only the code was typed so far keeps it.
      setCodeTaken(false);
    }
    setNumber(full ? full.number : text);
  };

  const hint = !country
    ? t("hintNoCountry")
    : country.example
      ? t("hint", { example: country.example })
      : undefined;

  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <div className="flex gap-2">
        <Combobox.Root
          items={countries}
          filteredItems={searchPhoneCountries(query, countries)}
          value={country}
          onValueChange={(next) => {
            if (next) pick(next.value);
          }}
          inputValue={query}
          onInputValueChange={setQuery}
          itemToStringLabel={(one) => one.label}
          isItemEqualToValue={(one, other) => one.value === other.value}
          autoHighlight
        >
          <Combobox.Trigger
            aria-label={
              country ? t("picked", { country: country.label, code: country.code }) : t("pick")
            }
            className="pixel-box flex h-9 shrink-0 items-center gap-2 border bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30 pointer-coarse:h-11"
          >
            {country ? (
              <>
                <Flag country={country.value} />
                <span className="tabular-nums">+{country.code}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{t("none")}</span>
            )}
            <ChevronDownIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Positioner align="start" sideOffset={4} className="z-50 outline-none">
              <Combobox.Popup
                aria-label={t("pick")}
                className="flex max-h-[min(var(--available-height),22rem)] w-80 max-w-[var(--available-width)] flex-col pixel-box border bg-popover text-popover-foreground"
              >
                <div className="border-b p-2">
                  <Combobox.Input
                    render={<Input />}
                    aria-label={t("search")}
                    placeholder={t("search")}
                    autoComplete="off"
                  />
                </div>
                <Combobox.Empty className="px-3 text-sm text-muted-foreground not-empty:py-3">
                  {t("notFound")}
                </Combobox.Empty>
                <Combobox.List className="min-h-0 overflow-y-auto overscroll-contain not-empty:p-1">
                  {(one: PhoneCountry) => (
                    <Combobox.Item
                      key={one.value}
                      value={one}
                      className="flex cursor-default items-center gap-3 px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:py-3"
                    >
                      <Flag country={one.value} />
                      <span className="min-w-0 flex-1">{one.label}</span>
                      <span className="tabular-nums">+{one.code}</span>
                      <span className="size-4 shrink-0">
                        <Combobox.ItemIndicator>
                          <CheckIcon className="size-4" aria-hidden="true" />
                        </Combobox.ItemIndicator>
                      </span>
                    </Combobox.Item>
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
        <Input
          ref={input}
          id={id}
          name={id}
          type="tel"
          autoComplete="off"
          maxLength={maxLength}
          value={number}
          onChange={({ target, nativeEvent }) => {
            const pasted =
              nativeEvent instanceof InputEvent && nativeEvent.inputType.startsWith("insertFrom");
            // A "+" typed in front of a number is the start of a code: wait for the rest.
            const whole = pasted || target.selectionStart === target.value.length;
            type(target.value, { whole, replaced: allReplaced.current });
            allReplaced.current = false;
          }}
          onBlur={() => type(number, { whole: true, replaced: false })}
          aria-describedby={describedBy({ id, label, hint, error })}
          aria-invalid={error ? true : undefined}
        />
        <input type="hidden" name={countryName} value={value} />
        <input type="hidden" name={codeTakenName} value={codeTaken ? "on" : ""} />
      </div>
    </FieldShell>
  );
}
