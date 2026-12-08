import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const TOTAL = 5250000;
const WEEKLY_RATE = 45000;
const BIWEEKLY_RATE = WEEKLY_RATE * 2;
const PAYMENT_PERIOD_DAYS = 14;
const TERM_WEEKS = Math.ceil(TOTAL / WEEKLY_RATE);
const MAX_REQUEST_BYTES = 4400000;
const MAX_ATTACHMENT_BYTES = 3000000;
const loginAttempts = new Map();
let database;
let schemaReady;
let sessionKeyReady;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getDatabase() {
  if (!process.env.DATABASE_URL) throw new HttpError(503, 'Database not configured');
  if (!database) database = neon(process.env.DATABASE_URL);
  return database;
}

async function ensureSchema() {
  if (!schemaReady) {
    const sql = getDatabase();
    schemaReady = sql.transaction([
      sql`CREATE TABLE IF NOT EXISTS records (
        id SERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        amount INTEGER NOT NULL,
        day TEXT NOT NULL,
        note TEXT NOT NULL,
        status TEXT NOT NULL,
        attachment TEXT,
        mime TEXT,
        weeks INTEGER
      )`,
      sql`CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
      sql`ALTER TABLE records ADD COLUMN IF NOT EXISTS weeks INTEGER`
    ]).catch(error => {
      schemaReady = undefined;
      throw error;
    });
  }
  await schemaReady;
}

function passwordConfig() {
  const owner = process.env.OWNER_PASSWORD;
  const driver = process.env.DRIVER_PASSWORD;
  if (!owner || !driver || owner.length < 12 || driver.length < 12 || owner === driver) {
    throw new HttpError(503, 'Authentication not configured');
  }
  return { owner, driver };
}

async function sessionKey(sql) {
  if (!sessionKeyReady) {
    const candidate = randomBytes(32).toString('base64url');
    sessionKeyReady = (async () => {
      await sql`
        INSERT INTO config (key, value) VALUES ('session_secret', ${candidate})
        ON CONFLICT (key) DO NOTHING
      `;
      const [row] = await sql`SELECT value FROM config WHERE key = 'session_secret'`;
      if (!row?.value) throw new Error('Session secret is missing from the database');
      return Buffer.from(row.value, 'base64url');
    })().catch(error => {
      sessionKeyReady = undefined;
      throw error;
    });
  }
  return sessionKeyReady;
}

async function signSession(role, sql) {
  const payload = Buffer.from(JSON.stringify({
    role,
    exp: Date.now() + 86400000
  })).toString('base64url');
  const signature = createHmac('sha256', await sessionKey(sql)).update(payload).digest('base64url');
  return payload + '.' + signature;
}

async function readSession(cookieHeader, sql) {
  const value = (cookieHeader || '').split(';')
    .map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith('sid='))
    ?.slice(4);
  if (!value) return null;

  const separator = value.lastIndexOf('.');
  if (separator <= 0) return null;
  const payload = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = createHmac('sha256', await sessionKey(sql)).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return ['owner', 'driver'].includes(session.role) && Number.isSafeInteger(session.exp) && session.exp > Date.now()
      ? session.role
      : null;
  } catch {
    return null;
  }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      ...extraHeaders
    }
  });
}

async function readJson(request) {
  const contentType = request.headers.get('content-type');
  if (contentType && !contentType.toLowerCase().startsWith('application/json')) {
    throw new HttpError(400, 'Invalid request');
  }
  const contentLength = request.headers.get('content-length');
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_REQUEST_BYTES)) {
    throw new HttpError(413, 'File too large');
  }
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_REQUEST_BYTES) throw new HttpError(413, 'File too large');
  try {
    return JSON.parse(text || 'null');
  } catch {
    throw new HttpError(400, 'Invalid request');
  }
}

function dateOk(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

function dateString(date) {
  return date.getFullYear() + '-'
    + String(date.getMonth() + 1).padStart(2, '0') + '-'
    + String(date.getDate()).padStart(2, '0');
}

async function getPaid(sql) {
  const [row] = await sql`
    SELECT COALESCE(SUM(amount), 0)::INTEGER AS amount
    FROM records
    WHERE kind = 'payment' AND status = 'approved'
  `;
  return row.amount;
}

async function seedDemo(sql) {
  const [prepaidFlag] = await sql`SELECT value FROM config WHERE key = 'demo_prepaid_pause_seeded'`;
  if (prepaidFlag) return { ok: true, seeded: false };

  const [seedFlag] = await sql`SELECT value FROM config WHERE key = 'demo_seeded'`;
  const existingRows = await sql`SELECT note FROM records`;
  if (existingRows.some(record => typeof record.note !== 'string' || !record.note.startsWith('[بيانات تجريبية]'))) {
    throw new HttpError(400, 'Demo seeding requires a demo-only ledger');
  }

  const today = dateString(new Date());
  let records;
  if (!seedFlag) {
    records = [
      ['payment', 90000, '2026-11-16', '[بيانات تجريبية] قسط أول لأسبوعين', 'approved', null],
      ['payment', 90000, '2026-11-30', '[بيانات تجريبية] قسط ثانٍ لأسبوعين', 'approved', null],
      ['payment', 180000, '2026-12-07', '[بيانات تجريبية] دفعة مقدمة لتغطية القسط القادم وتوقف أسبوعين', 'approved', null],
      ['payment', 90000, '2026-12-14', '[بيانات تجريبية] القسط التالي كل أسبوعين', 'pending', null],
      ['maintenance', 0, '2026-11-20', '[بيانات تجريبية] تغيير زيت وفلاتر', 'approved', null],
      ['leave', 0, today, '[بيانات تجريبية] توقف مدفوع مسبقاً لأسبوعين يبدأ اليوم', 'approved', 2],
      ['incident', 0, '2026-11-03', '[بيانات تجريبية] فحص مصباح المحرك', 'rejected', null]
    ];
  } else {
    if (await getPaid(sql) + BIWEEKLY_RATE * 2 > TOTAL) {
      throw new HttpError(400, 'Payment exceeds remaining amount');
    }
    records = [
      ['payment', BIWEEKLY_RATE * 2, today, '[بيانات تجريبية] دفعة مقدمة لتغطية القسط القادم وتوقف أسبوعين', 'approved', null],
      ['leave', 0, today, '[بيانات تجريبية] توقف مدفوع مسبقاً لأسبوعين يبدأ اليوم', 'approved', 2]
    ];
  }

  const activeSeed = sql`
    EXISTS (
      SELECT 1 FROM config
      WHERE key = 'demo_prepaid_pause_seeded' AND value = 'pending'
    )
  `;
  const statements = [
    sql`INSERT INTO config (key, value)
      VALUES ('demo_prepaid_pause_seeded', 'pending')
      ON CONFLICT (key) DO NOTHING
      RETURNING key`
  ];

  if (!seedFlag) {
    statements.push(sql`
      INSERT INTO config (key, value)
      SELECT 'start', '2026-11-02' WHERE ${activeSeed}
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `);
  }

  for (const [kind, amount, day, note, status, weeks] of records) {
    statements.push(sql`
      INSERT INTO records (kind, amount, day, note, status, attachment, mime, weeks)
      SELECT ${kind}, ${amount}, ${day}, ${note}, ${status}, NULL, NULL, ${weeks}
      WHERE ${activeSeed}
    `);
  }

  if (!seedFlag) {
    statements.push(sql`
      INSERT INTO config (key, value)
      SELECT 'demo_seeded', '1' WHERE ${activeSeed}
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `);
  }
  statements.push(sql`
    UPDATE config SET value = '1'
    WHERE key = 'demo_prepaid_pause_seeded' AND value = 'pending'
  `);

  const [claimRows] = await sql.transaction(statements);
  return { ok: true, seeded: claimRows.length > 0 };
}

async function handleRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname === '/api'
    ? '/api/' + (url.searchParams.get('path') || '')
    : url.pathname;
  const method = request.method.toUpperCase();
  const sql = getDatabase();
  await ensureSchema();

  if (path === '/api/health' && method === 'GET') {
    await sql`SELECT 1`;
    return jsonResponse({ ok: true });
  }

  if (path === '/api/login' && method === 'POST') {
    const passwords = passwordConfig();
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
    const attempts = loginAttempts.get(ip) || { count: 0, until: Date.now() + 600000 };
    if (attempts.until < Date.now()) {
      attempts.count = 0;
      attempts.until = Date.now() + 600000;
    }
    if (attempts.count >= 15) throw new HttpError(429, 'Try later');

    const body = await readJson(request);
    const expectedPassword = body && Object.hasOwn(passwords, body.role) ? passwords[body.role] : '';
    const providedHash = createHash('sha256').update(typeof body?.password === 'string' ? body.password : '').digest();
    const expectedHash = createHash('sha256').update(expectedPassword).digest();
    if (!expectedPassword || !timingSafeEqual(providedHash, expectedHash)) {
      attempts.count++;
      loginAttempts.set(ip, attempts);
      throw new HttpError(401, 'Invalid login');
    }

    loginAttempts.delete(ip);
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': 'sid=' + await signSession(body.role, sql) + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400'
    });
  }

  const role = await readSession(request.headers.get('cookie'), sql);
  if (!role) throw new HttpError(401, 'Login required');

  if (path === '/api/logout' && method === 'POST') {
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': 'sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'
    });
  }

  if (path === '/api/data' && method === 'GET') {
    const [config] = await sql`SELECT value FROM config WHERE key = 'start'`;
    const records = await sql`
      SELECT id, kind, amount, day, note, status, weeks,
        (attachment IS NOT NULL) AS "hasFile"
      FROM records
      ORDER BY day DESC, id DESC
    `;
    return jsonResponse({
      role,
      start: config?.value || '',
      total: TOTAL,
      weeklyRate: WEEKLY_RATE,
      biweeklyRate: BIWEEKLY_RATE,
      paymentPeriodDays: PAYMENT_PERIOD_DAYS,
      termWeeks: TERM_WEEKS,
      records
    });
  }

  if (path === '/api/start' && method === 'POST' && role === 'owner') {
    const body = await readJson(request);
    if (!body || !dateOk(body.start)) throw new HttpError(400, 'Invalid date');
    await sql`
      INSERT INTO config (key, value) VALUES ('start', ${body.start})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
    return jsonResponse({ ok: true });
  }

  if (path === '/api/seed-demo' && method === 'POST' && role === 'owner') {
    return jsonResponse(await seedDemo(sql));
  }

  if (path === '/api/submit' && method === 'POST') {
    const body = await readJson(request);
    if (!body || !['payment', 'maintenance', 'leave', 'incident'].includes(body.kind)
      || !dateOk(body.day) || typeof body.note !== 'string' || body.note.length > 1500) {
      throw new HttpError(400, 'Invalid record');
    }

    const weeks = body.kind === 'leave' ? Number(body.weeks) : null;
    if (body.kind === 'leave' && (!Number.isSafeInteger(weeks) || weeks < 1 || weeks > TERM_WEEKS)) {
      throw new HttpError(400, 'Invalid leave duration');
    }
    const amount = body.kind === 'payment' ? Number(body.amount) : 0;
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > TOTAL || (body.kind === 'payment' && amount === 0)) {
      throw new HttpError(400, 'Invalid amount');
    }

    let attachment = null;
    let mime = null;
    if (body.file) {
      if (typeof body.file !== 'string') throw new HttpError(400, 'Invalid attachment');
      const match = body.file.match(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) throw new HttpError(400, 'Invalid attachment');
      const decoded = Buffer.from(match[2], 'base64');
      if (decoded.length > MAX_ATTACHMENT_BYTES || decoded.toString('base64') !== match[2]) {
        throw new HttpError(400, 'Invalid attachment');
      }
      mime = match[1];
      attachment = decoded.toString('base64');
    }
    if (body.kind === 'payment' && !attachment && role !== 'owner') {
      throw new HttpError(400, 'Payment proof required');
    }

    await sql`
      INSERT INTO records (kind, amount, day, note, status, attachment, mime, weeks)
      VALUES (${body.kind}, ${amount}, ${body.day}, ${body.note}, 'pending', ${attachment}, ${mime}, ${weeks})
    `;
    return jsonResponse({ ok: true });
  }

  if (path === '/api/review' && method === 'POST' && role === 'owner') {
    const body = await readJson(request);
    const id = Number(body && body.id);
    if (!Number.isInteger(id) || !['approved', 'rejected'].includes(body?.status)) {
      throw new HttpError(400, 'Invalid review');
    }

    const [, updated] = await sql.transaction([
      sql`SELECT pg_advisory_xact_lock(713591113)`,
      sql`
        UPDATE records AS target
        SET status = ${body.status}
        WHERE target.id = ${id} AND target.status = 'pending'
          AND (
            ${body.status} <> 'approved'
            OR target.kind <> 'payment'
            OR (
              SELECT COALESCE(SUM(amount), 0) + target.amount
              FROM records
              WHERE kind = 'payment' AND status = 'approved'
            ) <= ${TOTAL}
          )
        RETURNING target.id
      `
    ]);
    if (!updated.length) {
      const [record] = await sql`SELECT kind, status FROM records WHERE id = ${id}`;
      if (!record || record.status !== 'pending') throw new HttpError(400, 'Invalid review');
      if (body.status === 'approved' && record.kind === 'payment') {
        throw new HttpError(400, 'Payment exceeds remaining amount');
      }
      throw new HttpError(400, 'Invalid review');
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/api/delete' && method === 'POST' && role === 'owner') {
    const body = await readJson(request);
    const id = Number(body && body.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Invalid record');
    const deleted = await sql`DELETE FROM records WHERE id = ${id} RETURNING id`;
    if (!deleted.length) throw new HttpError(404, 'Not found');
    return jsonResponse({ ok: true });
  }

  if (path.startsWith('/api/file/') && method === 'GET') {
    const id = Number(path.split('/').pop());
    if (!Number.isInteger(id)) throw new HttpError(404, 'Not found');
    const [record] = await sql`SELECT attachment, mime FROM records WHERE id = ${id}`;
    if (!record?.attachment) throw new HttpError(404, 'Not found');
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' }[record.mime];
    if (!extension) throw new HttpError(404, 'Not found');
    return new Response(Buffer.from(record.attachment, 'base64'), {
      headers: {
        'Content-Type': record.mime,
        'Content-Disposition': 'attachment; filename="proof.' + extension + '"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY'
      }
    });
  }

  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(request) {
    try {
      return await handleRequest(request);
    } catch (error) {
      if (error instanceof HttpError) return jsonResponse({ error: error.message }, error.status);
      console.error('Drogba API request failed:', error);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  }
};
