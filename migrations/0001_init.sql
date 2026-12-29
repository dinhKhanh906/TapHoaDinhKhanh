CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'gói',
  price INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  rid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  pay TEXT NOT NULL,
  hide_name INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',
  paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,        -- tăng mỗi lần đơn đổi
  synced_rev INTEGER NOT NULL DEFAULT 0  -- bản đã ghi sang Google Sheet
);
CREATE INDEX orders_phone ON orders(phone);
CREATE INDEX orders_created ON orders(created_at);
-- Tên, đơn vị và giá được chép lại lúc đặt để đổi sản phẩm không làm sai đơn cũ.
CREATE TABLE order_items (
  order_code TEXT NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price INTEGER,
  PRIMARY KEY (order_code, product_id)
);
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE admins (id INTEGER PRIMARY KEY CHECK (id = 1), username TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE hits (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX hits_key ON hits(key, at);

INSERT INTO products (name, description, unit, price) VALUES ('Chè khô', 'Chè xanh sao khô, cánh xoăn', 'gói', NULL);
INSERT INTO settings (key, value) VALUES
  ('shop_name', ''),
  ('contact', ''),
  ('about_url', ''),
  ('pickup', 'Nhận tại công ty'),
  ('open', '1'),
  ('moderate', '1'),
  ('sheet_link', 'https://docs.google.com/spreadsheets/d/1axKOCg6WmVU5yrqowxzLrqupJXG-x_KoSF_gVwsRzbA/edit?gid=0#gid=0'),
  ('sheet_url', ''),
  ('sheet_token', lower(hex(randomblob(20)))),
  ('sheet_error', ''),
  ('bank_bin', ''),
  ('bank_account', ''),
  ('bank_holder', ''),
  ('about', '[{"t":[{"s":"Cánh chè xoăn, xanh sẫm. Pha ra nước vàng xanh, lá nở mềm dưới đáy chén."}]},{"t":[{"s":"Pha một ấm chè","b":1,"z":"lg"}]},{"t":[{"s":"Tráng ấm bằng nước sôi rồi cho chè vào.\nĐể nước nguội bớt còn khoảng 80 đến 85 độ.\nRót nước, chờ 1 đến 2 phút rồi rót ra chén.\nChè còn pha được thêm vài lượt nước nữa."}]},{"t":[{"s":"Giữ chè ngon","b":1,"z":"lg"}]},{"t":[{"s":"Buộc kín miệng gói sau mỗi lần lấy, để nơi khô, tránh nắng và tránh đồ có mùi mạnh."}]}]');
