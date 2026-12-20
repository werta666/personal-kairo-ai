package store

import "context"

// Migrate applies Kairo's idempotent PostgreSQL schema.
func (s *Store) Migrate(ctx context.Context) error {
	stmts := []string{
		`DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS pg_trgm; EXCEPTION WHEN OTHERS THEN NULL; END $$;`,

		`CREATE TABLE IF NOT EXISTS app_settings (
			key TEXT PRIMARY KEY,
			value JSONB NOT NULL,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS llm_providers (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			adapter TEXT NOT NULL DEFAULT 'openai_compat',
			base_url TEXT NOT NULL DEFAULT '',
			api_key TEXT NOT NULL DEFAULT '',
			enabled BOOLEAN NOT NULL DEFAULT true,
			models JSONB NOT NULL DEFAULT '[]'::jsonb,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS documents (
			id UUID PRIMARY KEY,
			kind TEXT NOT NULL,
			rel_path TEXT UNIQUE NOT NULL,
			title TEXT NOT NULL,
			mime_type TEXT NOT NULL DEFAULT 'text/plain',
			size_bytes BIGINT NOT NULL DEFAULT 0,
			sha256 TEXT NOT NULL,
			tags TEXT[] NOT NULL DEFAULT '{}',
			frontmatter JSONB NOT NULL DEFAULT '{}'::jsonb,
			excerpt TEXT NOT NULL DEFAULT '',
			mtime TIMESTAMPTZ NOT NULL DEFAULT now(),
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_documents_kind ON documents(kind);`,
		`CREATE INDEX IF NOT EXISTS idx_documents_tags ON documents USING GIN(tags);`,

		`CREATE TABLE IF NOT EXISTS document_chunks (
			id BIGSERIAL PRIMARY KEY,
			doc_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
			chunk_index INT NOT NULL,
			content TEXT NOT NULL,
			tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
			embedding REAL[]
		);`,
		`CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_id ON document_chunks(doc_id);`,
		`CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv ON document_chunks USING GIN(tsv);`,
		// --- 语义检索升级（不依赖向量模型）：中文二元分词检索列 + 章节标题 + 索引版本 ---
		`ALTER TABLE documents ADD COLUMN IF NOT EXISTS index_version INT NOT NULL DEFAULT 0;`,
		`ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS heading TEXT NOT NULL DEFAULT '';`,
		`ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS search_tokens TEXT NOT NULL DEFAULT '';`,
		`ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', search_tokens)) STORED;`,
		`CREATE INDEX IF NOT EXISTS idx_document_chunks_search_tsv ON document_chunks USING GIN(search_tsv);`,
		// pg_trgm 索引用于加速模糊/子串匹配；扩展不可用时自动跳过，不影响系统运行。
		`DO $$ BEGIN CREATE INDEX IF NOT EXISTS idx_documents_title_trgm ON documents USING GIN (title gin_trgm_ops); EXCEPTION WHEN OTHERS THEN NULL; END $$;`,
		`DO $$ BEGIN CREATE INDEX IF NOT EXISTS idx_documents_relpath_trgm ON documents USING GIN (rel_path gin_trgm_ops); EXCEPTION WHEN OTHERS THEN NULL; END $$;`,
		`DO $$ BEGIN CREATE INDEX IF NOT EXISTS idx_document_chunks_content_trgm ON document_chunks USING GIN (content gin_trgm_ops); EXCEPTION WHEN OTHERS THEN NULL; END $$;`,

		`CREATE TABLE IF NOT EXISTS memory_links (
			source_doc_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
			target_title TEXT NOT NULL,
			target_doc_id UUID REFERENCES documents(id) ON DELETE SET NULL,
			PRIMARY KEY (source_doc_id, target_title)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_memory_links_target_id ON memory_links(target_doc_id);`,
		`CREATE INDEX IF NOT EXISTS idx_memory_links_target_title ON memory_links(target_title);`,

		// --- 长期记忆（结构化、自动沉淀，与 Obsidian 笔记互补）---
		`CREATE TABLE IF NOT EXISTS memories (
			id UUID PRIMARY KEY,
			kind TEXT NOT NULL DEFAULT 'fact',
			title TEXT NOT NULL DEFAULT '',
			content TEXT NOT NULL,
			tags TEXT[] NOT NULL DEFAULT '{}',
			source TEXT NOT NULL DEFAULT 'chat',
			session_id UUID,
			importance INT NOT NULL DEFAULT 3,
			status TEXT NOT NULL DEFAULT 'active',
			search_tokens TEXT NOT NULL DEFAULT '',
			search_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', search_tokens)) STORED,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			last_used_at TIMESTAMPTZ
		);`,
		`CREATE INDEX IF NOT EXISTS idx_memories_search_tsv ON memories USING GIN(search_tsv);`,
		`CREATE INDEX IF NOT EXISTS idx_memories_tags ON memories USING GIN(tags);`,
		`CREATE INDEX IF NOT EXISTS idx_memories_status ON memories(status);`,

		`CREATE TABLE IF NOT EXISTS calendar_events (
			id UUID PRIMARY KEY,
			title TEXT NOT NULL,
			notes TEXT NOT NULL DEFAULT '',
			kind TEXT NOT NULL DEFAULT 'reminder',
			start_at TIMESTAMPTZ,
			cron_expr TEXT NOT NULL DEFAULT '',
			skill_id TEXT NOT NULL DEFAULT '',
			payload JSONB NOT NULL DEFAULT '{}'::jsonb,
			status TEXT NOT NULL DEFAULT 'active',
			last_run_at TIMESTAMPTZ,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_calendar_events_status ON calendar_events(status);`,
		`ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS end_at TIMESTAMPTZ;`,
		`ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS recurrence JSONB NOT NULL DEFAULT '{}'::jsonb;`,
		`ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS task_id UUID;`,
		`ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual';`,

		`CREATE TABLE IF NOT EXISTS collection_tasks (
			id UUID PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			vault_dir TEXT NOT NULL DEFAULT 'library',
			cycle_type TEXT NOT NULL DEFAULT 'monthly',
			window_start_day INT NOT NULL DEFAULT 1,
			window_end_day INT NOT NULL DEFAULT 25,
			start_date TEXT NOT NULL DEFAULT '',
			end_date TEXT NOT NULL DEFAULT '',
			remind_days_before INT NOT NULL DEFAULT 2,
			remind_time TEXT NOT NULL DEFAULT '09:00',
			requirement_mode TEXT NOT NULL DEFAULT 'fixed_tags',
			required_tags TEXT[] NOT NULL DEFAULT '{}',
			show_in_calendar BOOLEAN NOT NULL DEFAULT true,
			enabled BOOLEAN NOT NULL DEFAULT true,
			last_reminded_key TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS collection_items (
			id UUID PRIMARY KEY,
			task_id UUID NOT NULL REFERENCES collection_tasks(id) ON DELETE CASCADE,
			period_key TEXT NOT NULL,
			tag TEXT NOT NULL,
			doc_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			UNIQUE (task_id, period_key, tag, doc_id)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_collection_items_task_period ON collection_items(task_id, period_key);`,

		`CREATE TABLE IF NOT EXISTS report_groups (
			id UUID PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			skill_id TEXT NOT NULL,
			source_mode TEXT NOT NULL DEFAULT 'collection',
			collection_task_id UUID REFERENCES collection_tasks(id) ON DELETE SET NULL,
			source_folder TEXT NOT NULL DEFAULT '',
			source_doc_ids UUID[] NOT NULL DEFAULT '{}',
			trigger_mode TEXT NOT NULL DEFAULT 'both',
			recurrence JSONB NOT NULL DEFAULT '{}'::jsonb,
			cron_expr TEXT NOT NULL DEFAULT '',
			output_dir TEXT NOT NULL DEFAULT '',
			output_formats TEXT[] NOT NULL DEFAULT '{"md","html","docx"}',
			enabled BOOLEAN NOT NULL DEFAULT true,
			last_run_at TIMESTAMPTZ,
			last_output_id UUID,
			last_trigger_reason TEXT NOT NULL DEFAULT '',
			last_triggered_period TEXT NOT NULL DEFAULT '',
			last_status TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`ALTER TABLE report_groups ADD COLUMN IF NOT EXISTS last_session_id UUID;`,

		`CREATE TABLE IF NOT EXISTS scheduled_tasks (
			id UUID PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			skill_id TEXT NOT NULL DEFAULT '',
			report_group_id UUID REFERENCES report_groups(id) ON DELETE SET NULL,
			recurrence JSONB NOT NULL DEFAULT '{}'::jsonb,
			cron_expr TEXT NOT NULL DEFAULT '',
			enabled BOOLEAN NOT NULL DEFAULT true,
			show_in_calendar BOOLEAN NOT NULL DEFAULT true,
			last_run_at TIMESTAMPTZ,
			last_status TEXT NOT NULL DEFAULT '',
			last_message TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS skills (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			dir_path TEXT NOT NULL,
			trigger_mode TEXT NOT NULL DEFAULT 'auto_when_full',
			cycle TEXT NOT NULL DEFAULT 'ongoing',
			slots_spec JSONB NOT NULL DEFAULT '[]'::jsonb,
			workflow_spec JSONB NOT NULL DEFAULT '{}'::jsonb,
			output_spec JSONB NOT NULL DEFAULT '{}'::jsonb,
			enabled BOOLEAN NOT NULL DEFAULT true,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS skill_batches (
			id UUID PRIMARY KEY,
			skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
			batch_key TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'collecting',
			filled_slots JSONB NOT NULL DEFAULT '{}'::jsonb,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_skill_batches_skill_status ON skill_batches(skill_id, status);`,

		`CREATE TABLE IF NOT EXISTS workflow_runs (
			id UUID PRIMARY KEY,
			skill_id TEXT NOT NULL,
			batch_id UUID REFERENCES skill_batches(id) ON DELETE SET NULL,
			status TEXT NOT NULL DEFAULT 'running',
			checkpoint_id TEXT NOT NULL DEFAULT '',
			checkpoint_blob BYTEA,
			interrupt_info JSONB,
			summary TEXT NOT NULL DEFAULT '',
			error_message TEXT NOT NULL DEFAULT '',
			started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			finished_at TIMESTAMPTZ
		);`,

		`CREATE TABLE IF NOT EXISTS outputs (
			id UUID PRIMARY KEY,
			run_id UUID REFERENCES workflow_runs(id) ON DELETE SET NULL,
			skill_id TEXT NOT NULL,
			title TEXT NOT NULL,
			rel_path TEXT NOT NULL,
			format TEXT NOT NULL,
			formats TEXT[] NOT NULL DEFAULT '{}',
			source_doc_ids UUID[] NOT NULL DEFAULT '{}',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS harness_plugins (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			icon TEXT NOT NULL DEFAULT 'Sparkles',
			version TEXT NOT NULL DEFAULT '1.0.0',
			status TEXT NOT NULL DEFAULT 'staging',
			sidebar_entry BOOLEAN NOT NULL DEFAULT true,
			manifest JSONB NOT NULL DEFAULT '{}'::jsonb,
			ui_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
			installed_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS plugin_records (
			id UUID PRIMARY KEY,
			plugin_id TEXT NOT NULL REFERENCES harness_plugins(id) ON DELETE CASCADE,
			collection TEXT NOT NULL DEFAULT 'default',
			data JSONB NOT NULL DEFAULT '{}'::jsonb,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_plugin_records_plugin ON plugin_records(plugin_id, collection);`,
		`CREATE INDEX IF NOT EXISTS idx_plugin_records_data ON plugin_records USING GIN(data);`,

		`CREATE TABLE IF NOT EXISTS chat_sessions (
			id UUID PRIMARY KEY,
			title TEXT NOT NULL,
			group_name TEXT NOT NULL DEFAULT '默认分组',
			workspace_id TEXT NOT NULL DEFAULT 'default',
			pinned BOOLEAN NOT NULL DEFAULT false,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS group_name TEXT NOT NULL DEFAULT '默认分组';`,
		`ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';`,
		`ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;`,
		// 上下文自动压缩：保存滚动摘要及摘要已覆盖到的最后一条消息 ID，下一轮只加载其后的新消息。
		`ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS context_summary TEXT NOT NULL DEFAULT '';`,
		`ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS summary_upto_id BIGINT NOT NULL DEFAULT 0;`,

		`CREATE TABLE IF NOT EXISTS workspaces (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			read_dirs TEXT[] NOT NULL DEFAULT '{}',
			output_dir TEXT NOT NULL DEFAULT '',
			is_default BOOLEAN NOT NULL DEFAULT false,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS chat_telemetry (
			id BIGSERIAL PRIMARY KEY,
			session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
			round_index INT NOT NULL,
			model_name TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'ok',
			prompt_tokens INT NOT NULL DEFAULT 0,
			completion_tokens INT NOT NULL DEFAULT 0,
			cached_tokens INT NOT NULL DEFAULT 0,
			total_tokens INT NOT NULL DEFAULT 0,
			context_used INT NOT NULL DEFAULT 0,
			context_window INT NOT NULL DEFAULT 128000,
			ttft_ms INT NOT NULL DEFAULT 0,
			duration_ms INT NOT NULL DEFAULT 0,
			tok_per_sec DOUBLE PRECISION NOT NULL DEFAULT 0,
			tool_steps INT NOT NULL DEFAULT 0,
			usage_source TEXT NOT NULL DEFAULT 'estimated',
			breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
			trace JSONB NOT NULL DEFAULT '[]'::jsonb,
			error_message TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_chat_telemetry_session ON chat_telemetry(session_id, id);`,
		`ALTER TABLE chat_telemetry ADD COLUMN IF NOT EXISTS context_used INT NOT NULL DEFAULT 0;`,
		// 溯源卡片：记录每轮回答实际引用的知识库来源文档。
		`ALTER TABLE chat_telemetry ADD COLUMN IF NOT EXISTS sources JSONB NOT NULL DEFAULT '[]'::jsonb;`,
		// 多 Agent 协作流程快照：用于历史会话回看分工与并行结论。
		`ALTER TABLE chat_telemetry ADD COLUMN IF NOT EXISTS team_run JSONB DEFAULT NULL;`,

		`CREATE TABLE IF NOT EXISTS chat_messages (
			id BIGSERIAL PRIMARY KEY,
			session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
			role TEXT NOT NULL,
			content TEXT NOT NULL,
			tool_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, id);`,

		`CREATE TABLE IF NOT EXISTS study_topics (
			id UUID PRIMARY KEY,
			title TEXT NOT NULL,
			mode TEXT NOT NULL DEFAULT 'mixed',
			scope_text TEXT NOT NULL DEFAULT '',
			doc_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
			knowledge_tree JSONB NOT NULL DEFAULT '[]'::jsonb,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,

		`CREATE TABLE IF NOT EXISTS study_questions (
			id UUID PRIMARY KEY,
			topic_id UUID NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
			node_key TEXT NOT NULL DEFAULT '',
			q_type TEXT NOT NULL DEFAULT 'single',
			bloom_level INT NOT NULL DEFAULT 2,
			is_pretest BOOLEAN NOT NULL DEFAULT false,
			prompt TEXT NOT NULL,
			options JSONB NOT NULL DEFAULT '[]'::jsonb,
			answer TEXT NOT NULL DEFAULT '',
			rubric TEXT NOT NULL DEFAULT '',
			explanation TEXT NOT NULL DEFAULT '',
			source_ref TEXT NOT NULL DEFAULT '',
			user_answer TEXT NOT NULL DEFAULT '',
			confidence INT NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'unanswered',
			score INT NOT NULL DEFAULT 0,
			error_type TEXT NOT NULL DEFAULT '',
			error_analysis TEXT NOT NULL DEFAULT '',
			attempt_count INT NOT NULL DEFAULT 0,
			parent_question_id UUID,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_study_questions_topic ON study_questions(topic_id, status, created_at);`,

		`CREATE TABLE IF NOT EXISTS study_probes (
			id UUID PRIMARY KEY,
			topic_id UUID NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
			question_id UUID REFERENCES study_questions(id) ON DELETE CASCADE,
			node_key TEXT NOT NULL DEFAULT '',
			style TEXT NOT NULL DEFAULT 'socratic',
			messages JSONB NOT NULL DEFAULT '[]'::jsonb,
			passed BOOLEAN NOT NULL DEFAULT false,
			feedback TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_study_probes_topic ON study_probes(topic_id, updated_at DESC);`,

		`CREATE TABLE IF NOT EXISTS study_cards (
			id UUID PRIMARY KEY,
			topic_id UUID NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
			node_key TEXT NOT NULL DEFAULT '',
			card_type TEXT NOT NULL DEFAULT 'qa',
			front TEXT NOT NULL,
			back TEXT NOT NULL,
			hint TEXT NOT NULL DEFAULT '',
			source_ref TEXT NOT NULL DEFAULT '',
			ease_factor DOUBLE PRECISION NOT NULL DEFAULT 2.5,
			interval_days INT NOT NULL DEFAULT 0,
			repetitions INT NOT NULL DEFAULT 0,
			lapses INT NOT NULL DEFAULT 0,
			due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			last_reviewed_at TIMESTAMPTZ,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`,
		`CREATE INDEX IF NOT EXISTS idx_study_cards_due ON study_cards(topic_id, due_at);`,
	}

	for _, stmt := range stmts {
		if _, err := s.Pool.Exec(ctx, stmt); err != nil {
			return err
		}
	}
	return nil
}
