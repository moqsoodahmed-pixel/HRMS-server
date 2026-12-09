"use strict";
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');

let Organization = null;
let PayslipTemplate = null;
try { Organization = require('../models/Organization').Organization; } catch (_) {}
try { PayslipTemplate = require('../models/PayslipTemplate').PayslipTemplate; } catch (_) {}

function fmt(n) {
  const v = parseFloat(n) || 0;
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return [
    String(dt.getDate()).padStart(2, '0'),
    String(dt.getMonth() + 1).padStart(2, '0'),
    dt.getFullYear(),
  ].join('-');
}

function numberToWords(num) {
  const n = Math.floor(Math.abs(Number(num) || 0));
  if (n === 0) return 'Zero Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function two(v) {
    return v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ' ' + ones[v % 10] : ''}`;
  }
  function three(v) {
    const h = Math.floor(v / 100);
    const r = v % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && r ? ' ' : ''}${r ? two(r) : ''}`;
  }
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  return `${parts.join(' ')} Only`;
}

function resolveLocalImageBuffer(urlOrDataUri) {
  if (!urlOrDataUri || typeof urlOrDataUri !== 'string') return null;
  if (urlOrDataUri.startsWith('data:image/')) {
    const idx = urlOrDataUri.indexOf('base64,');
    if (idx !== -1) {
      return Buffer.from(urlOrDataUri.slice(idx + 7), 'base64');
    }
  }
  if (urlOrDataUri.startsWith('/uploads/')) {
    const rel = urlOrDataUri.replace(/^\/+/, '');
    const abs = path.join(__dirname, '..', rel);
    if (fs.existsSync(abs)) return fs.readFileSync(abs);
  }
  return null;
}

