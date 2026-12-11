"use strict";
const os = require('os');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { z } = require('zod');

const { Organization } = require('../models/Organization');
const { OrgSettings } = require('../models/OrgSettings');
const { User } = require('../models/User');
const { Employee } = require('../models/Employee');
const { LeaveType } = require('../models/Leave');
const { AuditLog, Notification } = require('../models/NotificationAudit');
const { Announcement } = require('../models/PolicyAnnouncement');
const { PayslipTemplate } = require('../models/PayslipTemplate');
const { PlatformSettings } = require('../models/PlatformSettings');
const { AppError } = require('../middleware/errorHandler');
const { auditService } = require('../services/auditService');
const { runWithoutTenant, runWithTenant } = require('../middleware/tenant');
const { ensureDefaultPayslipTemplate, TENANT_COLLECTIONS } = require('../services/tenantMigrationService');
const { getEffectiveCatalog, findMatchingOffer, calculateSubscriptionCost, PLAN_ENTITLEMENTS } = require('../services/subscriptionPlans');

function dirSizeBytes(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += dirSizeBytes(full);
      else total += fs.statSync(full).size || 0;
    }
    return total;
  } catch {
    return 0;
  }
}

async function computeOrgStats(orgId) {
  const db = mongoose.connection.db;
  const oid = new mongoose.Types.ObjectId(orgId);
  const [employeeCount, userCount, docBytesAgg] = await Promise.all([
    Employee.countDocuments({ organization: oid, isArchived: { $ne: true } }).setOptions({ skipTenantScope: true }),
    User.countDocuments({ organization: oid }).setOptions({ skipTenantScope: true }),
    db.collection('employeedocuments').aggregate([
      { $match: { organization: oid } },
      { $group: { _id: null, total: { $sum: { $ifNull: ['$fileSize', 4096] } } } },
    ]).toArray(),
  ]);
  const docBytes = docBytesAgg[0]?.total || 0;
  // Estimate 2KB overhead per operational record + stored file sizes
  const estimatedDbBytes = (employeeCount * 4096) + docBytes;
  return { employeeCount, userCount, storageUsageBytes: estimatedDbBytes };
}

