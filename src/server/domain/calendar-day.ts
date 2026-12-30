import { z } from "zod";

/**
 * A day as a date field sends it (`YYYY-MM-DD`). A year typed with two digits
 * arrives as the year 26, which is a mistake and not a day anybody means.
 */
export const calendarDaySchema = z.iso
  .date()
  .refine((date) => date >= "2000-01-01" && date <= "2999-12-31");