function fontPair(family) {
  if (family === 'Times-Roman') return { regular: 'Times-Roman', bold: 'Times-Bold' };
  if (family === 'Courier') return { regular: 'Courier', bold: 'Courier-Bold' };
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

exports.pdfService = {
  async generatePayslip(payslip, employee, salaryData = {}, orgSettings = {}, templateOverride = null) {
    const orgId = payslip?.organization || employee?.organization || orgSettings?._id || null;

    let orgDoc = orgSettings && orgSettings.companyName ? orgSettings : null;
    if (!orgDoc && Organization && orgId) {
      try {
        orgDoc = await Organization.findById(orgId).lean();
      } catch (_) {}
    }
    if (!orgDoc && Organization) {
      try {
        orgDoc = await Organization.findOne({}).sort({ createdAt: 1 }).lean();
      } catch (_) {}
    }

    let tpl = templateOverride;
    if (!tpl && PayslipTemplate) {
      try {
        if (payslip?.templateId) {
          tpl = await PayslipTemplate.findById(payslip.templateId).setOptions({ skipTenantScope: true }).lean();
        }
        if (!tpl && orgId) {
          tpl = await PayslipTemplate.findOne({ organization: orgId, isDefault: true, isActive: true })
            .setOptions({ skipTenantScope: true }).lean();
        }
        if (!tpl && orgId) {
          tpl = await PayslipTemplate.findOne({ organization: orgId, isActive: true })
            .setOptions({ skipTenantScope: true }).lean();
        }
      } catch (_) {}
    }

    const cfg = tpl?.pageConfig || {};
    const margins = cfg.margins || { top: 36, right: 36, bottom: 36, left: 36 };
    const primaryColor = cfg.primaryColor || orgDoc?.branding?.primaryColor || orgDoc?.brandColor || '#1e3a8a';
    const secondaryColor = cfg.secondaryColor || orgDoc?.branding?.secondaryColor || '#475569';
    const accentColor = cfg.accentColor || '#eff6ff';
    const { regular, bold } = fontPair(cfg.fontFamily || 'Helvetica');

    const orgName = cfg.companyNameOverride || orgDoc?.branding?.companyName || orgDoc?.companyName || 'Organization';
    const orgAddress = cfg.companyAddressOverride || orgDoc?.address || '';
    const currencySym = orgDoc?.currency?.symbol || 'Rs.';
    const logoBuffer = resolveLocalImageBuffer(cfg.logoUrl || orgDoc?.branding?.companyLogo || orgDoc?.companyLogo);
    const sigBuffer = resolveLocalImageBuffer(cfg.digitalSignature?.imageUrl);
    const stampBuffer = resolveLocalImageBuffer(cfg.stamp?.imageUrl);

    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];
    const month = parseInt(payslip.month, 10) || (new Date().getMonth() + 1);
    const year = parseInt(payslip.year, 10) || new Date().getFullYear();
    const periodLabel = `${MONTHS[month - 1]} ${year}`;

    const S = payslip || {};
    const E = employee || {};
    const empCode = E.employeeCode || S.employeeCode || '—';
    const empName = E.fullName || `${E.firstName || ''} ${E.lastName || ''}`.trim() || 'Employee';
    const designation = E.designation || '—';
    const department = E.department || '—';
    const doj = fmtDate(E.joiningDate || E.dateOfJoining);
    const pan = S.panNumber || E.panNumber || '—';
    const uan = S.uan || E.uan || '—';
    const pfNum = S.pfNumber || E.pfNumber || '—';
    const bankName = S.bankName || E.bankName || '—';
    const accountNumber = S.accountNumber || E.accountNumber || '—';
    const ifscCode = S.ifscCode || E.ifscCode || '—';
    const payableDays = S.paidDays || S.payableDays || S.totalWorkingDays || 30;
    const lop = S.lop || 0;

    const earnings = [
      { label: 'Basic Salary', amount: S.basic },
      { label: 'House Rent Allowance (HRA)', amount: S.hra },
      { label: 'Dearness Allowance (DA)', amount: S.da },
      { label: 'Special Allowance', amount: S.specialAllowance },
      { label: 'Bonus', amount: S.bonus },
      { label: 'Performance Pay', amount: S.performancePay },
      { label: 'Incentives', amount: S.incentives },
      { label: 'Travel Allowance', amount: S.travelAllowance },
      { label: 'Medical Allowance', amount: S.medicalAllowance },
      { label: 'Food Allowance', amount: S.foodAllowance },
      { label: 'Communication Allowance', amount: S.communicationAllowance },
      { label: 'Shift Allowance', amount: S.shiftAllowance },
      { label: 'Overtime', amount: S.overtime },
      { label: 'Leave Encashment', amount: S.leaveEncashment },
      { label: 'Arrears', amount: S.arrears },
      { label: 'Other Allowances', amount: S.otherAllowances },
    ].filter((x) => (Number(x.amount) || 0) > 0);

    const deductions = [
      { label: 'Provident Fund (PF)', amount: S.pf },
      { label: 'ESI', amount: S.esi },
      { label: 'TDS / Income Tax', amount: S.tds },
      { label: 'Professional Tax', amount: S.professionalTax },
      { label: 'Salary Advance', amount: S.advance },
      { label: 'Loan Recovery', amount: S.loan },
      { label: 'Insurance', amount: S.insurance },
      { label: 'Labour Welfare Fund', amount: S.labourWelfareFund },
      { label: S.otherDeductionsLabel || 'Other Deductions', amount: S.otherDeductions },
    ].filter((x) => (Number(x.amount) || 0) > 0);

    const totalEarnings = Number(S.totalEarnings) || earnings.reduce((a, b) => a + (Number(b.amount) || 0), 0);
    const totalDeductions = Number(S.totalDeductions) || deductions.reduce((a, b) => a + (Number(b.amount) || 0), 0);
    const netPay = Number(S.netPay) || Math.max(0, totalEarnings - totalDeductions);

    let qrBuffer = null;
    if (cfg.qrCode?.enabled !== false) {
      try {
        const qrPayload = JSON.stringify({
          org: orgName,
          payrollId: S.payrollId || String(S._id || 'PREVIEW'),
          employeeCode: empCode,
          period: periodLabel,
          netPay,
        });
        qrBuffer = await QRCode.toBuffer(qrPayload, { width: 140, margin: 1 });
      } catch (_) {}
    }

    const defaultBlocks = [
      { type: 'HEADER', enabled: true, order: 0 },
      { type: 'EMPLOYEE_DETAILS', enabled: true, order: 1 },
      { type: 'SALARY_TABLE', enabled: true, order: 2 },
      { type: 'NET_PAY_SUMMARY', enabled: true, order: 3 },
      { type: 'BANK_STATUTORY', enabled: true, order: 4 },
      { type: 'QR_SIGNATURE_STAMP', enabled: true, order: 5 },
      { type: 'TERMS_FOOTER', enabled: true, order: 6 },
    ];
    const blocks = (Array.isArray(tpl?.blocks) && tpl.blocks.length ? tpl.blocks : defaultBlocks)
      .filter((b) => b.enabled !== false)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (cfg.layoutMode !== 'MODERN_BLOCKS') {
      return new Promise((resolve, reject) => {
        const PW = 595.28;
        const ML = Math.max(15, Math.min(48, Number(margins.left) || 18));
        const MR = Math.max(15, Math.min(48, Number(margins.right) || 18));
        const BW = PW - ML - MR;
        const BX = ML;
        const doc = new PDFDocument({
          size: cfg.pageSize || 'A4',
          margin: 0,
          info: { Title: `Payslip ${empCode} ${periodLabel}`, Author: orgName },
        });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const LINE_COLOR = '#000000';
        const LINE_W = 0.5;
        const accentLine = cfg.primaryColor || '#1c15bf';

        if (cfg.watermark?.enabled && cfg.watermark?.text) {
          doc.save();
          doc.fillColor('#94a3b8').opacity(cfg.watermark.opacity ?? 0.08).font(bold).fontSize(46);
          doc.translate(PW / 2, 420);
          doc.rotate(-32);
          doc.text(cfg.watermark.text, -220, -24, { width: 440, align: 'center' });
          doc.restore();
        }

        function hline(y, color, w) {
          doc.save().lineWidth(w || LINE_W).moveTo(BX, y).lineTo(BX + BW, y).stroke(color || LINE_COLOR).restore();
        }
        function vline(x, y1, y2) {
          doc.save().lineWidth(LINE_W).moveTo(x, y1).lineTo(x, y2).stroke(LINE_COLOR).restore();
        }
        function outerBox(y1, y2) {
          doc.save().lineWidth(LINE_W).rect(BX, y1, BW, y2 - y1).stroke(LINE_COLOR).restore();
        }
        function txt(str, x, y, w, opts = {}) {
          const { font = regular, size = 8.5, color = '#111111', align = 'left', paddingL = 4 } = opts;
          doc.save().rect(x, y - 40, w, 80).clip()
            .font(font).fontSize(size).fillColor(color)
            .text(String(str ?? ''), x + paddingL, y, { width: Math.max(4, w - paddingL * 2), align, lineBreak: false })
            .restore();
        }

        let curY = Math.max(24, Number(margins.top) || 32);
        const logoW = 110;
        let logoBottom = curY;
        if (cfg.showLogo !== false && logoBuffer) {
          try {
            doc.image(logoBuffer, BX, curY, { fit: [logoW, 38] });
            logoBottom = curY + 38;
          } catch (_) {}
        }

        const addrX = cfg.showLogo !== false && logoBuffer ? BX + logoW + 8 : BX;
        const addrW = cfg.showLogo !== false && logoBuffer ? BW - logoW - 8 : BW;
        doc.font(bold).fontSize(10.5).fillColor('#111111')
          .text(orgName, addrX, curY, { width: addrW, align: 'right' });
        let addrY = curY + doc.currentLineHeight(true) + 2;
        if (orgAddress) {
          doc.font(regular).fontSize(8).fillColor('#444444')
            .text(orgAddress, addrX, addrY, { width: addrW, align: 'right' });
          addrY = doc.y + 2;
        }
        curY = Math.max(logoBottom, addrY) + 12;

        const boxTop = curY;
        const RH_TITLE = 24;
        doc.font(bold).fontSize(11).fillColor(accentLine);
        const titleStr = cfg.headerTitle && cfg.headerTitle !== 'PAYSLIP'
          ? `${cfg.headerTitle} — ${periodLabel}`
          : `Payslip for the month of ${periodLabel}`;
        doc.text(titleStr, BX, curY + 6, { width: BW, align: 'center' });
        curY += RH_TITLE;
        hline(curY);

        const EMP_valL = BX + BW * 0.17;
        const EMP_ctr = BX + BW * 0.50;
        const EMP_valR = BX + BW * 0.69;
        const wLblL = EMP_valL - BX;
        const wValL = EMP_ctr - EMP_valL;
        const wLblR = EMP_valR - EMP_ctr;
        const wValR = BX + BW - EMP_valR;

        const empRows = [
          ['Emp. Code', empCode, 'Bank Name', bankName],
          ['Emp. Name', empName, 'Account No.', accountNumber],
          ['Designation', designation, 'PAN', pan],
          ['Department', department, 'UAN / PF No.', `${uan}${pfNum && pfNum !== '—' ? ` / ${pfNum}` : ''}`],
          ['Date of Joining', doj, 'Payable Days', `${payableDays}${lop ? ` (LOP: ${lop})` : ''}`],
        ];
        const RH_EMP = 14.5;
        const empTop = curY;
        for (let i = 0; i < empRows.length; i++) {
          const [l1, v1, l2, v2] = empRows[i];
          const ry = curY + i * RH_EMP;
          const textY = ry + (RH_EMP - 8.5) / 2;
          const boldLabel = (l1 === 'Emp. Code' || l1 === 'Emp. Name');
          txt(l1, BX, textY, wLblL, { font: boldLabel ? bold : regular, size: 8.5, paddingL: 4 });
          txt(v1, EMP_valL, textY, wValL, { font: boldLabel ? bold : regular, size: 8.5, paddingL: 4 });
          txt(l2, EMP_ctr, textY, wLblR, { font: regular, size: 8.5, paddingL: 6 });
          txt(v2, EMP_valR, textY, wValR, { font: regular, size: 8.5, paddingL: 4 });
        }
        curY += empRows.length * RH_EMP;
        const empBottom = curY;
        vline(EMP_valL, empTop, empBottom);
        vline(EMP_ctr, empTop, empBottom);
        vline(EMP_valR, empTop, empBottom);

        hline(curY, accentLine, 1.2);

        const C = [153.06, 62.62, 66.96, 153.06, 62.62, 66.97];
        const cSum = C.reduce((a, b) => a + b, 0);
        for (let i = 0; i < C.length; i++) C[i] = (C[i] * BW) / cSum;
        const CX = [];
        let cx = BX;
        for (const w of C) { CX.push(cx); cx += w; }

        const RH_HDR = 24.4;
        const edHdrTop = curY;
        const hdr1Y = edHdrTop + (RH_HDR - 9) / 2;
        const hdr2Y = edHdrTop + (RH_HDR - 16.5) / 2;
        txt(cfg.columns?.earningsLabel || 'Earnings', CX[0], hdr1Y, C[0], { font: bold, size: 9, align: 'center', paddingL: 0 });
        txt('Current Month', CX[1], hdr1Y + 0.5, C[1], { font: bold, size: 7.5, align: 'center', paddingL: 0 });
        txt('Year To Date', CX[2], hdr2Y, C[2], { font: bold, size: 7.5, align: 'center', paddingL: 0 });
        txt('Earnings', CX[2], hdr2Y + 8.5, C[2], { font: bold, size: 7.5, align: 'center', paddingL: 0 });
        txt(cfg.columns?.deductionsLabel || 'Deductions', CX[3], hdr1Y, C[3], { font: bold, size: 9, align: 'center', paddingL: 0 });
        txt('Current Month', CX[4], hdr1Y + 0.5, C[4], { font: bold, size: 7.5, align: 'center', paddingL: 0 });
        txt('Year To Date', CX[5], hdr2Y, C[5], { font: bold, size: 7.5, align: 'center', paddingL: 0 });
        txt('Deductions', CX[5], hdr2Y + 8.5, C[5], { font: bold, size: 7.5, align: 'center', paddingL: 0 });

        curY += RH_HDR;
        hline(curY, accentLine, 1.2);
        for (let c = 1; c < 6; c++) vline(CX[c], edHdrTop, curY);

        const RH_DATA = 13.5;
        const MIN_ROWS = 18;
        const dataRows = Math.max(earnings.length, deductions.length, MIN_ROWS);
        const edDataTop = curY;
        for (let i = 0; i < dataRows; i++) {
          const e = earnings[i];
          const d = deductions[i];
          const ry = curY + i * RH_DATA;
          const ty = ry + (RH_DATA - 8.5) / 2;
          if (e) {
            txt(e.label, CX[0], ty, C[0], { size: 8.5, paddingL: 4 });
            txt(fmt(e.amount), CX[1], ty, C[1], { size: 8.5, align: 'right', paddingL: 4 });
            txt(fmt(e.ytd ?? (Number(e.amount) || 0) * month), CX[2], ty, C[2], { size: 8.5, align: 'right', paddingL: 4 });
          }
          if (d) {
            txt(d.label, CX[3], ty, C[3], { size: 8.5, paddingL: 4 });
            txt(fmt(d.amount), CX[4], ty, C[4], { size: 8.5, align: 'right', paddingL: 4 });
            txt(fmt(d.ytd ?? (Number(d.amount) || 0) * month), CX[5], ty, C[5], { size: 8.5, align: 'right', paddingL: 4 });
          }
        }
        const edDataBottom = edDataTop + dataRows * RH_DATA;
        for (let c = 1; c < 6; c++) vline(CX[c], edDataTop, edDataBottom);
        curY = edDataBottom;

        hline(curY);
        const RH_TOTAL = 15;
        const totTop = curY;
        const totTextY = curY + (RH_TOTAL - 8.5) / 2;
        txt('Total', CX[0], totTextY, C[0], { font: bold, size: 8.5, align: 'right', paddingL: 4 });
        txt(fmt(totalEarnings), CX[1], totTextY, C[1], { font: bold, size: 8.5, align: 'right', paddingL: 4 });
        txt(fmt(totalEarnings * month), CX[2], totTextY, C[2], { font: bold, size: 8.5, align: 'right', paddingL: 4 });
        txt(fmt(totalDeductions), CX[4], totTextY, C[4], { font: bold, size: 8.5, align: 'right', paddingL: 4 });
        txt(fmt(totalDeductions * month), CX[5], totTextY, C[5], { font: bold, size: 8.5, align: 'right', paddingL: 4 });
        for (let c = 1; c < 6; c++) vline(CX[c], totTop, totTop + RH_TOTAL);
        curY += RH_TOTAL;

        hline(curY);
        const RH_NP = 22;
        const npTop = curY;
        doc.save();
        doc.font(bold).fontSize(10).fillColor('#111111');
        const npLabel = `Net Pay : ${currencySym}`;
        const npLabelW = doc.widthOfString(npLabel);
        doc.text(npLabel, BX + 6, npTop + 6, { lineBreak: false });
        doc.font(bold).fontSize(11).fillColor('#111111');
        doc.text(fmt(netPay), BX + 6 + npLabelW + 6, npTop + 5.5, { lineBreak: false });
        doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#222222');
        doc.text(`Rupees ${numberToWords(netPay)}`, BX + 175, npTop + 7, { width: BW - 180, align: 'left', lineBreak: false });
        doc.restore();
        curY += RH_NP;

        outerBox(boxTop, curY);
        curY += 10;

        if (qrBuffer || (cfg.digitalSignature?.enabled && sigBuffer) || (cfg.stamp?.enabled && stampBuffer)) {
          const signY = curY;
          if (qrBuffer) {
            try {
              doc.image(qrBuffer, BX, signY, { width: 46, height: 46 });
              doc.font(regular).fontSize(6.5).fillColor('#64748b').text('Verified Payslip QR', BX, signY + 48, { width: 56 });
            } catch (_) {}
          }
          if (cfg.stamp?.enabled && stampBuffer) {
            try { doc.image(stampBuffer, BX + BW - 190, signY, { fit: [64, 42] }); } catch (_) {}
          }
          if (cfg.digitalSignature?.enabled !== false) {
            if (sigBuffer) {
              try { doc.image(sigBuffer, BX + BW - 110, signY, { fit: [100, 32] }); } catch (_) {}
            }
            doc.font(bold).fontSize(8).fillColor('#111111')
              .text(cfg.digitalSignature?.label || 'Authorised Signatory', BX + BW - 130, signY + 35, { width: 130, align: 'right' });
          }
          curY += 58;
        }

        if (cfg.termsAndConditions) {
          doc.font(regular).fontSize(7.2).fillColor('#475569')
            .text(cfg.termsAndConditions, BX, curY, { width: BW });
          curY = doc.y + 4;
        }

        doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#111111')
          .text(cfg.footerNotes || 'This is a system generated report, hence signature not required.', BX + 2, curY, { width: BW, align: 'left' });

        doc.end();
      });
    }

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: cfg.pageSize || 'A4',
        margins: {
          top: margins.top ?? 36,
          right: margins.right ?? 36,
          bottom: margins.bottom ?? 36,
          left: margins.left ?? 36,
        },
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const left = margins.left ?? 36;
      const right = pageW - (margins.right ?? 36);
      const contentW = right - left;

      // Watermark
      if (cfg.watermark?.enabled && cfg.watermark?.text) {
        doc.save();
        doc.opacity(cfg.watermark.opacity ?? 0.08);
        doc.font(bold).fontSize(48).fillColor(primaryColor);
        doc.translate(pageW / 2, pageH / 2).rotate(-35);
        doc.text(String(cfg.watermark.text), -220, -24, { width: 440, align: 'center' });
        doc.restore();
      }

      let y = margins.top ?? 36;

      for (const blk of blocks) {
        if (y > pageH - 120) {
          doc.addPage();
          y = margins.top ?? 36;
        }

        if (blk.type === 'HEADER') {
          doc.rect(left, y, contentW, 68).fillAndStroke(accentColor, primaryColor);
          let textX = left + 12;
          if (cfg.showLogo !== false && logoBuffer) {
            try {
              doc.image(logoBuffer, left + 12, y + 10, { fit: [110, 48] });
              textX = left + 132;
            } catch (_) {}
          }
          doc.font(bold).fontSize(14).fillColor(primaryColor)
            .text(orgName, textX, y + 12, { width: contentW - (textX - left) - 130 });
          if (orgAddress) {
            doc.font(regular).fontSize(8.5).fillColor(secondaryColor)
              .text(String(orgAddress).replace(/\n/g, ', '), textX, y + 30, { width: contentW - (textX - left) - 130, height: 28 });
          }
          doc.font(bold).fontSize(11).fillColor(primaryColor)
            .text(cfg.headerTitle || 'PAYSLIP', right - 125, y + 14, { width: 115, align: 'right' });
          doc.font(regular).fontSize(9.5).fillColor('#0f172a')
            .text(periodLabel, right - 125, y + 32, { width: 115, align: 'right' });
          y += 80;
        }

        else if (blk.type === 'EMPLOYEE_DETAILS') {
          const rows = [
            ['Employee Name', empName, 'Employee Code', empCode],
            ['Designation', designation, 'Department', department],
            ['Date of Joining', doj, 'Payable Days / LOP', `${payableDays} / ${lop}`],
            ['PAN Number', pan, 'UAN / PF No.', uan !== '—' ? uan : pfNum],
          ];
          const rowH = 18;
          const boxH = rows.length * rowH + 8;
          doc.rect(left, y, contentW, boxH).stroke('#cbd5e1');
          const halfW = contentW / 2;
          rows.forEach((r, idx) => {
            const ry = y + 5 + idx * rowH;
            doc.font(bold).fontSize(8.5).fillColor(secondaryColor).text(r[0], left + 8, ry, { width: 95 });
            doc.font(regular).fontSize(8.5).fillColor('#0f172a').text(String(r[1]), left + 105, ry, { width: halfW - 112 });
            doc.font(bold).fontSize(8.5).fillColor(secondaryColor).text(r[2], left + halfW + 8, ry, { width: 95 });
            doc.font(regular).fontSize(8.5).fillColor('#0f172a').text(String(r[3]), left + halfW + 105, ry, { width: halfW - 112 });
          });
          y += boxH + 12;
        }

        else if (blk.type === 'SALARY_TABLE') {
          const cols = cfg.columns || {};
          const eLabel = cols.earningsLabel || 'Earnings';
          const eAmtLabel = cols.earningsAmountLabel || `Amount (${currencySym})`;
          const dLabel = cols.deductionsLabel || 'Deductions';
          const dAmtLabel = cols.deductionsAmountLabel || `Amount (${currencySym})`;

          if (cfg.tableLayout === 'UNIFIED_STACKED') {
            // Earnings table then deductions table
            doc.rect(left, y, contentW, 20).fill(primaryColor);
            doc.font(bold).fontSize(9).fillColor('#ffffff').text(eLabel, left + 8, y + 5);
            doc.text(eAmtLabel, right - 108, y + 5, { width: 100, align: 'right' });
            y += 20;
            earnings.forEach((e, i) => {
              if (i % 2 === 1) doc.rect(left, y, contentW, 18).fill('#f8fafc');
              doc.font(regular).fontSize(8.5).fillColor('#0f172a').text(e.label, left + 8, y + 4);
              doc.text(`${currencySym} ${fmt(e.amount)}`, right - 108, y + 4, { width: 100, align: 'right' });
              y += 18;
            });
            doc.rect(left, y, contentW, 20).fill(accentColor);
            doc.font(bold).fontSize(9).fillColor(primaryColor).text('Total Earnings', left + 8, y + 5);
            doc.text(`${currencySym} ${fmt(totalEarnings)}`, right - 108, y + 5, { width: 100, align: 'right' });
            y += 26;

            doc.rect(left, y, contentW, 20).fill(secondaryColor);
            doc.font(bold).fontSize(9).fillColor('#ffffff').text(dLabel, left + 8, y + 5);
            doc.text(dAmtLabel, right - 108, y + 5, { width: 100, align: 'right' });
            y += 20;
            (deductions.length ? deductions : [{ label: 'No Deductions', amount: 0 }]).forEach((d, i) => {
              if (i % 2 === 1) doc.rect(left, y, contentW, 18).fill('#f8fafc');
              doc.font(regular).fontSize(8.5).fillColor('#0f172a').text(d.label, left + 8, y + 4);
              doc.text(`${currencySym} ${fmt(d.amount)}`, right - 108, y + 4, { width: 100, align: 'right' });
              y += 18;
            });
            doc.rect(left, y, contentW, 20).fill('#fef2f2');
            doc.font(bold).fontSize(9).fillColor('#991b1b').text('Total Deductions', left + 8, y + 5);
            doc.text(`${currencySym} ${fmt(totalDeductions)}`, right - 108, y + 5, { width: 100, align: 'right' });
            y += 28;
          } else {
            const halfW = contentW / 2;
            const maxRows = Math.max(earnings.length, deductions.length, 1);
            doc.rect(left, y, contentW, 22).fill(primaryColor);
            doc.font(bold).fontSize(9).fillColor('#ffffff')
              .text(eLabel, left + 8, y + 6, { width: halfW - 90 })
              .text(eAmtLabel, left + halfW - 86, y + 6, { width: 78, align: 'right' })
              .text(dLabel, left + halfW + 8, y + 6, { width: halfW - 90 })
              .text(dAmtLabel, right - 86, y + 6, { width: 78, align: 'right' });
            y += 22;

            for (let i = 0; i < maxRows; i++) {
              if (i % 2 === 1) doc.rect(left, y, contentW, 18).fill('#f8fafc');
              const er = earnings[i];
              const dr = deductions[i];
              if (er) {
                doc.font(regular).fontSize(8.5).fillColor('#0f172a')
                  .text(er.label, left + 8, y + 4, { width: halfW - 95 })
                  .text(fmt(er.amount), left + halfW - 86, y + 4, { width: 78, align: 'right' });
              }
              if (dr) {
                doc.font(regular).fontSize(8.5).fillColor('#0f172a')
                  .text(dr.label, left + halfW + 8, y + 4, { width: halfW - 95 })
                  .text(fmt(dr.amount), right - 86, y + 4, { width: 78, align: 'right' });
              }
              doc.moveTo(left + halfW, y).lineTo(left + halfW, y + 18).stroke('#e2e8f0');
              y += 18;
            }

            doc.rect(left, y, contentW, 22).fillAndStroke(accentColor, '#cbd5e1');
            doc.font(bold).fontSize(9).fillColor(primaryColor)
              .text('Total Earnings', left + 8, y + 6)
              .text(`${currencySym} ${fmt(totalEarnings)}`, left + halfW - 96, y + 6, { width: 88, align: 'right' })
              .text('Total Deductions', left + halfW + 8, y + 6)
              .text(`${currencySym} ${fmt(totalDeductions)}`, right - 96, y + 6, { width: 88, align: 'right' });
            y += 32;
          }
        }

        else if (blk.type === 'NET_PAY_SUMMARY') {
          doc.rect(left, y, contentW, 42).fillAndStroke(accentColor, primaryColor);
          doc.font(bold).fontSize(11).fillColor(primaryColor)
            .text(`Net Payable: ${currencySym} ${fmt(netPay)}`, left + 12, y + 8);
          doc.font(regular).fontSize(8.5).fillColor(secondaryColor)
            .text(`In Words: ${currencySym} ${numberToWords(netPay)}`, left + 12, y + 24, { width: contentW - 24 });
          y += 52;
        }

        else if (blk.type === 'BANK_STATUTORY') {
          doc.rect(left, y, contentW, 34).stroke('#cbd5e1');
          doc.font(bold).fontSize(8.5).fillColor(secondaryColor)
            .text('Bank:', left + 8, y + 6)
            .text('Account No:', left + 185, y + 6)
            .text('IFSC:', left + 365, y + 6);
          doc.font(regular).fontSize(8.5).fillColor('#0f172a')
            .text(bankName, left + 40, y + 6, { width: 135 })
            .text(accountNumber, left + 245, y + 6, { width: 115 })
            .text(ifscCode, left + 400, y + 6, { width: 110 });
          doc.font(regular).fontSize(8).fillColor(secondaryColor)
            .text(`Payroll Ref: ${S.payrollId || S._id || '—'}   |   Status: ${S.status || 'GENERATED'}`, left + 8, y + 20);
          y += 44;
        }

        else if (blk.type === 'QR_SIGNATURE_STAMP') {
          const blockH = 74;
          const qrOnLeft = (cfg.qrCode?.position || 'LEFT') === 'LEFT';
          if (qrBuffer) {
            const qx = qrOnLeft ? left + 6 : right - 68;
            doc.image(qrBuffer, qx, y + 4, { width: 62, height: 62 });
          }
          if (cfg.stamp?.enabled) {
            const sx = left + contentW / 2 - 40;
            if (stampBuffer) {
              try { doc.image(stampBuffer, sx, y + 4, { fit: [80, 56] }); } catch (_) {}
            } else {
              doc.circle(sx + 40, y + 32, 26).stroke(primaryColor);
              doc.font(bold).fontSize(7).fillColor(primaryColor)
                .text(cfg.stamp.label || 'COMPANY SEAL', sx + 14, y + 28, { width: 52, align: 'center' });
            }
          }
          if (cfg.digitalSignature?.enabled !== false) {
            const sigX = qrOnLeft ? right - 180 : left + 8;
            if (sigBuffer) {
              try { doc.image(sigBuffer, sigX + 30, y + 4, { fit: [120, 34] }); } catch (_) {}
            }
            doc.moveTo(sigX, y + 44).lineTo(sigX + 170, y + 44).stroke('#94a3b8');
            doc.font(bold).fontSize(8.5).fillColor('#0f172a')
              .text(cfg.digitalSignature?.signerName || cfg.digitalSignature?.label || 'Authorised Signatory', sigX, y + 48, { width: 170, align: 'center' });
            doc.font(regular).fontSize(7.5).fillColor(secondaryColor)
              .text(cfg.digitalSignature?.signerTitle || orgName, sigX, y + 60, { width: 170, align: 'center' });
          }
          y += blockH + 8;
        }

        else if (blk.type === 'CUSTOM_TEXT') {
          const text = blk.config?.text || '';
          if (text) {
            doc.font(regular).fontSize(8.5).fillColor('#334155').text(text, left, y, { width: contentW });
            y += 24;
          }
        }

        else if (blk.type === 'TERMS_FOOTER') {
          if (cfg.termsAndConditions) {
            doc.font(bold).fontSize(8).fillColor(secondaryColor).text('Terms & Conditions:', left, y);
            y += 11;
            doc.font(regular).fontSize(7.5).fillColor('#475569')
              .text(cfg.termsAndConditions, left, y, { width: contentW });
            y += 26;
          }
          if (cfg.footerNotes) {
            doc.moveTo(left, y).lineTo(right, y).stroke('#e2e8f0');
            y += 6;
            doc.font(regular).fontSize(7.5).fillColor('#64748b')
              .text(cfg.footerNotes, left, y, { width: contentW, align: 'center' });
            y += 16;
          }
        }
      }

      doc.end();
    });
  },
};
