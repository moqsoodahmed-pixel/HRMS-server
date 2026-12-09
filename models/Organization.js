"use strict";
const mongoose = require('mongoose');

const brandAssetSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ['LOGO', 'FAVICON', 'BANNER', 'STAMP', 'SIGNATURE', 'WATERMARK', 'OTHER'], default: 'OTHER' },
  url: { type: String, required: true },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: true });

const organizationSchema = new mongoose.Schema({
  organizationId: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true,
    index: true,
  },
  companyName: { type: String, required: true, trim: true },
  companyLogo: { type: String, default: '' },
  brandColor: { type: String, default: '#4f46e5' },
  website: { type: String, default: '' },
  hrEmail: { type: String, default: '', lowercase: true, trim: true },
  contactPhone: { type: String, default: '' },
  address: { type: String, default: '' },
  country: { type: String, default: 'India' },
  timezone: { type: String, default: 'Asia/Kolkata' },
  currency: {
    code: { type: String, default: 'INR' },
    symbol: { type: String, default: 'Rs.' },
  },
  taxDetails: {
    gstin: { type: String, default: '' },
    pan: { type: String, default: '' },
    tan: { type: String, default: '' },
    registrationNumber: { type: String, default: '' },
  },
  workingDays: {
    type: [String],
    default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  },
  workingHours: {
    start: { type: String, default: '09:30' },
    end: { type: String, default: '18:30' },
    breakDurationMinutes: { type: Number, default: 60 },
  },
  holidayCalendar: { type: String, default: 'India (Standard)' },
  status: {
    type: String,
    enum: ['ACTIVE', 'SUSPENDED', 'TRIAL'],
    default: 'ACTIVE',
    index: true,
  },
  subscriptionStatus: {
    type: String,
    enum: ['ACTIVE', 'TRIAL', 'PAST_DUE', 'CANCELLED', 'ENTERPRISE'],
    default: 'ACTIVE',
  },
  plan: {
    type: String,
    enum: ['STARTER', 'PRO', 'ENTERPRISE'],
    default: 'ENTERPRISE',
  },
  billingCycle: {
    type: String,
    enum: ['MONTHLY', 'ANNUAL'],
    default: 'ANNUAL',
  },
  subscriptionPurchasedAt: { type: Date, default: Date.now },
  subscriptionRenewedAt: { type: Date, default: Date.now },
  subscriptionExpiresAt: { type: Date },
  lastPaymentAmountInr: { type: Number, default: 0 },
  appliedOfferCode: { type: String, default: '' },
  customPricing: {
    enabled: { type: Boolean, default: false },
    customMonthlyInr: { type: Number, default: 0 },
    customDiscountPct: { type: Number, default: 0 },
    note: { type: String, default: '' },
  },
  customAppointmentTemplateConfigured: { type: Boolean, default: false },
  whiteLabelAddon: {
    enabled: { type: Boolean, default: false },
    monthlyPriceInr: { type: Number, default: 1499 },
    activatedAt: { type: Date },
    grantedByMasterAdmin: { type: Boolean, default: false },
  },
  featureFlags: {
    payroll: { type: Boolean, default: true },
    leads: { type: Boolean, default: true },
    exitManagement: { type: Boolean, default: true },
    payslipBuilder: { type: Boolean, default: true },
    documentBuilder: { type: Boolean, default: true },
    attendanceGeo: { type: Boolean, default: true },
    performance: { type: Boolean, default: true },
    training: { type: Boolean, default: true },
    assets: { type: Boolean, default: true },
    dailyReports: { type: Boolean, default: true },
    auditLogs: { type: Boolean, default: true },
    roleMatrix: { type: Boolean, default: true },
    customBranding: { type: Boolean, default: false },
  },
  storageUsageBytes: { type: Number, default: 0 },
  employeeCount: { type: Number, default: 0 },
  createdDate: { type: Date, default: Date.now },

  // Organization white-label branding & theme
  branding: {
    companyName: { type: String, default: '' },
    companyLogo: { type: String, default: '' },
    favicon: { type: String, default: '' },
    portalTitle: { type: String, default: 'HRMS Portal' },
    primaryColor: { type: String, default: '#4f46e5' },
    secondaryColor: { type: String, default: '#0f172a' },
    accentColor: { type: String, default: '#06b6d4' },
    fontFamily: { type: String, default: 'Inter' },
    themeMode: { type: String, enum: ['light', 'dark', 'auto'], default: 'light' },
    headerText: { type: String, default: '' },
    footerText: { type: String, default: '' },
    dashboardWelcomeBanner: {
      enabled: { type: Boolean, default: true },
      title: { type: String, default: 'Welcome to your HR Workspace' },
      subtitle: { type: String, default: 'Manage your team, attendance, leave, and payroll in one place.' },
      backgroundImage: { type: String, default: '' },
    },
    emailSignature: { type: String, default: 'Warm regards,\nHuman Resources Team' },
    emailTemplates: {
      headerBgColor: { type: String, default: '#1e293b' },
      buttonColor: { type: String, default: '#2563eb' },
      footerNote: { type: String, default: 'This is an automated message from your HRMS portal.' },
      greetingPrefix: { type: String, default: 'Dear' },
    },
    brandAssets: { type: [brandAssetSchema], default: [] },
  },

  // Optional per-organization RBAC permission overrides keyed by role name
  rolePermissions: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },

  suspendedReason: { type: String, default: '' },
  suspendedAt: { type: Date },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

exports.Organization = mongoose.model('Organization', organizationSchema);
