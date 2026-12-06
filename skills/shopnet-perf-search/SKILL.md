---
name: shopnet-perf-search
description: Quy trình tối ưu API danh sách/tìm kiếm chậm trong shopnet_api (EF Core + Postgres) theo mẫu task SN-B-26112026-003 tối ưu GET customer/search (17s). Dùng khi API search/list/báo cáo load chậm, treo server khi người dùng reload, kéo cả shop về RAM rồi mới lọc/sắp xếp/phân trang, hoặc khi user nói "tối ưu", "api chậm", "load lâu", "phân trang ở db", "đẩy xuống db". Bao gồm cách viết LINQ để EF dịch được, các bẫy null/collation/jsonb, và BẮT BUỘC kiểm thử song song bản cũ và bản mới bằng Postman.
---

# Tối ưu API danh sách chậm (đẩy lọc / sắp xếp / phân trang xuống DB)

Task mẫu: **SN-B-26112026-003** "mục khách hàng load rất chậm (gần 1 phút)", nhánh `perf/customer-search-SN-B-26112026-003`.
Code mẫu đã làm xong: `CustomerService.SearchAsync`, `BuildSearchQuery`, `ApplyInMemoryLikeOrdering` (shopnet_service/Services/Contact/CustomerService.cs).

## Nguyên nhân chậm thường gặp

**Chậm chủ yếu do KHÔNG lọc và phân trang ở DB**: code `ToListAsync()` toàn bộ dữ liệu của shop (khách, đơn, điểm, công nợ...) về RAM rồi mới `GroupBy`, cộng tổng, `ApplyFilterBase`, `Paged` bằng LINQ to Objects. Shop càng nhiều dữ liệu càng chậm, nhiều người reload cùng lúc thì cả server lag.

Dấu hiệu khi đọc code:
- `.ToListAsync()` / `.ToList()` đứng **trước** `GroupBy`, `ApplyFilterBase`, `Paged`.
- `customerIds.Contains(...)` với danh sách id của cả shop → Npgsql gửi mảng hàng chục nghìn phần tử (`= ANY(@p)`), không lọc bớt dòng nào.
- `.Include(...)` đi kèm `.Select(...)` (Include bị EF bỏ qua, vô dụng).
- Gọi lại một service khác lấy dữ liệu cả shop (vd `SearchDebitAsync` không truyền `customer_id`).

## Quy trình

1. **Đọc luồng hiện tại**, liệt kê từng query, số dòng kéo về, chỗ lọc/sắp xếp/phân trang và mọi chỗ gọi hàm (Grep tên hàm).
2. **Xem FE gửi gì** trên web dev (chỉ vào đúng link user cho): bấm sort, lọc, đọc request trong Network. Có filter/sort theo cột tính toán (doanh thu, công nợ...) và có thẻ tổng (`metadata`) không → quyết định cách làm.
3. **Viết lại thành 1 IQueryable** (xem mẫu dưới): bảng chính LEFT JOIN các subquery đã `GROUP BY` theo khóa, `Select` ra DTO, rồi `ApplyFilterBase` + sắp xếp + `Paged` + `ToListAsync`. Tổng/metadata dùng `GroupBy(e => 1)` trên cùng query (chưa phân trang).
4. **Giữ nguyên nghiệp vụ**: copy y điều kiện `Where`, cách làm tròn (từng dòng rồi làm tròn tổng như `SumDoubleWithNumberConfig`), đổi dấu, xử lý `-0`, lọc theo đối tượng. Không cần hiểu hết nghiệp vụ nhưng không được bỏ sót thứ gì ảnh hưởng kết quả.
5. **Kiểm tra dịch SQL** bằng `ToQueryString()` (project tạm trong scratchpad, không cần DB) — chỉ bắt được lỗi dịch, **chưa đủ**.
6. **Chạy thật trên DB dev ở chế độ chỉ đọc** (connection string thêm `Options=-c default_transaction_read_only=on`, bật `EnableDynamicJson` như `shopnet_api/Program.cs`): so thứ tự từng vị trí với cách code cũ sắp trong RAM, cho mọi cột sort × tăng/giảm, trên ≥ 2 shop.
7. **Kiểm thử Postman song song bản cũ và bản mới** (mục riêng bên dưới) — bắt buộc, phải nhắc user.
8. Hàm phụ (service khác) đã sửa nhưng sau đó không còn được gọi từ API đang tối ưu → **hoàn tác** cho MR gọn, nhất là luồng nhạy cảm (vd sửa khách hàng so công nợ để tạo phiếu điều chỉnh).
9. Build, đưa lệnh tạo nhánh/commit cho user tự chạy (không tự commit/push, không tự chạy app).

