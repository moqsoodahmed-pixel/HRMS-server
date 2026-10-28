"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.downloadExitDocument = exports.recordFNFPayment = exports.approveFNF = exports.calculateOrUpdateFNF = exports.sendAssetReminder = exports.updateAssetReturn = exports.updateChecklistItem = exports.completeExitRequest = exports.reviewApprovalStage = exports.cancelExitRequest = exports.getExitRequest = exports.listExitRequests = exports.getMyExitRequests = exports.createExitRequest = void 0;

const { Employee } = require("../models/Employee");
const { User } = require("../models/User");
const { ExitRequest, DEFAULT_CHECKLIST, DEFAULT_ASSETS, EXIT_REASONS } = require("../models/ExitRequest");
const { Asset } = require("../models/AssetOnboarding");
const { SalaryStructure } = require("../models/Payroll");
const { LeaveBalance } = require("../models/Leave");
const { Notification } = require("../models/NotificationAudit");
const { AppError } = require("../middleware/errorHandler");
const { auditService } = require("../services/auditService");
const { searchRegex, assertObjectId } = require("../utils/helpers");
const { isElevated, isAuthorized, HR_ROLES, HR_MANAGER_ROLES, FINANCE_ROLES } = require("../utils/roles");
const { seedTemplate } = require("./taskController");
const { exitEmailService } = require("../services/exitEmailService");
const { exitDocumentService } = require("../services/exitDocumentService");
const { storageService } = require("../services/storageService");
const { z } = require("zod");

/** Throws if the reviewer's own linked employee record is the one under review. */
async function assertNotSelfReview(req, targetEmployeeId) {
    const own = await Employee.findOne({ user: req.user.userId }).select('_id').lean();
    if (own && String(own._id) === String(targetEmployeeId)) {
        throw new AppError('You cannot approve or reject your own exit request', 403, 'SELF_REVIEW_FORBIDDEN');
    }
}

/** Check if user can manage exits */
function canManageExits(userRole) {
    return isAuthorized(userRole, HR_ROLES);
}

const createSchema = z.object({
    reason: z.string().min(2, 'Please provide a reason').max(500),
    requestedLastWorkingDate: z.string().min(1, 'Last working date is required'),
    resignationDate: z.string().optional(),
    detailedComments: z.string().max(3000).optional().or(z.literal('')),
    comments: z.string().max(1000).optional().or(z.literal('')),
    confirmedAccuracy: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional(),
});

/**
 * 1. EMPLOYEE EXIT REQUEST SUBMISSION
 */
