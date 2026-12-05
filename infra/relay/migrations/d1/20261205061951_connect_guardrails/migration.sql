CREATE TABLE `relay_connect_entitlement_events` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`entitlement_id` text,
	`kind` text NOT NULL,
	`detail_json` text,
	`actor` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `relay_connect_entitlements` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`extra_links` integer NOT NULL,
	`source` text NOT NULL,
	`external_ref` text,
	`period_end` text,
	`notice_sent_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `relay_tunnel_census` (
	`id` text PRIMARY KEY,
	`total_tunnels` integer NOT NULL,
	`checked_at` text NOT NULL,
	`alerted_level` integer DEFAULT 0 NOT NULL,
	`alerted_at` text
);
--> statement-breakpoint
ALTER TABLE `relay_environment_links` ADD `install_hash` text;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `tunnel_deleted_at` text;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `tunnel_recorded_at` text;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `pool` text DEFAULT 'free' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_relay_connect_entitlement_events_user` ON `relay_connect_entitlement_events` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_relay_connect_entitlements_user` ON `relay_connect_entitlements` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_relay_connect_entitlements_external_ref` ON `relay_connect_entitlements` (`external_ref`);--> statement-breakpoint
CREATE INDEX `idx_relay_environment_links_install` ON `relay_environment_links` (`install_hash`,`revoked_at`);--> statement-breakpoint
UPDATE relay_managed_endpoint_allocations SET pool='granted' WHERE user_id IN (SELECT user_id FROM relay_managed_tunnel_limits);
--> statement-breakpoint
UPDATE relay_managed_endpoint_allocations SET tunnel_recorded_at = updated_at WHERE tunnel_id IS NOT NULL;
