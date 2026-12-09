"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requirePermission = exports.requireFeature = exports.requireTenant = exports.requireCompanySuperAdmin = exports.requireMasterAdmin = exports.authorizeOwnerOrAdmin = exports.authorize = exports.authenticate = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const { isElevated, isMasterAdmin, isCompanySuperAdmin } = require("../utils/roles");
const { AUTH_COOKIE_NAME } = require("../utils/cookieConfig");
const { User } = require("../models/User");
const { Organization } = require("../models/Organization");
const { PlatformSettings } = require("../models/PlatformSettings");
const { tenantStorage } = require("./tenant");

/**
 * Safe, secret-free diagnostics for the exact failure mode described in the
 * "login succeeds, everything after 401s" bug class: whether a cookie/header
 * arrived at all (a cross-site cookie / CORS / proxy problem) vs. whether one
 * arrived but failed verification (a JWT_SECRET / clock / expiry problem).
 * NEVER logs the token, the secret, or any request body/header value itself.
 */
function logAuthFailure(req, { tokenPresent, errName }) {
    const detail = tokenPresent ? `token present, verification failed (${errName})` : 'no token present';
    console.warn(`[auth] 401 on ${req.method} ${req.originalUrl} — ${detail}`);
}

const AUTH_CACHE_TTL_MS = 15 * 1000;
let platformCache = { value: null, expiresAt: 0 };
const orgCache = new Map();

async function getCachedPlatformSettings() {
    const now = Date.now();
    if (platformCache.expiresAt > now) return platformCache.value;
    const doc = await PlatformSettings.findOne({ key: 'global' }).select('maintenanceMode').lean();
    platformCache = { value: doc || null, expiresAt: now + AUTH_CACHE_TTL_MS };
    return platformCache.value;
}

async function getCachedOrganization(orgId) {
    const now = Date.now();
    const hit = orgCache.get(orgId);
    if (hit && hit.expiresAt > now) return hit.value;
    const doc = await Organization.findById(orgId).select('status featureFlags rolePermissions').lean();
    orgCache.set(orgId, { value: doc || null, expiresAt: now + AUTH_CACHE_TTL_MS });
    return doc || null;
}

function invalidateOrgCache(orgId) {
    if (orgId) orgCache.delete(String(orgId));
    else orgCache.clear();
}
exports.invalidateOrgCache = invalidateOrgCache;

const authenticate = async (req, res, next) => {
    const token = req.cookies?.[AUTH_COOKIE_NAME] || req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
        logAuthFailure(req, { tokenPresent: false });
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
    }
    try {
        const payload = jsonwebtoken_1.default.verify(token, process.env.JWT_SECRET);
        if (payload.scope === 'PASSWORD_SETUP') {
            res.status(401).json({ error: { code: 'PASSWORD_SETUP_ONLY', message: 'Complete your password setup before accessing the portal.' } });
            return;
        }
        // Re-read this account's CURRENT role (and active state) from the
        // database on every request instead of trusting whatever role was
        // baked into the JWT back when the person logged in. Without this,
        // promoting someone (e.g. Employee -> HR Admin, or granting a
        // Sales Lead their team access) had no effect until they happened
        // to log out and back in — every request in between kept using the
        // stale role from the old token and authorize() below rejected them
        // with "You do not have permission to perform this action" even
        // though the database already had the correct role. Same
        // "never trust the client/token for this" principle as
        // requireOnboardingApproved()'s DB read further down this file.
        const account = await User.findById(payload.userId).select('role isActive organization mustChangePassword').lean();
        if (!account || !account.isActive) {
            res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'This account is no longer active' } });
            return;
        }
        if (account.mustChangePassword) {
            res.status(403).json({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'You must create your own password before accessing the portal.' } });
            return;
        }
        let orgId = account.role === 'MASTER_ADMIN' ? null : (account.organization ? String(account.organization) : null);
        let legacySingleTenantBypass = false;
        if (account.role !== 'MASTER_ADMIN' && !orgId) {
            const fallbackOrg = await Organization.findOne({ organizationId: 'ORG-DUTYLAUNCH' }).select('_id').lean()
                || await Organization.findOne({}).sort({ createdAt: 1 }).select('_id').lean();
            if (fallbackOrg?._id) {
                orgId = String(fallbackOrg._id);
                await User.updateOne(
                    { _id: account._id, $or: [{ organization: { $exists: false } }, { organization: null }] },
                    { $set: { organization: fallbackOrg._id } }
                ).setOptions({ skipTenantScope: true });
            } else {
                // No Organization documents exist in the database (e.g. Atlas M0 500-collection cap
                // prevented creating `organizations`). Fall back to single-tenant legacy mode instead
                // of locking out every user with 403 TENANT_REQUIRED.
                legacySingleTenantBypass = true;
            }
        }
        if (account.role !== 'MASTER_ADMIN') {
            const [pSettings, org] = await Promise.all([
                getCachedPlatformSettings(),
                orgId ? getCachedOrganization(orgId) : Promise.resolve(null),
            ]);
            if (pSettings?.maintenanceMode?.enabled) {
                res.status(503).json({
                    error: {
                        code: 'MAINTENANCE_MODE',
                        message: pSettings.maintenanceMode.message || 'Platform is undergoing scheduled maintenance.',
                    },
                });
                return;
            }
            if (org && org.status === 'SUSPENDED') {
                res.status(403).json({
                    error: {
                        code: 'ORG_SUSPENDED',
                        message: 'Your organization account is currently suspended. Please contact platform support.',
                    },
                });
                return;
            }
            req.orgFeatureFlags = org?.featureFlags || {};
            req.orgRolePermissions = org?.rolePermissions || {};
        }
        req.user = { ...payload, role: account.role, organization: orgId };
        req.organizationId = orgId;
        tenantStorage.run(
            {
                organizationId: orgId,
                role: account.role,
                bypass: account.role === 'MASTER_ADMIN' || legacySingleTenantBypass,
            },
            () => next()
        );
    }
    catch (err) {
        logAuthFailure(req, { tokenPresent: true, errName: err.name });
        res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
    }
};
exports.authenticate = authenticate;

