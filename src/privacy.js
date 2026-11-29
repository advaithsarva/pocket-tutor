// What Explain Lens refuses to read, and what it masks before anything leaves the laptop.
// Pure functions, tested in test/privacy.test.js.

// apps whose selected text is never copied
const BLOCKED_APPS = new Set(['1password', 'keepass', 'keepassxc', 'bitwarden', 'dashlane', 'lastpass', 'enpass', 'keeper', 'proton pass', 'protonpass'])
const PRIVATE_TITLE = /\b(InPrivate|Incognito|Private Browsing)\b/i

function blocked(app, title) {
  if (BLOCKED_APPS.has(String(app || '').toLowerCase())) return 'a password manager'
  if (PRIVATE_TITLE.test(String(title || ''))) return 'a private browser window'
  return null
}

// files whose contents never go into the code context
const SECRET_FILE = /(^|[\\/])(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|\.npmrc|\.pypirc|\.netrc)$/i

function secretFile(file) {
  return SECRET_FILE.test(String(file || ''))
}

const MASKS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private key]'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}\b/g, '[token]'],                       // JWT
  [/\b(sk|gsk|pk|rk)[-_](live_|test_|proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g, '[key]'],  // OpenAI, Groq, Stripe, Anthropic style
  [/\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g, '[key]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[key]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[key]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, '[key]'],
  [/\b((?:api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*)(["']?)[^\s"']{6,}\2/gi, '$1$2[hidden]$2'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'],
  [/\b[A-Fa-f0-9]{40,}\b/g, '[hex]'],
]

function mask(text) {
  let s = String(text || '')
  for (const [re, to] of MASKS) s = s.replace(re, to)
  return s
}

module.exports = { blocked, secretFile, mask }
