"use strict";
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { Organization } = require('../models/Organization');
const { OrgSettings } = require('../models/OrgSettings');
const { PayslipTemplate } = require('../models/PayslipTemplate');
const { User } = require('../models/User');
const { runWithoutTenant } = require('../middleware/tenant');

const TENANT_COLLECTIONS = [
  'employees',
  'attendances',
  'attendancerequests',
  'leavetypes',
  'leavebalances',
  'leaverequests',
  'holidays',
  'salarystructures',
  'payslips',
  'compensationrequests',
  'employeedocuments',
  'identitydocuments',
  'notifications',
  'auditlogs',
  'policies',
  'policyacknowledgements',
  'announcements',
  'announcementreads',
  'assets',
  'assetassignments',
  'assetcounters',
  'assetevents',
  'onboardingtasks',
  'offboardingtasks',
  'dailyreports',
  'leads',
  'performancereviews',
  'shifts',
  'trainings',
  'trainingassignments',
  'appointmentletters',
  'employeeeditrequests',
  'exitrequests',
  'remoteworkapprovals',
  'orgsettings',
  'paysliptemplates',
];

const LEGACY_SINGLE_UNIQUE_INDEXES = [
  { collection: 'employees', index: 'employeeCode_1' },
  { collection: 'employees', index: 'officialEmail_1' },
  { collection: 'leavetypes', index: 'code_1' },
  { collection: 'orgsettings', index: 'singletonKey_1' },
  { collection: 'shifts', index: 'name_1' },
  { collection: 'assets', index: 'assetCode_1' },
  { collection: 'assetcounters', index: 'prefix_1' },
];

async function dropLegacyUniqueIndexes(db) {
  for (const { collection, index } of LEGACY_SINGLE_UNIQUE_INDEXES) {
    try {
      const col = db.collection(collection);
      const indexes = await col.indexes();
      if (indexes.some((idx) => idx.name === index)) {
        await col.dropIndex(index);
        console.log(`[tenant-migration] Dropped legacy index ${collection}.${index}`);
      }
    } catch (_) {
      // Collection may not exist yet; ignore cleanly
    }
  }
}

async function ensureDefaultPayslipTemplate(org) {
  const existing = await PayslipTemplate.findOne({ organization: org._id }).setOptions({ skipTenantScope: true }).lean();
  if (existing) return existing;
  return PayslipTemplate.create({
    organization: org._id,
    name: `${org.companyName} — Standard Corporate`,
    description: 'Default multi-tenant payslip template with company branding, QR verification, and digital signature.',
    isDefault: true,
    isActive: true,
    version: 1,
    pageConfig: {
      layoutMode: 'CLASSIC_ORIGINAL',
      primaryColor: org.branding?.primaryColor || org.brandColor || '#1c15bf',
      secondaryColor: org.branding?.secondaryColor || '#475569',
      accentColor: '#eff6ff',
      companyNameOverride: org.companyName,
      companyAddressOverride: org.address || '',
      logoUrl: org.branding?.companyLogo || org.companyLogo || '',
      qrCode: { enabled: true, position: 'LEFT', includeFields: ['payrollId', 'employeeCode', 'period', 'netPay'] },
      digitalSignature: {
        enabled: true,
        label: 'Authorised Signatory',
        signerName: '',
        signerTitle: 'HR / Finance Department',
        imageUrl: '',
      },
    },
  });
}

