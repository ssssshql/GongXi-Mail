import { type FastifyPluginAsync, type FastifyReply, type FastifyRequest, type RouteHandlerMethod } from 'fastify';
import { mailService } from './mail.service.js';
import { poolService } from './pool.service.js';
import { emailService } from '../email/email.service.js';
import { MAIL_LOG_ACTIONS, type MailLogAction } from './mail.actions.js';
import {
    groupFilterSchema,
    mailRequestSchema,
    mailTextRequestSchema,
    normalizeMailRequest,
} from './mail.schema.js';
import { mailOpenApiSchemas } from './mail.openapi.js';
import { AppError } from '../../plugins/error.js';

function getErrorStatusCode(err: unknown): number {
    if (!err || typeof err !== 'object') {
        return 500;
    }

    const errorObj = err as { name?: unknown; statusCode?: unknown };
    if (errorObj.name === 'ZodError') {
        return 400;
    }
    return typeof errorObj.statusCode === 'number' ? errorObj.statusCode : 500;
}

function getErrorMessage(err: unknown): string {
    if (!err || typeof err !== 'object') {
        return 'Unknown error';
    }
    const message = (err as { message?: unknown }).message;
    return typeof message === 'string' && message.trim() ? message : 'Unknown error';
}

function hasErrorCode(err: unknown, code: string): boolean {
    if (!err || typeof err !== 'object') {
        return false;
    }
    return (err as { code?: unknown }).code === code;
}

function getRequestParams(request: FastifyRequest): unknown {
    return request.method === 'GET' ? request.query : (request.body ?? {});
}

async function allocateUnusedEmail(apiKeyId: number, groupName?: string) {
    for (let i = 0; i < 3; i++) {
        const email = await poolService.getUnusedEmail(apiKeyId, groupName);
        if (!email) {
            const stats = await poolService.getStats(apiKeyId, groupName);
            throw new AppError(
                'NO_UNUSED_EMAIL',
                `No unused emails available${groupName ? ` in group '${groupName}'` : ''}. Used: ${stats.used}/${stats.total}`,
                400
            );
        }

        try {
            await poolService.markUsed(apiKeyId, email.id);
            return email;
        } catch (err: unknown) {
            if (hasErrorCode(err, 'ALREADY_USED')) {
                continue;
            }
            throw err;
        }
    }

    throw new AppError('CONCURRENCY_LIMIT', 'System busy, please try again', 429);
}

async function resolveMailCredentials(
    apiKeyId: number,
    options: { email?: string; auto?: boolean; group?: string }
) {
    if (options.email) {
        const emailAccount = await emailService.getByEmail(options.email);
        if (!emailAccount) {
            throw new AppError('EMAIL_NOT_FOUND', 'Email account not found', 404);
        }
        await poolService.assertEmailAccessible(apiKeyId, emailAccount.id, emailAccount.groupId ?? null);

        return {
            id: emailAccount.id,
            email: emailAccount.email,
            clientId: emailAccount.clientId,
            refreshToken: emailAccount.refreshToken!,
            autoAssigned: false,
            fetchStrategy: emailAccount.fetchStrategy,
        };
    }

    if (options.auto) {
        const allocated = await allocateUnusedEmail(apiKeyId, options.group);
        return {
            id: allocated.id,
            email: allocated.email,
            clientId: allocated.clientId,
            refreshToken: allocated.refreshToken!,
            autoAssigned: true,
            fetchStrategy: allocated.fetchStrategy,
        };
    }

    throw new AppError('EMAIL_REQUIRED', 'email is required (or set auto=true to allocate automatically)', 400);
}

const mailRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.addHook('preHandler', fastify.authenticateApiKey);

    const registerGetAndPost = (
        path: string,
        meta: {
            tags: readonly string[];
            summary: string;
            description: string;
            security: readonly Record<string, readonly string[]>[];
            paramsSchema: Record<string, unknown>;
        },
        handler: RouteHandlerMethod
    ) => {
        fastify.get(
            path,
            {
                schema: {
                    tags: [...meta.tags],
                    summary: meta.summary,
                    description: meta.description,
                    security: meta.security as unknown as Record<string, string[]>[],
                    querystring: meta.paramsSchema,
                },
            },
            handler
        );

        fastify.post(
            path,
            {
                schema: {
                    tags: [...meta.tags],
                    summary: meta.summary,
                    description: meta.description,
                    security: meta.security as unknown as Record<string, string[]>[],
                    body: meta.paramsSchema,
                },
            },
            handler
        );
    };

    const handleMailFetch = async (
        request: FastifyRequest,
        action: MailLogAction,
        defaultLimit: number
    ) => {
        const startTime = Date.now();
        const parsed = mailRequestSchema.parse(getRequestParams(request));
        const input = normalizeMailRequest(parsed);

        if (!request.apiKey?.id) {
            throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
        }
        fastify.assertApiPermission(request, action);

        const credentials = await resolveMailCredentials(request.apiKey.id, {
            email: input.email,
            auto: input.auto,
            group: input.group,
        });

        try {
            const result = await mailService.getEmails(credentials, {
                mailbox: input.mailbox,
                limit: input.limit ?? defaultLimit,
                from: input.from,
                subject: input.subject,
                since: input.since,
                match: input.match,
                includeHtml: input.includeHtml,
                maxTextLength: input.maxTextLength,
                waitSeconds: input.waitSeconds,
                socks5: input.socks5,
                http: input.http,
            });

            await mailService.updateEmailStatus(credentials.id, true);
            await mailService.logApiCall(
                action,
                request.apiKey.id,
                credentials.id,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return {
                success: true,
                data: result,
                email: credentials.email,
            };
        } catch (err: unknown) {
            const statusCode = getErrorStatusCode(err);
            await mailService.updateEmailStatus(credentials.id, false, getErrorMessage(err));
            await mailService.logApiCall(
                action,
                request.apiKey.id,
                credentials.id,
                request.ip,
                statusCode,
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    };

    // ========================================
    // 获取一个未使用的邮箱地址 (带重试机制)
    // ========================================
    registerGetAndPost('/get-email', mailOpenApiSchemas.getEmail, async (request) => {
        const startTime = Date.now();
        try {
            if (!request.apiKey?.id) {
                throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
            }
            fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.GET_EMAIL);

            const { group } = groupFilterSchema.parse(getRequestParams(request));
            const email = await allocateUnusedEmail(request.apiKey.id, group);

            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.GET_EMAIL,
                request.apiKey.id,
                email.id,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return {
                success: true,
                data: {
                    email: email.email,
                    id: email.id,
                },
            };
        } catch (err: unknown) {
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.GET_EMAIL,
                request.apiKey?.id,
                undefined,
                request.ip,
                getErrorStatusCode(err),
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    });

    // ========================================
    // 获取最新邮件（默认 limit=1，支持过滤与短轮询）
    // ========================================
    registerGetAndPost('/mail_new', mailOpenApiSchemas.mailNew, async (request) => {
        return handleMailFetch(request, MAIL_LOG_ACTIONS.MAIL_NEW, 1);
    });

    // ========================================
    // 获取匹配邮件的纯文本或正则提取结果 (脚本与 LLM 友好)
    // ========================================
    registerGetAndPost('/mail_text', mailOpenApiSchemas.mailText, async (request, reply: FastifyReply) => {
        const startTime = Date.now();
        let format: 'text' | 'json' = 'text';
        let emailId: number | undefined;

        try {
            const parsed = mailTextRequestSchema.parse(getRequestParams(request));
            format = parsed.format;
            const input = normalizeMailRequest(parsed);

            if (!request.apiKey?.id) {
                throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
            }
            fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.MAIL_TEXT);

            const credentials = await resolveMailCredentials(request.apiKey.id, {
                email: input.email,
                auto: input.auto,
                group: input.group,
            });
            emailId = credentials.id;

            const result = await mailService.getEmails(credentials, {
                mailbox: input.mailbox,
                limit: input.limit ?? 5,
                from: input.from,
                subject: input.subject,
                since: input.since,
                match: input.match,
                includeHtml: false,
                maxTextLength: input.maxTextLength,
                waitSeconds: input.waitSeconds,
                socks5: input.socks5,
                http: input.http,
            });

            await mailService.updateEmailStatus(credentials.id, true);

            if (!result.messages || result.messages.length === 0) {
                const notFoundCode = input.match ? 'NO_MATCH_FOUND' : 'NO_MESSAGES_FOUND';
                const notFoundMsg = input.match ? 'No match found' : 'No messages found';
                throw new AppError(notFoundCode, notFoundMsg, 404);
            }

            const message = result.messages[0];
            const content = input.match ? (message.matched ?? message.text) : message.text;

            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.MAIL_TEXT,
                request.apiKey.id,
                credentials.id,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            if (format === 'json') {
                return {
                    success: true,
                    data: {
                        email: credentials.email,
                        content,
                        message,
                    },
                };
            }

            return reply.type('text/plain').send(content);
        } catch (err: unknown) {
            const statusCode = getErrorStatusCode(err);
            const message = getErrorMessage(err);

            if (emailId !== undefined && statusCode >= 500) {
                await mailService.updateEmailStatus(emailId, false, message);
            }
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.MAIL_TEXT,
                request.apiKey?.id,
                emailId,
                request.ip,
                statusCode,
                Date.now() - startTime,
                request.id
            );

            if (format === 'json') {
                throw err;
            }
            return reply.code(statusCode).type('text/plain').send(`Error: ${message}`);
        }
    });

    // ========================================
    // 获取所有邮件（默认 limit=20，支持过滤与短轮询）
    // ========================================
    registerGetAndPost('/mail_all', mailOpenApiSchemas.mailAll, async (request) => {
        return handleMailFetch(request, MAIL_LOG_ACTIONS.MAIL_ALL, 20);
    });

    // ========================================
    // 清空邮箱（必须指定 email）
    // ========================================
    registerGetAndPost('/process-mailbox', mailOpenApiSchemas.processMailbox, async (request) => {
        const startTime = Date.now();
        const parsed = mailRequestSchema.parse(getRequestParams(request));
        const input = normalizeMailRequest(parsed);

        if (!request.apiKey?.id) {
            throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
        }
        fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.PROCESS_MAILBOX);

        if (!input.email) {
            throw new AppError('EMAIL_REQUIRED', 'email is required', 400);
        }

        const credentials = await resolveMailCredentials(request.apiKey.id, { email: input.email });

        try {
            const result = await mailService.processMailbox(credentials, {
                mailbox: input.mailbox,
                socks5: input.socks5,
                http: input.http,
            });

            await mailService.updateEmailStatus(credentials.id, true);
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.PROCESS_MAILBOX,
                request.apiKey.id,
                credentials.id,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return {
                success: true,
                data: result,
                email: credentials.email,
            };
        } catch (err: unknown) {
            await mailService.updateEmailStatus(credentials.id, false, getErrorMessage(err));
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.PROCESS_MAILBOX,
                request.apiKey.id,
                credentials.id,
                request.ip,
                getErrorStatusCode(err),
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    });

    // ========================================
    // 列出系统 ACTIVE 邮箱（支持分组过滤）
    // ========================================
    registerGetAndPost('/list-emails', mailOpenApiSchemas.listEmails, async (request) => {
        const startTime = Date.now();
        try {
            if (!request.apiKey?.id) {
                throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
            }
            fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.LIST_EMAILS);

            const { group: groupName } = groupFilterSchema.parse(getRequestParams(request));
            const result = await emailService.list({ page: 1, pageSize: 1000, status: 'ACTIVE', groupName });
            const scope = await poolService.getApiKeyScope(request.apiKey.id);
            const scopedEmails = result.list.filter((emailItem: { id: number; groupId: number | null }) => {
                if (scope.allowedGroupIds && (!emailItem.groupId || !scope.allowedGroupIds.includes(emailItem.groupId))) {
                    return false;
                }
                if (scope.allowedEmailIds && !scope.allowedEmailIds.includes(emailItem.id)) {
                    return false;
                }
                return true;
            });

            const emails = scopedEmails.map((emailItem: { email: string; status: string; group?: { name: string } | null }) => ({
                email: emailItem.email,
                status: emailItem.status,
                group: emailItem.group?.name || null,
            }));

            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.LIST_EMAILS,
                request.apiKey.id,
                undefined,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return {
                success: true,
                data: {
                    total: emails.length,
                    emails,
                },
            };
        } catch (err: unknown) {
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.LIST_EMAILS,
                request.apiKey?.id,
                undefined,
                request.ip,
                getErrorStatusCode(err),
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    });

    // ========================================
    // 邮箱池统计（支持分组过滤）
    // ========================================
    registerGetAndPost('/pool-stats', mailOpenApiSchemas.poolStats, async (request) => {
        const startTime = Date.now();
        try {
            if (!request.apiKey?.id) {
                throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
            }
            fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.POOL_STATS);

            const { group: groupName } = groupFilterSchema.parse(getRequestParams(request));
            const stats = await poolService.getStats(request.apiKey.id, groupName);

            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.POOL_STATS,
                request.apiKey.id,
                undefined,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return { success: true, data: stats };
        } catch (err: unknown) {
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.POOL_STATS,
                request.apiKey?.id,
                undefined,
                request.ip,
                getErrorStatusCode(err),
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    });

    // ========================================
    // 重置邮箱池（支持分组过滤）
    // ========================================
    registerGetAndPost('/reset-pool', mailOpenApiSchemas.resetPool, async (request) => {
        const startTime = Date.now();
        try {
            if (!request.apiKey?.id) {
                throw new AppError('AUTH_REQUIRED', 'API Key required', 401);
            }
            fastify.assertApiPermission(request, MAIL_LOG_ACTIONS.POOL_RESET);

            const { group: groupName } = groupFilterSchema.parse(getRequestParams(request));
            await poolService.reset(request.apiKey.id, groupName);

            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.POOL_RESET,
                request.apiKey.id,
                undefined,
                request.ip,
                200,
                Date.now() - startTime,
                request.id
            );

            return {
                success: true,
                data: {
                    message: `Pool reset successfully${groupName ? ` for group '${groupName}'` : ''}`,
                },
            };
        } catch (err: unknown) {
            await mailService.logApiCall(
                MAIL_LOG_ACTIONS.POOL_RESET,
                request.apiKey?.id,
                undefined,
                request.ip,
                getErrorStatusCode(err),
                Date.now() - startTime,
                request.id
            );
            throw err;
        }
    });
};

export default mailRoutes;
