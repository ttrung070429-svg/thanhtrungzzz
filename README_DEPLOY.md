# THÀNH TRUNG+ v2 — Deploy lên Render

## Cấu trúc

```text
server.js
package.json
public/index.html
README_DEPLOY.md
```

## Render Web Service

- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`

## Environment Variables

- `SITE_PASSWORD`: mật khẩu đăng nhập website do bạn tự đặt.
- `SESSION_SECRET`: chuỗi bí mật ngẫu nhiên, tối thiểu 32 ký tự.
- `NODE_ENV`: `production`
- `DATA_DIR`: `/var/data` (chỉ dùng khi đã gắn Persistent Disk tại `/var/data`).

## Lưu video lâu dài

Render dùng ổ đĩa tạm nếu không gắn Persistent Disk. Để video không mất khi deploy/restart:

1. Tạo Persistent Disk cho Web Service.
2. Mount Path: `/var/data`.
3. Thêm biến `DATA_DIR=/var/data`.
4. Deploy lại.

Nếu chưa gắn disk, ứng dụng vẫn chạy nhưng dữ liệu tải lên có thể mất khi Render thay instance hoặc deploy.

## Ghi chú

- Dùng cookie-session để lưu trạng thái đăng nhập nhỏ trong cookie đã ký, không dùng MemoryStore của express-session.
- Endpoint kiểm tra: `/health`.
- Giới hạn video: 2GB mỗi tệp. Giới hạn upload thực tế còn phụ thuộc gói Render, timeout và cấu hình nền tảng.
