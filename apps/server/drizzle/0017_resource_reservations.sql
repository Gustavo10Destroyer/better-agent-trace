CREATE TABLE `coordination_repositories` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`pathCase` text NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coordination_repository_key` ON `coordination_repositories` (`workspaceId`,`key`);--> statement-breakpoint
CREATE TABLE `resource_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text,
	`cardId` text,
	`mode` text NOT NULL,
	`resources` text NOT NULL,
	`acquiredAt` text NOT NULL,
	`expiresAt` text NOT NULL,
	`endedAt` text,
	`endReason` text,
	`detail` text,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`,`workspaceId`) REFERENCES `card_tasks`(`cardId`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reservation_mode" CHECK("resource_reservations"."mode" IN ('shared', 'exclusive', 'advisory')),
	CONSTRAINT "reservation_end" CHECK(("resource_reservations"."endedAt" IS NULL) = ("resource_reservations"."endReason" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `reservation_workspace_order` ON `resource_reservations` (`workspaceId`,`id`);--> statement-breakpoint
CREATE INDEX `reservation_live_expiry` ON `resource_reservations` (`workspaceId`,`expiresAt`) WHERE "resource_reservations"."endedAt" IS NULL;