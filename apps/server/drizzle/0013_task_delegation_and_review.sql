ALTER TABLE `card_tasks` ADD `desiredCapabilities` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `card_tasks` ADD `delegation` text;--> statement-breakpoint
ALTER TABLE `card_tasks` ADD `collaborators` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `card_tasks` ADD `review` text;