const createExitRequest = async (req, res, next) => {
    try {
        const data = createSchema.parse(req.body);
        const employee = await Employee.findOne({ user: req.user.userId })
            .populate('manager', 'fullName officialEmail designation')
            .select('_id fullName employeeCode department designation manager noticePeriodDays dateOfJoining officialEmail workLocation');

        if (!employee) throw new AppError('No employee record is linked to your account', 404, 'NOT_FOUND');

        // Check for active exit request
        const existing = await ExitRequest.findOne({
            employee: employee._id,
            status: { $in: ['PENDING', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'OFFBOARDING_IN_PROGRESS', 'FNF_PROCESSING'] }
        });
        if (existing) {
            throw new AppError('You already have an active exit request currently in progress', 409, 'ALREADY_EXISTS');
        }

        const resignationDate = data.resignationDate ? new Date(data.resignationDate) : new Date();
        const requestedLWD = new Date(data.requestedLastWorkingDate);
        const configuredNotice = employee.noticePeriodDays != null ? employee.noticePeriodDays : 30;

        // Calculate notice shortfall
        const diffDays = Math.max(0, Math.round((requestedLWD.getTime() - resignationDate.getTime()) / (1000 * 60 * 60 * 24)));
        const noticeShortfall = Math.max(0, configuredNotice - diffDays);

        // Optional resignation letter upload
        let letterUrl = undefined;
        let letterName = undefined;
        if (req.file) {
            const uploaded = await storageService.upload(req.file.buffer, req.file.originalname, req.file.mimetype);
            letterUrl = uploaded.url;
            letterName = req.file.originalname;
        }

        // Configure multi-level approval stages
        const stages = [];
        if (employee.manager) {
            const managerUser = await User.findOne({ employee: employee.manager._id }).select('_id');
            stages.push({
                stage: 'MANAGER',
                title: 'Reporting Manager Review',
                assignedToEmployee: employee.manager._id,
                assignedToUser: managerUser?._id,
                assignedRole: 'MANAGER',
                status: 'PENDING',
            });
        }
        stages.push({
            stage: 'HR',
            title: 'Human Resources Review',
            assignedRole: 'HR_ADMIN',
            status: 'PENDING',
        });
        stages.push({
            stage: 'LEADERSHIP',
            title: 'Founder / CEO / CTO Approval',
            assignedRole: 'FOUNDER_CEO',
            status: 'PENDING',
        });

        // Initialize 14 standard offboarding checklist items
        const checklist = DEFAULT_CHECKLIST.map((item, idx) => ({
            taskId: `TASK-${idx + 1}`,
            category: item.category,
            taskName: item.taskName,
            description: item.description,
            status: 'PENDING',
        }));

        // Fetch assigned hardware/assets from Asset model
        const assignedAssets = await Asset.find({ assignedTo: employee._id, status: { $in: ['ASSIGNED', 'AVAILABLE'] } }).lean();
        const assetReturns = [];
        const seenAssetNames = new Set();

        assignedAssets.forEach(a => {
            seenAssetNames.add(a.name.toLowerCase());
            assetReturns.push({
                asset: a._id,
                assetCode: a.assetCode,
                name: a.name,
                type: a.type || 'HARDWARE',
                category: a.assetCategory || 'IT',
                status: 'Pending',
            });
        });

        // Add standard company items if not already present
        DEFAULT_ASSETS.forEach(def => {
            if (!seenAssetNames.has(def.name.toLowerCase())) {
                assetReturns.push({
                    name: def.name,
                    type: def.type,
                    category: def.category,
                    status: 'Pending',
                });
            }
        });

        // Fetch salary structure for FNF pre-calculation
        const salary = await SalaryStructure.findOne({ employee: employee._id, isActive: true }).lean();
        const monthlyGross = salary ? salary.grossSalary || (salary.basic + (salary.hra || 0) + (salary.specialAllowance || 0)) : 0;
        const basicSalary = salary ? salary.basic : 0;
        const dailyRate = monthlyGross > 0 ? Math.round(monthlyGross / 30) : 0;

        // Fetch leave balance
        const leaveBalances = await LeaveBalance.find({ employee: employee._id }).lean();
        const remainingLeaves = leaveBalances.reduce((acc, curr) => acc + (curr.remainingDays || 0), 0);
        const leaveEncashment = dailyRate > 0 ? Math.round(remainingLeaves * (basicSalary > 0 ? (basicSalary / 30) : dailyRate)) : 0;
        const noticeRecovery = dailyRate > 0 ? Math.round(noticeShortfall * dailyRate) : 0;

        const currentStage = stages[0]?.stage === 'MANAGER' ? 'MANAGER_REVIEW' : 'HR_REVIEW';

        const request = await ExitRequest.create({
            employee: employee._id,
            requestedBy: req.user.userId,
            resignationDate,
            requestedLastWorkingDate: requestedLWD,
            confirmedLastWorkingDate: requestedLWD,
            noticePeriodDays: configuredNotice,
            actualNoticeServedDays: diffDays,
            noticeShortfallDays: noticeShortfall,
            reason: data.reason,
            detailedComments: data.detailedComments || data.comments || '',
            comments: data.comments || data.detailedComments || '',
            resignationLetterUrl: letterUrl,
            resignationLetterName: letterName,
            status: 'PENDING',
            currentApprovalStage: currentStage,
            approvalStages: stages,
            offboardingChecklist: checklist,
            assetReturns,
            fnfDetails: {
                status: 'PENDING',
                payableDays: Math.min(30, Math.max(1, requestedLWD.getDate())),
                monthlyGross,
                basicSalary,
                dailyRate,
                earnedSalary: Math.round(dailyRate * Math.min(30, Math.max(1, requestedLWD.getDate()))),
                leaveBalanceDays: remainingLeaves,
                leaveEncashment,
                noticeShortfallDays: noticeShortfall,
                noticeRecovery,
                totalEarnings: Math.round((dailyRate * Math.min(30, Math.max(1, requestedLWD.getDate()))) + leaveEncashment),
                totalDeductions: noticeRecovery,
                netSettlementAmount: Math.max(0, Math.round(((dailyRate * Math.min(30, Math.max(1, requestedLWD.getDate()))) + leaveEncashment) - noticeRecovery)),
            },
            auditLogs: [{
                action: 'EXIT_REQUEST_SUBMITTED',
                performedBy: req.user.userId,
                performedByName: employee.fullName,
                role: req.user.role,
                timestamp: new Date(),
                ip: req.ip,
                details: {
                    reason: data.reason,
                    requestedLastWorkingDate: requestedLWD,
                    noticeShortfall,
                }
            }]
        });

        await auditService.log(req, {
            action: 'EXIT_REQUEST_SUBMITTED',
            module: 'EXIT',
            recordId: String(request._id),
            recordLabel: employee.fullName,
            newValue: { reason: data.reason, requestedLWD }
        });

        // -------------------------------------------------------------
        // AUTOMATED EMAIL 1: Employee Submitted Exit
        // Notify HR, Founder, CEO, CTO, and Manager
        // -------------------------------------------------------------
        const emailDetails = {
            employeeName: employee.fullName,
            employeeCode: employee.employeeCode,
            department: employee.department,
            designation: employee.designation,
            reason: data.reason,
            requestedLastWorkingDate: requestedLWD,
            submittedDate: resignationDate,
            comments: data.detailedComments || data.comments,
        };

        const approversToNotify = await User.find({
            $or: [
                { role: { $in: ['FOUNDER_CEO', 'CTO', 'SUPER_ADMIN', 'HR_ADMIN'] } },
                ...(employee.manager ? [{ employee: employee.manager._id }] : [])
            ],
            isActive: true,
        }).select('email role').lean();

        for (const approver of approversToNotify) {
            exitEmailService.sendExitSubmissionAlert(approver.email, approver.role || 'Approver', emailDetails).catch(err => {
                console.error(`[email] exit submit notification failed for ${approver.email}:`, err.message);
            });
            // In-app notification
            Notification.create({
                user: approver._id,
                type: 'EXIT_REQUEST_SUBMITTED',
                title: 'New Resignation Request',
                message: `${employee.fullName} (${employee.employeeCode}) has submitted a resignation request.`,
                relatedModel: 'ExitRequest',
                relatedId: request._id,
            }).catch(e => console.error('Notification create failed:', e.message));
        }

        res.status(201).json({ data: request });
    } catch (err) {
        next(err);
    }
};
exports.createExitRequest = createExitRequest;

