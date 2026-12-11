"use strict";
const { Router } = require("express");
const _authRoutes = require("./auth");
const _employeeRoutes = require("./employees");
const authRoutes = _authRoutes.default || _authRoutes;
const employeeRoutes = _employeeRoutes.default || _employeeRoutes;

const { authenticate, authorize, requireOnboardingApproved, requireMasterAdmin, requireCompanySuperAdmin, requireTenant, requireFeature } = require("../middleware/auth");
const masterAdminController = require("../controllers/masterAdminController");
const organizationController = require("../controllers/organizationController");
const payslipTemplateController = require("../controllers/payslipTemplateController");
const documentTemplateController = require("../controllers/documentTemplateController");
const learningController = require("../controllers/learningController");

// Controllers
const dashboardController = require("../controllers/dashboardController");
const leaveController = require("../controllers/leaveController");
const attendanceController = require("../controllers/attendanceController");
const payrollController = require("../controllers/payrollController");
const documentController = require("../controllers/documentController");
const contentController = require("../controllers/contentController");
const notificationController = require("../controllers/notificationController");
const assetController = require("../controllers/assetController");
const taskController = require("../controllers/taskController");
const reportController = require("../controllers/reportController");
const compensationController = require("../controllers/compensationController");
const onboardingProfileController = require("../controllers/onboardingProfileController");
const attendanceRequestController = require("../controllers/attendanceRequestController");
const shiftController = require("../controllers/shiftController");
const trainingController = require("../controllers/trainingController");
const performanceController = require("../controllers/performanceController");
const exitRequestController = require("../controllers/exitRequestController");
const orgSettingsController = require("../controllers/orgSettingsController");
const remoteWorkController = require("../controllers/remoteWorkController");
const leadController = require("../controllers/leadController");
// Loaded defensively: if this new file hasn't been deployed yet (e.g. it was
// missed in a git push, since it's a brand-new file rather than an edit to
// an existing one), the whole server would otherwise crash on boot with
// "Cannot find module '../controllers/diagnosticsController'". Instead we
// log a warning and disable just the /diagnostics/data-health route below.
let diagnosticsController = null;
try {
    diagnosticsController = require("../controllers/diagnosticsController");
} catch (err) {
    console.error("[routes/index] diagnosticsController.js not found — /api/diagnostics/data-health will return 503 until HRMS-server/controllers/diagnosticsController.js is deployed.", err.message);
}
// Same defensive load, same reason — accountAccessController.js is a
// brand-new file (the manual lock/unlock feature) and a deploy that misses
// it must NOT take the entire server down. Missing → the three
// /api/account-access/* routes below return 503 instead of crashing boot.
let accountAccessController = null;
try {
    accountAccessController = require("../controllers/accountAccessController");
} catch (err) {
    console.error("[routes/index] accountAccessController.js not found — /api/account-access/* will return 503 until HRMS-server/controllers/accountAccessController.js is deployed.", err.message);
}
const dailyReportController = require("../controllers/dailyReportController");
const appointmentLetterController = require("../controllers/appointmentLetterController");

// Unwrap TS default exports from compiled controllers
function unwrap(m) { return m.default || m; }
const dc = unwrap(dashboardController);
const lc = unwrap(leaveController);
const ac = unwrap(attendanceController);
const pc = unwrap(payrollController);
const docc = unwrap(documentController);
const cc = unwrap(contentController);
const nc = unwrap(notificationController);
const assc = unwrap(assetController);
const tc = unwrap(taskController);
const rc = unwrap(reportController);
const compc = unwrap(compensationController);
const oc = unwrap(onboardingProfileController);
const arc = unwrap(attendanceRequestController);
const sc = unwrap(shiftController);
const trc = unwrap(trainingController);
const perfC = unwrap(performanceController);
const exitC = unwrap(exitRequestController);
const orgC = unwrap(orgSettingsController);
const rwc = unwrap(remoteWorkController);
// Not unwrapped like the others above — it can be null (see the defensive
// require at the top of this file), and unwrap() would throw on null.
const aac = accountAccessController ? unwrap(accountAccessController) : null;
const ACCOUNT_ACCESS_NOT_DEPLOYED = (req, res) => res.status(503).json({ error: { code: 'NOT_DEPLOYED', message: 'accountAccessController.js has not been deployed to this server yet.' } });

const _upload = require("../middleware/upload");
const upload = _upload.upload || _upload.default || _upload;

const roles = require("../utils/roles");

