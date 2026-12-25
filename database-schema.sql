-- Schema PostgreSQL completo definito in Drizzle.
-- Non e un dump del database attivo. Nessun dato incluso.
-- Schema iniziale per un database vuoto; nessuna migrazione incrementale.

CREATE TYPE "public"."license_status" AS ENUM('active', 'inactive');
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

CREATE TABLE "account_deletions" (
	"subject_hash" varchar(64) PRIMARY KEY NOT NULL,
	"subject_encrypted" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);

CREATE TABLE "municipal_communities" (
	"id" serial PRIMARY KEY NOT NULL,
	"municipal_unit_id" integer NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "municipal_communities_code_unique" UNIQUE("code"),
	CONSTRAINT "municipal_communities_elstat_code_unique" UNIQUE("elstat_code")
);

CREATE TABLE "municipal_units" (
	"id" serial PRIMARY KEY NOT NULL,
	"municipality_id" integer NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "municipal_units_code_unique" UNIQUE("code"),
	CONSTRAINT "municipal_units_elstat_code_unique" UNIQUE("elstat_code")
);

CREATE TABLE "municipalities" (
	"id" serial PRIMARY KEY NOT NULL,
	"regional_unit_id" integer NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "municipalities_code_unique" UNIQUE("code"),
	CONSTRAINT "municipalities_elstat_code_unique" UNIQUE("elstat_code")
);

CREATE TABLE "regional_units" (
	"id" serial PRIMARY KEY NOT NULL,
	"region_id" integer NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "regional_units_code_unique" UNIQUE("code"),
	CONSTRAINT "regional_units_elstat_code_unique" UNIQUE("elstat_code")
);

CREATE TABLE "regions" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "regions_code_unique" UNIQUE("code"),
	CONSTRAINT "regions_elstat_code_unique" UNIQUE("elstat_code")
);

CREATE TABLE "settlements" (
	"id" serial PRIMARY KEY NOT NULL,
	"municipal_community_id" integer NOT NULL,
	"code" varchar(100) NOT NULL,
	"elstat_code" varchar(20) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "settlements_code_unique" UNIQUE("code"),
	CONSTRAINT "settlements_elstat_code_unique" UNIQUE("elstat_code")
);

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

CREATE TABLE "taxi_licenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"taxi_base_id" integer NOT NULL,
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

CREATE TABLE "vehicle_photos" (
	"vehicle_id" uuid NOT NULL,
	"slot" integer DEFAULT 0 NOT NULL,
	"data" "bytea" NOT NULL,
	"hash" varchar(64) NOT NULL,
	CONSTRAINT "vehicle_photos_vehicle_id_slot_pk" PRIMARY KEY("vehicle_id","slot"),
	CONSTRAINT "vehicle_photos_slot_range" CHECK ("vehicle_photos"."slot" >= 0 AND "vehicle_photos"."slot" < 10)
);

CREATE TABLE "taxi_base_municipal_communities" (
	"taxi_base_id" integer NOT NULL,
	"municipal_community_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "taxi_base_municipal_communities_taxi_base_id_municipal_community_id_pk" PRIMARY KEY("taxi_base_id","municipal_community_id")
);

CREATE TABLE "taxi_bases" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(100) NOT NULL,
	"name_el" varchar(255) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_latin" varchar(255) NOT NULL,
	"display_name_el" varchar(255),
	"display_name_en" varchar(255),
	"display_name_latin" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "taxi_bases_code_unique" UNIQUE("code")
);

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

