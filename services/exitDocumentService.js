"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exitDocumentService = void 0;

const PDFDocument = require("pdfkit");

function fmtDate(d) {
    if (!d) return 'N/A';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return 'N/A';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtCurrency(n) {
    const val = parseFloat(n) || 0;
    return 'Rs. ' + val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function drawHeader(doc, title, refCode, dateStr) {
    // Top company bar
    doc.fillColor('#0f172a').fontSize(18).font('Helvetica-Bold').text('DutyLaunch Solutions Private Limited', { align: 'center' });
    doc.fillColor('#64748b').fontSize(8).font('Helvetica').text(
        'Balaji Arcade, 20th L Cross Rd, 4th Block, Koramangala, Bengaluru, Karnataka 560095\nEmail: hr@dutylaunch.com | Web: https://dutylaunch.com',
        { align: 'center', lineGap: 2 }
    );
    doc.moveDown(0.5);

    // Decorative rule
    const y = doc.y;
    doc.strokeColor('#2563eb').lineWidth(2).moveTo(48, y).lineTo(547, y).stroke();
    doc.moveDown(1);

    // Meta row (Ref & Date)
    const currentY = doc.y;
    doc.fillColor('#475569').fontSize(9).font('Helvetica-Bold').text(`Ref No: ${refCode}`, 48, currentY);
    doc.fillColor('#475569').fontSize(9).font('Helvetica').text(`Date: ${dateStr}`, 400, currentY, { align: 'right', width: 147 });
    doc.moveDown(1.5);

    // Document Title
    doc.fillColor('#1e3a8a').fontSize(14).font('Helvetica-Bold').text(title.toUpperCase(), { align: 'center', underline: true });
    doc.moveDown(1.2);
}

function drawSignatory(doc, signatoryName = 'Authorized Signatory', signatoryTitle = 'Head of Human Resources') {
    doc.moveDown(2);
    if (doc.y > 660) {
        doc.addPage();
    }
    const startY = doc.y;
    doc.fillColor('#1e293b').fontSize(10).font('Helvetica').text('Sincerely,', 48, startY);
    doc.font('Helvetica-Bold').text('For DutyLaunch Solutions Private Limited', 48, startY + 16);
    
    // Space for signature stamp
    doc.moveDown(3);
    const signY = doc.y;
    doc.strokeColor('#cbd5e1').lineWidth(1).moveTo(48, signY).lineTo(200, signY).stroke();
    doc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold').text(signatoryName, 48, signY + 6);
    doc.fillColor('#64748b').fontSize(9).font('Helvetica').text(signatoryTitle, 48, signY + 20);
    doc.fillColor('#94a3b8').fontSize(8).font('Helvetica-Oblique').text('(System verified electronic signature)', 48, signY + 34);
}

function drawFooter(doc) {
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
        doc.switchToPage(i);
        doc.fillColor('#94a3b8').fontSize(8).font('Helvetica').text(
            'This is a system generated document issued by DutyLaunch Solutions Private Limited. For verification, contact hr@dutylaunch.com',
            48,
            760,
            { align: 'center', width: 500 }
        );
        doc.text(`Page ${i + 1} of ${pages.count}`, 48, 772, { align: 'center', width: 500 });
    }
}

exports.exitDocumentService = {
    /**
     * Generate Relieving Letter PDF
     */
    async generateRelievingLetter(exitRequest, employee) {
        return new Promise((resolve, reject) => {
            try {
                const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
                const buffers = [];
                doc.on('data', b => buffers.push(b));
                doc.on('end', () => resolve(Buffer.concat(buffers)));

                const refNo = `DL/REL/${new Date().getFullYear()}/${String(exitRequest._id).slice(-6).toUpperCase()}`;
                const issueDate = fmtDate(exitRequest.completedAt || new Date());
                const empName = employee.fullName || 'Employee';
                const empCode = employee.employeeCode || 'N/A';
                const designation = employee.designation || 'Staff';
                const department = employee.department || 'Operations';
                const doj = fmtDate(employee.dateOfJoining);
                const lwd = fmtDate(exitRequest.confirmedLastWorkingDate || exitRequest.requestedLastWorkingDate || employee.dateOfExit || new Date());

                drawHeader(doc, 'RELIEVING LETTER', refNo, issueDate);

                // Recipient
                doc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold').text('To,');
                doc.text(empName);
                doc.font('Helvetica').fillColor('#334155');
                doc.text(`Employee Code: ${empCode}`);
                doc.text(`Designation: ${designation}`);
                doc.text(`Department: ${department}`);
                doc.moveDown(1.5);

                // Subject
                doc.fillColor('#0f172a').font('Helvetica-Bold').text(`Subject: Relieving Letter & Clearance of Duties`);
                doc.moveDown(1);

                // Body
                doc.font('Helvetica').fontSize(10).fillColor('#1e293b').lineGap(4);
                doc.text(`Dear ${empName},`);
                doc.moveDown(0.5);

                doc.text(
                    `This has reference to your formal resignation letter submitted on ${fmtDate(exitRequest.resignationDate || exitRequest.createdAt)}. ` +
                    `We wish to confirm that your resignation has been accepted by the management, and you are officially relieved from your employment duties and services with ` +
                    `DutyLaunch Solutions Private Limited at the close of business hours on ${lwd}.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `You joined the organization on ${doj} as ${designation} in the ${department} Department. During your service period with us, ` +
                    `we appreciate your commitment, diligence, and cooperation.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `We hereby confirm that you have completed all mandatory offboarding formalities, handed over charge, and returned all company-issued assets ` +
                    `and intellectual property in good condition. You have obtained clearance from all respective departments including Reporting Manager, IT, HR, and Finance. ` +
                    `Your Full and Final Settlement (FNF) has been processed in accordance with the company policies.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `You remain bound by confidentiality, non-disclosure, and intellectual property agreements executed during your employment. ` +
                    `We thank you for your contributions to DutyLaunch Solutions Private Limited and wish you all the very best in your future career endeavors.`
                );

                drawSignatory(doc, 'Human Resources Department', 'DutyLaunch Solutions Private Limited');
                drawFooter(doc);
                doc.end();
            } catch (err) {
                reject(err);
            }
        });
    },

    /**
     * Generate Experience Letter PDF
     */
    async generateExperienceLetter(exitRequest, employee) {
        return new Promise((resolve, reject) => {
            try {
                const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
                const buffers = [];
                doc.on('data', b => buffers.push(b));
                doc.on('end', () => resolve(Buffer.concat(buffers)));

                const refNo = `DL/EXP/${new Date().getFullYear()}/${String(exitRequest._id).slice(-6).toUpperCase()}`;
                const issueDate = fmtDate(exitRequest.completedAt || new Date());
                const empName = employee.fullName || 'Employee';
                const empCode = employee.employeeCode || 'N/A';
                const designation = employee.designation || 'Staff';
                const department = employee.department || 'Operations';
                const doj = fmtDate(employee.dateOfJoining);
                const lwd = fmtDate(exitRequest.confirmedLastWorkingDate || exitRequest.requestedLastWorkingDate || employee.dateOfExit || new Date());

                drawHeader(doc, 'EXPERIENCE & SERVICE CERTIFICATE', refNo, issueDate);

                // Salutation
                doc.fillColor('#0f172a').fontSize(11).font('Helvetica-Bold').text('TO WHOMSOEVER IT MAY CONCERN', { align: 'center' });
                doc.moveDown(1.5);

                doc.font('Helvetica').fontSize(10).fillColor('#1e293b').lineGap(5);
                doc.text(
                    `This is to certify that ${empName} (Employee Code: ${empCode}) was employed with DutyLaunch Solutions Private Limited ` +
                    `from ${doj} to ${lwd}.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `At the time of leaving the organization, ${empName} was serving in the capacity of ${designation} within the ${department} Department.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `During the tenure of employment with us, ${empName} demonstrated commendable professional skills, commitment, and hard work. ` +
                    `Their conduct and character were found to be satisfactory and professional throughout their period of service.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `${empName} was relieved of all official responsibilities on ${lwd} following the completion of full separation procedures and handover.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `We take this opportunity to thank ${empName} for their valuable contributions and wish them every success in all their future personal and career pursuits.`
                );

                drawSignatory(doc, 'Moqsood Ahmed Abdul', 'Founder & Chief Executive Officer');
                drawFooter(doc);
                doc.end();
            } catch (err) {
                reject(err);
            }
        });
    },

    /**
     * Generate Full and Final Settlement (FNF) Statement PDF
     */
    async generateFNFStatement(exitRequest, employee) {
        return new Promise((resolve, reject) => {
            try {
                const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
                const buffers = [];
                doc.on('data', b => buffers.push(b));
                doc.on('end', () => resolve(Buffer.concat(buffers)));

                const refNo = `DL/FNF/${new Date().getFullYear()}/${String(exitRequest._id).slice(-6).toUpperCase()}`;
                const issueDate = fmtDate(exitRequest.fnfDetails?.approvedAt || new Date());
                const empName = employee.fullName || 'Employee';
                const empCode = employee.employeeCode || 'N/A';
                const designation = employee.designation || 'Staff';
                const department = employee.department || 'Operations';
                const doj = fmtDate(employee.dateOfJoining);
                const lwd = fmtDate(exitRequest.confirmedLastWorkingDate || exitRequest.requestedLastWorkingDate || employee.dateOfExit || new Date());

                drawHeader(doc, 'FULL & FINAL SETTLEMENT STATEMENT', refNo, issueDate);

                // Employee Details Table
                const empBoxY = doc.y;
                doc.rect(40, empBoxY, 515, 60).fillAndStroke('#f8fafc', '#cbd5e1');
                doc.fillColor('#0f172a').fontSize(9).font('Helvetica-Bold');
                
                doc.text(`Employee Name: ${empName}`, 50, empBoxY + 8);
                doc.text(`Employee ID: ${empCode}`, 50, empBoxY + 24);
                doc.text(`Department: ${department}`, 50, empBoxY + 40);

                doc.text(`Designation: ${designation}`, 310, empBoxY + 8);
                doc.text(`Date of Joining: ${doj}`, 310, empBoxY + 24);
                doc.text(`Last Working Day: ${lwd}`, 310, empBoxY + 40);

                doc.y = empBoxY + 70;
                doc.moveDown(0.5);

                const fnf = exitRequest.fnfDetails || {};
                const earnedSalary = fnf.earnedSalary || 0;
                const leaveEncashment = fnf.leaveEncashment || 0;
                const bonus = fnf.bonus || 0;
                const incentives = fnf.incentives || 0;
                const gratuity = fnf.gratuity || 0;
                const totalEarnings = fnf.totalEarnings || (earnedSalary + leaveEncashment + bonus + incentives + gratuity);

                const noticeRecovery = fnf.noticeRecovery || 0;
                const assetDeductions = fnf.assetDeductions || 0;
                const otherDeductions = fnf.otherDeductions || 0;
                const totalDeductions = fnf.totalDeductions || (noticeRecovery + assetDeductions + otherDeductions);

                const netAmount = fnf.netSettlementAmount || (totalEarnings - totalDeductions);

                // Table of Earnings and Deductions
                const tableTop = doc.y;
                doc.rect(40, tableTop, 252, 20).fillAndStroke('#1e293b', '#1e293b');
                doc.rect(302, tableTop, 253, 20).fillAndStroke('#1e293b', '#1e293b');
                doc.fillColor('#ffffff').fontSize(9).font('Helvetica-Bold');
                doc.text('EARNINGS & PAYABLES', 50, tableTop + 5);
                doc.text('AMOUNT', 240, tableTop + 5);
                doc.text('DEDUCTIONS & RECOVERIES', 312, tableTop + 5);
                doc.text('AMOUNT', 500, tableTop + 5);

                const earningsRows = [
                    [`Basic & Earned Salary (${fnf.payableDays || 0} days)`, fmtCurrency(earnedSalary)],
                    [`Leave Encashment (${fnf.leaveBalanceDays || 0} days)`, fmtCurrency(leaveEncashment)],
                    ['Bonus / Ex-Gratia', fmtCurrency(bonus)],
                    ['Performance Incentives', fmtCurrency(incentives)],
                    ['Gratuity Settlement', fmtCurrency(gratuity)],
                ];

                const deductionsRows = [
                    [`Notice Shortfall Recovery (${fnf.noticeShortfallDays || 0} days)`, fmtCurrency(noticeRecovery)],
                    ['Asset Damage / Loss Deductions', fmtCurrency(assetDeductions)],
                    ['Other Deductions / Advance', fmtCurrency(otherDeductions)],
                    ['TDS / Tax Deductions', fmtCurrency(0)],
                    ['Statutory Recoveries', fmtCurrency(0)],
                ];

                let curY = tableTop + 20;
                for (let i = 0; i < 5; i++) {
                    doc.rect(40, curY, 252, 20).fillAndStroke(i % 2 === 0 ? '#ffffff' : '#f8fafc', '#e2e8f0');
                    doc.rect(302, curY, 253, 20).fillAndStroke(i % 2 === 0 ? '#ffffff' : '#f8fafc', '#e2e8f0');

                    doc.fillColor('#334155').fontSize(8.5).font('Helvetica');
                    doc.text(earningsRows[i][0], 50, curY + 5, { width: 175 });
                    doc.font('Helvetica-Bold').text(earningsRows[i][1], 215, curY + 5, { width: 70, align: 'right' });

                    doc.font('Helvetica').text(deductionsRows[i][0], 312, curY + 5, { width: 175 });
                    doc.font('Helvetica-Bold').text(deductionsRows[i][1], 480, curY + 5, { width: 68, align: 'right' });

                    curY += 20;
                }

                // Subtotal Row
                doc.rect(40, curY, 252, 22).fillAndStroke('#eff6ff', '#bfdbfe');
                doc.rect(302, curY, 253, 22).fillAndStroke('#fef2f2', '#fecaca');
                doc.fillColor('#1e40af').fontSize(9).font('Helvetica-Bold').text('TOTAL EARNINGS (A)', 50, curY + 6);
                doc.text(fmtCurrency(totalEarnings), 215, curY + 6, { width: 70, align: 'right' });

                doc.fillColor('#991b1b').fontSize(9).font('Helvetica-Bold').text('TOTAL DEDUCTIONS (B)', 312, curY + 6);
                doc.text(fmtCurrency(totalDeductions), 480, curY + 6, { width: 68, align: 'right' });

                curY += 30;

                // Net Settlement Highlight Box
                doc.rect(40, curY, 515, 36).fillAndStroke('#f0fdf4', '#22c55e');
                doc.fillColor('#15803d').fontSize(11).font('Helvetica-Bold').text('NET PAYABLE SETTLEMENT AMOUNT (A - B):', 50, curY + 12);
                doc.fillColor('#15803d').fontSize(14).font('Helvetica-Bold').text(fmtCurrency(netAmount), 350, curY + 10, { width: 195, align: 'right' });

                curY += 46;
                doc.y = curY;

                // Department Clearances Summary
                doc.fillColor('#0f172a').fontSize(9.5).font('Helvetica-Bold').text('DEPARTMENTAL CLEARANCES COMPLETED:', 40, curY);
                doc.moveDown(0.5);

                const clearY = doc.y;
                doc.rect(40, clearY, 515, 45).fillAndStroke('#f8fafc', '#e2e8f0');
                doc.fillColor('#166534').fontSize(8.5).font('Helvetica-Bold');
                doc.text('[X] Reporting Manager KT Cleared', 50, clearY + 8);
                doc.text('[X] IT Assets Returned & Access Revoked', 50, clearY + 24);

                doc.text('[X] HR Formalities & ID Cards Surrendered', 300, clearY + 8);
                doc.text('[X] Finance Accounts & Dues Reconciled', 300, clearY + 24);

                doc.y = clearY + 55;

                drawSignatory(doc, 'Finance & Accounts Head', 'DutyLaunch Solutions Private Limited');
                drawFooter(doc);
                doc.end();
            } catch (err) {
                reject(err);
            }
        });
    },

    /**
     * Generate Exit Clearance Certificate PDF
     */
    async generateExitCertificate(exitRequest, employee) {
        return new Promise((resolve, reject) => {
            try {
                const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
                const buffers = [];
                doc.on('data', b => buffers.push(b));
                doc.on('end', () => resolve(Buffer.concat(buffers)));

                const refNo = `DL/CERT/${new Date().getFullYear()}/${String(exitRequest._id).slice(-6).toUpperCase()}`;
                const issueDate = fmtDate(exitRequest.completedAt || new Date());
                const empName = employee.fullName || 'Employee';
                const empCode = employee.employeeCode || 'N/A';
                const designation = employee.designation || 'Staff';
                const department = employee.department || 'Operations';
                const lwd = fmtDate(exitRequest.confirmedLastWorkingDate || exitRequest.requestedLastWorkingDate || employee.dateOfExit || new Date());

                drawHeader(doc, 'EXIT & NO-DUES CLEARANCE CERTIFICATE', refNo, issueDate);

                doc.fillColor('#0f172a').fontSize(11).font('Helvetica-Bold').text('CERTIFICATE OF COMPLETE SEPARATION & NO DUES', { align: 'center' });
                doc.moveDown(1.5);

                doc.font('Helvetica').fontSize(10).fillColor('#1e293b').lineGap(5);
                doc.text(
                    `This is to formally certify that ${empName} (Employee Code: ${empCode}), formerly designated as ${designation} ` +
                    `in the ${department} Department, has successfully completed all necessary separation procedures and has been relieved ` +
                    `from DutyLaunch Solutions Private Limited effective ${lwd}.`
                );
                doc.moveDown(0.8);

                doc.text(
                    `The following official departmental clearances have been audited and signed off as complete:`
                );
                doc.moveDown(0.5);

                const clearBoxY = doc.y;
                doc.rect(48, clearBoxY, 499, 100).fillAndStroke('#f8fafc', '#cbd5e1');
                doc.fillColor('#0f172a').fontSize(9).font('Helvetica-Bold');
                doc.text('1. Human Resources Department:', 60, clearBoxY + 10);
                doc.font('Helvetica').fillColor('#334155').text('ID card returned, exit interview completed, documentation verified.', 230, clearBoxY + 10);

                doc.font('Helvetica-Bold').fillColor('#0f172a').text('2. IT & Infrastructure:', 60, clearBoxY + 32);
                doc.font('Helvetica').fillColor('#334155').text('Laptop, accessories, SIM returned. All digital access & tokens disabled.', 230, clearBoxY + 32);

                doc.font('Helvetica-Bold').fillColor('#0f172a').text('3. Operations & Management:', 60, clearBoxY + 54);
                doc.font('Helvetica').fillColor('#334155').text('Knowledge transfer, project handovers, and documentation concluded.', 230, clearBoxY + 54);

                doc.font('Helvetica-Bold').fillColor('#0f172a').text('4. Finance & Accounts:', 60, clearBoxY + 76);
                doc.font('Helvetica').fillColor('#334155').text('Advances reconciled, full & final settlement processed. No dues pending.', 230, clearBoxY + 76);

                doc.y = clearBoxY + 115;
                doc.moveDown(0.8);

                doc.font('Helvetica').fontSize(10).fillColor('#1e293b');
                doc.text(
                    `As on date, neither the employee nor the organization holds any outstanding dues or unfulfilled physical property obligations against one another.`
                );

                drawSignatory(doc, 'Bhojaraj', 'Chief Technology Officer & Director');
                drawFooter(doc);
                doc.end();
            } catch (err) {
                reject(err);
            }
        });
    }
};

