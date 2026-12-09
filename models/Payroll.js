"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function (o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
        desc = { enumerable: true, get: function () { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function (o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function (o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function (o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function (o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompensationRequest = exports.Payslip = exports.SalaryStructure = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const { tenantPlugin } = require("../middleware/tenant");
const salaryStructureSchema = new mongoose_1.Schema({
    employee: { type: mongoose_1.Schema.Types.ObjectId, ref: 'Employee', required: true },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    basic: { type: Number, required: true, default: 0 },
    hra: { type: Number, default: 0 },
    da: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    otherAllowances: { type: Number, default: 0 },
    // Extended earnings
    bonus: { type: Number, default: 0 },
    performancePay: { type: Number, default: 0 },
    incentives: { type: Number, default: 0 },
    travelAllowance: { type: Number, default: 0 },
    medicalAllowance: { type: Number, default: 0 },
    foodAllowance: { type: Number, default: 0 },
    communicationAllowance: { type: Number, default: 0 },
    shiftAllowance: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    leaveEncashment: { type: Number, default: 0 },
    arrears: { type: Number, default: 0 },
    // Deductions
    pf: { type: Number, default: 0 },
    esi: { type: Number, default: 0 },
    tds: { type: Number, default: 0 },
    otherDeductions: { type: Number, default: 0 },
    professionalTax: { type: Number, default: 0 },
    advance: { type: Number, default: 0 },
    loan: { type: Number, default: 0 },
    insurance: { type: Number, default: 0 },
    labourWelfareFund: { type: Number, default: 0 },
    otherDeductionsLabel: { type: String },
    employerPf: { type: Number, default: 0 },
    employerEsi: { type: Number, default: 0 },
    grossSalary: { type: Number, default: 0 },
    netSalary: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose_1.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
const payslipSchema = new mongoose_1.Schema({
    employee: { type: mongoose_1.Schema.Types.ObjectId, ref: 'Employee', required: true },
    salaryStructure: { type: mongoose_1.Schema.Types.ObjectId, ref: 'SalaryStructure', required: true },
    month: { type: Number, required: true },
    year: { type: Number, required: true },
    payPeriodStart: { type: Date, required: true },
    payPeriodEnd: { type: Date, required: true },
    // Identity / reference
    payrollId: { type: String },
    uan: { type: String },
    pfNumber: { type: String },
    esicNumber: { type: String },
    panNumber: { type: String },
    bankName: { type: String },
    accountNumber: { type: String },
    ifscCode: { type: String },
    aadharNumber: { type: String },
    managerName: { type: String },
    totalWorkingDays: { type: Number, default: 0 },
    // Earnings
    basic: { type: Number, default: 0 },
    hra: { type: Number, default: 0 },
    da: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    otherAllowances: { type: Number, default: 0 },
    bonus: { type: Number, default: 0 },
    performancePay: { type: Number, default: 0 },
    incentives: { type: Number, default: 0 },
    travelAllowance: { type: Number, default: 0 },
    medicalAllowance: { type: Number, default: 0 },
    foodAllowance: { type: Number, default: 0 },
    communicationAllowance: { type: Number, default: 0 },
    shiftAllowance: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    leaveEncashment: { type: Number, default: 0 },
    arrears: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 },
    // Deductions
    pf: { type: Number, default: 0 },
    esi: { type: Number, default: 0 },
    tds: { type: Number, default: 0 },
    otherDeductions: { type: Number, default: 0 },
    professionalTax: { type: Number, default: 0 },
    advance: { type: Number, default: 0 },
    loan: { type: Number, default: 0 },
    insurance: { type: Number, default: 0 },
    labourWelfareFund: { type: Number, default: 0 },
    otherDeductionsLabel: { type: String },
    employerPfContribution: { type: Number, default: 0 },
    employerEsiContribution: { type: Number, default: 0 },
    totalDeductions: { type: Number, default: 0 },
    grossSalary: { type: Number, default: 0 },
    netSalary: { type: Number, default: 0 },
    netPayInWords: { type: String },
    // YTD amounts
    ytd_basic: { type: Number, default: 0 },
    ytd_hra: { type: Number, default: 0 },
    ytd_da: { type: Number, default: 0 },
    ytd_specialAllowance: { type: Number, default: 0 },
    ytd_otherAllowances: { type: Number, default: 0 },
    ytd_bonus: { type: Number, default: 0 },
    ytd_performancePay: { type: Number, default: 0 },
    ytd_incentives: { type: Number, default: 0 },
    ytd_travelAllowance: { type: Number, default: 0 },
    ytd_medicalAllowance: { type: Number, default: 0 },
    ytd_foodAllowance: { type: Number, default: 0 },
    ytd_communicationAllowance: { type: Number, default: 0 },
    ytd_shiftAllowance: { type: Number, default: 0 },
    ytd_overtime: { type: Number, default: 0 },
    ytd_leaveEncashment: { type: Number, default: 0 },
    ytd_arrears: { type: Number, default: 0 },
    ytd_totalEarnings: { type: Number, default: 0 },
    ytd_pf: { type: Number, default: 0 },
    ytd_esi: { type: Number, default: 0 },
    ytd_tds: { type: Number, default: 0 },
    ytd_professionalTax: { type: Number, default: 0 },
    ytd_advance: { type: Number, default: 0 },
    ytd_loan: { type: Number, default: 0 },
    ytd_insurance: { type: Number, default: 0 },
    ytd_labourWelfareFund: { type: Number, default: 0 },
    ytd_otherDeductions: { type: Number, default: 0 },
    ytd_totalDeductions: { type: Number, default: 0 },
    ytd_netSalary: { type: Number, default: 0 },
    workingDays: { type: Number, default: 0 },
    paidDays: { type: Number, default: 0 },
    lop: { type: Number, default: 0 },
    status: { type: String, enum: ['DRAFT', 'GENERATED', 'PAID'], default: 'DRAFT' },
    paidOn: { type: Date },
    generatedBy: { type: mongoose_1.Schema.Types.ObjectId, ref: 'User', required: true },
    pdfPath: { type: String },
    templateId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'PayslipTemplate' },
    notes: { type: String },
}, { timestamps: true });
payslipSchema.index({ employee: 1, month: 1, year: 1 }, { unique: true });
salaryStructureSchema.index({ employee: 1, isActive: 1 });
payslipSchema.index({ year: -1, month: -1 });

/**
 * A proposed compensation change awaiting SUPER_ADMIN/CTO approval. HR can
 * create these but the live SalaryStructure is only ever touched once a
 * request here is approved — see compensationController.
 */
const compensationRequestSchema = new mongoose_1.Schema({
    employee: { type: mongoose_1.Schema.Types.ObjectId, ref: 'Employee', required: true },
    currentBasic: { type: Number, required: true, default: 0 },
    currentHra: { type: Number, default: 0 },
    currentDa: { type: Number, default: 0 },
    currentSpecialAllowance: { type: Number, default: 0 },
    currentOtherAllowances: { type: Number, default: 0 },
    currentGross: { type: Number, default: 0 },
    proposedBasic: { type: Number, required: true },
    proposedHra: { type: Number, default: 0 },
    proposedDa: { type: Number, default: 0 },
    proposedSpecialAllowance: { type: Number, default: 0 },
    proposedOtherAllowances: { type: Number, default: 0 },
    proposedGross: { type: Number, default: 0 },
    changeAmount: { type: Number, default: 0 },
    changePercent: { type: Number, default: 0 },
    reason: { type: String, required: true },
    status: {
        type: String,
        enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'],
        default: 'PENDING',
        index: true,
    },
    requestedBy: { type: mongoose_1.Schema.Types.ObjectId, ref: 'User', required: true },
    reviewedBy: { type: mongoose_1.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviewComments: { type: String },
    resultingSalaryStructure: { type: mongoose_1.Schema.Types.ObjectId, ref: 'SalaryStructure' },
}, { timestamps: true });
compensationRequestSchema.index({ employee: 1, status: 1 });
compensationRequestSchema.index({ status: 1, createdAt: -1 });
salaryStructureSchema.plugin(tenantPlugin);
payslipSchema.plugin(tenantPlugin);
compensationRequestSchema.plugin(tenantPlugin);

exports.SalaryStructure = mongoose_1.default.model('SalaryStructure', salaryStructureSchema);
exports.Payslip = mongoose_1.default.model('Payslip', payslipSchema);
exports.CompensationRequest = mongoose_1.default.model('CompensationRequest', compensationRequestSchema);
//# sourceMappingURL=Payroll.js.map