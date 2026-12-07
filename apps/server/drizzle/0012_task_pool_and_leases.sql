CREATE TABLE `card_tasks` (
	`cardId` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`cardKind` text DEFAULT 'card' NOT NULL,
	`parentCardId` text,
	`published` integer DEFAULT true NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`state` text DEFAULT 'available' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`requirements` text NOT NULL,
	`assignedActorId` text,
	`blocker` text,
	`checkpointId` text,
	`result` text,
	`evidenceIds` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignedActorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checkpointId`) REFERENCES `checkpoints`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`,`workspaceId`,`cardKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parentCardId`,`workspaceId`,`cardKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "card_task_kind" CHECK("card_tasks"."cardKind" = 'card'),
	CONSTRAINT "card_task_parent" CHECK("card_tasks"."parentCardId" IS NULL OR "card_tasks"."parentCardId" <> "card_tasks"."cardId"),
	CONSTRAINT "card_task_progress" CHECK("card_tasks"."progress" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_task_scope` ON `card_tasks` (`cardId`,`workspaceId`);--> statement-breakpoint
CREATE INDEX `card_task_pool` ON `card_tasks` (`workspaceId`,`published`,`cardId`);--> statement-breakpoint
CREATE TABLE `task_leases` (
	`id` text PRIMARY KEY NOT NULL,
	`cardId` text NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text NOT NULL,
	`acquiredAt` text NOT NULL,
	`expiresAt` text NOT NULL,
	`endedAt` text,
	`endReason` text,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`,`workspaceId`) REFERENCES `card_tasks`(`cardId`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "task_lease_end" CHECK(("task_leases"."endedAt" IS NULL) = ("task_leases"."endReason" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_active_lease` ON `task_leases` (`cardId`) WHERE "task_leases"."endedAt" IS NULL;--> statement-breakpoint
CREATE INDEX `task_lease_history` ON `task_leases` (`cardId`,`id`);--> statement-breakpoint
CREATE INDEX `task_lease_expiry` ON `task_leases` (`expiresAt`,`id`) WHERE "task_leases"."endedAt" IS NULL;--> statement-breakpoint
CREATE INDEX `actor_task_leases` ON `task_leases` (`actorId`,`expiresAt`) WHERE "task_leases"."endedAt" IS NULL;