import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-before-production-64chars-minimum';
const PORT = Number(process.env.PORT || 3100);
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'oficina.sqlite');
const isProd = process.env.NODE_ENV === 'production';

export const db = await openDatabase(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: '250kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

const roles = ['admin', 'owner', 'mechanic'];
const serviceSchema = z.object({
  plate: z.string().trim().min(3).max(12),
  serviceOrder: z.string().trim().max(50).optional().default(''),
  mechanicId: z.string().uuid(),
  laborValue: z.coerce.number().min(0).max(999999),
  description: z.string().trim().min(5).max(3000)
});
const workshopSchema = z.object({
  name: z.string().trim().min(2).max(120),
  document: z.string().trim().max(40).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  address: z.string().trim().max(180).optional().default('')
});
const userSchema = z.object({
  workshopId: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  email: z.string().email().max(160),
  role: z.enum(['owner', 'mechanic']),
  password: z.string().min(8).max(120),
  commissionPercent: z.coerce.number().min(0).max(100).optional().default(40)
});
const reportSchema = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(['services', 'table'])
});

const loginAliases = {
  admin: 'admin@oficinapro.local',
  dono: 'salviano@salvianomotos.local',
  salviano: 'salviano@salvianomotos.local',
  daniel: 'daniel@salvianomotos.local',
  ze: 'ze@salvianomotos.local',
  'zé': 'ze@salvianomotos.local',
  branco: 'branco@salvianomotos.local',
  patrick: 'patrick@salvianomotos.local'
};

function uid() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function normalizePlate(plate) {
  return plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

function createHash(password) {
  return bcrypt.hashSync(password, 12);
}

function resolveLoginIdentifier(identifier) {
  const value = String(identifier || '').trim().toLowerCase();
  return loginAliases[value] || value;
}

function createToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, workshopId: user.workshop_id, name: user.name },
    JWT_SECRET,
    { expiresIn: '10h' }
  );
}

function publicUser(user) {
    return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    workshopId: user.workshop_id,
    workshopName: user.workshop_name || null,
    commissionPercent: Number(user.commission_percent || 0)
  };
}

