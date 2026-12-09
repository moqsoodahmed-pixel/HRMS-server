"use strict";
const { LearningProgress } = require('../models/LearningProgress');
const { Organization } = require('../models/Organization');

const FEATURE_RELEASE_VERSION = '2026.12.saas-v2';

function buildDynamicCatalog(role, orgFeatureFlags = {}) {
  const flags = orgFeatureFlags || {};
  const routes = [
    {
      route: '/dashboard',
      module: 'Dashboard',
      title: 'Workspace Overview',
      summary: 'Your real-time command center for attendance, leave balances, announcements, and quick actions.',
      steps: [
        {
          id: 'dash-help',
          selector: '[data-tour="help-button"]',
          title: 'Interactive Help & Tours',
          description: 'Opens contextual walkthroughs, searchable documentation, and FAQs for your current screen.',
          purpose: 'Provide instant self-service guidance without leaving your workflow.',
          expectedResult: 'Opens the Learning Drawer with page steps, tooltips, and FAQ search.',
          permissionRequired: 'All Authenticated Users',
          exampleUsage: 'Click "Help" on any page to launch or restart a step-by-step walkthrough.',
        },
        {
          id: 'dash-bell',
          selector: '[data-tour="notification-bell"]',
          title: 'Enterprise Notification Bell',
          description: 'Displays unread alerts, leave updates, payroll notices, and company announcements.',
          purpose: 'Keep employees and admins informed in real time.',
          expectedResult: 'Shows recent alerts with one-click navigation to the Notification Center.',
          permissionRequired: 'All Authenticated Users',
          exampleUsage: 'Click the bell icon to read alerts or open Notification Preferences.',
        },
        {
          id: 'dash-profile',
          selector: '[data-tour="user-menu"]',
          title: 'Profile & Session Menu',
          description: 'Shows your active role, profile link, and secure sign-out button.',
          purpose: 'Verify your active permissions and safely end your session.',
          expectedResult: 'Opens your account menu or signs you out securely.',
          permissionRequired: 'All Authenticated Users',
          exampleUsage: 'Click your avatar in the top-right corner to inspect your profile or log out.',
        },
      ],
    },
    {
      route: '/employees',
      module: 'Employees',
      title: 'Employee Directory & Lifecycle',
      summary: 'Manage staff profiles, reporting managers, roles, and onboarding approvals.',
      steps: [
        {
          id: 'emp-add',
          selector: '[data-tour="add-employee"], a[href="/employees/new"]',
          title: 'Add New Employee',
          description: 'Creates a new employee profile and login credentials inside your organization.',
          purpose: 'Onboard new hires with department, designation, and reporting line.',
          expectedResult: 'Creates an isolated employee + user record in your organization.',
          permissionRequired: 'COMPANY_SUPER_ADMIN, FOUNDER_CEO, CTO, HR_ADMIN, PROJECT_HEAD',
          exampleUsage: 'Click "Add Employee", fill details, and assign a role.',
        },
      ],
    },
    {
      route: '/payroll',
      module: 'Payroll',
      featureFlag: 'payroll',
      title: 'Payroll & Payslip Generation',
      summary: 'Configure salary structures, run monthly payroll, and download branded PDFs.',
      steps: [
        {
          id: 'pay-builder-link',
          selector: 'a[href="/payslip-builder"]',
          title: 'Enterprise Payslip Builder',
          description: 'Launch the drag-and-drop payslip designer for your organization.',
          purpose: 'Customize payslip layout, logo, QR code, stamp, and digital signature.',
          expectedResult: 'Opens /payslip-builder where your default template governs all generated PDFs.',
          permissionRequired: 'COMPANY_SUPER_ADMIN, HR_ADMIN, FINANCE',
          exampleUsage: 'Open Payslip Builder, drag sections, and click "Set Default".',
        },
      ],
    },
    {
      route: '/payslip-builder',
      module: 'Payslip Builder',
      featureFlag: 'payslipBuilder',
      title: 'Drag-and-Drop Payslip Designer',
      summary: 'Design custom payslip templates with version history, watermark, QR code, and PDF preview.',
      steps: [
        {
          id: 'pb-canvas',
          selector: '[data-tour="pb-canvas"]',
          title: 'Interactive Drag-and-Drop Canvas',
          description: 'Reorder payslip sections and preview A4 styling live.',
          purpose: 'Eliminate hardcoded layouts and tailor payslips to company standards.',
          expectedResult: 'Reorders sections immediately and reflects changes in PDF export.',
          permissionRequired: 'COMPANY_SUPER_ADMIN, HR_ADMIN, FINANCE',
          exampleUsage: 'Drag "QR Code, Stamp & Signature" above "Terms & Conditions", then click Save Version.',
        },
      ],
    },
    {
      route: '/document-builder',
      module: 'Document Builder',
      title: 'Dynamic HR Document Builder',
      summary: 'Design or upload templates with {{placeholders}} and generate official PDFs automatically.',
      steps: [
        {
          id: 'db-create',
          selector: '[data-tour="doc-new-btn"]',
          title: 'Create / Upload Document Template',
          description: 'Design Offer, Appointment, Experience, Relieving, NDA, or Policy templates.',
          purpose: 'Automate HR letter generation using live employee and organization data.',
          expectedResult: 'Saves template as Draft or Published and renders PDFs with real employee values.',
          permissionRequired: 'COMPANY_SUPER_ADMIN, HR_ADMIN',
          exampleUsage: 'Insert {{employee_name}} and {{salary}}, preview, publish, and export PDF.',
        },
      ],
    },
    {
      route: '/notifications',
      module: 'Notification Center',
      title: 'Enterprise Notification Center',
      summary: 'Manage In-App, Email, and Push preferences, priority alerts, and scheduled broadcasts.',
      steps: [
        {
          id: 'nc-prefs',
          selector: '[data-tour="notif-prefs-tab"]',
          title: 'Notification Preferences',
          description: 'Control In-App, Email, and Browser Push channels per alert category.',
          purpose: 'Let every user tailor how they receive Leave, Payroll, Attendance, and Policy alerts.',
          expectedResult: 'Saves your channel and category preferences immediately.',
          permissionRequired: 'All Authenticated Users',
          exampleUsage: 'Open Preferences tab and toggle Push Notifications or Birthday Wishes.',
        },
      ],
    },
    {
      route: '/organization-branding',
      module: 'Organization & Branding',
      title: 'White-Label Organization Branding',
      summary: 'Configure company logo, primary/secondary colors, fonts, portal title, and role permissions.',
      steps: [
        {
          id: 'ob-save',
          selector: '[data-tour="branding-save"]',
          title: 'Apply Organization Branding',
          description: 'Updates theme colors, logo, favicon, fonts, and email templates across the portal.',
          purpose: 'White-label the HRMS for your company with zero developer changes.',
          expectedResult: 'Instantly re-themes buttons, sidebar, browser title, and email signatures.',
          permissionRequired: 'COMPANY_SUPER_ADMIN, FOUNDER_CEO, CTO, SUPER_ADMIN',
          exampleUsage: 'Pick a primary color, upload your logo, and click Apply Branding.',
        },
      ],
    },
    {
      route: '/master-admin',
      module: 'Master SaaS Console',
      title: 'Platform Master Admin Console',
      summary: 'Cross-tenant control plane for organizations, DAU/MAU, server health, backups, and maintenance mode.',
      steps: [
        {
          id: 'ma-create',
          selector: '[data-tour="ma-create-org"]',
          title: 'Create Tenant Organization',
          description: 'Provisions a new isolated company workspace with its own Company Super Admin.',
          purpose: 'Onboard new SaaS customer organizations in seconds.',
          expectedResult: 'Creates Organization, OrgSettings, default Leave Types, Payslip Template, and Admin login.',
          permissionRequired: 'MASTER_ADMIN',
          exampleUsage: 'Click Create Organization, enter company details and admin email, and submit.',
        },
      ],
    },
  ];

  const activeGuides = routes.filter((r) => {
    if (r.route === '/master-admin' && role !== 'MASTER_ADMIN') return false;
    if (r.route !== '/master-admin' && role === 'MASTER_ADMIN') return false;
    if (r.featureFlag && flags[r.featureFlag] === false) return false;
    return true;
  });

  const faqs = [
    {
      id: 'faq-isolation',
      category: 'Multi-Tenancy',
      question: 'Can another organization view my employees, payroll, or leads?',
      answer: 'No. Every database query and upload path is automatically scoped by your organization ID via tenant isolation middleware.',
    },
    {
      id: 'faq-payslip',
      category: 'Payslip Builder',
      question: 'How do I make a custom payslip layout apply to all monthly payslips?',
      answer: 'Open Payslip Builder, design your layout, save a version, and click "Set Default". Every generated or downloaded payslip PDF automatically uses the active default template.',
    },
    {
      id: 'faq-docs',
      category: 'Document Builder',
      question: 'Which placeholders are supported in Document Builder?',
      answer: 'You can use {{employee_name}}, {{employee_code}}, {{joining_date}}, {{salary}}, {{designation}}, {{department}}, {{work_location}}, {{manager_name}}, {{company_logo}}, {{company_name}}, {{company_address}}, {{hr_email}}, and {{current_date}}.',
    },
    {
      id: 'faq-tours',
      category: 'Learning System',
      question: 'How do I restart the interactive walkthrough?',
      answer: 'Click the Help button in the top header on any page and choose "Restart Walkthrough". Progress is saved per user and updates automatically when new features ship.',
    },
    {
      id: 'faq-notifs',
      category: 'Notification Center',
      question: 'How do I enable browser push notifications or mute specific alerts?',
      answer: 'Open Notification Center -> Preferences, toggle Browser Push or Email/In-App channels, and customize individual categories such as Payroll, Leave, or Attendance.',
    },
  ];

  return { featureVersion: FEATURE_RELEASE_VERSION, guides: activeGuides, faqs };
}

