/* Kho Áo Dài — Cloudflare Worker: API /api/* + phục vụ PWA tĩnh (binding ASSETS).
   Dữ liệu: D1 (binding DB). Ảnh: R2 (binding IMAGES) nếu có, không thì lưu D1. */
import { ICONS } from './icons.js';

// Chuẩn hoá tên/màu để so khớp trùng: bỏ dấu, đ->d, thường hoá, gộp khoảng trắng.
// (lower() của SQLite chỉ xử lý ASCII nên "Áo" và "áo" không khớp nhau nếu so trong SQL.)
export function normalizeName(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     username TEXT NOT NULL UNIQUE,
     display_name TEXT NOT NULL DEFAULT '',
     role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
     pass_hash TEXT NOT NULL, salt TEXT NOT NULL, iterations INTEGER NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id),
     expires_at TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS images (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     storage TEXT NOT NULL DEFAULT 'd1',
     r2_key TEXT, mime TEXT NOT NULL DEFAULT 'image/jpeg',
     data BLOB,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS products (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     code TEXT NOT NULL UNIQUE,
     model_no INTEGER NOT NULL,
     name TEXT NOT NULL,
     color_name TEXT NOT NULL DEFAULT '',
     color_hex TEXT NOT NULL DEFAULT '#c9a0b4',
     size TEXT NOT NULL DEFAULT 'M',
     quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
     cost_price INTEGER NOT NULL DEFAULT 0,
     sale_price INTEGER NOT NULL DEFAULT 0,
     shelf INTEGER, tier INTEGER, slot INTEGER,
     image_id INTEGER REFERENCES images(id),
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     last_import_at TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS movements (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id),
     code TEXT NOT NULL,
     type TEXT NOT NULL CHECK (type IN ('import','sale','return','adjust','undo_sale')),
     qty_delta INTEGER NOT NULL,
     qty_after INTEGER NOT NULL,
     unit_cost INTEGER NOT NULL DEFAULT 0,
     unit_price INTEGER NOT NULL DEFAULT 0,
     user_id INTEGER, username TEXT NOT NULL DEFAULT '',
     note TEXT NOT NULL DEFAULT '',
     group_id TEXT NOT NULL DEFAULT '',
     undone INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS reservations (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id),
     code TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0),
     customer_name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
     deposit INTEGER NOT NULL DEFAULT 0, pickup_date TEXT,
     status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','cancelled')),
     note TEXT NOT NULL DEFAULT '', user_id INTEGER, username TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status, pickup_date)`,
  `CREATE TABLE IF NOT EXISTS rental_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color_name TEXT NOT NULL DEFAULT '',
     color_hex TEXT NOT NULL DEFAULT '#c9a0b4', size TEXT NOT NULL DEFAULT 'M',
     cost_price INTEGER NOT NULL DEFAULT 0, sale_price INTEGER NOT NULL DEFAULT 0,
     rent_price INTEGER NOT NULL DEFAULT 0, deposit_default INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'ready'
       CHECK (status IN ('ready','rented','washing','repair','for_sale','sold')),
     rent_count INTEGER NOT NULL DEFAULT 0, rent_revenue INTEGER NOT NULL DEFAULT 0,
     sold_price INTEGER, image_id INTEGER REFERENCES images(id),
     shelf INTEGER, tier INTEGER, slot INTEGER,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS rentals (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES rental_items(id), code TEXT NOT NULL,
     customer_name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
     start_date TEXT, due_date TEXT, return_date TEXT,
     rent_fee INTEGER NOT NULL DEFAULT 0, deposit INTEGER NOT NULL DEFAULT 0,
     late_fee INTEGER NOT NULL DEFAULT 0, damage_fee INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','returned','cancelled')),
     note TEXT NOT NULL DEFAULT '', user_id INTEGER, username TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE INDEX IF NOT EXISTS idx_rentals_status ON rentals(status, due_date)`,
  `CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_products_name ON products(name, color_name, size)`,
  `CREATE INDEX IF NOT EXISTS idx_movements_created ON movements(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_movements_product ON movements(product_id, created_at)`,
];

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  schemaReady = true;
}

/* ---------- tiện ích ---------- */
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
const err = (message, status = 400) => json({ error: message }, status);

const enc = new TextEncoder();
function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
async function hashPassword(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(saltHex), iterations, hash: 'SHA-256' }, key, 256);
  return toHex(bits);
}
function randomHex(bytes) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const PBKDF2_ITERATIONS = 100000;

async function createSession(db, userId) {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const expires = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, userId, expires).run();
  return token;
}
function sessionCookie(token) {
  return `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${90 * 24 * 3600}`;
}
async function currentUser(db, request) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)session=([0-9a-f]+)/);
  if (!m) return null;
  const tokenHash = await sha256Hex(m[1]);
  const row = await db.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.active, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`)
    .bind(tokenHash).first();
  if (!row || !row.active || new Date(row.expires_at) < new Date()) return null;
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

function locationCode(p) {
  if (p.shelf == null || p.tier == null || p.slot == null) return '';
  return `K${String(p.shelf).padStart(2, '0')}-T${p.tier}-O${String(p.slot).padStart(2, '0')}`;
}
function serializeProduct(p, role) {
  const out = {
    id: p.id, code: p.code, modelNo: p.model_no, name: p.name,
    colorName: p.color_name, colorHex: p.color_hex, size: p.size,
    quantity: p.quantity, reservedQty: p.reserved_qty || 0,
    availableQty: p.quantity - (p.reserved_qty || 0), salePrice: p.sale_price,
    shelf: p.shelf, tier: p.tier, slot: p.slot, location: locationCode(p),
    imageId: p.image_id, createdAt: p.created_at, lastImportAt: p.last_import_at,
  };
  if (role === 'owner') out.costPrice = p.cost_price; // nhân viên không nhận giá mua từ API
  return out;
}
const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D');
function colorCode(colorName) {
  const words = stripAccents(colorName).toUpperCase().replace(/[^A-Z ]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'XX';
  if (words.length === 1) return words[0].slice(0, 2).padEnd(2, 'X');
  return (words[0][0] + words[words.length - 1][0]).padEnd(2, 'X');
}
async function nextModelNo(db) {
  const row = await db.prepare("SELECT value FROM counters WHERE key = 'model_no'").first();
  const next = (row ? row.value : 100) + 1;
  await db.prepare(
    "INSERT INTO counters (key, value) VALUES ('model_no', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(next).run();
  return next;
}
const groupId = () => Date.now().toString(36) + randomHex(4);

/* ---------- ảnh ---------- */
async function storeImage(env, dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('Ảnh không hợp lệ');
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length > 2 * 1024 * 1024) throw new Error('Ảnh quá lớn, hãy chụp lại gần hơn');
  if (env.IMAGES) {
    const key = `img/${Date.now()}-${randomHex(6)}.jpg`;
    await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: m[1] } });
    const r = await env.DB.prepare("INSERT INTO images (storage, r2_key, mime) VALUES ('r2', ?, ?)")
      .bind(key, m[1]).run();
    return r.meta.last_row_id;
  }
  const r = await env.DB.prepare("INSERT INTO images (storage, mime, data) VALUES ('d1', ?, ?)")
    .bind(m[1], bytes).run();
  return r.meta.last_row_id;
}