const HR = roles.HR_ROLES;
const HR_MANAGER = roles.HR_MANAGER_ROLES;
const PAYROLL = roles.PAYROLL_WRITE_ROLES;
const PAYROLL_VIEW = roles.PAYROLL_VIEW_ROLES;
const COMPENSATION_REQUEST = roles.COMPENSATION_REQUESTER_ROLES;
const COMPENSATION_APPROVE = roles.COMPENSATION_APPROVER_ROLES;
const REPORTS = roles.REPORT_ROLES;
const AUDIT = roles.AUDIT_ROLES;
const REMOTE_WORK_APPROVER = roles.REMOTE_WORK_APPROVER_ROLES;
// Who may lock/unlock accounts. Per spec: "HR, CTO, Project Head and CEO" —
// HR_ROLES is exactly that set (ELEVATED_ROLES [FOUNDER_CEO, CTO,
// SUPER_ADMIN] + HR_ADMIN + PROJECT_HEAD), reused rather than duplicated.
const ACCOUNT_ACCESS = roles.HR_ROLES;

const router = Router();

// ─── Auth & employees ────────────────────────────────────────────────────────
router.use('/auth', authRoutes);
router.use('/employees', employeeRoutes);

// ─── Dashboard ───────────────────────────────────────────────────────────────
router.get('/dashboard/stats', authenticate, dc.getDashboardStats);

// ─── Leave ───────────────────────────────────────────────────────────────────
router.get('/leave/types', authenticate, lc.getLeaveTypes);
router.post('/leave/types', authenticate, authorize(...HR), lc.createLeaveType);
router.patch('/leave/types/:id', authenticate, authorize(...HR), lc.updateLeaveType);
router.get('/leave/stats', authenticate, requireOnboardingApproved(), lc.getLeaveStats);
router.get('/leave/requests', authenticate, requireOnboardingApproved(), lc.getLeaveRequests);
router.post('/leave/requests', authenticate, requireOnboardingApproved(), lc.createLeaveRequest);
router.patch('/leave/requests/:id/approve', authenticate, authorize(...HR_MANAGER), lc.approveLeave);
router.patch('/leave/requests/:id/reject', authenticate, authorize(...HR_MANAGER), lc.rejectLeave);
router.patch('/leave/requests/:id/cancel', authenticate, requireOnboardingApproved(), lc.cancelLeave);
router.get('/leave/balances/me', authenticate, requireOnboardingApproved(), lc.getMyLeaveBalances);
router.get('/leave/balances/:employeeId', authenticate, lc.getLeaveBalances);
router.get('/leave/holidays', authenticate, lc.getHolidays);
router.post('/leave/holidays', authenticate, authorize(...HR), lc.createHoliday);
router.patch('/leave/holidays/:id', authenticate, authorize(...HR), lc.updateHoliday);
router.delete('/leave/holidays/:id', authenticate, authorize(...HR), lc.deleteHoliday);

// ─── Attendance ──────────────────────────────────────────────────────────────
router.get('/attendance', authenticate, requireOnboardingApproved(), ac.getAttendance);
// Who the dashboard's "Absent Today" tile is counting, by name — see
// attendanceController.getAbsentees for why this had to be its own
// endpoint rather than a status filter on GET /attendance.
router.get('/attendance/absentees', authenticate, requireOnboardingApproved(), ac.getAbsentees);
router.get('/attendance/stats', authenticate, requireOnboardingApproved(), ac.getAttendanceStats);
router.get('/attendance/me/today', authenticate, requireOnboardingApproved(), ac.getMyToday);
router.post('/attendance', authenticate, authorize(...HR), ac.markAttendance);
router.post('/attendance/checkin', authenticate, requireOnboardingApproved(), ac.checkIn);
router.post('/attendance/checkout', authenticate, requireOnboardingApproved(), ac.checkOut);
router.post('/attendance/checkout/undo', authenticate, requireOnboardingApproved(), ac.undoCheckOut);
router.post('/attendance/break/start', authenticate, requireOnboardingApproved(), ac.breakIn);
router.post('/attendance/break/end', authenticate, requireOnboardingApproved(), ac.breakOut);
router.patch('/attendance/:id', authenticate, authorize(...HR), ac.updateAttendance);
router.post('/attendance/requests', authenticate, requireOnboardingApproved(), arc.createRequest);
router.get('/attendance/requests', authenticate, authorize(...REPORTS), arc.listRequests);
router.get('/attendance/requests/:id', authenticate, authorize(...REPORTS), arc.getRequest);
router.patch('/attendance/requests/:id/approve', authenticate, authorize(...HR), arc.approveRequest);
router.patch('/attendance/requests/:id/reject', authenticate, authorize(...HR), arc.rejectRequest);
router.get('/shifts', authenticate, sc.listShifts);
router.post('/shifts', authenticate, authorize(...HR), sc.createShift);
router.patch('/shifts/:id', authenticate, authorize(...HR), sc.updateShift);
router.patch('/employees/:id/shift', authenticate, authorize(...HR), sc.assignShift);