/**
 * 2. EMPLOYEE: Their own exit requests history & live tracker
 */
const getMyExitRequests = async (req, res, next) => {
    try {
        const employee = await Employee.findOne({ user: req.user.userId })
            .populate('manager', 'fullName officialEmail designation')
            .select('_id fullName employeeCode department designation manager noticePeriodDays dateOfJoining officialEmail workLocation');

        if (!employee) throw new AppError('No employee record is linked to your account', 404, 'NOT_FOUND');

        const requests = await ExitRequest.find({ employee: employee._id })
            .populate('employee', 'fullName employeeCode department designation officialEmail dateOfJoining workLocation noticePeriodDays manager')
            .populate('approvalStages.actionBy', 'email role')
            .populate('approvalStages.assignedToEmployee', 'fullName designation')
            .populate('reviewedBy', 'email')
            .populate('offboardingChecklist.completedBy', 'email')
            .populate('assetReturns.verifiedBy', 'email')
            .sort({ createdAt: -1 })
            .lean();

        res.json({
            data: requests,
            meta: {
                employeeProfile: employee,
            }
        });
    } catch (err) {
        next(err);
    }
};
exports.getMyExitRequests = getMyExitRequests;

/**
 * 3. HR / ADMIN / MANAGER / IT / FINANCE: List all exit requests with filtering & scoping
 */
const listExitRequests = async (req, res, next) => {
    try {
        const { status, department, search } = req.query;
        const filter = {};
        if (status) filter.status = status;

        // Role-based scoping
        const userRole = req.user.role;
        const ownEmp = await Employee.findOne({ user: req.user.userId }).select('_id department').lean();

        if (userRole === 'MANAGER' && ownEmp) {
            // Manager only sees direct reports
            const reportees = await Employee.find({ manager: ownEmp._id }).select('_id').lean();
            filter.employee = { $in: reportees.map(r => r._id) };
        } else if (userRole === 'IT_HEAD' && ownEmp) {
            // IT sees exits needing hardware/system clearance
            // elevated filter remains open
        }

        if (department || search) {
            const empQuery = {};
            if (department) empQuery.department = department;
            if (search) empQuery.$or = [{ fullName: searchRegex(search) }, { employeeCode: searchRegex(search) }];
            const ids = await Employee.find(empQuery).select('_id').lean();
            if (filter.employee) {
                const currentIds = new Set(filter.employee.$in.map(String));
                filter.employee = { $in: ids.filter(i => currentIds.has(String(i._id))).map(i => i._id) };
            } else {
                filter.employee = { $in: ids.map(i => i._id) };
            }
        }

        const requests = await ExitRequest.find(filter)
            .populate({
                path: 'employee',
                select: 'fullName employeeCode department designation noticePeriodDays dateOfJoining officialEmail manager workLocation',
                populate: { path: 'manager', select: 'fullName designation officialEmail' }
            })
            .populate('approvalStages.actionBy', 'email role')
            .populate('approvalStages.assignedToEmployee', 'fullName designation')
            .populate('reviewedBy', 'email')
            .sort({ createdAt: -1 })
            .lean();

        res.json({ data: requests });
    } catch (err) {
        next(err);
    }
};
exports.listExitRequests = listExitRequests;

/**
 * 4. GET SINGLE EXIT REQUEST DETAILS
 */
const getExitRequest = async (req, res, next) => {
    try {
        assertObjectId(req.params.id, 'exit request id');
        const request = await ExitRequest.findById(req.params.id)
            .populate({
                path: 'employee',
                select: 'fullName employeeCode department designation noticePeriodDays dateOfJoining officialEmail manager workLocation',
                populate: { path: 'manager', select: 'fullName designation officialEmail' }
            })
            .populate('requestedBy', 'email role')
            .populate('approvalStages.actionBy', 'email role')
            .populate('approvalStages.assignedToEmployee', 'fullName designation')
            .populate('approvalStages.assignedToUser', 'email')
            .populate('reviewedBy', 'email')
            .populate('offboardingChecklist.completedBy', 'email')
            .populate('assetReturns.verifiedBy', 'email')
            .populate('auditLogs.performedBy', 'email');

        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');
        res.json({ data: request });
    } catch (err) {
        next(err);
    }
};
exports.getExitRequest = getExitRequest;

/**
 * 5. CANCEL EXIT REQUEST (Employee)
 */
const cancelExitRequest = async (req, res, next) => {
    try {
        const employee = await Employee.findOne({ user: req.user.userId }).select('_id fullName');
        if (!employee) throw new AppError('No employee record linked', 404, 'NOT_FOUND');

        const request = await ExitRequest.findOne({ _id: req.params.id, employee: employee._id });
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');
        if (!['PENDING', 'CHANGES_REQUESTED', 'UNDER_REVIEW'].includes(request.status)) {
            throw new AppError('Only an unapproved exit request can be withdrawn', 400, 'INVALID_STATUS');
        }

        request.status = 'CANCELLED';
        request.currentApprovalStage = 'CANCELLED';
        request.auditLogs.push({
            action: 'EXIT_REQUEST_CANCELLED',
            performedBy: req.user.userId,
            performedByName: employee.fullName,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { reason: 'Withdrawn by employee' }
        });
        await request.save();

        await auditService.log(req, {
            action: 'EXIT_REQUEST_CANCELLED',
            module: 'EXIT',
            recordId: String(request._id),
            recordLabel: employee.fullName,
        });

        res.json({ data: request, message: 'Your exit request has been cancelled.' });
    } catch (err) {
        next(err);
    }
};
exports.cancelExitRequest = cancelExitRequest;

