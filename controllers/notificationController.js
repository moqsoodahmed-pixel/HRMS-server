"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportAuditLogs = exports.triggerAutomatedReminders = exports.broadcastOrgNotification = exports.updatePreferences = exports.getPreferences = exports.getAuditFilters = exports.getAuditLog = exports.getAuditLogs = exports.markAllRead = exports.markNotificationRead = exports.getNotifications = void 0;

const NotificationAudit_1 = require("../models/NotificationAudit");
const { NotificationPreference } = require("../models/NotificationPreference");
const { User } = require("../models/User");
const { Employee } = require("../models/Employee");
const { Holiday } = require("../models/Leave");
const { Attendance } = require("../models/Attendance");
const { auditService } = require("../services/auditService");
const { emailService } = require("../services/emailService");
const errorHandler_1 = require("../middleware/errorHandler");
const helpers_1 = require("../utils/helpers");

const NOTIFICATION_CATEGORIES = [
  'SYSTEM_ALERT', 'ANNOUNCEMENT', 'BIRTHDAY', 'WORK_ANNIVERSARY',
  'LEAVE', 'PAYROLL', 'PAYSLIP', 'DOCUMENT',
  'ATTENDANCE', 'MISSING_PUNCH', 'HOLIDAY', 'POLICY',
];

async function dispatchDueScheduledNotifications() {
  try {
    await NotificationAudit_1.Notification.updateMany(
      { status: 'SCHEDULED', scheduledFor: { $lte: new Date() } },
      { $set: { status: 'SENT' } }
    );
  } catch (_) {}
}

const getNotifications = async (req, res, next) => {
  try {
    await dispatchDueScheduledNotifications();
    const { page, limit, skip } = (0, helpers_1.parsePagination)(req.query, 20, 100);
    const query = {
      user: req.user?.userId,
      $or: [{ status: 'SENT' }, { status: { $exists: false } }],
    };
    if (req.query.unreadOnly === 'true') query.isRead = false;
    if (req.query.category) query.category = req.query.category;
    if (req.query.priority) query.priority = req.query.priority;

    const [notifications, total, unreadCount, scheduledCount] = await Promise.all([
      NotificationAudit_1.Notification.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      NotificationAudit_1.Notification.countDocuments(query),
      NotificationAudit_1.Notification.countDocuments({
        user: req.user?.userId,
        isRead: false,
        $or: [{ status: 'SENT' }, { status: { $exists: false } }],
      }),
      NotificationAudit_1.Notification.countDocuments({ user: req.user?.userId, status: 'SCHEDULED' }),
    ]);

    res.json({
      data: notifications,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit), unreadCount, scheduledCount, categories: NOTIFICATION_CATEGORIES },
    });
  } catch (err) { next(err); }
};
exports.getNotifications = getNotifications;

const markNotificationRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    (0, helpers_1.assertObjectId)(id, 'notification id');
    const notification = await NotificationAudit_1.Notification.findOneAndUpdate(
      { _id: id, user: req.user?.userId },
      { isRead: true, readAt: new Date() },
      { new: true }
    );
    if (!notification) throw new errorHandler_1.AppError('Notification not found', 404, 'NOT_FOUND');
    res.json({ data: notification });
  } catch (err) { next(err); }
};
exports.markNotificationRead = markNotificationRead;

const markAllRead = async (req, res, next) => {
  try {
    const result = await NotificationAudit_1.Notification.updateMany(
      { user: req.user?.userId, isRead: false },
      { isRead: true, readAt: new Date() }
    );
    res.json({ message: 'All notifications marked as read', data: { updated: result.modifiedCount } });
  } catch (err) { next(err); }
};
exports.markAllRead = markAllRead;

const getPreferences = async (req, res, next) => {
  try {
    let pref = await NotificationPreference.findOne({ user: req.user.userId }).lean();
    if (!pref) {
      pref = await NotificationPreference.create({ user: req.user.userId });
    }
    res.json({ data: pref });
  } catch (err) { next(err); }
};
exports.getPreferences = getPreferences;

const updatePreferences = async (req, res, next) => {
  try {
    const { channels, categories } = req.body || {};
    const update = {};
    if (channels) update.channels = channels;
    if (categories) update.categories = categories;
    const pref = await NotificationPreference.findOneAndUpdate(
      { user: req.user.userId },
      { $set: update },
      { new: true, upsert: true }
    );
    res.json({ data: pref });
  } catch (err) { next(err); }
};
exports.updatePreferences = updatePreferences;

