CREATE TABLE `conversation_members` (
	`conversationId` text NOT NULL,
	`actorId` text NOT NULL,
	`joinedAt` text NOT NULL,
	`leftAt` text,
	PRIMARY KEY(`conversationId`, `actorId`),
	FOREIGN KEY (`conversationId`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `actor_conversation_membership` ON `conversation_members` (`actorId`,`conversationId`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`cardId` text,
	`cardKind` text DEFAULT 'card' NOT NULL,
	`directKey` text,
	`createdBy` text NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`workspaceId`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdBy`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cardId`,`workspaceId`,`cardKind`) REFERENCES `kanban_items`(`id`,`workspaceId`,`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "conversation_scope_kind" CHECK("conversations"."cardKind" = 'card' AND
    ("conversations"."kind" = 'card') = ("conversations"."cardId" IS NOT NULL) AND
    ("conversations"."kind" = 'direct') = ("conversations"."directKey" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversation_scope` ON `conversations` (`id`,`workspaceId`);--> statement-breakpoint
CREATE INDEX `conversation_workspace_order` ON `conversations` (`workspaceId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_direct_conversation` ON `conversations` (`workspaceId`,`directKey`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_card_conversation` ON `conversations` (`workspaceId`,`cardId`);--> statement-breakpoint
CREATE TABLE `message_inbox` (
	`messageId` text NOT NULL,
	`actorId` text NOT NULL,
	`mentioned` integer NOT NULL,
	`adapterReceivedAt` text,
	`contextAvailableAt` text,
	`acknowledgedAt` text,
	`readAt` text,
	PRIMARY KEY(`actorId`, `messageId`),
	FOREIGN KEY (`messageId`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`conversationId` text NOT NULL,
	`authorId` text NOT NULL,
	`threadId` text,
	`sequence` integer NOT NULL,
	`persistedAt` text NOT NULL,
	`priority` text NOT NULL,
	`preview` text NOT NULL,
	`body` text NOT NULL,
	`mentionIds` text NOT NULL,
	`mentionAll` integer NOT NULL,
	`references` text NOT NULL,
	FOREIGN KEY (`authorId`) REFERENCES `actors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversationId`,`workspaceId`) REFERENCES `conversations`(`id`,`workspaceId`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`threadId`,`conversationId`) REFERENCES `messages`(`id`,`conversationId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_conversation_order` ON `messages` (`conversationId`,`sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `message_conversation_scope` ON `messages` (`id`,`conversationId`);--> statement-breakpoint
CREATE INDEX `message_thread_order` ON `messages` (`conversationId`,`threadId`,`sequence`);--> statement-breakpoint
CREATE INDEX `message_rate_order` ON `messages` (`workspaceId`,`authorId`,`persistedAt`);