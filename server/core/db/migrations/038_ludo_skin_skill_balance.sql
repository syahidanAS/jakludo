-- Migrasi 038: Penyeimbangan skill skin JakLudo sesuai harga & rarity (tidak ada dua skin dengan skill identik)
-- dan jumlah pakai Radar Ancaman pada skill Hint. Hanya baris yang masih berisi nilai dari migrasi 037 yang
-- diubah, jadi skill yang sudah diatur manual lewat admin tidak tertimpa.

UPDATE ludo_skins SET skills = '[{"id": "invisible", "charges": 3}]'::jsonb, updated_at = NOW()
WHERE id = 'ruby_crystal' AND skills = '[{"id": "invisible", "charges": 2}]'::jsonb;

UPDATE ludo_skins SET skills = '[{"id": "hint", "charges": 2}]'::jsonb, updated_at = NOW()
WHERE id = 'ocean_blue' AND skills = '[{"id": "hint"}]'::jsonb;

UPDATE ludo_skins SET skills = '[{"id": "antiElimination", "charges": 2, "max": 4}]'::jsonb, updated_at = NOW()
WHERE id = 'galaxy_purple' AND skills = '[{"id": "antiElimination", "charges": 1, "max": 3}]'::jsonb;

UPDATE ludo_skins
SET skills = '[{"id": "hint", "charges": 2}, {"id": "antiElimination", "charges": 1, "max": 3}, {"id": "invisible", "charges": 2}]'::jsonb,
    updated_at = NOW()
WHERE id = 'fire_phoenix'
  AND skills = '[{"id": "hint"}, {"id": "antiElimination", "charges": 1, "max": 3}, {"id": "invisible", "charges": 2}]'::jsonb;

UPDATE ludo_skins
SET skills = '[{"id": "hint", "charges": 3}, {"id": "antiElimination", "charges": 2, "max": 4}, {"id": "invisible", "charges": 3}]'::jsonb,
    updated_at = NOW()
WHERE id = 'legendary_diamond'
  AND skills = '[{"id": "hint"}, {"id": "antiElimination", "charges": 1, "max": 3}, {"id": "invisible", "charges": 2}]'::jsonb;
