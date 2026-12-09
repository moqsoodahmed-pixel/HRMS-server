"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.markAttendance = exports.getMyToday = exports.getAttendanceStats = exports.updateAttendance = exports.undoCheckOut = exports.checkOut = exports.checkIn = exports.getAttendance = void 0;
const Attendance_1 = require("../models/Attendance");
const Employee_1 = require("../models/Employee");
const Leave_1 = require("../models/Leave");
const { DailyReport } = require("../models/DailyReport");
const { Organization } = require("../models/Organization");
const { OrgSettings } = require("../models/OrgSettings");
const auditService_1 = require("../services/auditService");
const errorHandler_1 = require("../middleware/errorHandler");
const helpers_1 = require("../utils/helpers");
const zod_1 = require("zod");
const telegramService = require("../services/telegramService");
const { getOrCreateSettings } = require("./orgSettingsController");
const { evaluateLoginAccess } = require("../services/accessControlService");

/**
 * Re-applies the SAME device/location policy login already enforces (see
 * services/accessControlService.js) to check-in/check-out. Login-only
 * enforcement had a real gap: once a device is authenticated (a valid
 * session/"Remember me" token), attendance actions never re-checked device
 * type or location at all, so a mobile device that ever obtained a session
 * — or simply kept an existing session from before mobile restriction was
 * turned on — could check in/out from anywhere, indefinitely. This is the
 * fix for "some mobile devices can log in from any location and still
 * check in": it closes the loophole at the point of the action itself, not
 * just at login.
 *
 * Returns `null` when allowed, or an Express-ready `{ status, body }` when
 * the caller should be denied.
 */
async function assertAttendanceAccess(req, employee) {
    const settingsDoc = await getOrCreateSettings();
    const location = req.body?.location && typeof req.body.location === 'object'
        ? {
            latitude: Number(req.body.location.latitude),
            longitude: Number(req.body.location.longitude),
            accuracy: req.body.location.accuracy != null ? Number(req.body.location.accuracy) : undefined,
        }
        : null;
    const access = await evaluateLoginAccess({ role: req.user?.role, employee, req, location, settings: settingsDoc.security });
    if (!access.allowed) {
        auditService_1.auditService.log(req, {
            action: 'ATTENDANCE_ACCESS_DENIED',
            module: 'ATTENDANCE',
            recordId: employee?._id?.toString(),
            recordLabel: employee?.fullName,
            newValue: { reason: access.reason, code: access.code, ...access.details },
        }).catch(() => { });
        return { status: 403, body: { error: { code: access.code, message: access.message } } };
    }
    return null;
}

const DEFAULT_WORK_START_HOUR = parseInt(process.env.WORK_START_HOUR || '10', 10);
const DEFAULT_WORK_START_MINUTE = parseInt(process.env.WORK_START_MINUTE || '30', 10);
const DEFAULT_WORK_END_HOUR = parseInt(process.env.WORK_END_HOUR || '18', 10);
const DEFAULT_WORK_END_MINUTE = parseInt(process.env.WORK_END_MINUTE || '30', 10);
const DEFAULT_WINDOW = { startHour: DEFAULT_WORK_START_HOUR, startMinute: DEFAULT_WORK_START_MINUTE, endHour: DEFAULT_WORK_END_HOUR, endMinute: DEFAULT_WORK_END_MINUTE };

// How long an employee has to self-undo an accidental check-out, in minutes,
// counted from the moment they checked out. Keeps the "oops, wrong button"
// case self-service while still requiring an HR-approved correction request
// for anything older than this (see attendanceRequestController.js).
const UNDO_CHECKOUT_GRACE_MINUTES = parseInt(process.env.UNDO_CHECKOUT_GRACE_MINUTES || '1', 10);

function parseHHmm(value) {
    if (!value) return null;
    const [h, m] = String(value).split(':').map((n) => parseInt(n, 10));
    return Number.isFinite(h) && Number.isFinite(m) ? { h, m } : null;
}

/**
 * Live work-hours window — reads Settings › Attendance (OrgSettings) when an
 * admin has configured it there, otherwise falls back to the original
 * WORK_START_HOUR/... env vars exactly as before this step, so a deployment
 * that has never touched Settings behaves identically to before.
 */
