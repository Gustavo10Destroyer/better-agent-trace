CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`namespace` text NOT NULL,
	`type` text NOT NULL,
	`externalId` text NOT NULL,
	`title` text NOT NULL,
	`metadataVersion` integer NOT NULL,
	`metadata` text NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `artifact_external_identity` ON `artifacts` (`workspaceId`,`namespace`,`type`,`externalId`,`metadataVersion`);--> statement-breakpoint
CREATE UNIQUE INDEX `artifact_workspace_identity` ON `artifacts` (`id`,`workspaceId`);--> statement-breakpoint
CREATE INDEX `artifacts_workspace_order` ON `artifacts` (`workspaceId`,`id`);--> statement-breakpoint
CREATE TABLE `card_artifacts` (
	`cardId` text NOT NULL,
	`workspaceId` text NOT NULL,
	`cardKind` text DEFAULT 'card' NOT NULL,
	`artifactId` text NOT NULL,
	PRIMARY KEY(`cardId`, `artifactId`),
	FOREIGN KEY (`cardId`,`workspaceId`,`cardKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`artifactId`,`workspaceId`) REFERENCES `artifacts`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "card_artifact_kind" CHECK("card_artifacts"."cardKind" = 'card')
);
--> statement-breakpoint
CREATE TABLE `checkpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text,
	`createdSequence` integer NOT NULL,
	`objective` text NOT NULL,
	`currentStatus` text NOT NULL,
	`nextSteps` text NOT NULL,
	`blockers` text NOT NULL,
	`references` text NOT NULL,
	`createdAt` text NOT NULL,
	`version` integer NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checkpoint_workspace_sequence` ON `checkpoints` (`workspaceId`,`createdSequence`);--> statement-breakpoint
CREATE INDEX `checkpoints_workspace_session` ON `checkpoints` (`workspaceId`,`sessionId`,`createdSequence`);--> statement-breakpoint
CREATE TABLE `trace_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`actorId` text NOT NULL,
	`sessionId` text,
	`createdSequence` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`references` text NOT NULL,
	`revision` integer NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trace_workspace_sequence` ON `trace_entries` (`workspaceId`,`createdSequence`);--> statement-breakpoint
CREATE INDEX `trace_workspace_archive` ON `trace_entries` (`workspaceId`,`archivedAt`,`createdSequence`);--> statement-breakpoint
CREATE TABLE `trace_revisions` (
	`traceId` text NOT NULL,
	`revision` integer NOT NULL,
	`editorId` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`references` text NOT NULL,
	`archivedAt` text,
	`recordedAt` text NOT NULL,
	PRIMARY KEY(`traceId`, `revision`),
	FOREIGN KEY (`traceId`) REFERENCES `trace_entries`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`editorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
