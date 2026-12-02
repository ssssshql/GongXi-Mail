const emailMessageSchema = {
    type: 'object',
    properties: {
        id: { type: 'string', description: 'Message unique ID' },
        from: { type: 'string', description: 'Sender email address or display name' },
        subject: { type: 'string', description: 'Email subject' },
        text: { type: 'string', description: 'Plain text body (HTML stripped automatically when needed)' },
        html: { type: 'string', description: 'Raw HTML body (included only when includeHtml=true)' },
        date: { type: 'string', description: 'ISO 8601 timestamp' },
        matched: { type: 'string', description: 'First regex capture group or full match when match parameter is provided' },
    },
    required: ['id', 'from', 'subject', 'text', 'date'],
} as const;

const mailFetchParamsProperties = {
    email: {
        type: 'string',
        format: 'email',
        description: 'Target email address. Optional only when auto=true.',
    },
    auto: {
        type: ['boolean', 'string'],
        description: 'Set true to auto-allocate an unused email for this API Key (same as calling /api/get-email first).',
    },
    group: {
        type: 'string',
        description: 'Optional email group name when auto=true.',
    },
    mailbox: {
        type: 'string',
        default: 'inbox',
        description: 'Mailbox folder name: inbox or junk.',
    },
    limit: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
        description: 'Maximum number of messages to return (default: 1 for /mail_new, 20 for /mail_all, 5 for /mail_text).',
    },
    from: {
        type: 'string',
        description: 'Case-insensitive substring filter on sender address/name.',
    },
    subject: {
        type: 'string',
        description: 'Case-insensitive substring filter on email subject.',
    },
    since: {
        type: ['string', 'number'],
        description: 'Only return messages on/after this time (ISO 8601 string or Unix seconds/ms timestamp).',
    },
    match: {
        type: 'string',
        description: 'Regular expression applied to message text/subject; extracts capture group 1 or full match.',
    },
    includeHtml: {
        type: ['boolean', 'string'],
        default: false,
        description: 'Whether to include raw html field in each message. Keep false (default) to save LLM context tokens.',
    },
    maxTextLength: {
        type: 'integer',
        minimum: 100,
        maximum: 50000,
        description: 'Optional maximum character length for each message text field.',
    },
    waitSeconds: {
        type: 'integer',
        minimum: 0,
        maximum: 30,
        default: 0,
        description: 'Long-poll wait time in seconds (0-30). Server polls every 2s until a matching message arrives or timeout.',
    },
    socks5: {
        type: 'string',
        description: 'Optional SOCKS5 proxy URL.',
    },
    http: {
        type: 'string',
        description: 'Optional HTTP proxy URL.',
    },
} as const;

const groupQueryProperties = {
    group: {
        type: 'string',
        description: 'Optional email group name to filter by.',
    },
} as const;

const errorResponseSchema = {
    type: 'object',
    properties: {
        success: { type: 'boolean', enum: [false] },
        requestId: { type: 'string' },
        error: {
            type: 'object',
            properties: {
                code: { type: 'string' },
                message: { type: 'string' },
            },
            required: ['code', 'message'],
        },
    },
} as const;

export const mailOpenApiSchemas = {
    getEmail: {
        tags: ['Mail API'],
        summary: 'Allocate an unused email address',
        description: 'Allocates one unused ACTIVE email from the pool and marks it as used by the current API Key.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: groupQueryProperties,
        },
        response: {
            200: {
                type: 'object',
                properties: {
                    success: { type: 'boolean' },
                    data: {
                        type: 'object',
                        properties: {
                            email: { type: 'string' },
                            id: { type: 'integer' },
                        },
                    },
                },
            },
            400: errorResponseSchema,
        },
    },
    mailNew: {
        tags: ['Mail API'],
        summary: 'Fetch latest matching email(s)',
        description: 'Fetches the latest email (default limit=1) for the given email address (or auto-allocated email). Supports filtering by sender/subject/time/regex, stripping HTML by default, and short-polling via waitSeconds.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: mailFetchParamsProperties,
        },
        response: {
            200: {
                type: 'object',
                properties: {
                    success: { type: 'boolean' },
                    email: { type: 'string' },
                    data: {
                        type: 'object',
                        properties: {
                            email: { type: 'string' },
                            mailbox: { type: 'string' },
                            count: { type: 'integer' },
                            method: { type: 'string' },
                            messages: { type: 'array', items: emailMessageSchema },
                        },
                    },
                },
            },
            400: errorResponseSchema,
        },
    },
    mailText: {
        tags: ['Mail API'],
        summary: 'Extract plain text or verification code from email',
        description: 'Fetches matching emails (searches latest 5 by default) and returns plain text or regex-extracted value (e.g. verification code). Returns text/plain by default, or JSON when format=json.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: {
                ...mailFetchParamsProperties,
                format: {
                    type: 'string',
                    enum: ['text', 'json'],
                    default: 'text',
                    description: 'Response format: text (plain text) or json.',
                },
            },
        },
    },
    mailAll: {
        tags: ['Mail API'],
        summary: 'Fetch multiple emails',
        description: 'Fetches up to limit emails (default 20, max 100). HTML body is omitted by default unless includeHtml=true.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: mailFetchParamsProperties,
        },
    },
    processMailbox: {
        tags: ['Mail API'],
        summary: 'Clear all messages in mailbox',
        description: 'Deletes all messages in the specified mailbox folder via Microsoft Graph API. Not supported for IMAP_ONLY groups.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            required: ['email'],
            properties: {
                email: { type: 'string', format: 'email', description: 'Target email address.' },
                mailbox: { type: 'string', default: 'inbox', description: 'Mailbox folder: inbox or junk.' },
                socks5: { type: 'string', description: 'Optional SOCKS5 proxy URL.' },
                http: { type: 'string', description: 'Optional HTTP proxy URL.' },
            },
        },
    },
    listEmails: {
        tags: ['Mail API'],
        summary: 'List accessible ACTIVE emails',
        description: 'Lists ACTIVE email addresses accessible to the current API Key, optionally filtered by group.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: groupQueryProperties,
        },
    },
    poolStats: {
        tags: ['Mail API'],
        summary: 'Get email pool usage statistics',
        description: 'Returns total, used, and remaining unused email counts for the current API Key.',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: groupQueryProperties,
        },
    },
    resetPool: {
        tags: ['Mail API'],
        summary: 'Reset allocated email usage records',
        description: 'Releases all emails previously marked as used by the current API Key (optionally scoped to a group).',
        security: [{ apiKeyAuth: [] }],
        paramsSchema: {
            type: 'object',
            properties: groupQueryProperties,
        },
    },
} as const;
