interface PageNumber {
  today: number;
  /** Today and the 27 days before it, on the artist's clock. */
  month: number;
}

/** How many came to a page, and how often they heard something on it. */
export type PageNumbers = Record<"visitors" | "plays", PageNumber>;