async function getWorkWindow() {
    const settings = await OrgSettings.findOne({ singletonKey: 'default' }).select('attendance').lean();
    const start = parseHHmm(settings?.attendance?.workStartTime);
    const end = parseHHmm(settings?.attendance?.workEndTime);
    return {
        startHour: start ? start.h : DEFAULT_WINDOW.startHour,
        startMinute: start ? start.m : DEFAULT_WINDOW.startMinute,
        endHour: end ? end.h : DEFAULT_WINDOW.endHour,
        endMinute: end ? end.m : DEFAULT_WINDOW.endMinute,
        lateThresholdMinutes: settings?.attendance?.lateThresholdMinutes ?? 0,
        breakDurationMinutes: settings?.attendance?.breakDurationMinutes ?? 60, // 1 hr default break
    };
}
exports.getWorkWindow = getWorkWindow;

const STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'WORK_FROM_HOME', 'HOLIDAY', 'WEEKEND', 'ON_LEAVE'];

const updateSchema = zod_1.z.object({
    checkIn: zod_1.z.string().optional().nullable().or(zod_1.z.literal('')),
    checkOut: zod_1.z.string().optional().nullable().or(zod_1.z.literal('')),
    status: zod_1.z.enum(STATUSES).optional(),
    notes: zod_1.z.string().max(500).optional().or(zod_1.z.literal('')),
    editReason: zod_1.z.string().min(1, 'An edit reason is required'),
});

const markSchema = zod_1.z.object({
    employee: zod_1.z.string().min(1),
    date: zod_1.z.string().min(1),
    status: zod_1.z.enum(STATUSES),
    checkIn: zod_1.z.string().optional().or(zod_1.z.literal('')),
    checkOut: zod_1.z.string().optional().or(zod_1.z.literal('')),
    notes: zod_1.z.string().max(500).optional().or(zod_1.z.literal('')),
});

function workStartFor(date, win = DEFAULT_WINDOW) {
    const d = new Date(date);
    d.setHours(win.startHour, win.startMinute, 0, 0);
    if (win.lateThresholdMinutes) d.setMinutes(d.getMinutes() + win.lateThresholdMinutes);
    return d;
}
function workEndFor(date, win = DEFAULT_WINDOW) {
    const d = new Date(date);
    d.setHours(win.endHour, win.endMinute, 0, 0);
    return d;
}

/** Combines a `YYYY-MM-DD` day with an `HH:mm` (or full ISO) time value. */
function combineDateTime(day, value) {
    if (!value) return undefined;
    if (String(value).includes('T')) return new Date(value);
    const [h, m] = String(value).split(':');
    const d = new Date(day);
    d.setHours(parseInt(h, 10) || 0, parseInt(m, 10) || 0, 0, 0);
    return d;
}

function recomputeDerivedFields(record, win = DEFAULT_WINDOW) {
    const orgBreakMinutes = win.breakDurationMinutes ?? 60;

    if (record.checkIn) {
        const start = workStartFor(record.date, win);
        record.isLate = record.checkIn > start;
        record.lateMinutes = record.isLate
            ? Math.floor((record.checkIn.getTime() - start.getTime()) / 60000)
            : 0;
    } else {
        record.isLate = false;
        record.lateMinutes = 0;
    }
    if (record.checkIn && record.checkOut) {
        const end = workEndFor(record.date, win);
        record.isEarlyExit = record.checkOut < end;
        record.earlyExitMinutes = record.isEarlyExit
            ? Math.floor((end.getTime() - record.checkOut.getTime()) / 60000)
            : 0;
        // Gross hours: checkIn → checkOut
        const grossMs = record.checkOut.getTime() - record.checkIn.getTime();
        record.workHours = Math.round((grossMs / 3600000) * 100) / 100;

        // Actual break taken (from breakStart→breakEnd)
        let actualBreakMinutes = 0;
        if (record.breakStart && record.breakEnd && record.breakEnd > record.breakStart) {
            actualBreakMinutes = Math.floor((record.breakEnd.getTime() - record.breakStart.getTime()) / 60000);
        }
        // Break deduction: the ACTUAL break duration taken, symmetric both
        // ways. Break out early (less than orgBreakMinutes) and only that
        // shorter real time is deducted — net working hours go up
        // accordingly and they're free to check out earlier; check-out was
        // never gated on hitting 8 net hours, so this just makes the number
        // match reality. Run the break long and the actual (larger) time is
        // deducted instead, so the overage still shows up as fewer net
        // hours unless they stay later. If employee never manually used the
        // break buttons at all, the org default is deducted exactly as
        // before (nothing to measure, so we assume the standard break).
        const breakDeductMinutes = (record.breakStart) ? actualBreakMinutes : orgBreakMinutes;
        record.breakDurationMinutes = breakDeductMinutes;

        // Net working hours = gross − break
        const netMs = Math.max(0, grossMs - breakDeductMinutes * 60000);
        record.netWorkHours = Math.round((netMs / 3600000) * 100) / 100;
    } else {
        record.workHours = record.checkIn ? record.workHours : undefined;
        record.netWorkHours = undefined;
    }
}

