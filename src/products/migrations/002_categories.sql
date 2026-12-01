CREATE TABLE categories (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX categories_position_idx ON categories (position, name);

INSERT INTO categories (id, slug, name, position) VALUES
  ('cat-devocionales', 'devocionales', 'Devocionales', 1),
  ('cat-collares', 'collares', 'Collares', 2),
  ('cat-pulseras', 'pulseras', 'Pulseras', 3),
  ('cat-aretes', 'aretes', 'Aretes', 4)
ON CONFLICT (slug) DO NOTHING;

-- Every product points at a category row. Categories that are not registered
-- yet are registered first so no product is left without one.
ALTER TABLE products ADD COLUMN category_id text REFERENCES categories(id);

INSERT INTO categories (id, slug, name, position)
SELECT
  'cat-' || md5(lower(p.category)),
  lower(regexp_replace(p.category, '[^a-zA-Z0-9]+', '-', 'g')),
  p.category,
  100
FROM (SELECT DISTINCT category FROM products WHERE category <> '') p
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE lower(c.name) = lower(p.category))
ON CONFLICT (slug) DO NOTHING;

UPDATE products p
SET category_id = c.id
FROM categories c
WHERE lower(c.name) = lower(p.category) AND p.category_id IS NULL;

ALTER TABLE products ALTER COLUMN category_id SET NOT NULL;
ALTER TABLE products DROP COLUMN category;

CREATE INDEX products_category_id_idx ON products (category_id);
