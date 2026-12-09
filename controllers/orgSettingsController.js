"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateSettings = exports.getSettings = void 0;
const { OrgSettings } = require("../models/OrgSettings");
const { AppError } = require("../middleware/errorHandler");
const { auditService } = require("../services/auditService");
const { isElevated } = require("../utils/roles");
const { z } = require("zod");

/** See models/OrgSettings.js for exactly which fields are real vs. deliberately absent. */

async function getOrCreateSettings(orgId = null) {
    const query = orgId ? { organization: orgId, singletonKey: 'default' } : { singletonKey: 'default' };
    let settings = await OrgSettings.findOne(query);
    if (!settings) {
        const payload = orgId ? { organization: orgId, singletonKey: 'default' } : { singletonKey: 'default' };
        settings = await OrgSettings.create(payload);
    }
    return settings;
}
exports.getOrCreateSettings = getOrCreateSettings;

const getSettings = async (req, res, next) => {
    try {
        const settings = await getOrCreateSettings();
        res.json({ data: settings });
    }
    catch (err) { next(err); }
};
exports.getSettings = getSettings;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm').optional().or(z.literal(''));

/**
 * Accepts an exact IPv4 address, an IPv4 CIDR range (e.g. "203.0.113.0/24",
 * with real octet-range and prefix-length checking, not just regex shape),
 * or an IPv6 address (format-only check — see utils/geo.js's doc comment
 * for why CIDR isn't supported there). Used for
 * security.officeIpAllowlist below.
 */
function isPlausibleIpOrCidr(value) {
    const v = String(value || '').trim();
    if (!v) return false;
    if (v.includes(':')) return /^[0-9a-fA-F:]+$/.test(v); // loose IPv6 shape check
    const [ipPart, prefixPart] = v.split('/');
    const octets = ipPart.split('.');
    if (octets.length !== 4) return false;
    const octetsValid = octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) >= 0 && Number(o) <= 255);
    if (!octetsValid) return false;
    if (prefixPart === undefined) return true;
    return /^\d{1,2}$/.test(prefixPart) && Number(prefixPart) >= 0 && Number(prefixPart) <= 32;
}
const officeIpEntry = z.string().trim().refine(isPlausibleIpOrCidr, 'Enter a valid IP address or CIDR range, e.g. 203.0.113.5 or 203.0.113.0/24');

const updateSchema = z.object({
    organization: z.object({
        companyName: z.string().max(160).optional().or(z.literal('')),
        contactEmail: z.string().email().optional().or(z.literal('')),
        contactPhone: z.string().max(30).optional().or(z.literal('')),
        address: z.string().max(300).optional().or(z.literal('')),
    }).optional(),
    attendance: z.object({
        workStartTime: timeSchema,
        workEndTime: timeSchema,
        lateThresholdMinutes: z.union([z.number(), z.string().transform((v) => (v === '' ? undefined : Number(v)))]).optional(),
    }).optional(),
    exit: z.object({
        defaultNoticePeriodDays: z.union([z.number(), z.string().transform((v) => (v === '' ? undefined : Number(v)))]).optional(),
    }).optional(),
    /**
     * Telegram notification settings.
     * botToken is write-only from the UI — it is never returned in GET /settings
     * (the model uses `select: false`) to avoid leaking the secret.
     */
    telegram: z.object({
        enabled: z.boolean().optional(),
        botToken: z.string().max(200).optional().or(z.literal('')),
        notifyChatId: z.string().max(100).optional().or(z.literal('')),
        notifyClockOut: z.boolean().optional(),
    }).optional(),
    /**
     * Daily Report bot settings — same shape as `telegram`, separate bot/group.
     */
    dailyReportTelegram: z.object({
        enabled: z.boolean().optional(),
        botToken: z.string().max(200).optional().or(z.literal('')),
        notifyChatId: z.string().max(100).optional().or(z.literal('')),
    }).optional(),
    /**
     * PART 6 — Mobile Device Restriction / Geo-Fencing configuration. See
     * models/OrgSettings.js `security` and services/accessControlService.js
     * for how these are actually used at login. Both restrictions stay
     * disabled (false) until an admin explicitly turns them on here.
     */
    security: z.object({
        mobileRestrictionEnabled: z.boolean().optional(),
        geoRestrictionEnabled: z.boolean().optional(),
        officeLatitude: z.union([z.number(), z.string().transform((v) => (v === '' ? undefined : Number(v)))]).optional().refine((v) => v === undefined || (v >= -90 && v <= 90), 'Latitude must be between -90 and 90'),
        officeLongitude: z.union([z.number(), z.string().transform((v) => (v === '' ? undefined : Number(v)))]).optional().refine((v) => v === undefined || (v >= -180 && v <= 180), 'Longitude must be between -180 and 180'),
        allowedRadiusMeters: z.union([z.number(), z.string().transform((v) => (v === '' ? undefined : Number(v)))]).optional().refine((v) => v === undefined || v > 0, 'Radius must be greater than 0'),
        // Alternate/corroborating "is this login from the office" signal —
        // see models/OrgSettings.js and accessControlService.js for why this
        // exists alongside (never instead of) the lat/lng radius check.
        // Empty array (the default) is a no-op. Filters out blank lines so
        // the textarea-with-one-entry-per-line UI in Settings.jsx can be
        // saved without every entry needing to be non-empty first.
        officeIpAllowlist: z.array(officeIpEntry).max(20).optional(),
    }).optional(),
});

