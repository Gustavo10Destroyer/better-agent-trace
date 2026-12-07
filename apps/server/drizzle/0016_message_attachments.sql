CREATE TABLE `message_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`messageId` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`hash` text NOT NULL,
	`preview` text,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`messageId`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `message_attachment_order` ON `message_attachments` (`messageId`,`id`);