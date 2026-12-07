CREATE TABLE `reservation_access_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`reservationId` text NOT NULL,
	`holderId` text NOT NULL,
	`requesterId` text NOT NULL,
	`reason` text NOT NULL,
	`state` text NOT NULL,
	`requestedAt` text NOT NULL,
	`decidedAt` text,
	`note` text,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reservationId`) REFERENCES `resource_reservations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`holderId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requesterId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `reservation_access_holder` ON `reservation_access_requests` (`workspaceId`,`holderId`,`id`);--> statement-breakpoint
CREATE INDEX `reservation_access_requester` ON `reservation_access_requests` (`workspaceId`,`requesterId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `reservation_pending_request` ON `reservation_access_requests` (`reservationId`,`requesterId`) WHERE "reservation_access_requests"."state" = 'pending';