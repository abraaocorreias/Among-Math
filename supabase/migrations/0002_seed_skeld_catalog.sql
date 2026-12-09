-- Etapa 3 · Passo 3.1 (Público / Sem Gabaritos): Seed Estrutural da Nave Skeld
--
-- IMPORTANTE (Segurança Pedagógica):
-- Este arquivo público NÃO contém respostas nem gabaritos das tarefas matemáticas.
-- Os gabaritos reais ficam no arquivo privado ignorado pelo Git:
--   supabase/seed_private/0002_private_answer_keys.sql
-- Execute o seed privado manualmente no SQL Editor do Supabase após rodar as migrações públicas.

-- 1. Keep-alive inicial
insert into public.healthcheck (id, updated_at)
values (1, now())
on conflict (id) do update set updated_at = excluded.updated_at;

-- 2. Grafo discreto de 9 setores e 14 corredores bidirecionais (= 28 arestas)
insert into public.sector_edges (from_sector, to_sector) values
  ('reator', 'motores'), ('motores', 'reator'),
  ('reator', 'eletrica'), ('eletrica', 'reator'),
  ('motores', 'medbay'), ('medbay', 'motores'),
  ('motores', 'cafeteria'), ('cafeteria', 'motores'),
  ('medbay', 'cafeteria'), ('cafeteria', 'medbay'),
  ('medbay', 'eletrica'), ('eletrica', 'medbay'),
  ('eletrica', 'armazem'), ('armazem', 'eletrica'),
  ('cafeteria', 'armazem'), ('armazem', 'cafeteria'),
  ('cafeteria', 'hangares'), ('hangares', 'cafeteria'),
  ('cafeteria', 'navegacao'), ('navegacao', 'cafeteria'),
  ('armazem', 'comunicacoes'), ('comunicacoes', 'armazem'),
  ('hangares', 'navegacao'), ('navegacao', 'hangares'),
  ('hangares', 'comunicacoes'), ('comunicacoes', 'hangares'),
  ('navegacao', 'comunicacoes'), ('comunicacoes', 'navegacao')
on conflict (from_sector, to_sector) do nothing;

-- 3. Template com placeholders (NÃO contém gabaritos reais; apenas referência de formato)
-- Para popular os gabaritos no seu projeto Supabase, execute supabase/seed_private/0002_private_answer_keys.sql.
/*
insert into public.task_answer_keys (task_id, sector_id, kind, answer_spec) values
  ('cafeteria_combustivel', 'cafeteria', 'fuel_ratio', '{"expectedWaterA": <NUM>, "expectedWaterB": <NUM>}'::jsonb),
  ('cafeteria_falsa_proporcao', 'cafeteria', 'false_proportion_triage', '{"correctVerdict": "<VERDICT>", "correctJustificationId": "<ID>"}'::jsonb),
  ('armazem_calibracao', 'armazem', 'warehouse_two_stage', '{"expectedFactor": <NUM>, "expectedBottomRight": <NUM>, "rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('motores_abastecer', 'motores', 'panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('navegacao_asteroides', 'navegacao', 'panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('eletrica_aquecimento', 'eletrica', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('eletrica_nivel1', 'eletrica', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('reator_nivel2', 'reator', 'tales_panel_2x2', '{"rowA": ["x", <B>], "rowB": [<C>, <D>], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('hangares_nivel3', 'hangares', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('comunicacoes_sombras', 'comunicacoes', 'shadows_panel_2x2', '{"rowA": [<A>, <B>], "rowB": ["x", <D>], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('medbay_scan', 'medbay', 'medbay_scan', '{"scans": [...]}'::jsonb);
*/