/**
 * 6. APPROVAL ENGINE: Review multi-level approval stage
 * (Manager Review -> HR Review -> Founder / CEO / CTO Approval)
 */
const reviewStageSchema = z.object({
    stage: z.enum(['MANAGER', 'HR', 'LEADERSHIP']),
    action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES']),
    notes: z.string().max(2000).optional().or(z.literal('')),
    internalComments: z.string().max(2000).optional().or(z.literal('')),
    confirmedLastWorkingDate: z.string().optional(),
    overrideNoticePeriodDays: z.coerce.number().min(0).max(365).optional(),
    noticeWaiverApproved: z.boolean().optional(),
});

const reviewApprovalStage = async (req, res, next) => {
    try {
        const data = reviewStageSchema.parse(req.body);
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        if (['APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED'].includes(request.status)) {
            throw new AppError(`This exit request has already been ${request.status.toLowerCase()}`, 400, 'ALREADY_DECIDED');
        }

        await assertNotSelfReview(req, request.employee);

        const employee = await Employee.findById(request.employee).populate('manager', 'fullName officialEmail');
        if (!employee) throw new AppError('Employee not found', 404, 'NOT_FOUND');

        const reviewerUser = await User.findById(req.user.userId).select('email role');
        const isUserElevated = isElevated(req.user.role);

        // Find matching stage
        let stageIdx = request.approvalStages.findIndex(s => s.stage === data.stage);
        if (stageIdx === -1) {
            // Create stage if not present
            request.approvalStages.push({
                stage: data.stage,
                title: data.stage === 'MANAGER' ? 'Reporting Manager Review' : (data.stage === 'HR' ? 'HR Review' : 'Executive Leadership Approval'),
                status: 'PENDING',
            });
            stageIdx = request.approvalStages.length - 1;
        }

        const stageObj = request.approvalStages[stageIdx];
        stageObj.actionBy = req.user.userId;
        stageObj.actionAt = new Date();
        stageObj.action = data.action;
        stageObj.notes = data.notes || '';
        stageObj.internalComments = data.internalComments || '';

        // Last working date override / Notice period override
        if (data.confirmedLastWorkingDate) {
            const confirmedDate = new Date(data.confirmedLastWorkingDate);
            stageObj.overriddenLastWorkingDate = confirmedDate;
            request.confirmedLastWorkingDate = confirmedDate;
        }
        if (data.overrideNoticePeriodDays !== undefined) {
            stageObj.overrideNoticePeriodDays = data.overrideNoticePeriodDays;
            request.noticePeriodDays = data.overrideNoticePeriodDays;
        }
        if (data.noticeWaiverApproved !== undefined) {
            request.noticeWaiverApproved = data.noticeWaiverApproved;
        }

        const confirmedLwd = request.confirmedLastWorkingDate || request.requestedLastWorkingDate;

        if (data.action === 'REJECT') {
            stageObj.status = 'REJECTED';
            request.status = 'REJECTED';
            request.currentApprovalStage = 'REJECTED';
            request.rejectionReason = data.notes || 'Declined by reviewer';
            request.reviewedBy = req.user.userId;
            request.reviewedAt = new Date();

            request.auditLogs.push({
                action: 'EXIT_REQUEST_REJECTED',
                performedBy: req.user.userId,
                performedByName: reviewerUser.email,
                role: req.user.role,
                timestamp: new Date(),
                ip: req.ip,
                details: { stage: data.stage, reason: data.notes, internalComments: data.internalComments }
            });

            await request.save();

            // EMAIL 3: Send Rejection Notification to Employee
            if (employee.officialEmail) {
                exitEmailService.sendExitRejectionNotification(employee.officialEmail, employee.fullName, {
                    rejectionReason: data.notes || 'Operational constraints',
                    reviewerComments: data.internalComments,
                    nextAction: 'Please contact HR or your Reporting Manager for further clarification.'
                }).catch(e => console.error('[email] rejection email failed:', e.message));
            }

            if (employee.user) {
                Notification.create({
                    user: employee.user,
                    type: 'EXIT_REQUEST_REJECTED',
                    title: 'Resignation Request Rejected',
                    message: `Your resignation request has been rejected. Reason: ${data.notes || 'Please consult HR.'}`,
                    relatedModel: 'ExitRequest',
                    relatedId: request._id,
                }).catch(e => console.error('Notification create failed:', e.message));
            }

            await auditService.log(req, {
                action: 'EXIT_REQUEST_REJECTED',
                module: 'EXIT',
                recordId: String(request._id),
                recordLabel: employee.fullName,
            });

            return res.json({ data: request, message: 'Exit request rejected.' });
        }

        if (data.action === 'REQUEST_CHANGES') {
            stageObj.status = 'CHANGES_REQUESTED';
            request.status = 'CHANGES_REQUESTED';
            request.auditLogs.push({
                action: 'EXIT_CHANGES_REQUESTED',
                performedBy: req.user.userId,
                performedByName: reviewerUser.email,
                role: req.user.role,
                timestamp: new Date(),
                ip: req.ip,
                details: { stage: data.stage, notes: data.notes, internalComments: data.internalComments }
            });
            await request.save();

            if (employee.user) {
                Notification.create({
                    user: employee.user,
                    type: 'EXIT_CHANGES_REQUESTED',
                    title: 'Changes Requested on Resignation',
                    message: `Approver requested modifications: ${data.notes}`,
                    relatedModel: 'ExitRequest',
                    relatedId: request._id,
                }).catch(e => console.error('Notification create failed:', e.message));
            }

            return res.json({ data: request, message: 'Requested changes from employee.' });
        }

        // Action is APPROVE
        stageObj.status = 'APPROVED';

        // Check if there are subsequent stages
        const hasNextStage = stageIdx < request.approvalStages.length - 1;
        const isLeadershipStage = data.stage === 'LEADERSHIP' || isUserElevated;

        if (hasNextStage && !isLeadershipStage) {
            // Advance to next approval stage
            const nextStageObj = request.approvalStages[stageIdx + 1];
            request.status = 'UNDER_REVIEW';
            request.currentApprovalStage = nextStageObj.stage === 'HR' ? 'HR_REVIEW' : 'LEADERSHIP_APPROVAL';

            request.auditLogs.push({
                action: `STAGE_${data.stage}_APPROVED`,
                performedBy: req.user.userId,
                performedByName: reviewerUser.email,
                role: req.user.role,
                timestamp: new Date(),
                ip: req.ip,
                details: { stage: data.stage, notes: data.notes, nextStage: request.currentApprovalStage }
            });

            await request.save();

            // Notify next approver
            const nextRoles = nextStageObj.stage === 'HR' ? ['HR_ADMIN'] : ['FOUNDER_CEO', 'CTO', 'SUPER_ADMIN'];
            const nextUsers = await User.find({ role: { $in: nextRoles }, isActive: true }).select('email _id').lean();
            for (const nu of nextUsers) {
                Notification.create({
                    user: nu._id,
                    type: 'EXIT_STAGE_NEEDS_REVIEW',
                    title: `Exit Request Awaiting ${nextStageObj.title}`,
                    message: `${employee.fullName}'s resignation was approved at ${stageObj.title} and now awaits your review.`,
                    relatedModel: 'ExitRequest',
                    relatedId: request._id,
                }).catch(e => console.error('Notification failed:', e.message));
            }

            return res.json({ data: request, message: `Approved at ${stageObj.title}. Moved to ${nextStageObj.title}.` });
        }

        // FINAL APPROVAL: All stages complete or elevated override
        if (isUserElevated) {
            // Mark all remaining stages as approved/skipped
            request.approvalStages.forEach(s => {
                if (s.status === 'PENDING') s.status = 'APPROVED';
            });
        }

        request.status = 'APPROVED';
        request.currentApprovalStage = 'APPROVED';
        request.reviewedBy = req.user.userId;
        request.reviewedAt = new Date();

        // Update employee record
        employee.dateOfExit = confirmedLwd;
        employee.exitReason = request.reason;
        employee.status = 'NOTICE_PERIOD';
        await employee.save();

        // Seed offboarding tasks for checklist
        const tasksCreated = await seedTemplate('offboarding', employee, confirmedLwd);

        request.auditLogs.push({
            action: 'EXIT_REQUEST_APPROVED',
            performedBy: req.user.userId,
            performedByName: reviewerUser.email,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: {
                confirmedLastWorkingDate: confirmedLwd,
                tasksCreated,
                approvedByRole: req.user.role
            }
        });

        await request.save();

        // -------------------------------------------------------------
        // AUTOMATED EMAIL 2: Resignation Request Approved (To Employee)
        // -------------------------------------------------------------
        if (employee.officialEmail) {
            exitEmailService.sendExitApprovalNotification(employee.officialEmail, employee.fullName, {
                lastWorkingDate: confirmedLwd,
                noticePeriodDays: request.noticePeriodDays,
                managerName: employee.manager?.fullName || 'Assigned Manager',
                hrContactEmail: 'hr@dutylaunch.com',
            }).catch(e => console.error('[email] exit approval email failed:', e.message));
        }

        // -------------------------------------------------------------
        // AUTOMATED EMAIL 4: Exit Process Started (To IT, Payroll, Admin, HR, Security)
        // -------------------------------------------------------------
        const departmentAlertDetails = {
            employeeName: employee.fullName,
            employeeCode: employee.employeeCode,
            department: employee.department,
            designation: employee.designation,
            lastWorkingDate: confirmedLwd,
        };

        const deptUsers = await User.find({
            role: { $in: ['IT_HEAD', 'FINANCE', 'HR_ADMIN', 'FOUNDER_CEO', 'CTO'] },
            isActive: true,
        }).select('email role').lean();

        for (const du of deptUsers) {
            exitEmailService.sendExitInitiatedDepartmentAlert(du.email, du.role, departmentAlertDetails).catch(e => {
                console.error(`[email] exit department notification failed for ${du.email}:`, e.message);
            });
        }

        if (employee.user) {
            Notification.create({
                user: employee.user,
                type: 'EXIT_REQUEST_APPROVED',
                title: 'Resignation Approved - Notice Period Started',
                message: `Your resignation request has been approved. Confirmed Last Working Day: ${confirmedLwd.toLocaleDateString('en-IN')}. Please complete your offboarding checklist.`,
                relatedModel: 'ExitRequest',
                relatedId: request._id,
            }).catch(e => console.error('Notification failed:', e.message));
        }

        await auditService.log(req, {
            action: 'EXIT_REQUEST_APPROVED',
            module: 'EXIT',
            recordId: String(request._id),
            recordLabel: employee.fullName,
            newValue: { dateOfExit: confirmedLwd, tasksCreated }
        });

        res.json({ data: request, message: 'Exit request fully approved! Offboarding checklist initialized.' });
    } catch (err) {
        next(err);
    }
};
exports.reviewApprovalStage = reviewApprovalStage;

