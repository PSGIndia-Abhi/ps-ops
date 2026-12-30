const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: Number(process.env.SMTP_PORT) === 465, // safer
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ---------------- OTP ----------------
const sendOTPEmail = async ({ toEmail, userEmail, otp }) => {
  await transporter.sendMail({
    from: `"PS Ops" <${process.env.SMTP_USER}>`,
    to: toEmail,
    subject: "Signup OTP",
    text: `OTP for ${userEmail}: ${otp}`,
  });
};

// ---------------- TICKET ----------------
const sendTicketCreatedEmail = async ({ toEmails = [], ticket, job }) => {
  if (!toEmails.length) return;

  const jobLabel = job?.code
    ? `Job ${job.code}`
    : `Job ${job?.id || ""}`.trim();

  const subject = `New ticket raised for ${jobLabel}`;

  const text = [
    "A new ticket has been raised.",
    "",
    `Job: ${jobLabel}`,
    `Ticket: ${ticket?.subject || "(no subject)"}`,
    `Priority: ${ticket?.priority || "MEDIUM"}`,
    "",
    ticket?.message ? `Message: ${ticket.message}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await transporter.sendMail({
    from: `"PS Ops" <${process.env.SMTP_USER}>`,
    to: toEmails.join(","),
    subject,
    text,
  });
};

// ---------------- INVITE ----------------
const sendInviteEmail = async ({ toEmail, name, inviteLink }) => {
  try {
    await transporter.sendMail({
      from: `"PS Ops" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject: "You're invited to PS Platform",
      html: `
        <p>Hi ${name || "there"},</p>
        <p>You’ve been invited to join.</p>
        <p>
          <a href="${inviteLink}">
            Accept Invite
          </a>
        </p>
        <p>This link expires in 24 hours.</p>
      `,
    });
  } catch (err) {
    console.error("Invite email failed:", err);
  }
};

// ---------------- BILLING INVOICE ----------------
// An issued invoice emailed to the customer with its PDF attached (Invoice Generation ->
// Share). Unlike the emails above it throws on failure, so the caller can record it as FAILED.
// The sender name can be set with BILLING_MAIL_FROM_NAME (default "BestServe Accounts").
// TESTING IN PRODUCTION: invoice emails to customers are OFF - nothing is sent, everything else
// (issuing, PDFs, the share log) works as before. Set BILLING_EMAIL_ENABLED=true to send them again.
const sendBillingInvoiceEmail = async ({ to = [], cc = [], subject, text, attachments = [] }) => {
  if (process.env.BILLING_EMAIL_ENABLED !== "true") {
    console.log(`[billing email OFF] not sent: "${subject}" to ${to.join(", ")}${cc.length ? ` cc ${cc.join(", ")}` : ""}`);
    return;
  }
  const fromName = process.env.BILLING_MAIL_FROM_NAME || "BestServe Accounts";
  await transporter.sendMail({
    from: `"${fromName}" <${process.env.SMTP_USER}>`,
    to: to.join(","),
    cc: cc.length ? cc.join(",") : undefined,
    subject,
    text,
    attachments,
  });
};

// ---------------- TENDERS ----------------
// Tender module notifications (utils/tenders.js): sent to the PA, MD and tender person.
// Throws on failure; the caller catches and logs it, so a mail problem never fails a save.
// The sender name can be set with TENDER_MAIL_FROM_NAME (default "BestServe Tenders").
const sendTenderEmail = async ({ to = [], subject, text, html, attachments = [] }) => {
  if (!to.length) return;
  const fromName = process.env.TENDER_MAIL_FROM_NAME || "BestServe Tenders";
  await transporter.sendMail({
    from: `"${fromName}" <${process.env.SMTP_USER}>`,
    to: to.join(","),
    subject,
    text,
    html,
    attachments,
  });
};

// ---------------- CRM QUOTATION ----------------
// The designed quotation email to a lead (utils/quotationEmail.js), from the company mailbox, with
// the salesperson in CC. Throws on failure so the app can say it was not sent.
// The sender name can be set with QUOTATION_MAIL_FROM_NAME (default "Bestserve Pest Management").
const sendQuotationEmail = async ({ to = [], cc = [], subject, text, html, attachments = [] }) => {
  const fromName = process.env.QUOTATION_MAIL_FROM_NAME || "Bestserve Pest Management";
  return transporter.sendMail({
    from: `"${fromName}" <${process.env.SMTP_USER}>`,
    to: to.join(","),
    cc: cc.length ? cc.join(",") : undefined,
    subject,
    text,
    html,
    attachments,
  });
};

module.exports = {
  sendOTPEmail,
  sendTicketCreatedEmail,
  sendInviteEmail,
  sendBillingInvoiceEmail,
  sendTenderEmail,
  sendQuotationEmail,
};