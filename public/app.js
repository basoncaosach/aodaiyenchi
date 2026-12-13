/* Kho Áo Dài — giao diện PWA kiểu iOS (vanilla JS, không build step) */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n || 0)) + '₫';
const fmtShort = (n) => {
  n = Math.round(n || 0);
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' tỷ';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' tr';
  if (Math.abs(n) >= 1e3) return Math.round(n / 1e3) + 'k';
  return String(n);
};

const state = {
  user: null, setupRequired: false, products: [], reports: null, movements: [], reservations: [], rentalItems: [], activeRentals: [],
  tab: 'home', cart: new Map(), stockQuery: '', stockFilter: 'all', sellQuery: '',
  importPhoto: null, scannerStream: null, scannerTimer: null, lastScanAt: 0,
  stockSize: '', stockColor: '', stockShelf: '', stockLow: false,
};
const isOwner = () => state.user && state.user.role === 'owner';

/* Giao diện Sáng / Tối / Tự động (mặc định Sáng, nhớ trên máy) */
const THEMES = [['light', '☀ Sáng'], ['dark', '☾ Tối'], ['auto', '◐ Tự động']];
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('khoaodai-theme', theme); } catch (e) { /* bỏ qua */ }
  const label = (THEMES.find(([t]) => t === theme) || THEMES[0])[1];
  $$('[data-theme-toggle]').forEach((b) => { b.textContent = label; });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#0b0b0f' : '#f2f2f7';
}
applyTheme(document.documentElement.dataset.theme || 'light');
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-theme-toggle]')) return;
  const cur = document.documentElement.dataset.theme || 'light';
  const next = THEMES[(THEMES.findIndex(([t]) => t === cur) + 1) % THEMES.length][0];
  applyTheme(next);
});
const productByCode = (code) => state.products.find((p) => p.code === String(code).toUpperCase());

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Có lỗi xảy ra, thử lại nhé');
  return data;
}
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
}
function openSheet(html) {
  $('#sheet-content').innerHTML = html;
  $('#sheet-backdrop').hidden = false;
  $('.sheet').scrollTop = 0;
}
function closeSheet() { $('#sheet-backdrop').hidden = true; $('#sheet-content').innerHTML = ''; }
$('#sheet-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'sheet-backdrop') closeSheet();
});

/* ---------- màu vải ---------- */
const COLOR_SWATCHES = [
  ['Đỏ', '#b4232e'], ['Hồng', '#e58bb1'], ['Vàng', '#e3b341'], ['Xanh Ngọc', '#1f8a70'],
  ['Xanh Dương', '#2b5ea7'], ['Tím', '#7c4d9e'], ['Trắng', '#f5f1e8'], ['Đen', '#26262b'],
  ['Nâu', '#9a5b33'], ['Be', '#d8c3a5'], ['Xám', '#8a8f98'], ['Cam', '#e07b39'],
];
function guessColorHex(name) {
  const n = String(name || '').toLowerCase();
  const rules = [
    [/đen/, '#26262b'], [/trắng|kem/, '#f5f1e8'], [/đỏ|đô/, '#b4232e'],
    [/hồng phấn/, '#f2b8c6'], [/hồng/, '#e58bb1'], [/vàng mơ/, '#f2d492'], [/vàng/, '#e3b341'],
    [/xanh ngọc|xanh lá|cốm/, '#1f8a70'], [/xanh dương|xanh biển|xanh lam/, '#2b5ea7'],
    [/xanh/, '#2e7d6b'], [/tím/, '#7c4d9e'], [/nâu|cafe|cà phê/, '#9a5b33'],
    [/be|nude/, '#d8c3a5'], [/xám|ghi/, '#8a8f98'], [/cam/, '#e07b39'],
  ];
  for (const [re, hex] of rules) if (re.test(n)) return hex;
  return '#c9a0b4';
}
function thumbHtml(p, cls = 'thumb') {
  if (p.imageId) return `<img class="${cls}" src="/api/images/${p.imageId}" alt="${esc(p.name)}" loading="lazy">`;
  return `<div class="${cls} thumb-placeholder" style="background:linear-gradient(150deg,${esc(p.colorHex || '#c9a0b4')},#00000033)" aria-hidden="true">👗</div>`;
}
function qtyBadge(q) {
  const cls = q === 0 ? 'out' : q <= 3 ? 'low' : '';
  return `<span class="qty-badge ${cls}">${q}</span>`;
}
function productCard(p) {
  return `<button class="product" type="button" data-action="detail" data-code="${esc(p.code)}">
    ${thumbHtml(p)}
    <span class="product-main">
      <span class="product-name">${esc(p.name)}</span>
      <span class="product-meta" style="display:block">
        <span class="dot" style="background:${esc(p.colorHex)}"></span>${esc(p.colorName)} · Size ${esc(p.size)}
        ${p.location ? ' · ' + esc(p.location) : ''}${p.reservedQty ? ' · đang giữ ' + p.reservedQty : ''}<br>${esc(p.code)}
      </span>
    </span>
    <span class="product-side">${qtyBadge(p.quantity)}
      <span class="money" style="display:block;margin-top:6px">${fmtShort(p.salePrice)}</span>
    </span>
  </button>`;
}

/* ---------- QR ---------- */
function qrCanvas(text, size = 220) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  if (window.qrcode) {
    const qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    const count = qr.getModuleCount();
    const cell = size / (count + 2);
    ctx.fillStyle = '#111';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + 1) * cell, (r + 1) * cell, Math.ceil(cell), Math.ceil(cell));
    }
  } else {
    ctx.fillStyle = '#111'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(text, size / 2, size / 2);
  }
  return canvas;
}

/* ---------- nạp dữ liệu ---------- */
async function loadAll() {
  const [products, reports, movements, reservations, rental] = await Promise.all([
    api('/api/products'), api('/api/reports'), api('/api/movements?limit=60'),
    api('/api/reservations').catch(() => ({ reservations: [] })),
    api('/api/rental/items').catch(() => ({ items: [], activeRentals: [] })),
  ]);
  state.products = products.products;
  state.reports = reports;
  state.movements = movements.movements;
  state.reservations = reservations.reservations;
  state.rentalItems = rental.items;
  state.activeRentals = rental.activeRentals;
}
async function refresh(render = true) {
  await loadAll();
  if (render) renderPage();
}

/* ---------- điều hướng ---------- */
const TITLES = {
  home: ['Tổng quan', 'Áo dài Yến Chi — quản lý kho'],
  stock: ['Kho hàng', 'Tìm mẫu, xem vị trí kệ, in tem QR'],
  sell: ['Quét & Bán', 'Quét QR hoặc bấm chọn, xác nhận mới trừ kho'],
  import: ['Nhập hàng', 'Nói một câu, app tự phân loại để duyệt'],
  rental: ['Cho thuê', 'Thuê 2–3 lượt rồi chuyển bán thanh lý'],
  reports: ['Báo cáo', 'Doanh thu, lãi, tồn kho và sao lưu'],
};
function switchTab(tab) {
  if (state.tab === 'sell' && tab !== 'sell') stopScanner();
  state.tab = tab;
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.page').forEach((p) => { p.hidden = p.dataset.page !== tab; });
  $('#page-title').textContent = TITLES[tab][0];
  $('#page-subtitle').textContent = TITLES[tab][1];
  window.scrollTo({ top: 0 });
  renderPage();
}
$$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
function renderPage() {
  ({ home: renderHome, stock: renderStock, sell: renderSell,
     import: renderImport, rental: renderRental, reports: renderReports })[state.tab]();
}

/* ---------- Tổng quan ---------- */
function renderHome() {
  const r = state.reports;
  if (!r) return;
  const low = r.lowStock.slice(0, 5);
  $('.page[data-page="home"]').innerHTML = `
    <div class="stat-grid">
      <div class="stat hero"><div class="label">Doanh thu hôm nay</div>
        <div class="value">${fmtShort(r.today.revenue)}</div>
        <div class="hint">Đã bán ${r.today.sold} chiếc</div></div>
      ${isOwner() ? `<div class="stat"><div class="label">Lãi hôm nay</div>
        <div class="value">${fmtShort(r.today.profit)}</div>
        <div class="hint">Sau giá vốn</div></div>` : `
      <div class="stat"><div class="label">Sắp hết hàng</div>
        <div class="value">${r.lowStock.length} mã</div>
        <div class="hint">Tồn từ 3 chiếc trở xuống</div></div>`}
      <div class="stat"><div class="label">Tồn kho</div>
        <div class="value">${r.totals.qty} chiếc</div>
        <div class="hint">${r.totals.codes} mã sản phẩm</div></div>
      <div class="stat"><div class="label">Giá trị kho (giá bán)</div>
        <div class="value">${fmtShort(r.totals.valueSale)}</div>
        <div class="hint">${isOwner() ? 'Giá vốn ' + fmtShort(r.totals.valueCost) : 'Theo giá niêm yết'}</div></div>
    </div>
    <div class="btn-row">
      <button class="btn-primary" data-action="goto" data-tab="sell">⌗ Quét bán hàng</button>
      <button class="btn-secondary" data-action="goto" data-tab="import">🎤 Nhập bằng giọng nói</button>
    </div>
    ${r.reorder && r.reorder.length ? `<div class="card"><h2>⚠️ ${r.reorder.length} mã sắp hết theo tốc độ bán</h2>
      <p class="sub" style="margin:0">${r.reorder.slice(0, 3).map((x) =>
        `${esc(x.name)} ${esc(x.colorName)} size ${esc(x.size)}: còn ${x.quantity}, nên nhập thêm ~${x.suggestQty}`).join('<br>')}
      <br>Xem chi tiết ở mục Báo cáo.</p></div>` : ''}
    ${low.length ? `<h2 class="section-title">Sắp hết — cần nhập thêm</h2>
      <div class="product-list">${low.map(productCard).join('')}</div>` : ''}
    ${r.topSellers.length ? `<h2 class="section-title">Bán chạy 30 ngày</h2>
      <div class="card list-rows">${r.topSellers.slice(0, 5).map((t) => {
        const p = productByCode(t.code) || t;
        return `<div class="list-row">${thumbHtml(p)}
          <div style="flex:1;min-width:0"><strong>${esc(t.name)}</strong>
            <div class="muted small">${esc(t.colorName)} · Size ${esc(t.size)} · ${esc(t.code)}</div></div>
          <div style="text-align:right"><strong>${t.sold} chiếc</strong>
            <div class="muted small">${fmtShort(t.revenue)}</div></div></div>`;
      }).join('')}</div>` : ''}
    ${!state.products.length ? `<div class="card empty"><span class="big">👗</span>
      Kho đang trống. Vào <strong>Nhập hàng</strong> và nói một câu để nhập mẫu đầu tiên nhé.</div>` : ''}
  `;
}


