"use strict";
const path = require('path');
const fs = require('fs');
const { z } = require('zod');
const { Organization } = require('../models/Organization');
const { Employee } = require('../models/Employee');
const { User } = require('../models/User');
const { Notification } = require('../models/NotificationAudit');
const { PlatformSettings } = require('../models/PlatformSettings');
const { AppError } = require('../middleware/errorHandler');
const { auditService } = require('../services/auditService');
const { runWithoutTenant } = require('../middleware/tenant');
const { getEffectiveCatalog, findMatchingOffer, calculateSubscriptionCost, PLAN_ENTITLEMENTS } = require('../services/subscriptionPlans');

const getPublicBranding = async (req, res, next) => {
  try {
    const orgCode = req.query.orgId ? String(req.query.orgId).trim().toUpperCase() : null;
    const query = orgCode ? { organizationId: orgCode } : {};
    const org = await Organization.findOne(query)
      .sort({ createdAt: 1 })
      .select('organizationId companyName companyLogo brandColor branding status whiteLabelAddon featureFlags')
      .lean();
    if (org && !(Boolean(org.whiteLabelAddon?.enabled) || org.featureFlags?.customBranding === true)) {
      return res.json({
        data: {
          organizationId: org.organizationId,
          companyName: 'DutyLaunch HRMS',
          companyLogo: '',
          brandColor: '#4f46e5',
          branding: null,
          status: org.status,
        },
      });
    }
    if (!org) {
      return res.json({
        data: {
          companyName: 'HRMS Platform',
          portalTitle: 'HRMS Portal',
          primaryColor: '#4f46e5',
          secondaryColor: '#0f172a',
          fontFamily: 'Inter',
        },
      });
    }
    res.json({
      data: {
        organizationId: org.organizationId,
        companyName: org.branding?.companyName || org.companyName,
        companyLogo: org.branding?.companyLogo || org.companyLogo || '',
        favicon: org.branding?.favicon || '',
        portalTitle: org.branding?.portalTitle || `${org.companyName} — HRMS`,
        primaryColor: org.branding?.primaryColor || org.brandColor || '#4f46e5',
        secondaryColor: org.branding?.secondaryColor || '#0f172a',
        accentColor: org.branding?.accentColor || '#06b6d4',
        fontFamily: org.branding?.fontFamily || 'Inter',
        themeMode: org.branding?.themeMode || 'light',
        headerText: org.branding?.headerText || '',
        footerText: org.branding?.footerText || '',
        dashboardWelcomeBanner: org.branding?.dashboardWelcomeBanner || {},
      },
    });
  } catch (err) { next(err); }
};

const getMyOrganization = async (req, res, next) => {
  try {
    const org = await Organization.findById(req.organizationId).lean();
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
    res.json({ data: org });
  } catch (err) { next(err); }
};

const updateMyOrganization = async (req, res, next) => {
  try {
    const allowed = [
      'companyName', 'companyLogo', 'brandColor', 'website', 'hrEmail',
      'contactPhone', 'address', 'country', 'timezone', 'currency',
      'taxDetails', 'workingDays', 'workingHours', 'holidayCalendar',
    ];
    const updates = {};
    for (const k of allowed) {
      if (req.body[k] !== undefined) updates[k] = req.body[k];
    }
    if (updates.companyName) updates['branding.companyName'] = updates.companyName;
    if (updates.companyLogo !== undefined) updates['branding.companyLogo'] = updates.companyLogo;
    if (updates.brandColor) updates['branding.primaryColor'] = updates.brandColor;

    const org = await Organization.findByIdAndUpdate(
      req.organizationId,
      { $set: updates },
      { new: true }
    );
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

    await auditService.log(req, {
      action: 'ORGANIZATION_PROFILE_UPDATED',
      module: 'ORGANIZATION',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
      newValue: updates,
    });
    res.json({ data: org });
  } catch (err) { next(err); }
};

