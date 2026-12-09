"use strict";
const { PayslipTemplate } = require('../models/PayslipTemplate');
const { Organization } = require('../models/Organization');
const { AppError } = require('../middleware/errorHandler');
const { auditService } = require('../services/auditService');
const { pdfService } = require('../services/pdfService');
const { ensureDefaultPayslipTemplate } = require('../services/tenantMigrationService');

const SAMPLE_EMPLOYEE = {
  employeeCode: 'EMP-001',
  firstName: 'Aarav',
  lastName: 'Sharma',
  fullName: 'Aarav Sharma',
  designation: 'Senior Software Engineer',
  department: 'Engineering',
  dateOfJoining: new Date('2025-04-01'),
  bankName: 'HDFC Bank',
  accountNumber: '501004829104',
  ifscCode: 'HDFC0001234',
  panNumber: 'ABCDE1234F',
  uan: '101234567890',
  pfNumber: 'KA/BLR/0012345/000/0000123',
};

const SAMPLE_PAYSLIP = {
  month: new Date().getMonth() + 1,
  year: new Date().getFullYear(),
  payrollId: 'PAY-PREVIEW-001',
  payableDays: 30,
  totalWorkingDays: 30,
  paidDays: 30,
  lop: 0,
  basic: 45000,
  hra: 18000,
  da: 4500,
  specialAllowance: 12500,
  bonus: 5000,
  travelAllowance: 2500,
  medicalAllowance: 1250,
  totalEarnings: 88750,
  pf: 1800,
  esi: 0,
  tds: 4200,
  professionalTax: 200,
  totalDeductions: 6200,
  netPay: 82550,
  employerPf: 1800,
};

const listTemplates = async (req, res, next) => {
  try {
    let templates = await PayslipTemplate.find({ isActive: true }).sort({ isDefault: -1, updatedAt: -1 }).lean();
    if (templates.length === 0 && req.organizationId) {
      const org = await Organization.findById(req.organizationId).lean();
      if (org) {
        const created = await ensureDefaultPayslipTemplate(org);
        templates = [created.toObject ? created.toObject() : created];
      }
    }
    res.json({ data: templates });
  } catch (err) { next(err); }
};