/**
 * 7. OFFBOARDING CHECKLIST ITEM UPDATE
 */
const updateChecklistItem = async (req, res, next) => {
    try {
        const { taskId, status, remarks } = req.body;
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        const item = request.offboardingChecklist.find(c => c.taskId === taskId || String(c._id) === taskId);
        if (!item) throw new AppError('Checklist item not found', 404, 'NOT_FOUND');

        item.status = status;
        if (remarks !== undefined) item.remarks = remarks;
        if (status === 'COMPLETED') {
            item.completedBy = req.user.userId;
            item.completedAt = new Date();
        } else {
            item.completedBy = undefined;
            item.completedAt = undefined;
        }

        request.auditLogs.push({
            action: 'CHECKLIST_ITEM_UPDATED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { taskName: item.taskName, status, remarks }
        });

        await request.save();
        res.json({ data: request, message: `Checklist item '${item.taskName}' updated to ${status}.` });
    } catch (err) {
        next(err);
    }
};
exports.updateChecklistItem = updateChecklistItem;

/**
 * 8. ASSET RETURN STATUS UPDATE
 */
const updateAssetReturn = async (req, res, next) => {
    try {
        const { assetReturnId, status, condition, deductionAmount, remarks } = req.body;
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        const item = request.assetReturns.find(a => String(a._id) === assetReturnId || a.assetCode === assetReturnId);
        if (!item) throw new AppError('Asset item not found in exit record', 404, 'NOT_FOUND');

        item.status = status;
        if (condition !== undefined) item.condition = condition;
        if (deductionAmount !== undefined) item.deductionAmount = Number(deductionAmount);
        if (remarks !== undefined) item.remarks = remarks;

        if (status === 'Returned') {
            item.returnedDate = new Date();
            item.verifiedBy = req.user.userId;
        }

        // If asset is linked to the real Asset collection, update it as well
        if (item.asset) {
            const assetObj = await Asset.findById(item.asset);
            if (assetObj) {
                assetObj.status = status === 'Returned' ? 'RETURNED' : (status === 'Damaged' ? 'DAMAGED' : (status === 'Lost' ? 'LOST' : assetObj.status));
                if (status === 'Returned') assetObj.assignedTo = undefined;
                await assetObj.save();
            }
        }

        // Recalculate asset deductions in FNF
        const totalAssetDeductions = request.assetReturns.reduce((acc, curr) => acc + (curr.deductionAmount || 0), 0);
        if (request.fnfDetails) {
            request.fnfDetails.assetDeductions = totalAssetDeductions;
            const earnings = request.fnfDetails.totalEarnings || 0;
            const deductions = (request.fnfDetails.noticeRecovery || 0) + totalAssetDeductions + (request.fnfDetails.otherDeductions || 0);
            request.fnfDetails.totalDeductions = deductions;
            request.fnfDetails.netSettlementAmount = Math.max(0, earnings - deductions);
        }

        request.auditLogs.push({
            action: 'ASSET_RETURN_UPDATED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { assetName: item.name, status, condition, deductionAmount }
        });

        await request.save();
        res.json({ data: request, message: `Asset '${item.name}' status updated to ${status}.` });
    } catch (err) {
        next(err);
    }
};
exports.updateAssetReturn = updateAssetReturn;

