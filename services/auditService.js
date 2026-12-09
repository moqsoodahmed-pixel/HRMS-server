"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.auditService = void 0;
const NotificationAudit_1 = require("../models/NotificationAudit");
const { classifyDevice } = require("../utils/deviceDetection");

exports.auditService = {
  async log(req, options) {
    try {
      const authReq = req || {};
      const device = req?.headers ? classifyDevice(req) : null;
      const loc = options.location || req?.body?.location || null;
      await NotificationAudit_1.AuditLog.create({
        userId: authReq.user?.userId,
        userEmail: authReq.user?.email || options.userEmail,
        action: options.action,
        module: options.module,
        recordId: options.recordId,
        recordLabel: options.recordLabel,
        oldValue: options.oldValue,
        newValue: options.newValue,
        ipAddress: req?.ip || req?.socket?.remoteAddress,
        userAgent: req?.headers?.['user-agent'],
        browser: device ? `${device.browser || 'Unknown'} (${device.os || 'Unknown'})` : undefined,
        location: loc && typeof loc === 'object' ? { latitude: loc.latitude, longitude: loc.longitude } : undefined,
        status: options.status || 'SUCCESS',
      });
    } catch (err) {
      // Log failures should never crash the main operation
      console.error('Audit log failed:', err);
    }
  },
};
