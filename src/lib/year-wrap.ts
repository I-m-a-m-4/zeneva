import type { Customer, Product, Receipt } from '@/types';
import { safeToDate } from '@/lib/utils';
import { resolveBaseUnitsSold, resolveReceiptLineUnitCost } from '@/lib/uom';

export interface WrapMonthStat {
  monthIndex: number; // 0..11
  label: string;      // Jan..Dec
  fullLabel: string;  // January..December
  revenue: number;
  profit: number;
  orders: number;
  units: number;
}

export interface WrapProductStat {
  productId: string;
  name: string;
  imageUrl?: string | null;
  revenue: number;
  profit: number;
  units: number;
  sharePct: number;
}

export interface WrapPaymentStat {
  method: string;
  amount: number;
  count: number;
  sharePct: number;
}

export interface WrapBlueprintPlay {
  id: string;
  eyebrow: string;
  title: string;
  impactAmount: number | null;
  impactLabel: string;
  detail: string;
}

export interface WrapNextYearBlueprint {
  targetYear: number;
  targetRevenue: number;
  targetLabel: string;
  gapToTarget: number;
  multipleNeeded: number;
  peakPaceAnnualized: number;
  currentOrdersPerActiveDay: number;
  neededOrdersPerDay: number;
  plays: WrapBlueprintPlay[];
}