const emptyToUndef = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const createOrgSchema = z.object({
  organizationId: z.preprocess(emptyToUndef, z.string().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores').optional()),
  companyName: z.string().trim().min(2).max(160),
  website: z.string().optional().default(''),
  hrEmail: z.preprocess(emptyToUndef, z.string().email().optional()).default(''),
  contactPhone: z.string().optional().default(''),
  address: z.string().optional().default(''),
  country: z.string().optional().default('India'),
  timezone: z.string().optional().default('Asia/Kolkata'),
  currencyCode: z.string().optional().default('INR'),
  currencySymbol: z.string().optional().default('Rs.'),
  brandColor: z.string().optional().default('#4f46e5'),
  plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']).optional().default('ENTERPRISE'),
  subscriptionStatus: z.enum(['ACTIVE', 'TRIAL', 'PAST_DUE', 'CANCELLED', 'ENTERPRISE']).optional().default('ACTIVE'),
  adminEmail: z.string().trim().email(),
  adminPassword: z.string().min(8),
  adminFirstName: z.preprocess(emptyToUndef, z.string().trim().min(1).optional()).default('Company'),
  adminLastName: z.preprocess(emptyToUndef, z.string().trim().optional()).default('Admin'),
});

const PLAN_MRR_USD = { ENTERPRISE: 499, PRO: 199, STARTER: 49 };

async function getOrCreatePlatformSettings() {
  let doc = await PlatformSettings.findOne({ key: 'global' });
  if (!doc) doc = await PlatformSettings.create({ key: 'global' });
  return doc;
}

const getAnalytics = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const now = new Date();
      const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

      const [orgs, totalUsers, totalEmployees, dauCount, mauCount, recentLogs, platformDoc, orgUsageAgg] = await Promise.all([
        Organization.find({}).sort({ createdAt: -1 }).lean(),
        User.countDocuments({ role: { $ne: 'MASTER_ADMIN' } }).setOptions({ skipTenantScope: true }),
        Employee.countDocuments({ isArchived: { $ne: true } }).setOptions({ skipTenantScope: true }),
        User.countDocuments({ role: { $ne: 'MASTER_ADMIN' }, lastLogin: { $gte: dayAgo } }).setOptions({ skipTenantScope: true }),
        User.countDocuments({ role: { $ne: 'MASTER_ADMIN' }, lastLogin: { $gte: monthAgo } }).setOptions({ skipTenantScope: true }),
        AuditLog.find({}).sort({ createdAt: -1 }).limit(15).setOptions({ skipTenantScope: true }).lean(),
        getOrCreatePlatformSettings(),
        AuditLog.aggregate([
          { $match: { organization: { $ne: null } } },
          {
            $group: {
              _id: '$organization',
              totalLogins: { $sum: { $cond: [{ $eq: ['$action', 'LOGIN'] }, 1, 0] } },
              failedLogins: { $sum: { $cond: [{ $in: ['$action', ['LOGIN_FAILED', 'LOGIN_DENIED', 'LOGIN_FAILED_LOCKED']] }, 1, 0] } },
              changesCount: {
                $sum: {
                  $cond: [{ $in: ['$action', ['LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'LOGIN_DENIED', 'LOGIN_FAILED_LOCKED']] }, 0, 1],
                },
              },
              lastLoginAt: { $max: { $cond: [{ $eq: ['$action', 'LOGIN'] }, '$createdAt', null] } },
              lastActivityAt: { $max: '$createdAt' },
            },
          },
        ]).option({ skipTenantScope: true }),
      ]);

      const usageMap = new Map(orgUsageAgg.map((u) => [String(u._id), u]));
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const { catalogMap, gstRatePct, whiteLabelPriceInr, activeOffers } = getEffectiveCatalog(platformDoc);

      const enriched = await Promise.all(orgs.map(async (org) => {
        const stats = await computeOrgStats(org._id);
        const admin = await User.findOne({
          organization: org._id,
          role: { $in: ['COMPANY_SUPER_ADMIN', 'FOUNDER_CEO', 'SUPER_ADMIN', 'CTO'] },
        }).select('email role isActive lastLogin').setOptions({ skipTenantScope: true }).lean();
        const offer = findMatchingOffer(activeOffers, org.appliedOfferCode, org.plan || 'ENTERPRISE');
        const wlEnabled = Boolean(org.whiteLabelAddon?.enabled) || org.featureFlags?.customBranding === true;
        const subscriptionCost = calculateSubscriptionCost(org.plan || 'ENTERPRISE', stats.employeeCount || 1, org.billingCycle || 'ANNUAL', {
          catalogMap,
          gstRatePct,
          offer,
          customPricing: org.customPricing,
          whiteLabelEnabled: wlEnabled,
          whiteLabelPriceInr: org.whiteLabelAddon?.monthlyPriceInr || whiteLabelPriceInr,
          whiteLabelGrantedFree: Boolean(org.whiteLabelAddon?.grantedByMasterAdmin),
        });
        const purchasedAt = org.subscriptionPurchasedAt || org.createdDate || org.createdAt;
        const renewedAt = org.subscriptionRenewedAt || purchasedAt;
        const dueAt = org.subscriptionExpiresAt || new Date(new Date(renewedAt).getTime() + ((org.billingCycle === 'MONTHLY' ? 30 : 365) * 86400000));
        const daysUntilDue = Math.ceil((new Date(dueAt).getTime() - Date.now()) / 86400000);
        const rawUsage = usageMap.get(String(org._id)) || {};
        const lastAct = rawUsage.lastActivityAt || admin?.lastLogin || null;
        let usageStatus = 'Never Used';
        if (lastAct) {
          const d = new Date(lastAct);
          if (d >= dayAgo) usageStatus = 'Active Today';
          else if (d >= sevenDaysAgo) usageStatus = 'Active 7d';
          else usageStatus = 'Idle';
        }
        return {
          ...org,
          subscriptionPurchasedAt: purchasedAt,
          subscriptionRenewedAt: renewedAt,
          subscriptionExpiresAt: dueAt,
          daysUntilDue,
          employeeCount: stats.employeeCount,
          userCount: stats.userCount,
          storageUsageBytes: stats.storageUsageBytes,
          subscriptionCost,
          adminUser: admin || null,
          usageSummary: {
            totalLogins: rawUsage.totalLogins || 0,
            failedLogins: rawUsage.failedLogins || 0,
            changesCount: rawUsage.changesCount || 0,
            lastLoginAt: rawUsage.lastLoginAt || admin?.lastLogin || null,
            lastActivityAt: lastAct,
            usageStatus,
          },
        };
      }));

      const totalStorageBytes = enriched.reduce((sum, o) => sum + (o.storageUsageBytes || 0), 0);
      const estimatedMrrInr = enriched
        .filter((o) => o.status === 'ACTIVE')
        .reduce((sum, o) => sum + (o.subscriptionCost?.totalMonthlyInr || 0), 0);

      const dbStats = await mongoose.connection.db.stats();

      res.json({
        data: {
          summary: {
            totalOrganizations: orgs.length,
            activeOrganizations: orgs.filter((o) => o.status === 'ACTIVE').length,
            inactiveOrganizations: orgs.filter((o) => o.status !== 'ACTIVE').length,
            suspendedOrganizations: orgs.filter((o) => o.status === 'SUSPENDED').length,
            trialOrganizations: orgs.filter((o) => o.status === 'TRIAL').length,
            totalEmployees,
            totalUsers,
            dau: dauCount,
            mau: mauCount,
            estimatedMrrInr,
            estimatedArrInr: estimatedMrrInr * 12,
            totalStorageBytes,
            databaseSizeBytes: dbStats.dataSize || 0,
            uploadsDiskBytes: dirSizeBytes(path.join(__dirname, '..', process.env.UPLOAD_DIR || 'uploads')),
          },
          maintenanceMode: platformDoc.maintenanceMode || { enabled: false, message: '' },
          latestBackups: (platformDoc.latestBackups || []).slice(-10).reverse(),
          organizations: enriched,
          recentAuditLogs: recentLogs,
        },
      });
    });
  } catch (err) { next(err); }
};

const listOrganizations = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const orgs = await Organization.find({}).sort({ createdAt: -1 }).lean();
      const enriched = await Promise.all(orgs.map(async (org) => {
        const stats = await computeOrgStats(org._id);
        const admin = await User.findOne({
          organization: org._id,
          role: { $in: ['COMPANY_SUPER_ADMIN', 'FOUNDER_CEO', 'SUPER_ADMIN'] },
        }).select('email role isActive lastLogin').setOptions({ skipTenantScope: true }).lean();
        return { ...org, ...stats, adminUser: admin || null };
      }));
      res.json({ data: enriched });
    });
  } catch (err) { next(err); }
};