/** Employee ids matching a department / designation / free-text search, or null when unfiltered. */
async function employeeIdsFor({ department, designation, search }) {
    if (!department && !designation && !search) return null;
    const q = { isArchived: false };
    if (department) q.department = department;
    if (designation) q.designation = designation;
    if (search) {
        q.$or = [
            { fullName: (0, helpers_1.searchRegex)(search) },
            { employeeCode: (0, helpers_1.searchRegex)(search) },
            { officialEmail: (0, helpers_1.searchRegex)(search) },
        ];
    }
    const rows = await Employee_1.Employee.find(q).select('_id').lean();
    return rows.map((r) => r._id);
}

/** Narrows `query.employee` to the intersection of the caller's scope and a filter. */
function applyEmployeeFilter(query, scope, ids, employeeId) {
    const clauses = [];
    if (scope !== undefined) clauses.push(scope === null ? { $in: [] } : scope);
    if (ids) clauses.push({ $in: ids });
    if (employeeId) clauses.push(employeeId);

    if (clauses.length === 0) return;
    if (clauses.length === 1) {
        query.employee = clauses[0];
        return;
    }
    // Multiple constraints — express them as an $and over the employee field.
    query.$and = clauses.map((c) => ({ employee: c }));
}

const getAttendance = async (req, res, next) => {
    try {
        const { page, limit, skip } = (0, helpers_1.parsePagination)(req.query, 30);
        const { employeeId, startDate, endDate, date, status, department, designation, search } = req.query;

        const query = {};
        if (date) {
            query.date = { $gte: (0, helpers_1.startOfDay)(date), $lte: (0, helpers_1.endOfDay)(date) };
        } else {
            const range = (0, helpers_1.dateRangeQuery)(startDate, endDate);
            if (range) query.date = range;
        }
        if (status) query.status = status;

        const { scope } = await (0, helpers_1.resolveEmployeeScope)(req.user);
        const ids = await employeeIdsFor({ department, designation, search });
        if (employeeId) (0, helpers_1.assertObjectId)(employeeId, 'employeeId');
        applyEmployeeFilter(query, scope, ids, employeeId);

        const [records, total] = await Promise.all([
            Attendance_1.Attendance.find(query)
                .populate('employee', 'fullName employeeCode department designation')
                .populate('editedBy', 'email')
                .sort({ date: -1, createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Attendance_1.Attendance.countDocuments(query),
        ]);
        res.json({ data: records, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } });
    }
    catch (err) { next(err); }
};
exports.getAttendance = getAttendance;

const checkIn = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId });
        if (!emp) throw new errorHandler_1.AppError('No employee profile is linked to your account', 404, 'NO_EMPLOYEE_PROFILE');
        const denied = await assertAttendanceAccess(req, emp);
        if (denied) { res.status(denied.status).json(denied.body); return; }
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const existing = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        if (existing?.checkIn) {
            res.status(400).json({ error: { code: 'ALREADY_CHECKED_IN', message: 'You have already checked in today' } });
            return;
        }
        const checkInTime = new Date();
        const win = await getWorkWindow();
        const start = workStartFor(checkInTime, win);
        const isLate = checkInTime > start;
        const record = await Attendance_1.Attendance.findOneAndUpdate({ employee: emp._id, date: { $gte: todayStart } }, {
            employee: emp._id,
            date: todayStart,
            checkIn: checkInTime,
            status: isLate ? 'LATE' : 'PRESENT',
            isLate,
            lateMinutes: isLate ? Math.floor((checkInTime.getTime() - start.getTime()) / 60000) : 0,
        }, { upsert: true, new: true, setDefaultsOnInsert: true });
        await auditService_1.auditService.log(req, { action: 'ATTENDANCE_CHECK_IN', module: 'ATTENDANCE', recordId: record._id.toString(), recordLabel: emp.fullName });

        // Fire-and-forget Telegram notification to Founder/CEO
        telegramService.notifyClockIn(emp, checkInTime, isLate, record.lateMinutes)
            .catch((e) => console.error('[Attendance] Clock-in Telegram notify failed:', e?.message || e));

        res.json({ data: record });
    }
    catch (err) { next(err); }
};
exports.checkIn = checkIn;

