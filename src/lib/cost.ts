export type Cost = { usd: number; basis: "reported" | "computed" };
export type Charge = { cost: Cost | null; tokens?: number };

// Keep fractional microdollars (including regional and cached rates) until display.
export const UNITS_PER_USD = 10_000_000_000;
export const units = (usd: number) => Math.round(usd * UNITS_PER_USD);
