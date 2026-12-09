"use strict";
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

function fmtDate(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtCurrency(val, symbol = 'Rs.') {
  const n = Number(val) || 0;
  return `${symbol} ${n.toLocaleString('en-IN')}`;
}

function buildPlaceholderMap(employee = {}, organization = {}, salary = null, customVars = {}) {
  const orgName = organization?.branding?.companyName || organization?.companyName || 'Company';
  const currency = organization?.currency?.symbol || 'Rs.';
  const logoUrl = organization?.branding?.companyLogo || organization?.companyLogo || '';
  const grossSalary = salary?.grossSalary || salary?.basic || customVars.salary || 0;

  return {
    employee_name: employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || 'Employee Name',
    employee_code: employee.employeeCode || 'EMP-001',
    joining_date: fmtDate(employee.dateOfJoining || employee.joiningDate),
    salary: fmtCurrency(grossSalary, currency),
    designation: employee.designation || 'Team Member',
    department: employee.department || 'General',
    work_location: employee.workLocation || organization?.address || 'Headquarters',
    manager_name: employee.manager?.fullName || 'Reporting Manager',
    company_logo: logoUrl ? `<img src="${logoUrl}" alt="${orgName}" style="max-height:48px;" />` : '',
    company_name: orgName,
    company_address: organization?.address || '',
    hr_email: organization?.hrEmail || '',
    current_date: fmtDate(new Date()),
    ...customVars,
  };
}

function interpolatePlaceholders(text = '', map = {}) {
  return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = map[key];
    return val !== undefined && val !== null ? String(val) : `{{${key}}}`;
  });
}

function stripHtmlTags(html = '') {
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveLogoBuffer(urlOrData) {
  if (!urlOrData || typeof urlOrData !== 'string') return null;
  if (urlOrData.startsWith('data:image/')) {
    const idx = urlOrData.indexOf('base64,');
    if (idx !== -1) return Buffer.from(urlOrData.slice(idx + 7), 'base64');
  }
  if (urlOrData.startsWith('/uploads/')) {
    const abs = path.join(__dirname, '..', urlOrData.replace(/^\/+/, ''));
    if (fs.existsSync(abs)) return fs.readFileSync(abs);
  }
  return null;
}

async function renderDocumentPdf(template, employee = {}, organization = {}, salary = null, customVars = {}) {
  const map = buildPlaceholderMap(employee, organization, salary, customVars);
  const title = interpolatePlaceholders(template.headerTitle || template.name || 'Official Document', map);
  const rawBody = interpolatePlaceholders(template.bodyContent || '', map);
  const plainBody = stripHtmlTags(rawBody);
  const footer = interpolatePlaceholders(template.footerText || `${map.company_name} · Confidential`, map);
  const primaryColor = template.primaryColor || organization?.branding?.primaryColor || '#1e3a8a';
  const logoBuffer = template.showLogo !== false
    ? resolveLogoBuffer(organization?.branding?.companyLogo || organization?.companyLogo)
    : null;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let y = 46;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 48, y, { fit: [120, 44] });
      } catch (_) {}
    }
    doc.font('Helvetica-Bold').fontSize(14).fillColor(primaryColor)
      .text(map.company_name, logoBuffer ? 180 : 48, y + 4, { align: logoBuffer ? 'right' : 'left' });
    if (map.company_address) {
      doc.font('Helvetica').fontSize(8.5).fillColor('#64748b')
        .text(map.company_address, logoBuffer ? 180 : 48, y + 22, { align: logoBuffer ? 'right' : 'left' });
    }
    y += 56;
    doc.moveTo(48, y).lineTo(547, y).lineWidth(1.5).stroke(primaryColor);
    y += 18;

    doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f172a').text(title, 48, y, { align: 'center', width: 499 });
    y += 28;
    doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(`Date: ${map.current_date}`, 48, y, { align: 'right', width: 499 });
    y += 22;

    doc.font('Helvetica').fontSize(10.5).fillColor('#1e293b')
      .text(plainBody, 48, y, { width: 499, lineGap: 4 });

    if (template.showSignature !== false) {
      const sigY = Math.max(doc.y + 36, 650);
      if (sigY < 750) {
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a')
          .text(template.signerName || 'Human Resources', 48, sigY);
        doc.font('Helvetica').fontSize(9).fillColor('#64748b')
          .text(template.signerTitle || 'Authorised Signatory', 48, sigY + 14);
        doc.font('Helvetica').fontSize(9).fillColor('#64748b')
          .text(map.company_name, 48, sigY + 28);
      }
    }

    doc.font('Helvetica').fontSize(8).fillColor('#94a3b8')
      .text(footer, 48, 780, { width: 499, align: 'center' });

    doc.end();
  });
}

module.exports = {
  buildPlaceholderMap,
  interpolatePlaceholders,
  renderDocumentPdf,
};
