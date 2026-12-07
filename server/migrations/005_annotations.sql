-- Annotations: short notes pinned to a date on a site's visitors chart.
CREATE TABLE annotations (
  id SERIAL PRIMARY KEY,
  site_id INT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX annotations_site_date ON annotations (site_id, date);