const checkOut = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId });
        if (!emp) throw new errorHandler_1.AppError('No employee profile is linked to your account', 404, 'NO_EMPLOYEE_PROFILE');
        const denied = await assertAttendanceAccess(req, emp);
        if (denied) { res.status(denied.status).json(denied.body); return; }
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const record = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        if (!record?.checkIn) {
            res.status(400).json({ error: { code: 'NOT_CHECKED_IN', message: 'You have not checked in today' } });
            return;
        }
        if (record.checkOut) {
            res.status(400).json({ error: { code: 'ALREADY_CHECKED_OUT', message: 'You have already checked out today' } });
            return;
        }
        const orgDoc = req.organizationId ? await Organization.findById(req.organizationId).select('featureFlags').lean() : null;
        if (orgDoc?.featureFlags?.dailyReports !== false) {
            const todayEnd = (0, helpers_1.endOfDay)(new Date());
            const todayReport = await DailyReport.findOne({
                employee: emp._id,
                date: { $gte: todayStart, $lte: todayEnd },
                status: { $in: ['SUBMITTED', 'REVIEWED'] },
            }).lean();
            if (!todayReport) {
                res.status(400).json({
                    error: {
                        code: 'DAILY_REPORT_REQUIRED',
                        message: 'Please submit your Daily Report for today before checking out.',
                        redirectTo: '/daily-reports',
                    },
                });
                return;
            }
        }
        record.checkOut = new Date();
        recomputeDerivedFields(record, await getWorkWindow());
        await record.save();
        await auditService_1.auditService.log(req, { action: 'ATTENDANCE_CHECK_OUT', module: 'ATTENDANCE', recordId: record._id.toString(), recordLabel: emp.fullName });

        // Fire-and-forget Telegram notification to Founder/CEO (only if clock-out alerts are enabled)
        telegramService.notifyClockOut(
            emp,
            record.checkOut,
            record.workHours,
            record.isEarlyExit,
            record.earlyExitMinutes
        ).catch((e) => console.error('[Attendance] Clock-out Telegram notify failed:', e?.message || e));

        res.json({ data: record, meta: { undoCheckOutAvailableUntil: new Date(record.checkOut.getTime() + UNDO_CHECKOUT_GRACE_MINUTES * 60000) } });
    }
    catch (err) { next(err); }
};
exports.checkOut = checkOut;

/**
 * Self-service "undo" for an accidental check-out. Only works within
 * UNDO_CHECKOUT_GRACE_MINUTES of the check-out itself — after that window
 * the employee must go through the HR-approved correction flow
 * (attendanceRequestController.createRequest) so there's always an audit
 * trail for edits to already-settled attendance.
 */
