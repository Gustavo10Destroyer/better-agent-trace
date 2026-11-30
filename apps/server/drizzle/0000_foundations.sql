CREATE TABLE `actors` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`avatar` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "actor_type" CHECK("actors"."type" IN ('human', 'agent', 'system'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `singleton_host` ON `actors` (`type`) WHERE "actors"."type" = 'human';--> statement-breakpoint
CREATE TABLE `agent_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`actorId` text NOT NULL,
	`tokenHash` text NOT NULL,
	`createdAt` text NOT NULL,
	`revokedAt` text,
	`revokedBy` text,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revokedBy`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_token_hash` ON `agent_credentials` (`tokenHash`);--> statement-breakpoint
CREATE UNIQUE INDEX `one_active_agent_token` ON `agent_credentials` (`actorId`) WHERE "agent_credentials"."revokedAt" IS NULL;--> statement-breakpoint
CREATE TABLE `directory_bindings` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`path` text NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`archivedAt` text,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `active_binding_path` ON `directory_bindings` (`path`) WHERE "directory_bindings"."archivedAt" IS NULL;--> statement-breakpoint
CREATE INDEX `bindings_workspace_order` ON `directory_bindings` (`workspaceId`,`id`);--> statement-breakpoint
CREATE TABLE `creation_requests` (
	`actorId` text NOT NULL,
	`key` text NOT NULL,
	`scope` text NOT NULL,
	`fingerprint` text NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`actorId`, `scope`, `key`),
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `events` (
	`eventId` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`sequence` integer NOT NULL,
	`type` text NOT NULL,
	`version` integer NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text,
	`entityId` text NOT NULL,
	`occurredAt` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_workspace_sequence` ON `events` (`workspaceId`,`sequence`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`startedAt` text NOT NULL,
	`endedAt` text,
	`state` text DEFAULT 'active' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "session_state" CHECK(("sessions"."state" = 'active' AND "sessions"."endedAt" IS NULL) OR ("sessions"."state" = 'ended' AND "sessions"."endedAt" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_identity_scope` ON `sessions` (`id`,`workspaceId`);--> statement-breakpoint
CREATE INDEX `sessions_workspace_order` ON `sessions` (`workspaceId`,`id`);--> statement-breakpoint
CREATE INDEX `sessions_workspace_state_order` ON `sessions` (`workspaceId`,`state`,`id`);--> statement-breakpoint
CREATE INDEX `sessions_actor` ON `sessions` (`actorId`);--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`archivedAt` text,
	`revision` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `workspaces_status_order` ON `workspaces` (`archivedAt`,`id`);