function audit(user, action, entity, entityId, details = {}) {
  db.prepare(
    'INSERT INTO audit_logs (id, workshop_id, user_id, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(uid(), user?.workshopId || user?.workshop_id || null, user?.id || null, action, entity, entityId || null, JSON.stringify(details), nowIso());
}

function brMoney(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function brDate(value) {
  return new Date(value).toLocaleString('pt-BR');
}

function reportRange(query) {
  const parsed = reportSchema.safeParse(query);
  if (!parsed.success) return null;
  const start = `${parsed.data.start}T00:00:00.000Z`;
  const end = `${parsed.data.end}T23:59:59.999Z`;
  if (new Date(start) > new Date(end)) return null;
  return { ...parsed.data, start, end };
}

function fetchReportRows(req, range) {
  const params = [range.start, range.end];
  let workshopClause = '';
  if (req.user.role !== 'admin') {
    workshopClause = 'AND sr.workshop_id = ?';
    params.push(req.user.workshopId);
  }
  return db.prepare(`
    SELECT sr.*, u.name AS mechanic_name, w.name AS workshop_name, w.document, w.phone, w.address
    FROM service_records sr
    JOIN users u ON u.id = sr.mechanic_id
    JOIN workshops w ON w.id = sr.workshop_id
    WHERE sr.voided_at IS NULL
      AND sr.created_at BETWEEN ? AND ?
      ${workshopClause}
    ORDER BY u.name ASC, sr.created_at ASC
  `).all(...params);
}

function drawReportHeader(doc, title, subtitle, workshopName) {
  doc.rect(0, 0, doc.page.width, 92).fill('#101820');
  doc.fillColor('#ffffff').fontSize(21).text(workshopName || 'Oficina Pro', 36, 25);
  doc.fillColor('#99f6e4').fontSize(10).text('RELATORIO DE CONFERENCIA', 36, 56);
  doc.fillColor('#101820').fontSize(18).text(title, 36, 118);
  doc.fillColor('#667085').fontSize(10).text(subtitle, 36, 143);
}

function drawSummary(doc, rows, y) {
  const labor = rows.reduce((sum, row) => sum + Number(row.labor_value || 0), 0);
  const commission = rows.reduce((sum, row) => sum + Number(row.commission_value || 0), 0);
  const cards = [
    ['Servicos', rows.length],
    ['Mao de obra', brMoney(labor)],
    ['Comissoes', brMoney(commission)]
  ];
  cards.forEach(([label, value], index) => {
    const x = 36 + index * 178;
    doc.roundedRect(x, y, 160, 54, 8).fillAndStroke('#f8fafc', '#d0d5dd');
    doc.fillColor('#667085').fontSize(8).text(String(label).toUpperCase(), x + 12, y + 10);
    doc.fillColor('#101828').fontSize(14).text(String(value), x + 12, y + 28, { width: 136 });
  });
}

function ensurePage(doc, y, needed = 60) {
  if (y + needed < doc.page.height - 46) return y;
  doc.addPage();
  return 42;
}

function renderServicesReport(doc, rows) {
  let y = 220;
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.mechanic_name)) groups.set(row.mechanic_name, []);
    groups.get(row.mechanic_name).push(row);
  }
  for (const [mechanic, items] of groups.entries()) {
    y = ensurePage(doc, y, 96);
    const labor = items.reduce((sum, row) => sum + Number(row.labor_value || 0), 0);
    const commission = items.reduce((sum, row) => sum + Number(row.commission_value || 0), 0);
    doc.roundedRect(36, y, 770, 34, 6).fill('#ecfdf3');
    doc.fillColor('#064e3b').fontSize(13).text(mechanic, 50, y + 10);
    doc.fillColor('#064e3b').fontSize(10).text(`${items.length} servicos | Mao de obra ${brMoney(labor)} | Comissao ${brMoney(commission)}`, 420, y + 11, { width: 360, align: 'right' });
    y += 46;
    for (const row of items) {
      y = ensurePage(doc, y, 48);
      doc.fillColor('#101828').fontSize(9).text(brDate(row.created_at), 42, y);
      doc.fontSize(10).text(row.plate, 142, y);
      doc.fontSize(9).text(row.service_order || 'Sem OS', 212, y);
      doc.fillColor('#175cd3').fontSize(10).text(brMoney(row.labor_value), 292, y);
      doc.fillColor('#0f766e').text(brMoney(row.commission_value), 382, y);
      doc.fillColor('#475467').fontSize(8).text(row.description, 482, y, { width: 300, height: 26 });
      doc.moveTo(36, y + 34).lineTo(806, y + 34).strokeColor('#eaecf0').stroke();
      y += 40;
    }
    y += 14;
  }
}

function renderTableReport(doc, rows) {
  let y = 218;
  const headers = ['Data', 'Placa', 'OS', 'Mecanico', 'Mao de obra', 'Comissao'];
  const widths = [102, 78, 86, 160, 110, 110];
  const x0 = 36;
  const drawHeader = () => {
    doc.roundedRect(x0, y, 770, 26, 5).fill('#101820');
    let x = x0 + 10;
    doc.fillColor('#ffffff').fontSize(8);
    headers.forEach((header, index) => {
      doc.text(header.toUpperCase(), x, y + 9, { width: widths[index] });
      x += widths[index];
    });
    y += 34;
  };
  drawHeader();
  for (const row of rows) {
    y = ensurePage(doc, y, 42);
    if (y === 42) drawHeader();
    let x = x0 + 10;
    const values = [brDate(row.created_at), row.plate, row.service_order || '-', row.mechanic_name, brMoney(row.labor_value), brMoney(row.commission_value)];
    doc.fillColor('#101828').fontSize(8);
    values.forEach((value, index) => {
      doc.text(String(value), x, y, { width: widths[index] - 8 });
      x += widths[index];
    });
    doc.moveTo(x0, y + 24).lineTo(806, y + 24).strokeColor('#eaecf0').stroke();
    y += 31;
  }
}