// ─── Payroll ─────────────────────────────────────────────────────────────────
router.get('/payroll/summary', authenticate, authorize(...PAYROLL_VIEW), pc.getPayrollSummary);
router.get('/payroll/salary', authenticate, authorize(...PAYROLL_VIEW), pc.listSalaryStructures);
router.get('/payroll/salary/:employeeId', authenticate, requireOnboardingApproved(), pc.getSalaryStructures);
router.post('/payroll/salary/:employeeId', authenticate, authorize(...PAYROLL), pc.createSalaryStructure);
router.get('/payroll/payslips', authenticate, requireOnboardingApproved(), pc.getPayslips);
router.post('/payroll/payslips/generate', authenticate, authorize(...PAYROLL), pc.generatePayslip);
router.post('/payroll/payslips/generate-bulk', authenticate, authorize(...PAYROLL), pc.generatePayslipsBulk);
router.patch('/payroll/payslips/:id/status', authenticate, authorize(...PAYROLL), pc.updatePayslipStatus);
router.get('/payroll/payslips/:id/download', authenticate, requireOnboardingApproved(), pc.downloadPayslip);
router.get('/payroll/compensation-requests', authenticate, authorize(...PAYROLL_VIEW), compc.listRequests);
router.post('/payroll/compensation-requests', authenticate, authorize(...COMPENSATION_REQUEST), compc.createRequest);
router.get('/payroll/compensation-requests/:id', authenticate, authorize(...PAYROLL_VIEW), compc.getRequest);
router.patch('/payroll/compensation-requests/:id/approve', authenticate, authorize(...COMPENSATION_APPROVE), compc.approveRequest);
router.patch('/payroll/compensation-requests/:id/reject', authenticate, authorize(...COMPENSATION_APPROVE), compc.rejectRequest);
router.patch('/payroll/compensation-requests/:id/cancel', authenticate, authorize(...COMPENSATION_REQUEST), compc.cancelRequest);

// ─── Documents ───────────────────────────────────────────────────────────────
router.get('/documents', authenticate, requireOnboardingApproved(), docc.listDocuments);
router.get('/documents/stats', authenticate, docc.getDocumentStats);
router.post('/documents/upload', authenticate, requireOnboardingApproved(), upload.single('file'), docc.uploadDocument);
router.get('/documents/:id/download', authenticate, requireOnboardingApproved(), docc.downloadDocument);
router.patch('/documents/:id/verify', authenticate, authorize(...HR), docc.verifyDocument);
router.patch('/documents/:id/reject', authenticate, authorize(...HR), docc.rejectDocument);
router.patch('/documents/:id/archive', authenticate, authorize(...HR), docc.archiveDocument);
router.get('/employees/:id/documents', authenticate, requireOnboardingApproved(), docc.getDocuments);
router.get('/employees/:id/documents/checklist', authenticate, requireOnboardingApproved(), docc.getDocumentChecklist);
router.patch('/documents/:id/extracted-data', authenticate, requireOnboardingApproved(), docc.updateExtractedData);
router.get('/employees/:id/identity', authenticate, docc.getIdentityDocuments);
router.post('/employees/:id/identity', authenticate, authorize(...HR), docc.createIdentityDocument);
router.post('/employees/:id/identity/:docType/reveal', authenticate, authorize(...HR), docc.revealIdentityNumber);

// ─── Announcements ───────────────────────────────────────────────────────────
router.get('/announcements', authenticate, cc.getAnnouncements);
router.post('/announcements', authenticate, authorize(...HR), cc.createAnnouncement);
router.patch('/announcements/:id', authenticate, authorize(...HR), cc.updateAnnouncement);
router.delete('/announcements/:id', authenticate, authorize(...HR), cc.deleteAnnouncement);
router.post('/announcements/:id/read', authenticate, cc.markAnnouncementRead);

// ─── Policies ────────────────────────────────────────────────────────────────
router.get('/policies', authenticate, cc.getPolicies);
router.post('/policies', authenticate, authorize(...HR), cc.createPolicy);
router.get('/policies/:id', authenticate, cc.getPolicy);
router.patch('/policies/:id', authenticate, authorize(...HR), cc.updatePolicy);
router.patch('/policies/:id/publish', authenticate, authorize(...HR), cc.publishPolicy);
router.patch('/policies/:id/archive', authenticate, authorize(...HR), cc.archivePolicy);
router.post('/policies/:id/acknowledge', authenticate, cc.acknowledgePolicy);

// ─── Notifications ───────────────────────────────────────────────────────────
router.get('/notifications', authenticate, nc.getNotifications);
router.get('/notifications/preferences', authenticate, nc.getPreferences);
router.put('/notifications/preferences', authenticate, nc.updatePreferences);
router.post('/notifications/broadcast', authenticate, requireTenant(), authorize(...HR), nc.broadcastOrgNotification);
router.post('/notifications/trigger-reminders', authenticate, requireTenant(), authorize(...HR), nc.triggerAutomatedReminders);
router.patch('/notifications/read-all', authenticate, nc.markAllRead);
router.patch('/notifications/:id/read', authenticate, nc.markNotificationRead);

