"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_CHECKLIST = exports.DEFAULT_ASSETS = exports.EXIT_REASONS = exports.ExitRequest = void 0;
const mongoose = require("mongoose");

exports.EXIT_REASONS = [
    'Better Opportunity',
    'Higher Studies',
    'Personal Reasons',
    'Relocation',
    'Medical',
    'Family',
    'Career Change',
    'Business',
    'Retirement',
    'Other'
];

exports.DEFAULT_CHECKLIST = [
    { category: 'HR', taskName: 'HR Clearance & Exit Interview', description: 'Conduct exit interview, confirm resignation and handover documentation.' },
    { category: 'HR', taskName: 'Collect ID Card & Lanyard', description: 'Collect physical employee identification card and company lanyard.' },
    { category: 'HR', taskName: 'Collect Access Card & Keys', description: 'Collect physical office entry card, biometric token, and drawer keys.' },
    { category: 'Documentation', taskName: 'Collect Signed Handover & Documents', description: 'Obtain knowledge transfer sign-off and signed exit declaration.' },
    { category: 'IT', taskName: 'Collect Laptop & Charger', description: 'Inspect hardware condition and verify company laptop and power adapter.' },
    { category: 'IT', taskName: 'Collect Keyboard & Mouse', description: 'Collect company-issued external keyboard and mouse.' },
    { category: 'IT', taskName: 'Collect Headset & Accessories', description: 'Collect company headset, cables, adapters, and peripherals.' },
    { category: 'IT', taskName: 'Collect SIM Card & Mobile Device', description: 'Reclaim company SIM card and testing mobile devices if assigned.' },
    { category: 'IT', taskName: 'IT Systems & Access Revocation', description: 'Deactivate email, GitHub, Jira, VPN, AWS, and all SaaS software access.' },
    { category: 'Admin', taskName: 'Admin & Facilities Clearance', description: 'Clear locker, workspace handover, and return parking permit.' },
    { category: 'Security', taskName: 'Security Clearance & NDAs', description: 'Reiterate confidentiality / IP obligations and revoke building access.' },
    { category: 'Manager', taskName: 'Reporting Manager KT Clearance', description: 'Knowledge transfer completed, client accounts transitioned, project files handed over.' },
    { category: 'Finance', taskName: 'Finance Clearance & Dues Settlement', description: 'Verify advance settlements, corporate credit cards, and expense claims.' },
    { category: 'Finance', taskName: 'Payroll Clearance & FNF Processing', description: 'Verify payable days, leave encashment, notice period recovery, and generate FNF.' },
];

exports.DEFAULT_ASSETS = [
    { name: 'Company Laptop & Charger', type: 'HARDWARE', category: 'IT' },
    { name: 'External Keyboard & Mouse', type: 'HARDWARE', category: 'IT' },
    { name: 'Company Headset', type: 'ACCESSORY', category: 'IT' },
    { name: 'Employee ID Card & Lanyard', type: 'ACCESS_CARD', category: 'HR' },
    { name: 'Office Access Card / Token', type: 'ACCESS_CARD', category: 'SECURITY' },
    { name: 'Laptop Bag', type: 'ACCESSORY', category: 'IT' },
];