/**
 * 9. EMAIL 5: SEND PENDING ASSETS REMINDER
 */
const sendAssetReminder = async (req, res, next) => {
    try {
        const request = await ExitRequest.findById(req.params.id).populate('employee', 'fullName officialEmail');
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        const pendingAssets = request.assetReturns.filter(a => a.status === 'Pending');
        if (pendingAssets.length === 0) {
            return res.json({ message: 'All company assets have already been returned.' });
        }

        const employee = request.employee;
        if (employee?.officialEmail) {
            await exitEmailService.sendPendingAssetsReminder(employee.officialEmail, employee.fullName, {
                pendingAssetsList: pendingAssets,
                lastWorkingDate: request.confirmedLastWorkingDate || request.requestedLastWorkingDate,
            });
        }

        request.auditLogs.push({
            action: 'ASSET_REMINDER_EMAIL_SENT',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { pendingAssetsCount: pendingAssets.length }
        });
        await request.save();

        res.json({ message: `Asset return reminder sent to ${employee.fullName} (${employee.officialEmail}).` });
    } catch (err) {
        next(err);
    }
};
exports.sendAssetReminder = sendAssetReminder;

/**
 * 10. PAYROLL & FNF: Calculate or Update FNF Settlement
 */
const calculateOrUpdateFNF = async (req, res, next) => {
    try {
        const request = await ExitRequest.findById(req.params.id).populate('employee', 'fullName');
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        const b = req.body;
        const fnf = request.fnfDetails || {};

        if (b.payableDays !== undefined) fnf.payableDays = Number(b.payableDays);
        if (b.monthlyGross !== undefined) fnf.monthlyGross = Number(b.monthlyGross);
        if (b.basicSalary !== undefined) fnf.basicSalary = Number(b.basicSalary);
        if (b.earnedSalary !== undefined) fnf.earnedSalary = Number(b.earnedSalary);
        if (b.leaveBalanceDays !== undefined) fnf.leaveBalanceDays = Number(b.leaveBalanceDays);
        if (b.leaveEncashment !== undefined) fnf.leaveEncashment = Number(b.leaveEncashment);
        if (b.noticeShortfallDays !== undefined) fnf.noticeShortfallDays = Number(b.noticeShortfallDays);
        if (b.noticeRecovery !== undefined) fnf.noticeRecovery = Number(b.noticeRecovery);
        if (b.bonus !== undefined) fnf.bonus = Number(b.bonus);
        if (b.incentives !== undefined) fnf.incentives = Number(b.incentives);
        if (b.gratuity !== undefined) fnf.gratuity = Number(b.gratuity);
        if (b.otherDeductions !== undefined) fnf.otherDeductions = Number(b.otherDeductions);
        if (b.otherDeductionsNote !== undefined) fnf.otherDeductionsNote = b.otherDeductionsNote;
        if (b.remarks !== undefined) fnf.remarks = b.remarks;

        // Auto sums
        const totalEarnings = (fnf.earnedSalary || 0) + (fnf.leaveEncashment || 0) + (fnf.bonus || 0) + (fnf.incentives || 0) + (fnf.gratuity || 0);
        const totalDeductions = (fnf.noticeRecovery || 0) + (fnf.assetDeductions || 0) + (fnf.otherDeductions || 0);
        fnf.totalEarnings = totalEarnings;
        fnf.totalDeductions = totalDeductions;
        fnf.netSettlementAmount = Math.max(0, totalEarnings - totalDeductions);

        fnf.status = 'CALCULATED';
        fnf.calculatedBy = req.user.userId;
        fnf.calculatedAt = new Date();

        request.fnfDetails = fnf;
        request.auditLogs.push({
            action: 'FNF_SETTLEMENT_CALCULATED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { netSettlementAmount: fnf.netSettlementAmount, totalEarnings, totalDeductions }
        });

        await request.save();
        res.json({ data: request, message: 'FNF calculation updated successfully.' });
    } catch (err) {
        next(err);
    }
};
exports.calculateOrUpdateFNF = calculateOrUpdateFNF;

