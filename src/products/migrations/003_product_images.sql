ALTER TABLE products
  ADD COLUMN images jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE products
SET images = jsonb_build_array(jsonb_build_object('url', image_url, 'isPrimary', true))
WHERE image_url IS NOT NULL;

ALTER TABLE products
  ADD CONSTRAINT products_images_max_five
  CHECK (jsonb_typeof(images) = 'array' AND jsonb_array_length(images) <= 5);
