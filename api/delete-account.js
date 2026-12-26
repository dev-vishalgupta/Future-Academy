/**
 * Future Academy — Account Deletion Request Serverless Endpoint
 * Path: /api/delete-account (Vercel Node.js Serverless Function)
 *
 * Zero external dependencies — uses only Node.js built-ins (crypto, https).
 *
 * Security & Compliance Design:
 * - Accepts POST JSON only. Never accepts passwords, OTPs, or payment secrets.
 * - Performs strict server-side field validation and sanitization.
 * - Includes honeypot (`website`), minimum fill-time check, and best-effort
 *   per-IP rate limiting (sliding window).
 * - Generates a cryptographically random reference ID (`FA-DEL-YYYYMMDD-XXXXXX`).
 * - Supports one or more real server-side delivery/storage adapters via env vars:
 *     1. Firestore (future-academy-app) via Service Account JWT + REST API:
 *        - FIREBASE_SERVICE_ACCOUNT_JSON
 *        - FIREBASE_DELETION_COLLECTION (optional, default: deletion_requests)
 *     2. Resend Transactional Email API:
 *        - RESEND_API_KEY
 *        - DELETION_NOTIFY_EMAIL
 *        - DELETION_FROM_EMAIL (optional, default: Future Academy <onboarding@resend.dev>)
 *     3. Signed Admin Webhook:
 *        - DELETION_WEBHOOK_URL
 *        - DELETION_WEBHOOK_SECRET (optional HMAC-SHA256 signing key)
 * - FAIL-CLOSED: If no delivery/storage adapter is configured, returns HTTP 503
 *   with `BACKEND_NOT_CONFIGURED`. Never silently discards requests or returns
 *   a fabricated success response.
 */

'use strict';

const crypto = require('crypto');
const https = require('https');

// Best-effort in-memory sliding-window rate limit per warm serverless instance
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_REQUESTS = 5;
const MIN_FILL_TIME_MS = 2000; // 2 seconds
const ipBuckets = new Map();

function getClientIp(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
        return fwd.split(',')[0].trim();
    }
    return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
}

function checkRateLimit(ip) {
    const now = Date.now();
    const recent = (ipBuckets.get(ip) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
        ipBuckets.set(ip, recent);
        return false;
    }
    recent.push(now);
    ipBuckets.set(ip, recent);
    // Prevent unbounded map growth
    if (ipBuckets.size > 5000) {
        const firstKey = ipBuckets.keys().next().value;
        ipBuckets.delete(firstKey);
    }
    return true;
}

function generateReferenceId() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `FA-DEL-${y}${m}${d}-${code}`;
}

function cleanText(value, maxLen) {
    if (typeof value !== 'string') return '';
    // Strip control chars except newline/tab for reason field
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function validatePayload(body) {
    const errors = {};
    const fullName = cleanText(body.fullName, 100);
    const accountIdentifier = cleanText(body.accountIdentifier, 80);
    const email = cleanText(body.email, 150);
    const mobile = cleanText(body.mobile, 30);
    const accountType = cleanText(body.accountType, 20).toLowerCase();
    const reason = cleanText(body.reason, 1000);
    const confirmDeletion = body.confirmDeletion === true;

    // Disallow unexpected sensitive fields if accidentally posted
    if ('password' in body || 'otp' in body || 'pin' in body || 'upiPin' in body) {
        return {
            ok: false,
            message: 'Sensitive credentials such as passwords, OTPs, or PINs must not be submitted with an account deletion request.'
        };
    }

    if (fullName.length < 2) {
        errors.fullName = 'Full name must be between 2 and 100 characters.';
    }
    if (accountIdentifier.length < 3) {
        errors.accountIdentifier = 'Admission number or account identifier must be between 3 and 80 characters.';
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        errors.email = 'Please provide a valid email address or leave it blank.';
    }
    const mobileDigits = mobile.replace(/\D/g, '');
    if (mobileDigits.length < 10 || mobileDigits.length > 15) {
        errors.mobile = 'Please provide a valid registered mobile number (10 to 15 digits).';
    }
    if (!['student', 'teacher'].includes(accountType)) {
        errors.accountType = 'Account type must be either Student or Teacher.';
    }
    if (!confirmDeletion) {
        errors.confirmDeletion = 'You must confirm that you understand the effect of requesting account deletion.';
    }

    if (Object.keys(errors).length > 0) {
        return {
            ok: false,
            message: 'Please correct the highlighted fields and try again.',
            fieldErrors: errors
        };
    }

    return {
        ok: true,
        data: {
            fullName,
            accountIdentifier,
            email: email || null,
            mobile,
            accountType,
            reason: reason || null,
            confirmDeletion: true
        }
    };
}

function httpsRequest(urlStr, options, payloadString) {
    return new Promise((resolve, reject) => {
        const url = new URL(urlStr);
        const req = https.request(
            {
                hostname: url.hostname,
                port: url.port || 443,
                path: url.pathname + url.search,
                method: options.method || 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(options.headers || {}),
                    ...(payloadString ? { 'Content-Length': Buffer.byteLength(payloadString) } : {})
                },
                timeout: options.timeout || 10000
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => {
                    raw += chunk;
                });
                res.on('end', () => {
                    resolve({ statusCode: res.statusCode || 0, body: raw });
                });
            }
        );

        req.on('timeout', () => {
            req.destroy(new Error('Upstream request timed out'));
        });
        req.on('error', reject);

        if (payloadString) {
            req.write(payloadString);
        }
        req.end();
    });
}

