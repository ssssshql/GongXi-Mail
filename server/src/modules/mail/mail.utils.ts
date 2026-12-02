export interface RawEmailMessage {
    id: string;
    from: string;
    subject: string;
    text: string;
    html: string;
    date: string;
}

export interface FormattedEmailMessage {
    id: string;
    from: string;
    subject: string;
    text: string;
    html?: string;
    date: string;
    matched?: string;
}

export interface MessageFilterOptions {
    from?: string;
    subject?: string;
    since?: string | number;
    match?: string;
    includeHtml?: boolean;
    maxTextLength?: number;
    limit?: number;
}

const HTML_ENTITY_MAP: Record<string, string> = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
};

/**
 * 将 HTML 正文转换为对 LLM 友好的可读纯文本
 */
export function htmlToPlainText(html: string): string {
    if (!html) {
        return '';
    }

    let text = html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, '\n')
        .replace(/<(td|th)\b[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, '');

    text = text.replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/gi, (entity) => {
        return HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity;
    });

    text = text.replace(/&#(\d+);/g, (_m, code) => {
        const num = Number(code);
        return Number.isFinite(num) ? String.fromCharCode(num) : '';
    });

    return text
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

/**
 * 解析 since 参数为毫秒时间戳，支持 ISO 字符串或 Unix 秒/毫秒时间戳
 */
export function parseSinceTimestamp(since: string | number): number | null {
    if (typeof since === 'number' && Number.isFinite(since)) {
        return since < 1e12 ? since * 1000 : since;
    }

    if (typeof since === 'string') {
        const trimmed = since.trim();
        if (!trimmed) {
            return null;
        }
        if (/^\d+$/.test(trimmed)) {
            const num = Number(trimmed);
            return num < 1e12 ? num * 1000 : num;
        }
        const parsed = Date.parse(trimmed);
        return Number.isNaN(parsed) ? null : parsed;
    }

    return null;
}

/**
 * 对邮件列表进行过滤、纯文本兜底、正则提取与体积裁剪
 */
export function filterAndFormatMessages(
    messages: RawEmailMessage[],
    options: MessageFilterOptions = {}
): FormattedEmailMessage[] {
    const fromFilter = options.from?.trim().toLowerCase();
    const subjectFilter = options.subject?.trim().toLowerCase();
    const sinceTs = options.since !== undefined ? parseSinceTimestamp(options.since) : null;
    const includeHtml = options.includeHtml === true;

    let matchRegex: RegExp | null = null;
    if (options.match) {
        matchRegex = new RegExp(options.match);
    }

    const formatted: FormattedEmailMessage[] = [];

    for (const msg of messages) {
        if (fromFilter && !msg.from.toLowerCase().includes(fromFilter)) {
            continue;
        }
        if (subjectFilter && !msg.subject.toLowerCase().includes(subjectFilter)) {
            continue;
        }
        if (sinceTs !== null) {
            const msgTs = msg.date ? Date.parse(msg.date) : NaN;
            if (Number.isNaN(msgTs) || msgTs < sinceTs) {
                continue;
            }
        }

        // 若存在 html，优先用完整 html 提取纯文本以防 Graph bodyPreview 截断
        const extractedText = msg.html ? htmlToPlainText(msg.html) : '';
        let text = extractedText.length > (msg.text?.length || 0) ? extractedText : (msg.text || extractedText);

        let matched: string | undefined;
        if (matchRegex) {
            const matchResult = text.match(matchRegex) || msg.subject.match(matchRegex);
            if (!matchResult) {
                continue;
            }
            matched = matchResult[1] || matchResult[0];
        }

        if (options.maxTextLength && text.length > options.maxTextLength) {
            text = `${text.slice(0, options.maxTextLength)}...[truncated]`;
        }

        const item: FormattedEmailMessage = {
            id: msg.id,
            from: msg.from,
            subject: msg.subject,
            text,
            date: msg.date,
        };

        if (includeHtml) {
            item.html = msg.html;
        }
        if (matched !== undefined) {
            item.matched = matched;
        }

        formatted.push(item);

        if (options.limit && formatted.length >= options.limit) {
            break;
        }
    }

    return formatted;
}
