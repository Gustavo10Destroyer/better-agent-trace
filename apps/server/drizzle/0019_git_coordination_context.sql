CREATE TABLE `git_coordination_contexts` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`repositoryId` text NOT NULL,
	`sessionId` text NOT NULL,
	`actorId` text NOT NULL,
	`hostId` text,
	`cardId` text,
	`revision` integer NOT NULL,
	`git` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`repositoryId`) REFERENCES `coordination_repositories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`hostId`) REFERENCES `execution_hosts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sessionId`,`workspaceId`) REFERENCES `sessions`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`,`workspaceId`) REFERENCES `card_tasks`(`cardId`,`workspaceId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `git_context_session_repo` ON `git_coordination_contexts` (`sessionId`,`repositoryId`);--> statement-breakpoint
CREATE INDEX `git_context_workspace` ON `git_coordination_contexts` (`workspaceId`,`id`);--> statement-breakpoint
CREATE INDEX `git_context_repository` ON `git_coordination_contexts` (`repositoryId`,`id`);