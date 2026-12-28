// Finding a blocked word in text that may be trying to hide it.
//
// Only for words. Never tidy a shop's domain like this: it would turn a look-alike
// into the real thing.

// Cyrillic and Greek letters drawn like Latin ones. The common ones, not all.
const LOOKALIKES: Record<string, string> = {
  ...{ а: "a", в: "b", с: "c", ԁ: "d", е: "e", һ: "h", і: "i", ј: "j", к: "k", ӏ: "l", м: "m" },
  ...{ о: "o", р: "p", ѕ: "s", т: "t", у: "y", х: "x", ѵ: "v" },
  ...{ α: "a", ε: "e", η: "n", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x" },
};

function words(text: string): string {
  const plain = text
    // Splits accents from letters, and turns full-width letters into ordinary ones.
    .normalize("NFKD")
    // Accents, and characters that take up no space.
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase()
    .replace(/./gsu, (char) => LOOKALIKES[char] ?? char)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return ` ${plain} `;
}

/** The first of `terms` that appears in `text` as whole words. */
export function findTerm(text: string, terms: string[]): string | undefined {
  const haystack = words(text);
  return terms.find((term) => haystack.includes(words(term)));
}
