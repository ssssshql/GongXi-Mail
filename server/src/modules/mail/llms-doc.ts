export function buildLlmsTxt(baseUrl = ''): string {
    const prefix = baseUrl ? baseUrl.replace(/\/$/, '') : '';
    return `# GongXi-Mail API (LLM Reference)

> Email pool & Microsoft OAuth2 inbox retrieval API.
> OpenAPI 3.0 Schema: \`${prefix}/openapi.json\`
> Interactive Docs: \`${prefix}/docs\`

## Authentication

All \`/api/*\` endpoints require an API Key via one of:
- Header: \`X-API-Key: sk_xxx\` (recommended)
- Header: \`Authorization: Bearer sk_xxx\`
- Query: \`?api_key=sk_xxx\`

## Recommended LLM Workflow

1. **Allocate an email** (or pass \`auto=true\` directly when reading):
   \`POST ${prefix}/api/get-email\` -> returns \`{ "success": true, "data": { "email": "...", "id": 1 } }\`
2. **Wait & read verification code / latest email**:
   \`GET ${prefix}/api/mail_new?email=...&waitSeconds=15&from=github&match=(\\\\d{6})\`
   - Set \`waitSeconds\` (0-30) so the server polls every 2s until a matching message arrives.
   - \`includeHtml\` defaults to \`false\` (plain text only, HTML stripped automatically) to keep responses compact for LLM context.
3. **Or extract plain text / code directly**:
   \`GET ${prefix}/api/mail_text?email=...&waitSeconds=15&match=(\\\\d{6})&format=json\`

## Endpoints (All support GET with query params or POST with JSON body)

### 1. \`/api/get-email\`
Allocate one unused \`ACTIVE\` email from the pool and mark it as used for the current API Key.
- **Params**: \`group\` (optional string)
- **Response**: \`{ "success": true, "data": { "email": "user@outlook.com", "id": 12 } }\`

### 2. \`/api/mail_new\`
Fetch latest matching email(s) (default \`limit=1\`).
- **Params**:
  - \`email\` (string, required unless \`auto=true\`)
  - \`auto\` (boolean, default \`false\`): auto-allocate an unused email if \`email\` is omitted
  - \`group\` (string, optional): group name when \`auto=true\`
  - \`mailbox\` (string, default \`"inbox"\`): \`"inbox"\` or \`"junk"\`
  - \`limit\` (integer, 1-100, default \`1\`)
  - \`from\` (string, optional): case-insensitive sender filter
  - \`subject\` (string, optional): case-insensitive subject filter
  - \`since\` (string | number, optional): ISO 8601 timestamp or Unix seconds/ms
  - \`match\` (string, optional): regex applied to text/subject; populates \`message.matched\`
  - \`includeHtml\` (boolean, default \`false\`): include raw \`html\` body
  - \`maxTextLength\` (integer, 100-50000, optional): truncate \`text\` body
  - \`waitSeconds\` (integer, 0-30, default \`0\`): long-poll wait seconds
  - \`socks5\` / \`http\` (string, optional): proxy URL

### 3. \`/api/mail_all\`
Same parameters as \`/api/mail_new\`, except default \`limit=20\`.

### 4. \`/api/mail_text\`
Search latest matching emails (default \`limit=5\`) and return plain text or regex match.
- **Params**: Same as \`/api/mail_new\`, plus:
  - \`format\` (\`"text"\` | \`"json"\`, default \`"text"\`)
- **Response**:
  - \`format=text\`: \`text/plain\` body (or \`Error: ...\` on failure)
  - \`format=json\`: \`{ "success": true, "data": { "email": "...", "content": "...", "message": { ... } } }\`

### 5. \`/api/process-mailbox\`
Delete all messages in the specified folder via Microsoft Graph API (not supported for \`IMAP_ONLY\` groups).
- **Params**: \`email\` (required), \`mailbox\` (default \`"inbox"\`), \`socks5\`, \`http\`

### 6. \`/api/list-emails\`
List \`ACTIVE\` emails accessible to the current API Key.
- **Params**: \`group\` (optional)

### 7. \`/api/pool-stats\`
Get total, used, and remaining email counts for the current API Key.
- **Params**: \`group\` (optional)

### 8. \`/api/reset-pool\`
Release all allocated email usage records for the current API Key.
- **Params**: \`group\` (optional)

## Common Error Codes
- \`UNAUTHORIZED\` / \`INVALID_API_KEY\` (401): Missing or invalid API Key
- \`FORBIDDEN_PERMISSION\` / \`EMAIL_FORBIDDEN\` (403): API Key lacks permission or scope
- \`NO_UNUSED_EMAIL\` (400): Pool exhausted; call \`/api/reset-pool\` or add accounts
- \`NO_MESSAGES_FOUND\` / \`NO_MATCH_FOUND\` (404): No email matched on \`/api/mail_text\`
- \`RATE_LIMIT_EXCEEDED\` (429): Per-minute API Key rate limit hit
`;
}