// Tìm kiếm không dấu: gõ "lua sen den" hay "AD101 DE M" đều ra mẫu.
// Mọi từ gõ vào đều phải khớp (theo thứ tự nào cũng được).
function matchesQuery(product, query) {
  const tokens = normalizeName(query).split(' ').filter(Boolean);
  if (!tokens.length) return true;
  const place = product.shelf != null
    ? `kệ ${product.shelf} tầng ${product.tier} ô ${product.slot}` : '';
  const haystack = normalizeName([product.code, product.name, product.colorName,
    product.size, product.location, place].join(' '));
  const compact = haystack.replace(/ /g, '');
  return tokens.every((t) => haystack.includes(t) || compact.includes(t));
}

/* ---------- Kho ---------- */
function filteredProducts() {
  return state.products.filter((p) => {
    if (state.stockLow && p.quantity > 3) return false;
    if (state.stockSize && p.size !== state.stockSize) return false;
    if (state.stockColor && normalizeName(p.colorName) !== state.stockColor) return false;
    if (state.stockShelf !== '' && String(p.shelf ?? '') !== state.stockShelf) return false;
    return matchesQuery(p, state.stockQuery);
  });
}
function renderStock() {
  const sizes = [...new Set(state.products.map((p) => p.size))].sort();
  const colors = [...new Map(state.products.map((p) =>
    [normalizeName(p.colorName), p])).values()]
    .sort((a, b) => a.colorName.localeCompare(b.colorName, 'vi'));
  const shelves = [...new Set(state.products.map((p) => p.shelf).filter((v) => v != null))]
    .sort((a, b) => a - b);
  const list = filteredProducts();
  const totalQty = list.reduce((a, p) => a + p.quantity, 0);
  const hasFilter = state.stockQuery || state.stockSize || state.stockColor
    || state.stockShelf !== '' || state.stockLow;
  const chip = (action, value, label, active) =>
    `<button class="filter-chip ${active ? 'active' : ''}" data-action="${action}" data-value="${esc(value)}">${label}</button>`;
  $('.page[data-page="stock"]').innerHTML = `
    <div class="toolbar">
      <input id="stock-search" type="search" placeholder="Tìm tên mẫu, màu, mã, kệ… (gõ không dấu cũng được)"
        value="${esc(state.stockQuery)}" autocomplete="off">
      <div class="filter-row">
        ${chip('filter-low', '', 'Sắp hết', state.stockLow)}
        ${sizes.map((sz) => chip('filter-size', sz, 'Size ' + esc(sz), state.stockSize === sz)).join('')}
      </div>
      ${colors.length > 1 ? `<div class="filter-row">
        ${colors.map((p) => chip('filter-color', normalizeName(p.colorName),
          `<span class="dot" style="background:${esc(p.colorHex)}"></span>${esc(p.colorName)}`,
          state.stockColor === normalizeName(p.colorName))).join('')}
      </div>` : ''}
      ${shelves.length > 1 ? `<div class="filter-row">
        ${shelves.map((sh) => chip('filter-shelf', String(sh), 'Kệ ' + sh, state.stockShelf === String(sh))).join('')}
      </div>` : ''}
      <div class="filter-summary">
        <span>${list.length} mã · ${totalQty} chiếc</span>
        ${hasFilter ? '<button class="btn-ghost" data-action="filter-clear">✕ Xóa bộ lọc</button>' : ''}
      </div>
      <button class="btn-secondary" data-action="print-all">🖨 In tem QR toàn kho</button>
    </div>
    ${list.length ? `<div class="product-list">${list.map(productCard).join('')}</div>`
      : '<div class="card empty"><span class="big">🔍</span>Không tìm thấy mẫu nào khớp.</div>'}
  `;
  const search = $('#stock-search');
  search.addEventListener('input', () => {
    state.stockQuery = search.value;
    const pos = search.selectionStart;
    renderStock();
    const again = $('#stock-search');
    again.focus(); again.setSelectionRange(pos, pos);
  });
}

/* ---------- Chi tiết sản phẩm ---------- */
function openDetail(code) {
  const p = productByCode(code);
  if (!p) return;
  openSheet(`
    ${p.imageId ? `<img class="detail-photo" src="/api/images/${p.imageId}" alt="${esc(p.name)}">` : ''}
    <h2>${esc(p.name)}</h2>
    <p class="muted" style="margin:0 0 8px">
      <span class="dot" style="background:${esc(p.colorHex)}"></span>${esc(p.colorName)} · Size ${esc(p.size)}
      ${p.location ? ' · Vị trí ' + esc(p.location) : ''}</p>
    <div class="review-list">
      <div class="review-row"><span class="k">Mã sản phẩm</span><span class="v">${esc(p.code)}</span></div>
      <div class="review-row"><span class="k">Tồn kho</span><span class="v">${p.quantity} chiếc</span></div>
      ${isOwner() ? `<div class="review-row"><span class="k">Giá mua</span><span class="v">${fmt(p.costPrice)}</span></div>` : ''}
      <div class="review-row"><span class="k">Giá bán</span><span class="v">${fmt(p.salePrice)}</span></div>
      ${isOwner() ? `<div class="review-row"><span class="k">Lãi mỗi chiếc</span><span class="v">${fmt(p.salePrice - p.costPrice)}</span></div>` : ''}
    </div>
    <div class="qr-box"><div id="detail-qr"></div>
      <div><strong>Tem QR</strong><div class="muted small">Quét mã này ở màn Quét &amp; Bán để trừ kho.
      Tem in không có giá mua.</div></div></div>
    <div class="form-grid">
      <div class="btn-row">
        <button class="btn-primary" data-action="add-cart" data-code="${esc(p.code)}">Thêm vào giỏ bán</button>
        <button class="btn-secondary" data-action="print-one" data-code="${esc(p.code)}">🖨 In tem</button>
      </div>
      <div class="btn-row">
        <button class="btn-secondary" data-action="edit-product" data-code="${esc(p.code)}">✏️ Sửa thông tin</button>
        <label class="btn-secondary" style="text-align:center">📷 ${p.imageId ? 'Đổi ảnh mẫu' : 'Thêm ảnh mẫu'}
          <input type="file" accept="image/*" capture="environment" hidden data-photo-for="${p.id}"></label>
      </div>
      <div class="btn-row">
        ${isOwner() ? `<button class="btn-secondary" data-action="adjust" data-code="${esc(p.code)}">Điều chỉnh tồn</button>` : ''}
        <button class="btn-secondary" data-action="return-one" data-code="${esc(p.code)}">Khách trả hàng</button>
      </div>
      ${p.imageId ? `<button class="btn-danger" data-action="remove-photo" data-code="${esc(p.code)}">Xóa ảnh mẫu</button>` : ''}
    </div>`);
  $('#detail-qr').appendChild(qrCanvas(p.code, 208));
  const photoInput = $('[data-photo-for]');
  if (photoInput) photoInput.addEventListener('change', async () => {
    const file = photoInput.files[0];
    if (!file) return;
    try {
      const dataUrl = await compressPhoto(file);
      await api(`/api/products/${p.id}/image`, { method: 'POST', body: { imageDataUrl: dataUrl } });
      toast('Đã cập nhật ảnh mẫu cho mọi size cùng màu');
      await refresh(false); openDetail(p.code);
    } catch (e) { toast(e.message); }
  });
}

function openEditProduct(code) {
  const p = productByCode(code);
  if (!p) return;
  openSheet(`
    <h2>Sửa thông tin</h2>
    <p class="muted">${esc(p.code)} · Size ${esc(p.size)}</p>
    <form id="edit-form" class="form-grid">
      <label>Tên mẫu<input name="name" value="${esc(p.name)}" required></label>
      <label>Màu vải (nhập tay tự do)<input name="colorName" value="${esc(p.colorName)}" required></label>
      <label>Chấm màu hiển thị<input type="color" class="color-input" name="colorHex" value="${esc(p.colorHex)}"></label>
      <div class="form-2">
        ${isOwner() ? `<label>Giá mua (₫)<input name="costPrice" type="number" inputmode="numeric" min="0" value="${p.costPrice}"></label>` : ''}
        <label>Giá bán (₫)<input name="salePrice" type="number" inputmode="numeric" min="0" value="${p.salePrice}"></label>
      </div>
      <div class="form-3">
        <label>Kệ<input name="shelf" type="number" inputmode="numeric" value="${p.shelf ?? ''}"></label>
        <label>Tầng<input name="tier" type="number" inputmode="numeric" value="${p.tier ?? ''}"></label>
        <label>Ô<input name="slot" type="number" inputmode="numeric" value="${p.slot ?? ''}"></label>
      </div>
      <label style="display:flex;gap:10px;align-items:center;color:var(--text)">
        <input type="checkbox" name="applyToModel" checked style="width:auto">
        Áp dụng cho mọi size cùng mẫu và màu</label>
      <button class="btn-primary" type="submit">Lưu thay đổi</button>
      <button class="btn-secondary" type="button" data-action="detail" data-code="${esc(p.code)}">Quay lại</button>
    </form>`);
  $('#edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api(`/api/products/${p.id}`, {
        method: 'PUT',
        body: {
          name: f.get('name'), colorName: f.get('colorName'), colorHex: f.get('colorHex'),
          costPrice: f.get('costPrice'), salePrice: f.get('salePrice'),
          shelf: f.get('shelf'), tier: f.get('tier'), slot: f.get('slot'),
          applyToModel: !!f.get('applyToModel'),
        },
      });
      toast('Đã lưu thông tin');
      await refresh(false); openDetail(p.code);
    } catch (err) { toast(err.message); }
  });
}

async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i); i.onerror = reject; i.src = url;
    });
    const max = 900;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Quét & Bán ---------- */
