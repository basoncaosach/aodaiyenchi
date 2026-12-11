-- Kho Áo Dài — schema D1 (tham khảo).
-- App tự tạo các bảng này khi chạy lần đầu, không bắt buộc chạy file này.
-- Muốn tạo tay: npx wrangler d1 execute khoaodai-db --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     username TEXT NOT NULL UNIQUE,
     display_name TEXT NOT NULL DEFAULT '',
     role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
     pass_hash TEXT NOT NULL, salt TEXT NOT NULL, iterations INTEGER NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );

CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id),
     expires_at TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );

CREATE TABLE IF NOT EXISTS images (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     storage TEXT NOT NULL DEFAULT 'd1',
     r2_key TEXT, mime TEXT NOT NULL DEFAULT 'image/jpeg',
     data BLOB,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );

CREATE TABLE IF NOT EXISTS products (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     code TEXT NOT NULL UNIQUE,
     model_no INTEGER NOT NULL,
     name TEXT NOT NULL,
     color_name TEXT NOT NULL DEFAULT '',
     color_hex TEXT NOT NULL DEFAULT '#c9a0b4',
     size TEXT NOT NULL DEFAULT 'M',
     quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
     cost_price INTEGER NOT NULL DEFAULT 0,
     sale_price INTEGER NOT NULL DEFAULT 0,
     shelf INTEGER, tier INTEGER, slot INTEGER,
     image_id INTEGER REFERENCES images(id),
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     last_import_at TEXT
   );

CREATE TABLE IF NOT EXISTS movements (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     product_id INTEGER NOT NULL REFERENCES products(id),
     code TEXT NOT NULL,
     type TEXT NOT NULL CHECK (type IN ('import','sale','return','adjust','undo_sale')),
     qty_delta INTEGER NOT NULL,
     qty_after INTEGER NOT NULL,
     unit_cost INTEGER NOT NULL DEFAULT 0,
     unit_price INTEGER NOT NULL DEFAULT 0,
     user_id INTEGER, username TEXT NOT NULL DEFAULT '',
     note TEXT NOT NULL DEFAULT '',
     group_id TEXT NOT NULL DEFAULT '',
     undone INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );

CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE INDEX IF NOT EXISTS idx_products_name ON products(name, color_name, size);

CREATE INDEX IF NOT EXISTS idx_movements_created ON movements(created_at);

CREATE INDEX IF NOT EXISTS idx_movements_product ON movements(product_id, created_at);