const updateMyBranding = async (req, res, next) => {
  try {
    const existingOrg = await Organization.findById(req.organizationId).select('whiteLabelAddon featureFlags').lean();
    if (!existingOrg) throw new AppError('Organization not found', 404, 'NOT_FOUND');
    const hasWhiteLabel = Boolean(existingOrg.whiteLabelAddon?.enabled) || existingOrg.featureFlags?.customBranding === true;
    if (!hasWhiteLabel) {
      throw new AppError('White-Label Branding add-on is required to customize logo, favicon, colors, or theme.', 403, 'WHITELABEL_REQUIRED');
    }

    const brandingFields = [
      'companyName', 'companyLogo', 'favicon', 'portalTitle',
      'primaryColor', 'secondaryColor', 'accentColor', 'fontFamily',
      'themeMode', 'headerText', 'footerText', 'dashboardWelcomeBanner',
      'emailSignature', 'emailTemplates', 'brandAssets',
    ];
    const setObj = {};
    for (const f of brandingFields) {
      if (req.body[f] !== undefined) {
        setObj[`branding.${f}`] = req.body[f];
      }
    }
    if (req.body.companyName) setObj.companyName = req.body.companyName;
    if (req.body.companyLogo !== undefined) setObj.companyLogo = req.body.companyLogo;
    if (req.body.primaryColor) setObj.brandColor = req.body.primaryColor;

    const org = await Organization.findByIdAndUpdate(
      req.organizationId,
      { $set: setObj },
      { new: true }
    );
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

    await auditService.log(req, {
      action: 'ORGANIZATION_BRANDING_UPDATED',
      module: 'ORGANIZATION',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
    });
    res.json({ data: org });
  } catch (err) { next(err); }
};

const uploadBrandAsset = async (req, res, next) => {
  try {
    if (!req.file) throw new AppError('No image file uploaded', 400, 'NO_FILE');
    const ALLOWED_ASSET_TYPES = ['LOGO', 'FAVICON', 'BANNER', 'STAMP', 'SIGNATURE', 'ASSET'];
    const rawType = (req.body.type || 'LOGO').toUpperCase();
    const assetType = ALLOWED_ASSET_TYPES.includes(rawType) ? rawType : 'ASSET';
    if (['LOGO', 'FAVICON', 'BANNER'].includes(assetType)) {
      const existingOrg = await Organization.findById(req.organizationId).select('whiteLabelAddon featureFlags').lean();
      const hasWhiteLabel = Boolean(existingOrg?.whiteLabelAddon?.enabled) || existingOrg?.featureFlags?.customBranding === true;
      if (!hasWhiteLabel) {
        throw new AppError('White-Label Branding add-on is required to upload company logo, favicon, or banner.', 403, 'WHITELABEL_REQUIRED');
      }
    }
    const assetName = String(req.body.name || req.file.originalname).slice(0, 120);

    const ext = (path.extname(req.file.originalname) || '.png').toLowerCase();
    const ALLOWED_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.ico'];
    if (!ALLOWED_EXTS.includes(ext)) {
      throw new AppError('Only PNG, JPG, JPEG, WEBP, or ICO image files are allowed for brand assets', 400, 'INVALID_FILE_TYPE');
    }

    const uploadRoot = path.join(__dirname, '..', process.env.UPLOAD_DIR || 'uploads', 'branding', String(req.organizationId));
    fs.mkdirSync(uploadRoot, { recursive: true });
    const filename = `${assetType.toLowerCase()}-${Date.now()}${ext}`;
    const dest = path.join(uploadRoot, filename);

    if (req.file.buffer) {
      fs.writeFileSync(dest, req.file.buffer);
    } else if (req.file.path) {
      fs.copyFileSync(req.file.path, dest);
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }

    const publicUrl = `/uploads/branding/${req.organizationId}/${filename}`;
    const assetEntry = { name: assetName, type: assetType, url: publicUrl, uploadedAt: new Date() };

    const setUpdates = {};
    if (assetType === 'LOGO') {
      setUpdates['branding.companyLogo'] = publicUrl;
      setUpdates.companyLogo = publicUrl;
    } else if (assetType === 'FAVICON') {
      setUpdates['branding.favicon'] = publicUrl;
    } else if (assetType === 'BANNER') {
      setUpdates['branding.dashboardWelcomeBanner.backgroundImage'] = publicUrl;
    }

    const org = await Organization.findByIdAndUpdate(
      req.organizationId,
      {
        ...(Object.keys(setUpdates).length ? { $set: setUpdates } : {}),
        $push: { 'branding.brandAssets': assetEntry },
      },
      { new: true }
    );

    res.status(201).json({ data: { asset: assetEntry, organization: org } });
  } catch (err) { next(err); }
};

const getRolePermissions = async (req, res, next) => {
  try {
    const org = await Organization.findById(req.organizationId).select('rolePermissions').lean();
    res.json({ data: org?.rolePermissions || {} });
  } catch (err) { next(err); }
};