export interface YearWrapData {
  year: number;
  businessName: string;
  currencySymbol: string;
  hasData: boolean;
  totalRevenue: number;
  totalCogs: number;
  grossProfit: number;
  grossMarginPct: number;
  totalOrders: number;
  totalUnitsSold: number;
  avgOrderValue: number;
  activeDays: number;
  longestStreakDays: number;
  months: WrapMonthStat[];
  activeMonthsCount: number;
  peakMonth: WrapMonthStat | null;
  firstActiveMonth: WrapMonthStat | null;
  slowestActiveMonth: WrapMonthStat | null;
  growthMultiplier: number | null;
  postPeakDipPct: number | null;
  busiestDayOfWeek: { name: string; revenue: number; orders: number; sharePct: number } | null;
  peakHourWindow: { label: string; orders: number; sharePct: number } | null;
  biggestSingleDay: { dateLabel: string; revenue: number; orders: number } | null;
  topProductsByRevenue: WrapProductStat[];
  topProductByUnits: WrapProductStat | null;
  top5RevenueSharePct: number;
  topCustomer: { name: string; orders: number; spent: number } | null;
  uniqueCustomersCount: number;
  repeatCustomersCount: number;
  repeatCustomerRatePct: number;
  topCashier: { name: string; orders: number; revenue: number } | null;
  paymentMix: WrapPaymentStat[];
  persona: {
    title: string;
    tagline: string;
  };
  /** Deep, non-obvious stories that never appear in standard reports. */
  uniqueInsights: {
    firstSale: { dateLabel: string; timeLabel: string; amount: number; firstItemName: string } | null;
    whaleReceipt: {
      dateLabel: string;
      amount: number;
      itemCount: number;
      multipleOfAvg: number;
      customerName?: string | null;
    } | null;
    powerDuo: {
      productA: string;
      productB: string;
      pairCount: number;
    } | null;
    hiddenMarginGem: {
      name: string;
      marginPct: number;
      profit: number;
      units: number;
    } | null;
    earliestSale: { timeLabel: string; dateLabel: string } | null;
    latestSale: { timeLabel: string; dateLabel: string } | null;
    busiestSingleHour: {
      dateLabel: string;
      hourLabel: string;
      orders: number;
      revenue: number;
    } | null;
    paydayEffect: {
      paydayDailyAvg: number;
      midMonthDailyAvg: number;
      liftPct: number;
    } | null;
    biggestMonthlyJump: {
      fromMonth: string;
      toMonth: string;
      jumpPct: number;
      fromRev: number;
      toRev: number;
    } | null;
    weekendVsWeekday: {
      weekendSharePct: number;
      weekdaySharePct: number;
    } | null;
  };
  suggestedTargets: { value: number; label: string }[];
  defaultTargetRevenue: number;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatWrapMoney(symbol: string, value: number, compact = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  if (compact) {
    if (abs >= 1_000_000_000) {
      const b = abs / 1_000_000_000;
      return `${sign}${symbol}${b >= 10 ? b.toFixed(1) : b.toFixed(2)}B`;
    }
    if (abs >= 1_000_000) {
      const m = abs / 1_000_000;
      return `${sign}${symbol}${m >= 100 ? m.toFixed(0) : m.toFixed(1)}M`;
    }
    if (abs >= 1_000) {
      return `${sign}${symbol}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
    }
  }
  return `${sign}${symbol}${Math.round(abs).toLocaleString()}`;
}

export function formatMilestoneLabel(symbol: string, amount: number): string {
  if (amount >= 1_000_000_000) {
    const b = amount / 1_000_000_000;
    return `${symbol}${Number.isInteger(b) ? b : b.toFixed(1)} Billion`;
  }
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `${symbol}${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (amount >= 1_000) {
    return `${symbol}${Math.round(amount / 1_000)}k`;
  }
  return `${symbol}${Math.round(amount).toLocaleString()}`;
}

function buildSuggestedTargets(totalRevenue: number, currencySymbol: string): { value: number; label: string }[] {
  const ladder =
    currencySymbol === '$' || currencySymbol === '£' || currencySymbol === '€'
      ? [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000]
      : [1_000_000, 5_000_000, 10_000_000, 25_000_000, 50_000_000, 100_000_000, 250_000_000, 500_000_000, 1_000_000_000, 2_000_000_000, 5_000_000_000];

  const minGoal = Math.max(totalRevenue * 1.25, ladder[0]);
  const primary = ladder.find((t) => t >= minGoal) || Math.ceil((totalRevenue * 1.5) / 1_000_000_000) * 1_000_000_000;
  const primaryIdx = ladder.indexOf(primary);
  const stretch =
    primaryIdx >= 0 && primaryIdx + 1 < ladder.length
      ? ladder[primaryIdx + 1]
      : primary * 2;

  const list: { value: number; label: string }[] = [
    { value: primary, label: formatMilestoneLabel(currencySymbol, primary) },
  ];
  if (stretch !== primary) {
    list.push({ value: stretch, label: formatMilestoneLabel(currencySymbol, stretch) });
  }
  // If merchant is in NGN and doing >= ₦120M/yr, always include ₦1 Billion as an exciting stretch option!
  if (
    currencySymbol === '₦' &&
    totalRevenue >= 120_000_000 &&
    !list.some((t) => t.value === 1_000_000_000)
  ) {
    list.push({ value: 1_000_000_000, label: formatMilestoneLabel(currencySymbol, 1_000_000_000) });
  }
  return list.slice(0, 3);
}

function formatHourWindow(startHour: number): string {
  const fmt = (h: number) => {
    const normalized = ((h % 24) + 24) % 24;
    if (normalized === 0) return '12 AM';
    if (normalized === 12) return '12 PM';
    return normalized > 12 ? `${normalized - 12} PM` : `${normalized} AM`;
  };
  return `${fmt(startHour)} – ${fmt(startHour + 2)}`;
}

function computeLongestStreak(isoDates: string[]): number {
  if (isoDates.length === 0) return 0;
  const sorted = Array.from(new Set(isoDates)).sort();
  let best = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(`${sorted[i - 1]}T00:00:00Z`).getTime();
    const cur = new Date(`${sorted[i]}T00:00:00Z`).getTime();
    if (Math.round((cur - prev) / 86_400_000) === 1) {
      current += 1;
      if (current > best) best = current;
    } else {
      current = 1;
    }
  }
  return best;
}

export function computeYearWrap(params: {
  year: number;
  businessName: string;
  currencySymbol: string;
  receipts: Receipt[];
  products?: Product[];
  customers?: Customer[];
}): YearWrapData {
  const { year, businessName, currencySymbol, receipts = [], products = [], customers = [] } = params;

  const productById = new Map<string, Product>();
  for (const p of products) {
    if (p?.id) productById.set(p.id, p);
  }
  const customerNameById = new Map<string, string>();
  for (const c of customers) {
    if (c?.id && c.name) customerNameById.set(c.id, c.name);
  }

  const months: WrapMonthStat[] = MONTH_SHORT.map((label, idx) => ({
    monthIndex: idx,
    label,
    fullLabel: MONTH_FULL[idx],
    revenue: 0,
    profit: 0,
    orders: 0,
    units: 0,
  }));

  const dayOfWeekMap = new Map<number, { revenue: number; orders: number }>();
  const twoHourBuckets = new Map<number, number>();
  const singleDayMap = new Map<string, { date: Date; revenue: number; orders: number }>();
  const productMap = new Map<string, { productId: string; name: string; imageUrl?: string | null; revenue: number; profit: number; units: number }>();
  const customerMap = new Map<string, { name: string; orders: number; spent: number }>();
  const cashierMap = new Map<string, { name: string; orders: number; revenue: number }>();
  const paymentMap = new Map<string, { amount: number; count: number }>();
  const activeDayKeys: string[] = [];

  // Deep unique-insight accumulators
  let firstSaleTracker: { ms: number; date: Date; amount: number; firstItemName: string } | null = null;
  let whaleTracker: { date: Date; amount: number; itemCount: number; customerName?: string | null } | null = null;
  let earliestTimeTracker: { minsOfDay: number; date: Date } | null = null;
  let latestTimeTracker: { minsOfDay: number; date: Date } | null = null;
  const singleHourMap = new Map<string, { date: Date; hour: number; orders: number; revenue: number }>();
  const pairCountMap = new Map<string, { a: string; b: string; count: number }>();
  let paydayRev = 0;
  const paydayDaySet = new Set<string>();
  let midMonthRev = 0;
  const midMonthDaySet = new Set<string>();
  let weekendRev = 0;
  let weekdayRev = 0;

  let totalRevenue = 0;
  let totalCogs = 0;
  let totalOrders = 0;
  let totalUnitsSold = 0;

  for (const r of receipts) {
    if (!r) continue;
    if ((r as any).status === 'voided' || (r as any).status === 'cancelled') continue;
    if ((r as any).isDebtAdjustment === true) continue;

    const dt = safeToDate(r.createdAt);
    if (!dt || Number.isNaN(dt.getTime())) continue;
    if (dt.getFullYear() !== year) continue;

    const rev = Number(r.total || 0);
    if (!Number.isFinite(rev) || rev <= 0) continue;

    totalRevenue += rev;
    totalOrders += 1;

    const mIdx = dt.getMonth();
    const mStat = months[mIdx];
    mStat.revenue += rev;
    mStat.orders += 1;

    const isoDay = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    activeDayKeys.push(isoDay);
    const dayEntry = singleDayMap.get(isoDay) || { date: dt, revenue: 0, orders: 0 };
    dayEntry.revenue += rev;
    dayEntry.orders += 1;
    singleDayMap.set(isoDay, dayEntry);

    const dow = dt.getDay();
    const dowEntry = dayOfWeekMap.get(dow) || { revenue: 0, orders: 0 };
    dowEntry.revenue += rev;
    dowEntry.orders += 1;
    dayOfWeekMap.set(dow, dowEntry);

    const bucketHour = Math.floor(dt.getHours() / 2) * 2;
    twoHourBuckets.set(bucketHour, (twoHourBuckets.get(bucketHour) || 0) + 1);

    // Track first sale of the year, whale receipt, earliest/latest counter times, busiest single hour, payday & weekend split
    const tsMs = dt.getTime();
    const rawItems = Array.isArray(r.items) ? r.items : [];
    const totalItemQty = rawItems.reduce((s, it) => s + Math.max(0, Number(it.quantity || 0)), 0);
    if (!firstSaleTracker || tsMs < firstSaleTracker.ms) {
      firstSaleTracker = {
        ms: tsMs,
        date: dt,
        amount: rev,
        firstItemName: rawItems[0]?.name || 'Order',
      };
    }
    if (!whaleTracker || rev > whaleTracker.amount) {
      const wCust = (r.customer?.name || (r.customerId ? customerNameById.get(r.customerId) : '') || '').trim();
      whaleTracker = {
        date: dt,
        amount: rev,
        itemCount: totalItemQty || rawItems.length || 1,
        customerName:
          wCust && !['walk-in', 'walk-in customer', 'guest'].includes(wCust.toLowerCase()) ? wCust : null,
      };
    }

    const minsOfDay = dt.getHours() * 60 + dt.getMinutes();
    if (!earliestTimeTracker || minsOfDay < earliestTimeTracker.minsOfDay) {
      earliestTimeTracker = { minsOfDay, date: dt };
    }
    if (!latestTimeTracker || minsOfDay > latestTimeTracker.minsOfDay) {
      latestTimeTracker = { minsOfDay, date: dt };
    }

    const hourKey = `${isoDay}-${dt.getHours()}`;
    const shEntry = singleHourMap.get(hourKey) || { date: dt, hour: dt.getHours(), orders: 0, revenue: 0 };
    shEntry.orders += 1;
    shEntry.revenue += rev;
    singleHourMap.set(hourKey, shEntry);

    const dom = dt.getDate();
    if (dom >= 25 || dom <= 5) {
      paydayRev += rev;
      paydayDaySet.add(isoDay);
    } else {
      midMonthRev += rev;
      midMonthDaySet.add(isoDay);
    }

    if (dow === 0 || dow === 6) weekendRev += rev;
    else weekdayRev += rev;

    // Product co-occurrence pairs (Unstoppable Duo)
    if (rawItems.length >= 2) {
      const uniqueNames = Array.from(
        new Set(rawItems.map((it) => String(it.name || '').trim()).filter(Boolean)),
      ).slice(0, 8);
      for (let i = 0; i < uniqueNames.length; i++) {
        for (let j = i + 1; j < uniqueNames.length; j++) {
          const [a, b] = uniqueNames[i] < uniqueNames[j] ? [uniqueNames[i], uniqueNames[j]] : [uniqueNames[j], uniqueNames[i]];
          const pKey = `${a}|||${b}`;
          const cur = pairCountMap.get(pKey) || { a, b, count: 0 };
          cur.count += 1;
          pairCountMap.set(pKey, cur);
        }
      }
    }

    // Payment method
    const pm = String(r.paymentMethod || 'Cash');
    const pmEntry = paymentMap.get(pm) || { amount: 0, count: 0 };
    pmEntry.amount += rev;
    pmEntry.count += 1;
    paymentMap.set(pm, pmEntry);

    // Customer tracking (skip generic walk-ins for VIP spotlight)
    const rawCustName =
      (r.customer?.name || (r.customerId ? customerNameById.get(r.customerId) : '') || '').trim();
    const isWalkIn =
      !rawCustName ||
      rawCustName.toLowerCase() === 'walk-in customer' ||
      rawCustName.toLowerCase() === 'walk-in' ||
      rawCustName.toLowerCase() === 'guest';
    if (!isWalkIn) {
      const custKey = r.customerId || rawCustName.toLowerCase();
      const cEntry = customerMap.get(custKey) || { name: rawCustName, orders: 0, spent: 0 };
      cEntry.orders += 1;
      cEntry.spent += rev;
      customerMap.set(custKey, cEntry);
    }

    // Cashier / Staff tracking
    const cashierName = String((r as any).createdByName || (r as any).cashierName || '').trim();
    if (cashierName) {
      const cKey = (r as any).createdBy || cashierName.toLowerCase();
      const sEntry = cashierMap.get(cKey) || { name: cashierName, orders: 0, revenue: 0 };
      sEntry.orders += 1;
      sEntry.revenue += rev;
      cashierMap.set(cKey, sEntry);
    }

    // Item-level COGS & Product stats
    let receiptCogs = 0;
    const items = Array.isArray(r.items) ? r.items : [];
    for (const item of items) {
      const qty = Number(item.quantity || 0);
      if (qty <= 0) continue;
      const catalogProd = item.productId ? productById.get(item.productId) : undefined;
      const baseUnits = resolveBaseUnitsSold(item);
      totalUnitsSold += baseUnits > 0 ? baseUnits : qty;
      mStat.units += baseUnits > 0 ? baseUnits : qty;

      const unitPrice = Number(item.price || 0);
      const lineRev = unitPrice * qty;
      const rawUnitCost = resolveReceiptLineUnitCost(item, catalogProd);
      const unitCost = typeof rawUnitCost === 'number' && Number.isFinite(rawUnitCost) ? rawUnitCost : 0;
      const lineCost = unitCost * qty;
      receiptCogs += lineCost;

      const pKey = item.productId || item.name || 'Unknown';
      const pEntry = productMap.get(pKey) || {
        productId: item.productId || pKey,
        name: item.name || catalogProd?.name || 'Item',
        imageUrl: catalogProd?.imageUrl || null,
        revenue: 0,
        profit: 0,
        units: 0,
      };
      pEntry.revenue += lineRev;
      pEntry.profit += lineRev - lineCost;
      pEntry.units += qty;
      productMap.set(pKey, pEntry);
    }

    if (receiptCogs === 0 && typeof (r as any).profit === 'number' && Number.isFinite((r as any).profit)) {
      receiptCogs = Math.max(0, rev - (r as any).profit);
    }
    totalCogs += receiptCogs;
    mStat.profit += rev - receiptCogs;
  }

  const grossProfit = totalRevenue - totalCogs;
  const grossMarginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
  const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const uniqueDays = new Set(activeDayKeys);
  const activeDays = uniqueDays.size;
  const longestStreakDays = computeLongestStreak(activeDayKeys);

  const activeMonths = months.filter((m) => m.revenue > 0);
  const firstActiveMonth = activeMonths.length > 0 ? activeMonths[0] : null;
  const peakMonth =
    activeMonths.length > 0
      ? [...activeMonths].sort((a, b) => b.revenue - a.revenue)[0]
      : null;
  const slowestActiveMonth =
    activeMonths.length > 1
      ? [...activeMonths].sort((a, b) => a.revenue - b.revenue)[0]
      : null;

  const growthMultiplier =
    firstActiveMonth &&
    peakMonth &&
    peakMonth.monthIndex > firstActiveMonth.monthIndex &&
    firstActiveMonth.revenue > 0
      ? peakMonth.revenue / firstActiveMonth.revenue
      : null;

  // Detect post-peak dip (e.g. Nov-Dec dipping below Oct peak)
  let postPeakDipPct: number | null = null;
  if (peakMonth) {
    const afterPeak = activeMonths.filter((m) => m.monthIndex > peakMonth.monthIndex);
    if (afterPeak.length > 0) {
      const avgAfter = afterPeak.reduce((s, m) => s + m.revenue, 0) / afterPeak.length;
      if (avgAfter < peakMonth.revenue) {
        postPeakDipPct = ((peakMonth.revenue - avgAfter) / peakMonth.revenue) * 100;
      }
    }
  }

  // Busiest day of week
  const dowSorted = Array.from(dayOfWeekMap.entries()).sort((a, b) => b[1].revenue - a[1].revenue);
  const busiestDayOfWeek =
    dowSorted.length > 0 && totalRevenue > 0
      ? {
          name: DAY_NAMES[dowSorted[0][0]],
          revenue: dowSorted[0][1].revenue,
          orders: dowSorted[0][1].orders,
          sharePct: (dowSorted[0][1].revenue / totalRevenue) * 100,
        }
      : null;

  // Peak 2-hour window
  const hourSorted = Array.from(twoHourBuckets.entries()).sort((a, b) => b[1] - a[1]);
  const peakHourWindow =
    hourSorted.length > 0 && totalOrders > 0
      ? {
          label: formatHourWindow(hourSorted[0][0]),
          orders: hourSorted[0][1],
          sharePct: (hourSorted[0][1] / totalOrders) * 100,
        }
      : null;

  // Biggest single day
  const singleDaySorted = Array.from(singleDayMap.values()).sort((a, b) => b.revenue - a.revenue);
  const biggestSingleDay =
    singleDaySorted.length > 0
      ? {
          dateLabel: singleDaySorted[0].date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          revenue: singleDaySorted[0].revenue,
          orders: singleDaySorted[0].orders,
        }
      : null;

  // Top products
  const allProducts = Array.from(productMap.values());
  const topProductsByRevenue: WrapProductStat[] = [...allProducts]
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
    .map((p) => ({
      ...p,
      sharePct: totalRevenue > 0 ? (p.revenue / totalRevenue) * 100 : 0,
    }));
  const top5RevenueSharePct = topProductsByRevenue.reduce((s, p) => s + p.sharePct, 0);

  const byUnitsSorted = [...allProducts].sort((a, b) => b.units - a.units);
  const topProductByUnits: WrapProductStat | null =
    byUnitsSorted.length > 0
      ? {
          ...byUnitsSorted[0],
          sharePct: totalRevenue > 0 ? (byUnitsSorted[0].revenue / totalRevenue) * 100 : 0,
        }
      : null;

  // Customers
  const customerRows = Array.from(customerMap.values()).sort((a, b) => b.spent - a.spent);
  const topCustomer = customerRows.length > 0 ? customerRows[0] : null;
  const uniqueCustomersCount = customerRows.length;
  const repeatCustomersCount = customerRows.filter((c) => c.orders >= 2).length;
  const repeatCustomerRatePct =
    uniqueCustomersCount > 0 ? (repeatCustomersCount / uniqueCustomersCount) * 100 : 0;

  // Cashier
  const cashierRows = Array.from(cashierMap.values()).sort((a, b) => b.revenue - a.revenue);
  const topCashier = cashierRows.length > 0 ? cashierRows[0] : null;

  // Payment mix
  const paymentMix: WrapPaymentStat[] = Array.from(paymentMap.entries())
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([method, v]) => ({
      method,
      amount: v.amount,
      count: v.count,
      sharePct: totalRevenue > 0 ? (v.amount / totalRevenue) * 100 : 0,
    }));

  // Store Persona
  let persona = {
    title: 'The Rising Force',
    tagline: 'Consistent momentum and a foundation ready to scale big next year.',
  };
  if (growthMultiplier && growthMultiplier >= 4) {
    persona = {
      title: 'The Rocket Builder',
      tagline: `You multiplied monthly sales ${growthMultiplier.toFixed(1)}× during ${year} — rare breakout velocity.`,
    };
  } else if (activeDays >= 260) {
    persona = {
      title: 'The Relentless Operator',
      tagline: `Open and ringing up sales on ${activeDays} days of ${year}. Unstoppable discipline.`,
    };
  } else if (totalOrders >= 2000) {
    persona = {
      title: 'The Volume Titan',
      tagline: `${totalOrders.toLocaleString()} completed checkouts — your counter never sleeps.`,
    };
  } else if (grossMarginPct >= 35 && totalRevenue > 0) {
    persona = {
      title: 'The Margin Architect',
      tagline: `Holding a ${grossMarginPct.toFixed(0)}% gross margin while moving serious stock.`,
    };
  }

  const suggestedTargets = buildSuggestedTargets(totalRevenue, currencySymbol);
  const defaultTargetRevenue = suggestedTargets[suggestedTargets.length - 1]?.value || Math.max(totalRevenue * 2, 10_000_000);

  // Assemble deep unique insights
  const fmtDateShort = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const fmtClock = (d: Date) =>
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const fmtHourRange = (h: number) => {
    const f = (hr: number) => {
      const n = ((hr % 24) + 24) % 24;
      if (n === 0) return '12 AM';
      if (n === 12) return '12 PM';
      return n > 12 ? `${n - 12} PM` : `${n} AM`;
    };
    return `${f(h)} – ${f(h + 1)}`;
  };

  const firstSale = firstSaleTracker
    ? {
        dateLabel: fmtDateShort(firstSaleTracker.date),
        timeLabel: fmtClock(firstSaleTracker.date),
        amount: firstSaleTracker.amount,
        firstItemName: firstSaleTracker.firstItemName,
      }
    : null;

  const whaleReceipt =
    whaleTracker && avgOrderValue > 0
      ? {
          dateLabel: fmtDateShort(whaleTracker.date),
          amount: whaleTracker.amount,
          itemCount: whaleTracker.itemCount,
          multipleOfAvg: whaleTracker.amount / avgOrderValue,
          customerName: whaleTracker.customerName,
        }
      : null;

  const topPair = Array.from(pairCountMap.values()).sort((a, b) => b.count - a.count)[0];
  const powerDuo =
    topPair && topPair.count >= 2
      ? { productA: topPair.a, productB: topPair.b, pairCount: topPair.count }
      : null;

  // Hidden Margin Gem: product outside top-2 revenue with >= 3 units sold and highest realistic gross margin (<= 92%)
  const top2Ids = new Set(topProductsByRevenue.slice(0, 2).map((p) => p.productId));
  const gemCandidate = allProducts
    .filter((p) => !top2Ids.has(p.productId) && p.revenue > 0 && p.profit > 0 && p.units >= 3)
    .map((p) => ({ ...p, marginPct: (p.profit / p.revenue) * 100 }))
    .filter((p) => p.marginPct >= 15 && p.marginPct <= 92)
    .sort((a, b) => b.marginPct * Math.log10(b.profit + 10) - a.marginPct * Math.log10(a.profit + 10))[0];
  const hiddenMarginGem = gemCandidate
    ? {
        name: gemCandidate.name,
        marginPct: gemCandidate.marginPct,
        profit: gemCandidate.profit,
        units: gemCandidate.units,
      }
    : null;

  const topHourBurst = Array.from(singleHourMap.values()).sort(
    (a, b) => b.orders - a.orders || b.revenue - a.revenue,
  )[0];
  const busiestSingleHour =
    topHourBurst && topHourBurst.orders >= 2
      ? {
          dateLabel: fmtDateShort(topHourBurst.date),
          hourLabel: fmtHourRange(topHourBurst.hour),
          orders: topHourBurst.orders,
          revenue: topHourBurst.revenue,
        }
      : null;

  const paydayDailyAvg = paydayDaySet.size > 0 ? paydayRev / paydayDaySet.size : 0;
  const midMonthDailyAvg = midMonthDaySet.size > 0 ? midMonthRev / midMonthDaySet.size : 0;
  const paydayEffect =
    paydayDaySet.size >= 3 && midMonthDaySet.size >= 3 && midMonthDailyAvg > 0
      ? {
          paydayDailyAvg,
          midMonthDailyAvg,
          liftPct: ((paydayDailyAvg - midMonthDailyAvg) / midMonthDailyAvg) * 100,
        }
      : null;

  let biggestMonthlyJump: YearWrapData['uniqueInsights']['biggestMonthlyJump'] = null;
  for (let i = 1; i < months.length; i++) {
    const prev = months[i - 1];
    const cur = months[i];
    if (prev.revenue > 0 && cur.revenue > prev.revenue) {
      const jumpPct = ((cur.revenue - prev.revenue) / prev.revenue) * 100;
      if (!biggestMonthlyJump || jumpPct > biggestMonthlyJump.jumpPct) {
        biggestMonthlyJump = {
          fromMonth: prev.fullLabel,
          toMonth: cur.fullLabel,
          jumpPct,
          fromRev: prev.revenue,
          toRev: cur.revenue,
        };
      }
    }
  }

  const weekendVsWeekday =
    totalRevenue > 0
      ? {
          weekendSharePct: (weekendRev / totalRevenue) * 100,
          weekdaySharePct: (weekdayRev / totalRevenue) * 100,
        }
      : null;

  return {
    year,
    businessName: (businessName || 'Your Store').replace(/\s+Business$/i, '').trim(),
    currencySymbol,
    hasData: totalOrders > 0 && totalRevenue > 0,
    totalRevenue,
    totalCogs,
    grossProfit,
    grossMarginPct,
    totalOrders,
    totalUnitsSold,
    avgOrderValue,
    activeDays,
    longestStreakDays,
    months,
    activeMonthsCount: activeMonths.length,
    peakMonth,
    firstActiveMonth,
    slowestActiveMonth,
    growthMultiplier,
    postPeakDipPct,
    busiestDayOfWeek,
    peakHourWindow,
    biggestSingleDay,
    topProductsByRevenue,
    topProductByUnits,
    top5RevenueSharePct,
    topCustomer,
    uniqueCustomersCount,
    repeatCustomersCount,
    repeatCustomerRatePct,
    topCashier,
    paymentMix,
    persona,
    uniqueInsights: {
      firstSale,
      whaleReceipt,
      powerDuo,
      hiddenMarginGem,
      earliestSale: earliestTimeTracker
        ? { timeLabel: fmtClock(earliestTimeTracker.date), dateLabel: fmtDateShort(earliestTimeTracker.date) }
        : null,
      latestSale: latestTimeTracker
        ? { timeLabel: fmtClock(latestTimeTracker.date), dateLabel: fmtDateShort(latestTimeTracker.date) }
        : null,
      busiestSingleHour,
      paydayEffect,
      biggestMonthlyJump,
      weekendVsWeekday,
    },
    suggestedTargets,
    defaultTargetRevenue,
  };
}

/**
 * Pure-arithmetic growth blueprint telling the merchant the exact operational levers
 * needed to reach `targetRevenue` (e.g. ₦500M or ₦1 Billion) next year based on
 * their real monthly curve, average basket, repeat rate, and top products.
 */
export function computeNextYearBlueprint(
  wrap: YearWrapData,
  targetRevenue: number,
): WrapNextYearBlueprint {
  const sym = wrap.currencySymbol;
  const targetYear = wrap.year + 1;
  const safeTarget = Math.max(targetRevenue, wrap.totalRevenue * 1.15, 1);
  const gapToTarget = Math.max(0, safeTarget - wrap.totalRevenue);
  const multipleNeeded = wrap.totalRevenue > 0 ? safeTarget / wrap.totalRevenue : 1;

  const peakMonthly = wrap.peakMonth?.revenue || 0;
  const peakPaceAnnualized = peakMonthly * 12;
  const peakUpside = Math.max(0, peakPaceAnnualized - wrap.totalRevenue);

  const operatingDaysPerYear = Math.max(wrap.activeDays, 260);
  const currentOrdersPerActiveDay = wrap.activeDays > 0 ? wrap.totalOrders / wrap.activeDays : 0;
  const neededOrdersPerDay =
    wrap.avgOrderValue > 0 ? Math.ceil(safeTarget / (wrap.avgOrderValue * operatingDaysPerYear)) : 0;

  const basketLift20Upside = Math.round(wrap.totalRevenue * 0.2);
  const topProdName = wrap.topProductsByRevenue[0]?.name || 'your top sellers';

  const oneTimeBuyers = Math.max(0, wrap.uniqueCustomersCount - wrap.repeatCustomersCount);
  const repeatPlayUpside =
    oneTimeBuyers >= 5
      ? Math.round(oneTimeBuyers * 0.35 * wrap.avgOrderValue * 2)
      : Math.round(wrap.totalRevenue * 0.18);

  const plays: WrapBlueprintPlay[] = [];

  // Play 1: Hold Peak-Month Pace & Close Seasonal Dips
  if (wrap.peakMonth && peakUpside > 0) {
    const dipNote =
      wrap.postPeakDipPct && wrap.postPeakDipPct >= 8
        ? ` Sales dipped ${wrap.postPeakDipPct.toFixed(0)}% after ${wrap.peakMonth.fullLabel} — defending that dip alone is huge.`
        : wrap.activeMonthsCount < 12
          ? ` You recorded sales across ${wrap.activeMonthsCount} active months — running a full 12-month peak cadence transforms your year.`
          : '';
    plays.push({
      id: 'peak-pace',
      eyebrow: '01 · Momentum Pattern',
      title: `Hold your ${wrap.peakMonth.fullLabel} pace all 12 months`,
      impactAmount: peakUpside,
      impactLabel: `+${formatWrapMoney(sym, peakUpside, true)} / yr`,
      detail: `You already proved you can hit ${formatWrapMoney(sym, peakMonthly, true)}/mo in ${wrap.peakMonth.fullLabel}. Repeating that every month puts you at ${formatWrapMoney(sym, peakPaceAnnualized, true)}/yr.${dipNote}`,
    });
  }

  // Play 2: Average Basket (+20%) via Top-Product Bundles
  plays.push({
    id: 'basket-lift',
    eyebrow: '02 · Basket Size Lever',
    title: 'Lift average order value by +20%',
    impactAmount: basketLift20Upside,
    impactLabel: `+${formatWrapMoney(sym, basketLift20Upside, true)} / yr`,
    detail: `Raising your average basket from ${formatWrapMoney(sym, wrap.avgOrderValue)} to ${formatWrapMoney(sym, wrap.avgOrderValue * 1.2)} by bundling "${topProdName}" or offering pack/carton upsells adds ${formatWrapMoney(sym, basketLift20Upside, true)} with zero extra foot traffic.`,
  });

  // Play 3: Repeat Buyer Engine
  plays.push({
    id: 'repeat-buyers',
    eyebrow: '03 · Retention Lever',
    title: oneTimeBuyers >= 5 ? 'Turn 1-time buyers into repeat regulars' : 'Grow repeat & wholesale accounts',
    impactAmount: repeatPlayUpside,
    impactLabel: `+${formatWrapMoney(sym, repeatPlayUpside, true)} / yr`,
    detail:
      oneTimeBuyers >= 5
        ? `You had ${oneTimeBuyers.toLocaleString()} one-time tracked buyers in ${wrap.year}. Bringing just 35% of them back twice in ${targetYear} via WhatsApp follow-ups & loyalty points adds ${formatWrapMoney(sym, repeatPlayUpside, true)}.`
        : `Locking in regular weekly wholesale/repeat accounts and sending WhatsApp receipts with reorder reminders compounds revenue without ad spend.`,
  });

  // Play 4: Daily Order Target & Scale Math
  const branchMultiplier =
    currentOrdersPerActiveDay > 0 ? Math.max(1, Math.round(neededOrdersPerDay / currentOrdersPerActiveDay)) : 1;
  plays.push({
    id: 'daily-target',
    eyebrow: `04 · The ${formatMilestoneLabel(sym, safeTarget)} Math`,
    title: `Target ${neededOrdersPerDay.toLocaleString()} orders/day`,
    impactAmount: safeTarget,
    impactLabel: `${formatMilestoneLabel(sym, safeTarget)} Goal`,
    detail: `At your current ${formatWrapMoney(sym, wrap.avgOrderValue)} average order, hitting ${formatMilestoneLabel(sym, safeTarget)} takes ${neededOrdersPerDay.toLocaleString()} checkouts/day (you averaged ${Math.max(1, Math.round(currentOrdersPerActiveDay))}/day${branchMultiplier >= 2 ? ` — achievable with ${branchMultiplier} active lanes/branches or stronger ${wrap.busiestDayOfWeek?.name || 'peak-day'} staffing` : ''}).`,
  });

  return {
    targetYear,
    targetRevenue: safeTarget,
    targetLabel: formatMilestoneLabel(sym, safeTarget),
    gapToTarget,
    multipleNeeded,
    peakPaceAnnualized,
    currentOrdersPerActiveDay,
    neededOrdersPerDay,
    plays,
  };
}
