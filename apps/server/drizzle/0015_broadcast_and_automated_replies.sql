ALTER TABLE `messages` ADD `automatedResponseTo` text REFERENCES messages(id);--> statement-breakpoint
ALTER TABLE `messages` ADD `automationDepth` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `message_automated_response_deduplication` ON `messages` (`authorId`,`automatedResponseTo`) WHERE "messages"."automatedResponseTo" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_broadcast_conversation` ON `conversations` (`workspaceId`) WHERE "conversations"."kind" = 'broadcast';