function base64Url(input) {
    return Buffer.from(input)
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

async function getGoogleAccessToken(serviceAccount) {
    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64Url(
        JSON.stringify({
            iss: serviceAccount.client_email,
            scope: 'https://www.googleapis.com/auth/datastore',
            aud: 'https://oauth2.googleapis.com/token',
            iat: now,
            exp: now + 3600
        })
    );
    const signingInput = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer
        .sign(serviceAccount.private_key, 'base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
    const assertion = `${signingInput}.${signature}`;

    const formBody = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`;
    const tokenRes = await httpsRequest(
        'https://oauth2.googleapis.com/token',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        },
        formBody
    );

    if (tokenRes.statusCode < 200 || tokenRes.statusCode >= 300) {
        throw new Error(`OAuth token exchange failed (${tokenRes.statusCode})`);
    }
    const parsed = JSON.parse(tokenRes.body);
    if (!parsed.access_token) {
        throw new Error('OAuth response missing access_token');
    }
    return parsed.access_token;
}

function toFirestoreFields(record) {
    const fields = {};
    for (const [k, v] of Object.entries(record)) {
        if (v === null || v === undefined) {
            fields[k] = { nullValue: null };
        } else if (typeof v === 'boolean') {
            fields[k] = { booleanValue: v };
        } else if (typeof v === 'number') {
            fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
        } else {
            fields[k] = { stringValue: String(v) };
        }
    }
    return fields;
}

async function saveToFirestore(record) {
    const rawCreds = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!rawCreds) return null;

    const serviceAccount = JSON.parse(rawCreds);
    const projectId = serviceAccount.project_id;
    const collection = (process.env.FIREBASE_DELETION_COLLECTION || 'deletion_requests').replace(/[^a-zA-Z0-9_-]/g, '');
    const accessToken = await getGoogleAccessToken(serviceAccount);

    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodeURIComponent(collection)}/${encodeURIComponent(record.referenceId)}`;
    const body = JSON.stringify({
        fields: toFirestoreFields({
            ...record,
            status: 'PENDING_VERIFICATION'
        })
    });

    const res = await httpsRequest(
        docUrl,
        {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${accessToken}` }
        },
        body
    );

    if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Firestore write failed (${res.statusCode})`);
    }
    return 'firestore';
}

async function sendViaResend(record) {
    const apiKey = process.env.RESEND_API_KEY;
    const notifyTo = process.env.DELETION_NOTIFY_EMAIL;
    if (!apiKey || !notifyTo) return null;

    const from = process.env.DELETION_FROM_EMAIL || 'Future Academy <onboarding@resend.dev>';
    const textLines = [
        'Future Academy — Account Deletion Request',
        '=========================================',
        `Reference ID: ${record.referenceId}`,
        `Submitted At (UTC): ${record.submittedAt}`,
        `Account Type: ${record.accountType}`,
        `Full Name: ${record.fullName}`,
        `Admission No / Account Identifier: ${record.accountIdentifier}`,
        `Registered Email: ${record.email || '(not provided)'}`,
        `Registered Mobile: ${record.mobile}`,
        `Reason: ${record.reason || '(not provided)'}`,
        `Confirmation Acknowledged: ${record.confirmDeletion ? 'Yes' : 'No'}`,
        `Source: ${record.source}`,
        '',
        'Next Step: Verify the requester identity before deleting the account and associated personal data in accordance with the Privacy Policy.'
    ];

    const payload = {
        from,
        to: [notifyTo],
        subject: `[Account Deletion] ${record.referenceId} — ${record.fullName}`,
        text: textLines.join('\n')
    };
    if (record.email) {
        payload.reply_to = record.email;
    }

    const res = await httpsRequest(
        'https://api.resend.com/emails',
        {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` }
        },
        JSON.stringify(payload)
    );

    if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Resend delivery failed (${res.statusCode})`);
    }
    return 'email';
}

async function sendViaWebhook(record) {
    const webhookUrl = process.env.DELETION_WEBHOOK_URL;
    if (!webhookUrl) return null;

    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'https:') {
        throw new Error('DELETION_WEBHOOK_URL must use HTTPS');
    }

    const body = JSON.stringify({
        event: 'account_deletion_requested',
        data: record
    });

    const headers = {};
    if (process.env.DELETION_WEBHOOK_SECRET) {
        const sig = crypto
            .createHmac('sha256', process.env.DELETION_WEBHOOK_SECRET)
            .update(body)
            .digest('hex');
        headers['X-FA-Signature'] = `sha256=${sig}`;
    }

    const res = await httpsRequest(webhookUrl, { method: 'POST', headers }, body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Webhook delivery failed (${res.statusCode})`);
    }
    return 'webhook';
}

function hasConfiguredAdapter() {
    return Boolean(
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
        (process.env.RESEND_API_KEY && process.env.DELETION_NOTIFY_EMAIL) ||
        process.env.DELETION_WEBHOOK_URL
    );
}

function readJsonBody(req) {
    if (req.body && typeof req.body === 'object') {
        return Promise.resolve(req.body);
    }
    if (typeof req.body === 'string') {
        return Promise.resolve().then(() => JSON.parse(req.body));
    }
    return new Promise((resolve, reject) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 32 * 1024) {
                reject(new Error('PAYLOAD_TOO_LARGE'));
            }
        });
        req.on('end', () => {
            try {
                resolve(raw ? JSON.parse(raw) : {});
            } catch (err) {
                reject(new Error('INVALID_JSON'));
            }
        });
        req.on('error', reject);
    });
}

module.exports = async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({
            ok: false,
            code: 'METHOD_NOT_ALLOWED',
            message: 'Only POST requests are allowed.'
        });
    }

    // Fail closed if no real backend storage or delivery adapter is configured
    if (!hasConfiguredAdapter()) {
        return res.status(503).json({
            ok: false,
            code: 'BACKEND_NOT_CONFIGURED',
            message: 'The server-side account deletion request handler is not configured with storage or email delivery credentials yet.'
        });
    }

    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
        return res.status(429).json({
            ok: false,
            code: 'RATE_LIMITED',
            message: 'Too many requests from this network. Please wait 15 minutes before trying again.'
        });
    }

    let body;
    try {
        body = await readJsonBody(req);
    } catch (err) {
        return res.status(400).json({
            ok: false,
            code: 'INVALID_BODY',
            message: 'Invalid JSON request payload.'
        });
    }

    // Spam protection: honeypot check
    if (body && typeof body.website === 'string' && body.website.trim().length > 0) {
        return res.status(400).json({
            ok: false,
            code: 'SPAM_DETECTED',
            message: 'Request could not be processed.'
        });
    }

    // Spam protection: minimum elapsed form-fill time
    if (body && Number.isFinite(Number(body.formLoadedAt))) {
        const elapsed = Date.now() - Number(body.formLoadedAt);
        if (elapsed >= 0 && elapsed < MIN_FILL_TIME_MS) {
            return res.status(400).json({
                ok: false,
                code: 'SUBMITTED_TOO_FAST',
                message: 'Please review the form details and wait a moment before submitting.'
            });
        }
    }

    const validation = validatePayload(body || {});
    if (!validation.ok) {
        return res.status(400).json({
            ok: false,
            code: 'VALIDATION_ERROR',
            message: validation.message,
            fieldErrors: validation.fieldErrors || null
        });
    }

    const referenceId = generateReferenceId();
    const submittedAt = new Date().toISOString();
    const ipHash = crypto.createHash('sha256').update(clientIp + (process.env.DELETION_HASH_SALT || 'future-academy')).digest('hex').slice(0, 16);

    const record = {
        referenceId,
        submittedAt,
        ...validation.data,
        source: 'web:/delete-account',
        ipHash
    };

    const delivered = [];
    const errors = [];

    for (const adapter of [saveToFirestore, sendViaResend, sendViaWebhook]) {
        try {
            const channel = await adapter(record);
            if (channel) delivered.push(channel);
        } catch (err) {
            errors.push(err.message);
        }
    }

    if (delivered.length === 0) {
        console.error('All deletion request adapters failed:', errors);
        return res.status(502).json({
            ok: false,
            code: 'DELIVERY_FAILED',
            message: 'Unable to store or deliver your request right now. Please try again shortly or contact the institute directly.'
        });
    }

    return res.status(201).json({
        ok: true,
        referenceId,
        submittedAt,
        status: 'PENDING_VERIFICATION'
    });
};