const getLearningBundle = async (req, res, next) => {
  try {
    let flags = {};
    if (req.organizationId) {
      const org = await Organization.findById(req.organizationId).select('featureFlags').lean();
      flags = org?.featureFlags || {};
    }
    let progress = await LearningProgress.findOne({ user: req.user.userId }).lean();
    if (!progress) {
      progress = await LearningProgress.create({
        user: req.user.userId,
        organization: req.organizationId || null,
        firstLoginCompleted: false,
        completedTours: [],
        skippedTours: [],
        featureVersionSeen: '',
      });
    }
    const catalog = buildDynamicCatalog(req.user.role, flags);
    const hasNewFeatures = Boolean(progress.featureVersionSeen && progress.featureVersionSeen !== catalog.featureVersion);
    res.json({
      data: {
        ...catalog,
        hasNewFeatures,
        progress,
      },
    });
  } catch (err) { next(err); }
};

const updateLearningProgress = async (req, res, next) => {
  try {
    const { completeTour, skipTour, firstLoginCompleted, reset, markVersionSeen } = req.body || {};
    let progress = await LearningProgress.findOne({ user: req.user.userId });
    if (!progress) {
      progress = new LearningProgress({ user: req.user.userId, organization: req.organizationId || null });
    }
    if (reset) {
      progress.firstLoginCompleted = false;
      progress.completedTours = [];
      progress.skippedTours = [];
    }
    if (firstLoginCompleted !== undefined) {
      progress.firstLoginCompleted = Boolean(firstLoginCompleted);
      progress.featureVersionSeen = FEATURE_RELEASE_VERSION;
    }
    if (markVersionSeen) {
      progress.featureVersionSeen = FEATURE_RELEASE_VERSION;
    }
    if (completeTour && !progress.completedTours.includes(completeTour)) {
      progress.completedTours.push(completeTour);
      progress.lastCompletedAt = new Date();
      progress.featureVersionSeen = FEATURE_RELEASE_VERSION;
    }
    if (skipTour && !progress.skippedTours.includes(skipTour)) {
      progress.skippedTours.push(skipTour);
      progress.featureVersionSeen = FEATURE_RELEASE_VERSION;
    }
    await progress.save();
    res.json({ data: progress });
  } catch (err) { next(err); }
};

module.exports = {
  getLearningBundle,
  updateLearningProgress,
  FEATURE_RELEASE_VERSION,
};