const undoCheckOut = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId });
        if (!emp) throw new errorHandler_1.AppError('No employee profile is linked to your account', 404, 'NO_EMPLOYEE_PROFILE');
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const record = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        if (!record?.checkOut) {
            res.status(400).json({ error: { code: 'NOT_CHECKED_OUT', message: 'You have not checked out today' } });
            return;
        }
        const elapsedMinutes = (Date.now() - record.checkOut.getTime()) / 60000;
        if (elapsedMinutes > UNDO_CHECKOUT_GRACE_MINUTES) {
            res.status(400).json({
                error: {
                    code: 'UNDO_WINDOW_EXPIRED',
                    message: `You can only undo a check-out within ${UNDO_CHECKOUT_GRACE_MINUTES} minutes of checking out. Please submit an attendance correction request instead.`,
                },
            });
            return;
        }
        const previousCheckOut = record.checkOut;
        record.checkOut = undefined;
        // recomputeDerivedFields only overwrites work/earlyExit fields when both
        // checkIn and checkOut are present, so clear the stale check-out-derived
        // values explicitly rather than leaving them pointing at the undone check-out.
        record.isEarlyExit = false;
        record.earlyExitMinutes = 0;
        record.workHours = undefined;
        record.breakDurationMinutes = 0;
        recomputeDerivedFields(record, await getWorkWindow());
        await record.save();
        await auditService_1.auditService.log(req, {
            action: 'ATTENDANCE_CHECK_OUT_UNDONE',
            module: 'ATTENDANCE',
            recordId: record._id.toString(),
            recordLabel: emp.fullName,
            oldValue: { checkOut: previousCheckOut },
            newValue: { checkOut: null },
        });
        res.json({ data: record });
    }
    catch (err) { next(err); }
};
exports.undoCheckOut = undoCheckOut;

/** Employee starts their lunch / rest break for the day. */
const breakIn = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId });
        if (!emp) throw new errorHandler_1.AppError('No employee profile is linked to your account', 404, 'NO_EMPLOYEE_PROFILE');
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const record = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        if (!record?.checkIn) {
            res.status(400).json({ error: { code: 'NOT_CHECKED_IN', message: 'You have not checked in today' } });
            return;
        }
        if (record.checkOut) {
            res.status(400).json({ error: { code: 'ALREADY_CHECKED_OUT', message: 'You have already checked out' } });
            return;
        }
        if (record.breakStart && !record.breakEnd) {
            res.status(400).json({ error: { code: 'BREAK_ALREADY_STARTED', message: 'Break is already in progress' } });
            return;
        }
        if (record.breakStart && record.breakEnd) {
            res.status(400).json({ error: { code: 'BREAK_ALREADY_TAKEN', message: 'You have already taken your break for today' } });
            return;
        }
        record.breakStart = new Date();
        await record.save();
        await auditService_1.auditService.log(req, { action: 'ATTENDANCE_BREAK_START', module: 'ATTENDANCE', recordId: record._id.toString(), recordLabel: emp.fullName });
        res.json({ data: record });
    }
    catch (err) { next(err); }
};
exports.breakIn = breakIn;

/** Employee ends their lunch / rest break. */
const breakOut = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId });
        if (!emp) throw new errorHandler_1.AppError('No employee profile is linked to your account', 404, 'NO_EMPLOYEE_PROFILE');
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const record = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        if (!record?.breakStart) {
            res.status(400).json({ error: { code: 'NO_BREAK_STARTED', message: 'You have not started a break today' } });
            return;
        }
        if (record.breakEnd) {
            res.status(400).json({ error: { code: 'BREAK_ALREADY_ENDED', message: 'Your break has already been ended' } });
            return;
        }
        record.breakEnd = new Date();
        await record.save();
        await auditService_1.auditService.log(req, { action: 'ATTENDANCE_BREAK_END', module: 'ATTENDANCE', recordId: record._id.toString(), recordLabel: emp.fullName });
        res.json({ data: record });
    }
    catch (err) { next(err); }
};
exports.breakOut = breakOut;

