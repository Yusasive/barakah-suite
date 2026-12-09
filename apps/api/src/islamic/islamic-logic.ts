import { addMonthsClamped } from '../amanah/afcr-engine.js';

export interface HijriDate {
  year: number;
  month: number;
  day: number;
  formatted: string;
}

const HIJRI_MONTHS = [
  'Muharram',
  'Safar',
  'Rabi al-Awwal',
  'Rabi al-Thani',
  'Jumada al-Ula',
  'Jumada al-Akhirah',
  'Rajab',
  'Shaban',
  'Ramadan',
  'Shawwal',
  'Dhu al-Qadah',
  'Dhu al-Hijjah',
];

export function gregorianToHijri(isoDate: string): HijriDate {
  const [gy, gm, gd] = isoDate.split('-').map(Number);
  const a = Math.floor((14 - gm!) / 12);
  const y = gy! + 4800 - a;
  const m = gm! + 12 * a - 3;
  const jd =
    gd! +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045;

  let l = jd - 1948440 + 10632;
  const n = Math.floor((l - 1) / 10631);
  l = l - 10631 * n + 354;
  const j =
    Math.floor((10985 - l) / 5316) * Math.floor((50 * l) / 17719) +
    Math.floor(l / 5670) * Math.floor((43 * l) / 15238);
  l =
    l -
    Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) -
    Math.floor(j / 16) * Math.floor((15238 * j) / 43) +
    29;
  const month = Math.floor((24 * l) / 709);
  const day = l - Math.floor((709 * month) / 24);
  const year = 30 * n + j - 30;
  const monthName = HIJRI_MONTHS[month - 1] ?? `M${month}`;
  return {
    year,
    month,
    day,
    formatted: `${day} ${monthName} ${year} AH`,
  };
}

export function hijriToGregorian(year: number, month: number, day: number): string {
  const jd =
    Math.floor((11 * year + 3) / 30) +
    354 * year +
    30 * month -
    Math.floor((month - 1) / 2) +
    day +
    1948440 -
    385;

  let l = jd + 68569;
  const n = Math.floor((4 * l) / 146097);
  l = l - Math.floor((146097 * n + 3) / 4);
  const i = Math.floor((4000 * (l + 1)) / 1461001);
  l = l - Math.floor((1461 * i) / 4) + 31;
  const j = Math.floor((80 * l) / 2447);
  const gd = l - Math.floor((2447 * j) / 80);
  l = Math.floor(j / 11);
  const gm = j + 2 - 12 * l;
  const gy = 100 * (n - 49) + i + l;
  return `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

export function calculateZakah(params: {
  zakatableAssetsKobo: bigint;
  deductibleLiabilitiesKobo: bigint;
  nisabKobo: bigint;
  rateBps?: number;
}): {
  zakatableBaseKobo: bigint;
  meetsNisab: boolean;
  zakahDueKobo: bigint;
} {
  const rateBps = params.rateBps ?? 250;
  const base =
    params.zakatableAssetsKobo > params.deductibleLiabilitiesKobo
      ? params.zakatableAssetsKobo - params.deductibleLiabilitiesKobo
      : 0n;
  const meetsNisab = base >= params.nisabKobo;
  const zakahDueKobo = meetsNisab ? (base * BigInt(rateBps) + 5000n) / 10_000n : 0n;
  return { zakatableBaseKobo: base, meetsNisab, zakahDueKobo };
}

export function computeFundMovement(params: {
  openingBalanceKobo: bigint;
  totalInKobo: bigint;
  totalOutKobo: bigint;
}): {
  openingBalanceKobo: bigint;
  totalInKobo: bigint;
  totalOutKobo: bigint;
  closingBalanceKobo: bigint;
} {
  const closingBalanceKobo = params.openingBalanceKobo + params.totalInKobo - params.totalOutKobo;
  return {
    openingBalanceKobo: params.openingBalanceKobo,
    totalInKobo: params.totalInKobo,
    totalOutKobo: params.totalOutKobo,
    closingBalanceKobo,
  };
}

export function computeWaqfDistributableIncome(params: {
  totalIncomeKobo: bigint;
  totalExpenseKobo: bigint;
  totalDistributedKobo: bigint;
}): bigint {
  const net = params.totalIncomeKobo - params.totalExpenseKobo - params.totalDistributedKobo;
  return net > 0n ? net : 0n;
}

/**
 * The schedule for a fixed monthly repayment: that amount each month from firstDueDate until the principal is
 * covered, the last instalment taking whatever is left.
 */
export function generateQardHasanScheduleByRate(params: {
  principalKobo: bigint;
  monthlyKobo: bigint;
  firstDueDate: string;
}): Array<{ instalmentNo: number; dueDate: string; amountDueKobo: string }> {
  if (params.monthlyKobo <= 0n) throw new Error('monthlyKobo must be positive');
  const out: Array<{ instalmentNo: number; dueDate: string; amountDueKobo: string }> = [];
  let left = params.principalKobo;
  for (let i = 0; left > 0n; i++) {
    const amt = left < params.monthlyKobo ? left : params.monthlyKobo;
    out.push({
      instalmentNo: i + 1,
      dueDate: addMonthsClamped(params.firstDueDate, i),
      amountDueKobo: amt.toString(),
    });
    left -= amt;
  }
  return out;
}

export function generateQardHasanSchedule(params: {
  principalKobo: bigint;
  tenureMonths: number;
  firstDueDate: string;
}): Array<{ instalmentNo: number; dueDate: string; amountDueKobo: string }> {
  const n = BigInt(params.tenureMonths);
  const base = params.principalKobo / n;
  const remainder = params.principalKobo - base * n;
  const out: Array<{ instalmentNo: number; dueDate: string; amountDueKobo: string }> = [];
  for (let i = 0; i < params.tenureMonths; i++) {
    const isLast = i === params.tenureMonths - 1;
    out.push({
      instalmentNo: i + 1,
      dueDate: addMonthsClamped(params.firstDueDate, i),
      amountDueKobo: (isLast ? base + remainder : base).toString(),
    });
  }
  return out;
}
