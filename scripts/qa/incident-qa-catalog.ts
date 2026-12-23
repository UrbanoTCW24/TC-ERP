import type { Client } from 'pg';

export const QA_BRAND_ID = '10000000-0000-4000-8000-000000000010';
export const QA_TECH_ID = '10000000-0000-4000-8000-000000000011';
export const QA_MODEL_ID = '10000000-0000-4000-8000-000000000012';

export async function ensureMinimalCatalog(pg: Client) {
  await pg.query(
    `INSERT INTO public.brands (id, code, name) VALUES ($1,'QA-BR','QA Brand')
     ON CONFLICT (id) DO NOTHING`,
    [QA_BRAND_ID],
  );
  await pg.query(
    `INSERT INTO public.technologies (id, name, series_count, digits_per_series)
     VALUES ($1,'QA-Tech',2,ARRAY[12,12])
     ON CONFLICT (id) DO NOTHING`,
    [QA_TECH_ID],
  );
  await pg.query(
    `INSERT INTO public.models (id, brand_id, code, name, technology_id, series_count, digits_per_series)
     VALUES ($1,$2,'QA-M1','QA Model',$3,2,ARRAY[12,12])
     ON CONFLICT (id) DO NOTHING`,
    [QA_MODEL_ID, QA_BRAND_ID, QA_TECH_ID],
  );
  return { modelId: QA_MODEL_ID, brandId: QA_BRAND_ID, techId: QA_TECH_ID };
}