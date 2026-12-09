"use strict";
const mongoose = require('mongoose');
const { tenantPlugin } = require('../middleware/tenant');

const learningProgressSchema = new mongoose.Schema({
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  firstLoginCompleted: { type: Boolean, default: false },
  completedTours: { type: [String], default: [] },
  skippedTours: { type: [String], default: [] },
  featureVersionSeen: { type: String, default: '' },
  lastCompletedAt: { type: Date },
}, { timestamps: true });

learningProgressSchema.plugin(tenantPlugin);

exports.LearningProgress = mongoose.model('LearningProgress', learningProgressSchema);
