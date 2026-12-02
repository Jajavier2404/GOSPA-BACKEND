INSERT INTO categories (id, slug, name, position) VALUES
  ('cat-devocionales', 'devocionales', 'Devocionales', 1),
  ('cat-pulseras', 'pulseras', 'Pulseras', 2),
  ('cat-collares', 'collares', 'Collares', 3),
  ('cat-aretes', 'aretes', 'Aretes', 4)
ON CONFLICT (slug) DO UPDATE
SET position = EXCLUDED.position;