function cartItems() {
  return [...state.cart.entries()]
    .map(([code, qty]) => ({ product: productByCode(code), qty }))
    .filter((i) => i.product);
}
function addToCart(code, qty = 1) {
  const p = productByCode(code);
  if (!p) { toast('Không tìm thấy mã ' + code); return false; }
  const next = (state.cart.get(p.code) || 0) + qty;
  const available = p.availableQty != null ? p.availableQty : p.quantity;
  if (next > available) {
    toast(p.reservedQty
      ? `${p.code} còn ${p.quantity} chiếc nhưng ${p.reservedQty} chiếc đang giữ cho khách đặt`
      : `${p.code} chỉ còn ${p.quantity} chiếc`);
    return false;
  }
  if (next <= 0) state.cart.delete(p.code); else state.cart.set(p.code, next);
  return true;
}
function renderSell() {
  const items = cartItems();
  const total = items.reduce((a, i) => a + i.qty * i.product.salePrice, 0);
  const tapList = state.products
    .filter((p) => (p.availableQty != null ? p.availableQty : p.quantity) > 0 && matchesQuery(p, state.sellQuery))
    .slice(0, 24);
  $('.page[data-page="sell"]').innerHTML = `
    <div class="card">
      <h2>Quét mã QR trên tem</h2>
      <p class="sub">Quét liên tục từng tem, nghe tiếng bíp là đã vào giỏ. Chưa bấm xác nhận thì chưa trừ kho.</p>
      <div id="scanner-box"></div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn-primary" data-action="scan-start">📷 Mở camera quét</button>
        <button class="btn-secondary" data-action="scan-stop">Tắt camera</button>
      </div>
      <form id="manual-code" class="form-grid" style="margin-top:14px">
        <label>Hoặc nhập mã tay
          <input name="code" placeholder="Ví dụ AD101-DE-M" autocapitalize="characters" autocomplete="off"></label>
        <button class="btn-secondary" type="submit">Thêm mã vào giỏ</button>
      </form>
    </div>
    <div class="card">
      <h2>Giỏ bán</h2>
      ${items.length ? `<div class="list-rows">${items.map(({ product: p, qty }) => `
        <div class="cart-line">${thumbHtml(p)}
          <div style="flex:1;min-width:0"><strong>${esc(p.name)}</strong>
            <div class="muted small">${esc(p.colorName)} · Size ${esc(p.size)} · ${esc(p.code)} · còn ${p.quantity}</div></div>
          <div class="stepper">
            <button data-action="cart-dec" data-code="${esc(p.code)}" aria-label="Bớt">−</button>
            <strong>${qty}</strong>
            <button data-action="cart-inc" data-code="${esc(p.code)}" aria-label="Thêm">+</button>
          </div>
          <div class="money" style="min-width:74px;text-align:right">${fmtShort(qty * p.salePrice)}</div>
        </div>`).join('')}</div>
        <div class="cart-total"><span>Tổng thu</span><span>${fmt(total)}</span></div>
        <div class="form-grid" style="margin-top:14px">
          <button class="btn-primary" data-action="sell-confirm">✓ Xác nhận bán — trừ kho</button>
          <button class="btn-secondary" data-action="cart-clear">Xóa giỏ</button>
        </div>`
      : '<p class="muted" style="margin:0">Giỏ đang trống. Quét tem, nhập mã, hoặc bấm chọn mẫu bên dưới.</p>'}
      <button class="btn-ghost" data-action="sell-undo" style="margin-top:10px">↩ Hoàn tác lần bán gần nhất</button>
    </div>
    <h2 class="section-title">Bấm chọn tay</h2>
    <input id="sell-search" type="search" placeholder="Tìm mẫu để bấm chọn…" value="${esc(state.sellQuery)}" autocomplete="off">
    ${tapList.length ? `<div class="product-list">${tapList.map((p) => `
      <button class="product" type="button" data-action="tap-add" data-code="${esc(p.code)}">
        ${thumbHtml(p)}
        <span class="product-main"><span class="product-name">${esc(p.name)}</span>
          <span class="product-meta" style="display:block">
            <span class="dot" style="background:${esc(p.colorHex)}"></span>${esc(p.colorName)} · Size ${esc(p.size)}
            ${p.location ? ' · ' + esc(p.location) : ''}</span></span>
        <span class="product-side">${qtyBadge(p.quantity)}
          <span class="money" style="display:block;margin-top:6px">${fmtShort(p.salePrice)}</span></span>
      </button>`).join('')}</div>`
      : '<div class="card empty">Không có mẫu nào còn hàng khớp tìm kiếm.</div>'}

    <div class="card">
      <h2>📌 Khách đặt giữ hàng</h2>
      <p class="sub">Giữ hàng kèm tiền cọc — app không cho bán nhầm chiếc đã có khách giữ.</p>
      ${state.reservations.filter((r) => r.status === 'active').length
        ? `<div class="list-rows">${state.reservations.filter((r) => r.status === 'active').map((r) => `
          <div class="list-row"><div style="flex:1;min-width:0">
            <strong>${esc(r.customerName)}${r.phone ? ' · ' + esc(r.phone) : ''}</strong>
            <div class="muted small">${esc(r.name)} · ${esc(r.colorName)} · Size ${esc(r.size)} × ${r.qty}
              · cọc ${fmt(r.deposit)}${r.pickupDate ? ' · hẹn lấy ' + esc(r.pickupDate) : ''}</div></div>
            <button class="btn-ghost" data-action="reservation-complete" data-id="${r.id}">Khách lấy</button>
            <button class="btn-ghost" data-action="reservation-cancel" data-id="${r.id}">Hủy giữ</button>
          </div>`).join('')}</div>`
        : '<p class="muted" style="margin:0 0 12px">Chưa có khách nào đặt giữ.</p>'}
      <form id="reservation-form" class="form-grid" style="margin-top:12px">
        <div class="form-2">
          <label>Mã sản phẩm<input name="code" list="code-list" placeholder="AD101-DE-M" autocapitalize="characters" required></label>
          <label>Số lượng<input name="qty" type="number" inputmode="numeric" min="1" value="1" required></label>
        </div>
        <div class="form-2">
          <label>Tên khách<input name="customerName" placeholder="Chị Lan" required></label>
          <label>Số điện thoại<input name="phone" type="tel" placeholder="09…"></label>
        </div>
        <div class="form-2">
          <label>Tiền cọc (₫)<input name="deposit" type="number" inputmode="numeric" min="0" placeholder="200000"></label>
          <label>Ngày hẹn lấy<input name="pickupDate" type="date"></label>
        </div>
        <datalist id="code-list">${state.products.map((x) =>
          `<option value="${esc(x.code)}">${esc(x.name)} ${esc(x.colorName)} ${esc(x.size)}</option>`).join('')}</datalist>
        <button class="btn-secondary" type="submit">Giữ hàng cho khách</button>
      </form>
    </div>
    <div class="card">
      <h2>🔁 Đổi size / mẫu cho khách</h2>
      <p class="sub">Quét hoặc nhập mã áo khách trả và mã áo khách lấy, app cộng/trừ kho và tính chênh lệch.</p>
      <form id="exchange-form" class="form-grid">
        <div class="form-2">
          <label>Mã khách trả<input name="returnCode" list="code-list" placeholder="AD101-DE-S" autocapitalize="characters" required></label>
          <label>Mã khách lấy<input name="takeCode" list="code-list" placeholder="AD101-DE-M" autocapitalize="characters" required></label>
        </div>
        <label>Số lượng<input name="qty" type="number" inputmode="numeric" min="1" value="1" required></label>
        <button class="btn-secondary" type="submit">Xác nhận đổi</button>
      </form>
    </div>
  `;
  $('#manual-code').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = new FormData(e.target).get('code').trim().toUpperCase();
    if (code && addToCart(code)) { toast('Đã thêm ' + code); renderSell(); }
  });
  const search = $('#sell-search');
  search.addEventListener('input', () => {
    state.sellQuery = search.value;
    const pos = search.selectionStart;
    renderSell();
    const again = $('#sell-search');
    again.focus(); again.setSelectionRange(pos, pos);
  });
  $('#reservation-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/reservations', { method: 'POST', body: {
        code: f.get('code'), qty: +f.get('qty'), customerName: f.get('customerName'),
        phone: f.get('phone'), deposit: +f.get('deposit') || 0, pickupDate: f.get('pickupDate') || null,
      } });
      await refresh(false); renderSell(); toast('Đã giữ hàng cho khách');
    } catch (err) { toast(err.message); }
  });
  $('#exchange-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api('/api/exchange', { method: 'POST', body: {
        returnCode: f.get('returnCode'), takeCode: f.get('takeCode'), qty: +f.get('qty'),
      } });
      await refresh(false); renderSell();
      toast(r.diff > 0 ? `Đã đổi xong, khách bù thêm ${fmt(r.diff)}`
        : r.diff < 0 ? `Đã đổi xong, trả lại khách ${fmt(-r.diff)}` : 'Đã đổi xong, không chênh lệch giá');
    } catch (err) { toast(err.message); }
  });
  if (state.scannerStream) attachScannerVideo();
}
function attachScannerVideo() {
  const box = $('#scanner-box');
  if (!box || !state.scannerStream) return;
  box.innerHTML = '<div class="scanner"><video id="scanner-video" playsinline muted></video><div class="scanner-frame"></div></div>';
  const video = $('#scanner-video');
  video.srcObject = state.scannerStream;
  video.play().catch(() => {});
}
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator(); const gain = audioCtx.createGain();
    osc.frequency.value = 1568; gain.gain.value = 0.08;
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + 0.12);
  } catch { /* máy không hỗ trợ tiếng bíp */ }
}
async function startScanner() {
  if (state.scannerStream) { attachScannerVideo(); return; }
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Trình duyệt không hỗ trợ camera, hãy nhập mã tay'); return;
  }
  try {
    state.scannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }, audio: false,
    });
  } catch { toast('Chưa được cấp quyền camera. Hãy cho phép camera rồi thử lại.'); return; }
  attachScannerVideo();
  const detector = 'BarcodeDetector' in window
    ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  const canvas = document.createElement('canvas');
  const tick = async () => {
    if (!state.scannerStream) return;
    const video = $('#scanner-video');
    if (video && video.readyState >= 2) {
      let code = null;
      try {
        if (detector) {
          const found = await detector.detect(video);
          if (found.length) code = found[0].rawValue;
        } else if (window.jsQR) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const found = window.jsQR(img.data, img.width, img.height);
          if (found) code = found.data;
        }
      } catch { /* khung hình chưa sẵn sàng */ }
      if (code && Date.now() - state.lastScanAt > 1400) {
        state.lastScanAt = Date.now();
        const clean = String(code).trim().toUpperCase();
        if (addToCart(clean)) {
          navigator.vibrate?.(80);
          beep();
          const count = [...state.cart.values()].reduce((a, q) => a + q, 0);
          toast(`Đã quét ${clean} · giỏ có ${count} chiếc — quét tiếp tem khác nhé`);
          renderSell();
        }
      }
    }
    state.scannerTimer = setTimeout(tick, 220);
  };
  tick();
}
function stopScanner() {
  clearTimeout(state.scannerTimer);
  if (state.scannerStream) {
    state.scannerStream.getTracks().forEach((t) => t.stop());
    state.scannerStream = null;
  }
  const box = $('#scanner-box');
  if (box) box.innerHTML = '';
}

