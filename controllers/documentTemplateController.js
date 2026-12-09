"use strict";
const fs = require('fs');
const { DocumentTemplate, DOCUMENT_TEMPLATE_CATEGORIES } = require('../models/DocumentTemplate');
const { Employee } = require('../models/Employee');
const { Organization } = require('../models/Organization');
const { SalaryStructure } = require('../models/Payroll');
const { AppError } = require('../middleware/errorHandler');
const { auditService } = require('../services/auditService');
const { buildPlaceholderMap, interpolatePlaceholders, renderDocumentPdf } = require('../services/documentTemplateService');

const STARTER_TEMPLATES = [
  {
    name: 'Standard Appointment Letter',
    category: 'APPOINTMENT_LETTER',
    headerTitle: 'LETTER OF APPOINTMENT',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\nRef: {{company_name}}/HR/APPT/{{employee_code}}\n\nTo,\n{{employee_name}}\nEmployee Code: {{employee_code}}\n\nSubject: Appointment for the Position of {{designation}}\n\nDear {{employee_name}},\n\nFurther to your acceptance of our employment offer, {{company_name}} is pleased to confirm your appointment as {{designation}} in the {{department}} department, effective {{joining_date}}.\n\n1. Compensation & Benefits\nYour gross compensation shall be {{salary}}, subject to statutory deductions (PF, Professional Tax, and Income Tax/TDS) as applicable under prevailing laws.\n\n2. Place of Posting & Reporting\nYour primary work location will be {{work_location}}, and you will report to {{manager_name}}. The Company reserves the right to transfer or assign you to any other office or affiliate based on operational requirements.\n\n3. Probation & Notice Period\nYou will undergo a probation period of six (6) months from the date of joining. Post confirmation, either party may terminate this employment by serving sixty (60) days' written notice or compensation in lieu thereof.\n\n4. Confidentiality & Code of Conduct\nYou shall maintain strict confidentiality regarding proprietary information, client data, and trade secrets of {{company_name}}, and adhere to all policies in the Employee Handbook.\n\nPlease sign and return the duplicate copy of this letter as confirmation of your acceptance.\n\nFor {{company_name}},`,
  },
  {
    name: 'Standard Offer Letter',
    category: 'OFFER_LETTER',
    headerTitle: 'OFFER OF EMPLOYMENT',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTo,\n{{employee_name}}\n\nSubject: Formal Offer of Employment — {{designation}}\n\nDear {{employee_name}},\n\nFollowing our recent discussions, {{company_name}} is pleased to extend an offer of employment for the position of {{designation}} within our {{department}} division.\n\nKey Terms of Offer:\n• Date of Joining: {{joining_date}}\n• Work Location: {{work_location}}\n• Reporting Manager: {{manager_name}}\n• Total Compensation: {{salary}}\n\nThis offer is contingent upon satisfactory verification of your academic credentials, prior employment records, and submission of mandatory statutory documents on or before your joining date.\n\nKindly confirm your acceptance by signing and returning this letter within five (5) business days.\n\nFor {{company_name}},`,
  },
  {
    name: 'Experience Certificate',
    category: 'EXPERIENCE_LETTER',
    headerTitle: 'EXPERIENCE CERTIFICATE',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTO WHOMSOEVER IT MAY CONCERN\n\nThis is to certify that {{employee_name}} (Employee Code: {{employee_code}}) was employed with {{company_name}} from {{joining_date}} until {{current_date}}, holding the designation of {{designation}} in the {{department}} department at {{work_location}}.\n\nDuring the course of their tenure with us, {{employee_name}} demonstrated strong professional integrity, technical competence, and diligence in fulfilling assigned responsibilities.\n\nWe extend our best wishes for their continued professional success.\n\nFor {{company_name}},`,
  },
  {
    name: 'Promotion & Compensation Revision Letter',
    category: 'PROMOTION_LETTER',
    headerTitle: 'LETTER OF PROMOTION',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTo,\n{{employee_name}}\nEmployee Code: {{employee_code}}\nDepartment: {{department}}\n\nSubject: Promotion and Compensation Revision\n\nDear {{employee_name}},\n\nIn recognition of your consistent performance, leadership, and contributions to {{company_name}}, Management is pleased to promote you to the role of {{designation}}, effective {{current_date}}.\n\nYour revised gross compensation shall be {{salary}}, with all other terms and conditions of your original appointment remaining unchanged. You will continue to report to {{manager_name}} at {{work_location}}.\n\nWe appreciate your commitment and look forward to your continued leadership.\n\nFor {{company_name}},`,
  },
  {
    name: 'Relieving Letter',
    category: 'RELIEVING_LETTER',
    headerTitle: 'RELIEVING CERTIFICATE',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTo,\n{{employee_name}}\nEmployee Code: {{employee_code}}\n\nSubject: Acceptance of Resignation and Relieving Letter\n\nDear {{employee_name}},\n\nWith reference to your resignation, we confirm that you have been formally relieved from your duties as {{designation}} in the {{department}} department at {{company_name}}, effective close of business on {{current_date}}.\n\nYou have completed all handover formalities, and your full and final settlement has been processed as per Company policy.\n\nWe thank you for your service and wish you success in your future endeavors.\n\nFor {{company_name}},`,
  },
  {
    name: 'Salary & Employment Certificate',
    category: 'SALARY_CERTIFICATE',
    headerTitle: 'SALARY CERTIFICATE',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTO WHOMSOEVER IT MAY CONCERN\n\nThis is to certify that {{employee_name}} (Employee Code: {{employee_code}}) is a confirmed full-time employee of {{company_name}}, serving as {{designation}} in the {{department}} department since {{joining_date}}.\n\nTheir current gross compensation is {{salary}}, payable via bank transfer after applicable statutory deductions.\n\nThis certificate is issued upon the employee's request solely for official verification purposes and carries no financial liability on the Company.\n\nFor {{company_name}},`,
  },
  {
    name: 'Internship Offer Letter',
    category: 'INTERNSHIP_LETTER',
    headerTitle: 'INTERNSHIP OFFER LETTER',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\n\nTo,\n{{employee_name}}\n\nSubject: Offer of Internship — {{department}}\n\nDear {{employee_name}},\n\n{{company_name}} is pleased to offer you an internship in the {{department}} department as {{designation}}, commencing {{joining_date}} at {{work_location}} under the supervision of {{manager_name}}.\n\nStipend: {{salary}}\n\nDuring this internship, you will abide by the Company's confidentiality, information security, and workplace conduct standards. Successful completion does not automatically constitute an offer of full-time employment.\n\nFor {{company_name}},`,
  },
  {
    name: 'Formal Disciplinary Warning Letter',
    category: 'WARNING_LETTER',
    headerTitle: 'FORMAL WARNING NOTICE',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\nCONFIDENTIAL\n\nTo,\n{{employee_name}}\nEmployee Code: {{employee_code}}\nDesignation: {{designation}} ({{department}})\n\nSubject: Formal Written Warning\n\nDear {{employee_name}},\n\nThis notice serves as a formal written warning regarding non-compliance with Company standards and expectations, as discussed with {{manager_name}}.\n\nYou are required to demonstrate immediate and sustained corrective improvement within thirty (30) days from the date of this notice. Failure to meet expected standards may result in further disciplinary action, up to and including termination of employment.\n\nA copy of this notice will be placed in your personnel file.\n\nFor {{company_name}},`,
  },
  {
    name: 'Employment Termination Notice',
    category: 'TERMINATION_LETTER',
    headerTitle: 'NOTICE OF TERMINATION',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Date: {{current_date}}\nCONFIDENTIAL\n\nTo,\n{{employee_name}}\nEmployee Code: {{employee_code}}\nDesignation: {{designation}} ({{department}})\n\nSubject: Termination of Employment\n\nDear {{employee_name}},\n\nThis letter serves as formal notice that your employment with {{company_name}} as {{designation}} stands terminated effective {{current_date}}, in accordance with the terms of your Appointment Letter and Company policy.\n\nYou are required to return all Company property, access credentials, and confidential materials immediately. Your final dues will be settled following completion of clearance formalities.\n\nFor {{company_name}},`,
  },
  {
    name: 'Employee Non-Disclosure Agreement (NDA)',
    category: 'NDA',
    headerTitle: 'NON-DISCLOSURE AGREEMENT',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Effective Date: {{current_date}}\n\nThis Non-Disclosure Agreement ("Agreement") is entered into between {{company_name}} ("Company") and {{employee_name}} (Employee Code: {{employee_code}}, Designation: {{designation}}) ("Employee").\n\n1. Confidential Information\n"Confidential Information" includes all proprietary software, source code, business plans, financial records, client lists, and operational processes disclosed during employment.\n\n2. Obligations of Confidentiality\nEmployee agrees not to disclose, copy, or utilize Confidential Information for personal gain or third-party benefit during employment and for a period of three (3) years following separation.\n\n3. Return of Materials\nUpon separation, Employee shall promptly return all documents, devices, and digital assets belonging to {{company_name}}.\n\nAccepted and Agreed:`,
  },
  {
    name: 'Corporate HR & Workplace Policy Document',
    category: 'POLICY_DOCUMENT',
    headerTitle: 'CORPORATE POLICY DOCUMENT',
    status: 'PUBLISHED',
    isDefault: true,
    bodyContent: `Effective Date: {{current_date}}\nIssued By: {{company_name}} — Human Resources ({{hr_email}})\n\n1. Purpose & Scope\nThis policy establishes uniform standards of workplace conduct, attendance, data security, and ethical governance applicable to all personnel of {{company_name}} across {{work_location}} and remote locations.\n\n2. Working Hours & Attendance\nEmployees are expected to adhere to standard organizational working hours and record daily attendance accurately through the HRMS portal.\n\n3. Information Security & Compliance\nAll corporate devices, credentials, and client data must be protected in accordance with enterprise security controls. Violations may attract disciplinary action.\n\nFor queries, contact {{hr_email}}.`,
  },
];

async function ensureStarterDocTemplates(orgId, userId) {
  const existing = await DocumentTemplate.find({ status: { $ne: 'ARCHIVED' } }).lean();
  const byCategory = new Map(existing.map((t) => [t.category, t]));
  const toInsert = [];
  for (const starter of STARTER_TEMPLATES) {
    const found = byCategory.get(starter.category);
    if (!found) {
      toInsert.push({ ...starter, organization: orgId, createdBy: userId, updatedBy: userId });
    } else if (found.version === 1 && found.bodyContent && found.bodyContent.length < 520) {
      await DocumentTemplate.updateOne(
        { _id: found._id },
        { $set: { name: starter.name, headerTitle: starter.headerTitle, bodyContent: starter.bodyContent } }
      );
    }
  }
  if (toInsert.length > 0) {
    await DocumentTemplate.insertMany(toInsert);
  }
}

const listTemplates = async (req, res, next) => {
  try {
    await ensureStarterDocTemplates(req.organizationId, req.user?.userId);
    const filter = { status: { $ne: 'ARCHIVED' } };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.status) filter.status = req.query.status;
    const templates = await DocumentTemplate.find(filter).sort({ category: 1, updatedAt: -1 }).lean();
    res.json({ data: templates, meta: { categories: DOCUMENT_TEMPLATE_CATEGORIES } });
  } catch (err) { next(err); }
};

const createTemplate = async (req, res, next) => {
  try {
    const { name, category, description, headerTitle, bodyContent, footerText, primaryColor, showLogo, showSignature, signerName, signerTitle, letterheadHeaderUrl, letterheadFooterUrl, status, isDefault } = req.body || {};
    if (!name || !category || !bodyContent) {
      throw new AppError('Name, category, and body content are required', 400, 'VALIDATION_ERROR');
    }
    if (isDefault) {
      await DocumentTemplate.updateMany({ category, isDefault: true }, { $set: { isDefault: false } });
    }
    const tpl = await DocumentTemplate.create({
      name: String(name).trim(),
      category,
      description: description || '',
      headerTitle: headerTitle || name,
      bodyContent,
      footerText: footerText || '',
      primaryColor: primaryColor || '#1e3a8a',
      showLogo: showLogo !== false,
      showSignature: showSignature !== false,
      signerName: signerName || 'Human Resources',
      signerTitle: signerTitle || 'Authorised Signatory',
      letterheadHeaderUrl: letterheadHeaderUrl || '',
      letterheadFooterUrl: letterheadFooterUrl || '',
      status: status || 'DRAFT',
      isDefault: Boolean(isDefault),
      createdBy: req.user.userId,
      updatedBy: req.user.userId,
    });
    if (category === 'APPOINTMENT_LETTER' && req.organizationId) {
      await Organization.updateOne({ _id: req.organizationId }, { $set: { customAppointmentTemplateConfigured: true } });
    }
    await auditService.log(req, {
      action: 'DOCUMENT_TEMPLATE_CREATED',
      module: 'DOCUMENTS',
      recordId: tpl._id.toString(),
      recordLabel: `${tpl.name} (${tpl.category})`,
    });
    res.status(201).json({ data: tpl });
  } catch (err) { next(err); }
};

const updateTemplate = async (req, res, next) => {
  try {
    const tpl = await DocumentTemplate.findById(req.params.id);
    if (!tpl) throw new AppError('Document template not found', 404, 'NOT_FOUND');
    const fields = ['name', 'category', 'description', 'headerTitle', 'bodyContent', 'footerText', 'primaryColor', 'showLogo', 'showSignature', 'signerName', 'signerTitle', 'letterheadHeaderUrl', 'letterheadFooterUrl', 'status', 'isDefault'];
    for (const f of fields) {
      if (req.body[f] !== undefined) tpl[f] = req.body[f];
    }
    if (req.body.isDefault) {
      await DocumentTemplate.updateMany({ _id: { $ne: tpl._id }, category: tpl.category, isDefault: true }, { $set: { isDefault: false } });
    }
    tpl.version = (tpl.version || 1) + 1;
    tpl.updatedBy = req.user.userId;
    await tpl.save();
    if (tpl.category === 'APPOINTMENT_LETTER' && req.organizationId) {
      await Organization.updateOne({ _id: req.organizationId }, { $set: { customAppointmentTemplateConfigured: true } });
    }
    await auditService.log(req, {
      action: 'DOCUMENT_TEMPLATE_UPDATED',
      module: 'DOCUMENTS',
      recordId: tpl._id.toString(),
      recordLabel: `${tpl.name} (v${tpl.version})`,
    });
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const publishTemplate = async (req, res, next) => {
  try {
    const tpl = await DocumentTemplate.findByIdAndUpdate(
      req.params.id,
      { $set: { status: 'PUBLISHED', updatedBy: req.user.userId } },
      { new: true }
    );
    if (!tpl) throw new AppError('Document template not found', 404, 'NOT_FOUND');
    await auditService.log(req, {
      action: 'DOCUMENT_TEMPLATE_PUBLISHED',
      module: 'DOCUMENTS',
      recordId: tpl._id.toString(),
      recordLabel: tpl.name,
    });
    res.json({ data: tpl });
  } catch (err) { next(err); }
};

const deleteTemplate = async (req, res, next) => {
  try {
    const tpl = await DocumentTemplate.findByIdAndUpdate(
      req.params.id,
      { $set: { status: 'ARCHIVED', isDefault: false } },
      { new: true }
    );
    if (!tpl) throw new AppError('Document template not found', 404, 'NOT_FOUND');
    res.json({ message: 'Template archived' });
  } catch (err) { next(err); }
};

const uploadTemplateFile = async (req, res, next) => {
  try {
    if (!req.file) throw new AppError('No template file uploaded', 400, 'NO_FILE');
    const rawText = req.file.buffer
      ? req.file.buffer.toString('utf8')
      : fs.readFileSync(req.file.path, 'utf8');
    if (req.file.path) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.json({
      data: {
        filename: req.file.originalname,
        content: rawText.slice(0, 50000),
      },
    });
  } catch (err) { next(err); }
};

const previewTemplate = async (req, res, next) => {
  try {
    const { templateId, employeeId, headerTitle, bodyContent, footerText, customVars } = req.body || {};
    const org = req.organizationId ? await Organization.findById(req.organizationId).lean() : {};
    const emp = employeeId
      ? await Employee.findById(employeeId).populate('manager', 'fullName').lean()
      : { fullName: 'Aarav Sharma', employeeCode: 'EMP-001', designation: 'Senior Engineer', department: 'Engineering', dateOfJoining: new Date('2025-04-01'), workLocation: org?.address || 'Bengaluru HQ' };
    const salary = employeeId
      ? await SalaryStructure.findOne({ employee: employeeId, isActive: true }).lean()
      : { grossSalary: 75000 };
    const tpl = templateId ? await DocumentTemplate.findById(templateId).lean() : { headerTitle, bodyContent, footerText };
    const map = buildPlaceholderMap(emp || {}, org || {}, salary, customVars || {});
    res.json({
      data: {
        headerTitle: interpolatePlaceholders(headerTitle ?? tpl?.headerTitle ?? '', map),
        bodyContent: interpolatePlaceholders(bodyContent ?? tpl?.bodyContent ?? '', map),
        footerText: interpolatePlaceholders(footerText ?? tpl?.footerText ?? '', map),
        placeholders: map,
      },
    });
  } catch (err) { next(err); }
};

const generatePdf = async (req, res, next) => {
  try {
    const { employeeId, customVars, overrideTemplate } = req.body || {};
    const tpl = overrideTemplate || await DocumentTemplate.findById(req.params.id).lean();
    if (!tpl) throw new AppError('Document template not found', 404, 'NOT_FOUND');

    const org = req.organizationId ? await Organization.findById(req.organizationId).lean() : {};
    const emp = employeeId
      ? await Employee.findById(employeeId).populate('manager', 'fullName').lean()
      : { fullName: 'Aarav Sharma', employeeCode: 'EMP-001', designation: 'Senior Engineer', department: 'Engineering', dateOfJoining: new Date('2025-04-01'), workLocation: org?.address || 'Bengaluru HQ' };
    const salary = employeeId
      ? await SalaryStructure.findOne({ employee: employeeId, isActive: true }).lean()
      : { grossSalary: 75000 };

    const buffer = await renderDocumentPdf(tpl, emp || {}, org || {}, salary, customVars || {});
    await auditService.log(req, {
      action: 'DOCUMENT_DOWNLOADED',
      module: 'DOCUMENTS',
      recordId: req.params.id,
      recordLabel: `${tpl.name} — ${emp?.fullName || 'Preview'}`,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${(tpl.category || 'document').toLowerCase()}.pdf"`);
    res.send(buffer);
  } catch (err) { next(err); }
};

module.exports = {
  listTemplates,
  createTemplate,
  updateTemplate,
  publishTemplate,
  deleteTemplate,
  uploadTemplateFile,
  previewTemplate,
  generatePdf,
};