const getTemplate = async (req, res, next) => {
  try {
    const tpl = await PayslipTemplate.findById(req.params.id).lean();
    if (!tpl) throw new AppError('Payslip template not found', 404, 'NOT_FOUND');
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const createTemplate = async (req, res, next) => {
  try {
    const { name, description, isDefault, pageConfig, blocks, note } = req.body || {};
    if (!name || !String(name).trim()) {
      throw new AppError('Template name is required', 400, 'VALIDATION_ERROR');
    }
    if (isDefault) {
      await PayslipTemplate.updateMany({ isDefault: true }, { $set: { isDefault: false } });
    }
    const tpl = await PayslipTemplate.create({
      name: String(name).trim(),
      description: description || '',
      isDefault: Boolean(isDefault),
      isActive: true,
      version: 1,
      ...(pageConfig ? { pageConfig } : {}),
      ...(Array.isArray(blocks) ? { blocks } : {}),
      createdBy: req.user.userId,
      updatedBy: req.user.userId,
    });
    tpl.versions.push({
      version: 1,
      note: note || 'Initial version',
      pageConfig: tpl.pageConfig,
      blocks: tpl.blocks,
      savedBy: req.user.userId,
      savedByEmail: req.user.email,
      savedAt: new Date(),
    });
    await tpl.save();

    await auditService.log(req, {
      action: 'PAYSLIP_TEMPLATE_CREATED',
      module: 'PAYROLL',
      recordId: tpl._id.toString(),
      recordLabel: tpl.name,
    });
    res.status(201).json({ data: tpl });
  } catch (err) { next(err); }
};

const updateTemplate = async (req, res, next) => {
  try {
    const tpl = await PayslipTemplate.findById(req.params.id);
    if (!tpl) throw new AppError('Payslip template not found', 404, 'NOT_FOUND');

    const { name, description, isDefault, pageConfig, blocks, note } = req.body || {};
    if (isDefault) {
      await PayslipTemplate.updateMany({ _id: { $ne: tpl._id }, isDefault: true }, { $set: { isDefault: false } });
      tpl.isDefault = true;
    }
    if (name !== undefined) tpl.name = String(name).trim();
    if (description !== undefined) tpl.description = description;
    if (pageConfig !== undefined) tpl.pageConfig = { ...(tpl.pageConfig?.toObject?.() || tpl.pageConfig || {}), ...pageConfig };
    if (Array.isArray(blocks)) tpl.blocks = blocks;

    tpl.version = (tpl.version || 1) + 1;
    tpl.updatedBy = req.user.userId;
    tpl.versions.push({
      version: tpl.version,
      note: note || `Updated v${tpl.version}`,
      pageConfig: tpl.pageConfig,
      blocks: tpl.blocks,
      savedBy: req.user.userId,
      savedByEmail: req.user.email,
      savedAt: new Date(),
    });
    if (tpl.versions.length > 25) {
      tpl.versions = tpl.versions.slice(-25);
    }
    await tpl.save();

    await auditService.log(req, {
      action: 'PAYSLIP_TEMPLATE_UPDATED',
      module: 'PAYROLL',
      recordId: tpl._id.toString(),
      recordLabel: `${tpl.name} (v${tpl.version})`,
    });
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const setDefaultTemplate = async (req, res, next) => {
  try {
    const tpl = await PayslipTemplate.findById(req.params.id);
    if (!tpl) throw new AppError('Payslip template not found', 404, 'NOT_FOUND');
    await PayslipTemplate.updateMany({ isDefault: true }, { $set: { isDefault: false } });
    tpl.isDefault = true;
    tpl.updatedBy = req.user.userId;
    await tpl.save();
    await auditService.log(req, {
      action: 'PAYSLIP_TEMPLATE_DEFAULT_SET',
      module: 'PAYROLL',
      recordId: tpl._id.toString(),
      recordLabel: tpl.name,
    });
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const restoreVersion = async (req, res, next) => {
  try {
    const versionNum = Number(req.body?.version);
    const tpl = await PayslipTemplate.findById(req.params.id);
    if (!tpl) throw new AppError('Payslip template not found', 404, 'NOT_FOUND');

    const snapshot = (tpl.versions || []).find((v) => v.version === versionNum);
    if (!snapshot) throw new AppError(`Version ${versionNum} not found`, 404, 'VERSION_NOT_FOUND');

    tpl.pageConfig = snapshot.pageConfig;
    tpl.blocks = snapshot.blocks;
    tpl.version = (tpl.version || 1) + 1;
    tpl.updatedBy = req.user.userId;
    tpl.versions.push({
      version: tpl.version,
      note: `Restored from v${versionNum}`,
      pageConfig: tpl.pageConfig,
      blocks: tpl.blocks,
      savedBy: req.user.userId,
      savedByEmail: req.user.email,
      savedAt: new Date(),
    });
    await tpl.save();

    await auditService.log(req, {
      action: 'PAYSLIP_TEMPLATE_RESTORED',
      module: 'PAYROLL',
      recordId: tpl._id.toString(),
      recordLabel: `${tpl.name} (restored v${versionNum} -> v${tpl.version})`,
    });
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const deleteTemplate = async (req, res, next) => {
  try {
    const tpl = await PayslipTemplate.findById(req.params.id);
    if (!tpl) throw new AppError('Payslip template not found', 404, 'NOT_FOUND');
    if (tpl.isDefault) {
      throw new AppError('Cannot delete the active default payslip template. Set another template as default first.', 400, 'CANNOT_DELETE_DEFAULT');
    }
    tpl.isActive = false;
    await tpl.save();
    res.json({ message: 'Template deleted' });
  } catch (err) { next(err); }
};

const previewTemplatePdf = async (req, res, next) => {
  try {
    let tplOverride = null;
    if (req.body && (req.body.pageConfig || req.body.blocks)) {
      tplOverride = {
        pageConfig: req.body.pageConfig,
        blocks: req.body.blocks,
      };
    } else if (req.params.id && req.params.id !== 'live') {
      tplOverride = await PayslipTemplate.findById(req.params.id).lean();
    }

    const org = req.organizationId
      ? await Organization.findById(req.organizationId).lean()
      : null;

    const buffer = await pdfService.generatePayslip(
      { ...SAMPLE_PAYSLIP, organization: req.organizationId },
      { ...SAMPLE_EMPLOYEE, organization: req.organizationId },
      {},
      org || {},
      tplOverride
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="payslip-template-preview.pdf"');
    res.send(buffer);
  } catch (err) { next(err); }
};

module.exports = {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  setDefaultTemplate,
  restoreVersion,
  deleteTemplate,
  previewTemplatePdf,
};
