"use strict";
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
const isProd = process.env.NODE_ENV === 'production';

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-site' },
  contentSecurityPolicy: isProd ? undefined : false,
}));
app.set('trust proxy', 1);

// Parse CLIENT_URL as a comma-separated list and automatically expand each
// origin to include its www / non-www counterpart. This means adding
// https://www.dutylaunch.com to CLIENT_URL is optional — the non-www entry
// alone is enough to allow both. localhost and raw IP addresses are left
// as-is (no www variant is added for those).
const _rawOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, '')) // trim whitespace + trailing slash
  .filter(Boolean);

const _originSet = new Set(_rawOrigins);
for (const o of _rawOrigins) {
  try {
    const u = new URL(o);
    if (u.hostname.startsWith('www.')) {
      // Also allow the bare domain (e.g. https://dutylaunch.com)
      u.hostname = u.hostname.slice(4);
      _originSet.add(u.origin);
    } else if (u.hostname !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
      // Also allow the www domain (e.g. https://www.dutylaunch.com)
      u.hostname = 'www.' + u.hostname;
      _originSet.add(u.origin);
    }
  } catch (_) { /* malformed URL — skip */ }
}
const allowedOrigins = [..._originSet];

app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.includes(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // X-Device-Signal: added for the Mobile Device Restriction feature (see
  // utils/deviceDetection.js) — a best-effort client-side touch/platform
  // hint sent only on the login request (context/AuthContext.jsx). Every
  // other existing header/behavior here is unchanged.
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Device-Signal'],
}));

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX || (isProd ? '300' : '3000')),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, please slow down.' } },
});
app.use('/api', globalLimiter);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
app.use(mongoSanitize());
app.use(compression());

if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API Routes
const routerObj = routes.default || routes;
app.use('/api', routerObj);

// Unknown API routes → JSON 404
app.use('/api', notFound);

// Serve static uploads (appointment letters, branding assets, etc.)
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));
app.use('/api/uploads', express.static(uploadsDir));

// Serve the built React frontend
const CLIENT_DIST = path.join(__dirname, '../HRMS-client/dist');
if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

app.use(notFound);
app.use(errorHandler);

module.exports = app;
exports.default = app;