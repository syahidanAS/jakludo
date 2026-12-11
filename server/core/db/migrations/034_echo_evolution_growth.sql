-- Migrasi 034: Sistem Pertumbuhan & Evolusi Bulanan ECHO Companion

ALTER TABLE echo_player_companions
  ADD COLUMN IF NOT EXISTS evolution_stage INT NOT NULL DEFAULT 1 CHECK (evolution_stage BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS last_evolved_at TIMESTAMPTZ;

ALTER TABLE echo_interactions
  DROP CONSTRAINT IF EXISTS echo_interactions_action_type_check;

ALTER TABLE echo_interactions
  ADD CONSTRAINT echo_interactions_action_type_check
  CHECK (action_type IN ('talk', 'play', 'gift', 'walk', 'observe', 'feed', 'drink', 'evolve'));

INSERT INTO echo_memory_templates
  (id, title, description, category, rarity, trigger_type, trigger_ref, art_key, sort_order)
VALUES
  (
    'mem_first_evolution',
    'Cahaya Evolusi Pertama',
    'Waktu yang kalian lewati bersama membuat cahaya di dalam diri Echomu mekar dan tumbuh ke wujud baru yang lebih megah.',
    'Milestone',
    'Epic',
    'evolution',
    'stage_2',
    'first_milestone',
    12
  )
ON CONFLICT (id) DO NOTHING;
