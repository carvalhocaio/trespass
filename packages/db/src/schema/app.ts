import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import { user } from "./auth";

// ─── Enums ───────────────────────────────────────────────────────────────────

export const scanStatusEnum = pgEnum("scan_status", [
  "queued",
  "running",
  "done",
  "error",
  "cancelled",
]);

export const severityEnum = pgEnum("severity", [
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);

export const findingCategoryEnum = pgEnum("finding_category", [
  "secret",
  "dependency",
  "sast",
  "ai",
  "llm",
]);

export const findingTriageStatusEnum = pgEnum("finding_triage_status", [
  "open",
  "false_positive",
  "acknowledged",
  "accepted_risk",
]);

export const llmProviderEnum = pgEnum("llm_provider", [
  "openai",
  "anthropic",
  "google",
]);

// ─── userSecret ───────────────────────────────────────────────────────────────
// One row per user. Stores encrypted credentials. Never returned as plaintext.

export const userSecret = pgTable("user_secret", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  // GitHub PAT — AES-256-GCM ciphertext (iv:data:tag). Null = not configured.
  githubPatEnc: text("github_pat_enc"),
  // LLM config — provider + encrypted key + model
  llmProvider: llmProviderEnum("llm_provider"),
  llmApiKeyEnc: text("llm_api_key_enc"),
  llmModel: text("llm_model"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

// ─── repository ───────────────────────────────────────────────────────────────

export const repository = pgTable(
  "repository",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    githubId: integer("github_id").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name").notNull(),
    description: text("description"),
    isPrivate: boolean("is_private").default(false).notNull(),
    defaultBranch: text("default_branch").default("main").notNull(),
    language: text("language"),
    htmlUrl: text("html_url").notNull(),
    pushedAt: timestamp("pushed_at"),
    githubUpdatedAt: timestamp("github_updated_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("repository_userId_githubId_unique").on(
      table.userId,
      table.githubId
    ),
    index("repository_userId_idx").on(table.userId),
    index("repository_userId_pushedAt_idx").on(table.userId, table.pushedAt),
  ]
);

// ─── scan ─────────────────────────────────────────────────────────────────────
// One scan = one full security analysis run against one repository.

export const scan = pgTable(
  "scan",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    repoId: text("repo_id")
      .notNull()
      .references(() => repository.id, { onDelete: "cascade" }),
    status: scanStatusEnum("status").default("queued").notNull(),
    // Set at creation time from the request — lets the daily LLM quota query
    // filter to LLM-enriched scans instead of counting every scan.
    includeLlm: boolean("include_llm").default(false).notNull(),
    progress:
      jsonb("progress").$type<
        {
          detail: null | string;
          key: string;
          label: string;
          status: "done" | "error" | "running" | "warn";
        }[]
      >(),
    // Counts by severity — populated when status = done
    summary: jsonb("summary").$type<{
      critical: number;
      high: number;
      medium: number;
      low: number;
      info: number;
      total: number;
      filesScanned: number;
      llmEnriched: boolean;
    }>(),
    // Git target metadata for traceability and scan-to-scan diffs
    branch: text("branch"),
    commitSha: text("commit_sha"),
    error: text("error"),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("scan_userId_idx").on(table.userId),
    index("scan_repoId_idx").on(table.repoId),
    index("scan_status_idx").on(table.status),
  ]
);

// ─── finding ──────────────────────────────────────────────────────────────────
// One finding = one security issue identified during a scan.

export const finding = pgTable(
  "finding",
  {
    id: text("id").primaryKey(),
    scanId: text("scan_id")
      .notNull()
      .references(() => scan.id, { onDelete: "cascade" }),
    repoId: text("repo_id")
      .notNull()
      .references(() => repository.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    category: findingCategoryEnum("category").notNull(),
    severity: severityEnum("severity").notNull(),
    // Stable rule identifier (e.g. "aws-access-key", "eval-usage", "CVE-...")
    ruleId: text("rule_id"),
    // Line-independent hash so triages and scan diffs survive edits
    fingerprint: text("fingerprint"),
    title: text("title").notNull(),
    description: text("description").notNull(),
    // File path relative to repo root
    file: text("file"),
    // 1-indexed line number
    line: integer("line"),
    // Code snippet (max 2KB — enough for context, bounded to prevent abuse)
    snippet: text("snippet"),
    // Remediation advice — may be LLM-generated
    remediation: text("remediation"),
    // Whether this finding was enriched by the LLM reviewer
    llmEnriched: boolean("llm_enriched").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("finding_scanId_idx").on(table.scanId),
    index("finding_repoId_idx").on(table.repoId),
    index("finding_userId_idx").on(table.userId),
    index("finding_severity_idx").on(table.severity),
    index("finding_repoId_fingerprint_idx").on(table.repoId, table.fingerprint),
  ]
);

// ─── findingTriage ────────────────────────────────────────────────────────────
// Persistent per-repository finding triage keyed by stable fingerprint.

export const findingTriage = pgTable(
  "finding_triage",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    repoId: text("repo_id")
      .notNull()
      .references(() => repository.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    status: findingTriageStatusEnum("status").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("finding_triage_user_repo_fp_unique").on(
      table.userId,
      table.repoId,
      table.fingerprint
    ),
    index("finding_triage_repoId_idx").on(table.repoId),
  ]
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const userSecretRelations = relations(userSecret, ({ one }) => ({
  user: one(user, { fields: [userSecret.userId], references: [user.id] }),
}));

export const repositoryRelations = relations(repository, ({ one, many }) => ({
  user: one(user, { fields: [repository.userId], references: [user.id] }),
  scans: many(scan),
  triages: many(findingTriage),
}));

export const scanRelations = relations(scan, ({ one, many }) => ({
  user: one(user, { fields: [scan.userId], references: [user.id] }),
  repository: one(repository, {
    fields: [scan.repoId],
    references: [repository.id],
  }),
  findings: many(finding),
}));

export const findingRelations = relations(finding, ({ one }) => ({
  scan: one(scan, { fields: [finding.scanId], references: [scan.id] }),
  repository: one(repository, {
    fields: [finding.repoId],
    references: [repository.id],
  }),
  user: one(user, { fields: [finding.userId], references: [user.id] }),
}));

export const findingTriageRelations = relations(findingTriage, ({ one }) => ({
  repository: one(repository, {
    fields: [findingTriage.repoId],
    references: [repository.id],
  }),
  user: one(user, { fields: [findingTriage.userId], references: [user.id] }),
}));
