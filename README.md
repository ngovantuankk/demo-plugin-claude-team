# demo-plugin-claude-team

Plugin Claude Code dùng chung cho team dev ShopNET. Repo vừa là **marketplace** (`shopnet-skills`) vừa chứa **plugin** (`shopnet`).

## Skill hiện có

| Skill | Dùng khi |
|---|---|
| `shopnet-perf-search` | API danh sách / tìm kiếm / báo cáo load chậm: đẩy lọc, sắp xếp, phân trang xuống DB (EF Core + Postgres), các bẫy khi viết LINQ, kiểm thử song song bản cũ và bản mới bằng Postman |

## Cài đặt

Trong Claude Code (VS Code hoặc CLI):

```
/plugin marketplace add ngovantuankk/demo-plugin-claude-team
/plugin install shopnet@shopnet-skills
```

Mở phiên mới. Skill tự nạp khi việc khớp mô tả (vd "API này chậm", "tối ưu tìm kiếm"), hoặc gọi thẳng:

```
/shopnet:shopnet-perf-search
```

## Cập nhật

```
/plugin marketplace update shopnet-skills
```

Bản cài nằm trong `~/.claude/plugins/` và bị ghi đè mỗi lần cập nhật: đừng sửa ở đó. Muốn góp ý hoặc sửa skill thì sửa trong repo này.

## Cấu trúc

```
.claude-plugin/marketplace.json   khai báo marketplace + plugin, danh sách skill được chia sẻ
skills/<tên-skill>/SKILL.md       nội dung skill
skills/<tên-skill>/references/    file tham khảo skill dùng (script, SQL mẫu...)
```

## Thêm / sửa skill (người bảo trì)

1. Thêm thư mục `skills/<tên-skill>/` có `SKILL.md` (frontmatter `name`, `description`).
2. Thêm đường dẫn vào mảng `skills` trong `.claude-plugin/marketplace.json`.
3. Tăng `version` trong `marketplace.json` để mọi người nhận bản mới khi update.
4. Kiểm tra: `claude plugin validate .`
5. Thử trên máy mình trước: `claude --plugin-dir .` hoặc cài từ thư mục local bằng `/plugin marketplace add ./`.

## Repo public: không đưa lên

- Mật khẩu, token, connection string, `appsettings*.json`.
- IP / host máy chủ nội bộ, tên DB production.
- Dữ liệu thật: tên, ID, số điện thoại của shop hay khách hàng.
- Quy tắc cá nhân (`CLAUDE.md`), script cài đặt riêng (`install.ps1`), tài liệu nội bộ (`docs/`), đã chặn trong `.gitignore`.
