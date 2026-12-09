"use strict";
const mongoose = require('mongoose');

const blockSchema = new mongoose.Schema({
  id: { type: String, required: true },
  type: {
    type: String,
    enum: [
      'HEADER',
      'WATERMARK',
      'EMPLOYEE_DETAILS',
      'SALARY_TABLE',
      'NET_PAY_SUMMARY',
      'BANK_STATUTORY',
      'QR_SIGNATURE_STAMP',
      'TERMS_FOOTER',
      'CUSTOM_TEXT',
    ],
    required: true,
  },
  label: { type: String, default: '' },
  enabled: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
  config: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { _id: false });

const versionSnapshotSchema = new mongoose.Schema({
  version: { type: Number, required: true },
  note: { type: String, default: '' },
  pageConfig: { type: mongoose.Schema.Types.Mixed, required: true },
  blocks: { type: [mongoose.Schema.Types.Mixed], required: true },
  savedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  savedByEmail: { type: String, default: '' },
  savedAt: { type: Date, default: Date.now },
}, { _id: false });

const payslipTemplateSchema = new mongoose.Schema({
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
  name: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  isDefault: { type: Boolean, default: false, index: true },
  isActive: { type: Boolean, default: true },
  version: { type: Number, default: 1 },
  pageConfig: {
    layoutMode: { type: String, enum: ['CLASSIC_ORIGINAL', 'MODERN_BLOCKS'], default: 'CLASSIC_ORIGINAL' },
    pageSize: { type: String, enum: ['A4', 'LETTER'], default: 'A4' },
    margins: {
      top: { type: Number, default: 36 },
      right: { type: Number, default: 36 },
      bottom: { type: Number, default: 36 },
      left: { type: Number, default: 36 },
    },
    fontFamily: { type: String, enum: ['Helvetica', 'Times-Roman', 'Courier'], default: 'Helvetica' },
    primaryColor: { type: String, default: '#1e3a8a' },
    secondaryColor: { type: String, default: '#475569' },
    accentColor: { type: String, default: '#eff6ff' },
    tableLayout: { type: String, enum: ['SPLIT_EARNINGS_DEDUCTIONS', 'UNIFIED_STACKED', 'COMPACT_GRID'], default: 'SPLIT_EARNINGS_DEDUCTIONS' },
    showLogo: { type: Boolean, default: true },
    logoUrl: { type: String, default: '' },
    companyNameOverride: { type: String, default: '' },
    companyAddressOverride: { type: String, default: '' },
    headerTitle: { type: String, default: 'PAYSLIP' },
    showYtd: { type: Boolean, default: false },
    showEmployerContributions: { type: Boolean, default: true },
    showAttendanceDays: { type: Boolean, default: true },
    columns: {
      earningsLabel: { type: String, default: 'Earnings' },
      earningsAmountLabel: { type: String, default: 'Amount' },
      deductionsLabel: { type: String, default: 'Deductions' },
      deductionsAmountLabel: { type: String, default: 'Amount' },
    },
    watermark: {
      enabled: { type: Boolean, default: false },
      text: { type: String, default: 'CONFIDENTIAL' },
      opacity: { type: Number, default: 0.08 },
    },
    qrCode: {
      enabled: { type: Boolean, default: true },
      position: { type: String, enum: ['LEFT', 'RIGHT'], default: 'LEFT' },
      includeFields: { type: [String], default: ['payrollId', 'employeeCode', 'period', 'netPay'] },
    },
    digitalSignature: {
      enabled: { type: Boolean, default: true },
      label: { type: String, default: 'Authorised Signatory' },
      signerName: { type: String, default: '' },
      signerTitle: { type: String, default: 'HR / Finance Department' },
      imageUrl: { type: String, default: '' },
    },
    stamp: {
      enabled: { type: Boolean, default: false },
      label: { type: String, default: 'COMPANY SEAL' },
      imageUrl: { type: String, default: '' },
    },
    termsAndConditions: {
      type: String,
      default: 'This is a computer-generated payslip and is valid for official and statutory purposes. Any discrepancy must be reported to HR/Finance within 7 working days.',
    },
    footerNotes: {
      type: String,
      default: 'Confidential — Intended solely for the named employee.',
    },
  },
  blocks: {
    type: [blockSchema],
    default: () => ([
      { id: 'blk-header', type: 'HEADER', label: 'Company Header & Logo', enabled: true, order: 0, config: { showAddress: true, showPeriodBadge: true } },
      { id: 'blk-emp', type: 'EMPLOYEE_DETAILS', label: 'Employee Information Grid', enabled: true, order: 1, config: { columns: 2, fields: ['employeeCode', 'fullName', 'designation', 'department', 'dateOfJoining', 'panNumber', 'uan', 'payableDays'] } },
      { id: 'blk-salary', type: 'SALARY_TABLE', label: 'Salary Components Table', enabled: true, order: 2, config: { showZeroComponents: false } },
      { id: 'blk-net', type: 'NET_PAY_SUMMARY', label: 'Net Pay & Amount in Words', enabled: true, order: 3, config: { showWords: true, highlightBanner: true } },
      { id: 'blk-bank', type: 'BANK_STATUTORY', label: 'Bank & Statutory Details', enabled: true, order: 4, config: {} },
      { id: 'blk-qr-sig', type: 'QR_SIGNATURE_STAMP', label: 'QR Code, Stamp & Digital Signature', enabled: true, order: 5, config: {} },
      { id: 'blk-terms', type: 'TERMS_FOOTER', label: 'Terms & Conditions / Footer Notes', enabled: true, order: 6, config: {} },
    ]),
  },
  versions: { type: [versionSnapshotSchema], default: [] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

payslipTemplateSchema.index({ organization: 1, isDefault: 1 });

exports.PayslipTemplate = mongoose.model('PayslipTemplate', payslipTemplateSchema);
