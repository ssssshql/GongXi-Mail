import { z } from 'zod';

const optionalBooleanSchema = z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val) => {
        if (val === undefined) return undefined;
        if (typeof val === 'boolean') return val;
        const normalized = val.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
        return undefined;
    });

export const mailRequestSchema = z.object({
    email: z.string().email().optional(),
    auto: optionalBooleanSchema,
    group: z.string().min(1).optional(),
    mailbox: z.string().min(1).default('inbox'),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    from: z.string().min(1).optional(),
    subject: z.string().min(1).optional(),
    since: z.union([z.string().min(1), z.number()]).optional(),
    match: z.string().min(1).optional(),
    includeHtml: optionalBooleanSchema,
    include_html: optionalBooleanSchema,
    maxTextLength: z.coerce.number().int().min(100).max(50000).optional(),
    max_text_length: z.coerce.number().int().min(100).max(50000).optional(),
    waitSeconds: z.coerce.number().int().min(0).max(30).optional(),
    wait_seconds: z.coerce.number().int().min(0).max(30).optional(),
    wait: z.coerce.number().int().min(0).max(30).optional(),
    socks5: z.string().optional(),
    http: z.string().optional(),
});

export const mailTextRequestSchema = mailRequestSchema.extend({
    format: z.enum(['text', 'json']).default('text'),
});

export const groupFilterSchema = z.object({
    group: z.string().min(1).optional(),
});

export type MailRequestInput = z.infer<typeof mailRequestSchema>;
export type MailTextRequestInput = z.infer<typeof mailTextRequestSchema>;
export type GroupFilterInput = z.infer<typeof groupFilterSchema>;

export function normalizeMailRequest(input: MailRequestInput) {
    return {
        email: input.email,
        auto: input.auto ?? false,
        group: input.group,
        mailbox: input.mailbox || 'inbox',
        limit: input.limit,
        from: input.from,
        subject: input.subject,
        since: input.since,
        match: input.match,
        includeHtml: input.includeHtml ?? input.include_html ?? false,
        maxTextLength: input.maxTextLength ?? input.max_text_length,
        waitSeconds: input.waitSeconds ?? input.wait_seconds ?? input.wait ?? 0,
        socks5: input.socks5,
        http: input.http,
    };
}
