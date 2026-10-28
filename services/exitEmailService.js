"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exitEmailService = void 0;

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_API_KEY = process.env.BREVO_API_KEY;
const SMTP_CONFIGURED = Boolean(BREVO_API_KEY);

function parseFrom(raw) {
    const fallback = { name: 'DutyLaunch HRMS', email: 'noreply@dutylaunch.com' };
    if (!raw) return fallback;
    const match = raw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
    if (match) {
        const name = match[1].trim();
        return { name: name || fallback.name, email: match[2].trim() };
    }
    return { name: fallback.name, email: raw.trim() };
}
const MAIL_FROM = parseFrom(process.env.LEAVE_EMAIL_FROM);

async function sendMail({ to, subject, html }) {
    if (!SMTP_CONFIGURED) {
        console.warn(`[email] BREVO_API_KEY is not configured — simulated "${subject}" to ${to}`);
        return { skipped: true };
    }
    try {
        const res = await fetch(BREVO_API_URL, {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                'api-key': BREVO_API_KEY,
            },
            body: JSON.stringify({
                sender: MAIL_FROM,
                to: [{ email: to }],
                subject,
                htmlContent: html,
            }),
        });
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw new Error(`Brevo API responded ${res.status}: ${body}`);
        }
        const result = await res.json();
        console.log(`[email] sent "${subject}" to ${to} (messageId: ${result?.messageId || 'n/a'})`);
        return result;
    } catch (err) {
        console.error('[email] send failed:', err.message);
        return { failed: true, error: err.message };
    }
}

function buildCorporateEmailLayout({ headline, badgeText, badgeColor = '#2563eb', bodyHtml, ctaText, ctaUrl, metadataTable = [] }) {
    const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
    const buttonUrl = ctaUrl ? (ctaUrl.startsWith('http') ? ctaUrl : `${clientUrl}${ctaUrl}`) : null;

    let tableHtml = '';
    if (metadataTable && metadataTable.length > 0) {
        const rows = metadataTable
            .filter(row => row && row.label && row.value != null && row.value !== '')
            .map(row => `
                <tr>
                    <td style="padding: 10px 14px; font-weight: 500; color: #64748b; font-size: 13px; width: 35%; border-bottom: 1px solid #e2e8f0; vertical-align: top;">${row.label}</td>
                    <td style="padding: 10px 14px; font-weight: 600; color: #0f172a; font-size: 13px; border-bottom: 1px solid #e2e8f0;">${row.value}</td>
                </tr>
            `).join('');
        tableHtml = `
            <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0; overflow: hidden;">
                ${rows}
            </table>
        `;
    }

    return `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${headline}</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; color: #1e293b;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f1f5f9; padding: 36px 16px;">
                <tr>
                    <td align="center">
                        <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 620px; background-color: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
                            <!-- Corporate Header -->
                            <tr>
                                <td style="background-color: #0f172a; padding: 22px 32px; border-bottom: 3px solid #2563eb;">
                                    <table width="100%" cellpadding="0" cellspacing="0">
                                        <tr>
                                            <td align="left">
                                                <span style="color: #ffffff; font-size: 20px; font-weight: 700; letter-spacing: -0.3px;">DutyLaunch<span style="color: #38bdf8;">™</span></span>
                                                <span style="display: block; color: #94a3b8; font-size: 11px; text-transform: uppercase; letter-spacing: 1.2px; font-weight: 600; margin-top: 2px;">HRMS Portal</span>
                                            </td>
                                            ${badgeText ? `
                                                <td align="right">
                                                    <span style="display: inline-block; padding: 5px 12px; background-color: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.2); color: #f8fafc; font-size: 11px; font-weight: 600; border-radius: 20px; text-transform: uppercase; letter-spacing: 0.8px;">
                                                        ${badgeText}
                                                    </span>
                                                </td>
                                            ` : ''}
                                        </tr>
                                    </table>
                                </td>
                            </tr>

                            <!-- Card Content -->
                            <tr>
                                <td style="padding: 32px; font-size: 14px; line-height: 1.6; color: #1e293b;">
                                    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.3px;">
                                        ${headline}
                                    </h1>
                                    
                                    <div style="font-size: 14px; line-height: 1.6; color: #334155;">
                                        ${bodyHtml}
                                    </div>

                                    ${tableHtml}

                                    ${buttonUrl && ctaText ? `
                                        <div style="margin: 28px 0 16px 0; text-align: left;">
                                            <a href="${buttonUrl}" style="display: inline-block; padding: 12px 28px; background-color: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px; box-shadow: 0 2px 4px rgba(37, 99, 235, 0.25);">
                                                ${ctaText} &rarr;
                                            </a>
                                        </div>
                                    ` : ''}
                                </td>
                            </tr>

                            <!-- Corporate Footer -->
                            <tr>
                                <td style="padding: 24px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; color: #64748b; font-size: 12px; line-height: 1.5;">
                                    <p style="margin: 0 0 6px 0; font-weight: 600; color: #334155;">
                                        DutyLaunch Solutions Private Limited
                                    </p>
                                    <p style="margin: 0 0 12px 0;">
                                        Support: <a href="mailto:support@dutylaunch.com" style="color: #2563eb; text-decoration: none;">support@dutylaunch.com</a> &bull; 
                                        Web: <a href="https://dutylaunch.com" style="color: #2563eb; text-decoration: none;">https://dutylaunch.com</a>
                                    </p>
                                    <p style="margin: 0 0 8px 0; font-size: 11px; color: #94a3b8;">
                                        This is an automated system communication generated by DutyLaunch HRMS.
                                    </p>
                                    <div style="font-size: 10px; color: #94a3b8; border-top: 1px dashed #cbd5e1; padding-top: 10px; margin-top: 10px;">
                                        <strong>Confidentiality Notice:</strong> This email and any files transmitted with it are confidential and intended solely for the use of the individual or entity to whom they are addressed. If you have received this transmission in error, please immediately notify the system administrator and delete this email.
                                    </div>
                                </td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>
        </body>
        </html>
    `;
}

