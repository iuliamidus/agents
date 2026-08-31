CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`ts` text NOT NULL,
	`actor` text NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_run_seq_unique` ON `events` (`run_id`,`seq`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`brief` text NOT NULL,
	`status` text NOT NULL,
	`intent_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
