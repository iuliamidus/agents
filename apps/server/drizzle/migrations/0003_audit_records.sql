CREATE TABLE `audit_records` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`record_id` text NOT NULL,
	`run_id` text NOT NULL,
	`ts` text NOT NULL,
	`kind` text NOT NULL,
	`record_json` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_records_record_id_unique` ON `audit_records` (`record_id`);--> statement-breakpoint
CREATE INDEX `audit_records_run` ON `audit_records` (`run_id`);--> statement-breakpoint
CREATE TRIGGER `audit_records_no_update` BEFORE UPDATE ON `audit_records` BEGIN SELECT RAISE(ABORT, 'audit records are append-only'); END;--> statement-breakpoint
CREATE TRIGGER `audit_records_no_delete` BEFORE DELETE ON `audit_records` BEGIN SELECT RAISE(ABORT, 'audit records are append-only'); END;
