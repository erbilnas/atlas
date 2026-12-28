UPDATE `source_records`
SET `raw_json` = json_remove(`raw_json`, '$."Private Notes"')
WHERE `source` = 'goodreads'
  AND `raw_json` IS NOT NULL
  AND json_valid(`raw_json`)
  AND json_type(`raw_json`, '$."Private Notes"') IS NOT NULL;
--> statement-breakpoint
UPDATE `source_records`
SET `raw_json` = json_remove(`raw_json`, '$.raw."Private Notes"')
WHERE `source` = 'goodreads'
  AND `raw_json` IS NOT NULL
  AND json_valid(`raw_json`)
  AND json_type(`raw_json`, '$.raw."Private Notes"') IS NOT NULL;
--> statement-breakpoint
UPDATE `source_records`
SET `raw_json` = json_remove(
  `raw_json`,
  '$.play_notes',
  '$.comp_main_notes',
  '$.comp_plus_notes',
  '$.comp_100_notes',
  '$.comp_speed_notes',
  '$.comp_speed100_notes',
  '$.retired_notes'
)
WHERE `source` = 'hltb'
  AND `raw_json` IS NOT NULL
  AND json_valid(`raw_json`);
