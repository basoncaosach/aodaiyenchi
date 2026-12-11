import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/parser.js';
const { parseVoiceInput } = globalThis.KhoParser;

test('câu mẫu của người dùng', () => {
  const r = parseVoiceInput('áo dài lụa sen màu đen, size s 10, size M20, L 30, mua 300, bán 500, kệ 2, tầng 3 ô 5');
  assert.equal(r.name, 'Áo Dài Lụa Sen');
  assert.equal(r.colorName, 'Đen');
  assert.deepEqual(r.sizes, [
    { size: 'S', qty: 10 }, { size: 'M', qty: 20 }, { size: 'L', qty: 30 },
  ]);
  assert.equal(r.costPrice, 300000);
  assert.equal(r.salePrice, 500000);
  assert.equal(r.shelf, 2); assert.equal(r.tier, 3); assert.equal(r.slot, 5);
  assert.deepEqual(r.missing, []);
});

test('màu tự do nhiều chữ', () => {
  const r = parseVoiceInput('áo dài gấm hoa màu xanh ngọc size M 5 mua 450 bán 850 kệ 1 tầng 2 ô 3');
  assert.equal(r.colorName, 'Xanh Ngọc');
  assert.equal(r.name, 'Áo Dài Gấm Hoa');
  assert.deepEqual(r.sizes, [{ size: 'M', qty: 5 }]);
});

test('màu hồng phấn, tím huế, vàng mơ', () => {
  assert.equal(parseVoiceInput('áo dài voan màu hồng phấn size S 3 mua 200 bán 400').colorName, 'Hồng Phấn');
  assert.equal(parseVoiceInput('áo dài lụa màu tím huế size L 2 mua 200 bán 400').colorName, 'Tím Huế');
  assert.equal(parseVoiceInput('áo dài tơ màu vàng mơ size M 2 mua 200 bán 400').colorName, 'Vàng Mơ');
});

test('giá 1 triệu 2 và 650.000', () => {
  const r = parseVoiceInput('áo dài đính đá màu đỏ size M 4 mua 650.000 bán 1 triệu 2 kệ 3 tầng 1 ô 2');
  assert.equal(r.costPrice, 650000);
  assert.equal(r.salePrice, 1200000);
});

test('giá số đọc bằng chữ', () => {
  const r = parseVoiceInput('áo dài lụa sen màu trắng size M 10 mua ba trăm bán năm trăm kệ 2 tầng 3 ô 5');
  assert.equal(r.costPrice, 300000);
  assert.equal(r.salePrice, 500000);
  const r2 = parseVoiceInput('áo dài gấm màu vàng size L 2 mua một triệu hai bán hai triệu');
  assert.equal(r2.costPrice, 1200000);
  assert.equal(r2.salePrice, 2000000);
});

test('20 chiếc size M', () => {
  const r = parseVoiceInput('áo dài cách tân màu be 20 chiếc size M 10 chiếc size L mua 250 bán 450 kệ 1 tầng 1 ô 1');
  assert.deepEqual(r.sizes, [{ size: 'M', qty: 20 }, { size: 'L', qty: 10 }]);
});

test('size đọc kiểu em / el / ét', () => {
  const r = parseVoiceInput('áo dài lụa màu đen size ét 5 size em 10 size el 7 mua 300 bán 500');
  assert.deepEqual(r.sizes, [
    { size: 'S', qty: 5 }, { size: 'M', qty: 10 }, { size: 'L', qty: 7 },
  ]);
});

test('số lượng đọc bằng chữ', () => {
  const r = parseVoiceInput('áo dài lụa màu đen size M hai mươi size L mười lăm mua 300 bán 500');
  assert.deepEqual(r.sizes, [{ size: 'M', qty: 20 }, { size: 'L', qty: 15 }]);
});

test('mã vị trí K01-T3-O01', () => {
  const r = parseVoiceInput('áo dài gấm màu đỏ size M 5 mua 400 bán 700 K01-T3-O01');
  assert.equal(r.shelf, 1); assert.equal(r.tier, 3); assert.equal(r.slot, 1);
});

test('vị trí đọc bằng chữ', () => {
  const r = parseVoiceInput('áo dài gấm màu đỏ size M 5 mua 400 bán 700 kệ hai tầng ba ô năm');
  assert.equal(r.shelf, 2); assert.equal(r.tier, 3); assert.equal(r.slot, 5);
});

test('thiếu mục thì báo missing, không bịa', () => {
  const r = parseVoiceInput('áo dài lụa sen màu đen');
  assert.equal(r.name, 'Áo Dài Lụa Sen');
  assert.ok(r.missing.includes('size và số lượng'));
  assert.ok(r.missing.includes('giá mua'));
  assert.ok(r.missing.includes('vị trí kệ/tầng/ô'));
});

test('giá viết 300k / 1,2 triệu', () => {
  const r = parseVoiceInput('áo dài gấm màu đỏ size M 5 mua 300k bán 1,2 triệu');
  assert.equal(r.costPrice, 300000);
  assert.equal(r.salePrice, 1200000);
});