const updateAttendance = async (req, res, next) => {
    try {
        const { id } = req.params;
        (0, helpers_1.assertObjectId)(id, 'attendance id');
        const data = updateSchema.parse(req.body);
        const record = await Attendance_1.Attendance.findById(id);
        if (!record) throw new errorHandler_1.AppError('Attendance record not found', 404, 'NOT_FOUND');

        const oldValue = {
            checkIn: record.checkIn, checkOut: record.checkOut,
            status: record.status, notes: record.notes,
        };

        if (data.checkIn !== undefined) record.checkIn = data.checkIn ? combineDateTime(record.date, data.checkIn) : undefined;
        if (data.checkOut !== undefined) record.checkOut = data.checkOut ? combineDateTime(record.date, data.checkOut) : undefined;
        if (record.checkIn && record.checkOut && record.checkOut <= record.checkIn) {
            throw new errorHandler_1.AppError('Check-out must be later than check-in', 400, 'INVALID_RANGE');
        }
        if (data.status) record.status = data.status;
        if (data.notes !== undefined) record.notes = data.notes;
        record.editedBy = req.user?.userId;
        record.editedAt = new Date();
        record.editReason = data.editReason;
        recomputeDerivedFields(record, await getWorkWindow());
        await record.save();

        await auditService_1.auditService.log(req, {
            action: 'ATTENDANCE_EDITED',
            module: 'ATTENDANCE',
            recordId: id,
            oldValue,
            newValue: { checkIn: record.checkIn, checkOut: record.checkOut, status: record.status, notes: record.notes, reason: data.editReason },
        });
        const populated = await Attendance_1.Attendance.findById(id).populate('employee', 'fullName employeeCode department');
        res.json({ data: populated });
    }
    catch (err) { next(err); }
};
exports.updateAttendance = updateAttendance;

/** Creates or overwrites an attendance record for one employee on one day (HR/Admin). */
const markAttendance = async (req, res, next) => {
    try {
        const data = markSchema.parse(req.body);
        (0, helpers_1.assertObjectId)(data.employee, 'employee id');
        const employee = await Employee_1.Employee.findById(data.employee);
        if (!employee) throw new errorHandler_1.AppError('Employee not found', 404, 'NOT_FOUND');
        const day = (0, helpers_1.startOfDay)(data.date);

        let record = await Attendance_1.Attendance.findOne({ employee: data.employee, date: day });
        if (!record) record = new Attendance_1.Attendance({ employee: data.employee, date: day });
        record.status = data.status;
        record.checkIn = data.checkIn ? combineDateTime(day, data.checkIn) : undefined;
        record.checkOut = data.checkOut ? combineDateTime(day, data.checkOut) : undefined;
        if (record.checkIn && record.checkOut && record.checkOut <= record.checkIn) {
            throw new errorHandler_1.AppError('Check-out must be later than check-in', 400, 'INVALID_RANGE');
        }
        record.notes = data.notes;
        record.editedBy = req.user?.userId;
        record.editedAt = new Date();
        record.editReason = 'Manual entry by administrator';
        recomputeDerivedFields(record, await getWorkWindow());
        await record.save();

        await auditService_1.auditService.log(req, {
            action: 'ATTENDANCE_MARKED', module: 'ATTENDANCE',
            recordId: record._id.toString(), recordLabel: employee.fullName,
            newValue: { date: day, status: data.status },
        });
        res.status(201).json({ data: record });
    }
    catch (err) { next(err); }
};
exports.markAttendance = markAttendance;

/**
 * Headline counts, scoped to what the caller may see. Defaults to one day
 * (?date=) but also accepts a range (?startDate=&endDate=, e.g. one week)
 * for the Employee Attendance page's weekly summary cards — same query
 * shape `getAttendance` already accepts, just aggregated here instead of
 * paginated.
 */
