/** Millionths of a US dollar, as a person would say it: "2.4¢", "$1.20". */
export function cents(micros: number): string {
  if (micros === 0) return "0¢";
  if (micros < 1000) return "under 0.1¢";
  if (micros < 1_000_000) return `${(micros / 10_000).toFixed(1)}¢`;
  return `$${(micros / 1_000_000).toFixed(2)}`;
}