/**
 * 11. PAYROLL: Approve FNF Settlement
 */
const approveFNF = async (req, res, next) => {
    try {
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        if (!request.fnfDetails) throw new AppError('FNF has not been calculated yet', 400, 'FNF_NOT_CALCULATED');

        request.fnfDetails.status = 'APPROVED';
        request.fnfDetails.approvedBy = req.user.userId;
        request.fnfDetails.approvedAt = new Date();

        request.auditLogs.push({
            action: 'FNF_SETTLEMENT_APPROVED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { netSettlementAmount: request.fnfDetails.netSettlementAmount }
        });

        await request.save();
        res.json({ data: request, message: 'FNF settlement approved.' });
    } catch (err) {
        next(err);
    }
};
exports.approveFNF = approveFNF;

/**
 * 12. PAYROLL: Record FNF Payment
 */
const recordFNFPayment = async (req, res, next) => {
    try {
        const { paymentReference, paidDate } = req.body;
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        if (!request.fnfDetails) throw new AppError('FNF has not been calculated', 400, 'FNF_NOT_CALCULATED');

        request.fnfDetails.status = 'PAID';
        request.fnfDetails.paidDate = paidDate ? new Date(paidDate) : new Date();
        request.fnfDetails.paymentReference = paymentReference || 'BANK-TRANSFER';

        request.auditLogs.push({
            action: 'FNF_PAYMENT_RECORDED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { paymentReference, paidDate: request.fnfDetails.paidDate }
        });

        await request.save();
        res.json({ data: request, message: 'FNF payment recorded successfully.' });
    } catch (err) {
        next(err);
    }
};
exports.recordFNFPayment = recordFNFPayment;

/**
 * 13. COMPLETE EXIT FORMALITIES
 * (Generates Documents, Disables Account, Sends Final Emails, Archives Profile)
 */