const createOrganization = async (req, res, next) => {
  try {
    const data = createOrgSchema.parse(req.body);
    const slugBase = (data.organizationId || `ORG-${data.companyName.replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || 'TENANT'}`).toUpperCase();

    const result = await runWithoutTenant(async () => {
      const existingOrg = await Organization.findOne({ organizationId: slugBase });
      if (existingOrg) throw new AppError('Organization ID already exists', 409, 'DUPLICATE_ORG');

      const existingUser = await User.findOne({ email: data.adminEmail.toLowerCase() }).setOptions({ skipTenantScope: true });
      if (existingUser) throw new AppError('Admin email is already registered on the platform', 409, 'DUPLICATE_EMAIL');

      const org = await Organization.create({
        organizationId: slugBase,
        companyName: data.companyName,
        brandColor: data.brandColor,
        website: data.website,
        hrEmail: data.hrEmail || data.adminEmail.toLowerCase(),
        contactPhone: data.contactPhone,
        address: data.address,
        country: data.country,
        timezone: data.timezone,
        currency: { code: data.currencyCode, symbol: data.currencySymbol },
        plan: data.plan,
        subscriptionStatus: data.subscriptionStatus,
        status: 'ACTIVE',
        employeeCount: 1,
        createdBy: req.user.userId,
        whiteLabelAddon: { enabled: false, monthlyPriceInr: 1499, grantedByMasterAdmin: false },
        featureFlags: { ...(PLAN_ENTITLEMENTS[data.plan] || PLAN_ENTITLEMENTS.PRO), customBranding: false },
        branding: {
          companyName: data.companyName,
          portalTitle: `${data.companyName} — HRMS`,
          primaryColor: data.brandColor,
          secondaryColor: '#0f172a',
          accentColor: '#06b6d4',
          fontFamily: 'Inter',
          themeMode: 'light',
          dashboardWelcomeBanner: {
            enabled: true,
            title: `Welcome to ${data.companyName}`,
            subtitle: 'Manage employees, attendance, leave, and payroll in one workspace.',
          },
          emailSignature: `Warm regards,\n${data.companyName} HR Team`,
          emailTemplates: {
            headerBgColor: '#1e293b',
            buttonColor: data.brandColor,
            footerNote: `${data.companyName} · Automated HRMS Notification`,
            greetingPrefix: 'Dear',
          },
        },
      });

      const hash = await bcrypt.hash(data.adminPassword, 12);
      const adminUser = await User.create({
        email: data.adminEmail.toLowerCase(),
        password: hash,
        role: 'COMPANY_SUPER_ADMIN',
        organization: org._id,
        isActive: true,
        mustChangePassword: true,
        oneTimePasswordConsumed: false,
      });

      const fullName = `${data.adminFirstName} ${data.adminLastName || ''}`.trim();
      const adminEmp = await Employee.create({
        organization: org._id,
        user: adminUser._id,
        employeeCode: 'EMP001',
        firstName: data.adminFirstName,
        lastName: data.adminLastName || '.',
        fullName,
        officialEmail: data.adminEmail.toLowerCase(),
        designation: 'Company Super Admin',
        department: 'Management',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        dateOfJoining: new Date(),
        onboardingStatus: 'APPROVED',
        documentStatus: 'COMPLETE',
      });
      await User.findByIdAndUpdate(adminUser._id, { employee: adminEmp._id }).setOptions({ skipTenantScope: true });

      // Provision OrgSettings, default LeaveTypes, and default PayslipTemplate inside new tenant
      await runWithTenant(org._id, 'COMPANY_SUPER_ADMIN', async () => {
        try {
          await OrgSettings.create({
            organization: org._id,
            singletonKey: 'default',
            organization_info: undefined,
            attendance: { workStartTime: '09:30', workEndTime: '18:30', lateThresholdMinutes: 15, breakDurationMinutes: 60 },
          });
        } catch (e) { console.warn('[createOrganization] OrgSettings init skipped:', e.message); }
        try {
          await LeaveType.insertMany([
            { organization: org._id, name: 'Casual Leave', code: 'CL', maxDaysPerYear: 12, isPaid: true, isActive: true },
            { organization: org._id, name: 'Sick Leave', code: 'SL', maxDaysPerYear: 12, isPaid: true, isActive: true },
            { organization: org._id, name: 'Earned Leave', code: 'EL', maxDaysPerYear: 15, isPaid: true, isCarryForward: true, maxCarryForwardDays: 30, isActive: true },
          ]);
        } catch (e) { console.warn('[createOrganization] LeaveType init skipped:', e.message); }
        try {
          await ensureDefaultPayslipTemplate(org);
        } catch (e) { console.warn('[createOrganization] PayslipTemplate init skipped:', e.message); }
      });

      await auditService.log(req, {
        action: 'ORGANIZATION_CREATED',
        module: 'MASTER_ADMIN',
        recordId: org._id.toString(),
        recordLabel: `${org.companyName} (${org.organizationId})`,
        newValue: { organizationId: org.organizationId, adminEmail: adminUser.email },
      });

      return { organization: org, admin: { id: adminUser._id, email: adminUser.email, role: adminUser.role } };
    });

    res.status(201).json({ data: result });
  } catch (err) {
    if (err?.code === 8000 || String(err?.message || '').includes('500 collections')) {
      return next(new AppError(
        'MongoDB Atlas Free Tier (M0) has reached its 500-collection count limit across all databases on the cluster (storage MB is separate). Drop unused collections/databases in MongoDB Atlas or upgrade your cluster.',
        400,
        'ATLAS_COLLECTION_LIMIT'
      ));
    }
    next(err);
  }
};