const broadcastOrgNotification = async (req, res, next) => {
  try {
    const { title, message, category = 'ANNOUNCEMENT', priority = 'NORMAL', channels = { inApp: true, email: false, push: false }, scheduledFor, targetRole, targetUserIds } = req.body || {};
    if (!title || !message) {
      throw new AppErrorFallback('Title and message are required', 400);
    }
    const userFilter = { isActive: true };
    if (Array.isArray(targetUserIds) && targetUserIds.length > 0) {
      userFilter._id = { $in: targetUserIds };
    } else if (targetRole) {
      userFilter.role = targetRole;
    }

    const users = await User.find(userFilter).select('_id email').lean();
    const isScheduled = scheduledFor && new Date(scheduledFor) > new Date();
    const docs = users.map((u) => ({
      user: u._id,
      type: category,
      category,
      priority,
      title,
      message,
      channels,
      scheduledFor: isScheduled ? new Date(scheduledFor) : undefined,
      status: isScheduled ? 'SCHEDULED' : 'SENT',
      isBroadcast: true,
      sentBy: req.user.userId,
    }));

    if (docs.length > 0) {
      await NotificationAudit_1.Notification.insertMany(docs);
    }

    if (channels?.email && !isScheduled) {
      for (const u of users.slice(0, 50)) {
        try {
          if (emailService?.sendMail) {
            await emailService.sendMail({
              to: u.email,
              subject: `[${priority}] ${title}`,
              html: `<p>${message}</p>`,
            });
          }
        } catch (_) {}
      }
    }

    await auditService.log(req, {
      action: 'NOTIFICATION_BROADCAST',
      module: 'NOTIFICATIONS',
      recordLabel: `${title} (${docs.length} recipients)`,
      newValue: { category, priority, scheduledFor: scheduledFor || null },
    });

    res.status(201).json({ data: { recipientCount: docs.length, status: isScheduled ? 'SCHEDULED' : 'SENT' } });
  } catch (err) { next(err); }
};
exports.broadcastOrgNotification = broadcastOrgNotification;

function AppErrorFallback(msg, code) {
  return new errorHandler_1.AppError(msg, code, 'VALIDATION_ERROR');
}

const triggerAutomatedReminders = async (req, res, next) => {
  try {
    const now = new Date();
    const m = now.getMonth();
    const d = now.getDate();
    const employees = await Employee.find({ status: 'ACTIVE', isArchived: { $ne: true } })
      .select('fullName user dateOfBirth dateOfJoining')
      .lean();

    const generated = [];
    for (const emp of employees) {
      if (!emp.user) continue;
      if (emp.dateOfBirth) {
        const dob = new Date(emp.dateOfBirth);
        if (dob.getMonth() === m && dob.getDate() === d) {
          generated.push({
            user: emp.user,
            type: 'BIRTHDAY',
            category: 'BIRTHDAY',
            priority: 'NORMAL',
            title: `Happy Birthday, ${emp.fullName}!`,
            message: `Wishing you a wonderful birthday and a great year ahead.`,
            status: 'SENT',
          });
        }
      }
      if (emp.dateOfJoining) {
        const doj = new Date(emp.dateOfJoining);
        const years = now.getFullYear() - doj.getFullYear();
        if (years > 0 && doj.getMonth() === m && doj.getDate() === d) {
          generated.push({
            user: emp.user,
            type: 'WORK_ANNIVERSARY',
            category: 'WORK_ANNIVERSARY',
            priority: 'NORMAL',
            title: `Happy ${years}-Year Work Anniversary!`,
            message: `Thank you for ${years} year(s) of dedication and impact, ${emp.fullName}.`,
            status: 'SENT',
          });
        }
      }
    }

    // Upcoming holiday reminder (next 7 days)
    const nextWeek = new Date(now.getTime() + 7 * 86400000);
    const holidays = await Holiday.find({ date: { $gte: now, $lte: nextWeek }, isActive: true }).lean();
    if (holidays.length > 0) {
      const h = holidays[0];
      for (const emp of employees) {
        if (!emp.user) continue;
        generated.push({
          user: emp.user,
          type: 'HOLIDAY',
          category: 'HOLIDAY',
          priority: 'LOW',
          title: `Upcoming Holiday: ${h.name}`,
          message: `${h.name} is scheduled on ${new Date(h.date).toDateString()}.`,
          status: 'SENT',
        });
      }
    }

    // Missing punch check (checked in yesterday without checkOut)
    const yesterdayStart = (0, helpers_1.startOfDay)(new Date(now.getTime() - 86400000));
    const yesterdayEnd = (0, helpers_1.endOfDay)(new Date(now.getTime() - 86400000));
    const missingPunches = await Attendance.find({
      date: { $gte: yesterdayStart, $lte: yesterdayEnd },
      checkIn: { $exists: true },
      checkOut: null,
    }).populate('employee', 'user fullName').lean();

    for (const att of missingPunches) {
      if (!att.employee?.user) continue;
      generated.push({
        user: att.employee.user,
        type: 'MISSING_PUNCH',
        category: 'MISSING_PUNCH',
        priority: 'HIGH',
        title: 'Missing Check-Out Punch Detected',
        message: `You checked in on ${yesterdayStart.toDateString()} without checking out. Please submit an attendance correction request.`,
        status: 'SENT',
      });
    }

    if (generated.length > 0) {
      await NotificationAudit_1.Notification.insertMany(generated);
    }

    res.json({ data: { generatedCount: generated.length } });
  } catch (err) { next(err); }
};
exports.triggerAutomatedReminders = triggerAutomatedReminders;

