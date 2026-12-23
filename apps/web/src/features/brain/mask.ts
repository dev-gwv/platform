/**
 * The eye in the top bar hides every rupee on the studio's own screens; an
 * answer is words with rupees in them. Pure, tested.
 */
export const maskRupees = (text: string): string =>
  text.replace(/(?:₹|\bRs\.?|\bINR)\s?-?\d[\d,]*(?:\.\d+)?(?:\s?(?:lakhs?|lacs?|crores?|cr|L|k)\b)?/gi, '₹ ••••')
