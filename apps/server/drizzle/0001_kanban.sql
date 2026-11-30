CREATE TABLE `kanban_items` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`kind` text NOT NULL,
	`parentId` text,
	`parentKind` text,
	`title` text NOT NULL,
	`rank` integer NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parentId`,`workspaceId`,`parentKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "kanban_parent_kind" CHECK(
      ("kanban_items"."kind" = 'board' AND "kanban_items"."parentId" IS NULL AND "kanban_items"."parentKind" IS NULL)
      OR ("kanban_items"."kind" = 'list' AND "kanban_items"."parentId" IS NOT NULL AND "kanban_items"."parentKind" IS 'board')
      OR ("kanban_items"."kind" = 'card' AND "kanban_items"."parentId" IS NOT NULL AND "kanban_items"."parentKind" IS 'list')
    ),
	CONSTRAINT "kanban_completion" CHECK("kanban_items"."completed" = 0 OR ("kanban_items"."kind" = 'card' AND "kanban_items"."completed" = 1)),
	CONSTRAINT "kanban_positive_rank" CHECK("kanban_items"."rank" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_parent_identity` ON `kanban_items` (`id`,`workspaceId`,`kind`);--> statement-breakpoint
CREATE INDEX `kanban_collection_order` ON `kanban_items` (`workspaceId`,`kind`,`parentId`,`archivedAt`,`rank`,`id`);