/**
 * Gates a route to a specific role list. Platform administrators (SUPER_ADMIN
 * and any role granted the same effective power, e.g. CTO — see utils/roles.js)
 * always pass, regardless of what the route's own list contains. This is the
 * single mechanism that gives an elevated role full access everywhere without
 * every route having to remember to list it.
 */
const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
            return;
        }
        if (isMasterAdmin(req.user.role)) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Master Admin cannot perform tenant-scoped operations directly. Use the Master Console.' } });
            return;
        }
        if (!isElevated(req.user.role) && !roles.includes(req.user.role)) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action' } });
            return;
        }
        next();
    };
};
exports.authorize = authorize;

/**
 * Blocks an EMPLOYEE-role account from operational modules (attendance, leave,
 * payroll, documents, etc.) until their onboarding has been APPROVED by
 * HR/Admin. Deliberately re-reads Employee.onboardingStatus from the database
 * on every request rather than trusting anything on the JWT/request — the
 * whole point is that a client cannot unlock itself by editing local state,
 * cookies, or the request payload.
 *
 * Only ever gates the EMPLOYEE role. HR_ADMIN, every elevated role, and every
 * other administrative/manager role pass straight through, matching the
 * requirement that onboarding-lock never applies to admin/HR/founder access.
 */
const requireOnboardingApproved = () => {
    return async (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
            return;
        }
        if (req.user.role !== 'EMPLOYEE') {
            next();
            return;
        }
        try {
            const { Employee } = require('../models/Employee');
            const employee = await Employee.findOne({ user: req.user.userId }).select('onboardingStatus');
            if (!employee || employee.onboardingStatus !== 'APPROVED') {
                res.status(403).json({
                    error: {
                        code: 'ONBOARDING_INCOMPLETE',
                        message: 'Complete your onboarding and wait for HR/Admin approval before accessing this module.',
                    },
                });
                return;
            }
            next();
        }
        catch (err) {
            next(err);
        }
    };
};
exports.requireOnboardingApproved = requireOnboardingApproved;

const authorizeOwnerOrAdmin = (getUserId) => {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
            return;
        }
        const targetId = getUserId(req);
        const isAdmin = isElevated(req.user.role) || ['HR_ADMIN', 'FINANCE'].includes(req.user.role);
        const isOwner = req.user.userId === targetId;
        if (!isAdmin && !isOwner) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Access denied' } });
            return;
        }
        next();
    };
};
exports.authorizeOwnerOrAdmin = authorizeOwnerOrAdmin;

const requireMasterAdmin = () => (req, res, next) => {
    if (!req.user || !isMasterAdmin(req.user.role)) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Master Admin access required' } });
        return;
    }
    next();
};
exports.requireMasterAdmin = requireMasterAdmin;

const requireCompanySuperAdmin = () => (req, res, next) => {
    if (!req.user || !isCompanySuperAdmin(req.user.role) || isMasterAdmin(req.user.role)) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Company Super Admin privileges required. HR Admin cannot modify organization settings.' } });
        return;
    }
    next();
};
exports.requireCompanySuperAdmin = requireCompanySuperAdmin;

const requireTenant = () => (req, res, next) => {
    if (!req.user || isMasterAdmin(req.user.role) || !req.user.organization) {
        res.status(403).json({ error: { code: 'TENANT_REQUIRED', message: 'An organization context is required for this endpoint' } });
        return;
    }
    next();
};
exports.requireTenant = requireTenant;

const requireFeature = (flagName) => (req, res, next) => {
    if (req.user?.role === 'MASTER_ADMIN') return next();
    const flags = req.orgFeatureFlags;
    if (flags && flags[flagName] === false) {
        res.status(403).json({ error: { code: 'FEATURE_DISABLED', message: `The ${flagName} module is disabled for your organization.` } });
        return;
    }
    next();
};
exports.requireFeature = requireFeature;

const requirePermission = (permissionKey) => (req, res, next) => {
    if (!req.user) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
    }
    if (isCompanySuperAdmin(req.user.role)) return next();
    const overrides = req.orgRolePermissions?.[req.user.role];
    if (overrides && overrides[permissionKey] === false) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Your role does not have permission for this action' } });
        return;
    }
    next();
};
exports.requirePermission = requirePermission;