const updateRolePermissions = async (req, res, next) => {
  try {
    const { rolePermissions } = z.object({
      rolePermissions: z.record(z.record(z.boolean())),
    }).parse(req.body);
    const org = await Organization.findByIdAndUpdate(
      req.organizationId,
      { $set: { rolePermissions } },
      { new: true }
    );
    await auditService.log(req, {
      action: 'ROLE_PERMISSIONS_UPDATED',
      module: 'ORGANIZATION',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
      newValue: rolePermissions,
    });
    res.json({ data: org.rolePermissions });
  } catch (err) { next(err); }
};

const getMySubscription = async (req, res, next) => {
  try {
    const [org, platformDoc, activeEmployees] = await Promise.all([
      Organization.findById(req.organizationId).lean(),
      PlatformSettings.findOne({ key: 'global' }).lean(),
      Employee.countDocuments({ status: 'ACTIVE' }),
    ]);
    if (!org) throw new AppError('Organization not found', 404, 'ORG_NOT_FOUND');

    const { catalogMap, plans, gstRatePct, whiteLabelPriceInr, activeOffers } = getEffectiveCatalog(platformDoc);
    const billingCycle = org.billingCycle || 'ANNUAL';
    const planCode = org.plan || 'ENTERPRISE';
    const offer = findMatchingOffer(activeOffers, org.appliedOfferCode, planCode);
    const whiteLabelEnabled = Boolean(org.whiteLabelAddon?.enabled) || org.featureFlags?.customBranding === true;

    const currentCost = calculateSubscriptionCost(planCode, activeEmployees, billingCycle, {
      catalogMap,
      gstRatePct,
      offer,
      customPricing: org.customPricing,
      whiteLabelEnabled,
      whiteLabelPriceInr: org.whiteLabelAddon?.monthlyPriceInr || whiteLabelPriceInr,
      whiteLabelGrantedFree: Boolean(org.whiteLabelAddon?.grantedByMasterAdmin),
    });

    res.json({
      data: {
        organizationId: org.organizationId,
        companyName: org.companyName,
        plan: planCode,
        subscriptionStatus: org.subscriptionStatus || 'ACTIVE',
        billingCycle,
        appliedOfferCode: org.appliedOfferCode || '',
        customPricing: org.customPricing || { enabled: false },
        whiteLabelAddon: {
          enabled: whiteLabelEnabled,
          monthlyPriceInr: org.whiteLabelAddon?.monthlyPriceInr || whiteLabelPriceInr,
          grantedByMasterAdmin: Boolean(org.whiteLabelAddon?.grantedByMasterAdmin),
          activatedAt: org.whiteLabelAddon?.activatedAt || null,
        },
        whiteLabelPriceInr,
        subscriptionRenewedAt: org.subscriptionRenewedAt || org.createdAt,
        subscriptionExpiresAt: org.subscriptionExpiresAt || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        activeEmployees,
        storageUsedMb: org.storageUsedMb || 0,
        storageQuotaMb: org.storageQuotaMb || catalogMap[planCode]?.storageQuotaMb || 10240,
        gstRatePct,
        activeOffers,
        currentCost,
        plans,
      },
    });
  } catch (err) { next(err); }
};