// ─── Audit ───────────────────────────────────────────────────────────────────
router.get('/audit/filters', authenticate, authorize(...AUDIT), nc.getAuditFilters);
router.get('/audit/export', authenticate, authorize(...AUDIT), nc.exportAuditLogs);
router.get('/audit', authenticate, authorize(...AUDIT), nc.getAuditLogs);
router.get('/audit/:id', authenticate, authorize(...AUDIT), nc.getAuditLog);

// ─── Assets ──────────────────────────────────────────────────────────────────
router.get('/assets', authenticate, requireOnboardingApproved(), assc.getAssets);
router.get('/assets/stats', authenticate, assc.getAssetStats);
router.get('/assets/export', authenticate, authorize(...HR), assc.bulkExport);
router.post('/assets', authenticate, authorize(...HR), assc.createAsset);
router.get('/assets/:id', authenticate, requireOnboardingApproved(), assc.getAsset);
router.patch('/assets/:id', authenticate, authorize(...HR), assc.updateAsset);
router.post('/assets/:id/assign', authenticate, authorize(...HR), assc.assignAsset);
router.post('/assets/:id/return', authenticate, authorize(...HR), assc.returnAsset);
router.get('/assets/:id/history', authenticate, requireOnboardingApproved(), assc.getAssetHistory);
router.get('/assets/:id/qr', authenticate, requireOnboardingApproved(), assc.getAssetQR);
router.get('/assets/:id/timeline', authenticate, requireOnboardingApproved(), assc.getAssetTimeline);
router.patch('/assets/:id/warranty', authenticate, authorize(...HR), assc.updateWarranty);
router.post('/assets/:id/lost', authenticate, authorize(...HR), assc.markAssetLost);
router.post('/assets/:id/transfer', authenticate, authorize(...HR), assc.transferAsset);

// ─── Onboarding ──────────────────────────────────────────────────────────────
router.get('/onboarding', authenticate, tc.getTaskOverview('onboarding'));
router.post('/onboarding', authenticate, authorize(...HR), tc.createTask('onboarding'));
router.get('/onboarding/:employeeId', authenticate, tc.getEmployeeTasks('onboarding'));
router.post('/onboarding/:employeeId/template', authenticate, authorize(...HR), tc.applyTemplate('onboarding'));
router.patch('/onboarding/task/:id', authenticate, tc.updateTask('onboarding'));
router.delete('/onboarding/task/:id', authenticate, authorize(...HR), tc.deleteTask('onboarding'));

// ─── Offboarding ─────────────────────────────────────────────────────────────
router.get('/offboarding', authenticate, requireOnboardingApproved(), tc.getTaskOverview('offboarding'));
router.post('/offboarding', authenticate, authorize(...HR), tc.createTask('offboarding'));
router.get('/offboarding/:employeeId', authenticate, requireOnboardingApproved(), tc.getEmployeeTasks('offboarding'));
router.get('/offboarding/:employeeId/clearance', authenticate, requireOnboardingApproved(), tc.getOffboardingClearance);
router.post('/offboarding/:employeeId/initiate', authenticate, authorize(...HR), tc.initiateOffboarding);
router.post('/offboarding/:employeeId/template', authenticate, authorize(...HR), tc.applyTemplate('offboarding'));
router.patch('/offboarding/task/:id', authenticate, requireOnboardingApproved(), tc.updateTask('offboarding'));
router.delete('/offboarding/task/:id', authenticate, authorize(...HR), tc.deleteTask('offboarding'));

// ─── Employee self-service onboarding ────────────────────────────────────────
router.get('/onboarding-profile/me', authenticate, oc.getMyOnboarding);
router.put('/onboarding-profile/me/step/:stepKey', authenticate, oc.saveOnboardingStep);
router.post('/onboarding-profile/me/submit', authenticate, oc.submitOnboarding);
router.get('/onboarding-profile', authenticate, authorize(...REPORTS), oc.listOnboardingSubmissions);
router.get('/onboarding-profile/:employeeId', authenticate, authorize(...REPORTS), oc.getOnboardingSubmission);
router.patch('/onboarding-profile/:employeeId/approve', authenticate, authorize(...HR), oc.approveOnboarding);
router.patch('/onboarding-profile/:employeeId/reject', authenticate, authorize(...HR), oc.rejectOnboarding);

