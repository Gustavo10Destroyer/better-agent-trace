CREATE TABLE `private_workspace_events` (
	`eventId` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`recipientId` text NOT NULL,
	`sequence` integer NOT NULL,
	`type` text NOT NULL,
	`version` integer NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text,
	`entityId` text NOT NULL,
	`occurredAt` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipientId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `private_workspace_event_sequence` ON `private_workspace_events` (`workspaceId`,`recipientId`,`sequence`);