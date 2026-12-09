"use strict";
const mongoose = require('mongoose');

const backupRecordSchema = new mongoose.Schema({
  organizationId: { type: String },
  organizationName: { type: String },
  exportedAt: { type: Date, default: Date.now },
  exportedBy: { type: String },
  recordCount: { type: Number, default: 0 },
  sizeBytes: { type: Number, default: 0 },
}, { _id: true });

const offerSchema = new mongoose.Schema({
  code: { type: String, required: true, uppercase: true, trim: true },
  title: { type: String, required: true, trim: true },
  discountType: { type: String, enum: ['PERCENTAGE', 'FLAT_INR'], default: 'PERCENTAGE' },
  discountValue: { type: Number, required: true, min: 0 },
  applicablePlans: { type: [String], default: ['STARTER', 'PRO', 'ENTERPRISE'] },
  validUntil: { type: Date },
  isActive: { type: Boolean, default: true },
}, { _id: true, timestamps: true });

const planCatalogSchema = new mongoose.Schema({
  code: { type: String, enum: ['STARTER', 'PRO', 'ENTERPRISE'], required: true },
  name: { type: String, required: true },
  tagline: { type: String, default: '' },
  basePriceInr: { type: Number, required: true, min: 0 },
  includedEmployees: { type: Number, required: true, min: 1 },
  extraPerEmployeeInr: { type: Number, required: true, min: 0 },
  annualDiscountPct: { type: Number, default: 15, min: 0, max: 80 },
  storageQuotaMb: { type: Number, default: 10240 },
  recommended: { type: Boolean, default: false },
  features: { type: [String], default: [] },
  isActive: { type: Boolean, default: true },
}, { _id: false });

const platformSettingsSchema = new mongoose.Schema({
  key: { type: String, default: 'global', unique: true },
  maintenanceMode: {
    enabled: { type: Boolean, default: false },
    message: { type: String, default: 'The platform is undergoing scheduled maintenance. Please check back shortly.' },
    enabledAt: { type: Date },
    enabledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  gstRatePct: { type: Number, default: 18, min: 0, max: 30 },
  whiteLabelPriceInr: { type: Number, default: 1499, min: 0 },
  subscriptionCatalog: { type: [planCatalogSchema], default: [] },
  offers: { type: [offerSchema], default: [] },
  latestBackups: { type: [backupRecordSchema], default: [] },
}, { timestamps: true });

exports.PlatformSettings = mongoose.model('PlatformSettings', platformSettingsSchema);