// ─── Training ────────────────────────────────────────────────────────────────
router.get('/training/stats', authenticate, authorize(...HR), trc.getTrainingStats);
router.get('/training/assignments/me', authenticate, requireOnboardingApproved(), trc.getMyAssignments);
router.patch('/training/assignments/me/:id', authenticate, requireOnboardingApproved(), trc.updateMyAssignment);
router.get('/training', authenticate, authorize(...HR), trc.listTrainings);
router.post('/training', authenticate, authorize(...HR), upload.single('file'), trc.createTraining);
router.get('/training/:id', authenticate, authorize(...HR), trc.getTraining);
router.patch('/training/:id', authenticate, authorize(...HR), upload.single('file'), trc.updateTraining);
router.delete('/training/:id', authenticate, authorize(...HR), trc.deleteTraining);
router.post('/training/:id/assign', authenticate, authorize(...HR), trc.assignTraining);
router.get('/training/:id/assignees', authenticate, authorize(...HR), trc.getTrainingAssignees);
router.get('/training/:id/download', authenticate, requireOnboardingApproved(), trc.downloadTrainingFile);

// ─── Performance Reviews ─────────────────────────────────────────────────────
// PERF = HR reviewers + MANAGER. A MANAGER (Sales Team Lead) is admitted here
// but hard-scoped to their own direct reports inside performanceController
// (resolveReviewableScope / assertReviewableSubject) — see utils/roles.js
// PERFORMANCE_MANAGE_ROLES for why this isn't just added to HR.
const PERF = roles.PERFORMANCE_MANAGE_ROLES;
router.get('/performance-reviews/me', authenticate, requireOnboardingApproved(), perfC.getMyReviews);
router.get('/performance-reviews/stats', authenticate, authorize(...PERF), perfC.getPerformanceStats);
// Employees the caller may review (their team for a MANAGER) — for the create picker.
router.get('/performance-reviews/reviewable-employees', authenticate, authorize(...PERF), perfC.getReviewableEmployees);
router.get('/performance-reviews', authenticate, authorize(...PERF), perfC.listReviews);
router.post('/performance-reviews', authenticate, authorize(...PERF), perfC.createReview);
router.get('/performance-reviews/:id', authenticate, authorize(...PERF), perfC.getReview);
router.patch('/performance-reviews/:id', authenticate, authorize(...PERF), perfC.updateReview);
router.patch('/performance-reviews/:id/submit', authenticate, authorize(...PERF), perfC.submitReview);
router.patch('/performance-reviews/:id/complete', authenticate, authorize(...PERF), perfC.completeReview);
router.delete('/performance-reviews/:id', authenticate, authorize(...PERF), perfC.deleteReview);

// ─── Exit requests ───────────────────────────────────────────────────────────
router.post('/exit-requests/me', authenticate, requireOnboardingApproved(), upload.single('resignationLetter'), exitC.createExitRequest);
router.get('/exit-requests/me', authenticate, requireOnboardingApproved(), exitC.getMyExitRequests);
router.patch('/exit-requests/me/:id/cancel', authenticate, requireOnboardingApproved(), exitC.cancelExitRequest);
router.get('/exit-requests', authenticate, authorize(...HR_MANAGER, 'IT_HEAD', 'FINANCE'), exitC.listExitRequests);
router.get('/exit-requests/:id', authenticate, authorize(...HR_MANAGER, 'IT_HEAD', 'FINANCE'), exitC.getExitRequest);
router.patch('/exit-requests/:id/review-stage', authenticate, authorize(...HR_MANAGER), exitC.reviewApprovalStage);
router.patch('/exit-requests/:id/checklist-item', authenticate, authorize(...HR, 'IT_HEAD', 'FINANCE'), exitC.updateChecklistItem);
router.patch('/exit-requests/:id/asset-return', authenticate, authorize(...HR, 'IT_HEAD'), exitC.updateAssetReturn);
router.post('/exit-requests/:id/asset-reminder', authenticate, authorize(...HR, 'IT_HEAD'), exitC.sendAssetReminder);
router.patch('/exit-requests/:id/fnf/calculate', authenticate, authorize(...HR, 'FINANCE'), exitC.calculateOrUpdateFNF);
router.patch('/exit-requests/:id/fnf/approve', authenticate, authorize(...HR, 'FINANCE'), exitC.approveFNF);
router.patch('/exit-requests/:id/fnf/record-payment', authenticate, authorize(...HR, 'FINANCE'), exitC.recordFNFPayment);
router.patch('/exit-requests/:id/complete', authenticate, authorize(...HR), exitC.completeExitRequest);
router.get('/exit-requests/:id/documents/:docType', authenticate, exitC.downloadExitDocument);
// Backward compatibility aliases
router.patch('/exit-requests/:id/approve', authenticate, authorize(...HR), exitC.reviewApprovalStage);
router.patch('/exit-requests/:id/reject', authenticate, authorize(...HR), exitC.reviewApprovalStage);

// ─── Organization settings ───────────────────────────────────────────────────
router.get('/settings', authenticate, authorize(), orgC.getSettings);
router.patch('/settings', authenticate, requireCompanySuperAdmin(), orgC.updateSettings);
router.post('/settings/telegram/test', authenticate, authorize(), orgC.testTelegramNotification);
router.post('/settings/telegram/test-daily-report', authenticate, authorize(), orgC.testDailyReportTelegramNotification);