## Mẫu LINQ (rút từ BuildSearchQuery)

```csharp
var saleOrders = context.sale_orders.AsNoTracking()
    .Where(e => e.shop_id == shopId && e.customer_id != null && (/* điều kiện cũ y nguyên */))
    .GroupBy(e => e.customer_id)
    .Select(g => new
    {
        customer_id = g.Key,
        // làm tròn từng dòng + làm tròn tổng NGAY TRONG subquery; ép (decimal) để Npgsql dịch được Math.Round
        amount = (double)(hasNumberConfig
            ? Math.Round(g.Sum(e => Math.Round((decimal)e.amount, digits)), digits)
            : g.Sum(e => (decimal)e.amount)),
        total_orders = (double)g.Count()
    });

var query =
    from c in customers                                   // đã lọc shop + keyword
    join so in saleOrders on c.id equals so.customer_id into soj
    from so in soj.DefaultIfEmpty()                        // LEFT JOIN: khách chưa có đơn vẫn hiện
    orderby c.created_on descending, c.id
    select new CustomerTableView
    {
        id = c.id,
        sale_amount = (double?)so.amount ?? 0,             // KHÔNG viết so == null ? 0 : so.amount
    };

var summary = await query.GroupBy(e => 1).Select(g => new { total = g.Count(), sale = g.Sum(e => e.sale_amount) })
    .FirstOrDefaultAsync(ct);                              // count + metadata trong 1 câu
var items = await query.Paged(filter.page_index, filter.page_size).ToListAsync(ct);   // LIMIT/OFFSET
```

Nguyên tắc: **gom (GROUP BY) từng bảng "một-nhiều" trước rồi mới JOIN** (JOIN thẳng bảng thô sẽ nhân dòng, cộng sai). Subquery tương quan (`let x = context.bang.Where(... == c.id).FirstOrDefault()`) chỉ dùng cho vài dòng của trang và cột có index; dùng cho cả shop thì đổi sang JOIN bảng tạm.

## Bẫy đã gặp (kiểm tra lại mỗi lần)

| Bẫy | Hiện tượng | Cách đúng |
|---|---|---|
| `Math.Round(double, int)` | Npgsql không dịch được, lỗi lúc chạy | `Math.Round((decimal)x, digits)` → `round(x::numeric, n)` (AwayFromZero) |
| `x == null ? 0 : x.amount` trên kết quả LEFT JOIN | EF lỗi khi FE filter/sort theo cột đó | `(double?)x.amount ?? 0` → `COALESCE` |
| Hàm C# tự viết trong expression | Không dịch được | Viết inline, hoặc tính sau khi `ToList` trên dữ liệu đã nhỏ |
| Cột `jsonb` map `List<string>` (vd `customer.secondary_phones`) | `.Any()` dịch thành `unnest(jsonb)` → lỗi 42883 | `context.Database.SqlQuery<string>($"... jsonb_array_elements_text(...) ...")` ghép bằng `.Contains(e.id)`, escape `%` `_` `\` |
| Sắp xếp cột có null | C#: tăng dần null đầu, giảm dần null cuối; Postgres ngược lại | Sắp theo `cột == null` trước (xem `ApplyInMemoryLikeOrdering`) |
| Sắp xếp cột chữ | Collation DB `en_US.utf8` bỏ qua dấu câu (`"`, `+`), lệch .NET | `EF.Functions.Collate(col, "und-x-icu")` — đã đối chiếu khớp 100% với .NET (runtime .NET phải có ICU). Trước release kiểm tra prod: `SELECT collname FROM pg_collation WHERE collname = 'und-x-icu';` |
| Nhiều dòng bằng giá trị sort (doanh thu = 0) | LIMIT/OFFSET trùng/sót khách giữa các trang | Thêm `ThenByDescending(created_on).ThenBy(id)` sau sort của `ApplyFilterBase` |
| Subquery `FirstOrDefault` lấy nhiều cột | EF sinh mỗi cột 1 subquery, hòa giá trị có thể chọn khác dòng | Thêm `ThenBy(g => g.id)` cho thứ tự xác định |
| `ToQueryString` chạy được | Không chứng minh chạy thật được (jsonb, kiểu cột) | Luôn chạy thật trên DB dev chỉ đọc |

`ApplyFilterBase` (shopnet_common) sinh `Where` + `OrderBy` động theo `filters[i].name/type/value` và `sort.name/type`; `type=4` = Bằng; `sort.type` 0 = tăng, 1 = giảm. Vì EF "nhìn xuyên" projection nên filter/sort trên thuộc tính DTO vẫn thành `WHERE/ORDER BY` trong SQL.

