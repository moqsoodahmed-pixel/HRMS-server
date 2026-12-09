"use strict";

/**
 * Indian SaaS HRMS Pricing Catalog (INR, exclusive of 18% GST).
 * Benchmarked against Indian market leaders (greytHR, Keka, Zoho People)
 * and dynamically configurable by Master Admin via PlatformSettings.
 */
const DEFAULT_GST_RATE_PCT = 18;
const DEFAULT_WHITE_LABEL_PRICE_INR = 1499;

const PLAN_ENTITLEMENTS = {
  STARTER: {
    payroll: false,
    payslipBuilder: false,
    documentBuilder: false,
    leads: false,
    exitManagement: false,
    attendanceGeo: false,
    performance: false,
    training: false,
    assets: false,
    dailyReports: false,
    auditLogs: false,
    roleMatrix: false,
  },
  PRO: {
    payroll: true,
    payslipBuilder: true,
    documentBuilder: true,
    leads: false,
    exitManagement: true,
    attendanceGeo: true,
    performance: true,
    training: true,
    assets: true,
    dailyReports: false,
    auditLogs: false,
    roleMatrix: false,
  },
  ENTERPRISE: {
    payroll: true,
    payslipBuilder: true,
    documentBuilder: true,
    leads: true,
    exitManagement: true,
    attendanceGeo: true,
    performance: true,
    training: true,
    assets: true,
    dailyReports: true,
    auditLogs: true,
    roleMatrix: true,
  },
};

const DEFAULT_SUBSCRIPTION_PLANS = {
  STARTER: {
    code: 'STARTER',
    name: 'Starter',
    tagline: 'Core HR directory, attendance, leave management, and employee self-service',
    basePriceInr: 2495,
    includedEmployees: 50,
    extraPerEmployeeInr: 45,
    annualDiscountPct: 15,
    storageQuotaMb: 2048,
    recommended: false,
    isActive: true,
    features: [
      'Employee Directory & Onboarding',
      'Attendance, Shifts & Leave Management',
      'Employee Self-Service Portal',
      'Standard Payslip PDF Generation',
      'In-App & Email Notifications',
    ],
  },
  PRO: {
    code: 'PRO',
    name: 'Growth',
    tagline: 'Automated Indian payroll, statutory compliance, and custom document workflows',
    basePriceInr: 5999,
    includedEmployees: 100,
    extraPerEmployeeInr: 85,
    annualDiscountPct: 15,
    storageQuotaMb: 10240,
    recommended: true,
    isActive: true,
    features: [
      'Everything in Starter',
      'Full Statutory Payroll (PF, ESI, PT, TDS)',
      'Payslip & Document Template Builders',
      'Organization Branding & Theme Customization',
      'Performance Reviews, Assets & Reports',
    ],
  },
  ENTERPRISE: {
    code: 'ENTERPRISE',
    name: 'Enterprise',
    tagline: 'Multi-department governance, role matrix, audit trails, and priority support',
    basePriceInr: 12999,
    includedEmployees: 150,
    extraPerEmployeeInr: 135,
    annualDiscountPct: 15,
    storageQuotaMb: 51200,
    recommended: false,
    isActive: true,
    features: [
      'Everything in Growth',
      'Granular Role & Permission Matrix',
      'Complete Audit Logs & CSV Exports',
      'Digital Signatures, Stamps & QR Verification',
      'Dedicated Account Support',
    ],
  },
};

function getEffectiveCatalog(platformDoc) {
  const catalogMap = { ...DEFAULT_SUBSCRIPTION_PLANS };
  if (platformDoc && Array.isArray(platformDoc.subscriptionCatalog) && platformDoc.subscriptionCatalog.length > 0) {
    for (const item of platformDoc.subscriptionCatalog) {
      if (item && item.code && catalogMap[item.code]) {
        catalogMap[item.code] = {
          ...catalogMap[item.code],
          ...item,
          features: Array.isArray(item.features) && item.features.length ? item.features : catalogMap[item.code].features,
        };
      }
    }
  }
  const gstRatePct = typeof platformDoc?.gstRatePct === 'number' ? platformDoc.gstRatePct : DEFAULT_GST_RATE_PCT;
  const whiteLabelPriceInr = typeof platformDoc?.whiteLabelPriceInr === 'number' ? platformDoc.whiteLabelPriceInr : DEFAULT_WHITE_LABEL_PRICE_INR;
  const now = new Date();
  const activeOffers = (platformDoc?.offers || []).filter((o) =>
    o && o.isActive && (!o.validUntil || new Date(o.validUntil) >= now)
  );
  return { catalogMap, plans: Object.values(catalogMap), gstRatePct, whiteLabelPriceInr, activeOffers };
}

