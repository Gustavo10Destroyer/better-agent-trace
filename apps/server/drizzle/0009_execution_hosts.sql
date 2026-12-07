CREATE TABLE `execution_host_grants` (
	`hostId` text NOT NULL,
	`actorId` text NOT NULL,
	`grantedAt` text NOT NULL,
	`revokedAt` text,
	PRIMARY KEY(`hostId`, `actorId`),
	FOREIGN KEY (`hostId`) REFERENCES `execution_hosts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `execution_host_grants_actor` ON `execution_host_grants` (`actorId`,`hostId`);--> statement-breakpoint
CREATE TABLE `execution_hosts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`platform` text NOT NULL,
	`createdAt` text NOT NULL,
	CONSTRAINT "execution_host_platform" CHECK("execution_hosts"."platform" IN ('native', 'posix', 'win32'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `local_execution_host` ON `execution_hosts` (`platform`) WHERE "execution_hosts"."platform" = 'native';--> statement-breakpoint
INSERT INTO `execution_hosts` (`id`, `name`, `platform`, `createdAt`) VALUES (
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', (random() & 3) + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  'Local', 'native', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);--> statement-breakpoint
CREATE TABLE `__new_directory_bindings` (
  `id` text PRIMARY KEY NOT NULL,
  `workspaceId` text NOT NULL REFERENCES `workspaces`(`id`),
  `hostId` text NOT NULL REFERENCES `execution_hosts`(`id`),
  `path` text NOT NULL,
  `createdAt` text NOT NULL,
  `updatedAt` text NOT NULL,
  `archivedAt` text,
  `revision` integer DEFAULT 1 NOT NULL
);--> statement-breakpoint
INSERT INTO `__new_directory_bindings` (`id`, `workspaceId`, `hostId`, `path`, `createdAt`, `updatedAt`, `archivedAt`, `revision`)
SELECT `id`, `workspaceId`, (SELECT `id` FROM `execution_hosts` WHERE `platform` = 'native'), `path`, `createdAt`, `updatedAt`, `archivedAt`, `revision`
FROM `directory_bindings`;--> statement-breakpoint
DROP TABLE `directory_bindings`;--> statement-breakpoint
ALTER TABLE `__new_directory_bindings` RENAME TO `directory_bindings`;--> statement-breakpoint
CREATE INDEX `bindings_workspace_order` ON `directory_bindings` (`workspaceId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `active_binding_host_path` ON `directory_bindings` (`hostId`,`path`) WHERE "directory_bindings"."archivedAt" IS NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `hostId` text REFERENCES execution_hosts(id);--> statement-breakpoint
CREATE INDEX `sessions_host_actor_state` ON `sessions` (`hostId`,`actorId`,`state`);
