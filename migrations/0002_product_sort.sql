-- Thứ tự hiện loại chè trên trang khách, admin tự sắp.
ALTER TABLE products ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
UPDATE products SET sort=id;
