/* Test API Worker bằng D1 giả lập trên node:sqlite (cùng SQL với D1 thật). */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

function makeD1() {
  const db = new DatabaseSync(':memory:');
  const wrap = (sql, params = []) => ({
    bind: (...p) => wrap(sql, p.map((v) => (v instanceof Uint8Array ? Buffer.from(v) : v))),
    async first() { return db.prepare(sql).get(...params) ?? null; },
    async all() { return { results: db.prepare(sql).all(...params) }; },
    async run() {
      const r = db.prepare(sql).run(...params);
      return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
    },
    _sql: sql, _params: params,
  });
  return {
    prepare: (sql) => wrap(sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const env = { DB: makeD1() }; // không có IMAGES -> ảnh lưu D1 (fallback không cần thẻ R2)
let ownerCookie = '', staffCookie = '';

async function call(method, path, body, cookie) {
  const res = await worker.fetch(new Request('http://localhost' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, data, text, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

before(async () => {
  const st = await call('GET', '/api/status');
  assert.equal(st.data.setupRequired, true);
  const setup = await call('POST', '/api/setup',
    { username: 'chu', password: 'matkhau1', displayName: 'Chủ shop' });
  assert.equal(setup.status, 201);
  assert.equal(setup.data.user.role, 'owner');
  ownerCookie = setup.cookie;
});

test('setup lần hai bị chặn, chưa đăng nhập bị chặn', async () => {
  const again = await call('POST', '/api/setup', { username: 'x', password: 'matkhau1' });
  assert.equal(again.status, 409);
  const noAuth = await call('GET', '/api/products');
  assert.equal(noAuth.status, 401);
});

test('nhập hàng nhiều size chung số mẫu + ảnh fallback D1', async () => {
  const img = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
  const r = await call('POST', '/api/import', {
    name: 'Áo Dài Lụa Sen', colorName: 'Đen', colorHex: '#222222',
    sizes: [{ size: 'S', qty: 10 }, { size: 'M', qty: 20 }, { size: 'L', qty: 30 }],
    costPrice: 300000, salePrice: 500000, shelf: 2, tier: 3, slot: 5, imageDataUrl: img,
  }, ownerCookie);
  assert.equal(r.status, 201);
  assert.equal(r.data.totalQty, 60);
  assert.deepEqual(r.data.products.map((p) => p.code).sort(),
    ['AD101-DE-L', 'AD101-DE-M', 'AD101-DE-S']);
  assert.equal(r.data.products[0].location, 'K02-T3-O05');
  assert.ok(r.data.products[0].imageId);
  const imgRes = await worker.fetch(new Request(
    'http://localhost/api/images/' + r.data.products[0].imageId,
    { headers: { cookie: ownerCookie } }), env);
  assert.equal(imgRes.status, 200);
});

test('nhập thêm cùng mẫu+màu gộp vào mã cũ', async () => {
  const r = await call('POST', '/api/import', {
    name: 'Áo Dài Lụa Sen', colorName: 'Đen',
    sizes: [{ size: 'M', qty: 5 }, { size: 'XL', qty: 4 }],
    costPrice: 310000, salePrice: 520000, shelf: 2, tier: 3, slot: 5,
  }, ownerCookie);
  assert.equal(r.status, 201);
  const m = r.data.products.find((p) => p.size === 'M');
  assert.equal(m.code, 'AD101-DE-M');
  assert.equal(m.quantity, 25);
  assert.ok(r.data.products.find((p) => p.code === 'AD101-DE-XL'));
});

test('trùng tên bỏ dấu/hoa-thường vẫn gộp vào mã cũ; trùng tên khác màu giữ chung số mẫu', async () => {
  const first = await call('POST', '/api/import', {
    name: 'Áo Dài Gấm Hoa', colorName: 'Đỏ',
    sizes: [{ size: 'M', qty: 5 }], costPrice: 200000, salePrice: 400000, shelf: 1, tier: 1, slot: 1,
  }, ownerCookie);
  assert.equal(first.status, 201);
  const again = await call('POST', '/api/import', {
    name: 'ao dai gam hoa', colorName: 'do',
    sizes: [{ size: 'M', qty: 2 }], costPrice: 200000, salePrice: 400000, shelf: 1, tier: 1, slot: 1,
  }, ownerCookie);
  assert.equal(again.status, 201);
  assert.equal(again.data.mergedIntoExisting, true);
  assert.equal(again.data.products[0].code, first.data.products[0].code);
  assert.equal(again.data.products[0].quantity, 7);
  const otherColor = await call('POST', '/api/import', {
    name: 'Áo Dài Lụa Sen', colorName: 'Hồng',
    sizes: [{ size: 'M', qty: 3 }], costPrice: 300000, salePrice: 500000, shelf: 2, tier: 3, slot: 6,
  }, ownerCookie);
  assert.equal(otherColor.status, 201);
  assert.equal(otherColor.data.modelNo, 101);
  assert.ok(otherColor.data.products[0].code.startsWith('AD101-'));
  assert.deepEqual(otherColor.data.sameNameOtherColors, ['Đen']);
});

test('bán trừ tồn + lãi, bán quá tồn bị chặn, hoàn tác khôi phục', async () => {
  const sell = await call('POST', '/api/sell',
    { items: [{ code: 'AD101-DE-M', qty: 2 }, { code: 'AD101-DE-S', qty: 1 }] }, ownerCookie);
  assert.equal(sell.status, 200);
  assert.equal(sell.data.revenue, 2 * 520000 + 500000);
  assert.ok(sell.data.profit > 0);

  const over = await call('POST', '/api/sell', { items: [{ code: 'AD101-DE-S', qty: 999 }] }, ownerCookie);
  assert.equal(over.status, 400);

  const undo = await call('POST', '/api/sell/undo', {}, ownerCookie);
  assert.equal(undo.status, 200);
  const list = await call('GET', '/api/products', null, ownerCookie);
  assert.equal(list.data.products.find((p) => p.code === 'AD101-DE-M').quantity, 25);
  assert.equal(list.data.products.find((p) => p.code === 'AD101-DE-S').quantity, 10);
});

test('trả hàng cộng tồn', async () => {
  const r = await call('POST', '/api/return', { code: 'AD101-DE-L', qty: 1 }, ownerCookie);
  assert.equal(r.status, 200);
  assert.equal(r.data.quantity, 31);
});

test('nhân viên không thấy giá mua/lãi ở bất kỳ API nào', async () => {
  const create = await call('POST', '/api/users',
    { username: 'nhanvien', password: 'matkhau2', displayName: 'Nhân viên', role: 'staff' }, ownerCookie);
  assert.equal(create.status, 201);
  const login = await call('POST', '/api/login', { username: 'nhanvien', password: 'matkhau2' });
  assert.equal(login.status, 200);
  staffCookie = login.cookie;

  const products = await call('GET', '/api/products', null, staffCookie);
  assert.ok(products.data.products.length > 0);
  for (const p of products.data.products) assert.equal('costPrice' in p, false);

  const sell = await call('POST', '/api/sell', { items: [{ code: 'AD101-DE-L', qty: 1 }] }, staffCookie);
  assert.equal(sell.status, 200);
  assert.equal('profit' in sell.data, false);

  const reports = await call('GET', '/api/reports', null, staffCookie);
  assert.equal('profit' in reports.data.today, false);
  assert.equal('valueCost' in reports.data.totals, false);

  const movements = await call('GET', '/api/movements', null, staffCookie);
  for (const m of movements.data.movements) assert.equal('unitCost' in m, false);

  const exp = await call('GET', '/api/export/products.csv', null, staffCookie);
  assert.equal(exp.status, 403);
  const adjust = await call('POST', '/api/products/1/adjust', { delta: 1 }, staffCookie);
  assert.equal(adjust.status, 403);
});

test('báo cáo + xuất CSV cho chủ shop', async () => {
  const reports = await call('GET', '/api/reports', null, ownerCookie);
  assert.equal(reports.status, 200);
  assert.ok(reports.data.totals.qty > 0);
  assert.ok('profit' in reports.data.today);
  const csv = await call('GET', '/api/export/products.csv', null, ownerCookie);
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('AD101-DE-M'));
  assert.ok(csv.text.includes('Giá mua'));
  const csv2 = await call('GET', '/api/export/movements.csv', null, ownerCookie);
  assert.ok(csv2.text.includes('Nhập'));
});

test('sai mật khẩu bị từ chối', async () => {
  const r = await call('POST', '/api/login', { username: 'chu', password: 'sai-roi' });
  assert.equal(r.status, 401);
});

test('đặt giữ hàng + cọc chặn bán nhầm, giao hàng trừ kho', async () => {
  const list = await call('GET', '/api/products', null, ownerCookie);
  const m = list.data.products.find((p) => p.code === 'AD101-DE-M');
  const before = m.quantity;
  const r = await call('POST', '/api/reservations', {
    code: 'AD101-DE-M', qty: before, customerName: 'Chị Lan', phone: '0901234567',
    deposit: 200000, pickupDate: '2026-12-20',
  }, ownerCookie);
  assert.equal(r.status, 201);
  const blocked = await call('POST', '/api/sell',
    { items: [{ code: 'AD101-DE-M', qty: 1 }] }, ownerCookie);
  assert.equal(blocked.status, 400);
  const resList = await call('GET', '/api/reservations', null, ownerCookie);
  const active = resList.data.reservations.find((x) => x.status === 'active');
  assert.equal(active.customerName, 'Chị Lan');
  const done = await call('POST', `/api/reservations/${active.id}/complete`, {}, ownerCookie);
  assert.equal(done.status, 200);
  assert.equal(done.data.remaining, done.data.total - 200000);
  const after = await call('GET', '/api/products', null, ownerCookie);
  assert.equal(after.data.products.find((p) => p.code === 'AD101-DE-M').quantity, 0);
});

test('đổi size cộng mã cũ trừ mã mới và tính chênh lệch', async () => {
  const before = await call('GET', '/api/products', null, ownerCookie);
  const s0 = before.data.products.find((p) => p.code === 'AD101-DE-S').quantity;
  const l0 = before.data.products.find((p) => p.code === 'AD101-DE-L').quantity;
  const r = await call('POST', '/api/exchange',
    { returnCode: 'AD101-DE-S', takeCode: 'AD101-DE-L', qty: 1 }, ownerCookie);
  assert.equal(r.status, 200);
  const after = await call('GET', '/api/products', null, ownerCookie);
  assert.equal(after.data.products.find((p) => p.code === 'AD101-DE-S').quantity, s0 + 1);
  assert.equal(after.data.products.find((p) => p.code === 'AD101-DE-L').quantity, l0 - 1);
});

test('báo cáo có gợi ý nhập thêm theo tốc độ bán', async () => {
  const r = await call('GET', '/api/reports', null, ownerCookie);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.reorder));
});

test('vòng đời thuê 3 lượt rồi chuyển bán thanh lý', async () => {
  const created = await call('POST', '/api/rental/items', {
    name: 'Áo Dài Gấm Đỏ', colorName: 'Đỏ đô', size: 'M', qty: 1,
    costPrice: 600000, salePrice: 1000000, rentPrice: 300000, depositDefault: 500000,
  }, ownerCookie);
  assert.equal(created.status, 201);
  const code = created.data.codes[0];
  for (let i = 0; i < 3; i++) {
    const rent = await call('POST', '/api/rental/rent',
      { code, customerName: 'Khách ' + i, dueDate: '2026-12-20' }, ownerCookie);
    assert.equal(rent.status, 201);
    assert.equal(rent.data.totalCollect, 800000);
    const blocked = await call('POST', '/api/rental/rent',
      { code, customerName: 'Khách khác' }, ownerCookie);
    assert.equal(blocked.status, 400);
    const back = await call('POST', '/api/rental/return', { code }, ownerCookie);
    assert.equal(back.status, 200);
    assert.equal(back.data.depositBack, 500000);
    const list = await call('GET', '/api/rental/items', null, ownerCookie);
    const item = list.data.items.find((x) => x.code === code);
    assert.equal(item.status, 'washing');
    const ready = await call('POST', `/api/rental/items/${item.id}/status`,
      { status: 'ready' }, ownerCookie);
    assert.equal(ready.status, 200);
  }
  const list = await call('GET', '/api/rental/items', null, ownerCookie);
  const item = list.data.items.find((x) => x.code === code);
  assert.equal(item.rentCount, 3);
  assert.equal(item.rentRevenue, 900000);
  assert.equal(item.suggestSell, true);
  assert.equal(item.suggestedSalePrice, 650000);
  const conv = await call('POST', `/api/rental/items/${item.id}/convert-sale`,
    { salePrice: 650000 }, ownerCookie);
  assert.equal(conv.status, 200);
  const sold = await call('POST', `/api/rental/items/${item.id}/sell`,
    { price: 650000 }, ownerCookie);
  assert.equal(sold.status, 200);
  assert.equal(sold.data.lifetimeProfit, 900000 + 650000 - 600000);
});

test('chuyển hàng bán chậm sang kho thuê', async () => {
  const before = await call('GET', '/api/products', null, ownerCookie);
  const s0 = before.data.products.find((p) => p.code === 'AD101-DE-S').quantity;
  const r = await call('POST', '/api/rental/from-stock',
    { code: 'AD101-DE-S', qty: 1, rentPrice: 200000, depositDefault: 400000 }, ownerCookie);
  assert.equal(r.status, 201);
  const after = await call('GET', '/api/products', null, ownerCookie);
  assert.equal(after.data.products.find((p) => p.code === 'AD101-DE-S').quantity, s0 - 1);
});
