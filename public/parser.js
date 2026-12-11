/* Kho Áo Dài — bộ phân loại câu nói tiếng Việt thành dữ liệu nhập kho.
   Dùng được cả trong trình duyệt (window.KhoParser) lẫn Node (module.exports) để test. */
(function (global) {
  'use strict';

  var DIGITS = {
    'không': 0, 'một': 1, 'mốt': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'tư': 4,
    'năm': 5, 'lăm': 5, 'sáu': 6, 'bảy': 7, 'bẩy': 7, 'tám': 8, 'chín': 9, 'mười': 10
  };

  // Đọc số viết bằng chữ tiếng Việt: "hai mươi", "ba trăm", "một triệu hai", "hai mươi lăm"...
  // Trả về { value, rest } hoặc null. Hỗ trợ tới hàng triệu.
  function parseWordNumber(words, start) {
    var i = start, total = 0, current = 0, seen = false, lastScale = Infinity;
    var scales = { 'trăm': 100, 'nghìn': 1000, 'ngàn': 1000, 'triệu': 1000000 };
    while (i < words.length) {
      var w = words[i];
      if (Object.prototype.hasOwnProperty.call(DIGITS, w)) {
        var d = DIGITS[w];
        if (w === 'mười') { current += 10; }
        else if (current % 100 >= 10 && current % 10 === 0 && d < 10) { current += d; }
        else { current += d; }
        seen = true; i++;
      } else if (w === 'mươi') {
        // "hai mươi": chữ số trước đó nhân 10
        var ones = current % 10;
        current = current - ones + ones * 10;
        seen = true; i++;
      } else if (w === 'lẻ' || w === 'linh') {
        i++;
      } else if (Object.prototype.hasOwnProperty.call(scales, w)) {
        var s = scales[w];
        if (s >= lastScale && s !== 100) break;
        if (current === 0) current = 1;
        if (s === 100) { current *= 100; }
        else { total += current * s; current = 0; lastScale = s; }
        seen = true; i++;
      } else break;
    }
    if (!seen) return null;
    var value = total + current;
    // "một triệu hai" = 1.200.000 (hai hiểu là hai trăm nghìn)
    if (lastScale === 1000000 && current > 0 && current < 10) value = total + current * 100000;
    else if (lastScale === 1000000 && current >= 10 && current < 100) value = total + current * 10000;
    return { value: value, next: i };
  }

  // Đọc một khoản tiền tại vị trí bắt đầu trong chuỗi (đã lower-case).
  // Hỗ trợ: 300 | 300k | 300 nghìn | 300.000 | 1 triệu 2 | 1,2 triệu | ba trăm | một triệu hai
  function parseMoneyAt(text, start) {
    var rest = text.slice(start).replace(/^\s*(là|:|=)?\s*/, '');
    var m;
    // Số thập phân + triệu: "1,2 triệu", "1.5 triệu"
    m = rest.match(/^(\d+)[.,](\d+)\s*(triệu|tr)\b/);
    if (m) return Math.round(parseFloat(m[1] + '.' + m[2]) * 1000000);
    // "1 triệu 2" / "2 triệu rưỡi" / "1 triệu 200"
    m = rest.match(/^(\d+)\s*(triệu|tr)\b\s*(rưỡi|\d+)?/);
    if (m) {
      var base = parseInt(m[1], 10) * 1000000;
      if (m[3] === 'rưỡi') base += 500000;
      else if (m[3]) {
        var tail = parseInt(m[3], 10);
        if (tail < 10) base += tail * 100000;
        else if (tail < 100) base += tail * 10000;
        else base += tail * 1000;
      }
      return base;
    }
    // Số có dấu chấm phân cách nghìn: 300.000 / 1.200.000
    m = rest.match(/^(\d{1,3}(?:\.\d{3})+)\b/);
    if (m) return parseInt(m[1].replace(/\./g, ''), 10);
    // Số + đơn vị: 300k, 300 nghìn, 300 ngàn, 300000 đồng
    m = rest.match(/^(\d+)\s*(k|nghìn|ngàn|đồng|đ|vnđ|vnd)?\b/);
    if (m) {
      var n = parseInt(m[1], 10);
      if (m[2] === 'k' || m[2] === 'nghìn' || m[2] === 'ngàn') return n * 1000;
      if (n > 0 && n < 10000) return n * 1000; // nói tắt: "mua 300" = 300.000đ
      return n;
    }
    // Số viết bằng chữ
    var words = rest.split(/\s+/);
    var parsed = parseWordNumber(words, 0);
    if (parsed && parsed.value > 0) {
      var v = parsed.value;
      if (v < 10000) v *= 1000; // "mua ba trăm" = 300.000đ
      return v;
    }
    return null;
  }

  function titleCase(s) {
    return s.replace(/\S+/g, function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
  }

  var SIZE_ALIASES = [
    [/^(?:size\s*)?(xxxl|3xl)\b/, 'XXXL'],
    [/^(?:size\s*)?(xxl|2xl)\b/, 'XXL'],
    [/^(?:size\s*)?(xl|ích\s*eo|ích\s*eo\s*lờ)\b/, 'XL'],
    [/^(?:size\s*)?(xs)\b/, 'XS'],
    [/^(?:size\s*)?(s|ét)\b/, 'S'],
    [/^(?:size\s*)?(m|em)\b/, 'M'],
    [/^(?:size\s*)?(l|eo|el)\b/, 'L']
  ];

  function parseSizes(text) {
    var sizes = [], seen = {};
    function add(size, qty) {
      if (!size || !qty || qty <= 0) return;
      if (seen[size]) { seen[size].qty += qty; return; }
      var entry = { size: size, qty: qty };
      seen[size] = entry; sizes.push(entry);
    }
    var t = ' ' + text + ' ';
    // Dạng "20 chiếc size M" / "10 cái size S"
    var re1 = /(\d+)\s*(?:chiếc|cái|bộ)?\s*size\s*(xxxl|3xl|xxl|2xl|xl|xs|s|m|l)\b/g, m;
    while ((m = re1.exec(t))) add(normalizeSize(m[2]), parseInt(m[1], 10));
    if (sizes.length) return sizes;
    // Dạng "size S 10", "M20", "L: 30", "size em mười", "s 10 chiếc"
    var tokens = t.replace(/[,;:]/g, ' ').split(/\s+/).filter(Boolean);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      var joined = tok.match(/^(xxxl|3xl|xxl|2xl|xl|xs|s|m|l)(\d+)$/);
      if (joined) { add(normalizeSize(joined[1]), parseInt(joined[2], 10)); continue; }
      var size = null, consumed = 1;
      if (tok === 'size' && tokens[i + 1]) {
        var probe = tokens.slice(i + 1, i + 3).join(' ');
        for (var a = 0; a < SIZE_ALIASES.length; a++) {
          if (SIZE_ALIASES[a][0].test(probe)) { size = SIZE_ALIASES[a][1]; break; }
        }
        if (size) {
          consumed = 2;
          if (/^(ích|eo|el|em|ét)/.test(tokens[i + 1]) && tokens[i + 2] && /^(eo|lờ)$/.test(tokens[i + 2])) consumed = 3;
        }
      } else {
        for (var b = 0; b < SIZE_ALIASES.length; b++) {
          if (SIZE_ALIASES[b][0].test(tok) && tok.length <= 4) { size = SIZE_ALIASES[b][1]; break; }
        }
        // Chỉ nhận size đứng một mình khi ngay sau là số lượng (tránh bắt nhầm chữ trong tên mẫu)
        if (size && !(tokens[i + 1] && (/^\d+$/.test(tokens[i + 1]) || parseWordNumber(tokens, i + 1)))) size = null;
      }
      if (!size) continue;
      var j = i + consumed, qty = null;
      if (tokens[j] && /^\d+$/.test(tokens[j])) { qty = parseInt(tokens[j], 10); j++; }
      else {
        var wn = parseWordNumber(tokens, j);
        if (wn && wn.value > 0 && wn.value < 100000) { qty = wn.value; j = wn.next; }
      }
      if (qty) { add(size, qty); i = j - 1; }
    }
    return sizes;
  }

  function normalizeSize(s) {
    s = s.toUpperCase();
    if (s === '2XL') return 'XXL';
    if (s === '3XL') return 'XXXL';
    return s;
  }

  function parseLocation(text) {
    var out = { shelf: null, tier: null, slot: null };
    var code = text.match(/\bk\s?(\d+)\s*[- ]\s*t\s?(\d+)\s*[- ]\s*o\s?(\d+)\b/);
    if (code) {
      out.shelf = +code[1]; out.tier = +code[2]; out.slot = +code[3];
      return out;
    }
    function grab(label) {
      var m = text.match(new RegExp(label + '\\s*(\\d+)'));
      if (m) return parseInt(m[1], 10);
      var idx = text.search(new RegExp(label + '\\s+'));
      if (idx >= 0) {
        var words = text.slice(idx).split(/\s+/).slice(1);
        var wn = parseWordNumber(words, 0);
        if (wn && wn.value > 0 && wn.value < 1000) return wn.value;
      }
      return null;
    }
    out.shelf = grab('kệ');
    out.tier = grab('tầng');
    out.slot = grab('ô');
    return out;
  }

  function parseColor(text) {
    var m = text.match(/màu\s+(.+?)(?=\s*(?:,|;|\bsize\b|\bmua\b|\bbán\b|\bkệ\b|\btầng\b|\bô\s*\d|\bgiá\b|$))/);
    if (!m) return null;
    var color = m[1].replace(/\s+(s|m|l|xl|xs|xxl)\s*\d*$/, '').trim();
    color = color.replace(/[.,;]+$/, '').trim();
    if (!color || /^\d+$/.test(color)) return null;
    return titleCase(color);
  }

  function parseName(text) {
    var cut = text.search(/\bmàu\b|\bsize\b|\bmua\b|\bbán\b|\bkệ\b|\bgiá\b|,/);
    var name = (cut >= 0 ? text.slice(0, cut) : text).trim();
    name = name.replace(/^(nhập|thêm|cho|mẫu)\s+/, '').replace(/[.,;]+$/, '').trim();
    // Bỏ phần size dính cuối tên nếu có
    name = name.replace(/\s+(s|m|l|xl|xs|xxl)\s*\d*$/, '').trim();
    if (!name) return null;
    return titleCase(name);
  }

  function parsePrice(text, keywords) {
    for (var i = 0; i < keywords.length; i++) {
      var re = new RegExp('(?:giá\\s*)?' + keywords[i] + '\\b', 'g');
      var m;
      while ((m = re.exec(text))) {
        var v = parseMoneyAt(text, m.index + m[0].length);
        if (v) return v;
      }
    }
    return null;
  }

  function parseVoiceInput(raw) {
    var text = String(raw || '').toLowerCase().replace(/\s+/g, ' ').trim();
    var result = {
      raw: raw || '',
      name: parseName(text),
      colorName: parseColor(text),
      sizes: parseSizes(text),
      costPrice: parsePrice(text, ['mua', 'vốn', 'nhập vào']),
      salePrice: parsePrice(text, ['bán', 'bán ra']),
      shelf: null, tier: null, slot: null,
      missing: []
    };
    var loc = parseLocation(text);
    result.shelf = loc.shelf; result.tier = loc.tier; result.slot = loc.slot;
    if (!result.name) result.missing.push('tên mẫu');
    if (!result.colorName) result.missing.push('màu vải');
    if (!result.sizes.length) result.missing.push('size và số lượng');
    if (!result.costPrice) result.missing.push('giá mua');
    if (!result.salePrice) result.missing.push('giá bán');
    if (result.shelf == null || result.tier == null || result.slot == null) result.missing.push('vị trí kệ/tầng/ô');
    return result;
  }

  var api = { parseVoiceInput: parseVoiceInput, _parseWordNumber: parseWordNumber, _parseMoneyAt: parseMoneyAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.KhoParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