const completeExitRequest = async (req, res, next) => {
    try {
        const request = await ExitRequest.findById(req.params.id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');
        if (request.status === 'COMPLETED') throw new AppError('This exit is already completed', 400, 'ALREADY_COMPLETED');

        await assertNotSelfReview(req, request.employee);

        const employee = await Employee.findById(request.employee).populate('user');
        if (!employee) throw new AppError('Employee not found', 404, 'NOT_FOUND');

        // Check unreturned assets (can be overridden by leadership/HR)
        const pendingAssets = request.assetReturns.filter(a => a.status === 'Pending');
        if (pendingAssets.length > 0 && !isElevated(req.user.role)) {
            // Warn if assets still pending unless elevated leadership completes
            console.warn(`[exit] completing with ${pendingAssets.length} unreturned assets`);
        }

        // Set completed state
        request.status = 'COMPLETED';
        request.currentApprovalStage = 'COMPLETED';
        request.completedAt = new Date();

        // Disable employee login account
        if (employee.user) {
            const userObj = await User.findById(employee.user._id);
            if (userObj) {
                userObj.isActive = false;
                userObj.lockReason = 'Exit Completed - Employment Concluded';
                userObj.lockedBy = req.user.userId;
                userObj.lockedUntil = undefined;
                await userObj.save();

                request.accountDisabled = true;
                request.accountDisabledAt = new Date();
                request.accountDisabledBy = req.user.userId;
            }
        }

        // Set employee status to INACTIVE
        employee.status = 'INACTIVE';
        employee.dateOfExit = request.confirmedLastWorkingDate || request.requestedLastWorkingDate || new Date();
        await employee.save();

        // Mark document generated timestamps
        request.documents = {
            relievingLetterUrl: `/api/exit-requests/${request._id}/documents/relieving`,
            relievingLetterGeneratedAt: new Date(),
            experienceLetterUrl: `/api/exit-requests/${request._id}/documents/experience`,
            experienceLetterGeneratedAt: new Date(),
            fnfStatementUrl: `/api/exit-requests/${request._id}/documents/fnf`,
            fnfStatementGeneratedAt: new Date(),
            exitCertificateUrl: `/api/exit-requests/${request._id}/documents/certificate`,
            exitCertificateGeneratedAt: new Date(),
        };

        request.auditLogs.push({
            action: 'EXIT_FORMALITIES_COMPLETED',
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: {
                accountDisabled: true,
                employeeStatus: 'INACTIVE',
                documentsGenerated: true,
            }
        });

        await request.save();

        // -------------------------------------------------------------
        // AUTOMATED EMAIL 7: Exit Completed Notification (To Employee)
        // -------------------------------------------------------------
        if (employee.officialEmail) {
            exitEmailService.sendExitCompletedNotification(employee.officialEmail, employee.fullName, {
                lastWorkingDate: employee.dateOfExit,
                supportEmail: 'support@dutylaunch.com',
            }).catch(e => console.error('[email] exit completed email failed:', e.message));

            exitEmailService.sendFinalWorkingDayFarewell(employee.officialEmail, employee.fullName, {
                managerName: 'DutyLaunch Leadership',
                hrContactEmail: 'hr@dutylaunch.com'
            }).catch(e => console.error('[email] farewell email failed:', e.message));
        }

        await auditService.log(req, {
            action: 'EXIT_REQUEST_COMPLETED',
            module: 'EXIT',
            recordId: String(request._id),
            recordLabel: employee.fullName,
            newValue: { status: 'COMPLETED', accountDisabled: true }
        });

        res.json({
            data: request,
            message: 'Exit formalities successfully completed. Employee account deactivated and documents generated.'
        });
    } catch (err) {
        next(err);
    }
};
exports.completeExitRequest = completeExitRequest;

/**
 * 14. DOWNLOAD / STREAM EXIT DOCUMENTS (PDF)
 */
const downloadExitDocument = async (req, res, next) => {
    try {
        const { id, docType } = req.params;
        assertObjectId(id, 'exit request id');

        const request = await ExitRequest.findById(id);
        if (!request) throw new AppError('Exit request not found', 404, 'NOT_FOUND');

        const employee = await Employee.findById(request.employee).lean();
        if (!employee) throw new AppError('Employee not found', 404, 'NOT_FOUND');

        let pdfBuffer;
        let filename;

        switch (docType) {
            case 'relieving':
                pdfBuffer = await exitDocumentService.generateRelievingLetter(request, employee);
                filename = `Relieving_Letter_${employee.employeeCode || 'DL'}_${employee.fullName.replace(/\s+/g, '_')}.pdf`;
                break;
            case 'experience':
                pdfBuffer = await exitDocumentService.generateExperienceLetter(request, employee);
                filename = `Experience_Certificate_${employee.employeeCode || 'DL'}_${employee.fullName.replace(/\s+/g, '_')}.pdf`;
                break;
            case 'fnf':
                pdfBuffer = await exitDocumentService.generateFNFStatement(request, employee);
                filename = `FNF_Statement_${employee.employeeCode || 'DL'}_${employee.fullName.replace(/\s+/g, '_')}.pdf`;
                break;
            case 'certificate':
                pdfBuffer = await exitDocumentService.generateExitCertificate(request, employee);
                filename = `Exit_Clearance_Certificate_${employee.employeeCode || 'DL'}_${employee.fullName.replace(/\s+/g, '_')}.pdf`;
                break;
            default:
                throw new AppError('Invalid document type requested', 400, 'INVALID_DOC_TYPE');
        }

        // Audit log download
        request.auditLogs.push({
            action: `DOCUMENT_DOWNLOADED_${docType.toUpperCase()}`,
            performedBy: req.user.userId,
            performedByName: req.user.email || req.user.role,
            role: req.user.role,
            timestamp: new Date(),
            ip: req.ip,
            details: { docType, filename }
        });
        await request.save();

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
        res.send(pdfBuffer);
    } catch (err) {
        next(err);
    }
};
exports.downloadExitDocument = downloadExitDocument;