// ─── Remote Work Access (PART 3 of Mobile/Geo-Fencing restriction) ──────────
// Grant/list/revoke a temporary geo-fencing exception for an employee.
// Creating/revoking is restricted to REMOTE_WORK_APPROVER_ROLES (HR_ADMIN,
// PROJECT_HEAD, or elevated — see utils/roles.js); listing is open to any
// authenticated user so an employee can see their own approvals, and the
// controller/frontend narrow the query to `employeeId` for non-approvers.
router.get('/remote-work-approvals', authenticate, rwc.listApprovals);
// Company-wide employee search for the grant form — gated to approver
// roles only, see rwc.searchEmployeesForApproval for why this exists
// separately from GET /employees (fixes Project Heads not seeing all
// employees in the Remote Work Access picker).
router.get('/remote-work-approvals/employees', authenticate, authorize(...REMOTE_WORK_APPROVER), rwc.searchEmployeesForApproval);
router.post('/remote-work-approvals', authenticate, authorize(...REMOTE_WORK_APPROVER), rwc.createApproval);
router.post('/remote-work-approvals/:id/revoke', authenticate, authorize(...REMOTE_WORK_APPROVER), rwc.revokeApproval);

// ─── Account Access (manual lock / unlock) ──────────────────────────────────
// Lets HR, CTO, Project Head and CEO either restore access to an account the
// automatic 5-failed-attempts lockout has locked, or deliberately lock one
// themselves — see controllers/accountAccessController.js for the full
// rationale and safety rails.
router.get('/account-access/locked', authenticate, authorize(...ACCOUNT_ACCESS), aac ? aac.listLockedAccounts : ACCOUNT_ACCESS_NOT_DEPLOYED);
router.get('/account-access/search', authenticate, authorize(...ACCOUNT_ACCESS), aac ? aac.searchAccounts : ACCOUNT_ACCESS_NOT_DEPLOYED);
router.post('/account-access/:userId/lock', authenticate, authorize(...ACCOUNT_ACCESS), aac ? aac.lockAccount : ACCOUNT_ACCESS_NOT_DEPLOYED);
router.post('/account-access/:userId/unlock', authenticate, authorize(...ACCOUNT_ACCESS), aac ? aac.unlockAccount : ACCOUNT_ACCESS_NOT_DEPLOYED);

// ─── Data Health Check ────────────────────────────────────────────────────
// Read-only DB counts, surfaced through the app instead of requiring direct
// MongoDB Atlas access. authorize() with no list = elevated roles only
// (FOUNDER_CEO/CTO/SUPER_ADMIN) — see diagnosticsController.js.
router.get('/diagnostics/data-health', authenticate, authorize(), diagnosticsController
    ? diagnosticsController.getDataHealth
    : (req, res) => res.status(503).json({ error: { code: 'NOT_DEPLOYED', message: 'diagnosticsController.js has not been deployed to this server yet.' } }));

// ─── Sales Leads ─────────────────────────────────────────────────────────────
// NOTE: specific sub-paths BEFORE /:id to avoid route conflicts
//
// These routes are deliberately NOT behind requireOnboardingApproved(),
// unlike Attendance/Leave/Payroll/Documents/Exit/Training/Performance/Assets.
// The client (AuthContext.jsx ONBOARDING_LOCKED_ROUTES) already leaves
// '/sales-leads' OFF that locked list on purpose — a freshly hired Sales/
// Business Development employee needs to see and work their assigned leads
// right away, before HR has finished approving their onboarding paperwork.
// Previously these five routes still had requireOnboardingApproved() left
// on them, which contradicted that: the sidebar showed Sales Leads as
// unlocked, but every request to actually load a lead was silently 403'd
// for that reason, and the page had no idea why — it just rendered "No
// leads found" as if the account genuinely had zero leads. Removing the
// gate here is what makes the client's own unlocked-nav decision correct.
router.post('/leads/preview', authenticate, upload.single('file'), leadController.previewLeads);
router.post('/leads/upload', authenticate, upload.single('file'), leadController.uploadLeads);
// Management-only (checked inside the controller via canManage()) — re-splits
// every lead evenly across whoever is CURRENTLY an active Sales/Business
// Development employee. Fixes the case where a lead file was imported
// before someone joined the team: they never got any leads at import time,
// and nothing retroactively includes them until this runs (or a new file
// is imported).
router.post('/leads/rebalance', authenticate, leadController.rebalanceLeads);
// Management-only manual assignment: CEO/Admin hand-picks which sales
// employee a chosen set of leads goes to, instead of the automatic
// round-robin split above. See bulkAssignLeads() in leadController.js.
router.post('/leads/bulk-assign', authenticate, leadController.bulkAssignLeads);
router.get('/leads/stats', authenticate, leadController.getLeadStats);
// Sales Team Lead's team roster + per-rep lead progress (see
// leadController.getSalesTeamOverview) — must be registered BEFORE
// '/leads/:id' or "team-overview" would be captured as an :id.
router.get('/leads/team-overview', authenticate, leadController.getSalesTeamOverview);
router.get('/leads/archived', authenticate, leadController.getArchivedLeads);
router.patch('/leads/bulk-archive', authenticate, leadController.bulkArchiveLeads);
router.get('/leads/batches', authenticate, leadController.getUploadBatches);
router.delete('/leads/batch/:batch', authenticate, leadController.deleteBatch);
router.get('/leads', authenticate, leadController.getLeads);
router.get('/leads/:id', authenticate, leadController.getLead);
router.patch('/leads/:id/status', authenticate, leadController.updateLeadStatus);
router.patch('/leads/:id/assign', authenticate, leadController.reassignLead);
router.post('/leads/:id/reveal', authenticate, leadController.revealLead);
router.patch('/leads/:id/archive', authenticate, leadController.archiveLead);
router.patch('/leads/:id/restore', authenticate, leadController.restoreLead);

