CREATE TYPE "public"."license_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TABLE "bff_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"session_hash" varchar(64) NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"access_expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"id" serial PRIMARY KEY NOT NULL,
	"region_id" integer NOT NULL,
	"regional_unit_id" integer,
	"code" varchar(100) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"official_code" varchar(20),
	"source_url" varchar(1000),
	"source_reference" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cities_code_unique" UNIQUE("code"),
	CONSTRAINT "cities_official_code_unique" UNIQUE("official_code")
);
--> statement-breakpoint
CREATE TABLE "regional_units" (
	"id" serial PRIMARY KEY NOT NULL,
	"region_id" integer NOT NULL,
	"code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "regional_units_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "regions" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(100) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "regions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "license_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"license_id" uuid NOT NULL,
	"plate" varchar(20),
	"brand" varchar(100),
	"price" numeric(10, 2),
	"price_includes_tax" boolean,
	"mileage" integer,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "license_vehicles_mileage_nonnegative" CHECK ("license_vehicles"."mileage" >= 0),
	CONSTRAINT "license_vehicles_price_nonnegative" CHECK ("license_vehicles"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "taxi_licenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"city_id" integer NOT NULL,
	"owner_user_id" uuid,
	"email" varchar(320),
	"phone" varchar(30),
	"facebook" varchar(255),
	"instagram" varchar(255),
	"telegram" varchar(255),
	"x" varchar(255),
	"status" "license_status" NOT NULL,
	"issue_date" date,
	"price" numeric(10, 2),
	"price_includes_tax" boolean,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taxi_licenses_price_nonnegative" CHECK ("taxi_licenses"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vehicle_photos" (
	"vehicle_id" uuid NOT NULL,
	"slot" integer DEFAULT 0 NOT NULL,
	"data" "bytea" NOT NULL,
	"hash" varchar(64) NOT NULL,
	CONSTRAINT "vehicle_photos_vehicle_id_slot_pk" PRIMARY KEY("vehicle_id","slot"),
	CONSTRAINT "vehicle_photos_slot_range" CHECK ("vehicle_photos"."slot" >= 0 AND "vehicle_photos"."slot" < 10)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"keycloak_subject" varchar(255),
	"first_name" varchar(100),
	"last_name" varchar(100),
	"phone_number" varchar(20),
	"email" varchar(320) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "users_keycloak_subject_unique" UNIQUE("keycloak_subject"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "bff_sessions" ADD CONSTRAINT "bff_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_regional_unit_id_regional_units_id_fk" FOREIGN KEY ("regional_unit_id") REFERENCES "public"."regional_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regional_units" ADD CONSTRAINT "regional_units_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_vehicles" ADD CONSTRAINT "license_vehicles_license_id_taxi_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."taxi_licenses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taxi_licenses" ADD CONSTRAINT "taxi_licenses_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taxi_licenses" ADD CONSTRAINT "taxi_licenses_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_photos" ADD CONSTRAINT "vehicle_photos_vehicle_id_license_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."license_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bff_sessions_hash_unique" ON "bff_sessions" USING btree ("session_hash");--> statement-breakpoint
CREATE INDEX "bff_sessions_user_idx" ON "bff_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "bff_sessions_expires_idx" ON "bff_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "license_vehicles_license_idx" ON "license_vehicles" USING btree ("license_id","position");--> statement-breakpoint
CREATE INDEX "taxi_licenses_owner_created_idx" ON "taxi_licenses" USING btree ("owner_user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "taxi_licenses_created_idx" ON "taxi_licenses" USING btree ("created_at","id");