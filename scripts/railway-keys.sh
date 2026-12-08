#!/bin/bash
# Puts the studio's provider keys and business details on the linked Railway service.
# Keys are typed with hidden input and sent to Railway on stdin: never echoed, never on a command line, never in a file.
# Keys Railway already has are skipped (--all asks for every one); leave an answer blank to skip it. Run from the repo after `railway login` and `railway link`.
set -euo pipefail
command -v railway >/dev/null || { echo "Install the Railway CLI first: npm install -g @railway/cli"; exit 1; }
railway status >/dev/null 2>&1 || { echo "Run 'railway login' and 'railway link' first."; exit 1; }

have=$(railway variable list --kv 2>/dev/null | cut -d= -f1 || true)
set_var() {   # name, value on stdin
  railway variable set "$1" --stdin --skip-deploys >/dev/null && echo "  $1 saved"
}
# Anything Railway already has is skipped; run with --all to replace a key.
ALL=0; [ "${1:-}" = "--all" ] && ALL=1
isset() { [ "$ALL" = 0 ] && [[ " $(echo $have) " == *" $1 "* ]]; }
secret() {    # name, prompt
  local v; if isset "$1"; then echo "  $1 already set"; return 0; fi
  read -r -s -p "$2: " v; echo
  [ -n "$v" ] && printf '%s' "$v" | set_var "$1"; return 0
}
plain() {
  local v; if isset "$1"; then echo "  $1 already set"; return 0; fi
  read -r -p "$2: " v
  [ -n "$v" ] && printf '%s' "$v" | set_var "$1"; return 0
}

echo "Text model (console.anthropic.com > API keys)"
secret ANTHROPIC_API_KEY "Anthropic API key"
echo "Stills and video (Higgsfield console > API keys > Copy API key: one value, KEY_ID:KEY_SECRET)"
if isset HIGGSFIELD_KEY_ID; then echo "  HIGGSFIELD_KEY_ID already set"; else secret HIGGSFIELD_CREDENTIALS "Higgsfield API key"; fi
echo "Sign-in email: Resend (a sender on your own domain), or leave blank and fill SMTP below"
secret RESEND_API_KEY "Resend API key"
plain RESEND_FROM "Resend sender, e.g. Kirdaar <hello@yourdomain.com>"
plain SMTP_HOST "SMTP host (blank if using Resend)"
if railway variable list --kv 2>/dev/null | grep -q '^SMTP_HOST='; then
  plain SMTP_PORT "SMTP port (587)"
  plain SMTP_USER "SMTP user"
  secret SMTP_PASS "SMTP password"
  plain MAIL_FROM "From address"
fi
echo "Top-ups and invoices"
plain CASTLY_LEGAL_NAME "Legal name on invoices"
plain CASTLY_GSTIN "GSTIN"
plain CASTLY_STATE "State code, e.g. MH"
plain CASTLY_UPI_ID "UPI id buyers pay to"
echo "Contact page (shown publicly on /contact)"
plain CASTLY_CONTACT_EMAIL "Contact email"
plain CASTLY_CONTACT_PHONE "Contact phone (optional)"
plain CASTLY_ADDRESS "Business address (optional)"
read -r -p "Razorpay too? [y/N] " rz
if [[ "$rz" =~ ^[Yy]$ ]]; then
  secret RAZORPAY_KEY_ID "Razorpay key id"
  secret RAZORPAY_KEY_SECRET "Razorpay key secret"
  secret RAZORPAY_WEBHOOK_SECRET "Razorpay webhook secret"
fi
echo "Done. Nothing redeploys until the next deploy. Tell Claude: keys are in."