exports.exitEmailService = {
    /**
     * EMAIL 1: Employee Submitted Exit
     * Recipient: HR, Founder, CEO, CTO, Reporting Manager
     */
    async sendExitSubmissionAlert(email, approverName, details) {
        const {
            employeeName, employeeCode, department, designation,
            reason, requestedLastWorkingDate, submittedDate, comments,
        } = details;
        const formattedLwd = requestedLastWorkingDate ? new Date(requestedLastWorkingDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A';
        const formattedSubmitted = submittedDate ? new Date(submittedDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : new Date().toLocaleDateString('en-IN');

        const html = buildCorporateEmailLayout({
            headline: 'New Resignation Request Submitted',
            badgeText: 'Action Required',
            badgeColor: '#eab308',
            bodyHtml: `
                <p>Dear ${approverName},</p>
                <p>This is to inform you that <strong>${employeeName}</strong> has submitted an official resignation request through the HRMS Portal and is awaiting your review and approval.</p>
                <p>Please review the resignation details below and take appropriate action on the HRMS portal.</p>
            `,
            metadataTable: [
                { label: 'Employee Name', value: employeeName },
                { label: 'Employee ID', value: employeeCode || '—' },
                { label: 'Department', value: department || '—' },
                { label: 'Designation', value: designation || '—' },
                { label: 'Reason for Leaving', value: reason || '—' },
                { label: 'Requested Last Working Day', value: formattedLwd },
                { label: 'Submitted Date', value: formattedSubmitted },
                { label: 'Detailed Comments', value: comments || 'None provided' },
            ],
            ctaText: 'Review Exit Request',
            ctaUrl: '/offboarding',
        });

        return sendMail({
            to: email,
            subject: `New Resignation Request Submitted - ${employeeName}`,
            html,
        });
    },

    /**
     * EMAIL 2: Approval Received
     * Recipient: Employee
     */
    async sendExitApprovalNotification(email, employeeName, details) {
        const {
            lastWorkingDate, noticePeriodDays, managerName, hrContactEmail,
        } = details;
        const formattedLwd = lastWorkingDate ? new Date(lastWorkingDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'As Scheduled';

        const html = buildCorporateEmailLayout({
            headline: 'Your Resignation Request Has Been Approved',
            badgeText: 'Exit Approved',
            badgeColor: '#16a34a',
            bodyHtml: `
                <p>Dear ${employeeName},</p>
                <p>Your formal resignation request has been <strong>approved</strong> by the management team at DutyLaunch Solutions Private Limited.</p>
                <p>We appreciate the dedication and contributions you have made during your tenure with our organization. Your confirmed exit schedule and formal next steps are outlined below:</p>
                <div style="background-color: #eff6ff; border-left: 4px solid #2563eb; padding: 14px 18px; margin: 18px 0; border-radius: 4px;">
                    <strong style="color: #1e40af; font-size: 13px;">Immediate Next Steps:</strong>
                    <ul style="margin: 8px 0 0 0; padding-left: 20px; color: #1e3a8a; font-size: 13px;">
                        <li>Complete your assigned Offboarding Checklist in the portal.</li>
                        <li>Coordinate with IT and HR for the return of all company-issued assets.</li>
                        <li>Complete knowledge transfer and handover with your reporting manager.</li>
                        <li>Finance & Payroll will process your Full & Final Settlement (FNF).</li>
                    </ul>
                </div>
                <p>If you have any questions regarding your exit transition, please feel free to reach out to your HR contact.</p>
            `,
            metadataTable: [
                { label: 'Confirmed Last Working Day', value: formattedLwd },
                { label: 'Notice Period Duration', value: noticePeriodDays != null ? `${noticePeriodDays} Days` : 'Standard' },
                { label: 'Reporting Manager', value: managerName || 'Assigned Manager' },
                { label: 'HR Contact Email', value: hrContactEmail || 'hr@dutylaunch.com' },
            ],
            ctaText: 'View Offboarding Portal',
            ctaUrl: '/exit',
        });

        return sendMail({
            to: email,
            subject: 'Your Resignation Request Has Been Approved',
            html,
        });
    },

    /**
     * EMAIL 3: Exit Rejected
     * Recipient: Employee
     */
    async sendExitRejectionNotification(email, employeeName, details) {
        const { rejectionReason, reviewerComments, nextAction } = details;

        const html = buildCorporateEmailLayout({
            headline: 'Update Regarding Your Resignation Request',
            badgeText: 'Request Rejected',
            badgeColor: '#dc2626',
            bodyHtml: `
                <p>Dear ${employeeName},</p>
                <p>We have reviewed your recent resignation request submitted through the HRMS Portal. At this time, management has <strong>declined</strong> your request due to the reasons specified below:</p>
            `,
            metadataTable: [
                { label: 'Reason for Decision', value: rejectionReason || 'Operational requirements / Discussions pending' },
                { label: 'Approver Notes', value: reviewerComments || 'Please discuss with HR / Leadership' },
                { label: 'Recommended Next Action', value: nextAction || 'Please schedule an in-person or virtual consultation with your HR Partner.' },
            ],
            ctaText: 'View Request in HRMS',
            ctaUrl: '/exit',
        });

        return sendMail({
            to: email,
            subject: 'Update Regarding Your Resignation Request',
            html,
        });
    },

    /**
     * EMAIL 4: Exit Initiated / Department Notification
     * Recipient: IT, Payroll, HR, Admin, Security
     */
    async sendExitInitiatedDepartmentAlert(email, recipientRole, details) {
        const {
            employeeName, employeeCode, department, designation, lastWorkingDate,
        } = details;
        const formattedLwd = lastWorkingDate ? new Date(lastWorkingDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Pending Confirmation';

        const html = buildCorporateEmailLayout({
            headline: `Employee Exit Formalities Initiated - ${employeeName}`,
            badgeText: `${recipientRole} Notification`,
            badgeColor: '#6366f1',
            bodyHtml: `
                <p>Dear <strong>${recipientRole} Team</strong>,</p>
                <p>The formal exit process has been officially approved and started for the following employee. Please begin your department-specific offboarding protocol, asset retrieval, and clearances accordingly:</p>
            `,
            metadataTable: [
                { label: 'Employee Name', value: employeeName },
                { label: 'Employee ID', value: employeeCode || '—' },
                { label: 'Department', value: department || '—' },
                { label: 'Designation', value: designation || '—' },
                { label: 'Confirmed Last Working Day', value: formattedLwd },
                { label: 'Department Responsibilities', value: 'Complete checklist tasks, asset verification, and clearance sign-offs prior to LWD.' },
            ],
            ctaText: 'Access Offboarding Management',
            ctaUrl: '/offboarding',
        });

        return sendMail({
            to: email,
            subject: `Employee Exit Process Started - ${employeeName}`,
            html,
        });
    },

    /**
     * EMAIL 5: Assets Pending Reminder
     * Recipient: Employee (cc IT/HR)
     */
    async sendPendingAssetsReminder(email, employeeName, details) {
        const { pendingAssetsList = [], lastWorkingDate } = details;
        const formattedLwd = lastWorkingDate ? new Date(lastWorkingDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'approaching';

        const assetsItemsHtml = pendingAssetsList.length > 0
            ? pendingAssetsList.map(a => `<li><strong>${a.name || a}</strong>${a.assetCode ? ` (${a.assetCode})` : ''}</li>`).join('')
            : '<li>Company hardware, access cards, and credentials</li>';

        const html = buildCorporateEmailLayout({
            headline: 'Action Required: Pending Company Assets Return',
            badgeText: 'Urgent Reminder',
            badgeColor: '#f97316',
            bodyHtml: `
                <p>Dear ${employeeName},</p>
                <p>As your final working day (${formattedLwd}) is approaching, our records indicate that the following company assets assigned to you are still pending return to the IT / HR department:</p>
                <ul style="background: #fff7ed; border: 1px solid #ffedd5; padding: 14px 28px; border-radius: 6px; color: #9a3412;">
                    ${assetsItemsHtml}
                </ul>
                <p>Please arrange to hand over all company property in good working condition to the designated IT/HR representatives. Timely asset recovery is required to finalize your Full & Final Settlement (FNF) and release your Relieving Letter.</p>
            `,
            ctaText: 'Check Asset Return Status',
            ctaUrl: '/exit',
        });

        return sendMail({
            to: email,
            subject: `Action Required: Pending Company Assets Return - ${employeeName}`,
            html,
        });
    },

    /**
     * EMAIL 6: Final Working Day Message
     * Recipient: Employee
     */
    async sendFinalWorkingDayFarewell(email, employeeName, details) {
        const { managerName, hrContactEmail } = details;

        const html = buildCorporateEmailLayout({
            headline: 'Wishing You Continued Success - DutyLaunch Solutions',
            badgeText: 'Farewell & Gratitude',
            badgeColor: '#0ea5e9',
            bodyHtml: `
                <p>Dear ${employeeName},</p>
                <p>Today marks your <strong>final working day</strong> with DutyLaunch Solutions Private Limited.</p>
                <p>On behalf of the entire leadership team, management, and your colleagues, we would like to express our heartfelt gratitude for the dedication, hard work, and valuable contributions you have made during your tenure with us.</p>
                <p>It has been a privilege having you as an integral part of our team, and we wish you the very best of success, happiness, and prosperity in all your future professional and personal endeavors.</p>
                <p>Please stay in touch with our alumni network and feel free to reach out to HR for any post-employment queries.</p>
            `,
            metadataTable: [
                { label: 'Reporting Manager', value: managerName || 'Management Team' },
                { label: 'HR Support Email', value: hrContactEmail || 'hr@dutylaunch.com' },
            ],
            ctaText: 'Access HRMS Portal',
            ctaUrl: '/exit',
        });

        return sendMail({
            to: email,
            subject: `Wishing You the Best on Your Final Working Day - DutyLaunch Solutions`,
            html,
        });
    },

    /**
     * EMAIL 7: Exit Completed
     * Recipient: Employee
     */
    async sendExitCompletedNotification(email, employeeName, details) {
        const { lastWorkingDate, supportEmail } = details;
        const formattedLwd = lastWorkingDate ? new Date(lastWorkingDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'recently';

        const html = buildCorporateEmailLayout({
            headline: 'Exit Formalities Officially Concluded',
            badgeText: 'Formal Exit Complete',
            badgeColor: '#10b981',
            bodyHtml: `
                <p>Dear ${employeeName},</p>
                <p>Your employment with <strong>DutyLaunch Solutions Private Limited</strong> has officially concluded as of ${formattedLwd}. All mandatory offboarding clearances, asset returns, and Full & Final Settlement (FNF) processing have been completed.</p>
                <p>Thank you once again for your contribution to our company. We wish you every success in your career journey ahead.</p>
                <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 14px 18px; margin: 18px 0; border-radius: 6px;">
                    <strong style="color: #166534; font-size: 13px;">Available Documents & Settlement:</strong>
                    <ul style="margin: 8px 0 0 0; padding-left: 20px; color: #14532d; font-size: 13px;">
                        <li><strong>Relieving Letter:</strong> Generated and downloadable from your HRMS documents portal.</li>
                        <li><strong>Experience Certificate:</strong> Generated and verified on company letterhead.</li>
                        <li><strong>Full & Final Statement (FNF):</strong> Processed for electronic bank transfer.</li>
                    </ul>
                </div>
                <p>For any future employment verification, reference requests, or tax inquiries, please contact our support team at <a href="mailto:${supportEmail || 'support@dutylaunch.com'}" style="color: #2563eb; text-decoration: none;">${supportEmail || 'support@dutylaunch.com'}</a>.</p>
            `,
            metadataTable: [
                { label: 'Official Separation Date', value: formattedLwd },
                { label: 'Settlement Status', value: 'Completed & Signed Off' },
                { label: 'Corporate Support', value: supportEmail || 'support@dutylaunch.com' },
            ],
            ctaText: 'Download Exit Documents',
            ctaUrl: '/exit',
        });

        return sendMail({
            to: email,
            subject: `Your Employment with DutyLaunch Solutions Has Officially Concluded - Exit Completed`,
            html,
        });
    },
};