/* ---------- API ---------- */
async function handleApi(request, env, url) {
  const db = env.DB;
  await ensureSchema(db);
  const path = url.pathname;
  const method = request.method;
  const body = method === 'POST' || method === 'PUT'
    ? await request.json().catch(() => ({})) : {};

  if (path === '/api/status' && method === 'GET') {
    const count = await db.prepare('SELECT COUNT(*) AS c FROM users').first();
    const user = await currentUser(db, request);
    return json({ setupRequired: count.c === 0, user, imageStorage: env.IMAGES ? 'r2' : 'd1' });
  }

  if (path === '/api/setup' && method === 'POST') {
    const count = await db.prepare('SELECT COUNT(*) AS c FROM users').first();
    if (count.c > 0) return err('App đã được thiết lập rồi', 409);
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (username.length < 3) return err('Tên đăng nhập cần ít nhất 3 ký tự');
    if (password.length < 6) return err('Mật khẩu cần ít nhất 6 ký tự');
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
    const r = await db.prepare(
      "INSERT INTO users (username, display_name, role, pass_hash, salt, iterations) VALUES (?, ?, 'owner', ?, ?, ?)")
      .bind(username, String(body.displayName || username), hash, salt, PBKDF2_ITERATIONS).run();
    const token = await createSession(db, r.meta.last_row_id);
    return json({ user: { id: r.meta.last_row_id, username, displayName: body.displayName || username, role: 'owner' } },
      201, { 'set-cookie': sessionCookie(token) });
  }

  if (path === '/api/login' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const row = await db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').bind(username).first();
    if (!row) return err('Sai tên đăng nhập hoặc mật khẩu', 401);
    const hash = await hashPassword(String(body.password || ''), row.salt, row.iterations);
    if (!safeEqual(hash, row.pass_hash)) return err('Sai tên đăng nhập hoặc mật khẩu', 401);
    const token = await createSession(db, row.id);
    return json({ user: { id: row.id, username: row.username, displayName: row.display_name, role: row.role } },
      200, { 'set-cookie': sessionCookie(token) });
  }

  const user = await currentUser(db, request);
  if (!user) return err('Chưa đăng nhập', 401);
  const isOwner = user.role === 'owner';

  if (path === '/api/logout' && method === 'POST') {
    const cookie = request.headers.get('cookie') || '';
    const m = cookie.match(/(?:^|;\s*)session=([0-9a-f]+)/);
    if (m) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(m[1])).run();
    return json({ ok: true }, 200, { 'set-cookie': 'session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
  }
  if (path === '/api/me' && method === 'GET') return json({ user });

  /* --- tài khoản (chủ shop) --- */
  if (path === '/api/users' && method === 'GET') {
    if (!isOwner) return err('Chỉ chủ shop mới xem được', 403);
    const { results } = await db.prepare(
      'SELECT id, username, display_name, role, active, created_at FROM users ORDER BY id').all();
    return json({ users: results });
  }
  if (path === '/api/users' && method === 'POST') {
    if (!isOwner) return err('Chỉ chủ shop mới tạo tài khoản', 403);
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = body.role === 'owner' ? 'owner' : 'staff';
    if (username.length < 3) return err('Tên đăng nhập cần ít nhất 3 ký tự');
    if (password.length < 6) return err('Mật khẩu cần ít nhất 6 ký tự');
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
    try {
      const r = await db.prepare(
        'INSERT INTO users (username, display_name, role, pass_hash, salt, iterations) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(username, String(body.displayName || username), role, hash, salt, PBKDF2_ITERATIONS).run();
      return json({ id: r.meta.last_row_id }, 201);
    } catch { return err('Tên đăng nhập đã tồn tại', 409); }
  }
  const userAction = path.match(/^\/api\/users\/(\d+)\/(password|active)$/);
  if (userAction && method === 'POST') {
    if (!isOwner) return err('Chỉ chủ shop mới sửa tài khoản', 403);
    const id = +userAction[1];
    if (userAction[2] === 'password') {
      const password = String(body.password || '');
      if (password.length < 6) return err('Mật khẩu cần ít nhất 6 ký tự');
      const salt = randomHex(16);
      const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
      await db.prepare('UPDATE users SET pass_hash = ?, salt = ?, iterations = ? WHERE id = ?')
        .bind(hash, salt, PBKDF2_ITERATIONS, id).run();
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    } else {
      if (id === user.id) return err('Không tự khóa tài khoản của mình');
      await db.prepare('UPDATE users SET active = ? WHERE id = ?').bind(body.active ? 1 : 0, id).run();
      if (!body.active) await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    }
    return json({ ok: true });
  }

  /* --- sản phẩm / kho --- */
  if (path === '/api/products' && method === 'GET') {
    const { results } = await db.prepare(
      `SELECT p.*, COALESCE((SELECT SUM(qty) FROM reservations r
         WHERE r.product_id = p.id AND r.status = 'active'), 0) AS reserved_qty
       FROM products p ORDER BY p.model_no DESC, p.size`).all();
    return json({ products: results.map((p) => serializeProduct(p, user.role)) });
  }
  const productMatch = path.match(/^\/api\/products\/(\d+)$/);
  if (productMatch && method === 'PUT') {
    const id = +productMatch[1];
    const p = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
    if (!p) return err('Không tìm thấy sản phẩm', 404);
    const name = String(body.name ?? p.name).trim() || p.name;
    const colorName = String(body.colorName ?? p.color_name).trim();
    const colorHex = /^#[0-9a-f]{6}$/i.test(body.colorHex || '') ? body.colorHex : p.color_hex;
    const numOr = (v, fallback) => (v === undefined || v === '' || Number.isNaN(+v) ? fallback : Math.round(+v));
    const salePrice = Math.max(0, numOr(body.salePrice, p.sale_price));
    const costPrice = isOwner ? Math.max(0, numOr(body.costPrice, p.cost_price)) : p.cost_price;
    const shelf = body.shelf === null || body.shelf === '' ? null : numOr(body.shelf, p.shelf);
    const tier = body.tier === null || body.tier === '' ? null : numOr(body.tier, p.tier);
    const slot = body.slot === null || body.slot === '' ? null : numOr(body.slot, p.slot);
    await db.prepare(
      `UPDATE products SET name=?, color_name=?, color_hex=?, sale_price=?, cost_price=?,
       shelf=?, tier=?, slot=?, updated_at=datetime('now') WHERE id=?`)
      .bind(name, colorName, colorHex, salePrice, costPrice, shelf, tier, slot, id).run();
    // Đổi tên/màu/ảnh áp dụng cho mọi size cùng mẫu+màu cũ
    if (body.applyToModel) {
      await db.prepare(
        `UPDATE products SET name=?, color_name=?, color_hex=?, sale_price=?,
         cost_price=CASE WHEN ? THEN ? ELSE cost_price END, shelf=?, tier=?, slot=?,
         updated_at=datetime('now') WHERE model_no=? AND color_name=?`)
        .bind(name, colorName, colorHex, salePrice, isOwner ? 1 : 0, costPrice, shelf, tier, slot,
          p.model_no, p.color_name).run();
    }
    const updated = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
    return json({ product: serializeProduct(updated, user.role) });
  }
  const adjustMatch = path.match(/^\/api\/products\/(\d+)\/adjust$/);
  if (adjustMatch && method === 'POST') {
    if (!isOwner) return err('Chỉ chủ shop mới điều chỉnh tồn', 403);
    const id = +adjustMatch[1];
    const delta = Math.round(+body.delta || 0);
    if (!delta) return err('Số lượng điều chỉnh phải khác 0');
    const p = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
    if (!p) return err('Không tìm thấy sản phẩm', 404);
    try {
      await db.batch([
        db.prepare("UPDATE products SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?")
          .bind(delta, id),
        db.prepare(
          `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
           VALUES (?, ?, 'adjust', ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, p.code, delta, p.quantity + delta, p.cost_price, p.sale_price,
            user.id, user.username, String(body.note || 'Điều chỉnh tồn'), groupId()),
      ]);
    } catch { return err('Tồn kho không đủ để trừ'); }
    return json({ ok: true, quantity: p.quantity + delta });
  }
  const imageMatch = path.match(/^\/api\/products\/(\d+)\/image$/);
  if (imageMatch && method === 'POST') {
    const id = +imageMatch[1];
    const p = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
    if (!p) return err('Không tìm thấy sản phẩm', 404);
    let imageId = null;
    if (body.imageDataUrl) {
      try { imageId = await storeImage(env, body.imageDataUrl); }
      catch (e) { return err(e.message); }
    }
    await db.prepare(
      "UPDATE products SET image_id = ?, updated_at = datetime('now') WHERE model_no = ? AND color_name = ?")
      .bind(imageId, p.model_no, p.color_name).run();
    return json({ ok: true, imageId });
  }

  if (path === '/api/images' && method === 'POST') {
    try {
      const id = await storeImage(env, body.imageDataUrl);
      return json({ id }, 201);
    } catch (e) { return err(e.message); }
  }
  const imgMatch = path.match(/^\/api\/images\/(\d+)$/);
  if (imgMatch && method === 'GET') {
    const img = await db.prepare('SELECT * FROM images WHERE id = ?').bind(+imgMatch[1]).first();
    if (!img) return err('Không tìm thấy ảnh', 404);
    const headers = {
      'content-type': img.mime,
      'cache-control': 'private, max-age=86400',
    };
    if (img.storage === 'r2' && env.IMAGES && img.r2_key) {
      const obj = await env.IMAGES.get(img.r2_key);
      if (!obj) return err('Ảnh đã bị xóa khỏi R2', 404);
      return new Response(obj.body, { headers });
    }
    if (img.data) return new Response(img.data, { headers });
    return err('Ảnh không còn dữ liệu', 404);
  }

  /* --- nhập hàng (chỉ lưu khi người dùng đã duyệt ở giao diện) --- */
  if (path === '/api/import' && method === 'POST') {
    const name = String(body.name || '').trim();
    const colorName = String(body.colorName || '').trim();
    const colorHex = /^#[0-9a-f]{6}$/i.test(body.colorHex || '') ? body.colorHex : '#c9a0b4';
    const sizes = Array.isArray(body.sizes) ? body.sizes
      .map((s) => ({ size: String(s.size || '').toUpperCase().trim(), qty: Math.round(+s.qty || 0) }))
      .filter((s) => s.size && s.qty > 0) : [];
    if (!name) return err('Thiếu tên mẫu');
    if (!colorName) return err('Thiếu màu vải');
    if (!sizes.length) return err('Thiếu size và số lượng');
    const salePrice = Math.max(0, Math.round(+body.salePrice || 0));
    const costPrice = isOwner ? Math.max(0, Math.round(+body.costPrice || 0)) : 0;
    const shelf = body.shelf == null || body.shelf === '' ? null : Math.round(+body.shelf);
    const tier = body.tier == null || body.tier === '' ? null : Math.round(+body.tier);
    const slot = body.slot == null || body.slot === '' ? null : Math.round(+body.slot);
    let imageId = body.imageId ? +body.imageId : null;
    if (!imageId && body.imageDataUrl) {
      try { imageId = await storeImage(env, body.imageDataUrl); }
      catch (e) { return err(e.message); }
    }
    // Nếu mẫu+màu đã có (so khớp bỏ dấu/hoa-thường), nhập thêm vào mã cũ,
    // giữ nguyên mã QR đã in. Trùng tên khác màu: giữ chung số mẫu, tạo mã màu mới.
    const all = await db.prepare('SELECT * FROM products ORDER BY size').all();
    const sameName = all.results.filter((p) => normalizeName(p.name) === normalizeName(name));
    const existing = sameName.filter((p) => normalizeName(p.color_name) === normalizeName(colorName));
    const bySize = new Map(existing.map((p) => [p.size, p]));
    const modelNo = sameName.length ? sameName[0].model_no : await nextModelNo(db);
    const gid = groupId();
    const created = [];
    const stmts = [];
    for (const s of sizes) {
      const old = bySize.get(s.size);
      if (old) {
        stmts.push(db.prepare(
          `UPDATE products SET quantity = quantity + ?, cost_price = CASE WHEN ? > 0 THEN ? ELSE cost_price END,
           sale_price = CASE WHEN ? > 0 THEN ? ELSE sale_price END,
           shelf = COALESCE(?, shelf), tier = COALESCE(?, tier), slot = COALESCE(?, slot),
           image_id = COALESCE(?, image_id), color_hex = ?, last_import_at = datetime('now'),
           updated_at = datetime('now') WHERE id = ?`)
          .bind(s.qty, costPrice, costPrice, salePrice, salePrice, shelf, tier, slot, imageId, colorHex, old.id));
        stmts.push(db.prepare(
          `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
           VALUES (?, ?, 'import', ?, ?, ?, ?, ?, ?, 'Nhập hàng', ?)`)
          .bind(old.id, old.code, s.qty, old.quantity + s.qty,
            costPrice || old.cost_price, salePrice || old.sale_price, user.id, user.username, gid));
        created.push({ code: old.code, size: s.size, qty: s.qty, existed: true });
      } else {
        const code = `AD${modelNo}-${colorCode(colorName)}-${s.size}`;
        stmts.push(db.prepare(
          `INSERT INTO products (code, model_no, name, color_name, color_hex, size, quantity,
             cost_price, sale_price, shelf, tier, slot, image_id, last_import_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
          .bind(code, modelNo, name, colorName, colorHex, s.size, s.qty,
            costPrice, salePrice, shelf, tier, slot, imageId));
        stmts.push(db.prepare(
          `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
           SELECT id, code, 'import', ?, ?, ?, ?, ?, ?, 'Nhập hàng', ? FROM products WHERE code = ?`)
          .bind(s.qty, s.qty, costPrice, salePrice, user.id, user.username, gid, code));
        created.push({ code, size: s.size, qty: s.qty, existed: false });
      }
    }
    await db.batch(stmts);
    const codes = created.map((c) => c.code);
    const rows = await db.prepare(
      `SELECT * FROM products WHERE code IN (${codes.map(() => '?').join(',')})`).bind(...codes).all();
    return json({
      ok: true, modelNo, groupId: gid,
      mergedIntoExisting: existing.length > 0,
      sameNameOtherColors: [...new Set(sameName.filter((p) => !existing.includes(p)).map((p) => p.color_name))],
      products: rows.results.map((p) => serializeProduct(p, user.role)),
      totalQty: sizes.reduce((a, s) => a + s.qty, 0),
    }, 201);
  }

  /* --- bán hàng: xác nhận mới trừ tồn, trừ nguyên tử, không bán âm --- */
  if (path === '/api/sell' && method === 'POST') {
    const items = Array.isArray(body.items) ? body.items
      .map((i) => ({ code: String(i.code || '').trim().toUpperCase(), qty: Math.round(+i.qty || 0) }))
      .filter((i) => i.code && i.qty > 0) : [];
    if (!items.length) return err('Giỏ bán đang trống');
    const merged = new Map();
    for (const i of items) merged.set(i.code, (merged.get(i.code) || 0) + i.qty);
    const codes = [...merged.keys()];
    const rows = await db.prepare(
      `SELECT * FROM products WHERE code IN (${codes.map(() => '?').join(',')})`).bind(...codes).all();
    const byCode = new Map(rows.results.map((p) => [p.code, p]));
    for (const [code, qty] of merged) {
      const p = byCode.get(code);
      if (!p) return err(`Không tìm thấy mã ${code}`, 404);
      const held = await db.prepare(
        "SELECT COALESCE(SUM(qty),0) AS q FROM reservations WHERE product_id = ? AND status = 'active'")
        .bind(p.id).first();
      const available = p.quantity - (held ? held.q : 0);
      if (available < qty) return err(
        `${code} còn ${p.quantity} chiếc nhưng ${held ? held.q : 0} chiếc đang giữ cho khách đặt, chỉ bán được ${Math.max(0, available)}`);
    }
    const gid = groupId();
    const stmts = [];
    let revenue = 0, profit = 0;
    for (const [code, qty] of merged) {
      const p = byCode.get(code);
      revenue += qty * p.sale_price;
      profit += qty * (p.sale_price - p.cost_price);
      stmts.push(db.prepare(
        "UPDATE products SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?")
        .bind(qty, p.id));
      stmts.push(db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'sale', ?, ?, ?, ?, ?, ?, 'Bán hàng', ?)`)
        .bind(p.id, code, -qty, p.quantity - qty, p.cost_price, p.sale_price, user.id, user.username, gid));
    }
    try {
      await db.batch(stmts); // CHECK(quantity>=0) chặn bán âm, batch tự rollback
    } catch {
      return err('Tồn kho vừa thay đổi, không đủ hàng để bán. Hãy tải lại kho.');
    }
    const out = { ok: true, groupId: gid, revenue };
    if (isOwner) out.profit = profit;
    return json(out);
  }

  if (path === '/api/sell/undo' && method === 'POST') {
    const last = await db.prepare(
      `SELECT group_id, user_id FROM movements
       WHERE type = 'sale' AND undone = 0 ${isOwner ? '' : 'AND user_id = ?'}
       ORDER BY id DESC LIMIT 1`)
      .bind(...(isOwner ? [] : [user.id])).first();
    if (!last) return err('Không có giao dịch bán nào để hoàn tác');
    const { results: lines } = await db.prepare(
      "SELECT * FROM movements WHERE group_id = ? AND type = 'sale' AND undone = 0")
      .bind(last.group_id).all();
    const gid = groupId();
    const stmts = [];
    for (const line of lines) {
      const p = await db.prepare('SELECT * FROM products WHERE id = ?').bind(line.product_id).first();
      const restore = -line.qty_delta;
      stmts.push(db.prepare(
        "UPDATE products SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?")
        .bind(restore, line.product_id));
      stmts.push(db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'undo_sale', ?, ?, ?, ?, ?, ?, 'Hoàn tác bán', ?)`)
        .bind(line.product_id, line.code, restore, (p ? p.quantity : 0) + restore,
          line.unit_cost, line.unit_price, user.id, user.username, gid));
    }
    stmts.push(db.prepare("UPDATE movements SET undone = 1 WHERE group_id = ? AND type = 'sale'")
      .bind(last.group_id));
    await db.batch(stmts);
    return json({ ok: true, restored: lines.map((l) => ({ code: l.code, qty: -l.qty_delta })) });
  }

  if (path === '/api/return' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const qty = Math.round(+body.qty || 0);
    if (!code || qty <= 0) return err('Thiếu mã hoặc số lượng trả');
    const p = await db.prepare('SELECT * FROM products WHERE code = ?').bind(code).first();
    if (!p) return err(`Không tìm thấy mã ${code}`, 404);
    await db.batch([
      db.prepare("UPDATE products SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?")
        .bind(qty, p.id),
      db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(p.id, code, qty, p.quantity + qty, p.cost_price, p.sale_price,
          user.id, user.username, String(body.note || 'Khách trả hàng'), groupId()),
    ]);
    return json({ ok: true, quantity: p.quantity + qty });
  }


  /* --- khách đặt giữ hàng + tiền cọc --- */
  if (path === '/api/reservations' && method === 'GET') {
    const { results } = await db.prepare(
      `SELECT r.*, p.name, p.color_name, p.size, p.sale_price
       FROM reservations r JOIN products p ON p.id = r.product_id
       ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, r.pickup_date, r.id DESC
       LIMIT 100`).all();
    return json({ reservations: results.map((r) => ({
      id: r.id, code: r.code, name: r.name, colorName: r.color_name, size: r.size,
      qty: r.qty, customerName: r.customer_name, phone: r.phone, deposit: r.deposit,
      pickupDate: r.pickup_date, status: r.status, note: r.note,
      salePrice: r.sale_price, username: r.username, createdAt: r.created_at,
    })) });
  }
  if (path === '/api/reservations' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const qty = Math.round(+body.qty || 0);
    const customerName = String(body.customerName || '').trim();
    if (!code || qty <= 0) return err('Thiếu mã sản phẩm hoặc số lượng giữ');
    if (!customerName) return err('Thiếu tên khách đặt giữ');
    const p = await db.prepare('SELECT * FROM products WHERE code = ?').bind(code).first();
    if (!p) return err(`Không tìm thấy mã ${code}`, 404);
    const held = await db.prepare(
      "SELECT COALESCE(SUM(qty),0) AS q FROM reservations WHERE product_id = ? AND status = 'active'")
      .bind(p.id).first();
    const available = p.quantity - (held ? held.q : 0);
    if (available < qty) return err(`${code} chỉ còn ${Math.max(0, available)} chiếc chưa có khách giữ`);
    const r = await db.prepare(
      `INSERT INTO reservations (product_id, code, qty, customer_name, phone, deposit,
         pickup_date, note, user_id, username) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(p.id, code, qty, customerName, String(body.phone || '').trim(),
        Math.max(0, Math.round(+body.deposit || 0)),
        body.pickupDate ? String(body.pickupDate) : null,
        String(body.note || ''), user.id, user.username).run();
    return json({ ok: true, id: r.meta ? r.meta.last_row_id : null }, 201);
  }
  const resMatch = path.match(/^\/api\/reservations\/(\d+)\/(complete|cancel)$/);
  if (resMatch && method === 'POST') {
    const id = +resMatch[1];
    const r = await db.prepare('SELECT * FROM reservations WHERE id = ?').bind(id).first();
    if (!r) return err('Không tìm thấy phiếu giữ hàng', 404);
    if (r.status !== 'active') return err('Phiếu giữ hàng này đã đóng');
    if (resMatch[2] === 'cancel') {
      await db.prepare(
        "UPDATE reservations SET status = 'cancelled', closed_at = datetime('now') WHERE id = ?")
        .bind(id).run();
      return json({ ok: true, status: 'cancelled' });
    }
    const p = await db.prepare('SELECT * FROM products WHERE id = ?').bind(r.product_id).first();
    if (!p || p.quantity < r.qty) return err('Tồn kho không đủ để giao hàng đã giữ');
    const total = r.qty * p.sale_price;
    await db.batch([
      db.prepare("UPDATE products SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?")
        .bind(r.qty, p.id),
      db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'sale', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(p.id, r.code, -r.qty, p.quantity - r.qty, p.cost_price, p.sale_price,
          user.id, user.username, `Khách ${r.customer_name} lấy hàng đặt giữ, cọc ${r.deposit}`, groupId()),
      db.prepare("UPDATE reservations SET status = 'done', closed_at = datetime('now') WHERE id = ?")
        .bind(id),
    ]);
    return json({ ok: true, status: 'done', total, deposit: r.deposit, remaining: total - r.deposit });
  }

  /* --- đổi size/mẫu cho khách --- */
  if (path === '/api/exchange' && method === 'POST') {
    const returnCode = String(body.returnCode || '').trim().toUpperCase();
    const takeCode = String(body.takeCode || '').trim().toUpperCase();
    const qty = Math.round(+body.qty || 0);
    if (!returnCode || !takeCode || qty <= 0) return err('Thiếu mã trả, mã lấy hoặc số lượng');
    if (returnCode === takeCode) return err('Mã trả và mã lấy đang trùng nhau');
    const oldP = await db.prepare('SELECT * FROM products WHERE code = ?').bind(returnCode).first();
    const newP = await db.prepare('SELECT * FROM products WHERE code = ?').bind(takeCode).first();
    if (!oldP) return err(`Không tìm thấy mã trả ${returnCode}`, 404);
    if (!newP) return err(`Không tìm thấy mã lấy ${takeCode}`, 404);
    const held = await db.prepare(
      "SELECT COALESCE(SUM(qty),0) AS q FROM reservations WHERE product_id = ? AND status = 'active'")
      .bind(newP.id).first();
    if (newP.quantity - (held ? held.q : 0) < qty) return err(`${takeCode} không đủ hàng chưa giữ để đổi`);
    const gid = groupId();
    await db.batch([
      db.prepare("UPDATE products SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?")
        .bind(qty, oldP.id),
      db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'return', ?, ?, ?, ?, ?, ?, 'Khách đổi size/mẫu — trả lại', ?)`)
        .bind(oldP.id, returnCode, qty, oldP.quantity + qty, oldP.cost_price, oldP.sale_price,
          user.id, user.username, gid),
      db.prepare("UPDATE products SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?")
        .bind(qty, newP.id),
      db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'sale', ?, ?, ?, ?, ?, ?, 'Khách đổi size/mẫu — lấy mới', ?)`)
        .bind(newP.id, takeCode, -qty, newP.quantity - qty, newP.cost_price, newP.sale_price,
          user.id, user.username, gid),
    ]);
    return json({ ok: true, diff: qty * (newP.sale_price - oldP.sale_price) });
  }


  /* --- cho thuê + vòng đời thuê rồi bán --- */
  const serializeRentalItem = (r) => ({
    id: r.id, code: r.code, name: r.name, colorName: r.color_name, colorHex: r.color_hex,
    size: r.size, salePrice: r.sale_price, rentPrice: r.rent_price,
    depositDefault: r.deposit_default, status: r.status, rentCount: r.rent_count,
    rentRevenue: r.rent_revenue, soldPrice: r.sold_price, imageId: r.image_id,
    shelf: r.shelf, tier: r.tier, slot: r.slot,
    suggestSell: r.status === 'ready' && r.rent_count >= 3,
    suggestedSalePrice: Math.round(r.sale_price * (r.rent_count >= 3 ? 0.65 : r.rent_count >= 1 ? 0.8 : 1) / 1000) * 1000,
    ...(isOwner ? { costPrice: r.cost_price,
      lifetimeProfit: r.rent_revenue + (r.sold_price || 0) - r.cost_price } : {}),
  });
  if (path === '/api/rental/items' && method === 'GET') {
    const { results } = await db.prepare(
      'SELECT * FROM rental_items ORDER BY status, id DESC').all();
    const { results: active } = await db.prepare(
      `SELECT r.*, i.name, i.color_name, i.size FROM rentals r
       JOIN rental_items i ON i.id = r.item_id
       WHERE r.status = 'active' ORDER BY r.due_date, r.id`).all();
    return json({
      items: results.map(serializeRentalItem),
      activeRentals: active.map((r) => ({
        id: r.id, code: r.code, name: r.name, colorName: r.color_name, size: r.size,
        customerName: r.customer_name, phone: r.phone, startDate: r.start_date,
        dueDate: r.due_date, rentFee: r.rent_fee, deposit: r.deposit, note: r.note,
      })),
    });
  }
  if (path === '/api/rental/items' && method === 'POST') {
    const name = String(body.name || '').trim();
    const qty = Math.min(50, Math.max(1, Math.round(+body.qty || 1)));
    if (!name) return err('Thiếu tên mẫu cho thuê');
    const counter = await db.prepare(
      "INSERT INTO counters (key, value) VALUES ('rental_no', 100) ON CONFLICT(key) DO NOTHING").run();
    const items = [];
    for (let i = 0; i < qty; i++) {
      const row = await db.prepare(
        "UPDATE counters SET value = value + 1 WHERE key = 'rental_no' RETURNING value").first();
      const no = row ? row.value : 101 + i;
      const code = `TH${no}-${String(body.size || 'M').toUpperCase()}`;
      await db.prepare(
        `INSERT INTO rental_items (code, name, color_name, color_hex, size, cost_price,
           sale_price, rent_price, deposit_default, shelf, tier, slot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(code, name, String(body.colorName || '').trim(),
          /^#[0-9a-f]{6}$/i.test(body.colorHex || '') ? body.colorHex : '#c9a0b4',
          String(body.size || 'M').toUpperCase(),
          isOwner ? Math.max(0, Math.round(+body.costPrice || 0)) : 0,
          Math.max(0, Math.round(+body.salePrice || 0)),
          Math.max(0, Math.round(+body.rentPrice || 0)),
          Math.max(0, Math.round(+body.depositDefault || 0)),
          body.shelf == null || body.shelf === '' ? null : Math.round(+body.shelf),
          body.tier == null || body.tier === '' ? null : Math.round(+body.tier),
          body.slot == null || body.slot === '' ? null : Math.round(+body.slot)).run();
      items.push(code);
    }
    return json({ ok: true, codes: items }, 201);
  }
  if (path === '/api/rental/from-stock' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const qty = Math.max(1, Math.round(+body.qty || 1));
    const p = await db.prepare('SELECT * FROM products WHERE code = ?').bind(code).first();
    if (!p) return err(`Không tìm thấy mã ${code}`, 404);
    const held = await db.prepare(
      "SELECT COALESCE(SUM(qty),0) AS q FROM reservations WHERE product_id = ? AND status = 'active'")
      .bind(p.id).first();
    if (p.quantity - (held ? held.q : 0) < qty) return err('Kho bán không đủ hàng chưa giữ để chuyển sang thuê');
    await db.prepare(
      "INSERT INTO counters (key, value) VALUES ('rental_no', 100) ON CONFLICT(key) DO NOTHING").run();
    const codes = [];
    const stmts = [
      db.prepare("UPDATE products SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?")
        .bind(qty, p.id),
      db.prepare(
        `INSERT INTO movements (product_id, code, type, qty_delta, qty_after, unit_cost, unit_price, user_id, username, note, group_id)
         VALUES (?, ?, 'adjust', ?, ?, ?, ?, ?, ?, 'Chuyển sang kho cho thuê', ?)`)
        .bind(p.id, code, -qty, p.quantity - qty, p.cost_price, p.sale_price,
          user.id, user.username, groupId()),
    ];
    await db.batch(stmts);
    for (let i = 0; i < qty; i++) {
      const row = await db.prepare(
        "UPDATE counters SET value = value + 1 WHERE key = 'rental_no' RETURNING value").first();
      const rc = `TH${row.value}-${p.size}`;
      await db.prepare(
        `INSERT INTO rental_items (code, name, color_name, color_hex, size, cost_price,
           sale_price, rent_price, deposit_default, image_id, shelf, tier, slot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(rc, p.name, p.color_name, p.color_hex, p.size, p.cost_price, p.sale_price,
          Math.max(0, Math.round(+body.rentPrice || 0)),
          Math.max(0, Math.round(+body.depositDefault || 0)),
          p.image_id, p.shelf, p.tier, p.slot).run();
      codes.push(rc);
    }
    return json({ ok: true, codes }, 201);
  }
  if (path === '/api/rental/rent' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const customerName = String(body.customerName || '').trim();
    if (!code || !customerName) return err('Thiếu mã áo thuê hoặc tên khách');
    const item = await db.prepare('SELECT * FROM rental_items WHERE code = ?').bind(code).first();
    if (!item) return err(`Không tìm thấy mã thuê ${code}`, 404);
    if (item.status !== 'ready') return err(`${code} đang ở trạng thái ${item.status}, chưa cho thuê được`);
    const rentFee = body.rentFee != null && body.rentFee !== ''
      ? Math.max(0, Math.round(+body.rentFee)) : item.rent_price;
    const deposit = body.deposit != null && body.deposit !== ''
      ? Math.max(0, Math.round(+body.deposit)) : item.deposit_default;
    await db.batch([
      db.prepare(
        `INSERT INTO rentals (item_id, code, customer_name, phone, start_date, due_date,
           rent_fee, deposit, note, user_id, username)
         VALUES (?, ?, ?, ?, date('now', '+7 hours'), ?, ?, ?, ?, ?, ?)`)
        .bind(item.id, code, customerName, String(body.phone || '').trim(),
          body.dueDate ? String(body.dueDate) : null, rentFee, deposit,
          String(body.note || ''), user.id, user.username),
      db.prepare("UPDATE rental_items SET status = 'rented', updated_at = datetime('now') WHERE id = ?")
        .bind(item.id),
    ]);
    return json({ ok: true, rentFee, deposit, totalCollect: rentFee + deposit }, 201);
  }
  if (path === '/api/rental/return' && method === 'POST') {
    const code = String(body.code || '').trim().toUpperCase();
    const item = await db.prepare('SELECT * FROM rental_items WHERE code = ?').bind(code).first();
    if (!item) return err(`Không tìm thấy mã thuê ${code}`, 404);
    const rental = await db.prepare(
      "SELECT * FROM rentals WHERE item_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
      .bind(item.id).first();
    if (!rental) return err(`${code} không có phiếu thuê đang mở`);
    const lateFee = Math.max(0, Math.round(+body.lateFee || 0));
    const damageFee = Math.max(0, Math.round(+body.damageFee || 0));
    const earned = rental.rent_fee + lateFee + damageFee;
    await db.batch([
      db.prepare(
        `UPDATE rentals SET status = 'returned', return_date = date('now', '+7 hours'),
           late_fee = ?, damage_fee = ? WHERE id = ?`).bind(lateFee, damageFee, rental.id),
      db.prepare(
        `UPDATE rental_items SET status = 'washing', rent_count = rent_count + 1,
           rent_revenue = rent_revenue + ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(earned, item.id),
    ]);
    return json({ ok: true, depositBack: Math.max(0, rental.deposit - lateFee - damageFee),
      extraCollect: Math.max(0, lateFee + damageFee - rental.deposit),
      rentCount: item.rent_count + 1, suggestSell: item.rent_count + 1 >= 3 });
  }
  const itemMatch = path.match(/^\/api\/rental\/items\/(\d+)\/(status|convert-sale|sell)$/);
  if (itemMatch && method === 'POST') {
    const id = +itemMatch[1];
    const item = await db.prepare('SELECT * FROM rental_items WHERE id = ?').bind(id).first();
    if (!item) return err('Không tìm thấy áo thuê', 404);
    if (itemMatch[2] === 'status') {
      const status = String(body.status || '');
      if (!['ready', 'washing', 'repair'].includes(status)) return err('Trạng thái không hợp lệ');
      if (item.status === 'rented' || item.status === 'sold') return err('Áo đang cho thuê hoặc đã bán, không đổi trạng thái này được');
      await db.prepare("UPDATE rental_items SET status = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(status, id).run();
      return json({ ok: true, status });
    }
    if (itemMatch[2] === 'convert-sale') {
      if (item.status === 'rented') return err('Áo đang cho thuê, chờ khách trả rồi mới chuyển bán');
      if (item.status === 'sold') return err('Áo này đã bán rồi');
      const price = Math.max(0, Math.round(+body.salePrice || 0)) || item.sale_price;
      await db.prepare(
        "UPDATE rental_items SET status = 'for_sale', sale_price = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(price, id).run();
      return json({ ok: true, status: 'for_sale', salePrice: price });
    }
    if (item.status !== 'for_sale' && item.status !== 'ready') {
      return err('Áo chưa sẵn sàng để bán (đang thuê/giặt/sửa)');
    }
    const price = Math.max(0, Math.round(+body.price || 0)) || item.sale_price;
    await db.prepare(
      "UPDATE rental_items SET status = 'sold', sold_price = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(price, id).run();
    return json({ ok: true, status: 'sold', soldPrice: price,
      ...(isOwner ? { lifetimeProfit: item.rent_revenue + price - item.cost_price } : {}) });
  }

  /* --- lịch sử --- */
  if (path === '/api/movements' && method === 'GET') {
    const limit = Math.min(500, Math.max(1, +url.searchParams.get('limit') || 100));
    const { results } = await db.prepare(
      `SELECT m.*, p.name, p.color_name, p.size FROM movements m
       JOIN products p ON p.id = m.product_id ORDER BY m.id DESC LIMIT ?`).bind(limit).all();
    return json({
      movements: results.map((m) => {
        const out = {
          id: m.id, code: m.code, name: m.name, colorName: m.color_name, size: m.size,
          type: m.type, qtyDelta: m.qty_delta, qtyAfter: m.qty_after,
          unitPrice: m.unit_price, username: m.username, note: m.note,
          groupId: m.group_id, undone: !!m.undone, createdAt: m.created_at,
        };
        if (isOwner) out.unitCost = m.unit_cost;
        return out;
      }),
    });
  }

  /* --- báo cáo --- */
  if (path === '/api/reports' && method === 'GET') {
    const totals = await db.prepare(
      `SELECT COUNT(*) AS codes, COALESCE(SUM(quantity),0) AS qty,
              COALESCE(SUM(quantity*sale_price),0) AS value_sale,
              COALESCE(SUM(quantity*cost_price),0) AS value_cost
       FROM products`).first();
    const dayAgg = async (where) => db.prepare(
      `SELECT COALESCE(SUM(-qty_delta*unit_price),0) AS revenue,
              COALESCE(SUM(-qty_delta*(unit_price-unit_cost)),0) AS profit,
              COALESCE(SUM(CASE WHEN type='sale' THEN -qty_delta ELSE 0 END),0) AS sold
       FROM movements WHERE type IN ('sale','return','undo_sale') AND ${where}`).first();
    const today = await dayAgg("date(created_at, '+7 hours') = date('now', '+7 hours')");
    const { results: last7 } = await db.prepare(
      `SELECT date(created_at, '+7 hours') AS day,
              COALESCE(SUM(-qty_delta*unit_price),0) AS revenue,
              COALESCE(SUM(-qty_delta*(unit_price-unit_cost)),0) AS profit
       FROM movements WHERE type IN ('sale','return','undo_sale')
         AND date(created_at, '+7 hours') >= date('now', '+7 hours', '-6 days')
       GROUP BY day ORDER BY day`).all();
    const { results: top } = await db.prepare(
      `SELECT p.code, p.name, p.color_name, p.size, p.image_id, p.color_hex,
              SUM(-m.qty_delta) AS sold, SUM(-m.qty_delta*m.unit_price) AS revenue
       FROM movements m JOIN products p ON p.id = m.product_id
       WHERE m.type = 'sale' AND m.undone = 0
         AND m.created_at >= datetime('now', '-30 days')
       GROUP BY p.id ORDER BY sold DESC LIMIT 10`).all();
    const { results: low } = await db.prepare(
      'SELECT * FROM products WHERE quantity <= 3 ORDER BY quantity, model_no DESC LIMIT 20').all();
    const { results: slow } = await db.prepare(
      `SELECT p.* FROM products p
       WHERE p.quantity > 0
         AND COALESCE(p.last_import_at, p.created_at) < datetime('now', '-60 days')
         AND NOT EXISTS (SELECT 1 FROM movements m WHERE m.product_id = p.id
                         AND m.type = 'sale' AND m.created_at >= datetime('now', '-60 days'))
       ORDER BY COALESCE(p.last_import_at, p.created_at) LIMIT 20`).all();
    const { results: byShelf } = await db.prepare(
      `SELECT shelf, COUNT(*) AS codes, SUM(quantity) AS qty, SUM(quantity*sale_price) AS value
       FROM products WHERE shelf IS NOT NULL GROUP BY shelf ORDER BY shelf`).all();
    const { results: sold30 } = await db.prepare(
      `SELECT p.*, COALESCE(SUM(CASE WHEN m.type = 'sale' AND m.undone = 0
           AND m.created_at >= datetime('now', '-30 days') THEN -m.qty_delta ELSE 0 END), 0) AS sold30
       FROM products p LEFT JOIN movements m ON m.product_id = p.id
       GROUP BY p.id`).all();
    const reorder = sold30
      .map((p) => {
        const perDay = p.sold30 / 30;
        const daysLeft = perDay > 0 ? Math.floor(p.quantity / perDay) : null;
        const suggestQty = Math.max(0, Math.ceil(p.sold30 - p.quantity));
        return { p, sold30: p.sold30, daysLeft, suggestQty };
      })
      .filter((x) => x.sold30 >= 3 && x.daysLeft != null && x.daysLeft < 21 && x.suggestQty > 0)
      .sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 10)
      .map((x) => ({ ...serializeProduct(x.p, user.role), sold30: x.sold30,
        daysLeft: x.daysLeft, suggestQty: x.suggestQty }));
    const out = {
      reorder,
      totals: {
        codes: totals.codes, qty: totals.qty, valueSale: totals.value_sale,
        ...(isOwner ? { valueCost: totals.value_cost } : {}),
      },
      today: { revenue: today.revenue, sold: today.sold, ...(isOwner ? { profit: today.profit } : {}) },
      last7: last7.map((d) => ({ day: d.day, revenue: d.revenue, ...(isOwner ? { profit: d.profit } : {}) })),
      topSellers: top.map((t) => ({
        code: t.code, name: t.name, colorName: t.color_name, size: t.size,
        imageId: t.image_id, colorHex: t.color_hex, sold: t.sold, revenue: t.revenue,
      })),
      lowStock: low.map((p) => serializeProduct(p, user.role)),
      slowStock: slow.map((p) => serializeProduct(p, user.role)),
      byShelf: byShelf.map((s) => ({ shelf: s.shelf, codes: s.codes, qty: s.qty, value: s.value })),
    };
    return json(out);
  }

  /* --- xuất sao lưu CSV (mở bằng Excel) --- */
  if ((path === '/api/export/products.csv' || path === '/api/export/movements.csv') && method === 'GET') {
    if (!isOwner) return err('Chỉ chủ shop mới xuất sao lưu', 403);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    let csv;
    if (path.endsWith('products.csv')) {
      const { results } = await db.prepare('SELECT * FROM products ORDER BY model_no, size').all();
      csv = 'Mã,Tên mẫu,Màu vải,Size,Tồn,Giá mua,Giá bán,Vị trí,Ngày tạo,Nhập gần nhất\n' +
        results.map((p) => [p.code, p.name, p.color_name, p.size, p.quantity, p.cost_price,
          p.sale_price, locationCode(p), p.created_at, p.last_import_at || ''].map(esc).join(',')).join('\n');
    } else {
      const { results } = await db.prepare(
        `SELECT m.*, p.name, p.color_name, p.size FROM movements m
         JOIN products p ON p.id = m.product_id ORDER BY m.id`).all();
      const typeVi = { import: 'Nhập', sale: 'Bán', return: 'Trả hàng', adjust: 'Điều chỉnh', undo_sale: 'Hoàn tác bán' };
      csv = 'Thời gian,Loại,Mã,Tên mẫu,Màu,Size,Thay đổi,Tồn sau,Giá mua,Giá bán,Người thực hiện,Ghi chú\n' +
        results.map((m) => [m.created_at, typeVi[m.type] || m.type, m.code, m.name, m.color_name,
          m.size, m.qty_delta, m.qty_after, m.unit_cost, m.unit_price, m.username, m.note]
          .map(esc).join(',')).join('\n');
    }
    const name = path.endsWith('products.csv') ? 'kho-ao-dai-ton-kho.csv' : 'kho-ao-dai-lich-su.csv';
    return new Response('\uFEFF' + csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${name}"`,
      },
    });
  }

  return err('Không tìm thấy API', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (e) {
        return err('Lỗi máy chủ: ' + (e && e.message ? e.message : 'không rõ'), 500);
      }
    }
    if (ICONS[url.pathname]) {
      const bytes = Uint8Array.from(atob(ICONS[url.pathname]), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Áo dài Yến Chi', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
