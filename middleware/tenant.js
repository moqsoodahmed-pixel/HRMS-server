"use strict";
const { AsyncLocalStorage } = require('async_hooks');
const mongoose = require('mongoose');

const tenantStorage = new AsyncLocalStorage();

function getTenantContext() {
  return tenantStorage.getStore() || null;
}

function getTenantId() {
  const ctx = tenantStorage.getStore();
  return ctx?.organizationId || null;
}

function runWithTenant(organizationId, role, fn) {
  return tenantStorage.run(
    {
      organizationId: organizationId ? String(organizationId) : null,
      role,
      bypass: role === 'MASTER_ADMIN',
    },
    fn
  );
}

function runWithoutTenant(fn) {
  return tenantStorage.run({ organizationId: null, bypass: true }, fn);
}

/**
 * Mongoose plugin that enforces automatic tenant isolation via AsyncLocalStorage.
 * - Adds `organization` ObjectId field if absent.
 * - Auto-populates `organization` on save / insertMany when running inside a tenant context.
 * - Automatically scopes find / update / delete / count / aggregate queries by `organization`
 *   unless `skipTenantScope: true` is explicitly passed in query/aggregate options.
 */
function tenantPlugin(schema) {
  if (!schema.path('organization')) {
    schema.add({
      organization: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Organization',
        index: true,
      },
    });
  }

  schema.pre('save', function preSaveTenant(next) {
    const ctx = getTenantContext();
    if (ctx && !ctx.bypass && ctx.organizationId) {
      this.organization = new mongoose.Types.ObjectId(ctx.organizationId);
    }
    next();
  });

  schema.pre('insertMany', function preInsertManyTenant(next, docs) {
    const ctx = getTenantContext();
    if (ctx && !ctx.bypass && ctx.organizationId && Array.isArray(docs)) {
      const oid = new mongoose.Types.ObjectId(ctx.organizationId);
      for (const d of docs) {
        if (d) d.organization = oid;
      }
    }
    next();
  });

  const queryHooks = [
    'find',
    'findOne',
    'countDocuments',
    'estimatedDocumentCount',
    'distinct',
    'findOneAndUpdate',
    'findOneAndDelete',
    'updateOne',
    'updateMany',
    'deleteOne',
    'deleteMany',
  ];

  const updateHooks = new Set(['findOneAndUpdate', 'updateOne', 'updateMany']);

  for (const hook of queryHooks) {
    schema.pre(hook, function preQueryTenant(next) {
      const ctx = getTenantContext();
      if (!ctx || ctx.bypass) {
        return next();
      }
      const opts = typeof this.getOptions === 'function' ? this.getOptions() : {};
      if (opts && opts.skipTenantScope) {
        return next();
      }
      if (!ctx.organizationId) {
        return next(new Error('Tenant organization context is required'));
      }
      const oid = new mongoose.Types.ObjectId(ctx.organizationId);
      // Always enforce the active tenant boundary — overwrite any caller-supplied organization filter
      if (typeof this.setQuery === 'function' && typeof this.getFilter === 'function') {
        const current = { ...(this.getFilter() || {}) };
        delete current.organization;
        this.setQuery({ ...current, organization: oid });
      } else {
        this.where({ organization: oid });
      }
      // Prevent cross-tenant reassignment via update payloads
      if (updateHooks.has(hook) && typeof this.getUpdate === 'function') {
        const upd = this.getUpdate();
        if (upd && typeof upd === 'object') {
          if (upd.organization !== undefined) delete upd.organization;
          if (upd.$set && upd.$set.organization !== undefined) delete upd.$set.organization;
          if (upd.$setOnInsert && upd.$setOnInsert.organization !== undefined) delete upd.$setOnInsert.organization;
        }
      }
      next();
    });
  }

  schema.pre('aggregate', function preAggregateTenant(next) {
    const ctx = getTenantContext();
    if (!ctx || ctx.bypass) {
      return next();
    }
    if (this.options && this.options.skipTenantScope) {
      return next();
    }
    if (!ctx.organizationId) {
      return next(new Error('Tenant organization context is required'));
    }
    const oid = new mongoose.Types.ObjectId(ctx.organizationId);
    const pipeline = this.pipeline();
    const first = pipeline[0];
    if (first && first.$geoNear) {
      pipeline.splice(1, 0, { $match: { organization: oid } });
      return next();
    }
    pipeline.unshift({
      $match: { organization: oid },
    });
    next();
  });
}

/**
 * Express middleware: binds the authenticated user's organizationId into AsyncLocalStorage
 * for the duration of the HTTP request.
 */
function bindTenantContext(req, res, next) {
  if (!req.user) return next();
  if (req.user.role === 'MASTER_ADMIN') {
    return tenantStorage.run({ organizationId: null, role: 'MASTER_ADMIN', bypass: true }, next);
  }
  const orgId = req.user.organization ? String(req.user.organization) : null;
  if (!orgId) {
    return next();
  }
  req.organizationId = orgId;
  return tenantStorage.run({ organizationId: orgId, role: req.user.role }, next);
}

module.exports = {
  tenantStorage,
  getTenantContext,
  getTenantId,
  runWithTenant,
  runWithoutTenant,
  tenantPlugin,
  bindTenantContext,
};
