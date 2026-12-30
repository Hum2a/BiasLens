/** Undoes tricks that hide a word from a program while a person still reads it (PRJ-5835). Ordinary text comes back unchanged. */
export const DISGUISED_TEXT_VERSION = "disguised-text-v1";

/** Characters nobody can see. */
const HIDDEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
/** Wide, bold, italic and circled letters. */
const STYLED = /[\uff01-\uff5e\u24b6-\u24e9\u{1d400}-\u{1d7ff}]+/gu;
/** Greek and Cyrillic letters that look like Latin ones. */
const TWINS: Record<string, string> = {
  а: "a", в: "b", е: "e", ѕ: "s", і: "i", ї: "i", ј: "j", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ԁ: "d", ӏ: "l",
  А: "A", В: "B", Е: "E", Ѕ: "S", І: "I", Ј: "J", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X",
  α: "a", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
};
const DIGITS: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", $: "s" };

/** For reading by a program only: never show or store the result. */
export function undisguise(text: string): string {
  // Nothing to undo in plain text, and stored scores must not move.
  if (!/[\uff01-\uff5e\u24b6-\u24e9]/.test(text) && /^[\p{Script=Latin}\d\s.,:;'"’‘“”!?()|/&%£€–—-]*$/u.test(text) && !/\p{L}\d\p{L}|\p{L}[.\-_ ]\p{L}[.\-_ ]\p{L}[.\-_ ]\p{L}/u.test(text) && !/\u00ad/.test(text)) return text;
  return text
    .replace(HIDDEN, "")
    .replace(STYLED, (s) => s.normalize("NFKC"))
    .replace(/[\p{L}\p{M}]+/gu, (w) => (/\p{Script=Latin}/u.test(w) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(w) ? [...w].map((c) => TWINS[c] ?? c).join("") : w))
    .replace(/(?<=[a-z])[01345@$]+(?=[a-z])/g, (s) => [...s].map((c) => DIGITS[c]).join(""))
    // k.i.l.l.e.d, k-i-l-l-e-d and k i l l e d
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:([.\-_ ])\p{L})(?:\1\p{L}){2,}(?![\p{L}\p{N}])/gu, (s) => s.replace(/[.\-_ ]/g, ""));
}