## Kiểm thử Postman song song bản cũ và bản mới (BẮT BUỘC — nhắc user)

> **Nhắc user:** trước khi tạo MR phải test bằng Postman với **2 bản cũ và mới chạy song song trên cùng máy**, cùng trỏ DB dev, so kết quả từng request y như task SN-B-26112026-003. Không so local với server dev (server dev cùng mạng DB, máy local qua mạng → thời gian không công bằng).

1. **Chạy 2 bản cùng máy** (user tự chạy, mình chỉ đưa lệnh):
   - Bản mới (thư mục đang làm): `dotnet run --project shopnet_api --launch-profile shopnet_api` → `http://localhost:20326`
   - Bản cũ: thư mục clone khác ở nhánh `develop` (có `..\shopnet_common` cạnh), hoặc `git worktree add ../shopnet_api_old HEAD`. Cổng đặt bằng `PortConfig:API`, `--urls` không có tác dụng:
     `dotnet run --project shopnet_api -- --PortConfig:API=20327` → `http://localhost:20327`
   - Hai bản cùng appsettings nên dùng chung token. Test xong tắt bản cũ (có background worker chạy trên DB dev).
2. **Collection** tạo trên workspace Postman của user (MCP `createCollection`), bản file tại `postman/collections/<tên-task>/` (thư mục `postman/` bị exclude khỏi git). Mẫu: collection "Shopnet local - Tối ưu danh sách khách hàng (SN-B-26112026-003)".
   - Biến để ở **collection** (local_url, login_phone, login_password, shop_id, access_token, old_url, old_token), chạy với **No Environment** (biến environment trùng tên sẽ đè).
   - Request: 01 đăng nhập, 02 đổi shop, rồi các case: mặc định, trang 2/trang giữa, từng cột sort tăng/giảm, lọc "Bằng" từng cột tính toán, lọc + sort + trang 2, từ khóa (kể cả SĐT phụ), duyệt mọi trang kiểm tra không trùng/sót, lấy cả shop page_size lớn.
   - Script Post-response cấp collection: [references/postman-compare-script.js](references/postman-compare-script.js) — tự gửi y hệt request sang `old_url` bằng `pm.sendRequest` rồi so `total_items`, `metadata`, danh sách khách trong trang, giá trị từng khách theo id, và ghi `Cũ ... ms vs mới ... ms` vào tên test. Đây là "đầu ra chuẩn": response bản cũ lấy ngay lúc chạy.
3. **Chạy**: Runner → Iterations **2**, bỏ tick "Stop run if an error occurs", giữ "Keep variable values" → Start run. **Chỉ đọc thời gian ở Iteration 2** (lượt 1 chậm do EF khởi động). Số test = số `pm.test` × số request × iterations (task mẫu: 125 × 2 = 250).
4. **Đọc kết quả**: tab Failed trước; tên test ghi sẵn mã khách/cột lệch. Lệch thứ tự ở các dòng bằng giá trị sort là do tiêu chí phụ — chấp nhận nếu request duyệt mọi trang qua.
5. **Chọn shop test**: dữ liệu dev nhỏ, shop ít dữ liệu thì hai bản gần như hòa. Tìm shop nhiều dữ liệu bằng [references/find-test-shops.sql](references/find-test-shops.sql) (chỉ đọc) và kiểm tra tài khoản test có quyền vào shop (`account_shop` join `sys_account`). Nên chọn ≥ 2 shop: một shop đủ loại dữ liệu (đơn, điểm, công nợ, nhóm) và một shop vài trăm khách trở lên để thấy rõ chênh lệch tốc độ.
6. **Diễn giải tốc độ đúng**: bản mới nhanh nhờ ít lần gọi DB (2 thay vì 6–7) và chỉ trả số dòng của trang; trang rất lớn (page_size 1000) có thể chậm hơn bản cũ (subquery theo dòng, cộng tổng 2 lần) — chấp nhận được nếu FE chỉ dùng trang nhỏ. Muốn chứng minh trên dữ liệu thật: `EXPLAIN (ANALYZE, BUFFERS)` câu SQL trên bản sao production.

## Ghi chú MR

Nêu: đổi gì (lọc/sắp xếp/phân trang/tổng trong DB, số câu SQL trước/sau), giữ nghiệp vụ gì (làm tròn, đổi dấu, thứ tự null/collation), đã test gì (Postman song song N/N test, so thứ tự trên các shop), việc cần làm trước release (kiểm tra collation `und-x-icu` trên prod). Nếu có index cần thêm thì chỉ tạo file migration, không tự cập nhật DB dùng chung.