// ─── Daily Reports ───────────────────────────────────────────────────────────
router.get('/daily-reports/stats', authenticate, dailyReportController.getReportStats);
router.get('/daily-reports/me', authenticate, dailyReportController.getMyReports);
router.post('/daily-reports', authenticate, dailyReportController.createReport);
router.get('/daily-reports', authenticate, dailyReportController.getAllReports);
router.get('/daily-reports/:id', authenticate, dailyReportController.getReport);
router.patch('/daily-reports/:id', authenticate, dailyReportController.updateReport);
router.post('/daily-reports/:id/submit', authenticate, dailyReportController.submitReport);
router.post('/daily-reports/:id/review', authenticate, dailyReportController.reviewReport);

// ─── Appointment Letters ─────────────────────────────────────────────────────
router.post('/appointment-letters', authenticate, appointmentLetterController.createLetter);
router.get('/appointment-letters', authenticate, appointmentLetterController.listLetters);
router.get('/appointment-letters/:id', authenticate, appointmentLetterController.getLetter);
router.patch('/appointment-letters/:id', authenticate, appointmentLetterController.updateLetter);
router.post('/appointment-letters/:id/generate', authenticate, appointmentLetterController.generatePDF);
router.get('/appointment-letters/:id/pdf', authenticate, appointmentLetterController.downloadPDF);
// ── Documenso e-signing ──
router.post('/appointment-letters/:id/send-for-signing', authenticate, appointmentLetterController.sendLetterForSigning);
router.post('/appointment-letters/:id/cancel-signing', authenticate, appointmentLetterController.cancelSigning);
// ── Manual status sync (Free plan workaround — no webhooks needed) ──
// HR calls this to pull the latest signing status from Documenso on demand.
router.get('/appointment-letters/:id/sync-status', authenticate, appointmentLetterController.syncSigningStatus);
// ── Documenso Webhook — no authenticate middleware; Documenso calls this directly.
// Secret verification is handled inside documensoWebhook() using DOCUMENSO_WEBHOOK_SECRET.
router.post('/webhooks/documenso', appointmentLetterController.documensoWebhook);

// ─── Reports ─────────────────────────────────────────────────────────────────
router.get('/reports/employees', authenticate, authorize(...REPORTS), rc.getEmployeeReport);
router.get('/reports/attendance', authenticate, authorize(...REPORTS), rc.getAttendanceReport);
router.get('/reports/leave', authenticate, authorize(...REPORTS), rc.getLeaveReport);
router.get('/reports/payroll', authenticate, authorize(...PAYROLL_VIEW, 'AUDITOR'), rc.getPayrollReport);
router.get('/reports/assets', authenticate, authorize(...REPORTS), rc.getAssetReport);
router.get('/reports/lifecycle', authenticate, authorize(...REPORTS), rc.getLifecycleReport);

// ─── Public & Organization Branding / Settings / RBAC ────────────────────────
router.get('/branding', organizationController.getPublicBranding);
router.get('/organization', authenticate, requireTenant(), organizationController.getMyOrganization);
router.put('/organization', authenticate, requireTenant(), requireCompanySuperAdmin(), organizationController.updateMyOrganization);
router.put('/organization/branding', authenticate, requireTenant(), requireCompanySuperAdmin(), organizationController.updateMyBranding);
router.post('/organization/branding/upload', authenticate, requireTenant(), requireCompanySuperAdmin(), upload.single('file'), organizationController.uploadBrandAsset);
router.get('/organization/role-permissions', authenticate, requireTenant(), requireCompanySuperAdmin(), requireFeature('roleMatrix'), organizationController.getRolePermissions);
router.put('/organization/role-permissions', authenticate, requireTenant(), requireCompanySuperAdmin(), requireFeature('roleMatrix'), organizationController.updateRolePermissions);
router.get('/organization/subscription', authenticate, requireTenant(), requireCompanySuperAdmin(), organizationController.getMySubscription);
router.put('/organization/subscription', authenticate, requireTenant(), requireCompanySuperAdmin(), organizationController.updateMySubscription);

