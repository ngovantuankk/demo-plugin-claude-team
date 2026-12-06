// Script Post-response CẤP COLLECTION dùng ở task SN-B-26112026-003 (GET customer/search).
// Khi làm API khác: đổi SEARCH_PATH, numericCols, cột so sánh chữ, tên field tổng trong metadata.
// Biến collection cần có: access_token, old_url (vd http://localhost:20327 - bản cũ chạy song song), old_token (trống = dùng access_token),
// sample_* (tự lưu mẫu cho request lọc/tìm kiếm phía sau).

const SEARCH_PATH = '/customer/search';
const isSearch = pm.request.method === 'GET' && pm.request.url.getPath().includes(SEARCH_PATH);
if (isSearch) {
  pm.test('HTTP 200', () => pm.response.to.have.status(200));
  if (pm.response.code === 200) {
    const body = pm.response.json();
    const items = body.items || body.Items || [];
    const q = {};
    // Postman có thể mã hóa filters[0] thành filters%5B0%5D -> decode tên tham số
    pm.request.url.query.each(p => { if (!p.disabled) q[decodeURIComponent(p.key)] = decodeURIComponent(pm.variables.replaceIn(p.value || '')); });
    const pageSize = Number(q.page_size || 10);
    const numericCols = ['sale_amount', 'sale_order_quantity', 'earn_point', 'used_point', 'debit_amount', 'customer_group_discount_value'];

    pm.test(`Local ${pm.response.responseTime} ms | tổng ${body.total_items} | trang này ${items.length} dòng`, () =>
      pm.expect(items.length).to.be.at.most(pageSize));

    // Sort cột số: kiểm tra thứ tự (sort.type 0 = tăng, 1 = giảm)
    const sortName = q['sort.name'];
    if (sortName && numericCols.includes(sortName)) {
      const desc = q['sort.type'] === '1';
      pm.test(`Đúng thứ tự ${sortName} ${desc ? 'giảm' : 'tăng'} dần`, () => {
        for (let i = 1; i < items.length; i++) {
          const a = items[i - 1][sortName], b = items[i][sortName];
          pm.expect(desc ? a >= b : a <= b, `dòng ${i}: ${a} rồi ${b}`).to.eql(true);
        }
      });
    }

    // Filter "Bằng" (type=4) trên cột số
    for (let i = 0; q[`filters[${i}].name`]; i++) {
      const name = q[`filters[${i}].name`], type = q[`filters[${i}].type`], value = q[`filters[${i}].value`];
      if (type === '4' && numericCols.includes(name) && value !== '' && !isNaN(Number(value))) {
        pm.test(`Mọi dòng có ${name} = ${value}`, () =>
          items.forEach(r => pm.expect(r[name], r.code).to.eql(Number(value))));
      }
    }

    // Lưu mẫu cho các request lọc / tìm kiếm phía sau (request đầu tiên xóa các biến này ở pre-request)
    if (!pm.collectionVariables.get('sample_keyword')) {
      const c = items.find(r => r.phone && r.phone.length >= 4) || items[0];
      if (c) pm.collectionVariables.set('sample_keyword', c.phone ? c.phone.slice(-4) : c.code);
    }
    if (!pm.collectionVariables.get('sample_earn_point')) {
      const c = items.find(r => r.earn_point);
      if (c) pm.collectionVariables.set('sample_earn_point', String(c.earn_point));
    }
    if (!pm.collectionVariables.get('sample_group_name')) {
      const c = items.find(r => r.customer_group_name);
      if (c) pm.collectionVariables.set('sample_group_name', c.customer_group_name);
    }

    // "Đầu ra chuẩn" = response của bản cũ, lấy ngay lúc chạy bằng cùng URL
    const oldUrl = pm.variables.get('old_url');
    if (oldUrl) {
      const token = pm.variables.get('old_token') || pm.variables.get('access_token');
      const pathQuery = pm.variables.replaceIn(pm.request.url.getPathWithQuery());
      pm.sendRequest({ url: oldUrl + pathQuery, method: 'GET', header: { Authorization: 'Bearer ' + token } }, (err, res) => {
        if (err || res.code !== 200) {
          pm.test(`So sánh: server cũ lỗi ${err ? err.message : 'HTTP ' + res.code} (401 -> điền old_token)`, () =>
            pm.expect.fail('không so được'));
          return;
        }
        const old = res.json();
        const oldItems = old.items || old.Items || [];
        const near = (a, b) => Math.abs((a || 0) - (b || 0)) < 0.005;

        pm.test(`Cũ ${res.responseTime} ms vs mới ${pm.response.responseTime} ms`, () => {});
        pm.test(`total_items giống cũ (${old.total_items})`, () => pm.expect(body.total_items).to.eql(old.total_items));
        pm.test('metadata (thẻ tổng) giống cũ', () => {
          ['total_debit_amount', 'total_sale_amount', 'total_sale_order_quantity', 'total_earn_point', 'total_used_point']
            .forEach(k => pm.expect(near(body.metadata[k], old.metadata[k]), `${k}: mới ${body.metadata[k]} / cũ ${old.metadata[k]}`).to.eql(true));
        });

        const oldById = {};
        oldItems.forEach(r => oldById[r.id] = r);
        const onlyNew = items.filter(r => !oldById[r.id]).map(r => r.code);
        const newIds = new Set(items.map(r => r.id));
        const onlyOld = oldItems.filter(r => !newIds.has(r.id)).map(r => r.code);
        pm.test(`Cùng danh sách trong trang (chỉ mới: ${onlyNew.join(',') || '-'}; chỉ cũ: ${onlyOld.join(',') || '-'})`
          + (sortName ? ' - nếu lệch, xem có phải các dòng bằng giá trị sort không' : ''), () =>
          pm.expect(onlyNew.length + onlyOld.length).to.eql(0));

        const diffs = [];
        items.forEach(r => {
          const o = oldById[r.id];
          if (!o) return;
          numericCols.forEach(k => { if (!near(r[k], o[k])) diffs.push(`${r.code}.${k}: mới ${r[k]} / cũ ${o[k]}`); });
          ['customer_group_id', 'customer_group_name', 'fullname', 'phone', 'secondary_phones'].forEach(k => {
            if ((r[k] || '') !== (o[k] || '')) diffs.push(`${r.code}.${k}: mới ${r[k]} / cũ ${o[k]}`);
          });
        });
        pm.test(`Giá trị từng dòng giống cũ ${diffs.length ? '| ' + diffs.slice(0, 5).join(' ; ') : ''}`, () =>
          pm.expect(diffs.length, diffs.join('\n')).to.eql(0));
      });
    }
  }
}

// Request "duyệt mọi trang" (script riêng của request, sort theo cột hay trùng giá trị):
// lấy total_items từ trang 1, pm.sendRequest lần lượt các trang tiếp, gom id rồi kiểm tra
// số id khác nhau == total_items (không trùng / không sót khi phân trang LIMIT/OFFSET).
