package store

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/google/uuid"
)

type PluginColumnDef struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Required bool   `json:"required,omitempty"`
	Default  string `json:"default,omitempty"`
}

type PluginTableDef struct {
	Name        string            `json:"name"`
	Description string            `json:"description,omitempty"`
	Columns     []PluginColumnDef `json:"columns"`
}

type PluginTableInfo struct {
	Name          string   `json:"name"`
	PhysicalTable string   `json:"physical_table"`
	RowCount      int64    `json:"row_count"`
	Columns       []string `json:"columns"`
}

var safePGIdentRe = regexp.MustCompile(`^[a-z][a-z0-9_]{1,60}$`)

func safePluginSlug(pluginID string) (string, error) {
	slug := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(pluginID), "-", "_"))
	if !safePGIdentRe.MatchString(slug) {
		return "", fmt.Errorf("invalid plugin id %q", pluginID)
	}
	return slug, nil
}

// PluginPhysicalTableName returns the sandboxed PostgreSQL table name `ext_<plugin>_<table>`.
func PluginPhysicalTableName(pluginID, tableName string) (string, error) {
	slug, err := safePluginSlug(pluginID)
	if err != nil {
		return "", err
	}
	tbl := strings.ToLower(strings.TrimSpace(tableName))
	if !safePGIdentRe.MatchString(tbl) {
		return "", fmt.Errorf("invalid table name %q", tableName)
	}
	phys := "ext_" + slug + "_" + tbl
	if len(phys) > 63 || !safePGIdentRe.MatchString(phys) {
		return "", fmt.Errorf("physical table name %q invalid or too long", phys)
	}
	return phys, nil
}

func pgColType(t string) string {
	switch strings.ToLower(strings.TrimSpace(t)) {
	case "int", "integer":
		return "BIGINT"
	case "number", "float", "double", "numeric":
		return "DOUBLE PRECISION"
	case "bool", "boolean":
		return "BOOLEAN"
	case "date":
		return "TEXT"
	case "timestamptz", "timestamp":
		return "TIMESTAMPTZ"
	case "json", "jsonb":
		return "JSONB"
	default:
		return "TEXT"
	}
}

// EnsurePluginTables creates or alters dedicated PostgreSQL tables owned by a Harness plugin.
func (s *Store) EnsurePluginTables(ctx context.Context, pluginID string, tables []PluginTableDef) error {
	for _, tbl := range tables {
		phys, err := PluginPhysicalTableName(pluginID, tbl.Name)
		if err != nil {
			return err
		}
		var colDefs []string
		colDefs = append(colDefs, `"id" UUID PRIMARY KEY`)
		for _, col := range tbl.Columns {
			cn := strings.ToLower(strings.TrimSpace(col.Name))
			if !safePGIdentRe.MatchString(cn) || cn == "id" || cn == "created_at" || cn == "updated_at" {
				continue
			}
			colDefs = append(colDefs, fmt.Sprintf(`"%s" %s`, cn, pgColType(col.Type)))
		}
		colDefs = append(colDefs, `"created_at" TIMESTAMPTZ NOT NULL DEFAULT now()`)
		colDefs = append(colDefs, `"updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()`)

		ddl := fmt.Sprintf(`CREATE TABLE IF NOT EXISTS "%s" (%s);`, phys, strings.Join(colDefs, ", "))
		if _, err := s.Pool.Exec(ctx, ddl); err != nil {
			return err
		}
		// Add any newly added columns on plugin version upgrades.
		for _, col := range tbl.Columns {
			cn := strings.ToLower(strings.TrimSpace(col.Name))
			if !safePGIdentRe.MatchString(cn) || cn == "id" || cn == "created_at" || cn == "updated_at" {
				continue
			}
			alter := fmt.Sprintf(`ALTER TABLE "%s" ADD COLUMN IF NOT EXISTS "%s" %s;`, phys, cn, pgColType(col.Type))
			if _, err := s.Pool.Exec(ctx, alter); err != nil {
				return err
			}
		}
	}
	return nil
}

// DropPluginTables drops every PostgreSQL table belonging to pluginID (`ext_<plugin>_%`) and cleans plugin_records.
func (s *Store) DropPluginTables(ctx context.Context, pluginID string) ([]string, error) {
	slug, err := safePluginSlug(pluginID)
	if err != nil {
		return nil, err
	}
	prefix := "ext_" + slug + "_"
	rows, err := s.Pool.Query(ctx, `
		SELECT tablename FROM pg_tables
		WHERE schemaname = 'public' AND tablename LIKE $1
	`, prefix+"%")
	if err != nil {
		return nil, err
	}
	var toDrop []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil && strings.HasPrefix(name, prefix) && safePGIdentRe.MatchString(name) {
			toDrop = append(toDrop, name)
		}
	}
	rows.Close()

	for _, name := range toDrop {
		if _, err := s.Pool.Exec(ctx, fmt.Sprintf(`DROP TABLE IF EXISTS "%s" CASCADE;`, name)); err != nil {
			return toDrop, err
		}
	}
	_, _ = s.Pool.Exec(ctx, `DELETE FROM plugin_records WHERE plugin_id = $1`, pluginID)
	return toDrop, nil
}