const { invalidateOrgCache } = require('../middleware/auth');

const updateOrganization = async (req, res, next) => {
  try {
    const { id } = req.params;
    const allowed = [
      'companyName', 'website', 'hrEmail', 'contactPhone', 'address', 'country',
      'timezone', 'currency', 'taxDetails', 'workingDays', 'workingHours',
      'holidayCalendar', 'status', 'subscriptionStatus', 'plan', 'featureFlags',
      'brandColor', 'branding', 'rolePermissions',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    const org = await Organization.findByIdAndUpdate(id, { $set: updates }, { new: true });
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
    invalidateOrgCache(id);

    await auditService.log(req, {
      action: 'ORGANIZATION_UPDATED',
      module: 'MASTER_ADMIN',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
      newValue: updates,
    });
    res.json({ data: org });
  } catch (err) { next(err); }
};

const suspendOrganization = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const org = await Organization.findByIdAndUpdate(
      id,
      { $set: { status: 'SUSPENDED', suspendedReason: reason || 'Suspended by Master Admin', suspendedAt: new Date() } },
      { new: true }
    );
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
    await auditService.log(req, {
      action: 'ORGANIZATION_SUSPENDED',
      module: 'MASTER_ADMIN',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
      newValue: { reason: org.suspendedReason },
    });
    res.json({ data: org });
  } catch (err) { next(err); }
};

const enableOrganization = async (req, res, next) => {
  try {
    const { id } = req.params;
    const org = await Organization.findByIdAndUpdate(
      id,
      { $set: { status: 'ACTIVE', suspendedReason: '', suspendedAt: null } },
      { new: true }
    );
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
    await auditService.log(req, {
      action: 'ORGANIZATION_ENABLED',
      module: 'MASTER_ADMIN',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
    });
    res.json({ data: org });
  } catch (err) { next(err); }
};

const resetOrgAdminPassword = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { newPassword, email } = z.object({
      newPassword: z.string().min(8),
      email: z.string().email().optional(),
    }).parse(req.body);

    const query = {
      organization: id,
      role: { $in: ['COMPANY_SUPER_ADMIN', 'FOUNDER_CEO', 'SUPER_ADMIN', 'CTO'] },
    };
    if (email) query.email = email.toLowerCase();

    const adminUser = await User.findOne(query).setOptions({ skipTenantScope: true });
    if (!adminUser) throw new AppError('Organization admin account not found', 404, 'NOT_FOUND');

    adminUser.password = await bcrypt.hash(newPassword, 12);
    adminUser.failedLoginAttempts = 0;
    adminUser.lockedUntil = undefined;
    adminUser.mustChangePassword = true;
    adminUser.oneTimePasswordConsumed = false;
    await adminUser.save();

    await auditService.log(req, {
      action: 'ORG_ADMIN_PASSWORD_RESET',
      module: 'MASTER_ADMIN',
      recordId: adminUser._id.toString(),
      recordLabel: adminUser.email,
    });
    res.json({ message: `Password reset for ${adminUser.email}`, data: { email: adminUser.email } });
  } catch (err) { next(err); }
};

