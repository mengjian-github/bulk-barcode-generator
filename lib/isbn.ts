// ISBN handling for the local Bookland/ISBN tool mode.
// Everything here runs on the device: parse an ISBN-10 or ISBN-13, verify its
// check digit, and convert ISBN-10 to the 978 ISBN-13 form with a freshly
// calculated check digit.

export type BookInput = {
  /** ISBN-10 accepted by the parser, kept for the row's own message. */
  isbn10: string | null;
  /** Digits the tool prints: the ISBN-13 form of this row. */
  ean13: string;
};

const clean = (raw: string) => raw.replace(/[\s-]+/g, "").toUpperCase();

const sumWeighted = (digits: string, firstWeight: number): number => {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    sum += Number(digits[index]) * (index % 2 === 0 ? firstWeight : 4 - firstWeight);
  }
  return sum;
};

/** The digit (0-9) that makes an EAN-13's first twelve digits total a multiple of 10. */
export const ean13CheckDigit = (firstTwelve: string): number => (10 - (sumWeighted(firstTwelve, 1) % 10)) % 10;

/** The character (0-9 or X) that makes an ISBN-10's first nine digits total a
 *  multiple of 11. The first nine digits carry the descending weights
 *  10, 9, 8, 7, 6, 5, 4, 3, 2 — never the alternating 1/3 weights an EAN-13
 *  uses — and the character that closes the sum is 10 mod 11 (written X). */
export const isbn10CheckCharacter = (firstNine: string): string => {
  let sum = 0;
  for (let index = 0; index < firstNine.length; index += 1) {
    sum += Number(firstNine[index]) * (10 - index);
  }
  return String((11 - (sum % 11)) % 11).replace("10", "X");
};

/** True when a cleaned ten-character ISBN-10 closes: the last character equals
 *  the one `isbn10CheckCharacter` derives from the first nine digits. The
 *  comparison runs on the computed value, so a wrong check character is a
 *  rejection whatever its shape. */
const validIsbn10 = (digits: string): boolean => {
  if (!/^\d{9}[\dX]$/.test(digits)) return false;
  const expected = isbn10CheckCharacter(digits.slice(0, 9));
  return digits[9] === expected;
};

export const isBookPrefix = (ean13: string): boolean => /^97[89]/.test(ean13);

/** Parse one row of the Bookland mode: an ISBN-10 (hyphens and spaces optional,
 *  a trailing X allowed) or an ISBN-13 (978/979 with a correct check digit).
 *  Returns null when the row cannot be used, with the reason for that row. */
export function parseBookInput(raw: string): { input: BookInput | null; error: string | null } {
  const trimmed = raw.trim();
  const digits = clean(trimmed);
  if (!digits) return { input: null, error: "An ISBN is required." };

  // ISBN-10: nine digits plus a check character that may be X.
  if (/^\d{9}[\dX]$/.test(digits)) {
    if (!validIsbn10(digits)) {
      const expected = isbn10CheckCharacter(digits.slice(0, 9));
      return { input: null, error: `ISBN-10 check character is wrong: it should be ${expected}.` };
    }
    const isbn13 = `978${digits.slice(0, 9)}${ean13CheckDigit(`978${digits.slice(0, 9)}`)}`;
    return { input: { isbn10: trimmed, ean13: isbn13 }, error: null };
  }

  // ISBN-13: 978/979 with its own check digit.
  if (/^\d{13}$/.test(digits)) {
    if (!isBookPrefix(digits)) {
      return { input: null, error: "Bookland books begin with 978 or 979; this ISBN-13 starts with something else." };
    }
    const expected = ean13CheckDigit(digits.slice(0, 12));
    if (Number(digits[12]) !== expected) {
      return { input: null, error: `ISBN-13 check digit is wrong: it should be ${expected}.` };
    }
    return { input: { isbn10: null, ean13: digits }, error: null };
  }

  const shape = digits.length <= 10 ? "an ISBN-10 (9 digits plus a check character)" : "an ISBN-13 (13 digits)";
  return { input: null, error: `This row is neither ${shape}. Keep the digits; hyphens and spaces are fine.` };
}

/** Format an ISBN-13 as the grouped form printed under a book barcode. */
export function formatIsbn13(ean13: string): string {
  return isBookPrefix(ean13)
    ? `${ean13.slice(0, 3)}-${ean13.slice(3, 4)}-${ean13.slice(4, 6)}-${ean13.slice(6, 12)}-${ean13.slice(12)}`
    : ean13;
}