func (s *Store) ListPluginTables(ctx context.Context, pluginID string) ([]PluginTableInfo, error) {
	slug, err := safePluginSlug(pluginID)
	if err != nil {
		return nil, err
	}
	prefix := "ext_" + slug + "_"
	rows, err := s.Pool.Query(ctx, `
		SELECT tablename FROM pg_tables
		WHERE schemaname = 'public' AND tablename LIKE $1
		ORDER BY tablename ASC
	`, prefix+"%")
	if err != nil {
		return nil, err
	}
	var physNames []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil && safePGIdentRe.MatchString(name) {
			physNames = append(physNames, name)
		}
	}
	rows.Close()

	out := make([]PluginTableInfo, 0, len(physNames))
	for _, phys := range physNames {
		var cnt int64
		_ = s.Pool.QueryRow(ctx, fmt.Sprintf(`SELECT count(*) FROM "%s"`, phys)).Scan(&cnt)
		cRows, cErr := s.Pool.Query(ctx, `
			SELECT column_name FROM information_schema.columns
			WHERE table_schema = 'public' AND table_name = $1
			ORDER BY ordinal_position ASC
		`, phys)
		cols := []string{}
		if cErr == nil {
			for cRows.Next() {
				var cn string
				if cRows.Scan(&cn) == nil {
					cols = append(cols, cn)
				}
			}
			cRows.Close()
		}
		out = append(out, PluginTableInfo{
			Name:          strings.TrimPrefix(phys, prefix),
			PhysicalTable: phys,
			RowCount:      cnt,
			Columns:       cols,
		})
	}
	return out, nil
}

func (s *Store) QueryPluginTableRows(ctx context.Context, pluginID, tableName string, limit int) ([]map[string]any, error) {
	phys, err := PluginPhysicalTableName(pluginID, tableName)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.Pool.Query(ctx, fmt.Sprintf(`SELECT row_to_json(t) FROM (SELECT * FROM "%s" ORDER BY created_at DESC LIMIT $1) t`, phys), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var m map[string]any
		if json.Unmarshal(raw, &m) == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

func (s *Store) UpsertPluginTableRow(ctx context.Context, pluginID, tableName string, row map[string]any) (map[string]any, error) {
	phys, err := PluginPhysicalTableName(pluginID, tableName)
	if err != nil {
		return nil, err
	}
	id := uuid.New()
	if rawID, ok := row["id"].(string); ok && rawID != "" {
		if parsed, pErr := uuid.Parse(rawID); pErr == nil {
			id = parsed
		}
	}

	// Discover actual columns in table so only valid columns are written.
	cRows, err := s.Pool.Query(ctx, `
		SELECT column_name, data_type FROM information_schema.columns
		WHERE table_schema = 'public' AND table_name = $1
	`, phys)
	if err != nil {
		return nil, err
	}
	colTypes := map[string]string{}
	for cRows.Next() {
		var cn, dt string
		if cRows.Scan(&cn, &dt) == nil {
			colTypes[cn] = dt
		}
	}
	cRows.Close()
	if len(colTypes) == 0 {
		return nil, fmt.Errorf("table %q does not exist", phys)
	}

	cols := []string{`"id"`}
	placeholders := []string{"$1"}
	args := []any{id}
	updates := []string{`"updated_at" = now()`}

	idx := 2
	for k, v := range row {
		cn := strings.ToLower(strings.TrimSpace(k))
		if cn == "id" || cn == "created_at" || cn == "updated_at" {
			continue
		}
		dt, ok := colTypes[cn]
		if !ok || !safePGIdentRe.MatchString(cn) {
			continue
		}
		if dt == "jsonb" {
			b, _ := json.Marshal(v)
			args = append(args, string(b))
			placeholders = append(placeholders, fmt.Sprintf("$%d::jsonb", idx))
		} else {
			args = append(args, v)
			placeholders = append(placeholders, fmt.Sprintf("$%d", idx))
		}
		cols = append(cols, fmt.Sprintf(`"%s"`, cn))
		updates = append(updates, fmt.Sprintf(`"%s" = EXCLUDED."%s"`, cn, cn))
		idx++
	}

	q := fmt.Sprintf(
		`INSERT INTO "%s" (%s) VALUES (%s) ON CONFLICT ("id") DO UPDATE SET %s RETURNING row_to_json("%s".*)`,
		phys, strings.Join(cols, ", "), strings.Join(placeholders, ", "), strings.Join(updates, ", "), phys,
	)
	var raw []byte
	if err := s.Pool.QueryRow(ctx, q, args...).Scan(&raw); err != nil {
		return nil, err
	}
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return out, nil
}

func (s *Store) DeletePluginTableRow(ctx context.Context, pluginID, tableName string, rowID uuid.UUID) error {
	phys, err := PluginPhysicalTableName(pluginID, tableName)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, fmt.Sprintf(`DELETE FROM "%s" WHERE id = $1`, phys), rowID)
	return err
}
