/**
 * The eye in the top bar hides every rupee on the studio's own screens; an
 * answer is words with rupees in them. Pure, tested.
 */
const N = String.raw`[\d][\d,]*(?:\.\d+)?`
const UNIT = String.raw`(?:\s?(?:lakhs?|lacs?|crores?|cr|L|k)\b)?`
const AMOUNT = String.raw`${N}(?:\s?[-–]\s?${N})?${UNIT}`
const SIGN = String.raw`[\s*_]*[-−–]?[\s*_]*`
export const maskRupees = (text: string): string =>
  text
    .replace(new RegExp(String.raw`[-−–]?(?:₹|\bRs\.?|\bINR\b)${SIGN}${AMOUNT}\**`, 'gi'), '₹ ••••')
    .replace(new RegExp(String.raw`[-−–]?\b${AMOUNT}\s?(?:rupees?\b|रुपये|रुपए|/-)`, 'gi'), '₹ ••••')