/** Elevated roles only (FOUNDER_CEO/CTO/SUPER_ADMIN) — not even HR_ADMIN. */
const updateSettings = async (req, res, next) => {
    try {
        if (!isElevated(req.user?.role)) {
            throw new AppError('Only an organization owner/administrator can change settings', 403, 'FORBIDDEN');
        }
        const data = updateSchema.parse(req.body);
        const settings = await getOrCreateSettings();
        if (data.organization) Object.assign(settings.organization = settings.organization || {}, data.organization);
        if (data.attendance) Object.assign(settings.attendance = settings.attendance || {}, data.attendance);
        if (data.exit) Object.assign(settings.exit = settings.exit || {}, data.exit);
        if (data.security) Object.assign(settings.security = settings.security || {}, data.security);
        if (data.telegram) {
            settings.telegram = settings.telegram || {};
            // Only update botToken if a non-empty value was explicitly provided
            const { botToken, ...otherTelegram } = data.telegram;
            Object.assign(settings.telegram, otherTelegram);
            if (botToken) settings.telegram.botToken = botToken;
        }
        if (data.dailyReportTelegram) {
            settings.dailyReportTelegram = settings.dailyReportTelegram || {};
            const { botToken, ...otherDaily } = data.dailyReportTelegram;
            Object.assign(settings.dailyReportTelegram, otherDaily);
            if (botToken) settings.dailyReportTelegram.botToken = botToken;
        }
        settings.updatedBy = req.user.userId;
        settings.markModified('telegram');
        settings.markModified('dailyReportTelegram');
        await settings.save();

        await auditService.log(req, {
            action: 'ORG_SETTINGS_UPDATED',
            module: 'SETTINGS',
            // Strip botTokens from audit log to avoid leaking secrets
            newValue: {
                ...data,
                telegram: data.telegram ? { ...data.telegram, botToken: data.telegram.botToken ? '***' : undefined } : undefined,
                dailyReportTelegram: data.dailyReportTelegram ? { ...data.dailyReportTelegram, botToken: data.dailyReportTelegram.botToken ? '***' : undefined } : undefined,
            },
        });

        // Return settings but exclude botTokens from response
        const result = settings.toObject();
        if (result.telegram) delete result.telegram.botToken;
        if (result.dailyReportTelegram) delete result.dailyReportTelegram.botToken;
        res.json({ data: result });
    }
    catch (err) { next(err); }
};
exports.updateSettings = updateSettings;

/**
 * POST /api/settings/telegram/test
 * Sends a test message to verify bot token + chat ID are correct.
 * Elevated roles only.
 */
const { sendMessage, testDailyReportBot } = require("../services/telegramService");

const testTelegramNotification = async (req, res, next) => {
    try {
        if (!isElevated(req.user?.role)) {
            throw new AppError('Only an organization owner/administrator can test Telegram', 403, 'FORBIDDEN');
        }
        const result = await sendMessage(
            '✅ <b>Telegram integration is working!</b>\n\nYour HRMS will now send employee clock-in/out alerts to this chat.'
        );
        if (!result?.ok) {
            res.status(502).json({
                data: { sent: false, migratedChatId: result?.migratedChatId },
                error: { code: 'TELEGRAM_SEND_FAILED', message: result?.description || 'Failed to send test message. Check server logs.' },
            });
            return;
        }
        res.json({ data: { sent: true, message: 'Test notification sent successfully — check the clock-in/out Telegram chat.' } });
    }
    catch (err) { next(err); }
};
exports.testTelegramNotification = testTelegramNotification;

/**
 * POST /api/settings/telegram/test-daily-report
 * Sends a test message via the DEDICATED daily-report bot to verify
 * TELEGRAM_DAILY_REPORT_BOT_TOKEN + TELEGRAM_DAILY_REPORT_CHAT_ID are correct.
 * Elevated roles only.
 */
const testDailyReportTelegramNotification = async (req, res, next) => {
    try {
        if (!isElevated(req.user?.role)) {
            throw new AppError('Only an organization owner/administrator can test Telegram', 403, 'FORBIDDEN');
        }
        const result = await testDailyReportBot();
        if (!result?.ok) {
            res.status(502).json({
                data: { sent: false, migratedChatId: result?.migratedChatId },
                error: { code: 'TELEGRAM_SEND_FAILED', message: result?.description || 'Failed to send test message. Check server logs.' },
            });
            return;
        }
        res.json({ data: { sent: true, message: 'Test notification sent successfully — check the daily-report Telegram chat.' } });
    }
    catch (err) { next(err); }
};
exports.testDailyReportTelegramNotification = testDailyReportTelegramNotification;