// ---------------------------------------------------------------------------
// Audit log — read-only by design.
// ---------------------------------------------------------------------------

function buildAuditQuery(q) {
  const { module, action, status, userId, userEmail, search, startDate, endDate } = q || {};
  const query = {};
  if (module) query.module = module;
  if (action) query.action = action;
  if (status) query.status = status;
  if (userId) {
    (0, helpers_1.assertObjectId)(userId, 'userId');
    query.userId = userId;
  }
  if (userEmail) query.userEmail = (0, helpers_1.searchRegex)(userEmail);
  const range = (0, helpers_1.dateRangeQuery)(startDate, endDate);
  if (range) query.createdAt = range;
  if (search) {
    query.$or = [
      { recordLabel: (0, helpers_1.searchRegex)(search) },
      { recordId: (0, helpers_1.searchRegex)(search) },
      { userEmail: (0, helpers_1.searchRegex)(search) },
      { action: (0, helpers_1.searchRegex)(search) },
    ];
  }
  return query;
}

const getAuditLogs = async (req, res, next) => {
  try {
    const { page, limit, skip } = (0, helpers_1.parsePagination)(req.query, 50, 200);
    const query = buildAuditQuery(req.query);

    const [logs, total] = await Promise.all([
      NotificationAudit_1.AuditLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      NotificationAudit_1.AuditLog.countDocuments(query),
    ]);
    res.json({ data: logs, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
};
exports.getAuditLogs = getAuditLogs;

const exportAuditLogs = async (req, res, next) => {
  try {
    const query = buildAuditQuery(req.query);
    const logs = await NotificationAudit_1.AuditLog.find(query).sort({ createdAt: -1 }).limit(2000).lean();
    const format = String(req.query.format || 'csv').toLowerCase();

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.json"');
      return res.send(JSON.stringify(logs, null, 2));
    }

    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Timestamp', 'User Email', 'Module', 'Action', 'Status', 'Record Label', 'IP Address', 'Browser'].join(',');
    const rows = logs.map((l) => [
      esc(new Date(l.createdAt).toISOString()),
      esc(l.userEmail || 'System'),
      esc(l.module),
      esc(l.action),
      esc(l.status || 'SUCCESS'),
      esc(l.recordLabel || l.recordId || ''),
      esc(l.ipAddress || ''),
      esc(l.browser || l.userAgent || ''),
    ].join(','));

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.csv"');
    res.send([header, ...rows].join('\n'));
  } catch (err) { next(err); }
};
exports.exportAuditLogs = exportAuditLogs;

const getAuditLog = async (req, res, next) => {
  try {
    const { id } = req.params;
    (0, helpers_1.assertObjectId)(id, 'audit log id');
    const log = await NotificationAudit_1.AuditLog.findById(id).lean();
    if (!log) throw new errorHandler_1.AppError('Audit entry not found', 404, 'NOT_FOUND');
    res.json({ data: log });
  } catch (err) { next(err); }
};
exports.getAuditLog = getAuditLog;

const getAuditFilters = async (_req, res, next) => {
  try {
    const [modules, actions, users] = await Promise.all([
      NotificationAudit_1.AuditLog.distinct('module'),
      NotificationAudit_1.AuditLog.distinct('action'),
      NotificationAudit_1.AuditLog.distinct('userEmail'),
    ]);
    res.json({
      data: {
        modules: modules.filter(Boolean).sort(),
        actions: actions.filter(Boolean).sort(),
        users: users.filter(Boolean).sort(),
      },
    });
  } catch (err) { next(err); }
};
exports.getAuditFilters = getAuditFilters;