async function runTenantBootstrapMigration() {
  return runWithoutTenant(async () => {
    const db = mongoose.connection.db;
    if (!db) return null;

    // Ensure primary platform owner account always holds MASTER_ADMIN access
    // (runs before collection-creating steps so Atlas collection limits cannot block it).
    try {
      await db.collection('users').updateOne(
        { email: 'moqsood@launcherdesk.com', role: { $ne: 'MASTER_ADMIN' } },
        { $set: { role: 'MASTER_ADMIN', organization: null } }
      );
    } catch (err) {
      console.warn('[tenant-migration] Could not promote moqsood@launcherdesk.com to MASTER_ADMIN:', err.message);
    }

    await dropLegacyUniqueIndexes(db);

    // If `organizations` does not exist yet (e.g. Atlas M0 500-collection cap),
    // reclaim slots from empty (0-doc) unused collections in this database.
    try {
      const hasOrgs = await db.listCollections({ name: 'organizations' }).hasNext();
      if (!hasOrgs) {
        const existingCols = await db.listCollections({}, { nameOnly: true }).toArray();
        const existingNames = new Set(existingCols.map((c) => c.name));
        for (const colName of TENANT_COLLECTIONS) {
          if (!existingNames.has(colName)) continue;
          const cnt = await db.collection(colName).estimatedDocumentCount();
          if (cnt === 0) {
            await db.dropCollection(colName);
            console.log(`[tenant-migration] Dropped empty collection ${colName} to free Atlas collection slot.`);
          }
        }
      }
    } catch (err) {
      console.warn('[tenant-migration] Empty-collection cleanup skipped:', err.message);
    }

    // 1. Ensure primary default organization exists
    let defaultOrg = await Organization.findOne({ organizationId: 'ORG-DUTYLAUNCH' });
    if (!defaultOrg) {
      defaultOrg = await Organization.findOne({}).sort({ createdAt: 1 });
    }

    if (!defaultOrg) {
      const existingSettings = await db.collection('orgsettings').findOne({});
      const companyName = existingSettings?.organization?.companyName || 'DutyLaunch Solutions Private Limited';
      const address = existingSettings?.organization?.address || 'Bengaluru, Karnataka, India';
      const hrEmail = existingSettings?.organization?.contactEmail || 'hr@launcherdesk.com';
      const contactPhone = existingSettings?.organization?.contactPhone || '';

      defaultOrg = await Organization.create({
        organizationId: 'ORG-DUTYLAUNCH',
        companyName,
        brandColor: '#4f46e5',
        hrEmail,
        contactPhone,
        address,
        country: 'India',
        timezone: process.env.TZ || 'Asia/Kolkata',
        currency: { code: 'INR', symbol: 'Rs.' },
        workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        workingHours: {
          start: existingSettings?.attendance?.workStartTime || '09:30',
          end: existingSettings?.attendance?.workEndTime || '18:30',
          breakDurationMinutes: existingSettings?.attendance?.breakDurationMinutes ?? 60,
        },
        status: 'ACTIVE',
        subscriptionStatus: 'ENTERPRISE',
        plan: 'ENTERPRISE',
        branding: {
          companyName,
          portalTitle: `${companyName} — HRMS`,
          primaryColor: '#4f46e5',
          secondaryColor: '#0f172a',
          accentColor: '#06b6d4',
          fontFamily: 'Inter',
          themeMode: 'light',
          dashboardWelcomeBanner: {
            enabled: true,
            title: `Welcome to ${companyName}`,
            subtitle: 'Manage your workforce, attendance, leave, and payroll effortlessly.',
            backgroundImage: '',
          },
          emailSignature: `Warm regards,\n${companyName} HR Team`,
          emailTemplates: {
            headerBgColor: '#1e293b',
            buttonColor: '#2563eb',
            footerNote: `${companyName} · Automated HRMS Notification`,
            greetingPrefix: 'Dear',
          },
        },
      });
      console.log(`[tenant-migration] Created default organization: ${defaultOrg.organizationId} (${defaultOrg._id})`);
    }

    // 2. Backfill `organization` on any legacy documents lacking it
    const orgOid = defaultOrg._id;
    let totalBackfilled = 0;

    // Non-MASTER_ADMIN users without an organization
    const userRes = await db.collection('users').updateMany(
      { role: { $ne: 'MASTER_ADMIN' }, $or: [{ organization: { $exists: false } }, { organization: null }] },
      { $set: { organization: orgOid } }
    );
    totalBackfilled += userRes.modifiedCount || 0;

    for (const colName of TENANT_COLLECTIONS) {
      try {
        const res = await db.collection(colName).updateMany(
          { $or: [{ organization: { $exists: false } }, { organization: null }] },
          { $set: { organization: orgOid } }
        );
        totalBackfilled += res.modifiedCount || 0;
      } catch (_) {
        // Collection may not exist yet
      }
    }

    if (totalBackfilled > 0) {
      console.log(`[tenant-migration] Backfilled organization on ${totalBackfilled} legacy records.`);
    }

    // 3. Update employeeCount on defaultOrg
    const empCount = await db.collection('employees').countDocuments({ organization: orgOid, isArchived: { $ne: true } });
    if (defaultOrg.employeeCount !== empCount) {
      await Organization.updateOne({ _id: orgOid }, { $set: { employeeCount: empCount } });
    }

    // 4. Ensure default payslip template exists for every org
    const allOrgs = await Organization.find({});
    for (const org of allOrgs) {
      try {
        await ensureDefaultPayslipTemplate(org);
      } catch (err) {
        console.warn(`[tenant-migration] Skipping default payslip template for ${org.companyName}:`, err.message);
      }
    }

    // 5. Ensure at least one MASTER_ADMIN account exists for platform administration
    try {
      const existingMaster = await User.findOne({ role: 'MASTER_ADMIN' }).setOptions({ skipTenantScope: true }).lean();
      if (!existingMaster) {
        const masterEmail = (process.env.MASTER_ADMIN_EMAIL || 'masteradmin@dutylaunch.com').toLowerCase();
        const masterPassword = process.env.MASTER_ADMIN_PASSWORD || 'MasterAdmin@123456';
        const emailClash = await User.findOne({ email: masterEmail }).setOptions({ skipTenantScope: true }).lean();
        if (!emailClash) {
          const hash = await bcrypt.hash(masterPassword, 12);
          await User.create({
            email: masterEmail,
            password: hash,
            role: 'MASTER_ADMIN',
            organization: null,
            isActive: true,
          });
          console.log(`[tenant-migration] Provisioned MASTER_ADMIN account: ${masterEmail}`);
        }
      }
    } catch (err) {
      console.warn('[tenant-migration] Skipping MASTER_ADMIN provisioning:', err.message);
    }

    return defaultOrg;
  });
}

module.exports = {
  runTenantBootstrapMigration,
  ensureDefaultPayslipTemplate,
  TENANT_COLLECTIONS,
};
