CREATE TABLE `automation_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`boardId` text NOT NULL,
	`boardKind` text DEFAULT 'board' NOT NULL,
	`actorId` text NOT NULL,
	`title` text NOT NULL,
	`definition` text NOT NULL,
	`enabled` integer NOT NULL,
	`afterSequence` integer NOT NULL,
	`archivedAt` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`boardId`,`workspaceId`,`boardKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "automation_board_kind" CHECK("automation_rules"."boardKind" = 'board')
);
--> statement-breakpoint
CREATE INDEX `automation_board_collection` ON `automation_rules` (`boardId`,`archivedAt`,`id`);--> statement-breakpoint
CREATE INDEX `automation_enabled` ON `automation_rules` (`enabled`,`archivedAt`,`id`);--> statement-breakpoint
CREATE TABLE `automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`ruleId` text NOT NULL,
	`cardId` text NOT NULL,
	`ruleTitle` text NOT NULL,
	`cardTitle` text NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`sequence` integer NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`ruleId`) REFERENCES `automation_rules`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_run_source` ON `automation_runs` (`ruleId`,`cardId`,`source`);--> statement-breakpoint
CREATE INDEX `automation_run_order` ON `automation_runs` (`ruleId`,`sequence`);