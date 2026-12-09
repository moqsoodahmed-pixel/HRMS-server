"use strict";
const mongoose = require("mongoose");

/**
 * Lead — a sales contact imported via CSV or Excel.
 * Extended with: statusHistory, assignedAt, lastContactedAt,
 * statusUpdatedAt/By, assignmentRound, reassignmentHistory, uploadBatchId.
 */
const statusHistorySchema = new mongoose.Schema({
  previousStatus: { type: String },
  newStatus: { type: String, required: true },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  changedAt: { type: Date, default: Date.now },
  notes: { type: String },
}, { _id: false });

const reassignmentSchema = new mongoose.Schema({
  fromEmployee: { type: mongoose.Schema.Types.ObjectId, ref: "Employee" },
  toEmployee: { type: mongoose.Schema.Types.ObjectId, ref: "Employee" },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  changedAt: { type: Date, default: Date.now },
  reason: { type: String },
}, { _id: false });

const leadSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    // Digits-only last-10 form of `phone` and lowercased/trimmed form of
    // `email` — populated at import time purely so duplicate leads (same
    // contact re-uploaded, possibly under a different company name/casing)
    // can be found with a plain indexed lookup instead of a regex/JS scan
    // over the raw values. Not shown anywhere in the UI. See
    // leadController.js normalizePhone()/normalizeEmail()/excludeExistingLeads().
    normalizedPhone: { type: String, trim: true },
    normalizedEmail: { type: String, trim: true, lowercase: true },
    company: { type: String, trim: true },
    state: { type: String, trim: true }, // e.g. "Karnataka" — captured from uploaded file when present
    status: {
      type: String,
      enum: ["NEW", "CONTACTED", "INTERESTED", "NOT_INTERESTED", "CONVERTED", "LOST"],
      default: "NEW",
    },
    notes: { type: String, trim: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    uploadBatch: { type: String }, // human-readable batch ID e.g. UPLOAD-2026-09-09-001
    uploadBatchTimestamp: { type: String }, // ISO timestamp for internal use
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", default: null },
    assignedAt: { type: Date },
    lastContactedAt: { type: Date },
    statusUpdatedAt: { type: Date },
    statusUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    assignmentRound: { type: Number },
    assignmentBatchSize: { type: Number },
    // Calling data fields (for sales team use)
    callStatus: {
      type: String,
      enum: ["", "Busy", "Connected", "Switched Off", "not answered", "picked but disconnected", "out of service", "call later"],
      default: "",
    },
    serviceInterest: {
      type: String,
      enum: ["", "Startup India", "GST", "MSME", "Trademark", "Labour Certificate", "Website Development", "Others"],
      default: "",
    },
    callNotes: { type: String, trim: true },
    // History
    statusHistory: [statusHistorySchema],
    reassignmentHistory: [reassignmentSchema],
    // Batch metadata stored per lead for audit
    totalInBatch: { type: Number },
    validInBatch: { type: Number },
    skippedInBatch: { type: Number },
    // Soft-delete: "archived" leads are hidden from active lists but kept
    // in the database and visible in the History section. Sales team members
    // can archive leads they consider done/dead, and management can restore
    // them if needed.
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    archiveReason: { type: String, trim: true },
  },
  { timestamps: true }
);

leadSchema.index({ status: 1 });
leadSchema.index({ state: 1 });
leadSchema.index({ uploadBatch: 1 });
leadSchema.index({ email: 1 });
leadSchema.index({ normalizedPhone: 1 });
leadSchema.index({ normalizedEmail: 1 });
leadSchema.index({ assignedTo: 1 });
leadSchema.index({ assignedTo: 1, status: 1 });
leadSchema.index({ uploadBatch: 1, createdAt: -1 });
leadSchema.index({ isArchived: 1 });
leadSchema.index({ isArchived: 1, assignedTo: 1 });
leadSchema.plugin(require('../middleware/tenant').tenantPlugin);

exports.Lead = mongoose.model("Lead", leadSchema);