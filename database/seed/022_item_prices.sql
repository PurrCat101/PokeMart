-- Replace the original zero-cost fallback once. Preserve customized prices and order history.
UPDATE listings l JOIN item_reference i ON i.source_id = l.item_source_id
SET l.price = CASE i.name
  WHEN 'poke-ball' THEN 80
  WHEN 'great-ball' THEN 200
  WHEN 'ultra-ball' THEN 450
  WHEN 'master-ball' THEN 5000
  WHEN 'premier-ball' THEN 150
  WHEN 'luxury-ball' THEN 600
  WHEN 'cherish-ball' THEN 1200
  WHEN 'potion' THEN 120
  WHEN 'super-potion' THEN 300
  WHEN 'hyper-potion' THEN 600
  WHEN 'max-potion' THEN 950
  WHEN 'full-restore' THEN 1400
  WHEN 'full-heal' THEN 250
  WHEN 'revive' THEN 650
  WHEN 'max-revive' THEN 1600
  WHEN 'sacred-ash' THEN 3500
  WHEN 'ether' THEN 300
  WHEN 'max-ether' THEN 550
  WHEN 'elixir' THEN 900
  WHEN 'max-elixir' THEN 1500
  WHEN 'pp-up' THEN 850
  WHEN 'pp-max' THEN 2200
  WHEN 'rare-candy' THEN 1800
  WHEN 'exp-candy-xs' THEN 60
  WHEN 'exp-candy-s' THEN 150
  WHEN 'exp-candy-m' THEN 400
  WHEN 'exp-candy-l' THEN 900
  WHEN 'exp-candy-xl' THEN 1600
  WHEN 'bottle-cap' THEN 1500
  WHEN 'gold-bottle-cap' THEN 4000
  WHEN 'ability-capsule' THEN 2000
  WHEN 'ability-patch' THEN 3500
  ELSE CASE
    WHEN i.category IN ('all-mail','unused','baking-only','mulch','sandwich-ingredients','curry-ingredients','tm-materials','apricorn-box')
      THEN 20 + MOD(CRC32(i.name), 13) * 5
    WHEN i.category IN ('status-cures','medicine','healing','picky-healing','effort-drop','type-protection','in-a-pinch','stat-boosts')
      THEN 50 + MOD(CRC32(i.name), 14) * 10
    WHEN i.category IN ('special-balls','standard-balls','apricorn-balls')
      THEN 200 + MOD(CRC32(i.name), 13) * 25
    WHEN i.category IN ('evolution','vitamins','nature-mints','held-items','all-machines','species-specific','type-enhancement','training','effort-training','revival','pp-recovery')
      THEN 350 + MOD(CRC32(i.name), 29) * 25
    WHEN i.category IN ('mega-stones','z-crystals','dynamax-crystals','choice','plates','event-items')
      THEN 1200 + MOD(CRC32(i.name), 37) * 50
    ELSE 90 + MOD(CRC32(i.name), 25) * 10
  END
END
WHERE i.pokeapi_cost = 0 AND l.price = 100;
