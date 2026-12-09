"use strict";
const mongoose = require('mongoose');
const { tenantPlugin } = require('../middleware/tenant');

const DOCUMENT_TEMPLATE_CATEGORIES = [
  'APPOINTMENT_LETTER',
  'OFFER_LETTER',
  'EXPERIENCE_LETTER',
  'PROMOTION_LETTER',
  'RELIEVING_LETTER',
  'SALARY_CERTIFICATE',
  'INTERNSHIP_LETTER',
  'WARNING_LETTER',
  'TERMINATION_LETTER',
  'NDA',
  'POLICY_DOCUMENT',
];

const documentTemplateSchema = new mongoose.Schema({
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: DOCUMENT_TEMPLATE_CATEGORIES, required: true, index: true },
  description: { type: String, default: '' },
  status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'], default: 'DRAFT', index: true },
  isDefault: { type: Boolean, default: false },
  version: { type: Number, default: 1 },
  headerTitle: { type: String, default: '' },
  bodyContent: { type: String, required: true },
  footerText: { type: String, default: '' },
  primaryColor: { type: String, default: '#1e3a8a' },
  showLogo: { type: Boolean, default: true },
  showSignature: { type: Boolean, default: true },
  signerName: { type: String, default: 'Human Resources' },
  signerTitle: { type: String, default: 'Authorised Signatory' },
  letterheadHeaderUrl: { type: String, default: '' },
  letterheadFooterUrl: { type: String, default: '' },
  uploadedFileUrl: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

documentTemplateSchema.plugin(tenantPlugin);
documentTemplateSchema.index({ organization: 1, category: 1, status: 1 });

exports.DOCUMENT_TEMPLATE_CATEGORIES = DOCUMENT_TEMPLATE_CATEGORIES;
exports.DocumentTemplate = mongoose.model('DocumentTemplate', documentTemplateSchema);
