import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { env } from './config/env.js';
import errorPlugin from './plugins/error.js';
import authPlugin from './plugins/auth.js';
import { isApiOrAdminPath, shouldServeSpaIndex } from './lib/http.js';
import { ensurePrecompressedAssets } from './lib/static-compression.js';
import { logger } from './lib/logger.js';
import { buildLlmsTxt } from './modules/mail/llms-doc.js';

// Routes
import authRoutes from './modules/auth/auth.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import apiKeyRoutes from './modules/api-key/apiKey.routes.js';
import emailRoutes from './modules/email/email.routes.js';
import groupRoutes from './modules/email/group.routes.js';
import mailRoutes from './modules/mail/mail.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
    const fastify = Fastify({
        requestIdHeader: 'x-request-id',
        requestIdLogLabel: 'requestId',
        disableRequestLogging: true,
        loggerInstance: logger,
    });

    const parsedCorsOrigins = (env.CORS_ORIGIN || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    const corsOrigin = parsedCorsOrigins.length > 0
        ? parsedCorsOrigins
        : env.NODE_ENV === 'development';

    // 插件
    await fastify.register(fastifyCors, {
        origin: corsOrigin,
        credentials: true,
    });

    await fastify.register(fastifyHelmet, {
        contentSecurityPolicy: false, // 允许前端加载
    });

    await fastify.register(fastifyCookie);

    // 自定义插件
    await fastify.register(errorPlugin);
    await fastify.register(authPlugin);

    // OpenAPI 3.0 文档（仅暴露外部 /api/* 与 /health，隐藏管理后台路由）
    await fastify.register(fastifySwagger, {
        openapi: {
            openapi: '3.0.3',
            info: {
                title: 'GongXi-Mail API',
                description: 'Email pool & Microsoft OAuth2 inbox retrieval API designed for scripts and LLM agents.',
                version: '2.0.0',
            },
            tags: [
                { name: 'Mail API', description: 'External email pool and message retrieval endpoints' },
            ],
            components: {
                securitySchemes: {
                    apiKeyAuth: {
                        type: 'apiKey',
                        in: 'header',
                        name: 'X-API-Key',
                        description: 'API Key passed via X-API-Key header (or Authorization: Bearer sk_xxx).',
                    },
                },
            },
        },
        transform: ({ schema, url }) => {
            if (url.startsWith('/admin')) {
                return { schema: { ...schema, hide: true }, url };
            }
            return { schema, url };
        },
    });

    await fastify.register(fastifySwaggerUi, {
        routePrefix: '/docs',
        uiConfig: {
            docExpansion: 'list',
            deepLinking: true,
        },
    });

    fastify.get('/openapi.json', { schema: { hide: true } }, async () => {
        return fastify.swagger();
    });

    fastify.get('/llms.txt', { schema: { hide: true } }, async (request, reply) => {
        const protocol = request.protocol || 'http';
        const host = request.headers.host;
        const baseUrl = host ? `${protocol}://${host}` : '';
        return reply.type('text/markdown; charset=utf-8').send(buildLlmsTxt(baseUrl));
    });

    fastify.addHook('onRequest', async (request, reply) => {
        reply.header('x-request-id', request.id);
    });

    // 健康检查
    fastify.get('/health', async () => {
        return {
            success: true,
            data: {
                status: 'ok',
            },
        };
    });

    // 静态文件（前端）- 禁用 fastify-static 的默认 404 处理
    const staticRoot = join(__dirname, '../../public');
    if (env.NODE_ENV === 'production') {
        try {
            const compressionResult = await ensurePrecompressedAssets(staticRoot);
            fastify.log.info({
                staticFiles: compressionResult.files,
                generatedCompressedFiles: compressionResult.generated,
            }, 'Static precompression ready');
        } catch (err) {
            fastify.log.warn({ err }, 'Failed to precompress static assets');
        }
    }

    await fastify.register(fastifyStatic, {
        root: staticRoot,
        prefix: '/',
        wildcard: false, // 禁用通配符，让我们自定义处理 SPA
        preCompressed: true,
    });

    // API 路由
    await fastify.register(authRoutes, { prefix: '/admin/auth' });
    await fastify.register(adminRoutes, { prefix: '/admin/admins' });
    await fastify.register(apiKeyRoutes, { prefix: '/admin/api-keys' });
    await fastify.register(emailRoutes, { prefix: '/admin/emails' });
    await fastify.register(groupRoutes, { prefix: '/admin/email-groups' });
    await fastify.register(dashboardRoutes, { prefix: '/admin/dashboard' });

    // 外部 API
    await fastify.register(mailRoutes, { prefix: '/api' });

    // SPA fallback - 现在可以安全使用 setNotFoundHandler
    fastify.setNotFoundHandler(async (request, reply) => {
        const path = request.url.split('?')[0];
        const accepts = request.headers.accept;

        // 如果是 API 路由，返回 404 JSON
        if (isApiOrAdminPath(path)) {
            return reply.status(404).send({
                success: false,
                requestId: request.id,
                error: { code: 'NOT_FOUND', message: 'Route not found' },
            });
        }

        // 非页面请求，返回 404 JSON
        if (!shouldServeSpaIndex({ method: request.method, path, accept: accepts })) {
            return reply.status(404).send({
                success: false,
                requestId: request.id,
                error: { code: 'NOT_FOUND', message: 'Route not found' },
            });
        }

        // 否则返回 index.html（SPA）
        return reply.sendFile('index.html');
    });

    return fastify;
}

export default buildApp;