/* ---------- Nhập hàng ---------- */
function sizeRowHtml(size = 'M', qty = '') {
  return `<div class="size-row">
    <select class="size-name">${['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']
      .map((s) => `<option ${s === size ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <input class="size-qty" type="number" inputmode="numeric" min="0" placeholder="Số lượng" value="${qty}">
    <button class="icon-btn" type="button" data-action="size-remove" aria-label="Xóa dòng size">✕</button>
  </div>`;
}

/* ---------- cảnh báo trùng tên khi nhập hàng ---------- */
// Chuẩn hoá để so khớp: bỏ dấu, đ->d, thường hoá, gộp khoảng trắng/dấu câu.
// Nhờ vậy "Áo Dài Lụa Sen", "ao dai lua sen" và "ÁO  DÀI LỤA SEN" được coi là một.
function normalizeName(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function nameSimilarity(a, b) {
  const ta = new Set(a.split(' ').filter(Boolean));
  const tb = new Set(b.split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  const common = [...ta].filter((t) => tb.has(t)).length;
  return common / Math.max(ta.size, tb.size);
}
// Trả về { exact: [...], similar: [...] } — mỗi phần tử là một nhóm mẫu+màu đã có trong kho.
function findDuplicateGroups(name, colorName) {
  const nName = normalizeName(name); const nColor = normalizeName(colorName);
  if (!nName) return { exact: [], similar: [] };
  const groups = new Map();
  for (const p of state.products) {
    const key = normalizeName(p.name) + '|' + normalizeName(p.colorName);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const exact = []; const similar = [];
  for (const items of groups.values()) {
    const p0 = items[0];
    const gName = normalizeName(p0.name); const gColor = normalizeName(p0.colorName);
    if (gName === nName && gColor === nColor) exact.push(items);
    else if (gName === nName || nameSimilarity(gName, nName) >= 0.6) similar.push(items);
  }
  return { exact, similar: similar.slice(0, 3) };
}
function duplicateGroupLine(items) {
  const p0 = items[0];
  const stock = items.map((p) => `${p.size}: ${p.quantity}`).join(' · ');
  return `<strong>${esc(p0.name)}</strong> — ${esc(p0.colorName)} · tồn ${esc(stock)}`
    + ` · ${fmt(p0.salePrice)}${p0.location ? ' · ' + esc(p0.location) : ''}`
    + `<br><span class="muted small">${items.map((p) => esc(p.code)).join(', ')}</span>`;
}
function duplicateWarningHtml(name, colorName) {
  const { exact, similar } = findDuplicateGroups(name, colorName);
  if (!exact.length && !similar.length) return '';
  let html = '';
  if (exact.length) {
    html += `<div class="dup-warning"><strong>⚠️ Đã có sản phẩm trùng tên và màu trong kho</strong>`
      + exact.map((g) => `<p>${duplicateGroupLine(g)}</p>`).join('')
      + `<p>Nếu bấm duyệt, app sẽ <strong>cộng thêm số lượng vào mã cũ</strong> và giữ nguyên mã QR đã in, không tạo mã trùng. `
      + `Nếu đây là mẫu khác, hãy bấm “Sửa lại” và đổi tên mẫu cho khác đi.</p></div>`;
  }
  if (similar.length) {
    html += `<div class="dup-warning similar"><strong>Có mẫu tên giống trong kho — kiểm tra kẻo nhập trùng</strong>`
      + similar.map((g) => `<p>${duplicateGroupLine(g)}</p>`).join('')
      + `<p>Trùng tên nhưng khác màu thì app giữ chung số mẫu, tạo mã màu mới. Tên chỉ gần giống thì app tạo mẫu mới.</p></div>`;
  }
  return html;
}

function renderImport() {
  $('.page[data-page="import"]').innerHTML = `
    <div class="card">
      <h2>🎤 Nói để nhập nhanh</h2>
      <p class="sub">Ví dụ: “áo dài lụa sen màu đen, size S 10, size M 20, L 30,
        mua 300, bán 500, kệ 2, tầng 3 ô 5”. App tự phân loại rồi hiện màn duyệt —
        chưa bấm duyệt thì chưa lưu vào kho.</p>
      <button class="mic-btn" id="mic-btn" type="button">🎤 Bấm để nói</button>
      <div class="form-grid" style="margin-top:14px">
        <label>Hoặc dùng mic bàn phím đọc vào đây
          <textarea id="voice-text" placeholder="Đọc hoặc gõ câu nhập hàng vào đây…"></textarea></label>
        <div class="btn-row">
          <button class="btn-primary" data-action="voice-parse" type="button">Phân loại &amp; xem duyệt</button>
          <button class="btn-secondary" data-action="voice-sample" type="button">Thử câu mẫu</button>
        </div>
      </div>
    </div>
    <form id="import-form" class="card form-grid">
      <div><h2>Nhập tay</h2><p class="sub" style="margin-bottom:0">Điền form rồi xem lại trước khi lưu.</p></div>
      <label>Tên mẫu<input name="name" id="import-name" placeholder="Ví dụ: Áo Dài Lụa Sen" required></label>
      <div id="dup-hint"></div>
      <label>Màu vải (nhập tay tự do, không giới hạn bảng màu)
        <input name="colorName" id="import-color" placeholder="Ví dụ: Xanh ngọc, Hồng phấn, Tím Huế…" required></label>
      <div>
        <div class="muted small" style="font-weight:600;margin-bottom:8px">Chấm màu hiển thị</div>
        <div class="swatch-row" id="swatches">
          ${COLOR_SWATCHES.map(([name, hex]) =>
            `<button type="button" class="swatch" data-action="swatch" data-name="${esc(name)}" data-hex="${hex}"
              style="background:${hex}" title="${esc(name)}" aria-label="Màu ${esc(name)}"></button>`).join('')}
          <input type="color" class="color-input" id="import-color-hex" value="#c9a0b4" title="Tự chọn chấm màu">
        </div>
      </div>
      <div>
        <div class="muted small" style="font-weight:600;margin-bottom:8px">Size và số lượng</div>
        <div class="size-rows" id="size-rows">${sizeRowHtml('M', '')}</div>
        <button class="btn-ghost" type="button" data-action="size-add">＋ Thêm size</button>
      </div>
      <div class="form-2">
        ${isOwner() ? '<label>Giá mua (₫)<input name="costPrice" type="number" inputmode="numeric" min="0" placeholder="300000"></label>' : ''}
        <label>Giá bán (₫)<input name="salePrice" type="number" inputmode="numeric" min="0" placeholder="500000"></label>
      </div>
      <div class="form-3">
        <label>Kệ<input name="shelf" type="number" inputmode="numeric" placeholder="2"></label>
        <label>Tầng<input name="tier" type="number" inputmode="numeric" placeholder="3"></label>
        <label>Ô<input name="slot" type="number" inputmode="numeric" placeholder="5"></label>
      </div>
      <div>
        <div class="muted small" style="font-weight:600;margin-bottom:8px">Ảnh mẫu áo</div>
        <div class="photo-picker">
          <div id="import-photo-preview">${state.importPhoto
            ? `<img class="photo-preview" src="${state.importPhoto}" alt="Ảnh mẫu">`
            : '<div class="photo-preview thumb-placeholder" style="display:flex">👗</div>'}</div>
          <div class="form-grid" style="flex:1">
            <label class="btn-secondary" style="text-align:center">📷 Chụp / chọn ảnh
              <input type="file" accept="image/*" capture="environment" hidden id="import-photo-input"></label>
            ${state.importPhoto ? '<button class="btn-danger" type="button" data-action="import-photo-remove">Xóa ảnh</button>' : ''}
          </div>
        </div>
        <p class="muted small">Nhiều size nhập chung một lần dùng chung một ảnh này.</p>
      </div>
      <button class="btn-primary" type="submit">Xem lại &amp; duyệt nhập kho</button>
    </form>`;

  $('#mic-btn').addEventListener('click', startVoice);
  const updateDupHint = () => {
    $('#dup-hint').innerHTML = duplicateWarningHtml($('#import-name').value, $('#import-color').value);
  };
  $('#import-name').addEventListener('input', updateDupHint);
  $('#import-color').addEventListener('input', (e) => {
    $('#import-color-hex').value = guessColorHex(e.target.value);
    markSwatch(); updateDupHint();
  });
  $('#import-color-hex').addEventListener('input', markSwatch);
  $('#import-photo-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      state.importPhoto = await compressPhoto(file);
      renderImport();
      toast('Đã thêm ảnh mẫu');
    } catch { toast('Không đọc được ảnh này'); }
  });
  $('#import-form').addEventListener('submit', (e) => {
    e.preventDefault();
    openReview(readImportForm());
  });
  markSwatch();
}
function markSwatch() {
  const hex = ($('#import-color-hex')?.value || '').toLowerCase();
  $$('#swatches .swatch').forEach((s) =>
    s.classList.toggle('active', s.dataset.hex.toLowerCase() === hex));
}
function readImportForm() {
  const form = $('#import-form');
  const f = new FormData(form);
  const sizes = $$('#size-rows .size-row').map((row) => ({
    size: $('.size-name', row).value,
    qty: Math.round(+$('.size-qty', row).value || 0),
  })).filter((s) => s.qty > 0);
  const num = (v) => (v === '' || v == null ? null : Math.round(+v));
  return {
    name: String(f.get('name') || '').trim(),
    colorName: String(f.get('colorName') || '').trim(),
    colorHex: $('#import-color-hex').value,
    sizes,
    costPrice: isOwner() ? num(f.get('costPrice')) : null,
    salePrice: num(f.get('salePrice')),
    shelf: num(f.get('shelf')), tier: num(f.get('tier')), slot: num(f.get('slot')),
  };
}
function fillImportForm(d) {
  const form = $('#import-form');
  if (!form) return;
  form.elements.name.value = d.name || '';
  form.elements.colorName.value = d.colorName || '';
  $('#import-color-hex').value = d.colorHex || guessColorHex(d.colorName);
  if (isOwner() && form.elements.costPrice) form.elements.costPrice.value = d.costPrice ?? '';
  form.elements.salePrice.value = d.salePrice ?? '';
  form.elements.shelf.value = d.shelf ?? '';
  form.elements.tier.value = d.tier ?? '';
  form.elements.slot.value = d.slot ?? '';
  $('#size-rows').innerHTML = (d.sizes.length ? d.sizes : [{ size: 'M', qty: '' }])
    .map((s) => sizeRowHtml(s.size, s.qty)).join('');
  markSwatch();
}
function startVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('#mic-btn');
  if (!Recognition) {
    toast('Trình duyệt này chưa hỗ trợ nói trực tiếp — hãy dùng mic bàn phím đọc vào ô bên dưới');
    $('#voice-text').focus();
    return;
  }
  const rec = new Recognition();
  rec.lang = 'vi-VN';
  rec.interimResults = true;
  rec.continuous = false;
  btn.classList.add('listening');
  btn.textContent = '🔴 Đang nghe… nói xong app tự phân loại';
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (const result of e.results) {
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    $('#voice-text').value = (finalText + interim).trim();
  };
  rec.onerror = (e) => {
    btn.classList.remove('listening');
    btn.textContent = '🎤 Bấm để nói';
    toast(e.error === 'not-allowed'
      ? 'Chưa được cấp quyền micro. Hãy cho phép micro, hoặc dùng mic bàn phím.'
      : 'Chưa nghe rõ, thử nói lại hoặc dùng mic bàn phím nhé');
  };
  rec.onend = () => {
    btn.classList.remove('listening');
    btn.textContent = '🎤 Bấm để nói';
    const text = $('#voice-text').value.trim();
    if (text) classifyVoiceText(text);
  };
  rec.start();
}
function classifyVoiceText(text) {
  const parsed = window.KhoParser.parseVoiceInput(text);
  fillImportForm({ ...parsed, colorHex: guessColorHex(parsed.colorName) });
  openReview(readImportForm(), parsed);
}

/* Màn xem lại — chỉ lưu khi bấm "Duyệt & lưu vào kho" */
function openReview(draft, parsed) {
  const missing = [];
  if (!draft.name) missing.push('tên mẫu');
  if (!draft.colorName) missing.push('màu vải');
  if (!draft.sizes.length) missing.push('size và số lượng');
  if (isOwner() && !draft.costPrice) missing.push('giá mua');
  if (!draft.salePrice) missing.push('giá bán');
  if (draft.shelf == null || draft.tier == null || draft.slot == null) missing.push('vị trí kệ/tầng/ô');
  const location = draft.shelf != null && draft.tier != null && draft.slot != null
    ? `K${String(draft.shelf).padStart(2, '0')}-T${draft.tier}-O${String(draft.slot).padStart(2, '0')}` : null;
  const totalQty = draft.sizes.reduce((a, s) => a + s.qty, 0);
  const row = (k, v) => `<div class="review-row ${v ? '' : 'missing'}">
    <span class="k">${k}</span><span class="v">${v ? esc(v) : 'Chưa có — cần bổ sung'}</span></div>`;
  openSheet(`
    <h2>Xem lại trước khi lưu</h2>
    <p class="muted">App đã phân loại như dưới đây. Kiểm tra kỹ, đúng rồi mới bấm duyệt —
      chưa duyệt thì chưa có gì được lưu vào kho.</p>
    ${state.importPhoto ? `<img class="detail-photo" src="${state.importPhoto}" alt="Ảnh mẫu">` : ''}
    <div class="review-list">
      ${row('Tên mẫu', draft.name)}
      ${row('Màu vải', draft.colorName)}
      ${row('Size × số lượng', draft.sizes.map((s) => `${s.size} × ${s.qty}`).join(' · '))}
      ${row('Tổng số chiếc', totalQty ? String(totalQty) : null)}
      ${isOwner() ? row('Giá mua', draft.costPrice ? fmt(draft.costPrice) : null) : ''}
      ${row('Giá bán', draft.salePrice ? fmt(draft.salePrice) : null)}
      ${row('Vị trí kho', location)}
    </div>
    ${duplicateWarningHtml(draft.name, draft.colorName)}
    ${missing.length ? `<p style="margin:14px 0 0"><span class="chip warn">Còn thiếu: ${esc(missing.join(', '))}</span></p>` : ''}
    <div class="form-grid" style="margin-top:18px">
      <button class="btn-primary" id="approve-import" ${!draft.name || !draft.colorName || !draft.sizes.length ? 'disabled' : ''}>
        ${findDuplicateGroups(draft.name, draft.colorName).exact.length
          ? '✓ Duyệt — cộng vào mã cũ' : '✓ Duyệt &amp; lưu vào kho'}</button>
      <div class="btn-row">
        <button class="btn-secondary" data-action="close-sheet">✏️ Sửa lại</button>
        <button class="btn-secondary" data-action="voice-again">🎤 Nói lại</button>
      </div>
    </div>`);
  $('#approve-import').addEventListener('click', async () => {
    const btn = $('#approve-import');
    btn.disabled = true; btn.textContent = 'Đang lưu…';
    try {
      const result = await api('/api/import', {
        method: 'POST',
        body: { ...draft, imageDataUrl: state.importPhoto || undefined },
      });
      state.importPhoto = null;
      await refresh(false);
      toast(`Đã nhập ${result.totalQty} chiếc vào kho`);
      openPrintSheet(result.products, 'Nhập xong — in tem QR dán lên áo');
      if (state.tab === 'import') renderImport();
    } catch (e) {
      btn.disabled = false; btn.textContent = '✓ Duyệt & lưu vào kho';
      toast(e.message);
    }
  });
}

/* ---------- In tem QR ---------- */
function labelHtml(p, qrDataUrl, wMm, hMm) {
  return `<div class="label" style="width:${wMm}mm;height:${hMm}mm">
    <img src="${qrDataUrl}" alt="">
    <div class="label-text">
      <div class="label-name">${esc(p.name)}</div>
      <div>${esc(p.colorName)} · Size ${esc(p.size)}</div>
      <div class="label-price">${fmt(p.salePrice)}</div>
      <div>${esc(p.code)}${p.location ? ' · ' + esc(p.location) : ''}</div>
    </div></div>`;
}
function openPrintSheet(products, title = 'In tem QR') {
  if (!products.length) { toast('Chưa có sản phẩm nào để in tem'); return; }
  openSheet(`
    <h2>${esc(title)}</h2>
    <p class="muted">${products.length} mã · tem gồm tên mẫu, màu/size, giá bán, vị trí và QR chứa mã sản phẩm. Không có giá mua.</p>
    <div class="form-grid">
      <div class="form-2">
        <label>Khổ tem
          <select id="print-size">
            <option value="40x30">Tem nhiệt 40 × 30 mm</option>
            <option value="50x30">Tem nhiệt 50 × 30 mm</option>
            <option value="a4">Tờ A4 nhiều tem</option>
          </select></label>
        <label>Số tem mỗi mã
          <select id="print-qty-mode">
            <option value="stock">Theo tồn kho (mỗi chiếc 1 tem)</option>
            <option value="one">Mỗi mã 1 tem</option>
          </select></label>
      </div>
      <div class="label-preview" id="label-preview"></div>
      <p class="muted small" id="print-count"></p>
      <button class="btn-primary" id="print-download">⬇ Tải file in (mở rồi Ctrl+P)</button>
      <button class="btn-secondary" id="print-png">⬇ Tải ảnh PNG tem (gửi app máy in)</button>
      <button class="btn-secondary" data-action="close-sheet">Đóng</button>
    </div>`);
  const expand = () => {
    const mode = $('#print-qty-mode').value;
    const out = [];
    for (const p of products) {
      const n = mode === 'one' ? 1 : Math.max(0, p.quantity);
      for (let i = 0; i < n; i++) out.push(p);
    }
    return out;
  };
  const renderPreview = () => {
    const labels = expand();
    $('#print-count').textContent = `Tổng cộng ${labels.length} tem sẽ được in.`;
    $('#label-preview').innerHTML = labels.slice(0, 8).map((p) => `
      <div class="label-item"><span data-qr="${esc(p.code)}"></span>
        <span><strong>${esc(p.name)}</strong><br>${esc(p.colorName)} · Size ${esc(p.size)}<br>
        <strong>${fmt(p.salePrice)}</strong><br>${esc(p.code)}${p.location ? ' · ' + esc(p.location) : ''}</span></div>`).join('')
      + (labels.length > 8 ? `<span class="chip">… và ${labels.length - 8} tem nữa</span>` : '');
    $$('#label-preview [data-qr]').forEach((el) => el.appendChild(qrCanvas(el.dataset.qr, 160)));
  };
  $('#print-size').addEventListener('change', renderPreview);
  $('#print-qty-mode').addEventListener('change', renderPreview);
  renderPreview();

  $('#print-download').addEventListener('click', () => {
    const labels = expand();
    if (!labels.length) { toast('Không có tem nào (tồn kho bằng 0)'); return; }
    const size = $('#print-size').value;
    const qrCache = new Map();
    const qrUrl = (code) => {
      if (!qrCache.has(code)) qrCache.set(code, qrCanvas(code, 320).toDataURL('image/png'));
      return qrCache.get(code);
    };
    const isA4 = size === 'a4';
    const [w, h] = isA4 ? [52, 32] : size.split('x').map(Number);
    const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8">
      <title>Tem QR Áo dài Yến Chi</title><style>
      @page{size:${isA4 ? 'A4' : w + 'mm ' + h + 'mm'};margin:${isA4 ? '8mm' : '0'}}
      body{font-family:Arial,sans-serif;margin:0;color:#111}
      .hint{padding:14px;background:#fff7e6;border-bottom:1px solid #e5c07b;font-size:14px}
      @media print{.hint{display:none}}
      .sheet{display:flex;flex-wrap:wrap;gap:${isA4 ? '3mm' : '0'}}
      .label{display:flex;align-items:center;gap:2mm;padding:1.6mm;box-sizing:border-box;
        ${isA4 ? 'border:1px dashed #bbb;' : ''}page-break-inside:avoid;overflow:hidden}
      .label img{width:${h - 4}mm;height:${h - 4}mm}
      .label-text{font-size:${h <= 30 ? '8.5pt' : '9.5pt'};line-height:1.3;min-width:0}
      .label-name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .label-price{font-weight:800;font-size:11pt}
      </style></head><body>
      <div class="hint">Bấm <strong>Ctrl+P</strong> (trên điện thoại: Chia sẻ → In), chọn đúng khổ giấy
        <strong>${isA4 ? 'A4' : w + '×' + h + 'mm'}</strong>, tỉ lệ 100% rồi in.</div>
      <div class="sheet">${labels.map((p) => labelHtml(p, qrUrl(p.code), w, h)).join('')}</div>
      </body></html>`;
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'tem-qr-kho-ao-dai.html');
    toast('Đã tải file in tem');
  });

  $('#print-png').addEventListener('click', () => {
    const labels = expand();
    if (!labels.length) { toast('Không có tem nào (tồn kho bằng 0)'); return; }
    const labelW = 520, labelH = 390, cols = Math.min(4, labels.length);
    const rows = Math.ceil(labels.length / cols);
    const canvas = document.createElement('canvas');
    canvas.width = cols * labelW; canvas.height = rows * labelH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    labels.forEach((p, i) => {
      const x = (i % cols) * labelW, y = Math.floor(i / cols) * labelH;
      ctx.strokeStyle = '#ccc'; ctx.setLineDash([8, 6]);
      ctx.strokeRect(x + 4, y + 4, labelW - 8, labelH - 8);
      ctx.setLineDash([]);
      ctx.drawImage(qrCanvas(p.code, 300), x + 24, y + 45, 300, 300);
      ctx.fillStyle = '#111'; ctx.textAlign = 'left';
      ctx.font = 'bold 34px Arial'; ctx.fillText(truncate(p.name, 16), x + 340, y + 90, 165);
      ctx.font = '28px Arial';
      ctx.fillText(truncate(`${p.colorName} · ${p.size}`, 14), x + 340, y + 140, 165);
      ctx.font = 'bold 36px Arial'; ctx.fillText(fmtShort(p.salePrice), x + 340, y + 205, 165);
      ctx.font = '24px Arial'; ctx.fillText(p.code, x + 340, y + 260, 165);
      if (p.location) ctx.fillText(p.location, x + 340, y + 300, 165);
    });
    canvas.toBlob((blob) => {
      downloadBlob(blob, labels.length === 1 ? `tem-${labels[0].code}.png` : 'tem-qr-kho-ao-dai.png');
      toast('Đã tải ảnh PNG tem');
    }, 'image/png');
  });
}
function truncate(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}