ALTER TABLE "bff_sessions" ADD CONSTRAINT "bff_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "municipal_communities" ADD CONSTRAINT "municipal_communities_municipal_unit_id_municipal_units_id_fk" FOREIGN KEY ("municipal_unit_id") REFERENCES "public"."municipal_units"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "municipal_units" ADD CONSTRAINT "municipal_units_municipality_id_municipalities_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipalities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "municipalities" ADD CONSTRAINT "municipalities_regional_unit_id_regional_units_id_fk" FOREIGN KEY ("regional_unit_id") REFERENCES "public"."regional_units"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "regional_units" ADD CONSTRAINT "regional_units_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_municipal_community_id_municipal_communities_id_fk" FOREIGN KEY ("municipal_community_id") REFERENCES "public"."municipal_communities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "license_vehicles" ADD CONSTRAINT "license_vehicles_license_id_taxi_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."taxi_licenses"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "taxi_licenses" ADD CONSTRAINT "taxi_licenses_taxi_base_id_taxi_bases_id_fk" FOREIGN KEY ("taxi_base_id") REFERENCES "public"."taxi_bases"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "taxi_licenses" ADD CONSTRAINT "taxi_licenses_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "vehicle_photos" ADD CONSTRAINT "vehicle_photos_vehicle_id_license_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."license_vehicles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "taxi_base_municipal_communities" ADD CONSTRAINT "taxi_base_municipal_communities_taxi_base_id_taxi_bases_id_fk" FOREIGN KEY ("taxi_base_id") REFERENCES "public"."taxi_bases"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "taxi_base_municipal_communities" ADD CONSTRAINT "taxi_base_municipal_communities_municipal_community_id_municipal_communities_id_fk" FOREIGN KEY ("municipal_community_id") REFERENCES "public"."municipal_communities"("id") ON DELETE no action ON UPDATE no action;
CREATE UNIQUE INDEX "bff_sessions_hash_unique" ON "bff_sessions" USING btree ("session_hash");
CREATE INDEX "bff_sessions_user_idx" ON "bff_sessions" USING btree ("user_id");
CREATE INDEX "bff_sessions_expires_idx" ON "bff_sessions" USING btree ("expires_at");
CREATE INDEX "municipal_communities_municipal_unit_id_idx" ON "municipal_communities" USING btree ("municipal_unit_id");
CREATE INDEX "municipal_units_municipality_id_idx" ON "municipal_units" USING btree ("municipality_id");
CREATE INDEX "municipalities_regional_unit_id_idx" ON "municipalities" USING btree ("regional_unit_id");
CREATE INDEX "regional_units_region_id_idx" ON "regional_units" USING btree ("region_id");
CREATE INDEX "settlements_municipal_community_id_idx" ON "settlements" USING btree ("municipal_community_id");
CREATE INDEX "license_vehicles_license_idx" ON "license_vehicles" USING btree ("license_id","position");
CREATE INDEX "taxi_licenses_taxi_base_id_idx" ON "taxi_licenses" USING btree ("taxi_base_id");
CREATE INDEX "taxi_licenses_owner_created_idx" ON "taxi_licenses" USING btree ("owner_user_id","created_at","id");
CREATE INDEX "taxi_licenses_created_idx" ON "taxi_licenses" USING btree ("created_at","id");
CREATE INDEX "taxi_base_municipal_communities_community_id_idx" ON "taxi_base_municipal_communities" USING btree ("municipal_community_id");

-- Settlement-level territories and cross-level overlap protection.
CREATE TABLE "taxi_base_settlements" (
  taxi_base_id integer NOT NULL REFERENCES taxi_bases(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  settlement_id integer NOT NULL REFERENCES settlements(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT taxi_base_settlements_pk PRIMARY KEY (taxi_base_id, settlement_id),
  CONSTRAINT taxi_base_settlements_settlement_unique UNIQUE (settlement_id)
);

-- Whole-community and settlement-level links must not overlap. This also
-- prevents a later community seed from silently swallowing a split community.
CREATE FUNCTION prevent_taxi_territory_overlap() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE community_id integer;
BEGIN
  IF TG_TABLE_NAME = 'taxi_base_settlements' THEN
    SELECT municipal_community_id INTO community_id FROM settlements WHERE id = NEW.settlement_id;
    PERFORM pg_advisory_xact_lock(76124007, community_id);
    IF EXISTS (SELECT 1 FROM taxi_base_municipal_communities WHERE municipal_community_id = community_id) THEN
      RAISE EXCEPTION 'Community % already has a whole-community taxi base link', community_id;
    END IF;
  ELSE
    community_id := NEW.municipal_community_id;
    PERFORM pg_advisory_xact_lock(76124007, community_id);
    IF EXISTS (
      SELECT 1 FROM taxi_base_settlements tbs
      JOIN settlements s ON s.id = tbs.settlement_id
      WHERE s.municipal_community_id = community_id
    ) THEN
      RAISE EXCEPTION 'Community % already has settlement-level taxi base links', community_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER taxi_base_settlements_no_community_overlap
BEFORE INSERT OR UPDATE ON taxi_base_settlements
FOR EACH ROW EXECUTE FUNCTION prevent_taxi_territory_overlap();

CREATE TRIGGER taxi_base_communities_no_settlement_overlap
BEFORE INSERT OR UPDATE ON taxi_base_municipal_communities
FOR EACH ROW EXECUTE FUNCTION prevent_taxi_territory_overlap();
