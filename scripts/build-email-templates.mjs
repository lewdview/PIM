// Builds the Supabase auth emails in supabase/templates from one shared layout.
//   node scripts/build-email-templates.mjs
// Then paste each file into Supabase → Authentication → Email Templates. Supabase doesn't
// read them from the repo. Subjects are in supabase/templates/README.md.
import { writeFileSync, mkdirSync } from 'node:fs';

const SITE = 'https://pim.th3scr1b3.art';
const SANS = "Outfit,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono','Roboto Mono',Menlo,Consolas,monospace";

const p = (text, style = '') => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#c4c4cf;${style}">${text}</p>`;
const code = `
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">
              <tr><td align="center" bgcolor="#14141f" style="background-color:#14141f;border:1px solid #ff5500;border-radius:8px;padding:22px 12px;font-family:${MONO};font-size:36px;line-height:1.2;font-weight:700;letter-spacing:8px;color:#ffffff;">{{ .Token }}</td></tr>
            </table>`;
const button = (href, label) => `
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">
              <tr><td bgcolor="#ff5500" style="background-color:#ff5500;border-radius:6px;"><a href="${href}" style="display:inline-block;padding:14px 26px;font-family:${SANS};font-size:16px;font-weight:800;color:#050402;text-decoration:none;">${label}</a></td></tr>
            </table>`;

const layout = ({ preview, title, body, note }) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#050402;">
  <div style="display:none;max-height:0;overflow:hidden;">${preview}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#050402" style="background-color:#050402;">
    <tr><td align="center" style="padding:32px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c0c14" style="max-width:520px;background-color:#0c0c14;border:1px solid #22222e;border-radius:12px;font-family:${SANS};">
        <tr><td align="center" style="padding:28px 28px 0;">
          <a href="${SITE}"><img src="${SITE}/data/logos/logo_1.png" width="200" alt="PIM: th3v4ult" style="display:block;width:200px;height:auto;border:0;color:#ffffff;font-size:22px;font-weight:800;"></a>
        </td></tr>
        <tr><td style="padding:24px 28px 8px;">
            <h1 style="margin:0 0 12px;font-size:26px;line-height:1.2;font-weight:800;color:#ffffff;">${title}</h1>${body}
            ${p(note, 'font-size:13px;color:#9a9aa8;')}
        </td></tr>
        <tr><td style="padding:20px 28px 24px;border-top:1px solid #22222e;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="56" style="padding-right:14px;"><img src="${SITE}/data/avatars/th3scr1b3-avatar-round.png" width="56" height="56" alt="" style="display:block;border-radius:50%;border:2px solid #ff5500;"></td>
              <td style="font-family:${SANS};">
                <div style="font-size:17px;font-weight:800;color:#ffffff;">TH3SCR1B3 <span style="font-size:12px;color:#ff5500;">&#35433;&#12398;&#21205;&#12365;</span></div>
                <div style="font-size:13px;line-height:1.5;color:#9a9aa8;">Musician &amp; storyteller, creator of PIM</div>
                <div style="font-size:13px;line-height:1.7;"><a href="${SITE}" style="color:#ff7a33;text-decoration:none;">Play PIM</a> <span style="color:#55556a;">&middot;</span> <a href="${SITE}/365" style="color:#ff7a33;text-decoration:none;">Hear the 365</a> <span style="color:#55556a;">&middot;</span> <a href="https://th3scr1b3.art" style="color:#ff7a33;text-decoration:none;">th3scr1b3.art</a></div>
              </td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
`;

const IGNORE = "The code works once and expires soon. If you didn't ask for it, you can ignore this email.";
const templates = {
  'magic-link': ['{{ .Token }} is your PIM sign-in code', {
    preview: 'Enter it on the sign-in screen to get back to your vault.', title: 'Welcome back',
    body: p('Enter this code on the sign-in screen to get back to your vault.') + code, note: IGNORE }],
  'confirm-signup': ['{{ .Token }} is your PIM code', {
    preview: 'Enter it to finish setting up your account.', title: 'Your vault is ready',
    body: p('Enter this code to finish setting up your account. Your cards and scores will be saved to it.') + code, note: IGNORE }],
  'change-email': ['{{ .Token }} is your PIM code', {
    preview: 'Enter it to confirm this email for your account.', title: 'Confirm your email',
    body: p('Enter this code to connect <span style="color:#ffffff;">{{ .NewEmail }}</span> to your PIM account. Everything you have earned stays with you.') + code, note: IGNORE }],
  'invite': ["You're invited to PIM. Your first claw pull is free.", {
    preview: '365 songs you can play, with cards to collect. Your first claw pull is on me.', title: 'Your first claw pull is on me',
    body: p("I'm TH3SCR1B3. I made a song for every day of the year and turned them into PIM, a rhythm game where you play the songs and collect a card for each one.")
      + p('To get you started, here is a free pull on the claw machine. Every pack in the vault is in there, and whatever you grab is yours to keep.')
      + button(`${SITE}/claw?code=FREECLAW&src=invite-email`, 'Claim my free pull')
      + p(`Or enter the code <strong style="font-family:${MONO};color:#ffffff;">FREECLAW</strong> at the bonus claw. Sign in with this email address to keep what you win.`),
    note: "This was sent to {{ .Email }} because TH3SCR1B3 invited you. If you're not interested, you can ignore it." }],
};

const out = new URL('../supabase/templates/', import.meta.url);
mkdirSync(out, { recursive: true });
const names = { 'magic-link': 'Magic link or OTP', 'confirm-signup': 'Confirm sign up', 'change-email': 'Change email address', invite: 'Invite user' };
let readme = '# Supabase email templates\n\nGenerated by `node scripts/build-email-templates.mjs`. Paste each one into\nSupabase → Authentication → Email Templates.\n\n| Supabase template | File | Subject |\n|---|---|---|\n';
for (const [name, [subject, content]] of Object.entries(templates)) {
  writeFileSync(new URL(`${name}.html`, out), layout(content));
  readme += `| ${names[name]} | \`${name}.html\` | \`${subject}\` |\n`;
}
writeFileSync(new URL('README.md', out), readme);