function findMatchingOffer(offers, offerCode, planCode) {
  if (!offerCode || !Array.isArray(offers)) return null;
  const normalized = String(offerCode).trim().toUpperCase();
  const found = offers.find((o) => o.code === normalized && o.isActive);
  if (!found) return null;
  if (found.validUntil && new Date(found.validUntil) < new Date()) return null;
  if (Array.isArray(found.applicablePlans) && found.applicablePlans.length && !found.applicablePlans.includes(planCode)) {
    return null;
  }
  return found;
}

function calculateSubscriptionCost(planCode, employeeCount = 1, billingCycle = 'MONTHLY', options = {}) {
  const catalogMap = options.catalogMap || DEFAULT_SUBSCRIPTION_PLANS;
  const plan = catalogMap[planCode] || catalogMap.PRO || DEFAULT_SUBSCRIPTION_PLANS.PRO;
  const gstRatePct = typeof options.gstRatePct === 'number' ? options.gstRatePct : DEFAULT_GST_RATE_PCT;

  const activeEmps = Math.max(1, Number(employeeCount) || 1);
  const extraEmployees = Math.max(0, activeEmps - plan.includedEmployees);
  const rawMonthly = plan.basePriceInr + extraEmployees * plan.extraPerEmployeeInr;
  const discountMultiplier = billingCycle === 'ANNUAL' ? (1 - (plan.annualDiscountPct || 0) / 100) : 1;
  const afterCycleSubtotal = Math.round(rawMonthly * discountMultiplier);

  let effectiveMonthlySubtotal = afterCycleSubtotal;
  let discountAmountInr = 0;
  let appliedOffer = null;
  let customPricingApplied = false;

  const custom = options.customPricing;
  if (custom && custom.enabled) {
    customPricingApplied = true;
    if (Number(custom.customMonthlyInr) > 0) {
      effectiveMonthlySubtotal = Math.round(Number(custom.customMonthlyInr));
      discountAmountInr = Math.max(0, afterCycleSubtotal - effectiveMonthlySubtotal);
    } else if (Number(custom.customDiscountPct) > 0) {
      discountAmountInr = Math.round(afterCycleSubtotal * (Math.min(100, Number(custom.customDiscountPct)) / 100));
      effectiveMonthlySubtotal = Math.max(0, afterCycleSubtotal - discountAmountInr);
    }
  } else if (options.offer) {
    const off = options.offer;
    if (off.discountType === 'PERCENTAGE') {
      discountAmountInr = Math.round(afterCycleSubtotal * (Math.min(100, Number(off.discountValue) || 0) / 100));
    } else {
      discountAmountInr = Math.min(afterCycleSubtotal, Math.round(Number(off.discountValue) || 0));
    }
    effectiveMonthlySubtotal = Math.max(0, afterCycleSubtotal - discountAmountInr);
    appliedOffer = {
      code: off.code,
      title: off.title,
      discountType: off.discountType,
      discountValue: off.discountValue,
    };
  }

  const whiteLabelMonthlyInr = options.whiteLabelEnabled && !options.whiteLabelGrantedFree
    ? Math.max(0, Number(options.whiteLabelPriceInr ?? DEFAULT_WHITE_LABEL_PRICE_INR))
    : 0;
  const subtotalWithAddons = effectiveMonthlySubtotal + whiteLabelMonthlyInr;
  const gstMonthly = Math.round(subtotalWithAddons * (gstRatePct / 100));
  const totalMonthlyWithGst = subtotalWithAddons + gstMonthly;
  const annualTotalWithGst = totalMonthlyWithGst * 12;

  return {
    planCode: plan.code,
    planName: plan.name,
    billingCycle,
    activeEmployees: activeEmps,
    includedEmployees: plan.includedEmployees,
    extraEmployees,
    basePriceInr: plan.basePriceInr,
    extraPerEmployeeInr: plan.extraPerEmployeeInr,
    annualDiscountPct: billingCycle === 'ANNUAL' ? (plan.annualDiscountPct || 0) : 0,
    beforeOfferSubtotalInr: afterCycleSubtotal,
    discountAmountInr,
    appliedOffer,
    customPricingApplied,
    customNote: customPricingApplied ? (custom.note || 'Custom Agreement') : '',
    whiteLabelMonthlyInr,
    monthlySubtotalInr: subtotalWithAddons,
    gstRatePct,
    gstMonthlyInr: gstMonthly,
    totalMonthlyInr: totalMonthlyWithGst,
    annualTotalInr: annualTotalWithGst,
  };
}

module.exports = {
  GST_RATE: 0.18,
  DEFAULT_GST_RATE_PCT,
  DEFAULT_WHITE_LABEL_PRICE_INR,
  PLAN_ENTITLEMENTS,
  SUBSCRIPTION_PLANS: DEFAULT_SUBSCRIPTION_PLANS,
  DEFAULT_SUBSCRIPTION_PLANS,
  getEffectiveCatalog,
  findMatchingOffer,
  calculateSubscriptionCost,
};
