-- Migrasi 037: Skill skin JakLudo disimpan sebagai data per skin (sebelumnya di-hardcode per id skin di kode).
-- Format: [{ "id": "antiElimination", "charges": 1, "max": 3 }, { "id": "invisible", "charges": 2 }, { "id": "hint" }]
-- Perilaku tiap skill tetap di kode (server/game/skinSkills); kolom ini hanya menentukan skin mana punya skill apa.

ALTER TABLE ludo_skins
  ADD COLUMN IF NOT EXISTS skills JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Isi sesuai pemetaan lama per template visual, termasuk skin buatan admin yang memakai template tersebut
UPDATE ludo_skins SET skills = '[{"id": "invisible", "charges": 2}]'::jsonb
WHERE asset_key IN ('classic_gold', 'ruby_crystal') AND skills = '[]'::jsonb;

UPDATE ludo_skins SET skills = '[{"id": "hint"}]'::jsonb
WHERE asset_key = 'ocean_blue' AND skills = '[]'::jsonb;

UPDATE ludo_skins SET skills = '[{"id": "antiElimination", "charges": 1, "max": 3}]'::jsonb
WHERE asset_key IN ('emerald_green', 'galaxy_purple') AND skills = '[]'::jsonb;

UPDATE ludo_skins SET skills = '[{"id": "hint"}, {"id": "antiElimination", "charges": 1, "max": 3}, {"id": "invisible", "charges": 2}]'::jsonb
WHERE asset_key IN ('fire_phoenix', 'legendary_diamond') AND skills = '[]'::jsonb;

-- Keterangan skill kini dibuat otomatis dari data skill, jadi deskripsi Ocean Blue kembali ke teks kosmetiknya
UPDATE ludo_skins
SET
  description = 'Bidak biru samudra dengan inti mutiara laut yang tenang dan berkelas.',
  updated_at = NOW()
WHERE
  id = 'ocean_blue'
  AND description = 'Bidak biru samudra dengan inti mutiara laut. Dilengkapi kemampuan Hint Langkah Terbaik yang menyalakan bidak paling menguntungkan berurutan dari peluang tertinggi.';
