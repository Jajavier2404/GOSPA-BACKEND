ALTER TABLE products
  ADD COLUMN color_hexes jsonb NOT NULL DEFAULT '[]'::jsonb;