const getPlatformLogs = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const query = {};
    if (req.query.organization) query.organization = req.query.organization;
    if (req.query.module) query.module = req.query.module;
    if (req.query.action) query.action = { $regex: req.query.action, $options: 'i' };

    const [logs, total] = await Promise.all([
      AuditLog.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('organization', 'companyName organizationId').setOptions({ skipTenantScope: true }).lean(),
      AuditLog.countDocuments(query).setOptions({ skipTenantScope: true }),
    ]);
    res.json({ data: logs, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
};

const getServerStatus = async (req, res, next) => {
  try {
    const mem = process.memoryUsage();
    const dbStats = await mongoose.connection.db.stats();
    const cpus = os.cpus() || [];
    const load1m = os.loadavg ? os.loadavg()[0] : 0;
    const cpuPercent = cpus.length ? Math.min(100, Math.round((load1m / cpus.length) * 100)) : 0;

    let disk = { totalGB: null, freeGB: null, usedPercent: null };
    try {
      if (typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(path.resolve(__dirname, '..'));
        const total = st.blocks * st.bsize;
        const free = st.bavail * st.bsize;
        disk = {
          totalGB: Math.round((total / (1024 ** 3)) * 10) / 10,
          freeGB: Math.round((free / (1024 ** 3)) * 10) / 10,
          usedPercent: total > 0 ? Math.round(((total - free) / total) * 100) : 0,
        };
      }
    } catch (_) {}

    res.json({
      data: {
        status: mongoose.connection.readyState === 1 ? 'HEALTHY' : 'DEGRADED',
        apiStatus: 'ONLINE',
        databaseStatus: mongoose.connection.readyState === 1 ? 'CONNECTED' : 'DISCONNECTED',
        nodeVersion: process.version,
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        hostname: os.hostname(),
        uptimeSeconds: Math.floor(process.uptime()),
        cpu: {
          cores: cpus.length,
          model: cpus[0]?.model || 'CPU',
          loadAvg1m: Math.round(load1m * 100) / 100,
          usagePercent: cpuPercent,
        },
        disk,
        memory: {
          rssMB: Math.round(mem.rss / 1048576),
          heapUsedMB: Math.round(mem.heapUsed / 1048576),
          heapTotalMB: Math.round(mem.heapTotal / 1048576),
          systemTotalMB: Math.round(os.totalmem() / 1048576),
          systemFreeMB: Math.round(os.freemem() / 1048576),
        },
        database: {
          connected: mongoose.connection.readyState === 1,
          name: mongoose.connection.name,
          collections: dbStats.collections,
          objects: dbStats.objects,
          dataSizeMB: Math.round((dbStats.dataSize || 0) / 1048576 * 100) / 100,
          storageSizeMB: Math.round((dbStats.storageSize || 0) / 1048576 * 100) / 100,
        },
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) { next(err); }
};

const toggleMaintenanceMode = async (req, res, next) => {
  try {
    const { enabled, message } = req.body || {};
    const doc = await getOrCreatePlatformSettings();
    doc.maintenanceMode = {
      enabled: Boolean(enabled),
      message: message || doc.maintenanceMode?.message || 'The platform is undergoing scheduled maintenance.',
      enabledAt: enabled ? new Date() : undefined,
      enabledBy: req.user.userId,
    };
    await doc.save();
    await auditService.log(req, {
      action: enabled ? 'MAINTENANCE_MODE_ENABLED' : 'MAINTENANCE_MODE_DISABLED',
      module: 'MASTER_ADMIN',
      recordLabel: doc.maintenanceMode.message,
    });
    res.json({ data: doc.maintenanceMode });
  } catch (err) { next(err); }
};

const broadcastAnnouncement = async (req, res, next) => {
  try {
    const { title, description, priority, targetOrganizationIds } = z.object({
      title: z.string().min(2).max(200),
      description: z.string().min(2).max(4000),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional().default('HIGH'),
      targetOrganizationIds: z.array(z.string()).optional(),
    }).parse(req.body);

    const orgFilter = Array.isArray(targetOrganizationIds) && targetOrganizationIds.length > 0
      ? { _id: { $in: targetOrganizationIds }, status: { $ne: 'SUSPENDED' } }
      : { status: { $ne: 'SUSPENDED' } };
    const orgs = await Organization.find(orgFilter).select('_id companyName').lean();

    const created = [];
    for (const org of orgs) {
      const ann = await Announcement.create({
        organization: org._id,
        title: `[Platform Broadcast] ${title}`,
        description,
        priority,
        targetAudience: 'ALL',
        isGlobalBroadcast: true,
        isActive: true,
        createdBy: req.user.userId,
      });
      created.push(ann._id);

      const users = await User.find({ organization: org._id, isActive: true }).select('_id').setOptions({ skipTenantScope: true }).lean();
      if (users.length > 0) {
        await Notification.insertMany(users.map((u) => ({
          organization: org._id,
          user: u._id,
          type: 'ANNOUNCEMENT',
          title: `Platform Notice: ${title}`,
          message: description.slice(0, 160),
          relatedModel: 'Announcement',
          relatedId: ann._id,
        })));
      }
    }

    await auditService.log(req, {
      action: 'MASTER_BROADCAST_SENT',
      module: 'MASTER_ADMIN',
      recordLabel: title,
      newValue: { organizationsCount: orgs.length },
    });

    res.status(201).json({ data: { organizationsReached: orgs.length, announcementIds: created } });
  } catch (err) { next(err); }
};

const backupOrganization = async (req, res, next) => {
  try {
    const { id } = req.params;
    const org = await Organization.findById(id).lean();
    if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');

    const db = mongoose.connection.db;
    const oid = new mongoose.Types.ObjectId(id);
    const collections = {};
    collections.users = await db.collection('users').find({ organization: oid }).toArray();
    for (const colName of TENANT_COLLECTIONS) {
      try {
        collections[colName] = await db.collection(colName).find({ organization: oid }).toArray();
      } catch {
        collections[colName] = [];
      }
    }

    const payload = {
      backupVersion: '1.0',
      exportedAt: new Date().toISOString(),
      organization: org,
      collections,
    };
    const jsonStr = JSON.stringify(payload);
    const totalDocs = Object.values(collections).reduce((s, arr) => s + (Array.isArray(arr) ? arr.length : 0), 0);

    try {
      const pdoc = await getOrCreatePlatformSettings();
      pdoc.latestBackups.push({
        organizationId: org.organizationId,
        organizationName: org.companyName,
        exportedAt: new Date(),
        exportedBy: req.user?.email || 'MASTER_ADMIN',
        recordCount: totalDocs,
        sizeBytes: Buffer.byteLength(jsonStr, 'utf8'),
      });
      if (pdoc.latestBackups.length > 30) pdoc.latestBackups = pdoc.latestBackups.slice(-30);
      await pdoc.save();
    } catch (_) {}

    await auditService.log(req, {
      action: 'ORGANIZATION_BACKUP_EXPORTED',
      module: 'MASTER_ADMIN',
      recordId: org._id.toString(),
      recordLabel: org.companyName,
    });

    res.json({ data: payload });
  } catch (err) { next(err); }
};

const restoreOrganization = async (req, res, next) => {
  try {
    const { organization: orgData, collections } = req.body || {};
    if (!orgData || !orgData._id || !collections) {
      throw new AppError('Invalid backup payload', 400, 'INVALID_BACKUP');
    }
    const db = mongoose.connection.db;
    const { EJSON } = require('bson');
    const orgOid = new mongoose.Types.ObjectId(orgData._id);

    const orgDoc = { ...orgData, _id: orgOid };
    await db.collection('organizations').replaceOne({ _id: orgOid }, orgDoc, { upsert: true });

    let restoredCount = 0;
    for (const [colName, docs] of Object.entries(collections)) {
      if (!Array.isArray(docs) || docs.length === 0) continue;
      if (colName !== 'users' && !TENANT_COLLECTIONS.includes(colName)) continue;
      for (const rawDoc of docs) {
        const doc = EJSON.deserialize(EJSON.serialize(rawDoc));
        if (doc._id) {
          doc._id = new mongoose.Types.ObjectId(doc._id);
          doc.organization = orgOid;
          await db.collection(colName).replaceOne({ _id: doc._id }, doc, { upsert: true });
          restoredCount += 1;
        }
      }
    }

    await auditService.log(req, {
      action: 'ORGANIZATION_RESTORED',
      module: 'MASTER_ADMIN',
      recordId: orgOid.toString(),
      recordLabel: orgData.companyName,
      newValue: { restoredCount },
    });

    res.json({ message: `Restored ${restoredCount} records for ${orgData.companyName}`, data: { restoredCount } });
  } catch (err) { next(err); }
};

const getPricingCatalog = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const platformDoc = await getOrCreatePlatformSettings();
      const { plans, gstRatePct, whiteLabelPriceInr, activeOffers } = getEffectiveCatalog(platformDoc);
      res.json({
        data: {
          plans,
          gstRatePct,
          whiteLabelPriceInr,
          offers: platformDoc.offers || [],
          activeOffers,
        },
      });
    });
  } catch (err) { next(err); }
};