// ─── Enterprise Payslip Builder ──────────────────────────────────────────────
router.get('/payslip-templates', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.listTemplates);
router.get('/payslip-templates/:id', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.getTemplate);
router.post('/payslip-templates', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.createTemplate);
router.put('/payslip-templates/:id', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.updateTemplate);
router.post('/payslip-templates/:id/set-default', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.setDefaultTemplate);
router.post('/payslip-templates/:id/restore-version', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.restoreVersion);
router.delete('/payslip-templates/:id', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.deleteTemplate);
router.post('/payslip-templates/:id/preview-pdf', authenticate, requireTenant(), requireFeature('payslipBuilder'), authorize(...PAYROLL), payslipTemplateController.previewTemplatePdf);

// ─── Master Admin SaaS Console (cross-tenant, MASTER_ADMIN only) ─────────────
router.get('/master/analytics', authenticate, requireMasterAdmin(), masterAdminController.getAnalytics);
router.get('/master/organizations', authenticate, requireMasterAdmin(), masterAdminController.listOrganizations);
router.post('/master/organizations', authenticate, requireMasterAdmin(), masterAdminController.createOrganization);
router.patch('/master/organizations/:id', authenticate, requireMasterAdmin(), masterAdminController.updateOrganization);
router.post('/master/organizations/:id/suspend', authenticate, requireMasterAdmin(), masterAdminController.suspendOrganization);
router.post('/master/organizations/:id/enable', authenticate, requireMasterAdmin(), masterAdminController.enableOrganization);
router.post('/master/organizations/:id/reset-admin-password', authenticate, requireMasterAdmin(), masterAdminController.resetOrgAdminPassword);
router.get('/master/logs', authenticate, requireMasterAdmin(), masterAdminController.getPlatformLogs);
router.get('/master/server-status', authenticate, requireMasterAdmin(), masterAdminController.getServerStatus);
router.post('/master/broadcast', authenticate, requireMasterAdmin(), masterAdminController.broadcastAnnouncement);
router.get('/master/organizations/:id/backup', authenticate, requireMasterAdmin(), masterAdminController.backupOrganization);
router.get('/master/organizations/:id/watch', authenticate, requireMasterAdmin(), masterAdminController.watchOrganization);
router.post('/master/organizations/restore', authenticate, requireMasterAdmin(), masterAdminController.restoreOrganization);
router.post('/master/maintenance', authenticate, requireMasterAdmin(), masterAdminController.toggleMaintenanceMode);
router.get('/master/pricing', authenticate, requireMasterAdmin(), masterAdminController.getPricingCatalog);
router.put('/master/pricing', authenticate, requireMasterAdmin(), masterAdminController.updatePricingCatalog);
router.post('/master/offers', authenticate, requireMasterAdmin(), masterAdminController.createOffer);
router.patch('/master/offers/:offerId/toggle', authenticate, requireMasterAdmin(), masterAdminController.toggleOffer);
router.delete('/master/offers/:offerId', authenticate, requireMasterAdmin(), masterAdminController.deleteOffer);
router.put('/master/organizations/:id/pricing', authenticate, requireMasterAdmin(), masterAdminController.applyOrgCustomPricing);

// ─── Dynamic Document Builder ────────────────────────────────────────────────
router.get('/document-templates', authenticate, requireTenant(), authorize(...HR), documentTemplateController.listTemplates);
router.post('/document-templates', authenticate, requireTenant(), authorize(...HR), documentTemplateController.createTemplate);
router.put('/document-templates/:id', authenticate, requireTenant(), authorize(...HR), documentTemplateController.updateTemplate);
router.post('/document-templates/:id/publish', authenticate, requireTenant(), authorize(...HR), documentTemplateController.publishTemplate);
router.delete('/document-templates/:id', authenticate, requireTenant(), authorize(...HR), documentTemplateController.deleteTemplate);
router.post('/document-templates/upload-file', authenticate, requireTenant(), authorize(...HR), upload.single('file'), documentTemplateController.uploadTemplateFile);
router.post('/document-templates/preview', authenticate, requireTenant(), authorize(...HR), documentTemplateController.previewTemplate);
router.post('/document-templates/:id/pdf', authenticate, requireTenant(), authorize(...HR), documentTemplateController.generatePdf);

// ─── Interactive Learning System ─────────────────────────────────────────────
router.get('/learning/guides', authenticate, learningController.getLearningBundle);
router.post('/learning/progress', authenticate, learningController.updateLearningProgress);

exports.default = router;
module.exports = router;
module.exports.default = router;