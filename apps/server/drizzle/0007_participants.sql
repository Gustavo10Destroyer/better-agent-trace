CREATE TABLE `browser_sessions` (
	`tokenHash` text PRIMARY KEY NOT NULL,
	`credentialId` text NOT NULL,
	`expiresAt` text NOT NULL,
	FOREIGN KEY (`credentialId`) REFERENCES `agent_credentials`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`actorId` text NOT NULL,
	`workspaceId` text NOT NULL,
	`role` text NOT NULL,
	PRIMARY KEY(`actorId`, `workspaceId`),
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "workspace_member_role" CHECK("workspace_members"."role" IN ('viewer', 'editor'))
);
--> statement-breakpoint
CREATE INDEX `workspace_members_by_workspace` ON `workspace_members` (`workspaceId`);--> statement-breakpoint
DROP INDEX `singleton_host`;--> statement-breakpoint
ALTER TABLE `actors` ADD `isHost` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `actors` ADD `limitedToWorkspaces` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `actors` ADD `identifier` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `actors` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `actors` ADD `integration` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `actors` ADD `ownerId` text REFERENCES actors(id);--> statement-breakpoint
ALTER TABLE `actors` ADD `deactivatedAt` text;--> statement-breakpoint
ALTER TABLE `actors` ADD `lastConnectedAt` text;--> statement-breakpoint
UPDATE `actors` SET `isHost` = 1 WHERE `type` = 'human';--> statement-breakpoint
CREATE UNIQUE INDEX `singleton_host` ON `actors` (`isHost`) WHERE "actors"."isHost" = 1;--> statement-breakpoint
CREATE INDEX `event_actor_activity` ON `events` (`actorId`,`occurredAt`);
