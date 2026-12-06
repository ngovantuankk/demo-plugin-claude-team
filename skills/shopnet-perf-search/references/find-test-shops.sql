-- CHỈ ĐỌC. Tìm shop trên DB dev có nhiều khách + nhiều đơn / điểm / công nợ / nhóm để test tối ưu.
-- Chạy bằng DBeaver/pgAdmin, hoặc chương trình tạm mở phiên READ ONLY. Đổi bảng/điều kiện theo API đang tối ưu.
WITH cust AS (
    SELECT shop_id, count(*) AS n FROM customer WHERE NOT deleted GROUP BY shop_id
), so AS (
    SELECT shop_id, count(*) AS n, count(DISTINCT customer_id) AS k
    FROM sale_order WHERE NOT deleted AND customer_id IS NOT NULL AND status IN (2, 4) GROUP BY shop_id
), ph AS (
    SELECT shop_id, count(*) AS n, count(DISTINCT customer_id) AS k
    FROM point_history WHERE NOT deleted GROUP BY shop_id
), mc AS (
    SELECT m.shop_id, count(*) AS n, count(DISTINCT m.object_id) AS k
    FROM money_custom m JOIN customer c ON c.id = m.object_id
    WHERE NOT m.deleted AND (m.reftype <> 8 OR m.transaction_type NOT IN (1, 2))
    GROUP BY m.shop_id
), grp AS (
    SELECT shop_id, count(DISTINCT customer_id) AS k FROM customer_customer_group WHERE NOT deleted GROUP BY shop_id
)
SELECT s.id AS shop_id, s.code, s.name,
       cust.n AS customers,
       coalesce(so.n, 0) AS orders, coalesce(so.k, 0) AS cust_has_order,
       coalesce(ph.n, 0) AS point_rows, coalesce(ph.k, 0) AS cust_has_point,
       coalesce(mc.n, 0) AS debit_rows, coalesce(mc.k, 0) AS cust_has_debit,
       coalesce(grp.k, 0) AS cust_in_group
FROM cust
JOIN shop s ON s.id = cust.shop_id
LEFT JOIN so  ON so.shop_id  = cust.shop_id
LEFT JOIN ph  ON ph.shop_id  = cust.shop_id
LEFT JOIN mc  ON mc.shop_id  = cust.shop_id
LEFT JOIN grp ON grp.shop_id = cust.shop_id
ORDER BY cust.n DESC
LIMIT 15;

-- Tài khoản test có quyền vào shop nào (thay số điện thoại)
-- SELECT s.code, s.name FROM account_shop m
-- JOIN sys_account a ON a.id = m.account_id JOIN shop s ON s.id = m.shop_id
-- WHERE a.phone = '<sđt tài khoản test>' GROUP BY s.code, s.name;
