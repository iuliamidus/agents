CREATE TABLE `checkout_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`currency` text NOT NULL,
	`session_json` text NOT NULL,
	`order_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`merchant` text NOT NULL,
	`category` text,
	`tags` text NOT NULL,
	`image_url` text,
	`availability` text NOT NULL,
	`price_amount_minor` integer NOT NULL,
	`price_currency` text NOT NULL,
	`provenance_source_id` text NOT NULL,
	`provenance_url` text,
	`provenance_fetched_at` text NOT NULL
);
