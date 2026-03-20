export interface SQLiteMigration {
  id: string;
  statements: string[];
}

export const sqliteMigrations: SQLiteMigration[] = [
  {
    id: '001_create_search_runs',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS search_runs (
          id TEXT PRIMARY KEY,
          query TEXT NOT NULL,
          location TEXT,
          status TEXT NOT NULL,
          started_at TEXT NOT NULL,
          finished_at TEXT,
          total_found INTEGER NOT NULL DEFAULT 0,
          total_enriched INTEGER NOT NULL DEFAULT 0
        )
      `,
    ],
  },
  {
    id: '002_create_lead_records',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS lead_records (
          id TEXT PRIMARY KEY,
          search_run_id TEXT,
          external_id TEXT,
          display_name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          legal_name TEXT,
          trade_name TEXT,
          description TEXT,
          status TEXT NOT NULL,
          segment TEXT,
          subsegment TEXT,
          keywords_json TEXT NOT NULL,
          dedupe_key TEXT NOT NULL,
          location_label TEXT,
          services_json TEXT NOT NULL,
          service_area TEXT,
          opening_hours_json TEXT NOT NULL,
          cnpj TEXT,
          rating REAL,
          review_count INTEGER,
          source TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_url TEXT,
          confidence REAL,
          last_seen_at TEXT NOT NULL,
          raw_payload_json TEXT,
          quality_score REAL NOT NULL,
          completeness_score REAL NOT NULL,
          confidence_score REAL NOT NULL,
          relevance_score REAL NOT NULL,
          priority_score REAL NOT NULL,
          score_grade TEXT NOT NULL,
          score_breakdown_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          collected_at TEXT NOT NULL,
          FOREIGN KEY (search_run_id) REFERENCES search_runs(id)
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_dedupe_key ON lead_records(dedupe_key)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_display_name ON lead_records(display_name)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_created_at ON lead_records(created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_priority_score ON lead_records(priority_score)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_segment ON lead_records(segment)`,
    ],
  },
  {
    id: '003_create_lead_relation_tables',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS lead_phones (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          phone_original TEXT NOT NULL,
          phone_normalized TEXT,
          ddi TEXT,
          ddd TEXT,
          has_whatsapp INTEGER NOT NULL DEFAULT 0,
          is_primary INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS lead_emails (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          email TEXT NOT NULL,
          email_domain TEXT,
          is_valid INTEGER NOT NULL DEFAULT 0,
          is_primary INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS lead_websites (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          website_url TEXT NOT NULL,
          domain TEXT,
          is_primary INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS lead_addresses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          formatted_address TEXT,
          street TEXT,
          number TEXT,
          neighborhood TEXT,
          city TEXT,
          state TEXT,
          zip_code TEXT,
          is_primary INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS lead_social_profiles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          platform TEXT NOT NULL,
          url TEXT NOT NULL,
          handle TEXT,
          is_primary INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS lead_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_name TEXT NOT NULL,
          source_url TEXT,
          evidence TEXT,
          confidence REAL,
          observed_at TEXT NOT NULL,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_lead_phones_lead_id ON lead_phones(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_phones_phone_normalized ON lead_phones(phone_normalized)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_emails_lead_id ON lead_emails(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_emails_domain ON lead_emails(email_domain)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_websites_lead_id ON lead_websites(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_websites_domain ON lead_websites(domain)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_addresses_lead_id ON lead_addresses(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_addresses_city_state ON lead_addresses(city, state)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_social_profiles_lead_id ON lead_social_profiles(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_sources_lead_id ON lead_sources(lead_id)`,
    ],
  },
  {
    id: '004_create_lead_snapshots',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS lead_snapshots (
          id TEXT PRIMARY KEY,
          lead_id TEXT NOT NULL,
          snapshot_type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (lead_id) REFERENCES lead_records(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_lead_snapshots_lead_id ON lead_snapshots(lead_id)`,
      `CREATE INDEX IF NOT EXISTS idx_lead_snapshots_created_at ON lead_snapshots(created_at)`,
    ],
  },
  {
    id: '005_fix_dedupe_index',
    statements: [
      `DROP INDEX IF EXISTS idx_lead_records_dedupe_key`,
      `CREATE INDEX IF NOT EXISTS idx_lead_records_dedupe_key ON lead_records(dedupe_key)`,
    ],
  },
  {
    id: '006_add_country_to_lead_addresses',
    statements: [
      `ALTER TABLE lead_addresses ADD COLUMN country TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_lead_addresses_country ON lead_addresses(country)`,
    ],
  },
  {
    id: '007_create_company_tables',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS companies (
          id TEXT PRIMARY KEY,
          external_id TEXT,
          display_name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          legal_name TEXT,
          trade_name TEXT,
          description TEXT,
          status TEXT NOT NULL,
          cnpj TEXT,
          segment TEXT,
          subsegment TEXT,
          keywords_json TEXT NOT NULL,
          location_label TEXT,
          service_area TEXT,
          opening_hours_json TEXT NOT NULL,
          rating REAL,
          review_count INTEGER,
          source TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_url TEXT,
          confidence REAL,
          raw_payload_json TEXT,
          quality_score REAL NOT NULL,
          completeness_score REAL NOT NULL,
          confidence_score REAL NOT NULL,
          relevance_score REAL NOT NULL,
          priority_score REAL NOT NULL,
          score_grade TEXT NOT NULL,
          score_breakdown_json TEXT NOT NULL,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_profiles (
          company_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          status TEXT NOT NULL,
          segment TEXT,
          subsegment TEXT,
          country TEXT,
          state TEXT,
          city TEXT,
          neighborhood TEXT,
          street TEXT,
          number TEXT,
          zip_code TEXT,
          primary_phone TEXT,
          primary_email TEXT,
          primary_website TEXT,
          phones_count INTEGER NOT NULL DEFAULT 0,
          emails_count INTEGER NOT NULL DEFAULT 0,
          websites_count INTEGER NOT NULL DEFAULT 0,
          addresses_count INTEGER NOT NULL DEFAULT 0,
          priority_score REAL NOT NULL DEFAULT 0,
          score_grade TEXT NOT NULL DEFAULT 'D',
          search_document TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_snapshots (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL,
          snapshot_type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_companies_normalized_name ON companies(normalized_name)`,
      `CREATE INDEX IF NOT EXISTS idx_companies_cnpj ON companies(cnpj)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_location ON company_profiles(country, state, city, neighborhood)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_priority_score ON company_profiles(priority_score)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_updated_at ON company_profiles(updated_at)`,
      `CREATE INDEX IF NOT EXISTS idx_company_snapshots_company_id ON company_snapshots(company_id)`,
    ],
  },
  {
    id: '008_create_company_attribute_tables',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS company_phones (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          phone_raw TEXT NOT NULL,
          phone_normalized TEXT,
          ddi TEXT,
          ddd TEXT,
          has_whatsapp INTEGER NOT NULL DEFAULT 0,
          is_primary INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, phone_normalized),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_emails (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          email_raw TEXT NOT NULL,
          email_normalized TEXT NOT NULL,
          domain TEXT,
          is_valid INTEGER NOT NULL DEFAULT 0,
          is_primary INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, email_normalized),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_websites (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          website_url_raw TEXT NOT NULL,
          domain TEXT,
          website_identity_key TEXT NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, website_identity_key),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_addresses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          country TEXT,
          state TEXT,
          city TEXT,
          neighborhood TEXT,
          street TEXT,
          number TEXT,
          zip_code TEXT,
          formatted_address TEXT,
          address_fingerprint TEXT NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, address_fingerprint),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_social_profiles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          platform TEXT NOT NULL,
          url TEXT NOT NULL,
          handle TEXT,
          is_primary INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, platform, url),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          segment TEXT NOT NULL,
          subsegment TEXT,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, segment, subsegment),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_services (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          service_name TEXT NOT NULL,
          service_normalized TEXT NOT NULL,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, service_normalized),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS company_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_name TEXT NOT NULL,
          source_url TEXT,
          evidence TEXT,
          confidence REAL,
          observed_at TEXT NOT NULL,
          times_seen INTEGER NOT NULL DEFAULT 1,
          UNIQUE(company_id, source_type, source_name, source_url, evidence),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_company_id ON company_phones(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_phone_normalized ON company_phones(phone_normalized)`,
      `CREATE INDEX IF NOT EXISTS idx_company_emails_company_id ON company_emails(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_emails_email_normalized ON company_emails(email_normalized)`,
      `CREATE INDEX IF NOT EXISTS idx_company_websites_company_id ON company_websites(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_websites_domain ON company_websites(domain)`,
      `CREATE INDEX IF NOT EXISTS idx_company_addresses_company_id ON company_addresses(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_addresses_location ON company_addresses(country, state, city, neighborhood)`,
      `CREATE INDEX IF NOT EXISTS idx_company_addresses_zip_code ON company_addresses(zip_code)`,
      `CREATE INDEX IF NOT EXISTS idx_company_social_profiles_company_id ON company_social_profiles(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_services_company_id ON company_services(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_company_sources_company_id ON company_sources(company_id)`,
    ],
  },
  {
    id: '009_create_search_result_and_evidence_tables',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS search_run_results (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          search_run_id TEXT NOT NULL,
          company_id TEXT NOT NULL,
          rank_position INTEGER NOT NULL,
          quality_score REAL NOT NULL DEFAULT 0,
          completeness_score REAL NOT NULL DEFAULT 0,
          confidence_score REAL NOT NULL DEFAULT 0,
          relevance_score REAL NOT NULL DEFAULT 0,
          priority_score REAL NOT NULL DEFAULT 0,
          score_grade TEXT NOT NULL DEFAULT 'D',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(search_run_id, company_id),
          FOREIGN KEY (search_run_id) REFERENCES search_runs(id) ON DELETE CASCADE,
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS attribute_evidences (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          company_id TEXT NOT NULL,
          search_run_id TEXT,
          attribute_type TEXT NOT NULL,
          attribute_key TEXT NOT NULL,
          attribute_value TEXT,
          source_name TEXT,
          source_url TEXT,
          evidence TEXT,
          confidence REAL,
          observed_at TEXT NOT NULL,
          UNIQUE(search_run_id, company_id, attribute_type, attribute_key, source_url, evidence),
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
          FOREIGN KEY (search_run_id) REFERENCES search_runs(id) ON DELETE SET NULL
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_search_run_results_search_run_id ON search_run_results(search_run_id)`,
      `CREATE INDEX IF NOT EXISTS idx_search_run_results_company_id ON search_run_results(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_attribute_evidences_company_id ON attribute_evidences(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_attribute_evidences_search_run_id ON attribute_evidences(search_run_id)`,
      `CREATE INDEX IF NOT EXISTS idx_attribute_evidences_attribute_type ON attribute_evidences(attribute_type)`,
    ],
  },
  {
    id: '010_create_campaign_drafts',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS campaign_drafts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          channel TEXT NOT NULL,
          status TEXT NOT NULL,
          filters_json TEXT NOT NULL,
          template_json TEXT NOT NULL,
          audience_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_campaign_drafts_channel ON campaign_drafts(channel)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_drafts_status ON campaign_drafts(status)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_drafts_created_at ON campaign_drafts(created_at)`,
    ],
  },
  {
    id: '011_improve_company_match_indexes',
    statements: [
      `CREATE INDEX IF NOT EXISTS idx_company_addresses_fingerprint ON company_addresses(address_fingerprint)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_name_city_state ON company_profiles(normalized_name, city, state)`,
    ],
  },
  {
    id: '012_add_phone_delivery_fields_and_campaign_dispatches',
    statements: [
      `ALTER TABLE company_phones ADD COLUMN phone_e164 TEXT`,
      `ALTER TABLE company_phones ADD COLUMN country_code TEXT`,
      `ALTER TABLE company_phones ADD COLUMN region_code TEXT`,
      `ALTER TABLE company_phones ADD COLUMN national_number TEXT`,
      `ALTER TABLE company_phones ADD COLUMN is_possible INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE company_phones ADD COLUMN is_valid INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE company_phones ADD COLUMN phone_type TEXT`,
      `ALTER TABLE company_phones ADD COLUMN whatsapp_jid TEXT`,
      `ALTER TABLE company_phones ADD COLUMN is_sendable INTEGER NOT NULL DEFAULT 0`,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_phone_e164 ON company_phones(phone_e164)`,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_whatsapp_jid ON company_phones(whatsapp_jid)`,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_is_sendable ON company_phones(is_sendable)`,
      `
        CREATE TABLE IF NOT EXISTS campaign_dispatches (
          id TEXT PRIMARY KEY,
          name TEXT,
          channel TEXT NOT NULL,
          campaign_key TEXT NOT NULL,
          status TEXT NOT NULL,
          filters_json TEXT NOT NULL,
          template_json TEXT NOT NULL,
          delay_ms INTEGER NOT NULL DEFAULT 1500,
          send_limit INTEGER NOT NULL DEFAULT 50,
          matched_count INTEGER NOT NULL DEFAULT 0,
          sendable_count INTEGER NOT NULL DEFAULT 0,
          duplicate_suppressed_count INTEGER NOT NULL DEFAULT 0,
          target_count INTEGER NOT NULL DEFAULT 0,
          processed_count INTEGER NOT NULL DEFAULT 0,
          sent_count INTEGER NOT NULL DEFAULT 0,
          failed_count INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL,
          started_at TEXT NOT NULL,
          finished_at TEXT
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS campaign_dispatch_items (
          id TEXT PRIMARY KEY,
          dispatch_id TEXT NOT NULL,
          company_id TEXT NOT NULL,
          destination TEXT NOT NULL,
          whatsapp_jid TEXT NOT NULL,
          rendered_body TEXT NOT NULL,
          image_url TEXT,
          status TEXT NOT NULL,
          message_id TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL,
          sent_at TEXT,
          FOREIGN KEY (dispatch_id) REFERENCES campaign_dispatches(id) ON DELETE CASCADE,
          FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatches_created_at ON campaign_dispatches(created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatches_campaign_key ON campaign_dispatches(campaign_key)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatches_status ON campaign_dispatches(status)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatch_items_dispatch_id ON campaign_dispatch_items(dispatch_id)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatch_items_company_id ON campaign_dispatch_items(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatch_items_status ON campaign_dispatch_items(status)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_dispatch_items_unique_dispatch_company ON campaign_dispatch_items(dispatch_id, company_id)`,
    ],
  },
  {
    id: '013_add_campaign_draft_dispatch_settings',
    statements: [
      `ALTER TABLE campaign_drafts ADD COLUMN dispatch_settings_json TEXT`,
    ],
  },
  {
    id: '014_expand_campaign_dispatch_tracking',
    statements: [
      `CREATE INDEX IF NOT EXISTS idx_campaign_dispatches_campaign_key ON campaign_dispatches(campaign_key)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_dispatch_items_unique_dispatch_company ON campaign_dispatch_items(dispatch_id, company_id)`,
    ],
  },
  {
    id: '015_add_segment_taxonomy',
    statements: [
      `ALTER TABLE lead_records ADD COLUMN segment_original TEXT`,
      `ALTER TABLE lead_records ADD COLUMN segment_canonical TEXT`,
      `ALTER TABLE lead_records ADD COLUMN subsegment_canonical TEXT`,
      `ALTER TABLE lead_records ADD COLUMN segment_taxonomy_id TEXT`,
      `ALTER TABLE companies ADD COLUMN segment_original TEXT`,
      `ALTER TABLE companies ADD COLUMN segment_canonical TEXT`,
      `ALTER TABLE companies ADD COLUMN subsegment_canonical TEXT`,
      `ALTER TABLE companies ADD COLUMN segment_taxonomy_id TEXT`,
      `ALTER TABLE company_profiles ADD COLUMN segment_original TEXT`,
      `ALTER TABLE company_profiles ADD COLUMN segment_canonical TEXT`,
      `ALTER TABLE company_profiles ADD COLUMN subsegment_canonical TEXT`,
      `ALTER TABLE company_profiles ADD COLUMN segment_taxonomy_id TEXT`,
      `
        CREATE TABLE IF NOT EXISTS segment_taxonomy (
          id TEXT PRIMARY KEY,
          canonical_segment TEXT NOT NULL,
          canonical_subsegment TEXT,
          normalized_canonical_segment TEXT NOT NULL,
          niche_key TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(normalized_canonical_segment)
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS segment_aliases (
          id TEXT PRIMARY KEY,
          taxonomy_id TEXT NOT NULL,
          alias_text TEXT NOT NULL,
          normalized_alias TEXT NOT NULL,
          alias_kind TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(normalized_alias),
          FOREIGN KEY (taxonomy_id) REFERENCES segment_taxonomy(id) ON DELETE CASCADE
        )
      `,
      `CREATE INDEX IF NOT EXISTS idx_segment_taxonomy_canonical ON segment_taxonomy(normalized_canonical_segment)`,
      `CREATE INDEX IF NOT EXISTS idx_segment_taxonomy_niche_key ON segment_taxonomy(niche_key)`,
      `CREATE INDEX IF NOT EXISTS idx_segment_aliases_taxonomy_id ON segment_aliases(taxonomy_id)`,
      `CREATE INDEX IF NOT EXISTS idx_segment_aliases_normalized_alias ON segment_aliases(normalized_alias)`,
    ],
  },
  {
    id: '016_optimize_search_and_profile_indexes',
    statements: [
      `CREATE INDEX IF NOT EXISTS idx_companies_status_updated_at ON companies(status, updated_at)`,
      `CREATE INDEX IF NOT EXISTS idx_companies_segment_canonical ON companies(segment_canonical)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_segment_location ON company_profiles(segment, country, state, city)`,
      `CREATE INDEX IF NOT EXISTS idx_company_profiles_score_updated_at ON company_profiles(priority_score, updated_at)`,
      `CREATE INDEX IF NOT EXISTS idx_search_run_results_run_rank ON search_run_results(search_run_id, rank_position)`,
      `CREATE INDEX IF NOT EXISTS idx_search_run_results_run_priority ON search_run_results(search_run_id, priority_score DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_company_addresses_company_location ON company_addresses(company_id, country, state, city)`,
      `CREATE INDEX IF NOT EXISTS idx_company_websites_company_domain ON company_websites(company_id, domain)`,
      `CREATE INDEX IF NOT EXISTS idx_company_emails_company_domain ON company_emails(company_id, domain)`,
      `CREATE INDEX IF NOT EXISTS idx_company_phones_company_sendable ON company_phones(company_id, is_sendable)`,
    ],
  },
];
