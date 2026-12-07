CREATE TABLE `__new_browser_sessions` (
	`tokenHash` text PRIMARY KEY NOT NULL,
	`credentialId` text,
	`expiresAt` text NOT NULL,
	FOREIGN KEY (`credentialId`) REFERENCES `agent_credentials`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_browser_sessions`("tokenHash", "credentialId", "expiresAt") SELECT "tokenHash", "credentialId", "expiresAt" FROM `browser_sessions`;--> statement-breakpoint
DROP TABLE `browser_sessions`;--> statement-breakpoint
ALTER TABLE `__new_browser_sessions` RENAME TO `browser_sessions`;