/* ---------- Cho thuê + vòng đời thuê rồi bán ---------- */
const RENTAL_STATUS = { ready: 'Sẵn sàng', rented: 'Đang cho thuê', washing: 'Đang giặt',
  repair: 'Đang sửa', for_sale: 'Đang bán thanh lý', sold: 'Đã bán' };
function renderRental() {
  const items = state.rentalItems;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = state.activeRentals.filter((r) => r.dueDate && r.dueDate < today);
  const suggest = items.filter((i) => i.suggestSell);
  $('.page[data-page="rental"]').innerHTML = `
    ${overdue.length ? `<div class="card"><h2>⚠️ Quá hẹn trả (${overdue.length})</h2>
      <div class="list-rows">${overdue.map((r) => `<div class="list-row">
        <div style="flex:1"><strong>${esc(r.customerName)}${r.phone ? ' · ' + esc(r.phone) : ''}</strong>
        <div class="muted small">${esc(r.name)} · ${esc(r.code)} · hẹn trả ${esc(r.dueDate)}</div></div></div>`).join('')}
      </div></div>` : ''}
    ${suggest.length ? `<div class="card"><h2>💡 Nên chuyển sang bán thanh lý</h2>
      <p class="sub">Đã thuê từ 3 lượt trở lên. Bấm “Chuyển bán” ở thẻ áo bên dưới, giá gợi ý khoảng 65% giá gốc.</p></div>` : ''}
    <div class="card">
      <h2>Cho thuê áo</h2>
      <form id="rent-form" class="form-grid">
        <div class="form-2">
          <label>Mã áo thuê<input name="code" list="rental-code-list" placeholder="TH101-M" autocapitalize="characters" required></label>
          <label>Ngày hẹn trả<input name="dueDate" type="date"></label>
        </div>
        <div class="form-2">
          <label>Tên khách<input name="customerName" required></label>
          <label>Số điện thoại<input name="phone" type="tel"></label>
        </div>
        <div class="form-2">
          <label>Tiền thuê (₫)<input name="rentFee" type="number" inputmode="numeric" min="0" placeholder="Để trống = giá mặc định"></label>
          <label>Tiền cọc (₫)<input name="deposit" type="number" inputmode="numeric" min="0" placeholder="Để trống = cọc mặc định"></label>
        </div>
        <datalist id="rental-code-list">${items.filter((i) => i.status === 'ready').map((i) =>
          `<option value="${esc(i.code)}">${esc(i.name)} ${esc(i.colorName)} ${esc(i.size)}</option>`).join('')}</datalist>
        <button class="btn-primary" type="submit">Xác nhận cho thuê</button>
      </form>
      ${state.activeRentals.length ? `<h3 style="margin:18px 0 8px">Đang cho thuê (${state.activeRentals.length})</h3>
        <div class="list-rows">${state.activeRentals.map((r) => `
          <div class="list-row"><div style="flex:1;min-width:0">
            <strong>${esc(r.customerName)}${r.phone ? ' · ' + esc(r.phone) : ''}</strong>
            <div class="muted small">${esc(r.name)} · ${esc(r.colorName)} · Size ${esc(r.size)} · ${esc(r.code)}
              · thuê ${fmt(r.rentFee)} · cọc ${fmt(r.deposit)}${r.dueDate ? ' · hẹn trả ' + esc(r.dueDate) : ''}</div></div>
            <button class="btn-ghost" data-action="rental-return" data-code="${esc(r.code)}">Khách trả</button>
          </div>`).join('')}</div>` : ''}
    </div>
    <div class="card">
      <h2>Thêm áo cho thuê</h2>
      <form id="rental-add-form" class="form-grid">
        <label>Tên mẫu<input name="name" placeholder="Áo Dài Gấm Đỏ" required></label>
        <div class="form-3">
          <label>Màu<input name="colorName" placeholder="Đỏ đô"></label>
          <label>Size<select name="size">${['XS','S','M','L','XL','XXL'].map((x) =>
            `<option ${x === 'M' ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label>Số chiếc<input name="qty" type="number" inputmode="numeric" min="1" value="1"></label>
        </div>
        <div class="form-2">
          <label>Giá thuê/lượt (₫)<input name="rentPrice" type="number" inputmode="numeric" min="0" placeholder="300000"></label>
          <label>Cọc mặc định (₫)<input name="depositDefault" type="number" inputmode="numeric" min="0" placeholder="500000"></label>
        </div>
        <div class="form-2">
          ${isOwner() ? '<label>Giá mua (₫)<input name="costPrice" type="number" inputmode="numeric" min="0"></label>' : ''}
          <label>Giá bán gốc (₫)<input name="salePrice" type="number" inputmode="numeric" min="0" placeholder="1000000"></label>
        </div>
        <button class="btn-secondary" type="submit">Thêm vào kho thuê</button>
      </form>
      <form id="rental-from-stock-form" class="form-grid" style="margin-top:16px">
        <strong>Hoặc chuyển từ kho bán sang thuê</strong>
        <div class="form-2">
          <label>Mã kho bán<input name="code" placeholder="AD101-DE-M" autocapitalize="characters" required></label>
          <label>Số chiếc<input name="qty" type="number" inputmode="numeric" min="1" value="1"></label>
        </div>
        <div class="form-2">
          <label>Giá thuê/lượt (₫)<input name="rentPrice" type="number" inputmode="numeric" min="0"></label>
          <label>Cọc mặc định (₫)<input name="depositDefault" type="number" inputmode="numeric" min="0"></label>
        </div>
        <button class="btn-secondary" type="submit">Chuyển sang kho thuê</button>
      </form>
    </div>
    <h2 class="section-title">Kho cho thuê (${items.length} chiếc)</h2>
    ${items.length ? `<div class="product-list">${items.map((i) => `
      <div class="card" style="margin:0">
        <div style="display:flex;gap:12px;align-items:flex-start">${thumbHtml(i)}
          <div style="flex:1;min-width:0"><strong>${esc(i.name)}</strong>
            <div class="muted small"><span class="dot" style="background:${esc(i.colorHex)}"></span>
              ${esc(i.colorName)} · Size ${esc(i.size)} · ${esc(i.code)}</div>
            <div class="muted small">${RENTAL_STATUS[i.status] || i.status}
              · đã thuê ${i.rentCount} lượt · thu ${fmt(i.rentRevenue)}
              ${i.soldPrice ? ' · bán ' + fmt(i.soldPrice) : ''}
              ${i.lifetimeProfit != null && i.status === 'sold' ? ' · lãi tổng ' + fmt(i.lifetimeProfit) : ''}</div>
            ${i.suggestSell ? `<div class="muted small" style="color:var(--amber);font-weight:700">
              💡 Nên chuyển bán, giá gợi ý ${fmt(i.suggestedSalePrice)}</div>` : ''}
          </div>
          <div style="text-align:right"><strong>${fmtShort(i.rentPrice)}</strong>
            <div class="muted small">/lượt thuê</div></div>
        </div>
        <div class="btn-row" style="margin-top:12px;flex-wrap:wrap">
          ${i.status === 'washing' ? `<button class="btn-secondary" data-action="rental-status" data-id="${i.id}" data-status="ready">Giặt xong</button>` : ''}
          ${i.status === 'ready' ? `<button class="btn-secondary" data-action="rental-status" data-id="${i.id}" data-status="repair">Đưa đi sửa</button>` : ''}
          ${i.status === 'repair' ? `<button class="btn-secondary" data-action="rental-status" data-id="${i.id}" data-status="ready">Sửa xong</button>` : ''}
          ${['ready','washing'].includes(i.status) ? `<button class="btn-secondary" data-action="rental-convert" data-id="${i.id}" data-price="${i.suggestedSalePrice}">Chuyển bán thanh lý</button>` : ''}
          ${i.status === 'for_sale' ? `<button class="btn-primary" data-action="rental-sell" data-id="${i.id}" data-price="${i.salePrice}">Bán ${fmt(i.salePrice)}</button>` : ''}
          <button class="btn-ghost" data-action="rental-print" data-code="${esc(i.code)}">In tem QR</button>
        </div>
      </div>`).join('')}</div>`
      : '<div class="card empty"><span class="big">👗</span>Kho thuê đang trống. Thêm áo cho thuê ở form trên nhé.</div>'}
  `;
  const submit = (id, fn) => { const f = $(id); if (f) f.addEventListener('submit', fn); };
  submit('#rent-form', async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      const r = await api('/api/rental/rent', { method: 'POST', body: {
        code: f.get('code'), customerName: f.get('customerName'), phone: f.get('phone'),
        dueDate: f.get('dueDate') || null,
        rentFee: f.get('rentFee') === '' ? null : +f.get('rentFee'),
        deposit: f.get('deposit') === '' ? null : +f.get('deposit'),
      } });
      await refresh(false); renderRental();
      toast(`Đã cho thuê, thu ${fmt(r.totalCollect)} (thuê ${fmt(r.rentFee)} + cọc ${fmt(r.deposit)})`);
    } catch (err) { toast(err.message); }
  });
  submit('#rental-add-form', async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      const r = await api('/api/rental/items', { method: 'POST', body: {
        name: f.get('name'), colorName: f.get('colorName'), size: f.get('size'), qty: +f.get('qty'),
        rentPrice: +f.get('rentPrice') || 0, depositDefault: +f.get('depositDefault') || 0,
        costPrice: +f.get('costPrice') || 0, salePrice: +f.get('salePrice') || 0,
        colorHex: guessColorHex(f.get('colorName')),
      } });
      await refresh(false); renderRental(); toast('Đã thêm áo thuê: ' + r.codes.join(', '));
    } catch (err) { toast(err.message); }
  });
  submit('#rental-from-stock-form', async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      const r = await api('/api/rental/from-stock', { method: 'POST', body: {
        code: f.get('code'), qty: +f.get('qty'),
        rentPrice: +f.get('rentPrice') || 0, depositDefault: +f.get('depositDefault') || 0,
      } });
      await refresh(false); renderRental(); toast('Đã chuyển sang kho thuê: ' + r.codes.join(', '));
    } catch (err) { toast(err.message); }
  });
}

/* ---------- Báo cáo ---------- */
const TYPE_VI = { import: 'Nhập', sale: 'Bán', return: 'Trả hàng', adjust: 'Điều chỉnh', undo_sale: 'Hoàn tác bán' };
function renderReports() {
  const r = state.reports;
  if (!r) return;
  const maxRevenue = Math.max(1, ...r.last7.map((d) => d.revenue));
  $('.page[data-page="reports"]').innerHTML = `
    <div class="stat-grid">
      <div class="stat hero"><div class="label">Doanh thu hôm nay</div>
        <div class="value">${fmtShort(r.today.revenue)}</div><div class="hint">${r.today.sold} chiếc đã bán</div></div>
      ${isOwner() ? `<div class="stat"><div class="label">Lãi hôm nay</div>
        <div class="value">${fmtShort(r.today.profit)}</div><div class="hint">Sau giá vốn</div></div>` : ''}
      <div class="stat"><div class="label">Tồn kho</div>
        <div class="value">${r.totals.qty} chiếc</div><div class="hint">${r.totals.codes} mã</div></div>
      <div class="stat"><div class="label">Giá trị kho</div>
        <div class="value">${fmtShort(r.totals.valueSale)}</div>
        <div class="hint">${isOwner() ? 'Giá vốn ' + fmtShort(r.totals.valueCost) : 'Theo giá bán'}</div></div>
    </div>
    <div class="card"><h2>Doanh thu 7 ngày</h2>
      ${r.last7.length ? `<div class="bar-chart">${r.last7.map((d) => `
        <div class="bar-row"><span>${esc(d.day.slice(5))}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, d.revenue / maxRevenue * 100)}%"></div></div>
          <strong>${fmtShort(d.revenue)}</strong></div>`).join('')}</div>`
        : '<p class="muted" style="margin:0">Chưa có doanh thu trong 7 ngày qua.</p>'}
    </div>
    ${r.topSellers.length ? `<div class="card"><h2>Mẫu bán chạy (30 ngày)</h2>
      <div class="list-rows">${r.topSellers.map((t) => {
        const p = productByCode(t.code) || t;
        return `<div class="list-row">${thumbHtml(p)}
          <div style="flex:1;min-width:0"><strong>${esc(t.name)}</strong>
            <div class="muted small">${esc(t.colorName)} · Size ${esc(t.size)} · ${esc(t.code)}</div></div>
          <div style="text-align:right"><strong>${t.sold} chiếc</strong>
            <div class="muted small">${fmtShort(t.revenue)}</div></div></div>`;
      }).join('')}</div></div>` : ''}
    ${r.reorder && r.reorder.length ? `<div class="card"><h2>⚠️ Sắp hết theo tốc độ bán — gợi ý nhập thêm</h2>
      <div class="list-rows">${r.reorder.map((x) => `
        <div class="list-row">${thumbHtml(x)}
          <div style="flex:1;min-width:0"><strong>${esc(x.name)}</strong>
            <div class="muted small">${esc(x.colorName)} · Size ${esc(x.size)} · còn ${x.quantity}
              · bán ${x.sold30} chiếc/30 ngày · khoảng ${x.daysLeft} ngày nữa hết</div></div>
          <div style="text-align:right"><strong>Nhập thêm ~${x.suggestQty}</strong>
            <div class="muted small">đủ bán 30 ngày</div></div></div>`).join('')}</div></div>` : ''}
    ${r.slowStock.length ? `<h2 class="section-title">Tồn lâu trên 60 ngày</h2>
      <div class="product-list">${r.slowStock.map(productCard).join('')}</div>` : ''}
    ${r.lowStock.length ? `<h2 class="section-title">Sắp hết hàng</h2>
      <div class="product-list">${r.lowStock.map(productCard).join('')}</div>` : ''}
    ${r.byShelf.length ? `<div class="card"><h2>Giá trị theo kệ</h2>
      <div class="list-rows">${r.byShelf.map((s) => `
        <div class="list-row"><div style="flex:1"><strong>Kệ ${s.shelf}</strong>
          <div class="muted small">${s.codes} mã · ${s.qty} chiếc</div></div>
          <strong>${fmtShort(s.value)}</strong></div>`).join('')}</div></div>` : ''}
    <div class="card"><h2>Lịch sử xuất nhập gần đây</h2>
      ${state.movements.length ? `<div class="list-rows">${state.movements.slice(0, 20).map((m) => `
        <div class="list-row"><div style="flex:1;min-width:0">
          <strong>${esc(TYPE_VI[m.type] || m.type)} · ${esc(m.name)}</strong>
          <div class="muted small">${esc(m.code)} · ${esc(m.colorName)} · Size ${esc(m.size)}
            · ${esc(m.username)} · ${esc(String(m.createdAt).slice(0, 16))}</div></div>
          <strong style="color:${m.qtyDelta >= 0 ? 'var(--green)' : 'var(--red)'}">
            ${m.qtyDelta >= 0 ? '+' : ''}${m.qtyDelta}</strong></div>`).join('')}</div>`
        : '<p class="muted" style="margin:0">Chưa có lịch sử.</p>'}
    </div>
    ${isOwner() ? `<div class="card"><h2>Sao lưu dữ liệu</h2>
      <p class="sub">Tải file CSV mở bằng Excel. Nên sao lưu định kỳ và giữ một bản ngoài app.</p>
      <div class="btn-row">
        <a class="btn-secondary" style="text-align:center;text-decoration:none" href="/api/export/products.csv">⬇ Tồn kho (CSV)</a>
        <a class="btn-secondary" style="text-align:center;text-decoration:none" href="/api/export/movements.csv">⬇ Lịch sử (CSV)</a>
      </div></div>` : ''}
  `;
}

/* ---------- Tài khoản ---------- */
async function openAccount() {
  const u = state.user;
  let usersHtml = '';
  if (isOwner()) {
    try {
      const { users } = await api('/api/users');
      usersHtml = `<h3 style="margin:20px 0 8px">Tài khoản trong shop</h3>
        <div class="list-rows">${users.map((x) => `
          <div class="list-row"><div style="flex:1"><strong>${esc(x.display_name)}</strong>
            <div class="muted small">@${esc(x.username)} · ${x.role === 'owner' ? 'Chủ shop' : 'Nhân viên'}${x.active ? '' : ' · đã khóa'}</div></div>
            ${x.id !== u.id ? `<button class="btn-ghost" data-action="user-toggle" data-id="${x.id}" data-active="${x.active ? 0 : 1}">
              ${x.active ? 'Khóa' : 'Mở khóa'}</button>
            <button class="btn-ghost" data-action="user-reset" data-id="${x.id}">Đặt lại mật khẩu</button>` : ''}
          </div>`).join('')}</div>
        <form id="new-user-form" class="form-grid" style="margin-top:14px">
          <strong>Thêm tài khoản nhân viên</strong>
          <label>Tên hiển thị<input name="displayName" placeholder="Ví dụ: Bạn Hoa"></label>
          <div class="form-2">
            <label>Tên đăng nhập<input name="username" autocapitalize="none" required></label>
            <label>Mật khẩu<input name="password" type="text" required placeholder="Ít nhất 6 ký tự"></label>
          </div>
          <button class="btn-secondary" type="submit">Tạo tài khoản nhân viên</button>
          <p class="muted small" style="margin:0">Nhân viên bán hàng, nhập hàng được nhưng không thấy giá mua và lãi.</p>
        </form>`;
    } catch (e) { usersHtml = `<p class="form-error">${esc(e.message)}</p>`; }
  }
  openSheet(`
    <h2>${esc(u.displayName)}</h2>
    <p class="muted">@${esc(u.username)} · ${u.role === 'owner' ? 'Chủ shop' : 'Nhân viên'}</p>
    ${usersHtml}
    <div class="form-grid" style="margin-top:20px">
      <button class="btn-danger" data-action="logout">Đăng xuất</button>
      <button class="btn-secondary" data-action="close-sheet">Đóng</button>
    </div>`);
  const form = $('#new-user-form');
  if (form) form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    try {
      await api('/api/users', {
        method: 'POST',
        body: { displayName: f.get('displayName'), username: f.get('username'),
          password: f.get('password'), role: 'staff' },
      });
      toast('Đã tạo tài khoản nhân viên');
      openAccount();
    } catch (err) { toast(err.message); }
  });
}
$('#user-chip').addEventListener('click', openAccount);

/* ---------- xử lý bấm nút toàn app ---------- */
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const code = btn.dataset.code;
  try {
    switch (action) {
      case 'goto': switchTab(btn.dataset.tab); break;
      case 'close-sheet': closeSheet(); break;
      case 'filter-low': state.stockLow = !state.stockLow; renderStock(); break;
      case 'filter-size':
        state.stockSize = state.stockSize === btn.dataset.value ? '' : btn.dataset.value;
        renderStock(); break;
      case 'filter-color':
        state.stockColor = state.stockColor === btn.dataset.value ? '' : btn.dataset.value;
        renderStock(); break;
      case 'filter-shelf':
        state.stockShelf = state.stockShelf === btn.dataset.value ? '' : btn.dataset.value;
        renderStock(); break;
      case 'filter-clear':
        state.stockQuery = ''; state.stockSize = ''; state.stockColor = '';
        state.stockShelf = ''; state.stockLow = false; renderStock(); break;
      case 'detail': openDetail(code); break;
      case 'edit-product': openEditProduct(code); break;
      case 'add-cart':
        if (addToCart(code)) { closeSheet(); switchTab('sell'); toast('Đã thêm ' + code + ' vào giỏ'); }
        break;
      case 'tap-add':
        if (addToCart(code)) { toast('Đã thêm ' + code + ' vào giỏ'); renderSell(); }
        break;
      case 'cart-inc': addToCart(code); renderSell(); break;
      case 'cart-dec': addToCart(code, -1); renderSell(); break;
      case 'cart-clear': state.cart.clear(); renderSell(); break;
      case 'scan-start': await startScanner(); break;
      case 'scan-stop': stopScanner(); renderSell(); break;
      case 'sell-confirm': {
        const items = [...state.cart.entries()].map(([c, qty]) => ({ code: c, qty }));
        if (!items.length) break;
        btn.disabled = true;
        const result = await api('/api/sell', { method: 'POST', body: { items } });
        state.cart.clear();
        await refresh(false);
        renderSell();
        toast(`Đã bán xong, thu ${fmt(result.revenue)}${result.profit != null ? ' · lãi ' + fmt(result.profit) : ''}`);
        break;
      }
      case 'rental-return': {
        const late = prompt('Phí trễ/hư hỏng trừ vào cọc (để trống nếu không có):', '');
        const r = await api('/api/rental/return', { method: 'POST',
          body: { code, damageFee: +late || 0 } });
        await refresh(false); renderRental();
        toast(`Khách đã trả, hoàn cọc ${fmt(r.depositBack)}${r.extraCollect ? ', thu thêm ' + fmt(r.extraCollect) : ''}. Áo chuyển sang giặt.${r.suggestSell ? ' Đã thuê 3 lượt, nên chuyển bán thanh lý.' : ''}`);
        break;
      }
      case 'rental-status':
        await api(`/api/rental/items/${btn.dataset.id}/status`,
          { method: 'POST', body: { status: btn.dataset.status } });
        await refresh(false); renderRental(); break;
      case 'rental-convert': {
        const price = prompt('Giá bán thanh lý (₫):', btn.dataset.price);
        if (!price) break;
        await api(`/api/rental/items/${btn.dataset.id}/convert-sale`,
          { method: 'POST', body: { salePrice: +price } });
        await refresh(false); renderRental(); toast('Đã chuyển sang bán thanh lý');
        break;
      }
      case 'rental-sell': {
        const price = prompt('Giá bán thực tế (₫):', btn.dataset.price);
        if (!price) break;
        const r = await api(`/api/rental/items/${btn.dataset.id}/sell`,
          { method: 'POST', body: { price: +price } });
        await refresh(false); renderRental();
        toast(`Đã bán thanh lý ${fmt(r.soldPrice)}${r.lifetimeProfit != null ? ' · lãi tổng chiếc này ' + fmt(r.lifetimeProfit) : ''}`);
        break;
      }
      case 'rental-print': {
        const i = state.rentalItems.find((x) => x.code === code);
        if (i) openPrintSheet([{ ...i, quantity: 1, location: '' }], 'In tem QR áo cho thuê');
        break;
      }
      case 'reservation-complete': {
        const r = await api(`/api/reservations/${btn.dataset.id}/complete`, { method: 'POST', body: {} });
        await refresh(false); renderSell();
        toast(`Khách đã lấy hàng, thu thêm ${fmt(Math.max(0, r.remaining))} (đã trừ cọc ${fmt(r.deposit)})`);
        break;
      }
      case 'reservation-cancel': {
        await api(`/api/reservations/${btn.dataset.id}/cancel`, { method: 'POST', body: {} });
        await refresh(false); renderSell(); toast('Đã hủy giữ hàng');
        break;
      }
      case 'sell-undo': {
        const result = await api('/api/sell/undo', { method: 'POST', body: {} });
        await refresh(false); renderSell();
        toast('Đã hoàn tác: ' + result.restored.map((r) => `${r.code} +${r.qty}`).join(', '));
        break;
      }
      case 'return-one': {
        const qty = prompt('Số chiếc khách trả cho mã ' + code + ':', '1');
        if (!qty) break;
        await api('/api/return', { method: 'POST', body: { code, qty: +qty } });
        await refresh(false); openDetail(code);
        toast('Đã cộng lại tồn cho ' + code);
        break;
      }
      case 'adjust': {
        const delta = prompt('Điều chỉnh tồn ' + code + ' (số dương cộng thêm, số âm trừ bớt):', '');
        if (!delta) break;
        await api(`/api/products/${productByCode(code).id}/adjust`,
          { method: 'POST', body: { delta: +delta } });
        await refresh(false); openDetail(code);
        toast('Đã điều chỉnh tồn');
        break;
      }
      case 'remove-photo': {
        const p = productByCode(code);
        await api(`/api/products/${p.id}/image`, { method: 'POST', body: {} });
        await refresh(false); openDetail(code);
        toast('Đã xóa ảnh mẫu');
        break;
      }
      case 'print-all': openPrintSheet(state.products.filter((p) => p.quantity > 0), 'In tem QR toàn kho'); break;
      case 'print-one': openPrintSheet([productByCode(code)], 'In tem ' + code); break;
      case 'swatch': {
        $('#import-color').value = btn.dataset.name;
        $('#import-color-hex').value = btn.dataset.hex;
        markSwatch();
        break;
      }
      case 'size-add': $('#size-rows').insertAdjacentHTML('beforeend', sizeRowHtml('M', '')); break;
      case 'size-remove': {
        const rows = $$('#size-rows .size-row');
        if (rows.length > 1) btn.closest('.size-row').remove();
        break;
      }
      case 'import-photo-remove': state.importPhoto = null; renderImport(); break;
      case 'voice-sample':
        $('#voice-text').value = 'áo dài lụa sen màu đen, size S 10, size M 20, L 30, mua 300, bán 500, kệ 2, tầng 3 ô 5';
        classifyVoiceText($('#voice-text').value);
        break;
      case 'voice-parse': {
        const text = $('#voice-text').value.trim();
        if (!text) { toast('Hãy nói hoặc gõ câu nhập hàng trước'); break; }
        classifyVoiceText(text);
        break;
      }
      case 'voice-again':
        closeSheet(); switchTab('import');
        setTimeout(() => $('#mic-btn')?.click(), 250);
        break;
      case 'logout':
        stopScanner();
        await api('/api/logout', { method: 'POST', body: {} });
        location.reload();
        break;
      case 'user-toggle':
        await api(`/api/users/${btn.dataset.id}/active`,
          { method: 'POST', body: { active: btn.dataset.active === '1' } });
        openAccount();
        break;
      case 'user-reset': {
        const password = prompt('Mật khẩu mới cho tài khoản này (ít nhất 6 ký tự):');
        if (!password) break;
        await api(`/api/users/${btn.dataset.id}/password`, { method: 'POST', body: { password } });
        toast('Đã đặt lại mật khẩu');
        break;
      }
    }
  } catch (err) {
    toast(err.message);
    if (action === 'sell-confirm') renderSell();
  }
});

/* ---------- đăng nhập / khởi động ---------- */
function showAuth() {
  $('#auth-screen').hidden = false;
  $('#main-screen').hidden = true;
  const setup = state.setupRequired;
  $('#auth-subtitle').textContent = setup
    ? 'Thiết lập lần đầu — tạo tài khoản chủ shop'
    : 'Đăng nhập để quản lý kho';
  $('#auth-name-wrap').hidden = !setup;
  $('#auth-submit').textContent = setup ? 'Tạo tài khoản chủ shop' : 'Đăng nhập';
  $('#auth-password').autocomplete = setup ? 'new-password' : 'current-password';
  $('#auth-note').textContent = setup
    ? 'Tài khoản này là chủ shop: xem được giá mua, lãi và tạo thêm tài khoản nhân viên.'
    : 'Quên mật khẩu? Chủ shop đặt lại được trong phần tài khoản.';
}
$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#auth-submit');
  btn.disabled = true;
  $('#auth-error').hidden = true;
  try {
    const body = {
      displayName: $('#auth-name').value.trim(),
      username: $('#auth-username').value.trim(),
      password: $('#auth-password').value,
    };
    const result = await api(state.setupRequired ? '/api/setup' : '/api/login',
      { method: 'POST', body });
    state.user = result.user;
    state.setupRequired = false;
    await enterApp();
  } catch (err) {
    const el = $('#auth-error');
    el.textContent = err.message; el.hidden = false;
  } finally { btn.disabled = false; }
});
async function enterApp() {
  $('#auth-screen').hidden = true;
  $('#main-screen').hidden = false;
  $('#user-chip').textContent = `${state.user.displayName} · ${isOwner() ? 'Chủ shop' : 'Nhân viên'}`;
  await refresh(false);
  switchTab('home');
}
(async function init() {
  try {
    const status = await api('/api/status');
    state.setupRequired = status.setupRequired;
    state.user = status.user;
    if (state.user) await enterApp();
    else showAuth();
  } catch {
    showAuth();
    const el = $('#auth-error');
    el.textContent = 'Chưa kết nối được máy chủ. Kiểm tra mạng rồi tải lại trang.';
    el.hidden = false;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
