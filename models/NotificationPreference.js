"use strict";
const mongoose = require('mongoose');
const { tenantPlugin } = require('../middleware/tenant');

const notificationPreferenceSchema = new mongoose.Schema({
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  channels: {
    inApp: { type: Boolean, default: true },
    email: { type: Boolean, default: true },
    push: { type: Boolean, default: false },
  },
  categories: {
    SYSTEM_ALERT: { type: Boolean, default: true },
    ANNOUNCEMENT: { type: Boolean, default: true },
    BIRTHDAY: { type: Boolean, default: true },
    WORK_ANNIVERSARY: { type: Boolean, default: true },
    LEAVE: { type: Boolean, default: true },
    PAYROLL: { type: Boolean, default: true },
    PAYSLIP: { type: Boolean, default: true },
    DOCUMENT: { type: Boolean, default: true },
    ATTENDANCE: { type: Boolean, default: true },
    MISSING_PUNCH: { type: Boolean, default: true },
    HOLIDAY: { type: Boolean, default: true },
    POLICY: { type: Boolean, default: true },
  },
}, { timestamps: true });

notificationPreferenceSchema.plugin(tenantPlugin);

exports.NotificationPreference = mongoose.model('NotificationPreference', notificationPreferenceSchema);