const updatePricingCatalog = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const schema = z.object({
        gstRatePct: z.number().min(0).max(30).optional(),
        whiteLabelPriceInr: z.number().min(0).optional(),
        plans: z.array(z.object({
          code: z.enum(['STARTER', 'PRO', 'ENTERPRISE']),
          name: z.string().min(1),
          tagline: z.string().optional().default(''),
          basePriceInr: z.number().min(0),
          includedEmployees: z.number().min(1),
          extraPerEmployeeInr: z.number().min(0),
          annualDiscountPct: z.number().min(0).max(80).default(15),
          storageQuotaMb: z.number().min(512).default(10240),
          recommended: z.boolean().optional().default(false),
          features: z.array(z.string()).optional().default([]),
          isActive: z.boolean().optional().default(true),
        })).min(1),
      });
      const parsed = schema.parse(req.body);
      const platformDoc = await getOrCreatePlatformSettings();
      platformDoc.subscriptionCatalog = parsed.plans;
      if (typeof parsed.gstRatePct === 'number') platformDoc.gstRatePct = parsed.gstRatePct;
      if (typeof parsed.whiteLabelPriceInr === 'number') platformDoc.whiteLabelPriceInr = parsed.whiteLabelPriceInr;
      await platformDoc.save();

      await auditService.log(req, {
        action: 'PLATFORM_PRICING_UPDATED',
        module: 'MASTER_ADMIN',
        recordLabel: 'Subscription Pricing Catalog',
        newValue: { gstRatePct: platformDoc.gstRatePct, whiteLabelPriceInr: platformDoc.whiteLabelPriceInr, planCount: parsed.plans.length },
      });

      const { plans, gstRatePct, whiteLabelPriceInr, activeOffers } = getEffectiveCatalog(platformDoc);
      res.json({ data: { plans, gstRatePct, whiteLabelPriceInr, offers: platformDoc.offers || [], activeOffers } });
    });
  } catch (err) { next(err); }
};