const approvalStageSchema = new mongoose.Schema({
    stage: { type: String, enum: ['MANAGER', 'HR', 'LEADERSHIP'], required: true },
    title: { type: String, required: true },
    assignedToUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    assignedToEmployee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    assignedRole: { type: String },
    status: {
        type: String,
        enum: ['PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'SKIPPED'],
        default: 'PENDING'
    },
    actionBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    actionAt: { type: Date },
    action: { type: String, enum: ['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'OVERRIDE_LWD', 'NONE'], default: 'NONE' },
    notes: { type: String },
    internalComments: { type: String },
    overriddenLastWorkingDate: { type: Date },
    overrideNoticePeriodDays: { type: Number },
}, { _id: true, timestamps: true });

const checklistItemSchema = new mongoose.Schema({
    taskId: { type: String },
    category: { type: String, required: true },
    taskName: { type: String, required: true },
    description: { type: String },
    status: {
        type: String,
        enum: ['TODO', 'PENDING', 'COMPLETED', 'WAIVED', 'BLOCKED'],
        default: 'PENDING'
    },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
    remarks: { type: String },
}, { _id: true, timestamps: true });

const assetReturnItemSchema = new mongoose.Schema({
    asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset' },
    assetCode: { type: String },
    name: { type: String, required: true },
    type: { type: String },
    category: { type: String },
    status: {
        type: String,
        enum: ['Pending', 'Returned', 'Damaged', 'Lost', 'Not Applicable'],
        default: 'Pending'
    },
    returnedDate: { type: Date },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    condition: { type: String },
    deductionAmount: { type: Number, default: 0 },
    remarks: { type: String },
}, { _id: true, timestamps: true });

const auditLogItemSchema = new mongoose.Schema({
    action: { type: String, required: true },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    performedByName: { type: String },
    role: { type: String },
    timestamp: { type: Date, default: Date.now },
    ip: { type: String },
    details: { type: mongoose.Schema.Types.Mixed },
}, { _id: true });

const fnfDetailsSchema = new mongoose.Schema({
    status: {
        type: String,
        enum: ['PENDING', 'CALCULATED', 'APPROVED', 'PAID'],
        default: 'PENDING'
    },
    payableDays: { type: Number, default: 0 },
    monthlyGross: { type: Number, default: 0 },
    basicSalary: { type: Number, default: 0 },
    dailyRate: { type: Number, default: 0 },
    earnedSalary: { type: Number, default: 0 },
    leaveBalanceDays: { type: Number, default: 0 },
    leaveEncashment: { type: Number, default: 0 },
    noticeShortfallDays: { type: Number, default: 0 },
    noticeRecovery: { type: Number, default: 0 },
    bonus: { type: Number, default: 0 },
    incentives: { type: Number, default: 0 },
    gratuity: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 },
    assetDeductions: { type: Number, default: 0 },
    otherDeductions: { type: Number, default: 0 },
    otherDeductionsNote: { type: String },
    totalDeductions: { type: Number, default: 0 },
    netSettlementAmount: { type: Number, default: 0 },
    remarks: { type: String },
    calculatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    calculatedAt: { type: Date },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    paidDate: { type: Date },
    paymentReference: { type: String },
}, { _id: false });

const exitDocumentsSchema = new mongoose.Schema({
    relievingLetterUrl: { type: String },
    relievingLetterGeneratedAt: { type: Date },
    experienceLetterUrl: { type: String },
    experienceLetterGeneratedAt: { type: Date },
    fnfStatementUrl: { type: String },
    fnfStatementGeneratedAt: { type: Date },
    exitCertificateUrl: { type: String },
    exitCertificateGeneratedAt: { type: Date },
}, { _id: false });

const exitRequestSchema = new mongoose.Schema({
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    resignationDate: { type: Date, default: Date.now },
    requestedLastWorkingDate: { type: Date, required: true },
    confirmedLastWorkingDate: { type: Date },
    noticePeriodDays: { type: Number, default: 30 },
    actualNoticeServedDays: { type: Number },
    noticeShortfallDays: { type: Number, default: 0 },
    noticeWaiverApproved: { type: Boolean, default: false },
    reason: { type: String, required: true },
    detailedComments: { type: String },
    comments: { type: String }, // kept for backward compatibility
    resignationLetterUrl: { type: String },
    resignationLetterName: { type: String },

    status: {
        type: String,
        enum: [
            'PENDING',
            'UNDER_REVIEW',
            'CHANGES_REQUESTED',
            'APPROVED',
            'REJECTED',
            'CANCELLED',
            'OFFBOARDING_IN_PROGRESS',
            'FNF_PROCESSING',
            'COMPLETED'
        ],
        default: 'PENDING',
        index: true
    },

    currentApprovalStage: {
        type: String,
        enum: ['MANAGER_REVIEW', 'HR_REVIEW', 'LEADERSHIP_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED'],
        default: 'MANAGER_REVIEW'
    },

    approvalStages: [approvalStageSchema],

    rejectionReason: { type: String },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    completedAt: { type: Date },

    offboardingChecklist: [checklistItemSchema],
    assetReturns: [assetReturnItemSchema],
    fnfDetails: { type: fnfDetailsSchema, default: () => ({}) },
    documents: { type: exitDocumentsSchema, default: () => ({}) },

    accountDisabled: { type: Boolean, default: false },
    accountDisabledAt: { type: Date },
    accountDisabledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    auditLogs: [auditLogItemSchema],
}, { timestamps: true });

exitRequestSchema.plugin(require('../middleware/tenant').tenantPlugin);
exports.ExitRequest = mongoose.model('ExitRequest', exitRequestSchema);
