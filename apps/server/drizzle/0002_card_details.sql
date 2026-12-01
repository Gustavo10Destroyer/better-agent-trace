CREATE TABLE `board_catalog` (
	`id` text PRIMARY KEY NOT NULL,
	`boardId` text NOT NULL,
	`definition` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`createdAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`boardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `board_catalog_order` ON `board_catalog` (`boardId`,`createdAt`,`id`);--> statement-breakpoint
CREATE TABLE `card_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`cardId` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`hash` text NOT NULL,
	`preview` text,
	`createdAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_attachment_order` ON `card_attachments` (`cardId`,`createdAt`,`id`);--> statement-breakpoint
CREATE TABLE `card_checklists` (
	`id` text PRIMARY KEY NOT NULL,
	`cardId` text NOT NULL,
	`title` text NOT NULL,
	`createdAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_checklist_order` ON `card_checklists` (`cardId`,`createdAt`,`id`);--> statement-breakpoint
CREATE TABLE `card_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`cardId` text NOT NULL,
	`actorId` text NOT NULL,
	`body` text NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_comment_order` ON `card_comments` (`cardId`,`createdAt`,`id`);--> statement-breakpoint
CREATE TABLE `card_dependencies` (
	`id` text PRIMARY KEY NOT NULL,
	`cardId` text NOT NULL,
	`targetId` text NOT NULL,
	`relationship` text NOT NULL,
	`createdAt` text NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`targetId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "dependency_not_self" CHECK("card_dependencies"."cardId" <> "card_dependencies"."targetId")
);
--> statement-breakpoint
CREATE INDEX `card_dependency_order` ON `card_dependencies` (`cardId`,`createdAt`,`id`);--> statement-breakpoint
CREATE INDEX `dependency_target` ON `card_dependencies` (`targetId`);--> statement-breakpoint
CREATE UNIQUE INDEX `active_card_dependency` ON `card_dependencies` (`cardId`,`targetId`,`relationship`) WHERE "card_dependencies"."archivedAt" IS NULL;--> statement-breakpoint
CREATE TABLE `card_fields` (
	`cardId` text NOT NULL,
	`fieldId` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`cardId`, `fieldId`),
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fieldId`) REFERENCES `board_catalog`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `field_cards` ON `card_fields` (`fieldId`);--> statement-breakpoint
CREATE TABLE `card_labels` (
	`cardId` text NOT NULL,
	`labelId` text NOT NULL,
	PRIMARY KEY(`cardId`, `labelId`),
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`labelId`) REFERENCES `board_catalog`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `label_cards` ON `card_labels` (`labelId`);--> statement-breakpoint
CREATE TABLE `card_profiles` (
	`cardId` text PRIMARY KEY NOT NULL,
	`description` text,
	`startDate` text,
	`dueDate` text,
	`cover` text,
	FOREIGN KEY (`cardId`) REFERENCES `kanban_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`checklistId` text NOT NULL,
	`actorId` text NOT NULL,
	`title` text NOT NULL,
	`rank` integer NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`archivedAt` text,
	FOREIGN KEY (`checklistId`) REFERENCES `card_checklists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checklist_item_order` ON `checklist_items` (`checklistId`,`archivedAt`,`rank`,`id`);--> statement-breakpoint
CREATE TABLE `comment_mentions` (
	`commentId` text NOT NULL,
	`actorId` text NOT NULL,
	PRIMARY KEY(`commentId`, `actorId`),
	FOREIGN KEY (`commentId`) REFERENCES `card_comments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