const createOffer = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const parsed = z.object({
        code: z.string().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/, 'Alphanumeric promo code only'),
        title: z.string().min(2).max(120),
        discountType: z.enum(['PERCENTAGE', 'FLAT_INR']),
        discountValue: z.number().min(1),
        applicablePlans: z.array(z.enum(['STARTER', 'PRO', 'ENTERPRISE'])).optional().default(['STARTER', 'PRO', 'ENTERPRISE']),
        validUntil: z.string().optional().nullable(),
      }).parse(req.body);

      const platformDoc = await getOrCreatePlatformSettings();
      const upperCode = parsed.code.trim().toUpperCase();
      if ((platformDoc.offers || []).some((o) => o.code === upperCode)) {
        throw new AppError(`Offer code ${upperCode} already exists`, 409, 'DUPLICATE_OFFER');
      }

      platformDoc.offers.push({
        code: upperCode,
        title: parsed.title.trim(),
        discountType: parsed.discountType,
        discountValue: parsed.discountValue,
        applicablePlans: parsed.applicablePlans,
        validUntil: parsed.validUntil ? new Date(parsed.validUntil) : undefined,
        isActive: true,
      });
      await platformDoc.save();

      await auditService.log(req, {
        action: 'PLATFORM_OFFER_CREATED',
        module: 'MASTER_ADMIN',
        recordLabel: `${upperCode} (${parsed.discountType}: ${parsed.discountValue})`,
      });

      res.status(201).json({ data: platformDoc.offers });
    });
  } catch (err) { next(err); }
};

const toggleOffer = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const platformDoc = await getOrCreatePlatformSettings();
      const offer = platformDoc.offers.id(req.params.offerId);
      if (!offer) throw new AppError('Offer not found', 404, 'NOT_FOUND');
      offer.isActive = !offer.isActive;
      await platformDoc.save();
      res.json({ data: platformDoc.offers });
    });
  } catch (err) { next(err); }
};

const deleteOffer = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const platformDoc = await getOrCreatePlatformSettings();
      platformDoc.offers = (platformDoc.offers || []).filter((o) => String(o._id) !== String(req.params.offerId));
      await platformDoc.save();
      res.json({ data: platformDoc.offers });
    });
  } catch (err) { next(err); }
};

const applyOrgCustomPricing = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const parsed = z.object({
        plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']).optional(),
        billingCycle: z.enum(['MONTHLY', 'ANNUAL']).optional(),
        subscriptionStatus: z.enum(['ACTIVE', 'TRIAL', 'PAST_DUE', 'CANCELLED', 'ENTERPRISE']).optional(),
        appliedOfferCode: z.string().max(30).optional().default(''),
        whiteLabelEnabled: z.boolean().optional(),
        whiteLabelGrantedFree: z.boolean().optional(),
        customPricing: z.object({
          enabled: z.boolean().default(false),
          customMonthlyInr: z.number().min(0).default(0),
          customDiscountPct: z.number().min(0).max(100).default(0),
          note: z.string().max(160).optional().default(''),
        }).optional(),
      }).parse(req.body);

      const existing = await Organization.findById(req.params.id).lean();
      if (!existing) throw new AppError('Organization not found', 404, 'ORG_NOT_FOUND');

      const updates = {};
      if (parsed.plan) {
        updates.plan = parsed.plan;
        const entitlements = PLAN_ENTITLEMENTS[parsed.plan] || PLAN_ENTITLEMENTS.PRO;
        for (const [k, v] of Object.entries(entitlements)) {
          updates[`featureFlags.${k}`] = v;
        }
      }
      if (parsed.billingCycle) updates.billingCycle = parsed.billingCycle;
      if (parsed.subscriptionStatus) updates.subscriptionStatus = parsed.subscriptionStatus;
      if (parsed.appliedOfferCode !== undefined) updates.appliedOfferCode = parsed.appliedOfferCode.trim().toUpperCase();
      if (parsed.customPricing) updates.customPricing = parsed.customPricing;
      if (typeof parsed.whiteLabelEnabled === 'boolean') {
        updates['whiteLabelAddon.enabled'] = parsed.whiteLabelEnabled;
        updates['featureFlags.customBranding'] = parsed.whiteLabelEnabled;
        if (parsed.whiteLabelEnabled && !existing.whiteLabelAddon?.activatedAt) {
          updates['whiteLabelAddon.activatedAt'] = new Date();
        }
      }
      if (typeof parsed.whiteLabelGrantedFree === 'boolean') {
        updates['whiteLabelAddon.grantedByMasterAdmin'] = parsed.whiteLabelGrantedFree;
      }

      const org = await Organization.findByIdAndUpdate(
        req.params.id,
        { $set: updates },
        { new: true }
      ).lean();

      await auditService.log(req, {
        action: 'ORG_CUSTOM_PRICING_APPLIED',
        module: 'MASTER_ADMIN',
        recordId: org._id.toString(),
        recordLabel: org.companyName,
        newValue: updates,
      });

      res.json({ data: org });
    });
  } catch (err) { next(err); }
};

async function safeCollectionCount(colName, orgOid) {
  try {
    return await mongoose.connection.db.collection(colName).countDocuments({ organization: orgOid });
  } catch {
    return 0;
  }
}