const getAttendanceStats = async (req, res, next) => {
    try {
        const hasRange = req.query.startDate || req.query.endDate;
        let from, to;
        if (hasRange) {
            from = req.query.startDate ? (0, helpers_1.startOfDay)(req.query.startDate) : (0, helpers_1.startOfDay)(new Date());
            to = req.query.endDate ? (0, helpers_1.endOfDay)(req.query.endDate) : (0, helpers_1.endOfDay)(new Date());
        } else {
            const day = req.query.date ? new Date(req.query.date) : new Date();
            from = (0, helpers_1.startOfDay)(day);
            to = (0, helpers_1.endOfDay)(day);
        }

        const { scope } = await (0, helpers_1.resolveEmployeeScope)(req.user);
        const employeeFilter = {};
        const attendanceFilter = { date: { $gte: from, $lte: to } };
        if (scope !== undefined) {
            const clause = scope === null ? { $in: [] } : scope;
            attendanceFilter.employee = clause;
            employeeFilter._id = clause;
        }

        const [byStatus, totalEmployees, onLeave, hoursAgg] = await Promise.all([
            Attendance_1.Attendance.aggregate([
                { $match: attendanceFilter },
                { $group: { _id: '$status', count: { $sum: 1 } } },
            ]),
            Employee_1.Employee.countDocuments({ ...employeeFilter, isArchived: false, status: { $ne: 'INACTIVE' } }),
            Leave_1.LeaveRequest.countDocuments({
                status: 'APPROVED',
                startDate: { $lte: to },
                endDate: { $gte: from },
                ...(scope !== undefined ? { employee: scope === null ? { $in: [] } : scope } : {}),
            }),
            Attendance_1.Attendance.aggregate([
                { $match: { ...attendanceFilter, workHours: { $ne: null, $gt: 0 } } },
                { $group: { _id: null, avgHours: { $avg: '$workHours' }, count: { $sum: 1 } } },
            ]),
        ]);

        const counts = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
        const present = (counts.PRESENT || 0) + (counts.LATE || 0) + (counts.WORK_FROM_HOME || 0) + (counts.HALF_DAY || 0);
        const marked = byStatus.reduce((sum, s) => sum + s.count, 0);
        // Over a range, "expected" markings scale with the number of days in the window.
        const days = hasRange ? Math.max(1, Math.round((to - from) / 86400000) + 1) : 1;
        const expectedMarkings = totalEmployees * days;
        const avgHours = hoursAgg[0]?.avgHours ?? null;

        res.json({
            data: {
                date: from,
                startDate: from,
                endDate: to,
                totalEmployees,
                present,
                late: counts.LATE || 0,
                workFromHome: counts.WORK_FROM_HOME || 0,
                halfDay: counts.HALF_DAY || 0,
                onLeave: Math.max(onLeave, counts.ON_LEAVE || 0),
                // Anyone without a record for the window counts as unaccounted-for/absent.
                absent: (counts.ABSENT || 0) + Math.max(0, expectedMarkings - marked),
                notMarked: Math.max(0, expectedMarkings - marked),
                byStatus: counts,
                avgHours: avgHours !== null ? Math.round(avgHours * 100) / 100 : null,
                attendancePercent: expectedMarkings > 0 ? Math.min(100, Math.round((present / expectedMarkings) * 1000) / 10) : null,
            },
        });
    }
    catch (err) { next(err); }
};
exports.getAttendanceStats = getAttendanceStats;

/** The signed-in user's own record for today, used by the check-in/out widget. */
function shiftLabelFor(win) {
    return {
        start: `${String(win.startHour).padStart(2, '0')}:${String(win.startMinute).padStart(2, '0')}`,
        end: `${String(win.endHour).padStart(2, '0')}:${String(win.endMinute).padStart(2, '0')}`,
    };
}

const getMyToday = async (req, res, next) => {
    try {
        const emp = await Employee_1.Employee.findOne({ user: req.user?.userId }).select('_id fullName employeeCode department designation');
        const win = await getWorkWindow();
        if (!emp) {
            res.json({ data: { employee: null, record: null, shift: shiftLabelFor(win) } });
            return;
        }
        const todayStart = (0, helpers_1.startOfDay)(new Date());
        const record = await Attendance_1.Attendance.findOne({ employee: emp._id, date: { $gte: todayStart } });
        res.json({ data: { employee: emp, record, shift: shiftLabelFor(win) } });
    }
    catch (err) { next(err); }
};
exports.getMyToday = getMyToday;

// Attendance statuses that count as "accounted for and here" — kept as its
// own named set (rather than inlined) because this MUST stay byte-for-byte
// in sync with dashboardController.js's presentToday formula
// (PRESENT + LATE + WORK_FROM_HOME + HALF_DAY). That is what makes this
// endpoint's row count always equal the dashboard's "Absent Today" number
// instead of silently drifting from it if one side changes and not the other.
const PRESENT_COUNTING_STATUSES = new Set(['PRESENT', 'LATE', 'WORK_FROM_HOME', 'HALF_DAY']);

