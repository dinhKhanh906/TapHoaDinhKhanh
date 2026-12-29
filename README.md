# Trang bán chè khô

Trang đặt chè chạy trên Cloudflare Workers, dữ liệu lưu trong D1.

- `/` trang khách: đặt chè, tra đơn, mã VietQR, bong bóng bình luận chạy lên ở bên trái (ẩn/hiện được)
- `/admin` quản lý đơn, loại chè, bình luận, giới thiệu, cài đặt, Google Sheet, xuất Excel

## Chạy trên máy

    npm install
    npm run dev

Mở http://localhost:8787. Lần đầu vào `/admin`, nhập `SETUP_CODE` trong file `.dev.vars` để tạo tài khoản.

## Đưa lên mạng

    npx wrangler login
    npm run deploy
    npx wrangler secret put SETUP_CODE

Lệnh cuối hỏi mã kích hoạt: tự đặt một chuỗi khó đoán, rồi vào `/admin` trên trang thật tạo tài khoản ngay.

## Cập nhật tính năng

Khi đã nối GitHub với Cloudflare (Workers Builds), push lên nhánh `main` là trang tự cập nhật.
Muốn đưa lên thủ công thì chạy `npm run deploy`. Lệnh này cập nhật database trước, đưa code lên sau.

Đổi cấu trúc database: thêm file mới `migrations/0002_ten.sql`, không sửa file cũ.

## Đơn vị và giá

Trong `/admin` chỉ nhập giá 1 kg. Khách chọn lạng (100g) hoặc kg, giá tự quy đổi. Quy tắc nằm ở `public/units.js`.

## Google Sheet

Vào `/admin`, mục Cài đặt, làm theo 4 bước ở phần "Chuyển đơn về Google Sheet".
Đơn được ghi vào tab "Đơn hàng web". Đổi trạng thái hoặc thanh toán thì dòng cũ tự cập nhật.
Đơn gửi lỗi được thử lại mỗi 5 phút (khi đã đưa lên mạng).