function buildConferencePdf(req, res, range, rows) {
  const title = range.type === 'services' ? 'Conferencia por servico feito' : 'Tabela completa do periodo';
  const subtitle = `Periodo: ${range.start.slice(0, 10).split('-').reverse().join('/')} ate ${range.end.slice(0, 10).split('-').reverse().join('/')} | Emitido em ${new Date().toLocaleString('pt-BR')}`;
  const workshopName = rows[0]?.workshop_name || (req.user.role === 'admin' ? 'Todas as oficinas' : 'Oficina');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="conferencia-${range.type}-${range.start.slice(0, 10)}-${range.end.slice(0, 10)}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
  doc.pipe(res);
  drawReportHeader(doc, title, subtitle, workshopName);
  drawSummary(doc, rows, 162);
  if (!rows.length) {
    doc.fillColor('#667085').fontSize(13).text('Nenhum servico encontrado no periodo selecionado.', 36, 246);
  } else if (range.type === 'services') {
    renderServicesReport(doc, rows);
  } else {
    renderTableReport(doc, rows);
  }
  const pageRange = doc.bufferedPageRange();
  for (let i = 0; i < pageRange.count; i += 1) {
    doc.switchToPage(i);
    doc.fillColor('#667085').fontSize(8).text('Documento gerado pelo Oficina Pro para conferencia de pagamentos e comissoes.', 36, doc.page.height - 30, { width: 520 });
    doc.text(`Pagina ${i + 1} de ${pageRange.count}`, doc.page.width - 120, doc.page.height - 30, { width: 84, align: 'right' });
  }
  doc.end();
}

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workshops (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      document TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      workshop_id TEXT REFERENCES workshops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','owner','mechanic')),
      commission_percent REAL NOT NULL DEFAULT 40,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_records (
      id TEXT PRIMARY KEY,
      workshop_id TEXT NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
      plate TEXT NOT NULL,
      service_order TEXT DEFAULT '',
      mechanic_id TEXT NOT NULL REFERENCES users(id),
      created_by TEXT NOT NULL REFERENCES users(id),
      labor_value REAL NOT NULL,
      commission_percent REAL NOT NULL DEFAULT 40,
      commission_value REAL NOT NULL DEFAULT 0,
      description TEXT NOT NULL,
      voided_at TEXT,
      voided_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS time_entries (
      id TEXT PRIMARY KEY,
      workshop_id TEXT NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('in','out')),
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      workshop_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      details TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_services_workshop_date ON service_records(workshop_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_time_workshop_date ON time_entries(workshop_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_workshop_date ON audit_logs(workshop_id, created_at DESC);
  `);

  migrateColumn('users', 'commission_percent', 'REAL NOT NULL DEFAULT 40');
  migrateColumn('service_records', 'commission_percent', 'REAL NOT NULL DEFAULT 40');
  migrateColumn('service_records', 'commission_value', 'REAL NOT NULL DEFAULT 0');
  migrateColumn('service_records', 'voided_at', 'TEXT');
  migrateColumn('service_records', 'voided_by', 'TEXT REFERENCES users(id)');
  db.prepare("UPDATE users SET commission_percent = 0 WHERE role = 'admin'").run();
  db.prepare("UPDATE users SET commission_percent = 40 WHERE role IN ('owner','mechanic') AND (commission_percent IS NULL OR commission_percent = 0)").run();
  db.prepare("UPDATE service_records SET commission_percent = 40 WHERE commission_percent IS NULL OR commission_percent = 0").run();
  db.prepare("UPDATE service_records SET commission_value = ROUND(labor_value * commission_percent / 100, 2) WHERE commission_value IS NULL OR commission_value = 0").run();
  db.prepare("UPDATE users SET name = 'Zé' WHERE email = 'ze@salvianomotos.local'").run();
  seedEasyDemoPasswords();
  const count = db.prepare('SELECT COUNT(*) AS total FROM users').get().total;
  if (count > 0) return;

  const salvianoId = uid();
  db.prepare('INSERT INTO workshops (id, name, document, phone, address, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(salvianoId, 'Salviano Motos', '', '', '', nowIso());

  const starterUsers = [
    [uid(), salvianoId, 'Admin Geral', 'admin@oficinapro.local', 'admin', 'Admin@12345', 0],
    [uid(), salvianoId, 'Salviano', 'salviano@salvianomotos.local', 'owner', 'Salviano@123', 40],
    [uid(), salvianoId, 'Daniel', 'daniel@salvianomotos.local', 'mechanic', 'Daniel@123', 40],
    [uid(), salvianoId, 'Zé', 'ze@salvianomotos.local', 'mechanic', 'ZeSenha@123', 40],
    [uid(), salvianoId, 'Branco', 'branco@salvianomotos.local', 'mechanic', 'Branco@123', 40],
    [uid(), salvianoId, 'Patrick', 'patrick@salvianomotos.local', 'mechanic', 'Patrick@123', 40]
  ];
  const insertUser = db.prepare('INSERT INTO users (id, workshop_id, name, email, password_hash, role, commission_percent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)');
  for (const [id, workshopId, name, email, role, password, commissionPercent] of starterUsers) {
    insertUser.run(id, workshopId, name, email, createHash(password), role, commissionPercent, nowIso());
  }
}

function migrateColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(col => col.name);
  if (!columns.includes(column)) db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
}

function seedEasyDemoPasswords() {
  const easyPassword = createHash('teste123');
  const emails = Object.values(loginAliases).filter((value, index, array) => array.indexOf(value) === index);
  const update = db.prepare('UPDATE users SET password_hash = ? WHERE lower(email) = lower(?)');
  for (const email of emails) update.run(easyPassword, email);
}

initDb();

function requireAuth(req, res, next) {
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const token = req.cookies.session || bearer;
  if (!token) return res.status(401).json({ error: 'Login necessario.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Sessao invalida ou expirada.' });
  }
}

function requireRole(...allowed) {
  return (req, res, next) => {
    if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado.' });
    next();
  };
}

function workshopFilter(req) {
  if (req.user.role === 'admin') return {};
  return { workshopId: req.user.workshopId };
}

app.post('/api/login', (req, res) => {
  const parsed = z.object({ email: z.string().min(1).max(160), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Usuario ou senha invalidos.' });
  const identifier = resolveLoginIdentifier(parsed.data.email);
  const user = db.prepare(`
    SELECT users.*, workshops.name AS workshop_name
    FROM users LEFT JOIN workshops ON workshops.id = users.workshop_id
    WHERE lower(users.email) = lower(?) AND users.active = 1
  `).get(identifier);
  if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
    return res.status(401).json({ error: 'Usuario ou senha incorretos.' });
  }
  const token = createToken(user);
  res.cookie('session', token, { httpOnly: true, sameSite: 'strict', secure: isProd, maxAge: 10 * 60 * 60 * 1000 });
  audit(user, 'login', 'user', user.id);
  res.json({ user: publicUser(user), token });
});

app.post('/api/logout', requireAuth, (req, res) => {
  res.clearCookie('session');
  audit(req.user, 'logout', 'user', req.user.id);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  const user = db.prepare(`
    SELECT users.*, workshops.name AS workshop_name
    FROM users LEFT JOIN workshops ON workshops.id = users.workshop_id
    WHERE users.id = ?
  `).get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.get('/api/dashboard', requireAuth, (req, res) => {
  const filter = workshopFilter(req);
  const where = filter.workshopId ? 'WHERE workshop_id = ? AND voided_at IS NULL' : 'WHERE voided_at IS NULL';
  const params = filter.workshopId ? [filter.workshopId] : [];
  const services = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(labor_value),0) AS labor, COALESCE(SUM(commission_value),0) AS commission FROM service_records ${where}`).get(...params);
  const workshops = req.user.role === 'admin' ? db.prepare('SELECT COUNT(*) AS total FROM workshops WHERE active = 1').get().total : 1;
  const people = db.prepare(`SELECT COUNT(*) AS total FROM users ${filter.workshopId ? 'WHERE workshop_id = ? AND active = 1' : 'WHERE active = 1'}`).get(...params).total;
  const today = new Date().toISOString().slice(0, 10);
  const timeToday = db.prepare(`SELECT COUNT(*) AS total FROM time_entries ${filter.workshopId ? 'WHERE workshop_id = ? AND substr(created_at,1,10) = ?' : 'WHERE substr(created_at,1,10) = ?'}`)
    .get(...(filter.workshopId ? [filter.workshopId, today] : [today])).total;
  res.json({ services: services.total, labor: services.labor, commission: services.commission, workshops, people, timeToday });
});

app.get('/api/workshops', requireAuth, requireRole('admin'), (_req, res) => {
  const rows = db.prepare('SELECT * FROM workshops ORDER BY created_at DESC').all();
  res.json({ workshops: rows });
});

app.post('/api/workshops', requireAuth, requireRole('admin'), (req, res) => {
  const parsed = workshopSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dados da oficina invalidos.' });
  const id = uid();
  db.prepare('INSERT INTO workshops (id, name, document, phone, address, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(id, parsed.data.name, parsed.data.document, parsed.data.phone, parsed.data.address, nowIso());
  audit(req.user, 'create', 'workshop', id, parsed.data);
  res.status(201).json({ id });
});

app.get('/api/users', requireAuth, (req, res) => {
  const onlyMechanics = req.query.role === 'mechanic';
  let sql = 'SELECT id, workshop_id, name, email, role, commission_percent, active, created_at FROM users WHERE active = 1';
  const params = [];
  if (req.user.role !== 'admin') {
    sql += ' AND workshop_id = ?';
    params.push(req.user.workshopId);
  }
  if (onlyMechanics) sql += " AND role IN ('mechanic', 'owner')";
  sql += ' ORDER BY name';
  res.json({ users: db.prepare(sql).all(...params) });
});

app.post('/api/users', requireAuth, requireRole('admin', 'owner'), (req, res) => {
  const parsed = userSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dados do usuario invalidos. Senha minima: 8 caracteres.' });
  if (req.user.role === 'owner' && parsed.data.workshopId !== req.user.workshopId) {
    return res.status(403).json({ error: 'Dono so cadastra usuarios da propria oficina.' });
  }
  if (req.user.role === 'owner' && parsed.data.role !== 'mechanic') {
    return res.status(403).json({ error: 'Dono so pode cadastrar mecanicos.' });
  }
  const id = uid();
  try {
    db.prepare('INSERT INTO users (id, workshop_id, name, email, password_hash, role, commission_percent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)')
      .run(id, parsed.data.workshopId, parsed.data.name, parsed.data.email, createHash(parsed.data.password), parsed.data.role, parsed.data.commissionPercent, nowIso());
  } catch {
    return res.status(409).json({ error: 'Este e-mail ja esta cadastrado.' });
  }
  audit(req.user, 'create', 'user', id, { name: parsed.data.name, role: parsed.data.role, commissionPercent: parsed.data.commissionPercent });
  res.status(201).json({ id });
});

app.get('/api/services', requireAuth, (req, res) => {
  const params = [];
  let where = [];
  if (req.user.role !== 'admin') {
    where.push('sr.workshop_id = ?');
    params.push(req.user.workshopId);
  }
  where.push('sr.voided_at IS NULL');
  if (req.user.role === 'mechanic') {
    where.push('sr.mechanic_id = ?');
    params.push(req.user.id);
  }
  if (req.query.q) {
    where.push('(sr.plate LIKE ? OR sr.service_order LIKE ?)');
    params.push(`%${String(req.query.q).toUpperCase()}%`, `%${String(req.query.q)}%`);
  }
  const sql = `
    SELECT sr.*, u.name AS mechanic_name, w.name AS workshop_name
    FROM service_records sr
    JOIN users u ON u.id = sr.mechanic_id
    JOIN workshops w ON w.id = sr.workshop_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY sr.created_at DESC
    LIMIT 250
  `;
  res.json({ services: db.prepare(sql).all(...params) });
});

app.post('/api/services', requireAuth, (req, res) => {
  const parsed = serviceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Preencha placa, mecanico, valor e descricao.' });
  const mechanic = db.prepare('SELECT id, workshop_id, role, commission_percent FROM users WHERE id = ? AND active = 1').get(parsed.data.mechanicId);
  if (!mechanic || !['mechanic', 'owner'].includes(mechanic.role)) return res.status(400).json({ error: 'Mecanico invalido.' });
  if (req.user.role !== 'admin' && mechanic.workshop_id !== req.user.workshopId) return res.status(403).json({ error: 'Oficina incorreta.' });
  if (req.user.role === 'mechanic' && mechanic.id !== req.user.id) return res.status(403).json({ error: 'Mecanico so registra o proprio servico.' });
  const id = uid();
  const record = {
    id,
    workshopId: mechanic.workshop_id,
    plate: normalizePlate(parsed.data.plate),
    serviceOrder: parsed.data.serviceOrder || '',
    mechanicId: parsed.data.mechanicId,
    createdBy: req.user.id,
    laborValue: parsed.data.laborValue,
    commissionPercent: Number(mechanic.commission_percent || 0),
    commissionValue: Number((parsed.data.laborValue * Number(mechanic.commission_percent || 0) / 100).toFixed(2)),
    description: parsed.data.description,
    createdAt: nowIso()
  };
  db.prepare(`
    INSERT INTO service_records
    (id, workshop_id, plate, service_order, mechanic_id, created_by, labor_value, commission_percent, commission_value, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(record.id, record.workshopId, record.plate, record.serviceOrder, record.mechanicId, record.createdBy, record.laborValue, record.commissionPercent, record.commissionValue, record.description, record.createdAt, record.createdAt);
  audit(req.user, 'create', 'service', id, { plate: record.plate, commissionValue: record.commissionValue });
  res.status(201).json({ id });
});

app.get('/api/services/:id/pdf', requireAuth, (req, res) => {
  const row = db.prepare(`
    SELECT sr.*, u.name AS mechanic_name, w.name AS workshop_name, w.document, w.phone, w.address
    FROM service_records sr
    JOIN users u ON u.id = sr.mechanic_id
    JOIN workshops w ON w.id = sr.workshop_id
    WHERE sr.id = ? AND sr.voided_at IS NULL
  `).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Servico nao encontrado.' });
  if (req.user.role !== 'admin' && row.workshop_id !== req.user.workshopId) return res.status(403).json({ error: 'Acesso negado.' });
  if (req.user.role === 'mechanic' && row.mechanic_id !== req.user.id) return res.status(403).json({ error: 'Acesso negado.' });

  audit(req.user, 'export_pdf', 'service', row.id, { plate: row.plate });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="servico-${row.plate}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 42 });
  doc.pipe(res);
  doc.rect(0, 0, 595, 110).fill('#101820');
  doc.fillColor('#ffffff').fontSize(24).text(row.workshop_name, 42, 34);
  doc.fontSize(11).text([row.document, row.phone, row.address].filter(Boolean).join(' | '), 42, 68);
  doc.fillColor('#101820').fontSize(18).text('Comprovante de servico', 42, 138);
  doc.fontSize(11).fillColor('#667085').text(`Emitido em ${new Date().toLocaleString('pt-BR')}`, 42, 164);
  const items = [
    ['Placa da moto', row.plate],
    ['Ordem de servico', row.service_order || 'Nao informada'],
    ['Mecanico', row.mechanic_name],
    ['Mao de obra', Number(row.labor_value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })],
    ['Comissao do mecanico', `${Number(row.commission_value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} (${Number(row.commission_percent).toLocaleString('pt-BR')}%)`],
    ['Data do registro', new Date(row.created_at).toLocaleString('pt-BR')]
  ];
  let y = 205;
  for (const [label, value] of items) {
    doc.fillColor('#667085').fontSize(10).text(label.toUpperCase(), 42, y);
    doc.fillColor('#101820').fontSize(14).text(String(value), 42, y + 16);
    y += 56;
  }
  doc.fillColor('#667085').fontSize(10).text('DESCRICAO DO SERVICO', 42, y + 8);
  doc.roundedRect(42, y + 28, 511, 170, 8).stroke('#D0D5DD');
  doc.fillColor('#101820').fontSize(12).text(row.description, 58, y + 46, { width: 480, height: 135 });
  doc.fillColor('#667085').fontSize(9).text('Documento gerado pelo Oficina Pro. Historico protegido por login, auditoria e separacao por oficina.', 42, 775, { width: 511, align: 'center' });
  doc.end();
});

app.post('/api/services/:id/void', requireAuth, requireRole('admin', 'owner'), (req, res) => {
  const row = db.prepare('SELECT id, workshop_id, plate FROM service_records WHERE id = ? AND voided_at IS NULL').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Servico nao encontrado.' });
  if (req.user.role === 'owner' && row.workshop_id !== req.user.workshopId) return res.status(403).json({ error: 'Acesso negado.' });
  db.prepare('UPDATE service_records SET voided_at = ?, voided_by = ?, updated_at = ? WHERE id = ?')
    .run(nowIso(), req.user.id, nowIso(), row.id);
  audit(req.user, 'void', 'service', row.id, { plate: row.plate });
  res.json({ ok: true });
});

app.get('/api/reports/conference.pdf', requireAuth, requireRole('admin', 'owner'), (req, res) => {
  const range = reportRange(req.query);
  if (!range) return res.status(400).json({ error: 'Periodo invalido.' });
  const rows = fetchReportRows(req, range);
  audit(req.user, 'export_pdf', 'conference_report', null, {
    type: range.type,
    start: range.start,
    end: range.end,
    total: rows.length
  });
  buildConferencePdf(req, res, range, rows);
});

app.get('/api/time-entries', requireAuth, (req, res) => {
  const params = [];
  let where = [];
  if (req.user.role !== 'admin') {
    where.push('te.workshop_id = ?');
    params.push(req.user.workshopId);
  }
  if (req.user.role === 'mechanic') {
    where.push('te.user_id = ?');
    params.push(req.user.id);
  }
  const rows = db.prepare(`
    SELECT te.*, u.name AS user_name, w.name AS workshop_name
    FROM time_entries te
    JOIN users u ON u.id = te.user_id
    JOIN workshops w ON w.id = te.workshop_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY te.created_at DESC
    LIMIT 250
  `).all(...params);
  res.json({ entries: rows });
});

app.post('/api/time-entries', requireAuth, (req, res) => {
  const parsed = z.object({
    type: z.enum(['in', 'out']),
    note: z.string().trim().max(180).optional().default('')
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Tipo de ponto invalido.' });
  if (req.user.role === 'admin') return res.status(403).json({ error: 'Admin nao registra ponto.' });
  const id = uid();
  db.prepare('INSERT INTO time_entries (id, workshop_id, user_id, type, note, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, req.user.workshopId, req.user.id, parsed.data.type, parsed.data.note, nowIso());
  audit(req.user, parsed.data.type === 'in' ? 'clock_in' : 'clock_out', 'time_entry', id);
  res.status(201).json({ id });
});

app.get('/api/audit', requireAuth, requireRole('admin', 'owner'), (req, res) => {
  const params = [];
  let where = '';
  if (req.user.role === 'owner') {
    where = 'WHERE al.workshop_id = ?';
    params.push(req.user.workshopId);
  }
  const rows = db.prepare(`
    SELECT al.*, u.name AS user_name, w.name AS workshop_name
    FROM audit_logs al
    LEFT JOIN users u ON u.id = al.user_id
    LEFT JOIN workshops w ON w.id = al.workshop_id
    ${where}
    ORDER BY al.created_at DESC
    LIMIT 300
  `).all(...params);
  res.json({ logs: rows });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno. Tente novamente.' });
});

export { app };

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Oficina Pro rodando em http://localhost:${PORT}`);
  });
}