/**
 * Who the dashboard's "Absent Today" tile is actually counting, by name —
 * fixes a real gap: "Absent Today: 8" previously had nowhere to drill into,
 * because those 8 people mostly have NO attendance record at all today
 * (they're not stored as status: 'ABSENT' rows), so filtering the ordinary
 * attendance list by Status: Absent showed 0 results and looked like the
 * dashboard number was made up. This walks every eligible employee instead
 * of every attendance record, so someone with no check-in shows up here
 * with `reason: 'NOT_CHECKED_IN'`, and someone with an explicit ABSENT /
 * ON_LEAVE / HOLIDAY / WEEKEND record for the day shows up with that status
 * as the reason — both cases the plain "8" could never distinguish.
 */
const getAbsentees = async (req, res, next) => {
    try {
        const { page, limit, skip } = (0, helpers_1.parsePagination)(req.query, 50);
        const { date, department, designation, search } = req.query;
        const dayStart = (0, helpers_1.startOfDay)(date || new Date());
        const dayEnd = (0, helpers_1.endOfDay)(date || new Date());

        // Same scope rule as GET /attendance so this view is scoped
        // identically to the list it complements. A MANAGER (Sales Team Lead)
        // is now team-scoped here too — they see absentees among their own
        // reports only, not the whole company.
        const { scope } = await (0, helpers_1.resolveEmployeeScope)(req.user);
        const empQuery = { status: { $ne: 'INACTIVE' }, isArchived: false };
        if (scope !== undefined) empQuery._id = scope === null ? { $in: [] } : scope;
        if (department) empQuery.department = department;
        if (designation) empQuery.designation = designation;
        if (search) {
            const rx = (0, helpers_1.searchRegex)(search);
            empQuery.$or = [{ fullName: rx }, { employeeCode: rx }];
        }
        // Hide leadership (Project Head / CTO / Director / CEO-Founder — see
        // utils/roles.js ATTENDANCE_EXEMPT_ROLES) from the absent list: they
        // aren't expected to clock in, so showing them as "Not checked in" is
        // noise. Expressed as an $and clause rather than another `_id` key so
        // it composes with any scope-based `_id` already set above (a single
        // ObjectId for an EMPLOYEE caller, or an $in for a team lead). This is
        // the SAME exclusion the dashboard's Absent-Today count applies, so
        // the number and this list always agree.
        const { User } = require('../models/User');
        const { ATTENDANCE_EXEMPT_ROLES } = require('../utils/roles');
        const exemptUsers = await User.find({ role: { $in: ATTENDANCE_EXEMPT_ROLES } }).select('_id').lean();
        const exemptUserIds = exemptUsers.map((u) => u._id);
        const exemptEmpDocs = exemptUserIds.length
            ? await Employee_1.Employee.find({ user: { $in: exemptUserIds } }).select('_id').lean()
            : [];
        const exemptEmployeeIds = exemptEmpDocs.map((e) => e._id);
        if (exemptEmployeeIds.length) {
            empQuery.$and = [...(empQuery.$and || []), { _id: { $nin: exemptEmployeeIds } }];
        }

        const eligible = await Employee_1.Employee.find(empQuery)
            .select('fullName employeeCode department designation')
            .sort({ fullName: 1 })
            .lean();

        const records = await Attendance_1.Attendance.find({
            date: { $gte: dayStart, $lte: dayEnd },
            employee: { $in: eligible.map((e) => e._id) },
        }).select('employee status').lean();
        const recordByEmployee = new Map(records.map((r) => [String(r.employee), r.status]));

        const absentees = eligible
            .filter((e) => !PRESENT_COUNTING_STATUSES.has(recordByEmployee.get(String(e._id))))
            .map((e) => ({
                employee: { _id: e._id, fullName: e.fullName, employeeCode: e.employeeCode, department: e.department, designation: e.designation },
                date: dayStart,
                reason: recordByEmployee.get(String(e._id)) || 'NOT_CHECKED_IN',
            }));

        const total = absentees.length;
        const pageRows = absentees.slice(skip, skip + limit);
        res.json({ data: pageRows, meta: { total, page, limit, totalPages: Math.ceil(total / limit), date: dayStart } });
    }
    catch (err) { next(err); }
};
exports.getAbsentees = getAbsentees;