const watchOrganization = async (req, res, next) => {
  try {
    await runWithoutTenant(async () => {
      const { id } = req.params;
      const org = await Organization.findById(id).lean();
      if (!org) throw new AppError('Organization not found', 404, 'NOT_FOUND');
      const oid = org._id;
      const now = new Date();
      const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

      const authActions = ['LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'LOGIN_DENIED', 'LOGIN_FAILED_LOCKED'];

      const [
        users,
        loginAgg,
        recentChanges,
        recentLogins,
        timeline,
        employeesCount,
        attendanceCount,
        leaveCount,
        payslipCount,
        documentCount,
        dailyReportCount,
        leadCount,
        assetCount,
      ] = await Promise.all([
        User.find({ organization: oid })
          .select('email role isActive lastLogin lastLoginIp lastLoginUserAgent failedLoginAttempts createdAt')
          .sort({ lastLogin: -1 })
          .setOptions({ skipTenantScope: true })
          .lean(),
        AuditLog.aggregate([
          { $match: { organization: oid } },
          {
            $group: {
              _id: { email: '$userEmail', action: '$action' },
              count: { $sum: 1 },
              lastAt: { $max: '$createdAt' },
            },
          },
        ]).option({ skipTenantScope: true }),
        AuditLog.find({ organization: oid, action: { $nin: authActions } })
          .sort({ createdAt: -1 })
          .limit(35)
          .setOptions({ skipTenantScope: true })
          .lean(),
        AuditLog.find({ organization: oid, action: { $in: authActions } })
          .sort({ createdAt: -1 })
          .limit(35)
          .setOptions({ skipTenantScope: true })
          .lean(),
        AuditLog.find({ organization: oid })
          .sort({ createdAt: -1 })
          .limit(60)
          .setOptions({ skipTenantScope: true })
          .lean(),
        safeCollectionCount('employees', oid),
        safeCollectionCount('attendances', oid),
        safeCollectionCount('leaverequests', oid),
        safeCollectionCount('payslips', oid),
        safeCollectionCount('employeedocuments', oid),
        safeCollectionCount('dailyreports', oid),
        safeCollectionCount('leads', oid),
        safeCollectionCount('assets', oid),
      ]);

      const perUserCounts = new Map();
      let totalLogins = 0;
      let failedLogins = 0;
      let totalChanges = 0;

      for (const row of loginAgg) {
        const email = (row._id?.email || '').toLowerCase();
        const action = row._id?.action || '';
        const count = row.count || 0;
        if (!perUserCounts.has(email)) perUserCounts.set(email, { logins: 0, failed: 0, changes: 0 });
        const entry = perUserCounts.get(email);
        if (action === 'LOGIN') {
          totalLogins += count;
          entry.logins += count;
        } else if (['LOGIN_FAILED', 'LOGIN_DENIED', 'LOGIN_FAILED_LOCKED'].includes(action)) {
          failedLogins += count;
          entry.failed += count;
        } else if (action !== 'LOGOUT') {
          totalChanges += count;
          entry.changes += count;
        }
      }

      const [logins24h, logins7d, logins30d] = await Promise.all([
        AuditLog.countDocuments({ organization: oid, action: 'LOGIN', createdAt: { $gte: dayAgo } }).setOptions({ skipTenantScope: true }),
        AuditLog.countDocuments({ organization: oid, action: 'LOGIN', createdAt: { $gte: weekAgo } }).setOptions({ skipTenantScope: true }),
        AuditLog.countDocuments({ organization: oid, action: 'LOGIN', createdAt: { $gte: monthAgo } }).setOptions({ skipTenantScope: true }),
      ]);

      const userLogins = users.map((u) => {
        const counts = perUserCounts.get((u.email || '').toLowerCase()) || { logins: 0, failed: 0, changes: 0 };
        return {
          ...u,
          loginCount: counts.logins,
          failedCount: counts.failed,
          changesCount: counts.changes,
        };
      });

      const lastActivityAt = timeline[0]?.createdAt || users.find((u) => u.lastLogin)?.lastLogin || null;
      const lastLoginAt = recentLogins.find((l) => l.action === 'LOGIN')?.createdAt || users.find((u) => u.lastLogin)?.lastLogin || null;
      let usageStatus = 'Never Used';
      if (lastActivityAt) {
        const d = new Date(lastActivityAt);
        if (d >= dayAgo) usageStatus = 'Active Today';
        else if (d >= weekAgo) usageStatus = 'Active 7d';
        else usageStatus = 'Idle';
      }

      res.json({
        data: {
          organization: org,
          summary: {
            usageStatus,
            isActivelyUsing: usageStatus === 'Active Today' || usageStatus === 'Active 7d',
            totalLogins,
            logins24h,
            logins7d,
            logins30d,
            failedLogins,
            totalChanges,
            totalUsers: users.length,
            activeUsers: users.filter((u) => u.isActive).length,
            lastLoginAt,
            lastActivityAt,
          },
          moduleUsage: {
            employees: employeesCount,
            attendance: attendanceCount,
            leaves: leaveCount,
            payslips: payslipCount,
            documents: documentCount,
            dailyReports: dailyReportCount,
            leads: leadCount,
            assets: assetCount,
          },
          userLogins,
          recentChanges,
          recentLogins,
          timeline,
        },
      });
    });
  } catch (err) { next(err); }
};

module.exports = {
  getAnalytics,
  listOrganizations,
  createOrganization,
  updateOrganization,
  suspendOrganization,
  enableOrganization,
  resetOrgAdminPassword,
  getPlatformLogs,
  getServerStatus,
  broadcastAnnouncement,
  backupOrganization,
  restoreOrganization,
  toggleMaintenanceMode,
  getPricingCatalog,
  updatePricingCatalog,
  createOffer,
  toggleOffer,
  deleteOffer,
  applyOrgCustomPricing,
  watchOrganization,
};