const updateMySubscription = async (req, res, next) => {
  try {
    const { plan, billingCycle, offerCode, whiteLabelEnabled } = z.object({
      plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']),
      billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('ANNUAL'),
      offerCode: z.string().max(30).optional().default(''),
      whiteLabelEnabled: z.boolean().optional(),
    }).parse(req.body);

    const [prev, platformDoc, activeEmployees] = await Promise.all([
      Organization.findById(req.organizationId).lean(),
      PlatformSettings.findOne({ key: 'global' }).lean(),
      Employee.countDocuments({ status: 'ACTIVE' }),
    ]);
    if (!prev) throw new AppError('Organization not found', 404, 'ORG_NOT_FOUND');

    const { catalogMap, gstRatePct, whiteLabelPriceInr, activeOffers } = getEffectiveCatalog(platformDoc);
    const planMeta = catalogMap[plan];
    const cleanCode = offerCode ? offerCode.trim().toUpperCase() : '';
    const matchedOffer = cleanCode ? findMatchingOffer(activeOffers, cleanCode, plan) : null;
    if (cleanCode && !matchedOffer) {
      throw new AppError('Invalid or expired offer code for the selected plan', 400, 'INVALID_OFFER_CODE');
    }

    const nextWhiteLabel = typeof whiteLabelEnabled === 'boolean'
      ? whiteLabelEnabled
      : Boolean(prev.whiteLabelAddon?.enabled || prev.featureFlags?.customBranding);
    const entitlements = PLAN_ENTITLEMENTS[plan] || PLAN_ENTITLEMENTS.PRO;
    const nextFeatureFlags = {
      ...(prev.featureFlags || {}),
      ...entitlements,
      customBranding: nextWhiteLabel,
    };

    const now = new Date();
    const expires = new Date(now);
    expires.setMonth(expires.getMonth() + (billingCycle === 'ANNUAL' ? 12 : 1));

    const org = await Organization.findByIdAndUpdate(
      req.organizationId,
      {
        $set: {
          plan,
          billingCycle,
          appliedOfferCode: matchedOffer ? matchedOffer.code : '',
          subscriptionStatus: 'ACTIVE',
          storageQuotaMb: planMeta.storageQuotaMb,
          subscriptionPurchasedAt: prev.subscriptionPurchasedAt || prev.createdAt || now,
          subscriptionRenewedAt: now,
          subscriptionExpiresAt: expires,
          featureFlags: nextFeatureFlags,
          'whiteLabelAddon.enabled': nextWhiteLabel,
          'whiteLabelAddon.monthlyPriceInr': prev.whiteLabelAddon?.grantedByMasterAdmin ? 0 : whiteLabelPriceInr,
          ...(nextWhiteLabel && !prev.whiteLabelAddon?.activatedAt ? { 'whiteLabelAddon.activatedAt': now } : {}),
        },
      },
      { new: true }
    ).lean();

    const currentCost = calculateSubscriptionCost(plan, activeEmployees, billingCycle, {
      catalogMap,
      gstRatePct,
      offer: matchedOffer,
      customPricing: org.customPricing,
      whiteLabelEnabled: nextWhiteLabel,
      whiteLabelPriceInr: org.whiteLabelAddon?.monthlyPriceInr || whiteLabelPriceInr,
      whiteLabelGrantedFree: Boolean(org.whiteLabelAddon?.grantedByMasterAdmin),
    });

    await Organization.updateOne(
      { _id: req.organizationId },
      { $set: { lastPaymentAmountInr: currentCost.totalMonthlyInr } }
    );

    // Notify all MASTER_ADMIN users about the purchase / upgrade
    await runWithoutTenant(async () => {
      const masterAdmins = await User.find({ role: 'MASTER_ADMIN', isActive: true }).select('_id').lean();
      if (masterAdmins.length > 0) {
        const dueStr = expires.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        await Notification.insertMany(masterAdmins.map((ma) => ({
          user: ma._id,
          type: 'SYSTEM',
          priority: 'HIGH',
          title: `Subscription ${prev.plan === plan ? 'Renewed' : 'Upgraded'}: ${org.companyName}`,
          message: `${org.companyName} activated ${plan} (${billingCycle}) at ₹${currentCost.totalMonthlyInr.toLocaleString('en-IN')}/mo (incl. GST). Next due: ${dueStr}.`,
          relatedModel: 'Organization',
          relatedId: org._id,
          channels: { inApp: true, email: false, push: false },
        })));
      }
    });

    await auditService.log(req, {
      action: 'SUBSCRIPTION_UPDATED',
      module: 'ORGANIZATION',
      recordId: org._id.toString(),
      recordLabel: `${org.companyName} -> ${plan} (${billingCycle})`,
      previousValue: { plan: prev?.plan, billingCycle: prev?.billingCycle },
      newValue: { plan, billingCycle, offerCode: org.appliedOfferCode, totalMonthlyInr: currentCost.totalMonthlyInr },
    });

    res.json({
      data: {
        plan: org.plan,
        billingCycle: org.billingCycle,
        appliedOfferCode: org.appliedOfferCode,
        subscriptionStatus: org.subscriptionStatus,
        subscriptionRenewedAt: org.subscriptionRenewedAt,
        subscriptionExpiresAt: org.subscriptionExpiresAt,
        storageQuotaMb: org.storageQuotaMb,
        featureFlags: org.featureFlags,
        whiteLabelAddon: org.whiteLabelAddon,
        currentCost,
      },
    });
  } catch (err) { next(err); }
};

module.exports = {
  getPublicBranding,
  getMyOrganization,
  updateMyOrganization,
  updateMyBranding,
  uploadBrandAsset,
  getRolePermissions,
  updateRolePermissions,
  getMySubscription,
  updateMySubscription,
};
